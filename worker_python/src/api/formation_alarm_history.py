"""FRM-84: Meldungsverlauf des Formationsalarms auf dem Worker (plan 1219-A1, Phase 4; Entscheidungen A1.11, A1.12).

Jede Route gehört dem Benutzer, der die Anfrage stellt (Kennung aus dem Schlüssel, nicht aus dem Pfad). Der Zugriff auf das Konto
wird bei jeder Anfrage neu geprüft; fremdes und fehlendes Konto geben dieselbe 404.
"""
import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query

from src.api.access import can_access_account
from src.api.auth import Principal, get_principal
from src.utils import formation_alarm
from src.utils import formation_alarm_db as alarm_db
from src.utils.paths import safe_user_id

router = APIRouter(tags=["FormationAlarm"])


def _uid(principal: Principal) -> str:
    try:
        return safe_user_id(principal.user_id)
    except ValueError:
        raise HTTPException(status_code=403, detail="no alarm history for this principal")


def _checked(principal: Principal, account: str) -> str:
    if not account.isascii() or not account.isdigit() or not can_access_account(principal, account):
        raise HTTPException(status_code=404, detail="account not found")
    return account


def _history(principal: Principal, account: str, since: int) -> dict:
    uid = _uid(principal)
    account = _checked(principal, account)
    return {"entries": alarm_db.list_history_since(uid, account, since), "latest_id": alarm_db.latest_history_id(uid, account), "limit": alarm_db.HISTORY_LIMIT, "enabled": formation_alarm.enabled()}


@router.get("/me/formation-alarm/history")
async def get_alarm_history(account: str = Query(...), since: int = Query(0, ge=0), principal: Principal = Depends(get_principal)):
    return await asyncio.to_thread(_history, principal, account, since)


def _clear(principal: Principal, account: str) -> dict:
    uid = _uid(principal)
    account = _checked(principal, account)
    return {"cleared": alarm_db.clear_history(uid, account), "account": account}


@router.delete("/me/formation-alarm/history")
async def clear_alarm_history(account: str = Query(...), principal: Principal = Depends(get_principal)):
    result = await asyncio.to_thread(_clear, principal, account)
    # Die anderen Geräte dieses Benutzers leeren ihre Liste (gleicher Verlauf auf allen Geräten)
    from src.api.ws_server import publish_formation_alarm

    publish_formation_alarm(principal.user_id, result["account"], [], kind="formation_alarm_clear")
    return {"cleared": result["cleared"]}
