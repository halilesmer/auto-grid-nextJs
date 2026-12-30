from fastapi import APIRouter, Depends, HTTPException, Response
import asyncio
import copy
import hashlib
import json
import os
import shutil
from pydantic import TypeAdapter, ValidationError
from src.api.access import account_access
from src.api.models import SettingsPayload, SymbolSettings, ZonePayload
from src.api.helpers import _find_settings_file, CONFIGS_DIR
from src.core.legacy_setup_orders import LEGACY_MODES, LEGACY_SETUP_ORDERS_KEY
from src.utils import symbol_setups
from src.utils.config import DEFAULT_SETTINGS_AUTO_GRID, sanitize_settings
from src.utils.atomic_json import UnreadableFile, read_json_for_write
from src.utils.bot_manager import is_bot_running
from src.utils.bot_watchdog import account_lock
from src.utils.mt5_connection import safe_log
from src.utils.paths import get_ui_state_path
from src.utils.symbol_name import clean_symbol
from src.utils.zone_magic import remap_ui_states, zone_magic, zone_magics
from src.core.spread_guard import validate_spread_guard
from src.core.grid_execution.config import invalid_saved_steps

router = APIRouter(tags=["Settings"])

_SYMBOLS = TypeAdapter(list[SymbolSettings])
# Hesap başına kayıt kilidi: okuma → birleştirme → yazma arasında başka kayıt araya girmesin.
# account_lock değil: _remap_ui_state_of_stopped_bot onu kendisi alır (asyncio.Lock yeniden alınamaz)
_save_locks: dict[str, asyncio.Lock] = {}

# SET-08: kayıt reddinin kodu metnin başındadır. Arayüz koda bakar; eski sekme metni olduğu gibi gösterir
SETTINGS_CHANGED = "SETTINGS_CHANGED: the settings were changed elsewhere; nothing was saved. Reload the page."
ZONE_MISSING = "ZONE_MISSING: this setup was deleted elsewhere; nothing was saved. Reload the page."
UI_OUTDATED = "UI_OUTDATED: reload the page (F5); nothing was saved."


def _revision(data) -> str:
    """Kayıtlı içeriğin özeti (SET-08). Dosyaya yazılmaz: motorun okuduğu yapı değişmez.

    Botun ilk açılışta yazdığı bölgesiz varsayılan dosya "dosya yok" ile aynı sayılır (config.load_settings):
    yoksa yeni hesapta botu başlatmak, açık sayfanın ilk kaydını reddettirirdi.
    """
    if data == DEFAULT_SETTINGS_AUTO_GRID:
        data = {}
    text = json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest()[:16]


@router.get("/settings/{account_id}", dependencies=[Depends(account_access)])
async def get_settings(account_id: str, response: Response):
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    path = _find_settings_file(account_id)
    if path is None:
        return {"account_id": account_id, "settings": {}, "revision": _revision({})}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)

        while (
            isinstance(data, dict)
            and "settings" in data
            and isinstance(data["settings"], dict)
        ):
            data = data["settings"]

        return {
            "account_id": account_id,
            "file": os.path.basename(path),
            # Yalnız SYMBOLS; her kurulum motor sırasını (index) taşır
            "settings": symbol_setups.for_client(data),
            "revision": _revision(data),
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


def _record_zone_registry(account_id: str, settings) -> None:
    """Bölge kaydı (docs/analyse-regeln.md §2): hata kaydı asla engellemez."""
    try:
        from src.utils import market_db

        market_db.record_zones(account_id, symbol_setups.settings_zones(settings))
    except Exception as exc:  # noqa: BLE001
        safe_log(f"⚠️ [MARKET-DB] Bölge kaydı yazılamadı: {exc}")


def _check_symbols(settings) -> None:
    """Gelen `SYMBOLS` yapısı sınırda denetlenir: bozuk yapı kayıtta bütün bölgeleri siler gibi görünürdü.

    `ZONES` da geldiyse `SYMBOLS` kullanılmaz (symbol_setups.to_flat), denetlenmez.
    """
    if not isinstance(settings, dict) or symbol_setups.SYMBOLS_KEY not in settings:
        return
    if symbol_setups.ZONES_KEY in settings:
        return
    try:
        _SYMBOLS.validate_python(settings[symbol_setups.SYMBOLS_KEY])
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=f"SYMBOLS: {exc}") from exc


