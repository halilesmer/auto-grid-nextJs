"""FRM-81: Formasyon alarmı taraması worker'da (plan 1219-A1, Faz 1).

Her M15 mumunda (30 sn'de bir kontrol, hesabın broker saatiyle) her kullanıcının alarm ürünleri taranır, kullanıcının
hafızasıyla karşılaştırılır ve bildirimler kullanıcının geçmişine yazılır (`formation_alarm_db`). Kanal yok (Telegram, WebSocket
Faz 2+); tarayıcı alarmı aynen çalışır. Karşılaştırma tarayıcıyla aynı TypeScript'tir (Deno servisinin `evaluate` komutu).

Kural özeti:
- Açılış anahtarı: ortam değişkeni `FORMATION_ALARM_WORKER` (1/true/yes/on). Varsayılan KAPALI.
- İş listesi: yönetici + `users_store` kullanıcıları; her biri için `formation_alarm` (`active`), `formation_alarm_rows` (ürün satırları,
  "Favoriler"), `analysis_trend`, `formation_rules`. Okunamayan tercih ya da favoriler dosyası, ya da kapalı alarm: o kullanıcı için tarama yok
  (okunamayanda hafıza korunur, sonraki turda yeniden denenir).
- Seçim (aşamalar, kanallar, zaman dilimleri, satırlar) her ürünün değerlendirmesinden önce yeniden okunur: tur sürerken yapılan değişiklik sıradaki üründen geçerlidir (1223-A1.1).
- Her turda `can_access_account` (A1.9): erişimi olmayan hesap satırı atlanır. Kullanıcı başına en çok 50 ürün (A1.7); fazlası atlanır, durumda görünür.
- Tekilleştirme: aynı hesap + ürün + trend/kural ayarı bir kez taranır, sonuç her kullanıcıya ayrı `evaluate`. Mumlar zaman dilimi önbelleğinden
  (`scanCadence` mantığı: yeni mumu başlamayan zaman dilimi yeniden okunmaz; M5 M15 takvimiyle).
- Yeni M15 mumu yoksa (piyasa kapalı) hafızası olan ürün taranmaz; sayaç artmaz. Hafızası olmayan ürün yine de bir kez sessizce hatırlanır.
- Brokerdaki geçmiş tarama penceresinden kısaysa (ilk mumdan önceki `unavailable`) bu boşluk değildir: eldeki mumlarla taranır (`_drop_history_start`).
- Okunamayan mum ya da `gap`: karşılaştırma yok, hafıza korunur. Bir hesapta bir M15 diliminde denenen ürünlerin hiçbiri okunamadıysa dilim
  başarısızdır (aynı dilimdeki 30 sn'lik yeniden denemeler bir kez sayılır); 3 başarısız dilim üst üste (~45 dk) = durum `stopped` (Faz 2 mesajı
  bunu okuyacak); piyasa kapalı dilim sayılmaz; okunan bir ürün sayacı sıfırlar.
- Hafıza ve bildirimler tek işlemde yazılır; hafıza trend/kural parmak iziyle birlikte durur (parmak izi değişirse sessiz baseline).
- Girilen işlemler (FRM-86, `entered_alarm.py`): kullanıcının "işleme girdim" işaretleri taramadan önce TP1/TP2/Stop için kontrol edilir; "İşlemdekiler" Stop'u
  açık bir işlemin Stop aşaması ayrıca bildirilmez.
Hesap numarası loga ve duruma yazılmaz (durumda kısaltılmış özet kimliği).
"""
from __future__ import annotations

import atexit
import hashlib
import json
import os
import queue
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

from src.utils import formation_alarm_db as db
from src.utils import entered_alarm, telegram_bot, telegram_db
from src.utils.atomic_json import UnreadableFile
from src.utils.worker_obs import obs_log

TICK_SEC = 30
FIRST_TICK_DELAY_SEC = 20
SLOT_SEC = 900  # M15
MAX_PRODUCTS_DEFAULT = 50
OUTAGE_SLOTS = 3  # ardışık okunamayan M15 dilimi
CLOSED_RECHECK_SEC = 60
MAX_SINGLE_NOTICES = 3  # alarmNotify.ts
TF_SEC = {"D1": 86400, "H4": 14400, "H1": 3600, "M15": 900, "M5": 300}
RECENT_NOTICES = 20
MAX_SERVICES = 2
TELEGRAM_BIT = 1 << 9  # alarmRows.ts: Bit 9 = Telegram, gesetzt = an


