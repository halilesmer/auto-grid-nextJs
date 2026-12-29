import asyncio
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from src.api import users_store
from src.api.access import account_access
from src.api.auth import Principal, get_principal
from src.api.models import AccountModel
from src.api.errors import DuplicateAccountProblem
from src.api.helpers import (
    _load_accounts,
    _public_account,
    _save_accounts,
    accounts_write_lock,
    canonical_login,
    load_accounts_for_write,
)
from src.api.system import find_mt5_terminals, terminal_name
from src.utils import account_data, account_media, market_db
from src.utils.bot_manager import is_bot_running
from src.utils.bot_watchdog import is_account_busy, unwatch

router = APIRouter(tags=["Accounts"])


def _has_password(account: AccountModel) -> bool:
    return bool((account.password or "").strip())


def _norm_path(path: str) -> str:
    return path.strip().replace("\\", "/").lower()


def _terminal_dir(path: str) -> str:
    return _norm_path(path).rsplit("/", 1)[0]


def _allowed_mt5_path(
    principal: Principal,
    path: Optional[str],
    accounts: list,
    stored: str = "",
    skip: Optional[int] = None,
) -> str:
    """Kaydedilecek terminal yolu. Kullanıcı terminalin adını gönderir (`terminal_name`, scan-mt5); yolu sunucu bulur.
    Güncellemeden önce açılmış formun gönderdiği tam yol da kabul edilir.

    Kullanıcı yalnızca kayıtlı (değişmemiş) ya da kurulu bir MT5 terminali verebilir.

    - Aksi halde `mt5.initialize(path=...)` VPS'te (UNC dahil) keyfi bir dosyayı çalıştırırdı.
    - Boş yol yasak: yolsuz initialize çalışan herhangi bir terminale bağlanır (ACC-11).
    - Başka bir sahibin (veya sahipsiz/yönetici) hesabının terminali seçilemez: aynı terminalde
      giriş yapmak onun botunun oturumunu değiştirir.
    Yönetici serbesttir.
    """
    if principal.is_admin:
        return path or ""
    wanted = _norm_path(path or "")
    if not wanted:
        raise HTTPException(status_code=422, detail="mt5_path is required (pick an installed MT5 terminal, see scan-mt5)")
    if stored and wanted in (_norm_path(stored), terminal_name(stored).lower()):
        return stored
    found = next((p for p in find_mt5_terminals() if wanted in (_norm_path(p), terminal_name(p).lower())), None)
    if found is None:
        raise HTTPException(
            status_code=422,
            detail="mt5_path must be an installed MT5 terminal (see scan-mt5)",
        )
    for i, other in enumerate(accounts):
        if i == skip:
            continue
        other_path = (other.get("mt5_path") or "").strip()
        if other_path and other.get("owner") != principal.user_id and _terminal_dir(other_path) == _terminal_dir(found):
            raise HTTPException(status_code=422, detail="This MT5 terminal is already used by another account")
    return found


def _shown_account(principal: Principal, account: dict) -> dict:
    """`_public_account`; kullanıcıya terminal yolunun yerine, aramadaki adıyla (SYS-04)."""
    public = _public_account(account)
    if not principal.is_admin:
        public["mt5_path"] = terminal_name(public.get("mt5_path") or "")
    return public


async def _note_archive_owner(account_id: str, owner: Optional[str]) -> None:
    """Archiv bleibt nach dem Löschen (1107-A6.3); der alte Besitzer wird gemerkt, bevor der Eintrag verschwindet.
    Fehler bricht den Vorgang ab (fail-closed): ohne Notiz erbte ein neuer Besitzer das Archiv. Läuft im Thread:
    der SQLite-Schreibzugriff wartet auf den Schreibsperre-Halter (z. B. CSV-Commit) und blockiert sonst die Event-Loop."""
    await asyncio.to_thread(market_db.note_account_deleted, account_id, owner)


async def _claim_archive(account_id: str, owner: Optional[str]) -> None:
    """Konto mit alter Kennung: ein anderer Besitzer erbt das Archiv nicht, es wird verworfen (auch wenn der Administrator
    ohne Besitzer neu anlegt). Fail-closed wie oben: scheitert der Aufruf, wird das Konto nicht angelegt."""
    await asyncio.to_thread(market_db.claim_account, account_id, owner)


