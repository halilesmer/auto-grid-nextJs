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
- Ortak tarama (FRM-91, 1228-A7.4): aynı broker sunucusu + ürün + trend/kural ayarı bir kez taranır; sonuç her üyeye (kullanıcı, hesap) ayrı
  `evaluate`. Mumlar, kuyruk ve saat önbellekleri sunucuya göredir; farklı ayar mumları yeniden okumaz, yalnız hesaplamayı yineler. Mumlar
  (sunucu, ürün) üyelerinin erişimi olan herhangi bir hesabıyla okunur: cevap vermeyen terminalin yerine sıradaki hesap; o hesabın adı ya da
  numarası başka kullanıcının hiçbir çıktısına girmez. En çok kullanıcılı gruplar önce hesaplanır. Hafıza, geçmiş, kanallar, ayarlar ve kesinti
  sayacı (yalnız bütün hesaplar okuyamazsa artar) kişiye aittir; hafıza anahtarı `hesap|ürün` + ayar parmak izidir.
- Zaman dilimi önbelleği (`scanCadence` mantığı: yeni mumu başlamayan zaman dilimi yeniden okunmaz; M5 M15 takvimiyle).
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
import functools
import hashlib
import json
import os
import queue
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

from src.utils import formation_alarm_db as db
from src.utils import entered_alarm, telegram_bot, telegram_db, telegram_shots
from src.utils.atomic_json import UnreadableFile
from src.utils.worker_obs import obs_log

TICK_SEC = 30
FIRST_TICK_DELAY_SEC = 20
SLOT_SEC = 900  # M15
MAX_PRODUCTS_DEFAULT = 50
OUTAGE_SLOTS = 3  # ardışık okunamayan M15 dilimi
CLOSED_RECHECK_SEC = 60
SYNC_RETRY_SEC = 120  # M5'i henüz yüklenmemiş ürün bu kadar sonra yeniden okunur (her 30 sn'de pahalı okuma olmasın)
SYNCING = "syncing"  # `_read_symbol`: mumlar yükleniyor, bu kontrolde taranmaz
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


def _keep_shots(uid: str, turn: str, ids: list[int], notices: list[dict], places: list, symbol: str, scan: dict, pages: dict) -> None:
    """FRM-94: Telegram'a giden formasyon bildirimlerinin resmi için formasyon ve mumları. Hata bildirimi etkilemez."""
    try:
        if not (telegram_db.get_link(uid) or {}).get("active"):
            return
        for entry_id, n, place in zip(ids, notices, places):
            if (n.get("channels") or {}).get("telegram") and isinstance(place, int):
                hit = scan["hits"][place]
                telegram_shots.keep(entry_id, symbol, scan["at"], hit, pages[hit["tf"]], batch=f"{uid}|{turn}")
    except Exception as exc:  # noqa: BLE001
        obs_log.warning("[formation-alarm] picture data not kept: %s", type(exc).__name__)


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


def _loading(pages: list[dict], since: int) -> set[str]:
    """Arama penceresinde (`since`'den sonra) M5'i henüz okunamamış mumların geçici nedenleri. Tarayıcının boşluk kuralıyla aynı pencere
    (`gapInHistory`); `unavailable` boşluk sayılmaz."""
    return {m["reason"] for p in pages for m in p.get("clean_missing") or () if m.get("reason") in ("busy", "syncing") and m["to"] > since}


