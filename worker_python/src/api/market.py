"""Analiz sayfasının piyasa verisi uçları (docs/analyse-regeln.md).

- /time-check (ANA-13): salt-okunur, yalnızca yönetici. Broker saati, hesap modeli
  (hedging/netting) ve sembolün kâr hesabı türü VPS'te bununla ölçülür.
- /clock (ANA-10): takvimin "bugün/bu hafta" gibi seçimleri için broker saati farkı.
- /ticks (BKT-17): ham tick'ler, yalnızca yönetici, en çok 2 saat.
- /replay (BKT-23): istenen dakikaların tick'leri, tüm roller (kendi hesabı), en çok 2000 dakika.
- /rates, /coverage (ANA-04): mum veritabanı; eksik parçalar MT5'ten ihtiyaç anında çekilir.
- /history/{id}/deals (ANA-07): hesabın deal arşivi ve bölge kaydı.
- /market/{id}/imports (BKT-05): CSV'den mum içe aktarma; kaynak `csv:<import_id>`.
"""
import asyncio
import time
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from src.api.access import account_access
from src.api.auth import get_principal, require_admin
from src.api.helpers import _find_settings_file, _load_accounts, _load_settings_data
from src.utils import csv_import, market_db, market_sync, mt5_market
from src.utils.bot_watchdog import is_account_busy
from src.utils.symbol_setups import settings_zones

router = APIRouter(tags=["Market"])

# Broker saati farkı yalnızca yaz/kış saatinde değişir: güvenilir ölçüm 10 dk tekrar kullanılır
# (sayfa her açılışta MT5'e bağlanmasın). Son güvenilir ölçüm, MT5'e ulaşılamayınca yedek olur.
CLOCK_CACHE_SEC = 600
OFFSET_LOG_MAX_AGE = 24 * 3600  # /rates, /coverage: DB-Protokoll nur so lange als „aktuell“
# /clock ohne Messung (Markt zu, nach Neustart): letzter protokollierter Abstand des Servers, höchstens so alt (1213-A1.1.2)
CLOCK_FALLBACK_MAX_AGE = 30 * 24 * 3600
# Zaman dilimleri UTC−12…UTC+14; dışındaki kayıt eski tick'ten çıkmıştır (frontend marketApi ile aynı sınır)
OFFSET_RANGE = (-12 * 3600, 14 * 3600)
# Piyasa kapalıyken (güvenilir ölçüm yok) her sayfa açılışı MT5'e bağlanmasın: kısa süre tekrar kullanılır
UNSURE_CACHE_SEC = 60
# Anahtar (hesap, sunucu): hesap başka sunucuya taşınınca eski sunucunun farkı kullanılmaz (1227-A3.58)
_last_clock: dict[tuple[str, str], tuple[dict, float]] = {}
_last_unsure: dict[tuple[str, str], float] = {}
# Aynı hesap için eşzamanlı istekler (iki sekme) tek ölçüm yapsın
_clock_locks: dict[str, asyncio.Lock] = {}


def _first_zone_symbol(account_id: str) -> Optional[str]:
    path = _find_settings_file(account_id)
    if path is None:
        return None
    try:
        zones = settings_zones(_load_settings_data(path))
    except Exception:
        return None
    return next((z["symbol"] for z in zones if isinstance(z, dict) and z.get("symbol")), None)


@router.get(
    "/market/{account_id}/time-check",
    dependencies=[Depends(require_admin), Depends(account_access)],
)
async def time_check(account_id: str, symbol: Optional[str] = None):
    """Broker saati ↔ VPS UTC, son M1 mumları, son işlem, hesap ve sembol modeli.

    `symbol` verilmezse hesabın ilk bölgesinin sembolü kullanılır.
    """
    account = next((a for a in _load_accounts() if str(a.get("id")) == account_id), None)
    if account is None:
        raise HTTPException(status_code=404, detail=f"Account '{account_id}' not found")
    symbol = (symbol or "").strip() or _first_zone_symbol(account_id)
    if not symbol:
        raise HTTPException(
            status_code=400, detail="Sembol yok: ?symbol= verin veya hesaba bir bölge ekleyin."
        )
    # /start, /stop veya bekçi bu hesapla MT5'e bağlanıyor: araya girip süresini yeme
    if is_account_busy(account_id):
        raise HTTPException(
            status_code=409,
            detail="Hesap şu an başlatılıyor/durduruluyor; birkaç saniye sonra tekrar deneyin.",
        )
    try:
        result = await asyncio.to_thread(mt5_market.time_check, account, symbol)
    except mt5_market.MarketDataError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    return {"account_id": account_id, **result}