async def _claim_media(account_id: str, owner: Optional[str]) -> None:
    """Hesap medyası (1107-A20.4): aynı kural, başka sahip eski medyayı miras almaz. Fail-closed."""
    try:
        await asyncio.to_thread(account_media.claim_account, account_id, owner)
    except account_media.MediaError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


async def _claim_id(account_id: str, owner: Optional[str]) -> None:
    """Konto wird mit dieser Kennung angelegt oder auf sie umbenannt: ein anderer Besitzer sieht keine alten Daten
    (1227-A3.18). Das Deal-Archiv kommt zuletzt: es verbraucht die Löschnotiz, die nach einem Fehler noch gebraucht wird."""
    # Önce medya index'i: okunamıyorsa hiçbir eski veri taşınmadan reddedilir
    try:
        await asyncio.to_thread(account_media.check_index, account_id)
    except account_media.MediaError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
    try:
        previous = await asyncio.to_thread(market_db.deleted_account_owner, account_id)
        await asyncio.to_thread(account_data.claim_account, account_id, owner, previous)
    except (OSError, ValueError) as exc:
        # Ohne Pfade in der Antwort: der Aufrufer ist nicht der Besitzer der alten Dateien
        print(f"⚠️ [ACCOUNTS] Alte Daten der Kennung konnten nicht getrennt werden: {type(exc).__name__}: {exc}")
        raise HTTPException(status_code=500, detail="Old data of this account ID could not be moved away. Try again.")
    await _claim_media(account_id, owner)
    await _claim_archive(account_id, owner)


def _ensure_bot_stopped(account_id: str) -> None:
    # Nur die UI sperrte das bisher; per API ließe sich sonst ein Konto mit laufendem Bot löschen/
    # umbenennen, das der Benutzer danach nicht mehr stoppen kann (/stop → 404)
    if is_bot_running(account_id):
        raise HTTPException(status_code=409, detail="Stop the bot before changing or deleting this account")


def _admin_owner(owner: Optional[str]) -> Optional[str]:
    """Yöneticinin verdiği sahip: boş = kimse (yönetici), aksi halde var olan kullanıcı."""
    owner = (owner or "").strip() or None
    if owner is not None and users_store.get_user(owner) is None:
        raise HTTPException(status_code=422, detail=f"Unknown owner '{owner}'")
    return owner


def _login_key(value) -> int | str:
    """id/login karşılaştırma anahtarı: sayı; sayı değilse metnin kendisi."""
    number = canonical_login(value)
    return str(value) if number is None else number


def _conflict(accounts: list, account: AccountModel, skip: Optional[int] = None) -> Optional[dict]:
    """Aynı id/login'e sahip başka hesap. _start_bot id VEYA login eşleştirdiği için ikisi de
    karşılaştırılır; aksi halde bir hesabın id'si başkasının login'iyle çakışıp onun botunu açardı.
    Sayı olarak karşılaştırılır: MT5 "001002" ile 1002'yi aynı hesap sayar (1227-A3.10)."""
    mine = {_login_key(account.id), _login_key(account.login)}
    for i, other in enumerate(accounts):
        if i == skip:
            continue
        if mine & {_login_key(other.get("id")), _login_key(other.get("login"))}:
            return other
    return None


def _duplicate_error(principal: Principal, account: AccountModel, existing: dict) -> HTTPException:
    # Başkasının hesabının adı/sunucusu/notu sızmasın: ayrıntıyı yalnızca görebilen alır
    if principal.is_admin or existing.get("owner") == principal.user_id:
        detail = DuplicateAccountProblem(
            detail=f"Account '{account.id}' already exists",
            existing_account=_shown_account(principal, existing),
        ).model_dump()
    else:
        detail = f"Account '{account.id}' already exists"
    return HTTPException(status_code=409, detail=detail)


