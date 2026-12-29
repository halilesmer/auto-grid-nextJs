import asyncio
import json
import os
import glob
import weakref
from typing import Any, Optional

from fastapi import HTTPException
from src.utils.atomic_json import atomic_write_json, read_json_for_write
from src.utils.mt5_connection import safe_log

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CONFIGS_DIR = os.path.join(BASE_DIR, "configs")
LOGS_DIR = os.path.join(BASE_DIR, "logs")
ACCOUNTS_FILE = os.path.join(CONFIGS_DIR, "accounts.json")
USERS_FILE = os.path.join(CONFIGS_DIR, "users.json")


def canonical_login(value: Any) -> Optional[int]:
    """MT5 girişinin tek biçimi: pozitif tam sayı; geçersizse None.

    MT5 tarafı girişi `int()` ile okur: " 1002", "001002" ve "+1002" aynı hesaptır. Karşılaştırma ve kayıt
    bu biçimle yapılır. `int()` tek başına yetmez: "10_02" ve ASCII dışı rakamları da kabul eder.
    """
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        text = value.strip().removeprefix("+")
        if not (text.isascii() and text.isdigit() and len(text) <= 32):
            return None
        value = int(text)
    if not isinstance(value, int) or not 0 < value < 2**63:
        return None
    return value


_accounts_locks: "weakref.WeakKeyDictionary" = weakref.WeakKeyDictionary()


def accounts_write_lock() -> asyncio.Lock:
    """accounts.json'da okuma → değiştirme → yazma tek kilit altında (1227-A3.63). Olay döngüsü başına bir kilit."""
    loop = asyncio.get_running_loop()
    lock = _accounts_locks.get(loop)
    if lock is None:
        lock = _accounts_locks[loop] = asyncio.Lock()
    return lock


async def load_accounts_for_write() -> list:
    """`_load_accounts`, ardından yazmak için: dosya varsa ama okunamıyorsa UnreadableFile (hiçbir şey yazılmaz)."""
    try:
        data = await asyncio.to_thread(read_json_for_write, ACCOUNTS_FILE)
    except FileNotFoundError:
        return []
    return _normalize_accounts(data)


def _normalize_accounts(data) -> list:
    accounts = data.get("accounts", []) if isinstance(data, dict) else data
    for account in accounts:
        login = canonical_login(account.get("login")) if isinstance(account, dict) else None
        if login is not None:
            account["login"] = login
    return accounts


def _load_accounts() -> list:
    """accounts.json → list[dict]; eski kayıtların `login` değeri tek biçimde döner (geçersizse olduğu gibi)."""
    if not os.path.exists(ACCOUNTS_FILE):
        return []
    with open(ACCOUNTS_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    return _normalize_accounts(data)


def unreadable_error(path: str, exc: Exception, tag: str) -> HTTPException:
    """Dosya var ama okunamıyor: günlüğe yaz, hiçbir şeyin değişmediğini söyleyen 500 döndür."""
    name = os.path.basename(path)
    safe_log(f"❌ [{tag}] {name} okunamadı ({exc}), hiçbir şey değiştirilmedi")
    return HTTPException(
        status_code=500,
        detail=f"{name} is not readable; nothing was changed. Try again, or repair the file on the worker.",
    )


def _public_account(account: dict) -> dict:
    """API yanıtı için hesabın kopyası: MT5 şifresi asla dışarı verilmez.

    Şifre yerine yalnızca kayıtlı olup olmadığı (`has_password`) döner.
    """
    public = {k: v for k, v in dict(account).items() if k != "password"}
    public["has_password"] = bool(account.get("password"))
    return public


def _save_accounts(accounts: list) -> None:
    # Atomik: yerinde yazılan dosyayı okuyan erişim denetimi yarım JSON görüyordu (1227-A3.33)
    os.makedirs(CONFIGS_DIR, exist_ok=True)
    atomic_write_json(ACCOUNTS_FILE, {"accounts": accounts})


def _find_settings_file(account_id: str) -> Optional[str]:
    exact = os.path.join(CONFIGS_DIR, f"settings_{account_id}.json")
    if os.path.exists(exact):
        return exact
    pattern = os.path.join(CONFIGS_DIR, f"settings_{account_id}_*.json")
    matches = glob.glob(pattern)
    return matches[0] if matches else None


def _load_settings_data(path: str) -> dict:
    """Ayar dosyasını okur; eski kayıtlardaki iç içe {"settings": {...}} sarmalarını açar."""
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    while isinstance(data, dict) and "settings" in data and isinstance(data["settings"], dict):
        data = data["settings"]
    return data