def _check_steps(previous, incoming) -> None:
    """ENG-36 (karar 1228-A6.1 = B): yalnız yeni ya da değişen geçersiz ızgara adımı 422 alır.

    Diskte duran ve aynen geri gelen geçersiz değer geçer (motor o bölgeye emir koymaz): tek bir eski
    bölge, başka bölgelerin kaydını ve duraklatılmasını engellemesin. Bölge `id` ile, yoksa magic ile
    eşlenir; liste sırasıyla değil. `_check_stored` bunu çağırmaz: diskteki dosya okunamaz sayılmaz.
    """
    stored: dict = {}
    for idx, zone in enumerate(symbol_setups.settings_zones(previous)):
        if isinstance(zone, dict):
            if zone.get("id"):
                stored[("id", zone["id"])] = zone
            stored[("magic", zone_magic(zone, idx))] = zone

    seen: dict = {}
    for zone in symbol_setups.settings_zones(incoming):
        if not isinstance(zone, dict):
            continue
        symbol = clean_symbol(zone.get("symbol"))
        seen[symbol] = seen.get(symbol, 0) + 1
        invalid = invalid_saved_steps(sanitize_settings(zone))
        if not invalid:
            continue
        old = stored.get(("id", zone.get("id"))) if zone.get("id") else None
        if old is None and zone.get("magic") is not None:
            old = stored.get(("magic", zone.get("magic")))
        old_invalid = invalid_saved_steps(sanitize_settings(old)) if old is not None else {}
        for field, value in invalid.items():
            if field not in old_invalid or old_invalid[field] != value:
                raise HTTPException(
                    status_code=422,
                    detail=f"{symbol or '?'}, setup {seen[symbol]}: {field} must be greater than 0",
                )


def _check_legacy_mode(settings) -> None:
    """Kaldırılan ek kurgu emirleri için karar (ENG-29) yalnızca "delete" veya "keep" olabilir."""
    if not isinstance(settings, dict) or LEGACY_SETUP_ORDERS_KEY not in settings:
        return
    if settings[LEGACY_SETUP_ORDERS_KEY] not in LEGACY_MODES:
        raise HTTPException(status_code=422, detail=f"{LEGACY_SETUP_ORDERS_KEY}: {' | '.join(LEGACY_MODES)}")


def _drop_fractal_setup_fields(settings) -> None:
    """Kaldırılan fraktal ek kurgularının (eski ENG-28) alanları kayıtta bölgelerden silinir."""
    for zone in symbol_setups.settings_zones(settings):
        if isinstance(zone, dict):
            for key in ("fractal_setups", "fractal_setup_seq", "fractal_kept_sids"):
                zone.pop(key, None)


def _check_stored(data) -> None:
    """Kayıtlı dosyanın yapısı beklenmedikse reddeder: birleştirirken bölgeler sessizce kaybolurdu.

    İç içe eski {"settings": {...}} sarmalarında her kat denetlenir.
    """
    level = data
    while True:
        if not isinstance(level, dict):
            raise UnreadableFile("not an object")
        if symbol_setups.ZONES_KEY in level:
            zones = level[symbol_setups.ZONES_KEY]
            if not isinstance(zones, list) or not all(isinstance(z, dict) for z in zones):
                raise UnreadableFile("ZONES is not a list of objects")
        try:
            _check_symbols(level)
        except HTTPException as exc:
            raise UnreadableFile("SYMBOLS has an unexpected structure") from exc
        if not isinstance(level.get("settings"), dict):
            return
        level = level["settings"]


async def _read_stored_settings(path: str):
    """Birleştirmeden önce kayıtlı ayarlar; yalnız dosya yoksa {}."""
    try:
        data = await asyncio.to_thread(read_json_for_write, path)
        _check_stored(data)
    except FileNotFoundError:
        return {}
    except UnreadableFile as exc:
        name = os.path.basename(path)
        safe_log(f"❌ [SETTINGS] {name} okunamadı ({exc}), hiçbir şey kaydedilmedi")
        raise HTTPException(
            status_code=500,
            detail=f"{name} is not readable; nothing was changed. Try again, or repair the file on the worker.",
        ) from exc
    return data


