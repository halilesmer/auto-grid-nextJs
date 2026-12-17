"""FRM-77: "İşleme girdim" işaretleri, kullanıcıya bağlı (data/entered_trades.sqlite). Tarama tarayıcıda; worker yalnız saklar.

Kullanıcı kimliği yoldan değil anahtardan gelir (`Principal`, `safe_user_id`): başkasının satırına yol yoktur. Her rol kullanabilir.
"""
import asyncio
import time

from fastapi import APIRouter, Depends, HTTPException, Query

from src.api.auth import Principal, get_principal
from src.api.models import (
    MAX_TICKET,
    ClosedPositionModel, EnteredExitModel, EnteredFillModel, EnteredKeepModel, EnteredKeyModel, EnteredOrderPriceModel,
    EnteredStatusBatchModel, EnteredTradeModel, PendingOrderModel, PositionLinkModel, PositionModel,
)
from src.api.helpers import _load_accounts
from src.utils import entered_trades_db as db
from src.utils import mt5_market, mt5_reader
from src.utils.bot_watchdog import is_account_busy
from src.utils.paths import safe_user_id

router = APIRouter(tags=["EnteredTrades"])


def _user(principal: Principal) -> str:
    try:
        return safe_user_id(principal.user_id)
    except ValueError:
        raise HTTPException(status_code=403, detail="no marks for this principal")


async def _run(fn, *args):
    try:
        return await asyncio.to_thread(fn, *args)
    except db.LimitError as exc:
        raise HTTPException(status_code=413, detail=str(exc))
    except db.NotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/me/entered-trades")
async def list_entered(scope: str = Query("list", pattern="^(list|all)$"), principal: Principal = Depends(get_principal)):
    return {"marks": await asyncio.to_thread(lambda: db.list_marks(_user(principal), scope=scope))}


@router.post("/me/entered-trades")
async def put_entered(body: EnteredTradeModel, principal: Principal = Depends(get_principal)):
    return {"mark": await _run(db.upsert, _user(principal), body.model_dump())}


@router.post("/me/entered-trades/fill")
async def fill_entered(body: EnteredFillModel, principal: Principal = Depends(get_principal)):
    return {"mark": await _run(db.fill, _user(principal), body.order_key, body.trade.model_dump(), body.filled_at)}


@router.post("/me/entered-trades/order-price")
async def order_price(body: EnteredOrderPriceModel, principal: Principal = Depends(get_principal)):
    return {"mark": await _run(db.set_order_price, _user(principal), body.key, body.price)}


@router.post("/me/entered-trades/keep-price")
async def keep_price(body: EnteredKeepModel, principal: Principal = Depends(get_principal)):
    return {"mark": await _run(db.keep_order_price, _user(principal), body.key, body.price)}


@router.post("/me/entered-trades/status")
async def status(body: EnteredStatusBatchModel, principal: Principal = Depends(get_principal)):
    return await _run(db.apply_status, _user(principal), [i.model_dump() for i in body.items])


@router.post("/me/entered-trades/exit")
async def exit_entered(body: EnteredExitModel, principal: Principal = Depends(get_principal)):
    return {"mark": await _run(db.exit_trade, _user(principal), body.key, body.price, body.time, body.result_pips)}


@router.post("/me/entered-trades/unfill")
async def unfill(body: EnteredKeyModel, principal: Principal = Depends(get_principal)):
    await _run(db.unfill, _user(principal), body.key)
    return {"deleted": True}


@router.delete("/me/entered-trades")
async def delete_entered(key: str = Query(..., min_length=1, max_length=300), principal: Principal = Depends(get_principal)):
    return {"deleted": await _run(db.delete, _user(principal), key)}


@router.post("/me/entered-trades/clear")
async def clear(principal: Principal = Depends(get_principal)):
    return {"cleared": await _run(db.clear_ended, _user(principal))}


# ── FRM-79: MT5'teki elle pozisyonlar ve emirler (yalnız okuma) ───────────────

SNAPSHOT_TTL_SEC = 15
SNAPSHOT_TIMEOUT_SEC = 25
OVERLAP_SEC = 24 * 3600  # broker saati UTC'den en çok bu kadar farklı olabilir; kapanış hiçbir saat diliminde atlanmaz
# account_id → (monotonic, hesabın kimliği, cevap). Kimlik (sahip, login, sunucu) okurken yeniden karşılaştırılır: hesap yeniden adlandırılır ya da silinip
# aynı kimlikle başka sahibe açılırsa eski cevap kimseye verilmez
_snapshots: dict[str, tuple[float, tuple, dict]] = {}


def _own_accounts(principal: Principal) -> list[dict]:
    """Kullanıcının hesapları; yönetici anahtarı için sahibi boş hesaplar (1216-A9.14 = A). Başkasının hesabı yoktur."""
    accounts = [a for a in _load_accounts() if a.get("id") is not None]
    if principal.is_admin:
        return [a for a in accounts if not str(a.get("owner") or "").strip()]
    return [a for a in accounts if a.get("owner") == principal.user_id]