def _logged_offset(server: str) -> int | None:
    if not server:
        return None
    try:
        offset = market_db.last_broker_offset(server, CLOCK_FALLBACK_MAX_AGE)
    except market_db.MarketDbUnavailable:
        return None
    return offset if offset is not None and OFFSET_RANGE[0] <= offset <= OFFSET_RANGE[1] else None


def _clock_reply(account_id: str, measured: dict | None, cached: bool, logged: int | None = None) -> dict:
    """Güvenilir ölçüm (measured) veya güvenilir ölçüm yok (None).

    `logged`: ölçüm yokken veritabanında kayıtlı son güvenilir fark. `reliable` false kalır (Grafik/İstatistik
    uyarısı aynı), ama fark döner ve `source="log"` ile işaretlidir; backtest bunu kullanır.
    """
    if measured is None:
        if logged is None:
            return {"account_id": account_id, "reliable": False, "offset_sec": None, "offset_hours": None,
                    "server_now": None, "cached": cached}
        return {"account_id": account_id, "reliable": False, "offset_sec": logged, "offset_hours": logged / 3600,
                "server_now": round(time.time() + logged, 3), "cached": True, "source": "log"}
    return {
        "account_id": account_id,
        **measured,
        # Şimdiki broker saati: ölçülen fark + şimdiki VPS UTC'si
        "server_now": round(time.time() + measured["offset_sec"], 3),
        "cached": cached,
    }


@router.get("/market/{account_id}/clock", dependencies=[Depends(account_access)])
async def clock(account_id: str, symbol: Optional[str] = None):
    """Broker saatinin UTC farkı (salt-okunur).

    `reliable=true` yalnız güvenilir ölçümde (taze tick). Piyasa kapalıyken eski tick'ten çıkan
    fark anlamsızdır (ör. 2 gün eski tick → "UTC−45"): o zaman bellekteki son güvenilir ölçüm, o da yoksa
    bu sunucunun protokoldeki son farkı (en çok 30 gün; reliable=false, source="log"), o da yoksa
    offset_sec=null döner. MT5'e ulaşılamazsa da aynı sıra geçerlidir; hiçbiri yoksa hata.
    """
    lock = _clock_locks.setdefault(account_id, asyncio.Lock())
    async with lock:
        now = time.monotonic()
        account = next((a for a in _load_accounts() if str(a.get("id")) == account_id), None)
        if account is None:
            raise HTTPException(status_code=404, detail=f"Account '{account_id}' not found")
        server = str(account.get("server") or "")
        key = (account_id, server)
        last = _last_clock.get(key)
        if last and now - last[1] < CLOCK_CACHE_SEC:
            return _clock_reply(account_id, last[0], cached=True)

        async def unmeasured(cached: bool) -> dict:
            """Son güvenilir ölçüm (bellek), o da yoksa protokoldeki fark."""
            if last:
                return _clock_reply(account_id, last[0], cached=True)
            logged = await asyncio.to_thread(_logged_offset, server)
            return _clock_reply(account_id, None, cached=cached, logged=logged)

        unsure_at = _last_unsure.get(key)
        if unsure_at is not None and now - unsure_at < UNSURE_CACHE_SEC:
            return await unmeasured(cached=True)

        error: Optional[HTTPException] = None
        if is_account_busy(account_id):
            error = HTTPException(status_code=409, detail="Hesap şu an başlatılıyor/durduruluyor.")
        else:
            symbol = (symbol or "").strip() or _first_zone_symbol(account_id)
            try:
                measured = await asyncio.to_thread(mt5_market.measure_clock, account, symbol)
            except mt5_market.MarketDataError as exc:
                error = HTTPException(status_code=exc.status, detail=exc.detail)
            else:
                if measured["reliable"]:
                    _last_clock[key] = (measured, time.monotonic())
                    _last_unsure.pop(key, None)
                    return _clock_reply(account_id, measured, cached=False)
                _last_unsure[key] = time.monotonic()
                return await unmeasured(cached=False)
        reply = await unmeasured(cached=True)
        if reply["offset_sec"] is not None:
            return reply
        raise error