def _backup_before_symbols(path: str) -> None:
    """Eski biçimli (ZONES) dosyanın ilk gruplu kayıttan önceki kopyası (ZON-19).

    Alt klasörde durur: settings_<id>_*.json araması (helpers._find_settings_file) kopyayı bulmasın.
    """
    backup_dir = os.path.join(CONFIGS_DIR, "backup")
    os.makedirs(backup_dir, exist_ok=True)
    name = os.path.splitext(os.path.basename(path))[0] + ".before-symbols.json"
    shutil.copy2(path, os.path.join(backup_dir, name))


async def _remap_ui_state_of_stopped_bot(account_id: str, old_zones, new_zones) -> None:
    """Bölge sırası değiştiyse (gruplama, silme) sıra anahtarlı ui_state dosyasını taşır.

    Çalışan bot bunu ayarları yeniden okurken kendisi yapar (grid_zone_state.rekey_zone_state);
    API de taşırsa dosya iki kez taşınırdı. Durmuş bot ilk okumada eski sırayı bilmez: burada
    taşınır. Kilit: aynı anda /start botu başlatmasın.
    """
    if zone_magics(old_zones) == zone_magics(new_zones):
        return
    async with account_lock(account_id):
        if is_bot_running(account_id):
            return
        try:
            await asyncio.to_thread(remap_ui_states, get_ui_state_path(account_id), old_zones, new_zones)
        except OSError as exc:
            # Ayarlar kaydedildi; kayıt başarısız sayılmaz. Bot başlayınca bölge durumu eski sırayla okunur
            safe_log(f"⚠️ [SETTINGS] ui_state yeni bölge sırasına taşınamadı: {exc}")


def _unwrap(data):
    """Eski iç içe {"settings": {...}} sarmalarını açar (GET de aynısını yapar)."""
    while isinstance(data, dict) and isinstance(data.get("settings"), dict):
        data = data["settings"]
    return data


@router.post("/settings/{account_id}", dependencies=[Depends(account_access)])
async def update_settings(account_id: str, payload: SettingsPayload):
    incoming = _unwrap(payload.settings)
    # Bölge listesi kayıtlı listenin yerine geçer: eski bir sayfa, silinen ya da duraklatılan bölgeyi geri koyardı (SET-08)
    full_list = symbol_setups.ZONES_KEY in incoming or symbol_setups.SYMBOLS_KEY in incoming

    def check(current: str) -> None:
        if not full_list:
            return
        if payload.revision is None:
            raise HTTPException(status_code=428, detail=UI_OUTDATED)
        if payload.revision != current:
            raise HTTPException(status_code=409, detail=SETTINGS_CHANGED)

    async with _save_locks.setdefault(account_id, asyncio.Lock()):
        return await _update_settings(account_id, lambda previous: incoming, check)


@router.post("/settings/{account_id}/zone", dependencies=[Depends(account_access)])
async def update_zone(account_id: str, payload: ZonePayload):
    """Tek bölgeyi kaydeder (ZON-11): liste worker'da, kayıt kilidi altında okunup değiştirilir.

    Arayüz bütün listeyi okuyup geri yazsaydı art arda iki istek birbirinin değişikliğini geri alırdı.
    """

    def incoming(previous):
        zones = copy.deepcopy(symbol_setups.settings_zones(previous))
        found = [i for i, zone in enumerate(zones) if isinstance(zone, dict) and zone.get("id") == payload.id]
        if payload.zone is not None:
            if payload.existing and not found:
                raise HTTPException(status_code=409, detail=ZONE_MISSING)
            zone = {k: v for k, v in payload.zone.items() if k != symbol_setups.INDEX_KEY}
            for i in found:
                zones[i] = dict(zone)
            if not found:
                zones.append(zone)
        elif not found:
            raise HTTPException(status_code=404, detail="Zone not found")
        else:
            for i in found:
                zones[i]["is_active"] = payload.is_active
        return {symbol_setups.ZONES_KEY: zones}

    async with _save_locks.setdefault(account_id, asyncio.Lock()):
        return await _update_settings(account_id, incoming)