def enabled() -> bool:
    return os.environ.get("FORMATION_ALARM_WORKER", "").strip().lower() in ("1", "true", "yes", "on")


def max_products() -> int:
    try:
        return max(1, int(os.environ.get("FORMATION_ALARM_MAX_PRODUCTS", MAX_PRODUCTS_DEFAULT)))
    except ValueError:
        return MAX_PRODUCTS_DEFAULT


def service_count() -> int:
    """Anzahl der Deno-Dienste (FORMATION_ALARM_SERVICES): 1 (Standard) oder 2; mehr wird auf 2 begrenzt."""
    try:
        return min(MAX_SERVICES, max(1, int(os.environ.get("FORMATION_ALARM_SERVICES", 1))))
    except ValueError:
        return 1


def account_label(account_id: str) -> str:
    """Duruma ve loga giden kısaltılmış kimlik: hesap numarası değil, özetinin başı."""
    return "acc-" + hashlib.sha256(str(account_id).encode("utf-8")).hexdigest()[:6]


# FRM-84: Meldungs-Senke (ws_server): bekommt (Benutzer, Einträge) nach dem Schreiben; ohne Senke (Tests, kein WebSocket) passiert nichts
_notice_sink = None


def set_notice_sink(fn) -> None:
    global _notice_sink
    _notice_sink = fn


def _push_notices(uid: str, account_id: str, ids: list[int]) -> None:
    sink = _notice_sink
    if sink is None or not ids:
        return
    try:
        entries = [e for e in (db.get_history_entry(uid, i) for i in ids) if e is not None]
        sink(uid, account_id, entries)
    except Exception as exc:  # noqa: BLE001  (eine fehlgeschlagene Zustellung darf die Suche nicht stoppen; Verlauf und Telegram sind schon geschrieben)
        obs_log.warning("[formation-alarm] push failed: %s", type(exc).__name__)


def _drop_history_start(pages: list[dict]) -> list[dict] | None:
    """Pencerede kendisinden önce hiç mum olmayan `unavailable` aralıklar "veri burada başlıyor" demektir (brokerdaki geçmiş pencereden kısa):
    atılır, tarayıcıdaki gibi eldeki mumlarla taranır. Başka bir eksik aralık (ilk mumdan sonra, ya da `syncing`/`busy`/`error`, ya da hiç mum
    yok) kalırsa `None`: okunamadı. Sayfalar değiştirilmez, kopyaları döner (cevap `get_rates` önbelleğinde durabilir)."""
    first = min((t for p in pages for t in p["t"]), default=None)
    out: list[dict] = []
    for page in pages:
        for m in page.get("missing") or ():
            if first is None or not (isinstance(m, dict) and m.get("reason") == "unavailable" and m["to"] <= first):
                return None
        out.append({**page, "missing": []})
    return out


class _User:
    """Bir kullanıcının bu turdaki işi."""

    def __init__(self, principal):
        self.principal = principal
        self.uid: str = principal.user_id
        self.prefs: dict = {}  # evaluate'e giden alanlar
        self.products: list[tuple[str, str]] = []
        self.skipped: list[tuple[str, str]] = []
        self.favorites: dict[str, list[str]] = {}
        self.trend_raw = None
        self.rules_raw = None
        self.locale: str | None = None
        self.accounts: list[str] = []  # alarm satırı olan, erişilebilen hesaplar
        self.entered_stops: list[str] = []  # Stop'u "İşlemdekiler" ile bildirilen işlemler (FRM-86)
        self.orders: dict[tuple[str, str], list[dict]] = {}  # (hesap, ürün) -> bu taramada aranan emir işaretleri (1222-A6.2)
        self.order_products: list[tuple[str, str]] = []  # yalnız emir için taranan ürünler (aşama bildirimi ve kesinti sayacı yok)
        self.tg_accounts: set[str] = set()  # Telegram-Kanalı açık satırı olan hesaplar (kesinti mesajı için)
        self.readable = True
        self.active = True


