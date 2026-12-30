"""FRM-82: Telegram bağlantısı (plan 1219-A1, Faz 2). Arayüz Faz 3'tedir; bu uçlar yalnız mantıktır.

Her uç isteği yapan kullanıcıya bağlıdır (kimlik anahtardan gelir, yoldan değil). Sohbet kimliği ve bot anahtarı yanıtlara girmez.
FRM-95 davetliler: `/me/telegram/{recipients,invites,sender-name}`; başkasının kayıt numarası 404. Davet bağlantısı yalnız
oluşturma, yenileme ve `invites/{id}/link` cevabındadır (`no-store`); listede yalnız `viewable` vardır (1230-A1).
"""
import asyncio
import secrets
import time

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from src.api.access import can_access_account
from src.api.auth import Principal, get_principal
from src.utils import formation_alarm_db as alarm_db
from src.utils import telegram_bot as bot
from src.utils import telegram_db as tdb
from src.utils import telegram_guests as guests
from src.utils.paths import safe_user_id

router = APIRouter(tags=["Telegram"])


def _uid(principal: Principal) -> str:
    try:
        return safe_user_id(principal.user_id)
    except ValueError:
        raise HTTPException(status_code=403, detail="no telegram link for this principal")


def _state(uid: str) -> dict:
    configured = bot.configured()
    link = tdb.get_link(uid) if configured else None
    state = "not_configured" if not configured else "not_linked" if link is None else "linked" if link["active"] else "blocked"
    return {
        "state": state,
        "configured": configured,
        "linked": state == "linked",
        "blocked": state == "blocked",
        "bot_username": bot.get_bot().ensure_username() if configured else None,
        "linked_at": int(link["linked_at"]) if link else None,
        "code_pending": tdb.code_pending(uid) if configured else False,
    }


@router.get("/me/telegram")
async def get_telegram(principal: Principal = Depends(get_principal)):
    return await asyncio.to_thread(_state, _uid(principal))


def _make_link(uid: str) -> dict:
    if not bot.configured():
        raise HTTPException(status_code=503, detail="telegram is not set up")
    username = bot.get_bot().ensure_username()
    if not username:
        raise HTTPException(status_code=503, detail="telegram bot is not reachable")
    code = secrets.token_urlsafe(16)  # 22 karakter, yalnız A–Z a–z 0–9 _ -
    expires = tdb.new_code(uid, code)  # eski bekleyen kod geçersizleşir
    return {"url": f"https://t.me/{username}?start={code}", "code": code, "expires_in": tdb.CODE_TTL_SEC, "expires_at": int(expires)}


@router.post("/me/telegram/link")
async def link_telegram(response: Response, principal: Principal = Depends(get_principal)):
    result = await asyncio.to_thread(_make_link, _uid(principal))
    response.headers["Cache-Control"] = "no-store"
    return result


def _queue_test(uid: str) -> dict:
    if not bot.configured():
        raise HTTPException(status_code=503, detail="telegram is not set up")
    link = tdb.get_link(uid)
    if link is None or not link["active"]:
        raise HTTPException(status_code=409, detail="telegram is not linked")
    now = time.time()
    tdb.enqueue(uid, f"test:{uid}:{int(now // 5)}", {"kind": "test"}, now=now)  # 5 sn içinde art arda test tek mesajdır
    bot.get_bot().wake()
    return {"queued": True}


@router.post("/me/telegram/test")
async def test_telegram(principal: Principal = Depends(get_principal)):
    return await asyncio.to_thread(_queue_test, _uid(principal))


@router.delete("/me/telegram")
async def unlink_telegram(principal: Principal = Depends(get_principal)):
    had = await asyncio.to_thread(tdb.unlink, _uid(principal))
    return {"linked": False, "was_linked": had}


# ---------------------------------------------------------------------- davetliler (FRM-95)
class SenderName(BaseModel):
    sender_name: str


class Invite(BaseModel):
    sender_name: str | None = None
    label: str | None = None


class InviteLabel(BaseModel):
    label: str


def _username() -> str:
    if not bot.configured():
        raise HTTPException(status_code=503, detail="telegram is not set up")
    username = bot.get_bot().ensure_username()
    if not username:
        raise HTTPException(status_code=503, detail="telegram bot is not reachable")
    return username


@router.get("/me/telegram/recipients")
async def list_recipients(principal: Principal = Depends(get_principal)):
    return await asyncio.to_thread(guests.overview, _uid(principal), None, bot.token())


@router.get("/me/telegram/sender-name")
async def get_sender_name(principal: Principal = Depends(get_principal)):
    return {"sender_name": await asyncio.to_thread(guests.sender_name, _uid(principal))}


@router.put("/me/telegram/sender-name")
async def put_sender_name(body: SenderName, principal: Principal = Depends(get_principal)):
    try:
        return {"sender_name": await asyncio.to_thread(guests.set_sender_name, _uid(principal), body.sender_name)}
    except guests.BadName as exc:
        raise HTTPException(status_code=422, detail=str(exc))