async def _update_settings(account_id: str, build_incoming, check=None):
    """Ortak kayıt hattı. `build_incoming(previous)` kaydedilecek veriyi verir; kilit çağırandadır.

    `check(revision)` kayıtlı sürümle çağrılır ve hiçbir şey yazılmadan kaydı reddedebilir (SET-08).
    """
    path = _find_settings_file(account_id) or os.path.join(
        CONFIGS_DIR, f"settings_{account_id}.json"
    )
    try:
        os.makedirs(CONFIGS_DIR, exist_ok=True)

        # unwrap: iç içe eski dosyada bölgeler görünmez; yeni değerler GET'te kaybolur, magic'ler değişirdi
        existing_data = _unwrap(await _read_stored_settings(path))
        previous_revision = _revision(existing_data)
        if check is not None:
            check(previous_revision)

        # Kayıttan önceki hâl: bölge magic'leri ve durum sıraları buna göre korunur
        previous = symbol_setups.to_flat(copy.deepcopy(existing_data)) if isinstance(existing_data, dict) else {}
        incoming_data = build_incoming(previous)
        _check_symbols(incoming_data)
        _check_legacy_mode(incoming_data)

        # Magic numaraları düz bölge listesinde verilir; kayıt sembol → kurulum biçimindedir
        # (ZON-19). Gelen ZONES ya da SYMBOLS kayıtlı bölgelerin yerine geçer.
        legacy_file = symbol_setups.is_legacy(existing_data)
        _check_steps(previous, incoming_data)
        if isinstance(existing_data, dict) and isinstance(incoming_data, dict):
            data_to_save = symbol_setups.to_flat(existing_data)
            data_to_save.update(symbol_setups.to_flat(incoming_data))
        else:
            data_to_save = incoming_data

        from src.utils.zone_magic import assign_zone_magics

        try:
            for zone in symbol_setups.settings_zones(data_to_save):
                validate_spread_guard(zone)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        # Her bölgeye kalıcı magic (ENG-27); bölge silinince sıraya bağlı durumu bot taşır
        # (grid_zone_state.rekey_zone_state, ayarları yeniden okuduğu turda)
        data_to_save = assign_zone_magics(previous, sanitize_settings(data_to_save), log=safe_log)
        _drop_fractal_setup_fields(data_to_save)
        data_to_save = symbol_setups.to_grouped(data_to_save)
        if legacy_file:
            await asyncio.to_thread(_backup_before_symbols, path)

        # Atomik yaz: bot her turda okur, yarım dosya görmesin. Windows'ta bot dosyayı o an
        # okuyorsa os.replace reddedilir → kısa tekrar
        tmp_path = f"{path}.api.tmp"
        try:
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(data_to_save, f, indent=4, ensure_ascii=False)
            for attempt in range(5):
                try:
                    os.replace(tmp_path, path)
                    break
                except PermissionError:
                    if attempt == 4:
                        raise
                    await asyncio.sleep(0.05)
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)

        await _remap_ui_state_of_stopped_bot(
            account_id, symbol_setups.settings_zones(previous), symbol_setups.settings_zones(data_to_save)
        )
        await asyncio.to_thread(_record_zone_registry, account_id, data_to_save)

        return {
            "status": "saved",
            "account_id": account_id,
            "file": os.path.basename(path),
            # SET-08: sayfa yeni sürümü yalnız elindeki `previous_revision` ise benimser; yoksa başkasının
            # değişikliğini görmeden sonraki tam kayıtla geri alırdı
            "previous_revision": previous_revision,
            "revision": _revision(data_to_save),
            # Motor sırası: arayüz tek bölge kaydından sonra bölge durumlarını buna göre okur
            "zone_ids": [
                zone.get("id") for zone in symbol_setups.settings_zones(data_to_save) if isinstance(zone, dict)
            ],
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))