def _account_or_404(account_id: str) -> dict:
    account = next((a for a in _load_accounts() if str(a.get("id")) == account_id), None)
    if account is None:
        raise HTTPException(status_code=404, detail=f"Account '{account_id}' not found")
    # Mumlar sunucuya aittir (kaynak = sunucu adı): sunucusu olmayan hesaplar karışmasın
    if not str(account.get("server") or "").strip():
        raise HTTPException(status_code=400, detail="Hesapta MT5 sunucusu yok; önce hesabı düzenleyin.")
    return account


def _clock_now(account_id: str, server: str) -> tuple[float | None, int | None]:
    """Son güvenilir ölçümden şimdiki broker saati ve farkı (ölçüm yoksa None).

    Önce /clock'un bellekteki ölçümü; yoksa (ör. worker yeniden başladı) veritabanına mum
    çekerken kaydedilen son güvenilir fark (en fazla OFFSET_LOG_MAX_AGE eski, yaz saati değişimi).
    """
    last = _last_clock.get((account_id, server))
    offset = last[0]["offset_sec"] if last else None
    if offset is None and server:
        try:
            offset = market_db.last_broker_offset(server, OFFSET_LOG_MAX_AGE)
        except market_db.MarketDbUnavailable:
            offset = None
    if offset is None:
        return None, None
    return round(time.time() + offset, 3), offset


@router.get("/market/{account_id}/rates", dependencies=[Depends(account_access)])
async def rates(
    request: Request,
    account_id: str,
    symbol: str,
    timeframe: str = "M1",
    from_: int = Query(..., alias="from", ge=0),
    to: int = Query(..., gt=0),
    source: Optional[str] = None,
    tick_spread: bool = False,
    tick_replay: bool = False,
    clean: bool = False,
):
    """Mumlar [from, to) MT5 zamanında, sütun sütun. Eksik/alınamayan parçalar `missing`'de.

    `source=csv:<import_id>`: onaylanmış bir CSV içe aktarmasından (MT5'e hiç bağlanmaz).
    `tick_spread=1` (BKT-19, yalnız M1, MT5 kaynağı): ek sütunlar `sa`/`sx` (dakikanın zaman ağırlıklı ve en büyük
    tick spread'i, puan; tick yoksa null) ve `tick_missing`. Eksik dakikalar ihtiyaç anında hesaplanıp saklanır.
    BKT-22: ayrıca `ahi`/`alo` (dakikanın en yüksek/en düşük Ask'ı, tam puan) ve `g` (fiyat ızgarası, puan; 1 = yok).
    `clean=1` (1214-A2.1, M5…D1, yalnız MT5 kaynağı): ek sütunlar `co`/`ch`/`cl` (gün dönümü fitilleri atılmış açılış/
    tepe/dip; ham değere eşitse null), `al`/`ah` (Ask tahmini alt sınırı) ve `clean_missing` (M5'i henüz yüklenmemiş mumlar).
    `tick_replay=1` (BKT-20, yalnız `tick_spread=1` ile): ek `replay` sütunları, rollover/sıçrama dakikalarının tick'leri.
    """
    if timeframe not in market_sync.TIMEFRAMES:
        raise HTTPException(status_code=400, detail=f"Zaman dilimi {timeframe} desteklenmiyor")
    if to <= from_:
        raise HTTPException(status_code=400, detail="'to', 'from'dan büyük olmalı")
    if tick_spread and timeframe != "M1":
        raise HTTPException(status_code=400, detail="tick_spread yalnız M1 için")
    if clean and (timeframe == "M1" or tick_spread or source):
        raise HTTPException(status_code=400, detail="clean yalnız M5…D1, MT5 kaynağı, tick_spread olmadan")
    if tick_replay and not tick_spread:
        raise HTTPException(status_code=400, detail="tick_replay tick_spread ister")
    if source:
        if not source.startswith(market_db.CSV_SOURCE_PREFIX):
            raise HTTPException(status_code=400, detail="source must be csv:<import_id>")
        return await _csv_call(
            csv_import.get_rates, _viewer(request, account_id), source[len(market_db.CSV_SOURCE_PREFIX):],
            symbol.strip(), timeframe, from_, to,
        )
    account = _account_or_404(account_id)
    symbol = symbol.strip()
    if not symbol:
        raise HTTPException(status_code=400, detail="Sembol boş")
    try:
        result = await asyncio.to_thread(
            market_sync.get_rates, account, symbol, timeframe, from_, to, is_account_busy(account_id), tick_spread,
            tick_replay, clean
        )
    except market_db.MarketDbUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except mt5_market.MarketDataError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    server_now, offset = _clock_now(account_id, str(account.get("server") or ""))
    return {"account_id": account_id, **result, "server_now": server_now, "offset_sec": offset}


