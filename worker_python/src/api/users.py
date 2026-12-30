"""Kullanıcı yönetimi (yalnızca yönetici) ve `GET /auth/me`.

Yönetici bir kullanıcı oluşturur, kişisel anahtarı bir kez görür ve kullanıcıya iletir.
Kullanıcı bu anahtarla bağlanınca yalnızca kendi hesaplarını görür (bkz. access.py).
"""
import asyncio
import os

from fastapi import APIRouter, Depends, HTTPException

from src.api import auth, users_store
from src.api.auth import Principal, get_principal, require_admin
from src.api.helpers import _load_accounts, _save_accounts, accounts_write_lock, load_accounts_for_write
from src.api.models import UserCreate
from src.utils.atomic_json import UnreadableFile
from src.utils.mt5_connection import safe_log
from src.utils.paths import get_user_prefs_path

router = APIRouter(tags=["Users"])


def _with_account_count(user: dict, accounts: list) -> dict:
    public = users_store.public_user(user)
    public["account_count"] = sum(1 for a in accounts if a.get("owner") == user["id"])
    return public


async def _change_users(change, *args):
    """users.json'da değişiklik; dosya okunamıyorsa 500 döner ve hiçbir şey yazılmaz."""
    try:
        # to_thread: dosya kilidini beklemek diğer bütün istekleri durdurmasın
        return await asyncio.to_thread(change, *args)
    except UnreadableFile as exc:
        safe_log(f"❌ [USERS] users.json okunamadı ({exc}), hiçbir şey değiştirilmedi")
        raise HTTPException(
            status_code=500,
            detail="users.json is not readable; nothing was changed. Try again, or repair the file on the worker.",
        ) from exc


@router.get("/auth/me")
async def me(principal: Principal = Depends(get_principal)):
    return {"id": principal.user_id, "name": principal.name, "role": principal.role}


@router.get("/users", dependencies=[Depends(require_admin)])
async def list_users():
    users = await _change_users(users_store.stored_users)
    accounts = _load_accounts()
    return {"users": [_with_account_count(u, accounts) for u in users]}


@router.post("/users", status_code=201, dependencies=[Depends(require_admin)])
async def create_user(payload: UserCreate):
    # Im offenen Modus (kein WORKER_API_KEY) ist jeder Admin; der erste Benutzer würde den offenen
    # Modus beenden und danach hätte niemand mehr Admin-Rechte
    if not auth.WORKER_API_KEY:
        raise HTTPException(
            status_code=409,
            detail="WORKER_API_KEY must be set on the worker before users can be created (setx WORKER_API_KEY …, then restart)",
        )
    created = await _change_users(users_store.create_user, payload.name)
    if created is None:
        raise HTTPException(status_code=409, detail=f"User '{payload.name}' already exists")
    user, key = created
    # Düz anahtar yalnızca bu yanıtta döner; sonradan okunamaz (yalnızca yenilenebilir)
    return {"user": _with_account_count(user, _load_accounts()), "key": key}


@router.post("/users/{user_id}/key", dependencies=[Depends(require_admin)])
async def rotate_user_key(user_id: str):
    rotated = await _change_users(users_store.rotate_key, user_id)
    if rotated is None:
        raise HTTPException(status_code=404, detail=f"User '{user_id}' not found")
    user, key = rotated
    return {"user": _with_account_count(user, _load_accounts()), "key": key}


@router.delete("/users/{user_id}", dependencies=[Depends(require_admin)])
async def delete_user(user_id: str):
    if not await _change_users(users_store.delete_user, user_id):
        raise HTTPException(status_code=404, detail=f"User '{user_id}' not found")
    # Kişisel tercih dosyası kullanıcıyla birlikte gider
    try:
        os.remove(get_user_prefs_path(user_id))
    except (OSError, ValueError):
        pass
    # FRM-82/93: Telegram bağlantısı, bekleyen kod, davetler, davetliler ve kuyruktaki mesajlar da gider (silinen kullanıcıdan mesaj gitmez)
    try:
        from src.utils import telegram_db

        await asyncio.to_thread(telegram_db.delete_user, user_id)
    except Exception as exc:  # noqa: BLE001
        print(f"⚠️ [USERS] Telegram bağlantısı silinemedi: {type(exc).__name__}")
    # Hesaplar ve çalışan botlar kalır; sahipsiz (yöneticiye ait) olurlar
    async with accounts_write_lock():
        try:
            accounts = await load_accounts_for_write()
        except UnreadableFile as exc:
            safe_log(f"❌ [USERS] accounts.json okunamadı ({exc}), hesap sahipleri değiştirilmedi")
            raise HTTPException(status_code=500, detail="accounts.json is not readable; account owners were not changed.") from exc
        released = 0
        for account in accounts:
            if account.get("owner") == user_id:
                account["owner"] = None
                released += 1
        if released:
            _save_accounts(accounts)
    return {"status": "deleted", "user_id": user_id, "released_accounts": released}
