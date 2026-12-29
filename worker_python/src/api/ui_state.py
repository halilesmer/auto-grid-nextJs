from fastapi import APIRouter, Depends, HTTPException
import asyncio
import json
import os
from src.api.access import account_access
from src.api.helpers import unreadable_error
from src.api.models import SettingsPayload
from src.utils.atomic_json import UnreadableFile, atomic_write_json, read_json_for_write
from src.utils.paths import get_ui_state_path

router = APIRouter(tags=["UI State"])
# Okuma iş parçacığında: hesap başına kilit olmadan iki komut aynı eski durumu okurdu
_write_locks: dict[str, asyncio.Lock] = {}


async def _read_states_for_write(path: str) -> dict:
    """Yalnız dosya yoksa boş; var ama okunamıyorsa öteki bölgelerin PAUSE durumu kaybolurdu."""
    try:
        states = await asyncio.to_thread(read_json_for_write, path)
        if not isinstance(states, dict):
            raise UnreadableFile("not an object")
    except FileNotFoundError:
        return {}
    except UnreadableFile as exc:
        raise unreadable_error(path, exc, "UI-STATE") from exc
    return states


@router.get("/ui-state/{account_id}", dependencies=[Depends(account_access)])
async def get_ui_state(account_id: str):
    path = get_ui_state_path(account_id)
    if not os.path.exists(path):
        return {"account_id": account_id, "states": {}}
    try:
        with open(path, "r", encoding="utf-8") as f:
            states = json.load(f)
        return {"account_id": account_id, "states": states}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.post("/ui-state/{account_id}", dependencies=[Depends(account_access)])
async def update_ui_state(account_id: str, payload: SettingsPayload):
    async with _write_locks.setdefault(account_id, asyncio.Lock()):
        return await _update_ui_state(account_id, payload)


async def _update_ui_state(account_id: str, payload: SettingsPayload):
    path = get_ui_state_path(account_id)
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)

        existing_states = await _read_states_for_write(path)

        incoming_data = payload.settings.get("states")

        if not incoming_data and any(k.isdigit() for k in payload.settings.keys()):
            incoming_data = payload.settings

        if isinstance(incoming_data, dict):
            for k, v in incoming_data.items():
                if str(k).isdigit():
                    existing_states[str(k)] = str(v).upper()

        atomic_write_json(path, existing_states)

        return {"status": "saved", "account_id": account_id, "states": existing_states}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))