def _own_account_or_404(principal: Principal, account_id: str) -> dict:
    found = next((a for a in _own_accounts(principal) if str(a.get("id")) == account_id), None)
    if found is None:
        raise HTTPException(status_code=404, detail="account not found")
    return found


def _read_snapshot(account: dict, since: int | None) -> dict:
    # Hesap başına bir okuyucu: takılan terminal öteki hesapları bekletmez
    return mt5_reader.run("account_snapshot", (account, since), SNAPSHOT_TIMEOUT_SEC, lane="account", key=str(account["id"]))


def _identity(account: dict) -> tuple:
    return (str(account.get("owner") or ""), str(account.get("login") or ""), str(account.get("server") or ""))


def _cached(account: dict) -> dict | None:
    entry = _snapshots.get(str(account["id"]))
    if entry is None or entry[1] != _identity(account):
        return None
    return entry[2] if time.monotonic() - entry[0] < SNAPSHOT_TTL_SEC else None


def _snapshot_for(user: str, account: dict) -> dict:
    """Bir hesabın cevabı (bloklayıcı; iş parçacığında koşar). Hata durumunda yalnız kısa kod döner: giriş ve sunucu sızmaz."""
    account_id = str(account["id"])
    base = {"account_id": account_id, "name": str(account.get("account_name") or account_id), "ok": False, "error": None,
            "currency": "", "positions": [], "orders": [], "closed": []}
    if is_account_busy(account_id):
        return {**base, "error": "busy"}
    try:
        int(account.get("login") or 0)
    except (TypeError, ValueError):
        return {**base, "error": "config"}
    cursor = db.get_cursor(user, account_id)
    cached = _cached(account)
    if cached is not None and (cursor is None or cursor <= cached["now"]):
        snap = cached
    else:
        try:
            # Örtüşme payı: bilet bazında tekrar ayıklanır. İlk okumada pay yalnız "zaten kapalı" biletleri gizlemek içindir (geriye dönük okuma yok).
            snap = _read_snapshot(account, (int(time.time()) if cursor is None else cursor) - OVERLAP_SEC)
        except mt5_reader.ReaderTimeout:
            return {**base, "error": "timeout"}
        except mt5_market.MarketDataError:
            return {**base, "error": "unavailable"}
        _snapshots[account_id] = (time.monotonic(), _identity(account), snap)
        if cursor is None:
            db.store_closed(user, account_id, [c for c in snap["closed"] if c["time_close"] <= snap["now"]], hidden=True)
        db.store_closed(user, account_id, snap["closed"])
        db.advance_cursor(user, account_id, snap["now"])
    return {**base, "ok": True, "currency": snap["currency"], "positions": snap["positions"], "orders": snap["orders"],
            "closed": db.list_closed(user, account_id, 0)}


def _clean(item: dict, model) -> dict:
    return model.model_validate(item).model_dump()  # yalnız bildirilen alanlar çıkar


@router.get("/me/positions")
async def positions(principal: Principal = Depends(get_principal)):
    user = _user(principal)
    accounts = _own_accounts(principal)
    rows = await asyncio.gather(*[asyncio.to_thread(_snapshot_for, user, a) for a in accounts])
    out = []
    for r in rows:
        out.append({**r, "positions": [_clean(p, PositionModel) for p in r["positions"]],
                    "orders": [_clean(o, PendingOrderModel) for o in r["orders"]],
                    "closed": [_clean(c, ClosedPositionModel) for c in r["closed"]]})
    links = await asyncio.to_thread(db.list_links, user, [r["account_id"] for r in out])
    return {"accounts": out, "links": links}


def _known_ticket(user: str, account: dict, ticket: int) -> bool:
    account_id = str(account["id"])
    entry = _snapshots.get(account_id)
    # Süresi geçmiş cevap da sayılır (bağ son okumaya göre yazılır), ama yalnız aynı hesabın (sahip, login, sunucu) cevabı
    if entry and entry[1] == _identity(account) and any(int(i["ticket"]) == ticket for i in (*entry[2]["positions"], *entry[2]["orders"])):
        return True
    return any(int(c["ticket"]) == ticket for c in db.list_closed(user, account_id, 0))


@router.post("/me/entered-trades/links")
async def put_link(body: PositionLinkModel, principal: Principal = Depends(get_principal)):
    user = _user(principal)
    account = _own_account_or_404(principal, body.account_id)
    if not await asyncio.to_thread(_known_ticket, user, account, body.ticket):
        raise HTTPException(status_code=404, detail="ticket not found")
    return {"link": await _run(db.put_link, user, body.account_id, body.ticket, body.key, body.declined, body.manual)}


@router.delete("/me/entered-trades/links")
async def delete_link(account_id: str = Query(..., min_length=1, max_length=100), ticket: int = Query(..., ge=1, le=MAX_TICKET),
                      principal: Principal = Depends(get_principal)):
    user = _user(principal)
    _own_account_or_404(principal, account_id)
    return {"link": await _run(db.unlink, user, account_id, ticket)}