QUOTES_MAX_SYMBOLS = 200  # wie FavoritesModel


@router.get("/market/{account_id}/quotes", dependencies=[Depends(account_access)])
async def quotes(account_id: str, symbols: str = Query(..., max_length=QUOTES_MAX_SYMBOLS * 41)):
    """FRM-29: virgülle ayrılmış semboller için son fiyat, önceki gün kapanışı ve hane sayısı.

    Salt-okunur, veri sorgusu kipinde (çalışan botun oturumu değişmez). Terminal başka hesapta,
    sembol bilinmiyor ya da tick yok: o sembol `null`; terminale hiç ulaşılamazsa 503.
    """
    names = list(dict.fromkeys(s.strip() for s in symbols.split(",") if s.strip()))
    if not names:
        raise HTTPException(status_code=400, detail="Sembol listesi boş")
    if len(names) > QUOTES_MAX_SYMBOLS or any(len(n) > 40 for n in names):
        raise HTTPException(status_code=400, detail="Çok fazla ya da çok uzun sembol")
    account = _account_or_404(account_id)
    if is_account_busy(account_id):
        raise HTTPException(status_code=409, detail="Hesap şu an başlatılıyor/durduruluyor.")
    try:
        found = await asyncio.to_thread(mt5_market.quotes, account, names)
    except mt5_market.MarketDataError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    return {"account_id": account_id, "quotes": found}


@router.get("/market/{account_id}/calc-context", dependencies=[Depends(account_access)])
async def calc_context(account_id: str, symbol: str = Query(..., min_length=1, max_length=40)):
    """TLS-01: Grid-Risiko-Rechner. Bakiye, kaldıraç, stop-out seviyesi ve 1 lotun marjı.

    Salt-okunur, veri sorgusu kipinde (çalışan botun oturumu değişmez). Emir açmaz.
    """
    symbol = symbol.strip()
    if not symbol:
        raise HTTPException(status_code=400, detail="Sembol boş")
    account = _account_or_404(account_id)
    if is_account_busy(account_id):
        raise HTTPException(status_code=409, detail="Hesap şu an başlatılıyor/durduruluyor.")
    try:
        data = await asyncio.to_thread(mt5_market.calc_context, account, symbol)
    except mt5_market.MarketDataError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    return {"account_id": account_id, **data}


@router.get(
    "/market/{account_id}/ticks",
    dependencies=[Depends(require_admin), Depends(account_access)],
)
async def ticks(
    account_id: str,
    symbol: str,
    from_: int = Query(..., alias="from", ge=0),
    to: int = Query(..., gt=0),
):
    """BKT-17: ham tick'ler [from, to] MT5 zamanında (saniye), en çok 2 saatlik pencere.

    Salt-okunur, yalnızca yönetici, veri sorgusu kipinde. Yanıt: sütunlar time_msc/bid/ask/flags.
    """
    symbol = symbol.strip()
    if not symbol or len(symbol) > 40:
        raise HTTPException(status_code=400, detail="Sembol boş ya da çok uzun")
    if to <= from_:
        raise HTTPException(status_code=400, detail="'to', 'from'dan büyük olmalı")
    if to - from_ > mt5_market.TICKS_MAX_WINDOW_SEC:
        raise HTTPException(status_code=400, detail="Pencere en çok 2 saat olabilir")
    account = _account_or_404(account_id)
    if is_account_busy(account_id):
        raise HTTPException(status_code=409, detail="Hesap şu an başlatılıyor/durduruluyor.")
    try:
        rows = await asyncio.to_thread(mt5_market.ticks, account, symbol, from_, to)
    except mt5_market.MarketDataError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    return {"account_id": account_id, "symbol": symbol, "from": from_, "to": to, "count": len(rows), "ticks": rows}


