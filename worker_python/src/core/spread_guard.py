"""ENG-31: kurulum bazlı spread kararı; MT5 yan etkileri aşağıdaki adaptörde."""
import json
import math
import os
from statistics import median

from src.core import clock
from src.core.broker_clock import QUOTE_AGE_SEC, BrokerClock, tick_stamp
from src.core.state_files import CORRUPT_SUFFIX, CorruptFile, read_state_file
from src.utils.atomic_json import UnreadableFile
from src.utils.symbol_name import symbol_pending
from src.utils.zone_magic import zone_magic

WINDOW = 86400
MIN_SAMPLES = 60
RECOVERY_SECONDS = 30


def validate_spread_guard(zone):
    """API / dosya sınırı: açık koruma için gerekli değerler pozitif olmalı."""
    cfg = zone.get("spread_guard")
    if cfg is None:
        return
    if not isinstance(cfg, dict) or not isinstance(cfg.get("enabled", False), bool):
        raise ValueError("spread_guard: enabled must be boolean")
    if not cfg.get("enabled", False):
        return
    mode = cfg.get("mode")
    if mode not in ("fixed", "relative", "grid"):
        raise ValueError("spread_guard: invalid mode")
    if mode == "grid" and zone.get("entry_mode") == "fractal":
        raise ValueError("spread_guard: grid mode requires grid entry")
    required = [dict(fixed="max_spread", relative="multiplier", grid="grid_percent")[mode]]
    if mode == "relative":
        if cfg.get("bootstrap") not in ("wait", "manual"):
            raise ValueError("spread_guard: invalid bootstrap")
        if cfg["bootstrap"] == "manual":
            required.append("initial_spread")
    for name in required:
        value = cfg.get(name)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
            raise ValueError(f"spread_guard: {name} must be positive and finite")


def tick_spread(tick, wall, digits):
    if tick is None:
        return None
    bid, ask = getattr(tick, "bid", None), getattr(tick, "ask", None)
    stamp = tick_stamp(tick)
    if stamp is None or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (bid, ask)):
        return None
    if bid <= 0 or ask < bid or not (0 <= wall - stamp <= QUOTE_AGE_SEC):
        return None
    return round(ask - bid, digits)


def _parse_record(data):
    """Öğrenme dosyasının içeriği → (geçmişler, kilitler)."""
    for symbol, h in data["histories"].items():
        if not isinstance(symbol, str) or not isinstance(h, dict):
            raise ValueError("invalid spread history")
        samples = h["samples"]
        if not isinstance(samples, list) or any(not isinstance(s, list) or len(s) != 2 or
            not all(isinstance(v, (int, float)) and math.isfinite(v) for v in s) or s[1] < 0 for s in samples):
            raise ValueError("invalid spread samples")
        ref = h.get("reference")
        if ref is not None and (not isinstance(ref, (int, float)) or not math.isfinite(ref) or ref < 0):
            raise ValueError("invalid spread reference")
    latches = data.get("latches", {})
    for latch in latches.values():
        if not isinstance(latch.get("signature"), str) or any(
                v is not None and (not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0)
                for v in (latch.get("limit"), latch.get("normal"))):
            raise ValueError("invalid spread latch")
    return data["histories"], {int(k): v for k, v in latches.items()}


