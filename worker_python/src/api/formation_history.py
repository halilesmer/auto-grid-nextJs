"""FRM-54: Formasyon geçmiş kaydı, hesaba bağlı (data/formation_history.sqlite). Tarama tarayıcıda; worker yalnız saklar."""
import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query

from src.api.access import account_access
from src.api.helpers import _load_accounts
from src.api.models import HISTORY_SET_KEY, HistorySyncModel
from src.utils import formation_history_db as db

router = APIRouter(tags=["FormationHistory"])


async def _require_account(account_id: str) -> None:
    # account_access lässt den Admin für jede ID durch; ohne Konto darf keine Zeile entstehen
    if not any(str(a.get("id")) == account_id for a in await asyncio.to_thread(_load_accounts)):
        raise HTTPException(status_code=404, detail=f"Account '{account_id}' not found")


@router.get("/formation-history/{account_id}/sets", dependencies=[Depends(account_access)])
async def history_sets(account_id: str):
    return {"status": "success", "account_id": account_id, "sets": await asyncio.to_thread(db.list_sets, account_id)}


@router.get("/formation-history/{account_id}", dependencies=[Depends(account_access)])
async def history_trades(
    account_id: str,
    set: str = Query(..., max_length=200, pattern=HISTORY_SET_KEY.pattern),
    ended: bool = False,
    from_: int | None = Query(None, alias="from", ge=0),
    to: int | None = Query(None, ge=0),
    limit: int = Query(db.PAGE_MAX, ge=1, le=db.PAGE_MAX),
    offset: int = Query(0, ge=0),
):
    result = await asyncio.to_thread(db.list_trades, account_id, set, ended=ended, from_=from_, to=to, limit=limit, offset=offset)
    return {"status": "success", "account_id": account_id, "set_key": set, **result}


@router.post("/formation-history/{account_id}/sync", dependencies=[Depends(account_access)])
async def history_sync(account_id: str, body: HistorySyncModel):
    await _require_account(account_id)
    try:
        result = await asyncio.to_thread(
            db.sync, account_id, set_key=body.set_key, settings=body.settings, symbol=body.symbol, versions=body.versions,
            scanned_from=body.scanned_from, scanned_to=body.scanned_to, complete_to=body.complete_to,
            trades=[t.model_dump() for t in body.trades],
        )
    except db.SetLimitError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except db.CursorGapError as exc:
        raise HTTPException(status_code=409, detail={"code": "gap", "symbol": exc.symbol, "form": exc.form, "scanned_to": exc.scanned_to, "scanned_from": exc.scanned_from})
    return {"status": "success", "account_id": account_id, "set_key": body.set_key, **result}