@router.get("/market/{account_id}/replay", dependencies=[Depends(account_access)])
async def replay_minutes(
    account_id: str,
    symbol: str,
    start: int = Query(..., ge=0),
    m: str = Query(..., max_length=14000),
):
    """BKT-23: Ticks einzelner Minuten für den Trigger-Replay des Backtests (alle Rollen, nur eigene Konten).

    `start` = Minute (MT5-Zeit, Sekunden, durch 60 teilbar), `m` = Minutenabstände ("0,5,1": start, +5, +6 Minuten;
    höchstens 2000 Minuten, 3 Tage Spanne). Antwort: Spalten t/kind/off/ms/b/a wie `replay` bei /rates (kind T =
    auf Abruf geholt, S/J = Rollover-/Sprungminuten) und `missing` (busy, budget, error). Minuten ohne Tick fehlen.
    Salt-okunur, veri sorgusu kipinde; Tick-Abrufe in 2-Stunden-Stücken, einzeln unter dem gemeinsamen MT5-Slot.
    """
    symbol = symbol.strip()
    if not symbol or len(symbol) > 40:
        raise HTTPException(status_code=400, detail="Sembol boş ya da çok uzun")
    try:
        minutes = market_sync.parse_replay_minutes(start, m)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    account = _account_or_404(account_id)
    try:
        result = await asyncio.to_thread(
            market_sync.get_replay_minutes, account, symbol, minutes, is_account_busy(account_id))
    except market_db.MarketDbUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except mt5_market.MarketDataError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    return {"account_id": account_id, "symbol": symbol, **result}


@router.get("/market/{account_id}/coverage", dependencies=[Depends(account_access)])
async def coverage(account_id: str, symbol: str):
    """Bu sembol için veritabanındaki durum: zaman dilimi ve durum başına aralık, veritabanı boyutu."""
    account = _account_or_404(account_id)
    try:
        summary = await asyncio.to_thread(market_db.coverage_summary, str(account.get("server") or ""), symbol)
    except market_db.MarketDbUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    server_now, offset = _clock_now(account_id, str(account.get("server") or ""))
    return {
        "account_id": account_id,
        "symbol": symbol,
        "source": account.get("server"),
        "coverage": summary,
        "tick_spread": await asyncio.to_thread(market_db.tick_coverage_summary, str(account.get("server") or ""), symbol),
        "db_bytes": market_db.size_bytes(),
        "db_max_bytes": market_db.max_bytes(),
        "server_now": server_now,
        "offset_sec": offset,
    }


@router.get("/history/{account_id}/deals", dependencies=[Depends(account_access)])
async def deals(
    account_id: str,
    from_: int = Query(0, alias="from", ge=0),
    to: Optional[int] = Query(None, gt=0),
    resync: bool = False,
    symbol: Optional[str] = Query(None, max_length=64),
):
    """Hesabın deal'leri [from, to) MT5 zamanında (bakiye işlemleri dahil) + bölge kaydı.

    `symbol`: yalnız bu sembolün deal'leri. Yanıt thread'de hazır üretilir: bir dict dönseydi FastAPI onu
    event loop üzerinde jsonable_encoder'dan geçirirdi (48.000 deal'de döngü 1,2–1,4 sn durdu, 1219-A1.3)."""
    account = _account_or_404(account_id)
    # Üst sınır yoksa "şimdi": broker en fazla UTC+14, bir gün pay her farkı kapsar
    to = to or int(time.time()) + mt5_market.FUTURE_MARGIN_SEC
    if to <= from_:
        raise HTTPException(status_code=400, detail="'to', 'from'dan büyük olmalı")
    try:
        busy = is_account_busy(account_id)
        return await asyncio.to_thread(
            lambda: JSONResponse(market_sync.get_deals(account_id, account, from_, to, busy, resync, symbol))
        )
    except market_db.MarketDbUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))


MAX_ORDERS_SPAN_SEC = 31 * 86400


