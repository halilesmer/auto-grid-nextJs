# src/utils/market_sync.py
"""MT5 → veritabanı: mumlar ve deal'ler yalnızca eksik parçalar için, ihtiyaç anında çekilir.

docs/analyse-regeln.md §3 ve §8:
- Mum aralığı durumları: complete (ilk ve son gelen mum arası), gap_confirmed (iki gelen mum
  arasındaki boşluk: hafta sonu, tatil, günlük ara), unavailable (ilk mumdan önce / son mumdan sonra
  hiçbir şey yok: 24 saat sonra yeniden denenir). Hata saklanmaz, bir dahaki istekte yeniden denenir.
- MT5'in en yeni mumu (çoğunlukla oluşmakta olan) hiçbir zaman saklanmaz ve tamam sayılmaz;
  yanıta canlı olarak eklenir.
- Canlı botu korumak için: parçalar küçük, aynı anda en çok READER_COUNT geçmiş sorgusu (semafor),
  parçalar arasında kısa ara, her parça kendi bağlantısı ve kilidiyle (araya bot/diğer istekler girer).
- 1110-A2: uzun sürebilecek çekişler (mum parçası, tick parçası) API sürecinde değil, okuyucu
  süreçte koşar (`mt5_reader`); MT5 çağrısı GIL'i tutsa da API süreci yanıt verir.
"""
import json
import logging
import threading
import zlib
import time

from src.utils import clean_days
from src.utils import market_db as db
from src.utils import mt5_market as mm
from src.utils import mt5_reader
from src.utils.worker_obs import obs_log

# Zaman dilimi → (MT5 sabitinin adı, saniye)
TIMEFRAMES = {
    "M1": ("TIMEFRAME_M1", 60),
    "M5": ("TIMEFRAME_M5", 300),
    "M15": ("TIMEFRAME_M15", 900),
    "M30": ("TIMEFRAME_M30", 1800),
    "H1": ("TIMEFRAME_H1", 3600),
    "H4": ("TIMEFRAME_H4", 14400),
    "D1": ("TIMEFRAME_D1", 86400),
}
MAX_BARS = 50_000
CHUNK_BARS = 44_640  # 31 gün M1
# 1109-R1: Stueckgroesse nach Zeitkosten (~2 s je MT5-Aufruf), nicht nach Kerzenzahl. D1 kostet kalt ~7 ms je Kerze
# (gemessen), H4 und kleinere sind deutlich billiger (nicht einzeln gemessen). CHUNK_BARS bleibt die Obergrenze.
CHUNK_BARS_BY_TF = {"D1": 250, "H4": 2000, "H1": 8000, "M30": 15_000, "M15": 20_000}
CHUNK_PAUSE_SEC = 0.05  # zwischen den Stuecken sind Slot und MT5-Sperre frei, der GIL auch
FETCH_WAIT_SEC = 30
# 1109-R1.1: Hoechstdauer der Abrufe einer Anfrage; danach kommen die bisherigen Stuecke mit next_from (partial="budget")
FETCH_BUDGET_SEC = 8
FIRST_CHUNK_MIN_WAIT_SEC = 2  # 1110-A2
# 1110-A3: Endstueck eines warmen Diagramms (sonst 0,00 s). Laedt das Terminal gerade fremde Historie (reiht alle
# Prozesse ein), kommt nach dieser Zeit die Datenbank mit "syncing" statt nach dem ganzen Budget
FAST_WAIT_SEC = 2
DEAL_CHUNK_SEC = 366 * 86400
# Deal'lerin en yeni kenarı her seferinde yeniden eşitlenir: 24 saat örtüşme + broker farkı payı
# (broker en fazla UTC−12; farkı bilmeden "broker şimdi − 24 sa" bundan önce olamaz)
DEAL_SETTLE_SEC = 24 * 3600 + 12 * 3600
MAX_ENTRY_LOOKUPS = 200
# Mum gelmeyen bir aralık en fazla bu kadar uzunsa ara (hafta sonu + tatil) sayılır. Daha uzunsa
# terminal geçmişi henüz indiriyor olabilir: "mevcut değil" (24 saat sonra yeniden denenir), çünkü
# onaylanmış ara bir daha hiç sorulmaz
MAX_PAUSE_SEC = 4 * 86400
# Boş ama hatasız yanıt "MT5'te yok" demek değildir: terminal o zaman diliminin geçmişini henüz yüklememiş olabilir
# (MT5, geçmişi arka planda indirir/üretir; ilk istek boş döner). Boş yanıtta sembol yeniden seçilir ve
# kısa aralıkla birkaç kez daha sorulur; yine boşsa küçük zaman dilimi kontrolü (LOWER_TF) karar verir
EMPTY_RETRIES = 2
EMPTY_RETRY_PAUSE_SEC = 1
# Bir zaman diliminde mum yok görünüyorsa, bir alt zaman diliminde aynı aralıkta mum var mı diye bakılır:
# varsa üst zaman dilimi henüz yüklenmemiştir ("syncing", kaydedilmez, bir dahaki istekte yeniden sorulur)
LOWER_TF = {
    "TIMEFRAME_D1": "TIMEFRAME_H1", "TIMEFRAME_H4": "TIMEFRAME_H1", "TIMEFRAME_H1": "TIMEFRAME_M15",
    "TIMEFRAME_M30": "TIMEFRAME_M5", "TIMEFRAME_M15": "TIMEFRAME_M5", "TIMEFRAME_M5": "TIMEFRAME_M1",
}
# 1112-D1: Tick-Probe der onaylanacak aralıklar (ilk N tick yeter: biri Bid ise aralıkta mum olmalı)
TICK_PROBE_COUNT = 50
# Tick'i olan ama mumsuz aralık bu kadar yeniyse "syncing" (terminal yüklüyor olabilir), daha eskiyse "mevcut değil"
TICK_HOLE_RECENT_SEC = 7 * 86400
_TF_SEC_BY_NAME = {name: sec for name, sec in TIMEFRAMES.values()}
ENTRY_IN = 0
# BKT-24: so weit vor/nach dem Fenster sucht history_orders_get (MT5 sagt nicht, ob nach time_setup oder time_done gefiltert wird)
ORDER_LOOKBACK_SEC = 14 * 86400
PENDING_TYPES = (2, 3, 4, 5)  # BUY/SELL LIMIT, BUY/SELL STOP; Markt (0/1) und Stop-Limit (6/7) zählen nicht
ORDER_STATE_REJECTED = 5
# BKT-19: Minuten-Spread aus Ticks. Ein Tagesstück je Abruf; ein Aufruf rechnet höchstens TICK_BUDGET_SEC (unter dem
# 120-s-Timeout des Browsers), der Rest kommt als `budget` und wird beim nächsten Aufruf fortgesetzt.
TICK_BUDGET_SEC = 40
TICK_PAUSE_SEC = 0.5
TICK_DAY_SEC = 86400
TICK_LOOKBACK_SEC = 3600  # der letzte Tick vor dem Stück bestimmt den Spread am Stückanfang
# Weniger Ticks als dieser Anteil der M1-tick_volume: das Terminal lädt die Historie noch → nicht speichern
TICK_MIN_RATIO = 0.5
# BKT-20: Replay-Minuten. S: größter Spread ≥ 3 × Median der Minuten-Mittel des Stücks (mind. 30 Minuten);
# J: Bid- oder Ask-Sprung zwischen zwei Ticks ≥ 4 × Median (Punkte). Höchstens REPLAY_MAX_TICKS_DAY Ticks je Tagesstück.
REPLAY_S_RATIO = 3.0
REPLAY_J_RATIO = 4.0
REPLAY_MIN_MINUTES = 30
REPLAY_MAX_TICKS_DAY = 30_000

# BKT-23: Trigger-Minuten auf Abruf. Je Anfrage höchstens so viele Minuten und so viel Spanne; ein Abruf je 2 Stunden.
REPLAY_REQ_MAX_MINUTES = 2000
REPLAY_REQ_MAX_SPAN_SEC = 3 * 86400
REPLAY_PIECE_SEC = 7200
REPLAY_KIND_TRIGGER = "T"
REPLAY_EMPTY_CACHE_AGE_SEC = 2 * 86400  # Minuten ohne Tick nur speichern, wenn sie so alt sind (Terminal lädt evtl. noch)
# BKT-22: Kursraster (Tickschritt in Punkten), Kandidaten groß → klein; ab GRID_SHARE aller Schritte teilbar = Raster
GRID_CANDIDATES = (100, 50, 25, 20, 10, 5, 4, 2)
GRID_SHARE = 0.99
GRID_MIN_STEPS = 50
_log = logging.getLogger(__name__)
# Aynı anda en çok bu kadar uzun çekiş (okuyucu başına bir); soğuk bir sembol birini tutarken diğeri boştur (1110-A2)
_FETCH_SLOT = threading.Semaphore(mt5_reader.READER_COUNT)
# Uç parçası (canlı mumu içeren yanıt) 30 sn tekrar kullanılır: grafik her dakika ucu yeniler,
# birden fazla sekme/kullanıcı aynı anda sorsa da MT5'e en fazla 30 sn'de bir bağlanılır
TAIL_CACHE_SEC = 30
_tail_cache: dict[tuple, tuple[float, dict]] = {}
_tail_lock = threading.Lock()
# Girişi MT5'te de bulunamayan pozisyonlar (hesap başına): her istekte yeniden sorulmaz
_entry_lookups_done: dict[str, set[int]] = {}
# 1227-A3.23 / 1228-A10.1: terminal geçmişi yüklerken boş işlem listesi verebilir. Boş cevap, aynı aralık için en az bu
# kadar sonra ikinci kez boş gelince "eşitlendi" sayılır. Bellektedir: worker yeniden başlarsa iki cevap yeniden gerekir
EMPTY_DEALS_CONFIRM_SEC = 600
_empty_deal_answers: dict[str, list[tuple[int, int, float]]] = {}  # hesap → (from, to, ilk boş cevap)
_empty_deal_lock = threading.Lock()
_empty_clock = time.monotonic


