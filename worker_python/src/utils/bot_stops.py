"""Bot yeniden başlarken korunan durdurmalar (1227-A3.1, 1227-A3.6).

Kural: kullanıcının basmadığı bir yeniden başlatma (güncelleme, bekçi, worker/VPS açılışı), kullanıcının ya da
botun durdurduğunu başlatmaz. Bot süreci her açılışta durdurmaları okur; sıfırlamayı yalnız /start yapar, o da bot
çalışmıyorken (`reset_for_manual_start`).

- Bölge duraklaması (PAUSE, AUTO_CLEAR): ui_<hesap>.json, grid_zone_state.restore_zone_states okur.
- Telefondan verilen STOP (ENG-13), MT5'in reddettiği çıkış kapatmaları ve fiyatın girdiği bölgeler (ENG-10):
  data/stops_<hesap>.json. `{"remote_stop": bool, "exit_close": {"<bölge magic>": "<hedef yön>"},
  "entered": {"<bölge magic>": "<sembol>"}, "remote_zones": [<bölge magic>]}`; dosya yoksa durdurma ve giriş yoktur.
  `remote_zones`: STOP'un durdurduğu bölgeler, START yalnız onları açar (1227-A3.45). `entered` ve `remote_zones`
  isteğe bağlıdır: eski sürüm onları yazmaz ve okurken atlar.

Dosya var ama okunamıyorsa bot durdurulmuş sayılır (güvenli yön). core'a bağımlı değildir: API de kullanır.
"""
import json
import os
import time

from src.utils.atomic_json import (
    REPLACE_DELAY_SECONDS,
    REPLACE_RETRIES,
    UnreadableFile,
    atomic_write_json,
    read_json_for_write,
)
from src.utils.paths import get_metrics_path, get_stops_path, get_ui_state_path
from src.utils.zone_magic import zone_order_path


def no_stops() -> dict:
    return {"remote_stop": False, "exit_close": {}, "entered": {}, "remote_zones": []}


def _is_zone_map(value) -> bool:
    return isinstance(value, dict) and all(str(k).isdigit() and isinstance(v, str) for k, v in value.items())


def _is_magic_list(value) -> bool:
    return isinstance(value, list) and all(isinstance(m, int) and not isinstance(m, bool) for m in value)


def load_stops(account_id) -> tuple[dict, str | None]:
    """Dönüş: (durdurmalar, hata). Dosya yoksa boş kayıt; okunamıyorsa telefon STOP'u verilmiş sayılır."""
    path = get_stops_path(account_id)
    try:
        data = read_json_for_write(path)
        if not (
            isinstance(data, dict)
            and isinstance(data.get("remote_stop"), bool)
            and _is_zone_map(data.get("exit_close"))
            and _is_zone_map(data.get("entered", {}))
            and _is_magic_list(data.get("remote_zones", []))
        ):
            raise UnreadableFile("unexpected structure")
    except FileNotFoundError:
        return no_stops(), None
    except UnreadableFile as exc:
        return {**no_stops(), "remote_stop": True}, f"{os.path.basename(path)}: {exc}"
    return {key: data.get(key, default) for key, default in no_stops().items()}, None


def _remove(path) -> None:
    """Windows: dosyayı o an okuyan başka süreç silmeyi kısa süre engelleyebilir."""
    for attempt in range(REPLACE_RETRIES):
        try:
            os.remove(path)
            return
        except FileNotFoundError:
            return
        except PermissionError:
            if attempt == REPLACE_RETRIES - 1:
                raise
            time.sleep(REPLACE_DELAY_SECONDS * (attempt + 1))


def save_stops(account_id, stops: dict) -> None:
    """Yazma hatası (OSError) yükselir."""
    path = get_stops_path(account_id)
    if stops == no_stops():
        _remove(path)
    else:
        atomic_write_json(path, stops)


def reset_for_manual_start(account_id) -> list[str]:
    """Kullanıcı duran botu başlattı: temiz başlangıç. Dönüş: sıfırlanamayan dosyalar (o durdurma sürer)."""
    ui_state = get_ui_state_path(account_id)
    stops = get_stops_path(account_id)
    failed = []
    # Sıra kaydı ui_state'ten sonra: yarıda kalırsa kalan durumların hangi bölgenin olduğu bilinir
    for path in (stops, ui_state, zone_order_path(ui_state)):
        try:
            if path == stops:
                # Silinmez, boş yazılır: dosya varken adopt_stop_of_old_bot eski metrikteki STOP'u geri getirmez
                atomic_write_json(stops, no_stops())
            else:
                _remove(path)
        except OSError as exc:
            failed.append(f"{os.path.basename(path)} ({type(exc).__name__})")
            if path == ui_state:
                break
    return failed


def adopt_stop_of_old_bot(account_id) -> bool:
    """Telefon STOP'unu diske yazmayan eski sürümden ilk geçiş: eski süreç onu yalnız metrik dosyasına yazdı.

    Yeni sürüm açılışta bölge sırasını kaydeder; kayıt varsa önceki süreç zaten yeniydi ve durdurma dosyası geçerlidir.
    Metrik dosyası silinmeden önce çağrılır. Dönüş: STOP devralındı mı."""
    if os.path.exists(zone_order_path(get_ui_state_path(account_id))) or os.path.exists(get_stops_path(account_id)):
        return False
    try:
        with open(get_metrics_path(account_id), "r", encoding="utf-8") as f:
            stopped = json.load(f).get("remote_paused") is True
    except (OSError, ValueError, AttributeError):
        return False
    if stopped:
        save_stops(account_id, {**no_stops(), "remote_stop": True})
    return stopped