def _with_url(info: dict, username: str) -> dict:
    """Kod yalnız adresin içinde döner. `remaining`: istemcinin saatinden bağımsız kalan saniye."""
    out = {k: v for k, v in info.items() if k != "code"}
    return {**out, "remaining": max(0, info["expires_at"] - int(time.time())), "url": f"https://t.me/{username}?start={info['code']}"}


def _guest_call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except guests.NotLinked:
        raise HTTPException(status_code=409, detail="telegram is not linked")
    except guests.LimitReached:
        raise HTTPException(status_code=409, detail="recipient limit reached")
    except guests.NotShown:
        raise HTTPException(status_code=409, detail="link cannot be shown")
    except guests.BadName as exc:
        raise HTTPException(status_code=422, detail=str(exc))


def _make_invite(uid: str, name: str | None, label: str | None) -> dict:
    username = _username()
    nonce = guests.new_nonce()
    code = guests.derive_code(bot.token(), nonce)
    info = _guest_call(guests.create_invite, uid, code, name=name, nonce=nonce, label=label)
    return _with_url({**info, "code": code}, username)


def _existing_invite(fn, uid: str, invite_id: int) -> dict:
    username = _username()
    info = _guest_call(fn, uid, invite_id, bot.token())
    if info is None:
        raise HTTPException(status_code=404, detail="invitation not found")
    return _with_url(info, username)


@router.post("/me/telegram/invites")
async def create_invite(body: Invite, response: Response, principal: Principal = Depends(get_principal)):
    result = await asyncio.to_thread(_make_invite, _uid(principal), body.sender_name, body.label)
    response.headers["Cache-Control"] = "no-store"
    return result


@router.get("/me/telegram/invites/{invite_id}/link")
async def show_invite(invite_id: int, response: Response, principal: Principal = Depends(get_principal)):
    result = await asyncio.to_thread(_existing_invite, guests.open_link, _uid(principal), invite_id)
    response.headers["Cache-Control"] = "no-store"
    return result


@router.post("/me/telegram/invites/{invite_id}/renew")
async def renew_invite(invite_id: int, response: Response, principal: Principal = Depends(get_principal)):
    result = await asyncio.to_thread(_existing_invite, guests.renew_invite, _uid(principal), invite_id)
    response.headers["Cache-Control"] = "no-store"
    return result


@router.put("/me/telegram/invites/{invite_id}/label")
async def label_invite(invite_id: int, body: InviteLabel, principal: Principal = Depends(get_principal)):
    found, label = await asyncio.to_thread(_guest_call, guests.set_invite_label, _uid(principal), invite_id, body.label)
    if not found:
        raise HTTPException(status_code=404, detail="invitation not found")
    return {"label": label}


@router.delete("/me/telegram/invites/{invite_id}")
async def cancel_invite(invite_id: int, principal: Principal = Depends(get_principal)):
    if not await asyncio.to_thread(guests.cancel_invite, _uid(principal), invite_id):
        raise HTTPException(status_code=404, detail="invitation not found")
    return {"cancelled": True}


async def _switch(fn, principal: Principal, recipient_id: int, state: str) -> dict:
    result = await asyncio.to_thread(fn, _uid(principal), recipient_id)
    if result == "missing":
        raise HTTPException(status_code=404, detail="recipient not found")
    if result == "state":
        raise HTTPException(status_code=409, detail="recipient is not in a state for this action")
    return {"state": state}


@router.post("/me/telegram/recipients/{recipient_id}/pause")
async def pause_recipient(recipient_id: int, principal: Principal = Depends(get_principal)):
    return await _switch(guests.pause, principal, recipient_id, "paused")


@router.post("/me/telegram/recipients/{recipient_id}/resume")
async def resume_recipient(recipient_id: int, principal: Principal = Depends(get_principal)):
    return await _switch(guests.resume, principal, recipient_id, "active")


@router.delete("/me/telegram/recipients/{recipient_id}")
async def remove_recipient(recipient_id: int, principal: Principal = Depends(get_principal)):
    result = await asyncio.to_thread(guests.remove, _uid(principal), recipient_id)
    if result is None:
        raise HTTPException(status_code=404, detail="recipient not found")
    if result["notified"] and bot.configured():
        bot.get_bot().wake()
    return {"removed": True, **result}


def _entry(principal: Principal, entry_id: int) -> dict:
    entry = alarm_db.get_history_entry(_uid(principal), entry_id)
    # Erişim her istekte yeniden denetlenir (hesap sahipliği sonradan değişebilir); başkasının ve olmayan kayıt aynı 404
    if entry is None or not can_access_account(principal, str(entry["account_id"])):
        raise HTTPException(status_code=404, detail="alarm entry not found")
    return entry


@router.get("/me/formation-alarm/entry/{entry_id}")
async def get_alarm_entry(entry_id: int, principal: Principal = Depends(get_principal)):
    return await asyncio.to_thread(_entry, principal, entry_id)