def _confirm_empty(account_id: str, x: int, y: int) -> list[tuple[int, int]]:
    """[x, y) için boş cevap geldi: en az EMPTY_DEALS_CONFIRM_SEC önce de boş gelen parçaları döndürür."""
    if y <= x:
        return []
    now = _empty_clock()
    with _empty_deal_lock:
        seen = _empty_deal_answers.setdefault(account_id, [])
        old = [(s, e) for s, e, at in seen if now - at >= EMPTY_DEALS_CONFIRM_SEC]
        confirmed = db.subtract([(x, y)], db.subtract([(x, y)], old))
        seen += [(s, e, now) for s, e in db.subtract([(x, y)], [(s, e) for s, e, _ in seen])]
        seen[:] = [(p, q, at) for s, e, at in seen for p, q in db.subtract([(s, e)], confirmed)]
    return confirmed


def _align(a: int, b: int, tf_sec: int) -> tuple[int, int]:
    return a // tf_sec * tf_sec, -(-b // tf_sec) * tf_sec


def classify(bars: list[dict], a: int, b: int, tf_sec: int, latest: dict | None, has_before: bool):
    """MT5'in [a, b) için verdiği mumları sınıflandırır.

    Dönüş: (saklanacak mumlar, [(from, to, state)], canlı mum veya None).
    `latest`: MT5'teki en yeni mum (saklanmaz, aralıktaysa canlı olarak verilir).
    `has_before`: a'dan önce mum var mı.
    """
    if latest is None:  # bu sembol/zaman diliminde MT5'te hiç mum yok
        return [], [(a, b, db.STATE_UNAVAILABLE)], None
    cap = min(b, latest["time"])
    live = latest if a <= latest["time"] < b else None
    stored = [r for r in bars if a <= r["time"] < cap]
    segments = []
    if cap <= a:
        return [], [], live

    def empty(x, y, before):
        # İki tarafta da mum var ve boşluk bir tatilden uzun değil → onaylanmış ara
        pause = before and y - x <= MAX_PAUSE_SEC
        return x, y, db.STATE_GAP if pause else db.STATE_UNAVAILABLE

    if stored:
        first, last = stored[0]["time"], stored[-1]["time"]
        if first > a:
            segments.append(empty(a, first, has_before))
        segments.append((first, last + tf_sec, db.STATE_COMPLETE))
        # Son mumdan sonrası: daha yeni bir mum (latest ≥ cap) var
        if last + tf_sec < cap:
            segments.append(empty(last + tf_sec, cap, True))
    else:
        segments.append(empty(a, cap, has_before))
    return stored, segments, live


def _has_bid_tick(mt5, symbol: str, x: int, y: int) -> bool:
    """1112-D1: Liegt in [x, y) (MT5-Sekunden) ein Bid-Tick? M1-Kerzen entstehen aus Bid-Ticks, ein reiner Ask-Tick
    beweist keine fehlende Kerze. Ein Abruf: die ersten TICK_PROBE_COUNT Ticks ab x."""
    ticks = mt5.copy_ticks_from(symbol, x, TICK_PROBE_COUNT, mt5.COPY_TICKS_INFO)
    if ticks is None:
        return False
    bid = getattr(mt5, "TICK_FLAG_BID", 2)
    for tick in ticks:
        if int(tick["time"]) >= y:
            break  # ab hier gehört der Tick zur Kerze nach der Strecke
        if int(tick["flags"]) & bid:
            return True
    return False


def _syncing_holes(mt5, symbol: str, tf_name: str, bars: list[dict], a: int, b: int, latest, has_before: bool):
    """Mumsuz görünen aralıkları denetler (docs/analyse-regeln.md §3).

    Dönüş: (syncing, old_ticked). `syncing`: kaydedilmeyecek, sonra yeniden sorulacak aralıklar (alt zaman diliminde
    mum var = üst dilim yüklenmemiş; ya da onaylanacak "ara"da Bid tick'i var). `old_ticked`: Bid tick'i olan ama
    bitişi TICK_HOLE_RECENT_SEC'ten eski aralıklar: "mevcut değil" olarak (24 saat sonra yeniden) kaydedilir.
    """
    if latest is None:
        return [], []
    _, segments, _ = classify(bars, a, b, _TF_SEC_BY_NAME[tf_name], latest, has_before)
    lower = LOWER_TF.get(tf_name)
    low_tf = getattr(mt5, lower) if lower else None
    now = time.time()
    syncing, old_ticked = [], []
    for x, y, state in segments:
        if state == db.STATE_COMPLETE:
            continue
        # En yeni alt dilim mumu (≤ y−1) aralığın içindeyse aralıkta mum var demektir (ucuz: tek mum istenir)
        if low_tf is not None:
            probe = mt5.copy_rates_from(symbol, low_tf, y - 1, 1)
            if probe is not None and len(probe) and x <= int(probe[-1]["time"]) < y:
                syncing.append((x, y))
                continue
        # 1112-D1: alt dilim zinciri M1'de biter (ve M1'in alt dilimi yok): onaylanacak ara için tick kanıtı ara
        if state == db.STATE_GAP and _has_bid_tick(mt5, symbol, x, y):
            (syncing if now - y <= TICK_HOLE_RECENT_SEC else old_ticked).append((x, y))
    return syncing, old_ticked


def _timed_range(mt5, symbol: str, tf_name: str, tf, a: int, b: int):
    """copy_rates_range + Zeitlog (1109-R5). Verhalten unveraendert."""
    t0 = time.monotonic()
    rates = mt5.copy_rates_range(symbol, tf, a, b - 1)
    n = len(rates) if rates is not None else 0
    obs_log.info("[rates-timing] copy_rates_range %s %s bars=%d took=%.2fs", symbol, tf_name.replace("TIMEFRAME_", ""), n,
                 time.monotonic() - t0)
    return rates


def _newest_bar(mt5, symbol: str, tf) -> dict | None:
    got = mt5.copy_rates_from_pos(symbol, tf, 0, 1)
    return mm._bar(got[-1]) if got is not None and len(got) else None


def _fetch_chunk(account: dict, symbol: str, tf_name: str, a: int, b: int) -> dict:
    """Tek bağlantı/kilit altında: [a, b) mumları, en yeni mum ve a'dan önce mum var mı."""

    def collect(mt5):
        acc = mm._check_account(mt5, account)
        info = mt5.symbol_info(symbol)
        if info is None:
            raise mm.MarketDataError(f"[SYMBOL] {symbol} bu hesapta bulunamadı.", status=404)
        if not getattr(info, "visible", True):
            mt5.symbol_select(symbol, True)  # Market Watch'ta olmayan sembolün geçmişi yüklenmez
        tf = getattr(mt5, tf_name)
        errors: list[str] = []
        # Aralıktan ÖNCE okunan en yeni mum: ondan eski mumlar okuma sırasında zaten kapanmıştı. Sonradan okunan
        # en yeni mum yetmez: okuma sırasında bir mum kapanırsa yarım okunan mum "tamam" kaydedilirdi (1227-A3.20)
        opening = _newest_bar(mt5, symbol, tf)
        rates = _timed_range(mt5, symbol, tf_name, tf, a, b)  # MT5: bitiş dahil
        if mm._mt5_error(mt5, "copy_rates_range", rates, errors):
            raise mm.MarketDataError(f"[RATES] {errors[0]}")
        for _ in range(EMPTY_RETRIES):
            if rates is not None and len(rates):
                break
            time.sleep(EMPTY_RETRY_PAUSE_SEC)
            mt5.symbol_select(symbol, True)
            rates = _timed_range(mt5, symbol, tf_name, tf, a, b)
            if mm._mt5_error(mt5, "copy_rates_range", rates, errors):
                raise mm.MarketDataError(f"[RATES] {errors[0]}")
        latest = _newest_bar(mt5, symbol, tf)
        if latest is not None and (opening is None or opening["time"] < latest["time"]):
            # Okuma sırasında yeni mum: bir mum kapandı ya da terminal geçmişi az önce yükledi (bayat `opening` ile
            # yeni mumlar işaretsiz düşerdi). `latest` sınır olur, aralık ondan SONRA yeniden okunur
            again = _timed_range(mt5, symbol, tf_name, tf, a, b)
            if mm._mt5_error(mt5, "copy_rates_range", again, errors):
                raise mm.MarketDataError(f"[RATES] {errors[0]}")
            if again is not None and len(again):
                rates, opening = again, latest
        bars = [mm._bar(r) for r in rates] if rates is not None else []
        if opening is not None and (latest is None or opening["time"] < latest["time"]):
            # Yeniden okuma boş kaldı: eski sınır geçerli, canlı mumun değerleri aralıktan (daha yeni)
            latest = next((r for r in bars if r["time"] == opening["time"]), opening)
        has_before = False
        if not bars or bars[0]["time"] > a:
            before = mt5.copy_rates_from(symbol, tf, a - 1, 1)
            has_before = before is not None and len(before) > 0 and int(before[-1]["time"]) < a
        syncing, old_ticked = _syncing_holes(mt5, symbol, tf_name, bars, a, b, latest, has_before)
        tick, utc_at = mm._offset_reading(mt5, symbol)
        offset = mm.broker_offset(tick.time, utc_at) if tick is not None and tick.time else None
        mm._check_account(mt5, account)  # 1110-A2: Terminal waehrend des langen Abrufs auf ein anderes Konto? Nicht speichern
        return {
            "bars": bars, "latest": latest, "has_before": has_before, "syncing": syncing, "old_ticked": old_ticked,
            "digits": mm._plain(getattr(info, "digits", None)), "point": mm._plain(getattr(info, "point", None)),
            "server": getattr(acc, "server", None), "offset": offset, "utc": utc_at,
        }

    return mm._connected(account, collect)