class _Product:
    """Bir broker sunucusunun bir ürünü, bu tur için: mumlar bir kez okunur, bütün ayar grupları aynı okumayı kullanır."""

    def __init__(self, server: str, symbol: str):
        self.server = server
        self.symbol = symbol
        self.readers: list[str] = []  # bu ürünü alarmında tutan, erişimi denetlenmiş hesaplar
        self.lock = threading.Lock()  # iki tarama iş parçacığı aynı ürünü aynı anda okumaz
        self.tail: str | None = None
        self.read: dict | str | None = None  # str: `SYNCING`
        self.read_done = False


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
        self._tf_cache: dict[tuple[str, str, str], tuple[int, int, int, list]] = {}  # (sunucu, ürün, zaman dilimi)
        self._entered_done: dict[tuple[str, str], int] = {}  # (kullanıcı, işlem anahtarı) -> kontrol edilen M15 dilimi
        self._entered_failing: dict[tuple[str, str], int] = {}  # ilk hesabın mumları bu dilimden beri okunamıyor
        self._entered_stop: set[tuple[str, str]] = set()  # Stop'u "İşlemdekiler" bildiren, okunabilen işlemler
        self._order_asked: set[tuple[str, str]] = set()  # (kullanıcı, emir anahtarı): işaretten sonra hemen arandı
        self._order_bad: dict[tuple[str, str], int] = {}  # (hesap, ürün) -> emir taramasında okunamadığı son dilim
        self._tail: dict[tuple[str, str], tuple[int, str, float]] = {}  # (sunucu, ürün) -> (dilim, sonuç, kontrol zamanı)
        self._reader: dict[str, str] = {}  # sunucu -> en son cevap veren hesap (ilk o denenir)
        self._fail_cost: dict[tuple[str, str], float] = {}  # (sunucu, hesap): başarısız okumanın süresi; başarıya kadar sona bırakılır, en yavaşı en sona
        self._sync_until: dict[tuple[str, str], float] = {}  # (sunucu, ürün): mumlar yüklenirken bu ana kadar yeniden okunmaz
        self._unread: set[tuple[str, str]] = set()  # bu kontrolde mumları okunamayan (sunucu, ürün)
        self._counts_lock = threading.Lock()
        self._counts: dict[str, int] = {}
        self._last_scan_turn: dict | None = None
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
        self._tl.touched = True  # `_with_reader`: cevap terminalden mi, önbellekten mi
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
    def _read_tail(self, account: dict, acc_id: str, symbol: str, slot: int, now: float, cached_ok: bool = True) -> str:
        """`fresh` (bu dilimde M15 mumu var), `closed` (yok: piyasa kapalı), `failed` (okunamadı)."""
        from src.utils.scan_service import read_pages

        key = (str(account.get("server") or ""), symbol)
        cached = self._tail.get(key) if cached_ok else None
        if cached and cached[0] == slot and (cached[1] == "fresh" or (cached[1] == "closed" and now - cached[2] < CLOSED_RECHECK_SEC)):
            return cached[1]
        # ikinci görüş (`cached_ok=False`) alt katmanın sunucu başına mum önbelleğini de atlar, yoksa aynı cevap döner
        rates = self._rates if cached_ok else functools.partial(self._rates, use_cache=False)
        try:
            pages = read_pages(rates, account, symbol, "M15", slot - 4 * SLOT_SEC, slot + SLOT_SEC)
        except Exception as exc:  # noqa: BLE001
            obs_log.info("[formation-alarm] tail read failed (%s): %s", account_label(acc_id), type(exc).__name__)
            return "failed"
        if any(p.get("missing") for p in pages):
            return "failed"
        latest = max((t for p in pages for t in p["t"]), default=None)
        result = "fresh" if latest is not None and latest >= slot else "closed"
        self._tail[key] = (slot, result, now)
        return result

    def _tail_or_none(self, account: dict, acc_id: str, symbol: str, slot: int, now: float, cached_ok: bool = True) -> str | None:
        result = self._read_tail(account, acc_id, symbol, slot, now, cached_ok)
        return None if result == "failed" else result

    def _read_symbol(self, account: dict, acc_id: str, symbol: str, server_now: float, offset: int, slot: int, now: float | None = None) -> dict | str | None:
        """Plan + zaman dilimi önbelleğiyle mumlar. Okunamazsa `None`; M5 hâlâ yükleniyorsa `SYNCING` (`_with_reader` bir hesap daha dener; o da
        tamamlayamazsa ürün bir süre yeniden okunmaz). Geçici eksik taşıyan okuma önbelleğe girmez (FRM-81): girseydi zaman dilimi dolana kadar (D1'de bir gün) her
        kontrolde aynı boşlukla taranır ve ürün hiç bildirim vermezdi."""
        from src.utils.scan_service import read_pages

        plan = self._svc().call("plan", symbol=symbol, serverNow=server_now, offsetSec=offset)
        pages: dict[str, list] = {}
        loading: set[str] = set()
        for req in plan["requests"]:
            tf = req["tf"]
            cadence = SLOT_SEC if tf == "M5" else TF_SEC[tf]  # M5 M15 takvimiyle (scanSymbol.ts)
            tf_slot = int(server_now // cadence) * cadence
            key = (str(account.get("server") or ""), symbol, tf)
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
            pages[tf] = read
            reasons = _loading(read, req.get("since", req["from"]))
            if reasons:
                loading |= reasons
                self._tf_cache.pop(key, None)
                continue
            self._tf_cache[key] = (tf_slot, req["from"], req["to"], read)
        product = (str(account.get("server") or ""), symbol)
        if "busy" in loading:
            return None  # bu terminal meşgul: sıradaki hesap
        if loading:
            self._sync_until[product] = (time.time() if now is None else now) + SYNC_RETRY_SEC
            return SYNCING
        self._sync_until.pop(product, None)
        return {"to": plan["to"], "pages": pages}

    def _reader_order(self, product: _Product) -> list[str]:
        """Önce en son cevap veren hesap; cevap vermemiş olanlar sona, yavaş başarısız olan en sona (asılı bir terminal ortak okuyucu
        süreci tutarken ötekiler hemen reddedilir: onlar bir sonraki kontrolde asılı olandan önce denenmeli)."""
        good = self._reader.get(product.server)

        def rank(acc_id: str):
            cost = self._fail_cost.get((product.server, acc_id))
            return (cost is not None, cost or 0.0, acc_id != good)

        return sorted(product.readers, key=rank)

    def _with_reader(self, product: _Product, accounts: dict[str, dict], read):
        """`read(hesap, kimlik)` sırayla her hesapla; `None` olmayan ilk sonuç döner, hepsi başarısızsa `None`. Erişim: `readers` yalnız bu
        turda `can_access_account` geçen satırlardan kurulur; `data_query` kuralı `get_rates` içinde aynen geçerlidir. `SYNCING`: bu
        terminalde mumlar yükleniyor, bir hesap daha denenir (yalnız bir: her denemesi pahalı olabilir)."""
        syncing = 0
        for acc_id in self._reader_order(product):
            self._tl.touched = False
            started = time.monotonic()
            out = read(accounts[acc_id], acc_id)
            key = (product.server, acc_id)
            if out == SYNCING:
                syncing += 1
                if syncing == 2:
                    break
                continue
            if out is not None:
                self._tl.reader = acc_id  # iki iş parçacığı `_reader`'ı değiştirir; ikinci görüş bu cevabı vereni dışlamalı
                if self._tl.touched:  # önbellekten gelen cevap hesap hakkında bir şey söylemez
                    self._reader[product.server] = acc_id
                    self._fail_cost.pop(key, None)
                return out
            self._fail_cost[key] = max(time.monotonic() - started, self._fail_cost.get(key, 0.0))
        return SYNCING if syncing else None

    def _second_opinion(self, product: _Product, accounts: dict[str, dict], first: str, slot: int, now: float) -> str:
        """Bir terminal "bu dilimde mum yok" dedi. Brokera bağlı olmayan terminal de böyle der ve o sunucudaki herkesi sustururdu:
        bir başka hesaba daha sorulur (yalnız bir tane: piyasa gerçekten kapalıysa her hesap sorulmaz)."""
        other = next((a for a in self._reader_order(product) if a != first), None)
        if other is not None and self._tail_or_none(accounts[other], other, product.symbol, slot, now, cached_ok=False) == "fresh":
            self._reader[product.server] = other
            return "fresh"
        return "closed"

    def _count(self, key: str, value: int = 1) -> None:
        with self._counts_lock:
            self._counts[key] = self._counts.get(key, 0) + value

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
            clocks: dict[str, tuple[float, int, str]] = {}  # sunucu -> (broker saati, fark, soran hesap)
            prepared: dict[str, dict] = {}
            attempts: dict[tuple[str, str], list[bool]] = {}
            products: dict[tuple[str, str], _Product] = {}
            groups: dict[tuple[str, str, str], list[tuple[_User, str]]] = {}  # (sunucu, ürün, ayar) -> (kullanıcı, hesap)
            preps: dict[str, dict] = {}
            self._unread.clear()
            self._counts = {"scans": 0, "calc_only": 0, "shared_groups": 0, "read_ms": 0, "scan_ms": 0}

            def server_of(acc_id: str) -> str:
                return str(accounts[acc_id].get("server") or "")

            def clock(acc_id: str) -> tuple[float, int, int]:
                server = server_of(acc_id)
                if server not in clocks:
                    clocks[server] = (*self._clock(acc_id, server, now), acc_id)
                server_now, offset, _ = clocks[server]
                return server_now, offset, int(server_now // SLOT_SEC) * SLOT_SEC

            # Önce girilen işlemler: sonuçları, taramanın hangi Stop'u ayrıca bildirmeyeceğini söyler
            entered_alarm.check(self, users, accounts, clock)

            for user in users:
                if not user.readable or not (user.products or user.order_products):
                    continue
                items = [*user.products, *user.order_products]
                # Okuyabilecek hesaplar: bu dilimde işi biten üyelerin hesabı da (yeni üyenin terminali cevap vermeyebilir)
                for acc_id, symbol in items:
                    product = products.setdefault((server_of(acc_id), symbol), _Product(server_of(acc_id), symbol))
                    if acc_id not in product.readers:
                        product.readers.append(acc_id)
                try:
                    ckey = json.dumps([user.trend_raw, user.rules_raw], sort_keys=True, default=str)
                    if ckey not in prepared:
                        prepared[ckey] = self._svc().call("prepare", trend=user.trend_raw, rules=user.rules_raw)
                    prep = prepared[ckey]
                except ScanServiceError as exc:
                    obs_log.warning("[formation-alarm] prepare failed: %s", exc)
                    continue
                preps[user.uid] = prep
                for acc_id, symbol in items:
                    if self._done.get((user.uid, acc_id, symbol)) == clock(acc_id)[2]:
                        continue
                    groups.setdefault((server_of(acc_id), symbol, prep["key"]), []).append((user, acc_id))
            # En çok kullanıcılı gruplar önce: tur M15 mumunu aşarsa geç kalan en az kişiyi ilgilendiren olsun
            ordered = sorted(groups.items(), key=lambda g: (-len({u.uid for u, _ in g[1]}), -len(g[1])))
            self._count("settings", len({preps[u.uid]["key"] for u in users if u.uid in preps}))
            self._count("shared_groups", sum(1 for _, members in ordered if len({u.uid for u, _ in members}) > 1))
            attempts_lock = threading.Lock()

            def note(uid: str, acc_id: str, ok: bool) -> None:
                with attempts_lock:
                    attempts.setdefault((uid, acc_id), []).append(ok)

            def work(group):
                """Bir grup: (sunucu, ürün) okuması paylaşılır, hesaplama ayar başına."""
                (server, symbol, pkey), members = group
                svc = self._acquire()
                try:
                    self._do_group(svc, products[(server, symbol)], accounts, pkey, members, clock(members[0][1]), preps, note, now)
                finally:
                    self._release(svc)

            for _, members in ordered:
                clock(members[0][1])  # Uhren vor den Threads lesen (das Wörterbuch wird nicht gleichzeitig beschrieben)
            n = self._services_wanted()
            self._ensure_pool()
            if n > 1 and len(ordered) > 1:
                with ThreadPoolExecutor(max_workers=n, thread_name_prefix="formation-alarm") as pool:
                    list(pool.map(work, ordered))
            else:
                for item in ordered:
                    work(item)
            self._count("unread", len(self._unread))
            self._accounts_by_id = accounts
            self._outages(attempts, {a: clock(a)[2] for _, a in attempts}, {u.uid: u.tg_accounts for u in users})
            self._prune(users)
            self._release_telegram()
            ms = round((time.monotonic() - t0) * 1000)
            # Die Runde war länger als ein M15-Abschnitt: die nächste Runde beginnt mit dem laufenden Abschnitt (der Stand wird verglichen, nichts geht verloren)
            over = any(int(self._clock(c[2], server, now)[0] // SLOT_SEC) != int(c[0] // SLOT_SEC) for server, c in clocks.items())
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

    def _do_group(self, svc, product: _Product, accounts: dict[str, dict], pkey: str, members: list, clk: tuple, preps: dict, note, now: float) -> None:
        """Bir (sunucu, ürün, ayar) grubu. Mumlar herhangi bir okuyucu hesapla bir kez okunur; hafıza, değerlendirme, geçmiş ve kanallar
        üyenin kendi hesabıyladır (`accounts[üyenin hesabı]`, hiçbir zaman okuyanınki)."""
        from src.utils.scan_service import ScanServiceError

        server_now, offset, slot = clk
        symbol = product.symbol

        def only_order(user: _User, acc_id: str) -> bool:  # yalnız emir için taranan ürün (1222-A6.2)
            return (acc_id, symbol) in user.order_products

        def unread(who: list) -> None:
            if who:
                self._unread.add((product.server, symbol))
            for u, acc_id in who:
                if (acc_id, symbol) in u.orders:
                    self._order_bad[(acc_id, symbol)] = slot
                if not only_order(u, acc_id):
                    note(u.uid, acc_id, False)

        def guarded(step):
            """Bir üyenin hatası grubun öteki üyelerini durdurmaz."""
            try:
                step()
            except ScanServiceError as exc:
                obs_log.warning("[formation-alarm] scan service: %s", exc)  # Deno hatası mum sorunu değildir: sayaç artmaz, bir sonraki kontrolde yeniden
            except Exception as exc:  # noqa: BLE001
                obs_log.warning("[formation-alarm] product failed: %s", type(exc).__name__)  # nur der Typ: Fehlertexte können eine Kontonummer tragen

        def run() -> None:
            memories: dict[tuple[str, str], dict | None] = {}
            for u, acc_id in members:
                guarded(lambda: memories.__setitem__((u.uid, acc_id), db.get_memory(u.uid, f"{acc_id}|{symbol}", pkey)))
            known = [(u, a) for u, a in members if (u.uid, a) in memories]
            with product.lock:
                if product.tail is None:
                    started = time.monotonic()
                    self._tl.touched = False
                    tail = self._with_reader(product, accounts, lambda account, a: self._tail_or_none(account, a, symbol, slot, now))
                    if tail == "closed" and self._tl.touched:
                        tail = self._second_opinion(product, accounts, self._tl.reader, slot, now)
                    product.tail = tail or "failed"
                    self._count("read_ms", round((time.monotonic() - started) * 1000))
            if product.tail == "failed":
                unread(known)
                return
            # Piyasa kapalı (bu dilimde yeni M15 mumu yok): hafızası olan ürün taranmaz, sayaç artmaz
            todo = [(u, a) for u, a in known if product.tail == "fresh" or (memories[(u.uid, a)] is None and not only_order(u, a))]
            if not todo:
                return
            with product.lock:
                reused = product.read_done
                if not reused:
                    started = time.monotonic()
                    if self._sync_until.get((product.server, symbol), 0.0) > now:
                        product.read = SYNCING
                    else:
                        product.read = self._with_reader(product, accounts, lambda account, a: self._read_symbol(account, a, symbol, server_now, offset, slot, now))
                    product.read_done = True
                    self._count("read_ms", round((time.monotonic() - started) * 1000))
            read = product.read
            scan = None
            if isinstance(read, dict):
                prep = preps[todo[0][0].uid]
                started = time.monotonic()
                scan = svc.call("scan", symbol=symbol, to=read["to"], trend=prep["trend"], rules=prep["rules"], pages=read["pages"])
                self._count("scan_ms", round((time.monotonic() - started) * 1000))
                self._count("scans")
                if reused:
                    self._count("calc_only")
            if scan is None or scan["gap"] is not None:
                # Okunamayan mum: karşılaştırma yok, hafıza korunur, sayaç artar
                unread(todo)
                return

            def member(u: _User, acc_id: str) -> None:
                self._order_bad.pop((acc_id, symbol), None)
                watched = entered_alarm.watch_orders(svc, u, acc_id, symbol, scan["hits"])
                if only_order(u, acc_id):
                    if watched:
                        self._done[(u.uid, acc_id, symbol)] = slot
                    return
                note(u.uid, acc_id, True)
                prefs = self._current_prefs(u)
                if prefs is None:
                    return  # kapatıldı ya da okunamadı: bildirim yok, hafıza korunur, ürün bu dilimde bitmiş sayılmaz
                out = svc.call("evaluate", accountId=acc_id, symbol=symbol, prefs=prefs, favoriteSymbols=u.favorites.get(acc_id, []), hits=scan["hits"], memory=memories[(u.uid, acc_id)], enteredStops=u.entered_stops)
                if out["ruled"]:
                    notices = out["notices"]
                    batch = "many" if len(notices) > MAX_SINGLE_NOTICES else "single"
                    scope = f"{acc_id}|{symbol}"
                    self._deliver(u.uid, accounts[acc_id], acc_id, server_now, notices, lambda extra: db.save_result(u.uid, acc_id, scope, pkey, out["memory"], notices, batch, extra=extra),
                                  lambda ids: _keep_shots(u.uid, self._turn_key, ids, notices, out.get("places") or [], symbol, scan, read["pages"]),
                                  muted=out.get("muted") or [])
                self._done[(u.uid, acc_id, symbol)] = slot

            for u, acc_id in todo:
                guarded(lambda: member(u, acc_id))

        guarded(run)

    def _deliver(self, uid: str, account: dict, acc_id: str, server_now: float, notices: list[dict], save, saved=None, muted: list[dict] | None = None) -> None:
        """Hafıza + geçmiş + Telegram kuyruğu tek işlemde (`save(extra)`), sonra `saved(kayıtlar)`, WebSocket ve durum listesi."""
        tg_extra = self._notice_extra(uid, account, server_now, notices, self._turn_key, muted or [])
        written: list[int] = []

        def capture(conn, ids):
            written.extend(ids)
            if tg_extra is not None:
                tg_extra(conn, ids)

        save(capture)
        if saved is not None and tg_extra is not None:
            saved(written)
        _push_notices(uid, acc_id, written)  # FRM-84: nach dem Commit; die Verbindungen des Benutzers bekommen die Karte
        for n in notices:
            self._recent.append({"user": uid, "account": account_label(acc_id), "symbol": n["symbol"], "form": n["form"], "tf": n["tf"], "side": n["side"], "events": n["events"], "at": int(time.time())})

    @staticmethod
    def _notice_extra(uid: str, account: dict, server_now: float, notices: list[dict], turn_key: str, muted: list[dict]):
        """FRM-82: Telegram kanalı açık bildirimler hafıza ve geçmişle aynı işlemde kuyruğa gider (anahtar yoksa hiçbir şey). Satırlar `held`
        bekler; tur sonunda `release_held` kullanıcının bu turdaki sayısına göre tek tek ya da tek özet mesaj olarak bırakır."""
        if not telegram_bot.configured() or not any((n.get("channels") or {}).get("telegram") for n in [*notices, *muted]):
            return None
        name = str(account.get("account_name") or "")
        return lambda conn, ids: telegram_db.enqueue_notices(conn, uid, ids, notices, name, int(server_now), time.time(), turn_key, muted)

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
        counts = dict(self._counts)
        if counts["scans"]:  # 30 sn sonraki boş kontrol ölçümü silmesin
            self._last_scan_turn = {"at": int(now), "ms": ms, "over_slot": over_slot, **counts}
        self._status = {"enabled": True, "ticks": self._status.get("ticks", 0) + 1, "last_tick_at": int(now), "last_turn_ms": ms, "turn_over_slot": over_slot, "services": self._services_wanted(), **counts, "last_scan_turn": self._last_scan_turn, "users": out}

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