class FormationAlarmWorker:
    def __init__(self, service=None, get_rates=None, accounts_fn=None, users_fn=None, prefs_fn=None, favorites_fn=None, clock_fn=None, limit: int | None = None, services: int | None = None):
        self._service = service
        self._n_services = services
        self._pool: queue.Queue | None = None
        self._tl = threading.local()
        self._get_rates = get_rates
        self._accounts_fn = accounts_fn
        self._users_fn = users_fn
        self._prefs_fn = prefs_fn
        self._favorites_fn = favorites_fn
        self._clock_fn = clock_fn
        self._limit = limit
        self._done: dict[tuple[str, str, str], int] = {}  # (kullanıcı, hesap, ürün) -> işlenen M15 dilimi
        self._tf_cache: dict[tuple[str, str, str], tuple[int, int, int, list]] = {}
        self._entered_done: dict[tuple[str, str], int] = {}  # (kullanıcı, işlem anahtarı) -> kontrol edilen M15 dilimi
        self._entered_failing: dict[tuple[str, str], int] = {}  # ilk hesabın mumları bu dilimden beri okunamıyor
        self._entered_stop: set[tuple[str, str]] = set()  # Stop'u "İşlemdekiler" bildiren, okunabilen işlemler
        self._order_asked: set[tuple[str, str]] = set()  # (kullanıcı, emir anahtarı): işaretten sonra hemen arandı
        self._order_bad: dict[tuple[str, str], int] = {}  # (hesap, ürün) -> emir taramasında okunamadığı son dilim
        self._tail: dict[tuple[str, str], tuple[int, str, float]] = {}  # (hesap, ürün) -> (dilim, sonuç, kontrol zamanı)
        self._status: dict = {"enabled": True, "ticks": 0, "last_tick_at": None, "last_turn_ms": None, "users": {}}
        self._recent: deque[dict] = deque(maxlen=RECENT_NOTICES)
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._run_lock = threading.Lock()
        self._accounts_by_id: dict[str, dict] = {}
        self._turn_key = "0"

    # ------------------------------------------------------------ bağımlılıklar
    def _svc(self):
        own = getattr(self._tl, "svc", None)
        if own is not None:
            return own
        if self._service is None:
            from src.utils.scan_service import get_service

            self._service = get_service()
        return self._service

    def _rates(self, *args, **kwargs):
        if self._get_rates is not None:
            return self._get_rates(*args, **kwargs)
        from src.utils import market_sync

        return market_sync.get_rates(*args, **kwargs)

    def _accounts(self) -> list[dict]:
        if self._accounts_fn is not None:
            return self._accounts_fn()
        from src.api.helpers import _load_accounts

        return _load_accounts()

    def _users(self):
        from src.api.auth import ADMIN, ROLE_USER, Principal

        if self._users_fn is not None:
            records = self._users_fn()
        else:
            from src.api import users_store

            records = users_store.load_users()
        principals = [ADMIN]
        for rec in records:
            principals.append(Principal(user_id=str(rec["id"]), name=str(rec.get("name") or ""), role=ROLE_USER))
        return principals

    def _prefs(self, uid: str) -> dict | None:
        if self._prefs_fn is not None:
            return self._prefs_fn(uid)
        from src.api.user_prefs import read_user_prefs

        return read_user_prefs(uid)

    def _favorites(self, account_id: str) -> list[str]:
        if self._favorites_fn is not None:
            return self._favorites_fn(account_id)
        from src.api.favorites import _read

        return _read(account_id)

    def _clock(self, account_id: str, server: str, now: float) -> tuple[float, int]:
        """Broker saati ve farkı; ölçüm yoksa gerçek zaman (fark 0; M15 sınırı tam saat farklarında aynı kalır).

        Önce kayıttaki uzlaşı (`consensus_broker_offset`): `/clock` belleği ve son kayıt satırı piyasa kapalıyken bayat tick'ten
        gelebilir (VPS 2026-12-20: −34,5 sa, alarm 34 sa hafta sonu aralığını okudu). Kayıt yoksa `_clock_now`."""
        if self._clock_fn is not None:
            out = self._clock_fn(account_id, server)
        else:
            from src.api.market import _clock_now
            from src.utils.market_db import MarketDbUnavailable, consensus_broker_offset

            try:
                offset = consensus_broker_offset(server) if server else None
            except MarketDbUnavailable:
                offset = None
            out = (time.time() + offset, offset) if offset is not None else _clock_now(account_id, server)
        if out[0] is None or out[1] is None:
            return now, 0
        return float(out[0]), int(out[1])

    # ------------------------------------------------------------ iş listesi
    def _build_user(self, principal, accounts: dict[str, dict]) -> _User:
        from src.api.access import can_access_account

        user = _User(principal)
        prefs = self._prefs(user.uid)
        if prefs is None:
            user.readable = False
            return user
        alarm = prefs.get("formation_alarm")
        user.prefs = {"formation_alarm": alarm, "formation_alarm_rows": prefs.get("formation_alarm_rows")}
        user.active = not (isinstance(alarm, dict) and alarm.get("active") is False)
        trend = prefs.get("analysis_trend")
        rules = prefs.get("formation_rules")
        user.trend_raw = trend.get("trend") if isinstance(trend, dict) else None
        user.rules_raw = rules.get("rules") if isinstance(rules, dict) else None
        locale = prefs.get("locale")
        user.locale = locale.get("locale") if isinstance(locale, dict) and isinstance(locale.get("locale"), str) else None
        rows = prefs.get("formation_alarm_rows")
        if not user.active or not isinstance(rows, dict):
            return user
        wanted: list[tuple[str, str]] = []
        for acc_id in sorted(rows):
            entry = rows[acc_id]
            if not isinstance(entry, dict):
                continue
            account = accounts.get(str(acc_id))
            # A1.9: her turda erişim; hesap yoksa ya da sunucusu yoksa (mumlar sunucuya aittir) satır atlanır
            if account is None or not str(account.get("server") or "").strip() or not can_access_account(principal, str(acc_id)):
                continue
            user.accounts.append(str(acc_id))
            own = entry.get("rows")
            symbols = sorted(s for s in own if isinstance(s, str)) if isinstance(own, dict) else []
            if (entry.get("fav") is True and isinstance(alarm, dict) and alarm.get("telegram") is True) or (
                isinstance(own, dict) and any(isinstance(m, int) and not isinstance(m, bool) and m & TELEGRAM_BIT for m in own.values())
            ):
                user.tg_accounts.add(str(acc_id))
            if entry.get("fav") is True:
                try:
                    favs = [s for s in self._favorites(str(acc_id)) if isinstance(s, str)]
                except UnreadableFile as exc:  # boş liste sanılırsa hafıza silinir: kullanıcının turu atlanır (tarama, girilen işlemler, budama)
                    obs_log.warning("[formation-alarm] favorites unreadable (%s): %s", account_label(acc_id), exc)
                    user.readable = False
                    return user
                user.favorites[str(acc_id)] = favs
                symbols += sorted(s for s in set(favs) if s not in symbols)
            wanted += [(str(acc_id), s) for s in symbols]
        limit = self._limit if self._limit is not None else max_products()
        user.products, user.skipped = wanted[:limit], wanted[limit:]
        return user

    # ------------------------------------------------------------ okuma
    def _read_tail(self, account: dict, acc_id: str, symbol: str, slot: int, now: float) -> str:
        """`fresh` (bu dilimde M15 mumu var), `closed` (yok: piyasa kapalı), `failed` (okunamadı)."""
        from src.utils.scan_service import read_pages

        key = (acc_id, symbol)
        cached = self._tail.get(key)
        if cached and cached[0] == slot and (cached[1] == "fresh" or (cached[1] == "closed" and now - cached[2] < CLOSED_RECHECK_SEC)):
            return cached[1]
        try:
            pages = read_pages(self._rates, account, symbol, "M15", slot - 4 * SLOT_SEC, slot + SLOT_SEC)
        except Exception as exc:  # noqa: BLE001
            obs_log.info("[formation-alarm] tail read failed (%s): %s", account_label(acc_id), type(exc).__name__)
            return "failed"
        if any(p.get("missing") for p in pages):
            return "failed"
        latest = max((t for p in pages for t in p["t"]), default=None)
        result = "fresh" if latest is not None and latest >= slot else "closed"
        self._tail[key] = (slot, result, now)
        return result

    def _read_symbol(self, account: dict, acc_id: str, symbol: str, server_now: float, offset: int, slot: int) -> dict | None:
        """Plan + zaman dilimi önbelleğiyle mumlar. Okunamazsa `None`."""
        from src.utils.scan_service import read_pages

        plan = self._svc().call("plan", symbol=symbol, serverNow=server_now, offsetSec=offset)
        pages: dict[str, list] = {}
        for req in plan["requests"]:
            tf = req["tf"]
            cadence = SLOT_SEC if tf == "M5" else TF_SEC[tf]  # M5 M15 takvimiyle (scanSymbol.ts)
            tf_slot = int(server_now // cadence) * cadence
            key = (acc_id, symbol, tf)
            hit = self._tf_cache.get(key)
            if hit and hit[0] == tf_slot and hit[1] == req["from"] and hit[2] == req["to"]:
                pages[tf] = hit[3]
                continue
            try:
                read = read_pages(self._rates, account, symbol, tf, req["from"], req["to"])
            except Exception as exc:  # noqa: BLE001
                obs_log.info("[formation-alarm] read failed (%s): %s", account_label(acc_id), type(exc).__name__)
                self._tf_cache.pop(key, None)
                return None
            read = _drop_history_start(read)
            if read is None:
                self._tf_cache.pop(key, None)
                return None
            self._tf_cache[key] = (tf_slot, req["from"], req["to"], read)
            pages[tf] = read
        return {"to": plan["to"], "pages": pages}

    # ------------------------------------------------------------ tur
    def run_once(self, now: float | None = None) -> dict:
        """Bir kontrol turu (engelleyici). Dönen: durum özeti (testler için)."""
        from src.utils.scan_service import ScanServiceError

        with self._run_lock:
            t0 = time.monotonic()
            now = time.time() if now is None else now
            self._turn_key = f"{time.time_ns()}"  # FRM-82: Telegram toplu gönderiminin turu
            try:
                accounts = {str(a.get("id")): a for a in self._accounts()}
                principals = self._users()
            except Exception as exc:  # noqa: BLE001  (hesap ya da kullanıcı listesi okunamadı: bu tur hiçbir şey yapılmaz)
                obs_log.warning("[formation-alarm] lists unreadable: %s", type(exc).__name__)
                return self._status
            users: list[_User] = []
            for principal in principals:
                try:
                    users.append(self._build_user(principal, accounts))
                except Exception as exc:  # noqa: BLE001
                    obs_log.warning("[formation-alarm] user work list failed: %s", type(exc).__name__)
            clocks: dict[str, tuple[float, int]] = {}
            prepared: dict[str, dict] = {}
            attempts: dict[tuple[str, str], list[bool]] = {}
            groups: dict[tuple[str, str, str], list[_User]] = {}
            preps: dict[str, dict] = {}

            def clock(acc_id: str) -> tuple[float, int, int]:
                if acc_id not in clocks:
                    clocks[acc_id] = self._clock(acc_id, str(accounts[acc_id].get("server") or ""), now)
                server_now, offset = clocks[acc_id]
                return server_now, offset, int(server_now // SLOT_SEC) * SLOT_SEC

            # Önce girilen işlemler: sonuçları, taramanın hangi Stop'u ayrıca bildirmeyeceğini söyler
            entered_alarm.check(self, users, accounts, clock)

            for user in users:
                if not user.readable or not (user.products or user.order_products):
                    continue
                try:
                    ckey = json.dumps([user.trend_raw, user.rules_raw], sort_keys=True, default=str)
                    if ckey not in prepared:
                        prepared[ckey] = self._svc().call("prepare", trend=user.trend_raw, rules=user.rules_raw)
                    prep = prepared[ckey]
                except ScanServiceError as exc:
                    obs_log.warning("[formation-alarm] prepare failed: %s", exc)
                    continue
                preps[user.uid] = prep
                for acc_id, symbol in [*user.products, *user.order_products]:
                    if self._done.get((user.uid, acc_id, symbol)) == clock(acc_id)[2]:
                        continue
                    groups.setdefault((acc_id, symbol, prep["key"]), []).append(user)
            units: dict[tuple[str, str], list[tuple[str, list[_User]]]] = {}
            for (acc_id, symbol, pkey), members in groups.items():
                units.setdefault((acc_id, symbol), []).append((pkey, members))
            attempts_lock = threading.Lock()

            def note(uid: str, acc_id: str, ok: bool) -> None:
                with attempts_lock:
                    attempts.setdefault((uid, acc_id), []).append(ok)

            def work(unit):
                """Ein (Konto, Produkt): seine Gruppen nacheinander (Speicher und Lesen sind je Produkt eigen)."""
                (acc_id, symbol), variants = unit
                svc = self._acquire()
                try:
                    for pkey, members in variants:
                        self._do_group(svc, accounts[acc_id], acc_id, symbol, pkey, members, clock(acc_id), preps, note, now)
                finally:
                    self._release(svc)

            for acc_id, _ in units:
                clock(acc_id)  # Uhren vor den Threads lesen (das Wörterbuch wird nicht gleichzeitig beschrieben)
            n = self._services_wanted()
            self._ensure_pool()
            if n > 1 and len(units) > 1:
                with ThreadPoolExecutor(max_workers=n, thread_name_prefix="formation-alarm") as pool:
                    list(pool.map(work, units.items()))
            else:
                for item in units.items():
                    work(item)
            self._accounts_by_id = accounts
            self._outages(attempts, {a: int(c[0] // SLOT_SEC) * SLOT_SEC for a, c in clocks.items()}, {u.uid: u.tg_accounts for u in users})
            self._prune(users)
            self._release_telegram()
            ms = round((time.monotonic() - t0) * 1000)
            # Die Runde war länger als ein M15-Abschnitt: die nächste Runde beginnt mit dem laufenden Abschnitt (der Stand wird verglichen, nichts geht verloren)
            over = any(int(self._clock(a, str(accounts[a].get("server") or ""), now)[0] // SLOT_SEC) != int(c[0] // SLOT_SEC) for a, c in clocks.items())
            self._publish(users, ms, now, over)
            return self._status

    def _services_wanted(self) -> int:
        return self._n_services if self._n_services is not None else service_count()

    def _ensure_pool(self) -> None:
        """Becken der Dienste: Dienst 1 ist der gemeinsame (`get_service`), Dienst 2 ein eigener Prozess (FORMATION_ALARM_SERVICES). Vor den Threads gebaut."""
        if self._pool is not None:
            return
        from src.utils.scan_service import ScanService

        pool: queue.Queue = queue.Queue()
        base = self._svc_default()
        pool.put(base)
        for _ in range(self._services_wanted() - 1):
            extra = ScanService(deno_dir=getattr(base, "_deno_dir", None))  # gleicher Übersetzungs-Cache
            atexit.register(extra.close)
            pool.put(extra)
        self._pool = pool

    def _acquire(self):
        self._ensure_pool()
        svc = self._pool.get()
        self._tl.svc = svc
        return svc

    def _release(self, svc) -> None:
        self._tl.svc = None
        self._pool.put(svc)

    def _svc_default(self):
        self._tl.svc = None
        return self._svc()

    def _current_prefs(self, user: _User) -> dict | None:
        """Kullanıcının seçimi değerlendirmeden hemen önce yeniden okunur (1223-A1.1): bir tur 2 dakika sürebilir, tur başındaki seçimle
        kapatılmış bir aşama kalan ürünlerde hâlâ bildirilirdi. `None`: alarm kapatılmış ya da dosya okunamıyor. `user` değişmez (iki iş parçacığı okur)."""
        prefs = self._prefs(user.uid)
        if prefs is None:
            return None
        alarm = prefs.get("formation_alarm")
        if isinstance(alarm, dict) and alarm.get("active") is False:
            return None
        return {"formation_alarm": alarm, "formation_alarm_rows": prefs.get("formation_alarm_rows")}

    def _do_group(self, svc, account: dict, acc_id: str, symbol: str, pkey: str, members: list, clk: tuple, preps: dict, note, now: float) -> None:
        from src.utils.scan_service import ScanServiceError

        server_now, offset, slot = clk
        scope = f"{acc_id}|{symbol}"
        extra = {u.uid for u in members if (acc_id, symbol) in u.order_products}  # yalnız emir için (1222-A6.2)

        def unread(who: list) -> None:
            if any((acc_id, symbol) in u.orders for u in who):
                self._order_bad[(acc_id, symbol)] = slot
            for u in who:
                if u.uid not in extra:
                    note(u.uid, acc_id, False)

        try:
            memories = {u.uid: db.get_memory(u.uid, scope, pkey) for u in members}
            tail = self._read_tail(account, acc_id, symbol, slot, now)
            if tail == "failed":
                unread(members)
                return
            # Piyasa kapalı (bu dilimde yeni M15 mumu yok): hafızası olan ürün taranmaz, sayaç artmaz
            todo = [u for u in members if tail == "fresh" or (memories[u.uid] is None and u.uid not in extra)]
            if not todo:
                return
            read = self._read_symbol(account, acc_id, symbol, server_now, offset, slot)
            scan = None
            if read is not None:
                prep = preps[todo[0].uid]
                scan = svc.call("scan", symbol=symbol, to=read["to"], trend=prep["trend"], rules=prep["rules"], pages=read["pages"])
            if read is None or scan["gap"] is not None:
                # Okunamayan mum: karşılaştırma yok, hafıza korunur, sayaç artar
                unread(todo)
                return
            self._order_bad.pop((acc_id, symbol), None)
            for u in todo:
                watched = entered_alarm.watch_orders(svc, u, acc_id, symbol, scan["hits"])
                if u.uid in extra:
                    if watched:
                        self._done[(u.uid, acc_id, symbol)] = slot
                    continue
                note(u.uid, acc_id, True)
                prefs = self._current_prefs(u)
                if prefs is None:
                    continue  # kapatıldı ya da okunamadı: bildirim yok, hafıza korunur, ürün bu dilimde bitmiş sayılmaz
                out = svc.call("evaluate", accountId=acc_id, symbol=symbol, prefs=prefs, favoriteSymbols=u.favorites.get(acc_id, []), hits=scan["hits"], memory=memories[u.uid], enteredStops=u.entered_stops)
                if out["ruled"]:
                    notices = out["notices"]
                    batch = "many" if len(notices) > MAX_SINGLE_NOTICES else "single"
                    self._deliver(u.uid, account, acc_id, server_now, notices, lambda extra, _out=out, _u=u: db.save_result(_u.uid, acc_id, scope, pkey, _out["memory"], notices, batch, extra=extra))
                self._done[(u.uid, acc_id, symbol)] = slot
        except ScanServiceError as exc:
            obs_log.warning("[formation-alarm] scan service: %s", exc)  # Deno hatası mum sorunu değildir: sayaç artmaz, bir sonraki kontrolde yeniden
        except Exception as exc:  # noqa: BLE001
            obs_log.warning("[formation-alarm] product failed: %s", type(exc).__name__)  # nur der Typ: Fehlertexte können eine Kontonummer tragen

    def _deliver(self, uid: str, account: dict, acc_id: str, server_now: float, notices: list[dict], save) -> None:
        """Hafıza + geçmiş + Telegram kuyruğu tek işlemde (`save(extra)`), sonra WebSocket ve durum listesi."""
        tg_extra = self._notice_extra(uid, account, server_now, notices, self._turn_key)
        written: list[int] = []

        def capture(conn, ids):
            written.extend(ids)
            if tg_extra is not None:
                tg_extra(conn, ids)

        save(capture)
        _push_notices(uid, acc_id, written)  # FRM-84: nach dem Commit; die Verbindungen des Benutzers bekommen die Karte
        for n in notices:
            self._recent.append({"user": uid, "account": account_label(acc_id), "symbol": n["symbol"], "form": n["form"], "tf": n["tf"], "side": n["side"], "events": n["events"], "at": int(time.time())})

    @staticmethod
    def _notice_extra(uid: str, account: dict, server_now: float, notices: list[dict], turn_key: str):
        """FRM-82: Telegram kanalı açık bildirimler hafıza ve geçmişle aynı işlemde kuyruğa gider (anahtar yoksa hiçbir şey). Satırlar `held`
        bekler; tur sonunda `release_held` kullanıcının bu turdaki sayısına göre tek tek ya da tek özet mesaj olarak bırakır."""
        if not telegram_bot.configured() or not any((n.get("channels") or {}).get("telegram") for n in notices):
            return None
        name = str(account.get("account_name") or "")
        return lambda conn, ids: telegram_db.enqueue_notices(conn, uid, ids, notices, name, int(server_now), time.time(), turn_key)

    @staticmethod
    def _release_telegram() -> None:
        try:
            telegram_db.release_held(time.time())
        except Exception as exc:  # noqa: BLE001  (gönderme thread'i 15 dk sonra artığı bırakır)
            obs_log.warning("[formation-alarm] telegram release failed: %s", type(exc).__name__)

    def _outage_extra(self, uid: str, acc_id: str, kind: str, slot: int, tg: dict[str, set[str]] | None, last_ok: int = 0, failures: int = 0):
        """A1.7: `stopped` ve düzelme geçişi tek mesaj (yalnız bu hesapta Telegram satırı olan kullanıcıya; ad = hesap adı)."""
        if not telegram_bot.configured() or tg is None or acc_id not in tg.get(uid, set()):
            return None
        name = str((self._accounts_by_id.get(acc_id) or {}).get("account_name") or "")
        key = f"outage:{uid}:{account_label(acc_id)}:{slot}:{kind}"
        # A3.9: son başarılı dilim, kesinti sayısı ve (düzelmede) dönüş dilimi; hepsi broker saati, hesap numarası yok
        info = {"last_ok": last_ok, "failures": failures, "until": slot}
        return lambda conn: telegram_db.enqueue_outage(conn, uid, f"outage_{kind}", key, name, time.time(), info)

    def _outages(self, attempts: dict[tuple[str, str], list[bool]], slots: dict[str, int], tg: dict[str, set[str]] | None = None) -> None:
        """Kesinti sayacı M15 dilimini sayar, 30 sn'lik kontrolü değil: aynı dilimdeki yeniden denemeler bir kez sayılır.
        Bir dilimde denenen ürünlerin hepsi okunamadıysa dilim başarısızdır; 3 başarısız dilim üst üste = `stopped` (~45 dk).
        Piyasa kapalı dilimde deneme yoktur, dilim sayılmaz. Bir okunan ürün sayacı sıfırlar."""
        for (uid, acc_id), oks in attempts.items():
            try:
                cur = db.get_outage(uid, acc_id)
                slot = slots[acc_id]
                if any(oks):
                    new = {"failures": 0, "state": "ok", "slot": cur["slot"], "last_ok": slot}
                elif cur["slot"] == slot and cur["failures"] > 0:
                    continue  # bu dilim zaten sayıldı
                else:
                    failures = cur["failures"] + 1
                    new = {"failures": failures, "state": "stopped" if failures >= OUTAGE_SLOTS else cur["state"], "slot": slot, "last_ok": cur["last_ok"]}
                if new != cur:
                    kind = "stopped" if new["state"] == "stopped" and cur["state"] != "stopped" else "resumed" if cur["state"] == "stopped" and new["state"] == "ok" else None
                    extra = self._outage_extra(uid, acc_id, kind, slot, tg, cur["last_ok"], max(cur["failures"], new["failures"])) if kind else None
                    db.set_outage(uid, acc_id, new["failures"], new["state"], new["slot"], extra=extra, last_ok=new["last_ok"])
            except Exception as exc:  # noqa: BLE001
                obs_log.warning("[formation-alarm] outage state failed: %s", type(exc).__name__)

    def _prune(self, users: list[_User]) -> None:
        """Artık alarm ürünü olmayanların hafızası düşer (kapalı alarm, kalkan erişim, silinen satır): yeniden açılınca sessiz baseline."""
        for user in users:
            if not user.readable:
                continue
            try:
                keep = {f"{a}|{s}" for a, s in user.products}
                for acc_id in db.memory_accounts(user.uid) | {a for a, _ in user.products}:
                    db.prune_memory(user.uid, acc_id, keep)
                live = {*user.products, *user.order_products}
                for key in [k for k in self._done if k[0] == user.uid and (k[1], k[2]) not in live]:
                    del self._done[key]
            except Exception as exc:  # noqa: BLE001
                obs_log.warning("[formation-alarm] prune failed: %s", type(exc).__name__)

    # ------------------------------------------------------------ durum
    def _publish(self, users: list[_User], ms: int, now: float, over_slot: bool = False) -> None:
        out: dict[str, dict] = {}
        for user in users:
            info: dict = {"readable": user.readable, "active": user.active, "products": len(user.products), "skipped": [{"account": account_label(a), "symbol": s} for a, s in user.skipped], "accounts": {}}
            if user.locale:
                info["locale"] = user.locale
            for acc_id in sorted({a for a, _ in user.products}):
                try:
                    info["accounts"][account_label(acc_id)] = db.get_outage(user.uid, acc_id)
                except Exception:  # noqa: BLE001
                    pass
            out[user.uid] = info
        self._status = {"enabled": True, "ticks": self._status.get("ticks", 0) + 1, "last_tick_at": int(now), "last_turn_ms": ms, "turn_over_slot": over_slot, "services": self._services_wanted(), "users": out}

    def status(self) -> dict:
        return {**self._status, "running": self._thread is not None and self._thread.is_alive(), "max_products": self._limit if self._limit is not None else max_products(), "recent_notices": list(self._recent)}

    # ------------------------------------------------------------ thread
    def start(self) -> threading.Thread:
        if self._thread is not None and self._thread.is_alive():
            return self._thread
        self._stop.clear()

        def loop():
            if self._stop.wait(FIRST_TICK_DELAY_SEC):
                return
            while True:
                try:
                    self.run_once()
                except Exception as exc:  # noqa: BLE001
                    obs_log.warning("[formation-alarm] turn failed: %s", type(exc).__name__)
                if self._stop.wait(TICK_SEC):
                    return

        self._thread = threading.Thread(target=loop, name="formation-alarm", daemon=True)
        self._thread.start()
        return self._thread

    def stop(self) -> None:
        self._stop.set()


_worker: FormationAlarmWorker | None = None
_worker_lock = threading.Lock()


def get_worker() -> FormationAlarmWorker:
    global _worker
    with _worker_lock:
        if _worker is None:
            _worker = FormationAlarmWorker()
        return _worker


def start_if_enabled() -> threading.Thread | None:
    """`main.py` startup: anahtar kapalıysa thread başlamaz."""
    if not enabled():
        return None
    obs_log.info("[formation-alarm] worker scan on")
    return get_worker().start()


def status() -> dict:
    if not enabled() and _worker is None:
        return {"enabled": False, "running": False, "users": {}, "recent_notices": [], "max_products": max_products()}
    return get_worker().status()