class SpreadGuard:
    def __init__(self):
        self.histories = {}
        self.status = {}
        self.zones = {}
        self.infos = {}
        self.latches = {}
        self.recovery = {}
        self.loaded = False
        self.path = None
        self.dirty = False
        self.logged = {}
        self.points = {}
        # Broker saat kanıtı bot oturumunda kalır; öğrenme dosyasına yazılmaz.
        self.broker_clock = BrokerClock()

    @property
    def tick_offset(self):
        return self.broker_clock.offset

    def configure(self, zones, infos, points=None):
        # Sembolü çözülemeyen bölge öğrenmez, kilidi de olduğu gibi kalır (1227-A3.48)
        waiting = {zone_magic(z, i) for i, z in enumerate(zones) if symbol_pending(z)}
        self.zones = {zone_magic(z, i): (i, z) for i, z in enumerate(zones) if not symbol_pending(z)}
        self.infos = infos
        self.points = points or {}
        for magic in set(self.status) | set(self.latches):
            if magic not in self.zones and magic not in waiting:
                self.status.pop(magic, None)
                self.latches.pop(magic, None)
                self.recovery.pop(magic, None)
                self.dirty = True
        # Eski sürüm normal spread 0 iken sınırı 0 kilitledi: öyle bir kilit hiç açılamaz (1228-A8.2)
        for latch in self.latches.values():
            if latch["limit"] == 0:
                latch["limit"] = None
                self.dirty = True

    def normal_spread(self, magic):
        """Sembolün normal spread'i: öğrenilmiş medyan (en az bir puan), yoksa elle girilen başlangıç değeri."""
        _, z = self.zones[magic]
        h = self.histories.get(z["symbol"], {})
        ref = h.get("reference") if len(h.get("samples", [])) >= MIN_SAMPLES else None
        if ref is not None:
            return max(ref, self.points.get(z["symbol"], 0))  # ölçülen 0, sınırı 0 yapmasın (1228-A8.2)
        cfg = z["spread_guard"]
        return cfg["initial_spread"] if cfg["mode"] == "relative" and cfg["bootstrap"] == "manual" else None

    def _recovered(self, magic, latch, spread, limit):
        """Kilit ne zaman açılır (1228-A8.3): sınırın %80'inin altı ya da sınırın altında kalan normal spread.

        Kilitten önceki normal de geçerlidir: uzun süren geniş spread ya da hafta sonu öğrenilen değeri bozar.
        Kilitte sınır yoksa ihlal de olmadı (öğrenme, bozuk ayar, geri kalan saat): sınırı aşmamak yeter."""
        if latch["limit"] is None:
            return True
        current = self.normal_spread(magic)
        if current is not None and latch.get("normal") is None:
            latch["normal"] = current
            self.dirty = True
        return spread < limit * 0.8 or any(
            normal is not None and spread <= normal < limit for normal in (current, latch.get("normal")))

    def threshold(self, magic):
        i, z = self.zones[magic]
        cfg = z["spread_guard"]
        if cfg["mode"] == "fixed":
            return cfg["max_spread"]
        if cfg["mode"] == "relative":
            ref = self.normal_spread(magic)
            return ref * cfg["multiplier"] if ref is not None else None
        from src.core.grid_execution.config import extract_zone_config

        c = extract_zone_config(z, i, symbol_infos=self.infos)
        steps = []
        if c.order_type in ("BUY", "BOTH"):
            steps.append(c.grid_step)
        if c.order_type in ("SELL", "BOTH"):
            steps.append(c.sell_grid_step)
        if not steps or any(not math.isfinite(step) or step <= 0 for step in steps):
            raise ValueError("spread_guard: invalid grid distance")
        return min(steps) * cfg["grid_percent"] / 100

    def observe(self, spreads, wall):
        # Her yöntem öğrenir: normal spread, "katı" yönteminde sınırı, hepsinde kilidin açılmasını belirler
        learned_symbols = {z["symbol"] for _, z in self.zones.values() if (z.get("spread_guard") or {}).get("enabled")}
        for symbol in learned_symbols:
            h = self.histories.setdefault(symbol, {"samples": [], "reference": None})
            samples = [s for s in h["samples"] if wall - WINDOW < s[0] <= wall]
            if samples != h["samples"]:
                self.dirty = True
            h["samples"] = samples
            if len(samples) < MIN_SAMPLES:
                h["reference"] = None
            spread = spreads.get(symbol)
            if spread is None or (samples and int(samples[-1][0] // 60) == int(wall // 60)):
                continue
            # Eşiği eski referansla kontrol et: bu tick'in geniş spread'i önce sınırı yükseltmesin.
            frozen = False
            for magic, (_, z) in self.zones.items():
                if z["symbol"] != symbol or not (z.get("spread_guard") or {}).get("enabled") or z["spread_guard"].get("mode") != "relative":
                    continue
                latch = self.latches.get(magic)
                try:
                    validate_spread_guard(z)
                    live_limit = self.threshold(magic)
                except (ValueError, TypeError, KeyError):
                    continue
                # Süresi dolan öğrenme verisi yeniden toplanmalı; eski kilit öğrenmeyi durdurmasın.
                old_limit = latch["limit"] if latch and latch["limit"] and live_limit is not None else live_limit
                if old_limit is not None and (spread > old_limit or latch is not None):
                    frozen = True
            # Yüksek spread örnekleri normal referansa katılmaz; ilk öğrenme her durumda sürer.
            if len(samples) < MIN_SAMPLES or not frozen:
                samples.append([wall, spread])
                if len(samples) >= MIN_SAMPLES:
                    h["reference"] = median(s[1] for s in samples)
                self.dirty = True

    def evaluate(self, magic, spread, monotonic, clock_behind=False):
        """spread None: taze fiyat yok ya da broker saati henüz kanıtlanmadı. Giriş kapalıdır ama bu bir ihlal
        değildir: kilit yazılmaz, ilk taze tick'te spread karar verir (1228-A8.3).

        clock_behind: tick biraz "gelecekte", VPS saati geri kalmış. Sınırsız kilit yazılır (30 sn bekletir): yoksa
        her ikinci okumada bekleyen emirler silinip yeniden konurdu."""
        from src.core.grid_execution.exceptions import InvalidZoneConfigError
        _, z = self.zones[magic]
        cfg = (z.get("spread_guard") or {})
        if not cfg.get("enabled", False):
            if magic in self.latches:
                self.dirty = True
            self.latches.pop(magic, None)
            self.recovery.pop(magic, None)
            self.status.pop(magic, None)
            return True
        if not self.loaded:
            # Kayıt okunamadı: kilitli mi, normal spread ne, bilinmiyor. Giriş kapalı, ama yeni kilit yazılmaz.
            self.status[magic] = {"blocked": True, "reason": "learning", "spread": spread, "limit": None,
                                  "samples": 0, "reference": None, "recovery_seconds": RECOVERY_SECONDS,
                                  "updated_at": clock.wall()}
            return False
        try:
            validate_spread_guard(z)
            limit = self.threshold(magic)
            if limit is not None and not math.isfinite(limit):
                raise ValueError("spread_guard: non-finite threshold")
            reason = "learning" if limit is None else "ready"
        except (ValueError, TypeError, KeyError, InvalidZoneConfigError):
            limit, reason = None, "invalid_settings"
        signature = json.dumps([z["symbol"], cfg], sort_keys=True)
        latch = self.latches.get(magic)
        if latch and latch["signature"] != signature:
            self.latches.pop(magic, None)
            self.recovery.pop(magic, None)
            self.dirty = True
            latch = None
        if latch and latch["limit"] is not None:
            limit = latch["limit"]
        if spread is None:
            reason = "invalid_tick"
        elif limit is not None and spread > limit:
            reason = "high"
        if reason != "ready":
            if not latch:
                if reason != "invalid_tick" or clock_behind:
                    latch = self.latches[magic] = {"signature": signature, "limit": None, "normal": None}
                    self.dirty = True
            if reason == "high" and latch["limit"] is None:
                # Yalnız gerçek ihlal sınırı ve o anki normal spread'i kilide yazar
                latch["limit"], latch["normal"] = limit, self.normal_spread(magic)
                self.dirty = True
            self.recovery.pop(magic, None)
            blocked = True
        elif latch:
            # Yeni öğrenilen sınır da 30 sn toparlanma koşulundan geçer.
            if self._recovered(magic, latch, spread, limit):
                start = self.recovery.setdefault(magic, monotonic)
                if monotonic - start >= RECOVERY_SECONDS:
                    self.latches.pop(magic)
                    self.recovery.pop(magic, None)
                    self.dirty = True
                    blocked = False
                else:
                    blocked, reason = True, "recovering"
            else:
                self.recovery.pop(magic, None)
                blocked, reason = True, "recovering"
        else:
            blocked = False
        h = self.histories.get(z["symbol"], {})
        self.status[magic] = {"blocked": blocked, "reason": reason, "spread": spread, "limit": limit,
                              "samples": len(h.get("samples", [])), "reference": h.get("reference"),
                              "recovery_seconds": max(0, RECOVERY_SECONDS - (monotonic - self.recovery[magic]))
                              if magic in self.recovery else RECOVERY_SECONDS if blocked else 0,
                              "updated_at": clock.wall()}
        return not blocked

    def load(self):
        """Dosya yoksa ya da bozuksa öğrenme boş başlar: veri piyasadan yeniden gelir. O an okunamıyorsa kayıt
        yüklenmemiş kalır (evaluate bölgeyi kapalı tutar, save yazmaz), sonraki turda yeniden denenir (1227-A3)."""
        if self.loaded:
            return
        from src.utils.paths import get_spread_state_path
        from src.core.grid_helpers import log_message

        self.path = get_spread_state_path(os.environ.get("ACTIVE_ACCOUNT_ID", "default"))
        name = os.path.basename(self.path)
        try:
            self.histories, self.latches = read_state_file(self.path, _parse_record)
        except FileNotFoundError:
            pass  # İlk çalıştırma: referans henüz yok, yapılandırılmış başlangıç kuralı uygulanır.
        except CorruptFile as exc:
            self.logged.pop("load", None)
            log_message(
                f"⛔ Spread öğrenme kaydı bozuktu ({name}: {exc}); kopyası {name}{CORRUPT_SUFFIX}. Normal spread yeniden "
                "öğreniliyor.",
                "ERROR",
            )
        except UnreadableFile as exc:
            if "load" not in self.logged:
                self.logged["load"] = str(exc)
                log_message(
                    f"⛔ Spread öğrenme kaydı okunamadı ({name}: {exc}). Okunana kadar spread korumalı kurulumlar emir "
                    "koymuyor. Her turda yeniden denenecek.",
                    "ERROR",
                )
            return
        self.loaded = True
        if self.logged.pop("load", None):
            log_message(f"✅ Spread öğrenme kaydı yüklendi ({name}).", "INFO")

    def save(self):
        if not self.dirty or not self.loaded:
            return
        from src.core.grid_helpers import log_message

        try:
            with open(self.path + ".tmp", "w", encoding="utf-8") as f:
                json.dump({"histories": self.histories, "latches": self.latches}, f, allow_nan=False)
            os.replace(self.path + ".tmp", self.path)
            self.dirty = False
        except OSError as exc:
            # Karar hafızada korunur; kayıt sonraki turda tekrar denenir.
            if self.logged.get("save") != str(exc):
                log_message(f"Spread öğrenme kaydı yazılamadı: {exc}", "WARN")
                self.logged["save"] = str(exc)


def _info_value(info, name, default):
    return info.get(name, default) if isinstance(info, dict) else getattr(info, name, default)


def _read_spread(mt5, symbol, infos):
    """(taze tick'in spread'i ya da None, VPS saati tick'in gerisinde mi)"""
    from src.core.state import state

    if mt5 is None:
        return None, False
    account = mt5.account_info()
    tick = mt5.symbol_info_tick(symbol)
    if account is None or tick is None:
        return None, False
    reading = state.broker_clock.observe(account, symbol, tick, clock.wall())
    if reading is None:
        return None, False
    if reading.broker_wall is None:
        return None, reading.ahead
    return tick_spread(tick, reading.broker_wall, _info_value(infos.get(symbol), "digits", 8)), reading.ahead


def _symbol_point(mt5, symbol, infos):
    info = infos.get(symbol) or (mt5.symbol_info(symbol) if mt5 is not None else None)
    point = _info_value(info, "point", 0)
    return point if isinstance(point, (int, float)) and math.isfinite(point) and point > 0 else 0


def _clear_blocked(mt5, guard):
    from src.core.grid_orders import get_all_robot_orders, cancel_order

    orders = get_all_robot_orders(mt5)
    if orders is None:
        return
    for order in orders:
        if order.magic in guard.zones and guard.status.get(order.magic, {}).get("blocked") and order.symbol == guard.zones[order.magic][1]["symbol"]:
            cancel_order(mt5, order)


def _log_limit_below_normal(guard, magic, zone, current):
    """Sınır normal spread'in üstünde değilse ihlalden sonra kurulum kapalı kalır; neden ayar başına bir kez yazılır."""
    from src.core.grid_helpers import log_message

    if not current or current["reason"] not in ("high", "recovering"):
        return
    normal, limit = guard.normal_spread(magic), current["limit"]
    before = guard.latches.get(magic, {}).get("normal")
    if before is not None and normal is not None:
        normal = min(normal, before)  # ihlalden önceki normal de kilidi açar
    key, signature = ("below_normal", magic), json.dumps(zone["spread_guard"], sort_keys=True)
    if normal is None or limit is None or limit > normal or guard.logged.get(key) == signature:
        return
    guard.logged[key] = signature
    log_message(f"Spread koruması: {zone['symbol']} | magic {magic} | sınır {limit}, normal spread {normal}: "
                "sınır normal spread'in üstünde olmadığı için kurulum kapalı kalır", "WARN")


def refresh_spread_guard(mt5, zones, infos):
    from src.core.state import state
    from src.core.grid_helpers import log_message

    guard = state.spread_guard
    if any((z.get("spread_guard") or {}).get("enabled") for z in zones):
        guard.load()
    elif guard.path is None:
        return  # koruma bu oturumda hiç kullanılmadı
    symbols = {z["symbol"] for z in zones if (z.get("spread_guard") or {}).get("enabled") and not symbol_pending(z)}
    guard.configure(zones, infos, {s: _symbol_point(mt5, s, infos) for s in symbols})
    reads = {s: _read_spread(mt5, s, infos) for s in symbols}
    spreads = {s: spread for s, (spread, _) in reads.items()}
    if guard.loaded:
        guard.observe(spreads, clock.wall())
    for magic, (_, zone) in guard.zones.items():
        spread, clock_behind = reads.get(zone.get("symbol"), (None, False))
        guard.evaluate(magic, spread, clock.monotonic(), clock_behind)
        current = guard.status.get(magic)
        if current and guard.logged.get(magic) != current["reason"]:
            log_message(f"Spread koruması: {zone['symbol']} | magic {magic} | {current['reason']} | "
                        f"spread {current['spread']} | sınır {current['limit']}", "WARN" if current["blocked"] else "INFO")
            guard.logged[magic] = current["reason"]
        _log_limit_below_normal(guard, magic, zone, current)
    _clear_blocked(mt5, guard)
    guard.save()


def entry_allowed(mt5, magic):
    """Gönderimden hemen önce yeniden oku; yeni yüksek spread'de emirleri de temizle."""
    from src.core.state import state

    guard = state.spread_guard
    if magic not in guard.zones:
        return True
    zone = guard.zones[magic][1]
    spread, clock_behind = _read_spread(mt5, zone["symbol"], guard.infos)
    allowed = guard.evaluate(magic, spread, clock.monotonic(), clock_behind)
    if not allowed:
        _clear_blocked(mt5, guard)
    guard.save()
    return allowed