@router.get("/history/{account_id}/orders", dependencies=[Depends(account_access)])
async def live_orders(
    account_id: str,
    from_: int = Query(..., alias="from", ge=0),
    to: int = Query(..., gt=0),
):
    """Pending Orders (Limit/Stop), die irgendwann in [from, to) warteten (BKT-24); `to = from + 1` = Zustand bei `from`."""
    account = _account_or_404(account_id)
    if to <= from_:
        raise HTTPException(status_code=400, detail="'to', 'from'dan büyük olmalı")
    if to - from_ > MAX_ORDERS_SPAN_SEC:
        raise HTTPException(status_code=400, detail="Aralık en çok 31 gün olabilir")
    try:
        return await asyncio.to_thread(
            market_sync.get_live_orders, account_id, account, from_, to, is_account_busy(account_id)
        )
    except market_db.MarketDbUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))


# --------------------------------------------------------------------------- CSV-Import (BKT-05)
class ImportCreate(BaseModel):
    symbol: str = Field(..., max_length=32)
    timeframe: str = Field(..., max_length=4)
    filename: str = Field("", max_length=255)
    size: int
    time_offset_sec: int = 0
    time_offset_mode: Literal['fixed', 'row'] = 'fixed'


class ImportCommit(BaseModel):
    # Onay: örtüşen dosya varken devam et. Eski dosya silinmez; seri yalnız eksik dakikalarla uzar (1107-A5.2).
    extend: bool = False


async def _csv_call(func, *args):
    """CSV-Import-Funktion in einem Thread; Fehler werden zu HTTP-Antworten."""
    try:
        return await asyncio.to_thread(func, *args)
    except csv_import.ImportFailure as exc:
        detail = {"detail": exc.detail, "errors": exc.errors} if exc.errors else exc.detail
        raise HTTPException(status_code=exc.status, detail=detail)
    except market_db.MarketDbUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))


def _viewer(request: Request, account_id: str) -> csv_import.Viewer:
    """Wer fragt: Konto (Server stammt aus dem Konto, nie aus der Anfrage) und Rolle."""
    account = _account_or_404(account_id)
    return csv_import.Viewer(account_id, str(account.get("server") or "").strip(), get_principal(request).is_admin)


@router.get("/market/{account_id}/imports", dependencies=[Depends(account_access)])
async def list_imports(request: Request, account_id: str):
    """CSV-Importe: Dateien (die des Servers + eigene unfertige) und die Serien (Server + Symbol + Zeitrahmen)."""
    return await _csv_call(csv_import.list_imports, _viewer(request, account_id))


@router.post("/market/{account_id}/imports", dependencies=[Depends(account_access)])
async def create_import(account_id: str, body: ImportCreate):
    account = _account_or_404(account_id)
    return await _csv_call(
        csv_import.create, account_id, str(account.get("server") or ""), body.symbol, body.timeframe, body.filename,
        body.size, body.time_offset_sec, body.time_offset_mode
    )


@router.put("/market/{account_id}/imports/{import_id}/chunk", dependencies=[Depends(account_access)])
async def import_chunk(account_id: str, import_id: str, request: Request, index: int = Query(..., ge=0)):
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > csv_import.MAX_CHUNK_BYTES:
        raise HTTPException(status_code=413, detail="Chunk is too large")
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > csv_import.MAX_CHUNK_BYTES:  # Content-Length kann fehlen oder lügen
            raise HTTPException(status_code=413, detail="Chunk is too large")
    return await _csv_call(csv_import.add_chunk, account_id, import_id, index, bytes(data))


@router.post("/market/{account_id}/imports/{import_id}/commit", dependencies=[Depends(account_access)])
async def commit_import(account_id: str, import_id: str, body: ImportCommit):
    return await _csv_call(csv_import.commit, account_id, import_id, body.extend)


@router.delete("/market/{account_id}/imports/{import_id}", dependencies=[Depends(account_access)])
async def delete_import(request: Request, account_id: str, import_id: str):
    """Unfertigen Upload bricht sein Konto ab; eine fertige Datei löscht nur der Admin (endgültig, 403 sonst)."""
    await _csv_call(csv_import.delete, _viewer(request, account_id), import_id)
    return {"deleted": import_id}
