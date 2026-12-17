"""FRM-77: "İşleme girdim" işaretleri, kullanıcıya bağlı (data/entered_trades.sqlite). Tarama tarayıcıda; worker yalnız saklar.

Kullanıcı kimliği yoldan değil anahtardan gelir (`Principal`, `safe_user_id`): başkasının satırına yol yoktur. Her rol kullanabilir.
"""
import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query

from src.api.auth import Principal, get_principal
from src.api.models import (
    EnteredExitModel, EnteredFillModel, EnteredKeepModel, EnteredKeyModel, EnteredOrderPriceModel, EnteredStatusBatchModel, EnteredTradeModel,
)
from src.utils import entered_trades_db as db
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