@router.get("/accounts")
async def get_accounts(principal: Principal = Depends(get_principal)):
    try:
        accounts = _load_accounts()
        if not principal.is_admin:
            accounts = [a for a in accounts if a.get("owner") == principal.user_id]
        # Ayarlar penceresi her hesabın botunu gösterir ve durdurur (ACC-16); PID okuma thread'de.
        # Süren başlatma/durdurma da sayılır: PID henüz yoktur, /stop kilidi bekleyip ardından durdurur.
        pids = await asyncio.to_thread(lambda: [is_bot_running(str(a.get("id"))) for a in accounts])
        running = [p or is_account_busy(str(a.get("id"))) for a, p in zip(accounts, pids)]
        return {"accounts": [{**_shown_account(principal, a), "bot_running": r} for a, r in zip(accounts, running)]}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.post(
    "/accounts",
    status_code=201,
    responses={409: {"model": DuplicateAccountProblem, "description": "Account already exists"}},
)
async def create_account(account: AccountModel, principal: Principal = Depends(get_principal)):
    try:
        if not _has_password(account):
            raise HTTPException(status_code=422, detail="Password is required")
        async with accounts_write_lock():
            accounts = await load_accounts_for_write()
            mt5_path = _allowed_mt5_path(principal, account.mt5_path, accounts)
            existing = _conflict(accounts, account)
            if existing:
                raise _duplicate_error(principal, account, existing)
            record = {**account.model_dump(), "mt5_path": mt5_path}
            record["owner"] = _admin_owner(account.owner) if principal.is_admin else principal.user_id
            accounts.append(record)
            await _claim_id(str(record["id"]), record["owner"])
            _save_accounts(accounts)
            return {"status": "created", "account": _shown_account(principal, accounts[-1])}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.put(
    "/accounts/{account_id}",
    dependencies=[Depends(account_access)],
    responses={409: {"model": DuplicateAccountProblem, "description": "Account already exists"}},
)
async def update_account(
    account_id: str, account: AccountModel, principal: Principal = Depends(get_principal)
):
    try:
        async with accounts_write_lock():
            accounts = await load_accounts_for_write()
            idx = next(
                (i for i, a in enumerate(accounts) if str(a.get("id")) == str(account_id)),
                None,
            )
            if idx is None:
                raise HTTPException(
                    status_code=404, detail=f"Account '{account_id}' not found"
                )
            _ensure_bot_stopped(account_id)
            stored_path = accounts[idx].get("mt5_path") or ""
            mt5_path = _allowed_mt5_path(principal, account.mt5_path, accounts, stored_path, skip=idx)
            existing = _conflict(accounts, account, skip=idx)
            if existing:
                raise _duplicate_error(principal, account, existing)
            updated = {**account.model_dump(), "mt5_path": mt5_path}
            # Sahip güncellemede kaybolmasın (model_dump ile tüm kayıt değişiyor); yalnızca
            # yönetici, ve yalnızca alanı gönderdiyse değiştirir
            if principal.is_admin and "owner" in account.model_fields_set:
                updated["owner"] = _admin_owner(account.owner)
            else:
                updated["owner"] = accounts[idx].get("owner")
            # Şifre API'den hiç dönmediği için form onu boş gönderir: boş/eksik = değişmedi
            if not _has_password(account):
                stored = accounts[idx].get("password")
                if not stored:
                    raise HTTPException(status_code=422, detail="Password is required")
                updated["password"] = stored
            if str(updated.get("id")) != str(account_id):
                # Umbenennen: das Archiv der alten Kennung bleibt dem alten Besitzer, die neue Kennung erbt kein fremdes
                await _note_archive_owner(str(account_id), accounts[idx].get("owner"))
                await _claim_id(str(updated["id"]), updated.get("owner"))
            elif updated.get("owner") != accounts[idx].get("owner"):
                await _claim_media(str(updated["id"]), updated.get("owner"))  # Besitzerwechsel: Medien des alten Besitzers weg
            accounts[idx] = updated
            _save_accounts(accounts)
            return {"status": "updated", "account": _shown_account(principal, accounts[idx])}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.delete("/accounts/{account_id}", dependencies=[Depends(account_access)])
async def delete_account(account_id: str):
    try:
        async with accounts_write_lock():
            _ensure_bot_stopped(account_id)
            accounts = await load_accounts_for_write()
            filtered = [a for a in accounts if str(a.get("id")) != str(account_id)]
            if len(filtered) == len(accounts):
                raise HTTPException(
                    status_code=404, detail=f"Account '{account_id}' not found"
                )
            owner = next((a.get("owner") for a in accounts if str(a.get("id")) == str(account_id)), None)
            await _note_archive_owner(str(account_id), owner)
            _save_accounts(filtered)
            unwatch(str(account_id))  # devam ettirilmemiş kayıt aynı kimlikle açılan yeni hesapta bot başlatmasın
            # 1107-A6.3: Nur der Kontoeintrag verschwindet. Deal-Archiv, Berichte, CSV-Importe und Favoriten
            # bleiben; legt derselbe Besitzer die Kennung wieder an, ist alles wieder da (andere Besitzer: _claim_id).
            return {"status": "deleted", "account_id": account_id}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))