def minute_spread_stats(ticks, point: float, a: int, b: int) -> list[tuple[int, float, int, int]]:
    """Je Minute in [a, b) (MT5-Sekunden): (Minute, zeitgewichteter Mittelspread, größter Spread, Tickzahl), Spread in Punkten.

    Ein Spread gilt von seinem Tick bis zum nächsten (bzw. Minutenende); am Minutenanfang gilt der Spread des letzten
    Ticks davor. Ticks mit Bid/Ask 0 oder Ask < Bid zählen nicht. Minuten ohne Tick bekommen keine Zeile.
    `ticks`: alt → neu, Zeilen mit time_msc/bid/ask (dict oder numpy-Zeile).
    """
    a_ms, b_ms = a * 1000, b * 1000
    out: list[tuple[int, float, int, int]] = []
    carry = None  # Spread des letzten Ticks vor der aktuellen Minute
    cur = None  # [Minutenstart ms, Position ms, Spread seit Position, Σ Spread·ms, Σ ms, Max, Anzahl]

    def flush():
        nonlocal carry
        m, pos, sp_now, total, weight, top, count = cur
        if sp_now is not None:
            span = m + 60000 - pos
            total += sp_now * span
            weight += span
        if weight > 0:
            out.append((m // 1000, total / weight, top, count))
        carry = sp_now

    for row in ticks:
        bid, ask = float(row["bid"]), float(row["ask"])
        if not (bid > 0 and ask > 0 and ask >= bid):
            continue
        t = int(row["time_msc"])
        if t >= b_ms:
            break
        spread = round((ask - bid) / point)
        m = t - t % 60000
        if m < a_ms:  # Vorlauf: nur der Spread zählt
            carry = spread
            continue
        if cur is not None and cur[0] != m:
            flush()
            cur = None
        if cur is None:
            cur = [m, m, carry, 0.0, 0, 0, 0]
        if cur[2] is not None:
            cur[3] += cur[2] * (t - cur[1])
            cur[4] += t - cur[1]
        cur[1], cur[2] = t, spread
        cur[5] = max(cur[5], spread)
        cur[6] += 1
    if cur is not None:
        flush()
    return out


def _valid_quotes(ticks, point: float, b_ms: int | None = None):
    """(Zeit ms, Bid, Ask) in ganzen Punkten; Ticks mit Bid/Ask 0 oder Ask < Bid zählen nicht."""
    for row in ticks:
        bid, ask = float(row["bid"]), float(row["ask"])
        if not (bid > 0 and ask > 0 and ask >= bid):
            continue
        t = int(row["time_msc"])
        if b_ms is not None and t >= b_ms:
            break
        yield t, round(bid / point), round(ask / point)


def quote_grid(ticks, point: float) -> int:
    """BKT-22: Raster der Kurse in Punkten (größter Kandidat, durch den ≥ 99 % der Bid- und Ask-Schritte teilbar sind), sonst 1.

    Indizes, Öl und Metalle quotieren in festen Schritten (USOUSD 10, NDX100 25, GER40 50 Punkte); Devisen in 1 Punkt
    (kein Raster). Zu wenige Schritte (< 50) zählen nicht als Raster. Die Phase des Rasters wechselt von Tag zu Tag.
    """
    steps: list[int] = []
    prev = None
    for _, bid, ask in _valid_quotes(ticks, point):
        if prev is not None:
            for now, before in ((bid, prev[0]), (ask, prev[1])):
                if now != before:
                    steps.append(abs(now - before))
        prev = (bid, ask)
    if len(steps) < GRID_MIN_STEPS:
        return 1
    for g in GRID_CANDIDATES:
        if sum(1 for x in steps if x % g == 0) >= GRID_SHARE * len(steps):
            return g
    return 1


def minute_quote_extremes(ticks, point: float, a: int, b: int, grid: int) -> dict[int, tuple[int, int, int]]:
    """BKT-22: je Minute in [a, b) mit Tick: (höchster Ask, niedrigster Ask in ganzen Punkten, Raster der Minute).

    Nur Ticks in der Minute (der übernommene Tick der Vorminute zählt nicht). Raster der Minute = `grid`, wenn alle Bid-Kurse
    und alle Ask-Kurse der Minute je eine Restklasse mod `grid` haben, sonst 1 (Phase wechselt, ausreißender Tick).
    """
    a_ms, b_ms = a * 1000, b * 1000
    cur: dict[int, list] = {}
    for t, bid, ask in _valid_quotes(ticks, point, b_ms):
        if t < a_ms:
            continue
        m = t - t % 60000
        slot = cur.setdefault(m, [ask, ask, set(), set()])
        slot[0], slot[1] = max(slot[0], ask), min(slot[1], ask)
        if grid > 1:
            slot[2].add(bid % grid)
            slot[3].add(ask % grid)
    return {m // 1000: (hi, lo, grid if grid > 1 and len(rb) == 1 and len(ra) == 1 else 1)
            for m, (hi, lo, rb, ra) in cur.items()}


def replay_minutes(ticks, stats, point: float, a: int, b: int, max_ticks: int = REPLAY_MAX_TICKS_DAY):
    """Rollover-/Sprung-Minuten in [a, b): ([(Minute, Art 'S'|'J'|'SJ', ms im Minute, Bid, Ask)], verworfene Minuten).

    Bid/Ask in ganzen Punkten. `stats` = minute_spread_stats desselben Stücks (Median der Minuten-Mittel als Referenz).
    Der Sprung zählt auch vom letzten Tick vor der Minute (Vorlauf) zum ersten Tick der Minute. Ist mehr da als
    `max_ticks`, bleiben die Minuten mit dem größten Verhältnis zum Median.
    """
    if not stats:
        return [], 0
    means = sorted(s[1] for s in stats)
    mid = len(means) // 2
    med = means[mid] if len(means) % 2 else (means[mid - 1] + means[mid]) / 2
    if med <= 0:
        return [], 0
    top = {s[0]: s[2] for s in stats}
    use_spread = len(stats) >= REPLAY_MIN_MINUTES
    a_ms, b_ms = a * 1000, b * 1000
    minutes: dict[int, tuple[list[int], list[int], list[int]]] = {}
    jump: dict[int, float] = {}
    prev = None
    for row in ticks:
        bid, ask = float(row["bid"]), float(row["ask"])
        if not (bid > 0 and ask > 0 and ask >= bid):
            continue
        t = int(row["time_msc"])
        if t >= b_ms:
            break
        bp, ap = round(bid / point), round(ask / point)
        if t >= a_ms:
            m = t - t % 60000
            if prev is not None:
                step = max(abs(bp - prev[0]), abs(ap - prev[1]))
                if step > jump.get(m, 0):
                    jump[m] = step
            cols = minutes.setdefault(m, ([], [], []))
            cols[0].append(t - m)
            cols[1].append(bp)
            cols[2].append(ap)
        prev = (bp, ap)
    found = []
    for m, cols in minutes.items():
        s_ratio = top.get(m // 1000, 0) / med if use_spread else 0.0
        j_ratio = jump.get(m, 0) / med
        kind = ("S" if s_ratio >= REPLAY_S_RATIO else "") + ("J" if j_ratio >= REPLAY_J_RATIO else "")
        if kind:
            found.append((max(s_ratio if "S" in kind else 0, j_ratio if "J" in kind else 0), m // 1000, kind, cols))
    found.sort(key=lambda f: -f[0])
    kept, total, dropped = [], 0, 0
    for _, minute, kind, cols in found:
        if total + len(cols[0]) > max_ticks:
            dropped += 1
            continue
        total += len(cols[0])
        kept.append((minute, kind, cols[0], cols[1], cols[2]))
    kept.sort(key=lambda r: r[0])
    return kept, dropped


def encode_replay(ms: list[int], bid: list[int], ask: list[int]) -> bytes:
    return zlib.compress(json.dumps([ms, bid, ask], separators=(",", ":")).encode())


def decode_replay(blob: bytes) -> tuple[list[int], list[int], list[int]]:
    ms, bid, ask = json.loads(zlib.decompress(blob))
    return ms, bid, ask


def _fetch_tick_piece(account: dict, symbol: str, x: int, y: int, replay: bool = False) -> dict:
    """Ein Stück [x, y): Minutenstatistik aus den Ticks (Vorlauf eine Stunde davor) und Tickzahl im Stück."""

    def collect(mt5):
        mm._check_account(mt5, account)
        info = mt5.symbol_info(symbol)
        if info is None:
            raise mm.MarketDataError(f"[SYMBOL] {symbol} bu hesapta bulunamadı.", status=404)
        if not getattr(info, "visible", True):
            mt5.symbol_select(symbol, True)
        errors: list[str] = []
        rows = mt5.copy_ticks_range(symbol, x - TICK_LOOKBACK_SEC, y - 1, mt5.COPY_TICKS_ALL)
        if mm._mt5_error(mt5, "copy_ticks_range", rows, errors):
            raise mm.MarketDataError(f"[TICKS] {errors[0]}")
        rows = rows if rows is not None else []
        point = float(getattr(info, "point", 0) or 0)
        if point <= 0:
            raise mm.MarketDataError(f"[SYMBOL] {symbol} için point değeri yok.")
        inside = sum(1 for r in rows if int(r["time_msc"]) >= x * 1000)
        stats = minute_spread_stats(rows, point, x, y)
        marked, dropped = replay_minutes(rows, stats, point, x, y) if replay else ([], 0)
        extremes = minute_quote_extremes(rows, point, x, y, quote_grid(rows, point))
        # BKT-22: sa/sx/n bleiben wie BKT-19; dazu ahi/alo/g je Minute (Minuten ohne gültigen Tick haben auch keine Stat-Zeile)
        stats = [(*row, *extremes.get(row[0], (None, None, None))) for row in stats]
        mm._check_account(mt5, account)  # 1110-A2: Konto nach dem langen Abruf noch dasselbe?
        return {"stats": stats, "count": inside, "replay": marked, "dropped": dropped}

    return mm._connected(account, collect)


def _tick_pieces(todo):
    """Eksik aralıkları Brokertag sınırlarında Stücke böler."""
    for a, b in todo:
        x = a
        while x < b:
            y = min(b, (x // TICK_DAY_SEC + 1) * TICK_DAY_SEC)
            yield x, y
            x = y


def _fill_tick_spread(account: dict, source: str, symbol: str, a: int, b: int, busy: bool,
                      replay: bool = False) -> list[dict]:
    """Fehlende Minuten-Spreads (und Replay-Minuten) für M1 [a, b) aus MT5 holen und speichern. Gibt `tick_missing` zurück."""
    todo, missing = db.plan_tick_spread(source, symbol, a, b, replay=replay)
    pieces = list(_tick_pieces(todo))
    if not pieces:
        return missing
    if busy:
        return missing + [{"from": x, "to": y, "reason": "busy", "checked_at": None} for x, y in pieces]
    deadline = time.monotonic() + TICK_BUDGET_SEC
    fetched = 0
    for i, (x, y) in enumerate(pieces):
        volume = sum(r.get("tick_volume") or 0 for r in db.read_rates(source, symbol, 60, x, y, MAX_BARS + 1))
        if volume == 0 and not db.read_rates(source, symbol, 60, x, y, 1):
            # Wochenende oder Pause innerhalb des Kerzenbereichs: keine Kerze, also nichts zu holen
            db.store_tick_spread(source, symbol, [], [(x, y, db.STATE_COMPLETE)], replay=replay, stats=True)
            continue
        if fetched and time.monotonic() >= deadline:
            missing += [{"from": p, "to": q, "reason": "budget", "checked_at": None} for p, q in pieces[i:]]
            break
        if fetched:
            time.sleep(TICK_PAUSE_SEC)
        if not _FETCH_SLOT.acquire(timeout=FETCH_WAIT_SEC):
            missing += [{"from": p, "to": q, "reason": "busy", "checked_at": None} for p, q in pieces[i:]]
            break
        fetched += 1
        try:
            part = mt5_reader.run("tick_piece", (account, symbol, x, y, replay),
                                  max(mt5_reader.MIN_WAIT_SEC, deadline - time.monotonic()))
        except mt5_reader.ReaderTimeout:
            missing += [{"from": p, "to": q, "reason": "budget", "checked_at": None} for p, q in pieces[i:]]
            break
        except mm.MarketDataError as exc:
            missing.append({"from": x, "to": y, "reason": "error", "detail": exc.detail, "checked_at": None})
            continue
        finally:
            _FETCH_SLOT.release()
        if part["count"] == 0:
            db.store_tick_spread(source, symbol, [], [(x, y, db.STATE_UNAVAILABLE)], replay=replay, stats=True)
            missing.append({"from": x, "to": y, "reason": db.STATE_UNAVAILABLE, "checked_at": int(time.time())})
        elif part["count"] < TICK_MIN_RATIO * volume:
            # Das Terminal lädt die Historie vermutlich noch: nichts speichern, beim nächsten Aufruf neu versuchen
            missing.append({"from": x, "to": y, "reason": "syncing", "checked_at": None})
        else:
            marked = [(m, kind, encode_replay(ms, bid, ask)) for m, kind, ms, bid, ask in part["replay"]]
            db.store_tick_spread(source, symbol, part["stats"], [(x, y, db.STATE_COMPLETE)],
                                 replay_rows=marked, replay=replay, stats=True)
            if replay:
                # Für die Kalibrierung der Schwellen (S/J) auf dem VPS
                _log.info("tick_replay %s %s [%s,%s): %d Minuten markiert (%d Ticks), %d verworfen, %d Ticks gesamt",
                          source, symbol, x, y, len(marked), sum(len(r[2]) for r in part["replay"]),
                          part["dropped"], part["count"])
    return sorted(missing, key=lambda m: m["from"])


def chunk_bars(timeframe: str) -> int:
    return min(CHUNK_BARS, CHUNK_BARS_BY_TF.get(timeframe, CHUNK_BARS))


def _chunks(pieces, step):
    for a, b in pieces:
        x = a
        while x < b:
            yield x, min(b, x + step)
            x += step


def get_rates(account: dict, symbol: str, timeframe: str, a: int, b: int, busy: bool = False,
              tick_spread: bool = False, tick_replay: bool = False, clean: bool = False, use_cache: bool = True) -> dict:
    """Mumlar [a, b): eksik parçalar MT5'ten çekilir, veritabanından verilir.

    MT5'e ulaşılamaz veya hesap meşgulse veritabanındakiler + `missing` döner.
    Canlı mumu içeren yanıt TAIL_CACHE_SEC boyunca aynı istek için tekrar verilir. Önbellek sunucuya göredir (hesaba
    göre değil): `use_cache=False` ile bu hesabın terminaline yeniden sorulur.
    """
    tf_sec = TIMEFRAMES[timeframe][1]
    source = str(account.get("server") or "")
    a, b = _align(a, b, tf_sec)
    key = (source, symbol, timeframe, a, b, tick_spread, tick_replay, clean)
    with _tail_lock:
        hit = _tail_cache.get(key) if use_cache else None
        if hit and time.monotonic() - hit[0] < TAIL_CACHE_SEC:
            return hit[1]
    t_req = time.monotonic()
    result = _get_rates(account, source, symbol, timeframe, a, b, busy, tick_spread, tick_replay)
    if clean:
        add_clean_columns(account, result, timeframe, busy)
    obs_log.info("[rates-timing] get_rates %s %s bars=%d total=%.2fs", symbol, timeframe, len(result["t"]),
                 time.monotonic() - t_req)
    with _tail_lock:
        # Süresi dolanlar atılır (sözlük büyümesin)
        now = time.monotonic()
        for k in [k for k, (at, _) in _tail_cache.items() if now - at >= TAIL_CACHE_SEC]:
            del _tail_cache[k]
        # Geçici sorun (meşgul, MT5 hatası) önbellekte kalmasın: bir dahaki istek yeniden denesin
        transient = "partial" in result or any(m["reason"] in ("busy", "error", "syncing") for m in result["missing"]) or any(
            m["reason"] in ("busy", "syncing") for m in result.get("clean_missing", [])) or any(
            m["reason"] in ("busy", "error", "budget", "syncing") for m in result.get("tick_missing", []))
        if result["live_from"] is not None and not transient:
            _tail_cache[key] = (now, result)
    return result


# 1214-A2.1: Rollover-Kerzen (Tageswechsel). Eine M5-Kerze gilt als Rollover-Spitze, wenn ihr Spread >= 3 x Median der
# M5-Spreads desselben Brokertags ist (mind. 30 M5-Kerzen am Tag) UND sie in [Tagesbeginn - 15 min, Tagesbeginn + 60 min)
# liegt. Das Fenster schuetzt echte Nachrichtendochte. Brokertag = MT5-Zeit, Tagesbeginn 00:00.
ROLLOVER_RATIO = 3.0
ROLLOVER_MIN_BARS = 30
ROLLOVER_BEFORE_SEC = 900
ROLLOVER_AFTER_SEC = 3600
CLEAN_JOIN_DAYS = 5  # so kleine Lücken zwischen zwei zu lesenden Bereichen werden mitgelesen
CLEAN_BUDGET_SEC = 12  # Gesamtzeit fuer M5-Seiten einer sauberen Antwort; Rest = clean_missing "syncing"
DAY_SEC = 86400


def _median(v: list[float]) -> float:
    v = sorted(v)
    n = len(v)
    return v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2


def rollover_flags(times: list[int], spreads: list) -> set[int]:
    """Zeiten der M5-Kerzen, die als Rollover-Spitze gelten (siehe ROLLOVER_RATIO)."""
    by_day: dict[int, list[float]] = {}
    for t, s in zip(times, spreads):
        if s is not None:
            by_day.setdefault(t - t % DAY_SEC, []).append(s)
    med = {d: _median(v) for d, v in by_day.items() if len(v) >= ROLLOVER_MIN_BARS}
    out = set()
    for t, s in zip(times, spreads):
        m = med.get(t - t % DAY_SEC)
        if s is None or not m or s < ROLLOVER_RATIO * m:
            continue
        to_next = DAY_SEC - t % DAY_SEC  # Sekunden bis zum naechsten Tagesbeginn
        if to_next <= ROLLOVER_BEFORE_SEC or t % DAY_SEC < ROLLOVER_AFTER_SEC:
            out.add(t)
    return out


def clean_parts(times, tf_sec: int, m5: dict[int, dict], flags: set[int], point) -> dict[int, tuple]:
    """M5-Anteil je Kerze (Beginn `times`), unabhängig von der rohen Kerze; ohne M5 fehlt die Kerze.

    (Art, Öffnung, Tief, al, ah): Art 0 = keine markierte M5, 1 = teils markiert, 2 = alle markiert. Öffnung = erste saubere
    M5, wenn die erste M5 der Kerze markiert ist (sonst None = rohe Öffnung); Tief = tiefste saubere M5; al/ah ungerundet."""
    out = {}
    for bt in times:
        parts = [m5[x] for x in range(bt, bt + tf_sec, 300) if x in m5]
        if not parts:
            continue
        ok = [p for p in parts if p["time"] not in flags]
        kind = 0 if len(ok) == len(parts) else 1 if ok else 2
        op = ok[0]["open"] if kind == 1 and parts[0]["time"] in flags else None
        lo = min(p["low"] for p in ok) if kind == 1 else None
        sp = [p for p in parts if p.get("spread") is not None]
        al = ah = None
        if point and sp:
            al = min(p["low"] + p["spread"] * point for p in sp)
            ah = max(p["high"] + p["spread"] * point for p in sp)
        out[bt] = (kind, op, lo, al, ah)
    return out


def merge_clean(t: list[int], o: list, h: list, l: list, c: list, parts: dict[int, tuple], digits) -> dict:
    """Rohe Kerzen + M5-Anteil → co/ch/cl/al/ah (Regeln: siehe `clean_columns`)."""
    co, ch, cl, al, ah = [], [], [], [], []
    rnd = (lambda x: round(x, digits)) if digits is not None else (lambda x: x)
    for i, bt in enumerate(t):
        ch.append(None)
        part = parts.get(bt)
        if part is None:
            co.append(None); cl.append(None); al.append(None); ah.append(None)
            continue
        kind, first_open, low, ask_low, ask_high = part
        close = c[i]
        if kind == 0:
            co.append(None); cl.append(None)
        else:
            if kind == 1:
                op = o[i] if first_open is None else first_open
                lo = min(low, op, close)
            else:
                op = min(c[i - 1], h[i]) if i else o[i]
                lo = min(close, op)
            lo = max(lo, l[i])
            op = min(max(op, lo), h[i])
            lo = min(lo, op, close)
            co.append(rnd(op)); cl.append(rnd(lo))
        al.append(None if ask_low is None else rnd(ask_low))
        ah.append(None if ask_high is None else rnd(ask_high))
    return {"co": co, "ch": ch, "cl": cl, "al": al, "ah": ah}


def clean_columns(t: list[int], o: list, h: list, l: list, c: list, tf_sec: int, m5: dict[int, dict], flags: set[int],
                  point, digits) -> dict:
    """Pro Kerze saubere Werte (co/cl) und Ask-Schaetzung (al/ah). null = wie roh / unbekannt.

    `m5`: M5-Kerzen nach Zeit; `o/h/l/c`: die rohen Werte der Kerze. Regeln (1214-A2.1, Praezisierung 1215):
    - Eine Kerze ohne markierte M5 bleibt roh (null): die M5-Summe stimmt nicht immer mit der Kerze ueberein.
    - Das Hoch bleibt immer roh (`ch` immer null): der Rollover druckt nur den Bid nach unten; der Ask-Sprung steht in `ah`.
    - l <= cl <= min(co, close) und cl <= co <= h. Der Schluss bleibt roh."""
    return merge_clean(t, o, h, l, c, clean_parts(t, tf_sec, m5, flags, point), digits)


def _day_runs(days: list[int]) -> list[tuple[int, int]]:
    """Brokertage → zusammenhängende Bereiche [a, b); kleine Lücken dazwischen werden mitgelesen (weniger Abfragen)."""
    runs: list[list[int]] = []
    for d in days:
        if runs and d - runs[-1][1] <= CLEAN_JOIN_DAYS * DAY_SEC:
            runs[-1][1] = d + DAY_SEC
        else:
            runs.append([d, d + DAY_SEC])
    return [(a, b) for a, b in runs]


def add_clean_columns(account: dict, result: dict, timeframe: str, busy: bool) -> None:
    """1214-A2.1: `co/ch/cl` (ohne Rollover-Spitzen), `al/ah` (Ask-Schaetzung) und `clean_missing` ergaenzen.

    1219-A1.4.1: der M5-Anteil fertiger Brokertage kommt aus `clean_days`; gelesen werden nur die übrigen Tage."""
    tf_sec = TIMEFRAMES[timeframe][1]
    t = result["t"]
    result["clean_missing"] = []
    if not t:
        result.update({"co": [], "ch": [], "cl": [], "al": [], "ah": []})
        return
    end = result["next_from"] if result["next_from"] is not None else t[-1] + tf_sec
    end = max(end, t[-1] + tf_sec)
    a5 = t[0] - t[0] % DAY_SEC  # ganze Brokertage: stabiler Median
    e5 = end + (-end) % DAY_SEC
    symbol, point = result["symbol"], result.get("point")
    source = str(account.get("server") or "")
    scope = db.clean_scope(source, symbol)
    since = clean_days.stamp()
    parts: dict[int, tuple] = {}
    todo: list[int] = []
    for day in range(a5, e5, DAY_SEC):
        known = clean_days.get(scope, tf_sec, point, day)
        if known is None:
            todo.append(day)
        else:
            parts.update(known)
    holes: list[dict] = []
    t0 = time.monotonic()
    for a, b in _day_runs(todo):
        bars: dict[int, dict] = {}
        live = None  # laufende Kerze: ihr Tag ist nicht fertig, auch wenn die Antwort aus dem 30-s-Speicher kommt
        # Ein Tag Vorlauf: das fehlende Endstück beginnt dann nach `a` und nimmt die schnelle Spur, auch beim ersten
        # Abruf eines neuen Brokertags (`fast` in _get_rates)
        pos = max(a5, a - DAY_SEC)
        while pos < b:
            if time.monotonic() - t0 >= CLEAN_BUDGET_SEC:
                holes.append({"from": max(pos, a), "to": b, "reason": "syncing"})
                break
            page = get_rates(account, symbol, "M5", pos, b, busy)
            live = page.get("live_from") or live
            for k, tt in enumerate(page["t"]):
                bars[tt] = {"time": tt, "open": page["o"][k], "high": page["h"][k], "low": page["l"][k],
                            "close": page["c"][k], "spread": page["s"][k]}
            for m in page["missing"]:
                if m["to"] > a:
                    holes.append({"from": max(m["from"], a), "to": m["to"],
                                  "reason": "unavailable" if m["reason"] == "unavailable" else
                                  "busy" if m["reason"] == "busy" else "syncing"})
            if page["next_from"] is None or page["next_from"] <= pos:
                break
            pos = page["next_from"]
        times = sorted(bars)
        flags = rollover_flags(times, [bars[x]["spread"] for x in times])
        fresh = clean_parts(range(a, b, tf_sec), tf_sec, bars, flags, point)
        parts.update(fresh)
        if source:
            unsure = holes + ([{"from": live, "to": max(b, live + 1)}] if live else [])
            _keep_clean_days(source, symbol, scope, tf_sec, point, a, b, fresh, unsure, since)
    cols = merge_clean(t, result["o"], result["h"], result["l"], result["c"], parts, result.get("digits"))
    # null, wenn gleich roh
    cols["co"] = [None if v == r else v for v, r in zip(cols["co"], result["o"])]
    cols["ch"] = [None if v == r else v for v, r in zip(cols["ch"], result["h"])]
    cols["cl"] = [None if v == r else v for v, r in zip(cols["cl"], result["l"])]
    result.update(cols)
    # clean_missing: Kerzen, deren M5 nicht (voll) geladen sind; verschmelzen
    out: list[dict] = []
    for bt in t:
        for h in holes:
            if h["from"] < bt + tf_sec and h["to"] > bt:
                if out and out[-1]["reason"] == h["reason"] and out[-1]["to"] == bt:
                    out[-1]["to"] = bt + tf_sec
                else:
                    out.append({"from": bt, "to": bt + tf_sec, "reason": h["reason"]})
                break
    result["clean_missing"] = out


def _keep_clean_days(source: str, symbol: str, scope: tuple, tf_sec: int, point, a: int, b: int,
                     fresh: dict[int, tuple], unsure: list[dict], since: int) -> None:
    """Merkt die Tage von [a, b), deren M5 vollständig gespeichert sind (kein Abruf offen, nichts "nicht verfügbar",
    keine Lücke und keine laufende Kerze in `unsure`)."""
    pending, waiting = db.plan_rates(source, symbol, 300, a, b)
    open_ranges = pending + [(m["from"], m["to"]) for m in waiting + unsure]
    by_day: dict[int, dict[int, tuple]] = {d: {} for d in range(a, b, DAY_SEC)
                                           if not any(x < d + DAY_SEC and y > d for x, y in open_ranges)}
    for bt, part in fresh.items():
        if bt - bt % DAY_SEC in by_day:
            by_day[bt - bt % DAY_SEC][bt] = part
    for day, day_parts in by_day.items():
        clean_days.put(scope, tf_sec, point, day, day_parts, since)


def _get_rates(account: dict, source: str, symbol: str, timeframe: str, a: int, b: int, busy: bool,
               tick_spread: bool = False, tick_replay: bool = False) -> dict:
    tf_name, tf_sec = TIMEFRAMES[timeframe]
    # Bir yanıt en fazla MAX_BARS mum: takvim süresi bunu aşarsa geri kalanı next_from ile
    end = min(b, a + MAX_BARS * tf_sec)
    todo, missing = db.plan_rates(source, symbol, tf_sec, a, end)
    fetched: dict[int, dict] = {}
    live = None
    full = False
    stopped = None  # 1109-R1.1: Budget aufgebraucht -> Antwort endet hier, Rest ueber next_from
    timed_out = False  # 1110-A2: schon das erste Stueck kam nicht im Budget
    if todo and busy:
        missing += [{"from": x, "to": y, "reason": "busy", "checked_at": None} for x, y in todo]
    elif todo:
        chunk_sec = chunk_bars(timeframe) * tf_sec
        # 1109-R3: nur ein kleines Endstueck fehlt (warmes Diagramm, laufende Kerze) -> kein Warten auf den Slot
        # eines Langabrufs, eigener Leseprozess (1110-A2: lane "fast"). Nur wenn davor schon Abdeckung in der Datenbank
        # liegt (todo beginnt nach `a`); ein kalter Erstzugriff (auch ein kurzer) gehoert in die lange Spur.
        fast = len(todo) == 1 and a < todo[0][0] and todo[0][1] == end and todo[0][1] - todo[0][0] <= chunk_sec
        t_fetch = time.monotonic()
        for i, (x, y) in enumerate(_chunks(todo, chunk_sec)):
            if i:
                if time.monotonic() - t_fetch >= FETCH_BUDGET_SEC:
                    stopped = x
                    break
                time.sleep(CHUNK_PAUSE_SEC)
            t_slot = time.monotonic()
            got_slot = fast or _FETCH_SLOT.acquire(timeout=FETCH_WAIT_SEC)
            obs_log.info("[rates-timing] fetch_slot %s %s wait=%.2fs got=%s%s", symbol, timeframe,
                         time.monotonic() - t_slot, got_slot, " fast" if fast else "")
            if not got_slot:
                if i:  # bisherige Stuecke gelten, der Rest kommt beim naechsten Aufruf
                    stopped = x
                else:
                    missing += [{"from": p, "to": q, "reason": "busy", "checked_at": None} for p, q in todo]
                break
            try:
                # 1110-A2: immer im Leseprozess (auch das Endstueck: die Proben in _fetch_chunk koennen einen
                # anderen Zeitrahmen kalt laden). Gewartet wird das Restbudget, beim ersten Stueck mindestens
                # FIRST_CHUNK_MIN_WAIT_SEC (die Wartezeit auf den Slot soll ein warmes Stueck nicht verdraengen).
                floor = FIRST_CHUNK_MIN_WAIT_SEC if i == 0 else mt5_reader.MIN_WAIT_SEC
                wait = max(floor, FETCH_BUDGET_SEC - (time.monotonic() - t_fetch))
                if fast:
                    wait = min(wait, FAST_WAIT_SEC)
                part = mt5_reader.run("rates_chunk", (account, symbol, tf_name, x, y), wait,
                                      lane="fast" if fast else "long")
            except mt5_reader.ReaderTimeout:
                if i:  # bisherige Stuecke gelten, der Rest kommt beim naechsten Aufruf
                    stopped = x
                else:
                    # Terminal laedt die Historie (erster Zugriff): nichts speichern, beim naechsten Aufruf neu fragen.
                    # next_from darf nicht auf `a` zeigen (der Client wertet das als Fehler), daher "syncing".
                    missing += [{"from": p, "to": q, "reason": "syncing", "checked_at": None} for p, q in todo]
                    timed_out = True
                break
            except mm.MarketDataError as exc:
                missing.append({"from": x, "to": y, "reason": "error", "detail": exc.detail, "checked_at": None})
                continue
            finally:
                if not fast:
                    _FETCH_SLOT.release()
            stored, segments, part_live = classify(part["bars"], x, y, tf_sec, part["latest"], part["has_before"])
            live = part_live or live
            # Üst zaman dilimi yüklenmemiş (alt dilimde mum var): "yok" diye kaydetme, sonra yeniden sor
            held = set(part["syncing"])
            # 1112-D1: Tick'i olan ama eski mumsuz aralık "ara" değil, "mevcut değil" (24 saat sonra yeniden)
            ticked = set(part.get("old_ticked") or [])
            segments = [(s, t, db.STATE_UNAVAILABLE) if (s, t) in ticked else (s, t, st)
                        for s, t, st in segments if (s, t) not in held]
            missing += [{"from": s, "to": t, "reason": "syncing", "checked_at": None} for s, t in sorted(held)]
            for r in stored:
                fetched[r["time"]] = r
            if not db.store_rates(source, symbol, tf_sec, stored, segments):
                full = True
            missing += [{"from": s, "to": t, "reason": db.STATE_UNAVAILABLE, "checked_at": int(time.time())}
                        for s, t, state in segments if state == db.STATE_UNAVAILABLE]
            db.save_symbol_meta(source, symbol, part["digits"], part["point"])
            off = part["offset"]
            if off and off["reliable"] and part["server"]:
                db.log_broker_offset(part["server"], part["utc"], off["offset_sec"])
        if stopped is not None:
            end = stopped
            missing = [m for m in missing if m["from"] < end]
            live = live if live and live["time"] < end else None

    tick_missing = _fill_tick_spread(account, source, symbol, a, end, busy, tick_replay) if tick_spread else None
    rows = db.read_rates(source, symbol, tf_sec, a, end, MAX_BARS + 1, with_ticks=tick_spread)
    if full:  # veritabanı dolu: çekilenler saklanamadı, yine de bu yanıtta verilir
        merged = {r["time"]: r for r in rows}
        merged.update(fetched)
        rows = [merged[t] for t in sorted(merged)]
    if live and a <= live["time"] < end and (not rows or rows[-1]["time"] < live["time"]):
        rows.append(live)
    next_from = end if end < b else None
    if len(rows) > MAX_BARS:
        next_from = rows[MAX_BARS]["time"]
        rows = rows[:MAX_BARS]
    meta = db.symbol_meta(source, symbol) or {}
    result = {
        "source": source,
        "symbol": symbol,
        "timeframe": timeframe,
        "from": a,
        "to": b,
        "t": [r["time"] for r in rows],
        "o": [r["open"] for r in rows],
        "h": [r["high"] for r in rows],
        "l": [r["low"] for r in rows],
        "c": [r["close"] for r in rows],
        "v": [r.get("tick_volume") for r in rows],
        "s": [r.get("spread") for r in rows],
        "live_from": live["time"] if live and rows and rows[-1] is live else None,
        "digits": meta.get("digits"),
        "point": meta.get("point"),
        "next_from": next_from,
        "missing": sorted(missing, key=lambda m: m["from"]),
        "db_full": full,
    }
    if stopped is not None or timed_out:
        result["partial"] = "budget"
    if tick_spread:
        result["sa"] = [r.get("sa") for r in rows]
        result["sx"] = [r.get("sx") for r in rows]
        # BKT-22: Ask-Extreme (ganze Punkte) und Kursraster je Minute; null = unbekannt
        result["ahi"] = [r.get("ahi") for r in rows]
        result["alo"] = [r.get("alo") for r in rows]
        result["g"] = [r.get("g") for r in rows]
        result["tick_missing"] = tick_missing
        if tick_replay:
            result["replay"] = _replay_columns(source, symbol, a, rows[-1]["time"] + 60 if rows else a)
    return result


def parse_replay_minutes(start: int, m: str) -> list[int]:
    """BKT-23: `m` = Minutenabstände, der erste zu `start`, jeder weitere zur Vorminute ("0,5,1" → start, +5, +6 Minuten).

    Gibt aufsteigende Minuten (Sekunden, MT5-Zeit) zurück. ValueError bei Formfehlern und Grenzüberschreitung."""
    if start < 0 or start % 60:
        raise ValueError("start muss eine volle Minute sein")
    parts = m.split(",") if m else []
    if not parts:
        raise ValueError("m ist leer")
    if len(parts) > REPLAY_REQ_MAX_MINUTES:
        raise ValueError(f"Höchstens {REPLAY_REQ_MAX_MINUTES} Minuten")
    out: list[int] = []
    cur = start
    for i, p in enumerate(parts):
        if not p.isdigit():
            raise ValueError("m: nur nichtnegative ganze Zahlen")
        d = int(p)
        if i and d == 0:
            raise ValueError("m: doppelte Minute")
        cur += d * 60
        out.append(cur)
    if out[-1] - out[0] > REPLAY_REQ_MAX_SPAN_SEC:
        raise ValueError("Die Minuten dürfen höchstens 3 Tage auseinanderliegen")
    return out


def tick_rows_by_minute(rows, point: float) -> dict[int, tuple[list[int], list[int], list[int]]]:
    """Ticks → {Minute (s): (ms in der Minute, Bid, Ask)} in ganzen Punkten; ungültige Quotes entfallen."""
    out: dict[int, tuple[list[int], list[int], list[int]]] = {}
    for row in rows:
        bid, ask = float(row["bid"]), float(row["ask"])
        if not (bid > 0 and ask > 0 and ask >= bid):
            continue
        t = int(row["time_msc"])
        m = t - t % 60000
        cols = out.setdefault(m // 1000, ([], [], []))
        cols[0].append(t - m)
        cols[1].append(round(bid / point))
        cols[2].append(round(ask / point))
    return out


def _fetch_minute_piece(account: dict, symbol: str, x: int, y: int) -> dict[int, tuple[list[int], list[int], list[int]]]:
    """Ticks [x, y) auf einmal; nur die Minuten-Gruppierung, kein Vorlauf (Tetik-Replay braucht keinen Spread)."""

    def collect(mt5):
        mm._check_account(mt5, account)
        info = mt5.symbol_info(symbol)
        if info is None:
            raise mm.MarketDataError(f"[SYMBOL] {symbol} bu hesapta bulunamadı.", status=404)
        if not getattr(info, "visible", True):
            mt5.symbol_select(symbol, True)
        errors: list[str] = []
        rows = mt5.copy_ticks_range(symbol, x, y - 1, mt5.COPY_TICKS_ALL)
        if mm._mt5_error(mt5, "copy_ticks_range", rows, errors):
            raise mm.MarketDataError(f"[TICKS] {errors[0]}")
        point = float(getattr(info, "point", 0) or 0)
        if point <= 0:
            raise mm.MarketDataError(f"[SYMBOL] {symbol} için point değeri yok.")
        mm._check_account(mt5, account)  # 1110-A2: Konto nach dem langen Abruf noch dasselbe?
        return tick_rows_by_minute(rows if rows is not None else [], point)

    return mm._connected(account, collect)


def get_replay_minutes(account: dict, symbol: str, minutes: list[int], busy: bool = False) -> dict:
    """BKT-23: Ticks der gewünschten Minuten (Spalten wie `_replay_columns`, dazu `missing`).

    Vorhandene Zeilen (S/J aus BKT-20, frühere T) kommen aus der Datenbank; nur fehlende Minuten werden in
    2-Stunden-Stücken aus MT5 geholt und als Art T gespeichert. Minuten ohne Tick fehlen in der Antwort."""
    source = str(account.get("server") or "")
    wanted = set(minutes)
    have = {t: (kind, blob) for t, kind, blob in db.read_tick_replay(source, symbol, minutes[0], minutes[-1] + 60)
            if t in wanted}
    todo = [t for t in minutes if t not in have]
    missing: list[dict] = []
    pieces: list[tuple[int, int, list[int]]] = []
    for t in todo:
        if pieces and t < pieces[-1][0] + REPLAY_PIECE_SEC:
            pieces[-1][2].append(t)
            pieces[-1] = (pieces[-1][0], t + 60, pieces[-1][2])
        else:
            pieces.append((t, t + 60, [t]))
    if pieces and busy:
        missing = [{"from": x, "to": y, "reason": "busy"} for x, y, _ in pieces]
        pieces = []
    deadline = time.monotonic() + TICK_BUDGET_SEC
    fetched = 0
    old_before = time.time() - REPLAY_EMPTY_CACHE_AGE_SEC
    for i, (x, y, wanted_here) in enumerate(pieces):
        if fetched and time.monotonic() >= deadline:
            missing += [{"from": p, "to": q, "reason": "budget"} for p, q, _ in pieces[i:]]
            break
        if fetched:
            time.sleep(TICK_PAUSE_SEC)
        if not _FETCH_SLOT.acquire(timeout=FETCH_WAIT_SEC):
            missing += [{"from": p, "to": q, "reason": "busy"} for p, q, _ in pieces[i:]]
            break
        fetched += 1
        try:
            got = mt5_reader.run("minute_piece", (account, symbol, x, y),
                                 max(mt5_reader.MIN_WAIT_SEC, deadline - time.monotonic()))
        except mt5_reader.ReaderTimeout:
            missing += [{"from": p, "to": q, "reason": "budget"} for p, q, _ in pieces[i:]]
            break
        except mm.MarketDataError as exc:
            if exc.status in (400, 404):  # Sembol/Konfiguration falsch: nicht als „fehlend“ verschweigen
                raise
            missing.append({"from": x, "to": y, "reason": "error", "detail": exc.detail})
            continue
        finally:
            _FETCH_SLOT.release()
        rows = []
        for t in wanted_here:
            cols = got.get(t)
            if cols:
                rows.append((t, REPLAY_KIND_TRIGGER, encode_replay(*cols)))
                have[t] = (REPLAY_KIND_TRIGGER, rows[-1][2])
            elif t < old_before:
                rows.append((t, REPLAY_KIND_TRIGGER, encode_replay([], [], [])))  # Minute hat keinen Tick: nicht erneut fragen
                have[t] = (REPLAY_KIND_TRIGGER, rows[-1][2])
        db.store_replay_minutes(source, symbol, rows)
    out = {"t": [], "kind": [], "off": [0], "ms": [], "b": [], "a": []}
    for t in minutes:
        if t not in have:
            continue
        kind, blob = have[t]
        ms, bid, ask = decode_replay(blob)
        if not ms:
            continue
        out["t"].append(t)
        out["kind"].append(kind)
        out["ms"] += ms
        out["b"] += bid
        out["a"] += ask
        out["off"].append(len(out["ms"]))
    out["missing"] = sorted(missing, key=lambda m: m["from"])
    return out


def _replay_columns(source: str, symbol: str, a: int, b: int) -> dict:
    """Replay-Minuten [a, b) sütunweise: t/kind je Minute, off = Start der Minute in ms/b/a (Länge + 1)."""
    out = {"t": [], "kind": [], "off": [0], "ms": [], "b": [], "a": []}
    for minute, kind, blob in db.read_tick_replay(source, symbol, a, b):
        ms, bid, ask = decode_replay(blob)
        out["t"].append(minute)
        out["kind"].append(kind)
        out["ms"] += ms
        out["b"] += bid
        out["a"] += ask
        out["off"].append(len(out["ms"]))
    return out


def _deal_dict(d) -> dict:
    return {k: mm._plain(getattr(d, k, None)) for k in db.DEAL_COLUMNS}


def _fetch_deals(account: dict, pieces: list[tuple[int, int]], positions: list[int]) -> dict:
    def collect(mt5):
        acc = mm._check_account(mt5, account)
        errors: list[str] = []
        deals = []
        done = []
        empty = []
        for x, y in pieces:
            got = mt5.history_deals_get(x, y - 1)
            if mm._mt5_error(mt5, "history_deals_get", got, errors):
                break
            deals += [_deal_dict(d) for d in got or ()]
            done.append((x, y))
            if not got:
                empty.append((x, y))
        failed_positions = []
        for pid in positions[:MAX_ENTRY_LOOKUPS]:
            got = mt5.history_deals_get(position=pid)
            if mm._mt5_error(mt5, "history_deals_get", got, []):
                failed_positions.append(pid)  # 1227-A3.60: hata "giriş yok" demek değildir
                continue
            deals += [_deal_dict(d) for d in got or ()]
        account_data = {
            "currency": getattr(acc, "currency", None),
            "balance": mm._plain(getattr(acc, "balance", None)),
            "margin_mode": mm._plain(getattr(acc, "margin_mode", None)),
        }
        return {"deals": deals, "done": done, "empty": empty, "failed_positions": failed_positions,
                "errors": errors, "account": account_data}

    return mm._connected(account, collect)


def _fetch_open_levels(account: dict, entries: list[dict]) -> list[dict]:
    """Eröffnungsorder je Position aus der MT5-Order-Historie: SL/TP (0 = None). MT5-Fehler → Position fehlt."""
    def collect(mt5):
        rows = []
        for e in entries:
            pid = e["position_id"]
            got = mt5.history_orders_get(position=pid)
            if mm._mt5_error(mt5, "history_orders_get", got, []):
                continue
            orders = list(got or ())
            # Bei Hedging-Konten trägt die Eröffnungsorder die Positions-ID als Ticket
            opening = next((o for o in orders if getattr(o, "ticket", None) == pid), None) \
                or next((o for o in orders if getattr(o, "ticket", None) == e.get("order")), None) \
                or (min(orders, key=lambda o: getattr(o, "time_setup", 0) or 0) if orders else None)
            sl = mm._plain(getattr(opening, "sl", None)) if opening else None
            tp = mm._plain(getattr(opening, "tp", None)) if opening else None
            rows.append({"position_id": pid, "sl": sl or None, "tp": tp or None})
        return rows

    return mm._connected(account, collect)


def _order_dict(o) -> dict:
    return {k: mm._plain(getattr(o, k, None)) for k in db.LIVE_ORDER_COLUMNS}


def order_waits_in(o: dict, a: int, b: int) -> bool:
    """War die Order zu irgendeinem Zeitpunkt in [a, b) eine wartende Pending Order? (1111-K1.1, Bereichsform:
    gesetzt vor b, beendet ab a oder noch offen, Pending-Typ, nicht abgelehnt.) Mit b = a + 1 ist das der Zustand bei a."""
    if o.get("type") not in PENDING_TYPES or o.get("state") == ORDER_STATE_REJECTED:
        return False
    setup = o.get("time_setup_msc") or (o.get("time_setup") or 0) * 1000
    done = o.get("time_done_msc") or (o.get("time_done") or 0) * 1000
    return setup < b * 1000 and (done == 0 or done >= a * 1000)


def live_orders_covered_to(b: int, now: int, open_orders: list[dict]) -> int:
    """Bis wohin darf der Bereich als abgedeckt gelten (1111-K1.3): nicht über den frischen Rand und nicht über die
    älteste offene Order hinaus, damit eine später beendete Order nicht durchrutscht."""
    cut = min(b, now - DEAL_SETTLE_SEC)
    for o in open_orders:
        cut = min(cut, o.get("time_setup") or (o.get("time_setup_msc") or 0) // 1000)
    return cut


def _fetch_live_orders(account: dict, pieces: list[tuple[int, int]]) -> dict:
    def collect(mt5):
        mm._check_account(mt5, account)  # Terminal in einem anderen Konto: nichts lesen, nichts speichern
        errors: list[str] = []
        found: dict[int, dict] = {}
        done = []
        for x, y in pieces:
            # Zwei Aufrufe, Vereinigung nach Ticket: richtig, egal ob MT5 nach time_setup oder time_done filtert
            failed = False
            for lo, hi in ((x - ORDER_LOOKBACK_SEC, y - 1), (x, y - 1 + ORDER_LOOKBACK_SEC)):
                got = mt5.history_orders_get(lo, hi)
                if mm._mt5_error(mt5, "history_orders_get", got, errors):
                    failed = True
                    break
                for o in got or ():
                    d = _order_dict(o)
                    if d["type"] in PENDING_TYPES and d["state"] != ORDER_STATE_REJECTED and (d["time_done_msc"] or 0) > 0:
                        found[d["ticket"]] = d
            if failed:
                break
            done.append((x, y))
        opened = []
        if done:
            got = mt5.orders_get()
            if mm._mt5_error(mt5, "orders_get", got, errors):
                done = []
            else:
                for o in got or ():
                    d = _order_dict(o)
                    if d["type"] in PENDING_TYPES:
                        d["time_done"] = d["time_done_msc"] = 0
                        opened.append(d)
        return {"orders": list(found.values()), "open": opened, "done": done, "errors": errors}

    return mm._connected(account, collect)


def get_live_orders(account_id: str, account: dict, a: int, b: int, busy: bool = False) -> dict:
    """Pending Orders, die irgendwann in [a, b) warteten (BKT-24). Beendete aus dem Archiv (Lücken von MT5 geholt),
    offene frisch aus orders_get (`active`). Belegtes Konto: nur Archiv, Rest als `missing` busy."""
    gaps = db.live_order_gaps(account_id, a, b)
    missing = []
    opened: list[dict] = []
    if gaps and busy:
        missing = [{"from": x, "to": y, "reason": "busy"} for x, y in gaps]
    elif gaps:
        try:
            got = _fetch_live_orders(account, gaps)
        except mm.MarketDataError as exc:
            missing = [{"from": x, "to": y, "reason": "error", "detail": exc.detail} for x, y in gaps]
        else:
            now = int(time.time())
            synced = [(x, live_orders_covered_to(y, now, got["open"])) for x, y in got["done"]]
            db.store_live_orders(account_id, got["orders"], synced)
            opened = got["open"]
            failed = db.subtract(gaps, got["done"])
            missing = [{"from": x, "to": y, "reason": "error", "detail": "; ".join(got["errors"])} for x, y in failed]
    orders = [{**o, "active": False} for o in db.read_live_orders(account_id, a, b)]
    orders += [{**o, "active": True} for o in opened if order_waits_in(o, a, b)]
    orders.sort(key=lambda o: (o["time_setup_msc"] or 0, o["ticket"]))
    return {
        "account_id": account_id,
        "from": a,
        "to": b,
        "orders": orders,
        "missing": missing,
        "lookback_sec": ORDER_LOOKBACK_SEC,
    }


def get_deals(account_id: str, account: dict, a: int, b: int, busy: bool = False, resync: bool = False,
              symbol: str | None = None) -> dict:
    """Deal arşivi [a, b): eşitlenmemiş parçalar + en yeni kenar MT5'ten, sonra veritabanından.

    `symbol` yalnız yanıtı süzer (1219-A1.3.1); MT5 ile eşitleme hep bütün sembolleri kapsar. Diğer sembollerin
    kapanan işlemleri sayı olarak gelir (`other_symbol_trades`)."""
    settle = int(time.time()) - DEAL_SETTLE_SEC
    gaps = [(a, b)] if resync else db.deal_gaps(account_id, a, b)
    missing = []
    if gaps and busy:
        missing = [{"from": x, "to": y, "reason": "busy"} for x, y in gaps]
    elif gaps:
        pieces = list(_chunks(gaps, DEAL_CHUNK_SEC))
        try:
            got = _fetch_deals(account, pieces, [])
        except mm.MarketDataError as exc:
            missing = [{"from": x, "to": y, "reason": "error", "detail": exc.detail} for x, y in gaps]
        else:
            # En yeni kenar tamam sayılmaz: bir dahaki istekte yeniden eşitlenir
            synced = []
            for x, y in got["done"]:
                if (x, y) in got["empty"]:
                    synced += _confirm_empty(account_id, x, min(y, settle))
                else:
                    synced.append((x, min(y, settle)))
            db.store_deals(account_id, got["deals"], synced, got["account"])
            failed = db.subtract(pieces, got["done"])
            missing = [{"from": x, "to": y, "reason": "error", "detail": "; ".join(got["errors"])} for x, y in failed]
            done = _entry_lookups_done.setdefault(account_id, set())
            orphans = [p for p in db.positions_without_entry(account_id, a, b, ENTRY_IN) if p not in done]
            if orphans:
                try:
                    extra = _fetch_deals(account, [], orphans)
                    db.store_deals(account_id, extra["deals"], [])
                except mm.MarketDataError:
                    pass  # giriş deal'i olmayan pozisyon istemcide "giriş bilinmiyor" olur
                else:
                    # MT5'te de girişi olmayanlar bir daha sorulmaz
                    done.update(set(orphans[:MAX_ENTRY_LOOKUPS]) - set(extra["failed_positions"])
                                & set(db.positions_without_entry(account_id, a, b, ENTRY_IN)))
    if not busy:
        pending = db.entries_without_levels(account_id, a, b, ENTRY_IN)[:MAX_ENTRY_LOOKUPS]
        if pending:
            try:
                db.store_position_orders(account_id, _fetch_open_levels(account, pending))
            except mm.MarketDataError:
                pass  # open_sl/open_tp bleiben None; die nächste Anfrage versucht es erneut
    return {
        "account_id": account_id,
        "from": a,
        "to": b,
        "deals": db.read_deals(account_id, a, b, symbol),
        "other_symbol_trades": db.count_other_symbol_trades(account_id, a, b, symbol) if symbol else 0,
        "account": db.account_meta(account_id),
        "zones": db.zone_registry(account_id),
        "missing": missing,
    }
