"""Motorun kalıcı durdurmaları: telefondan STOP (ENG-13), bekleyen çıkış kapatmaları ve girilen bölgeler (ENG-10).

Dosya biçimi ve sıfırlama kuralı: src/utils/bot_stops.py. `state.saved_stops` diskteki içeriktir; yalnız değişince yazılır.
"""
import os

from src.core import clock
from src.core.grid_helpers import log_message
from src.core.grid_zone_state import STOPPED_ZONE_STATES
from src.core.state import state
from src.utils.bot_stops import load_stops, save_stops
from src.utils.zone_magic import zone_magic


def _account_id():
    return os.environ.get("ACTIVE_ACCOUNT_ID", "default")


def restore_saved_stops():
    """Bot başlangıcı: önceki sürecin durdurmaları sürer."""
    state.saved_stops, error = load_stops(_account_id())
    state.remote_paused = state.saved_stops["remote_stop"]
    state.remote_zones = set(state.saved_stops["remote_zones"])
    state.exit_close_pending.clear()
    state.exit_close_pending.update(
        {int(magic): (target, clock.monotonic()) for magic, target in state.saved_stops["exit_close"].items()}
    )
    state.entered_zones.clear()
    state.entered_zones.update({int(magic): symbol for magic, symbol in state.saved_stops["entered"].items()})
    if error:
        log_message(
            f"🛑 Kayıtlı durdurma okunamadı ({error}). Güvenlik için bot durdurulmuş sayılıyor; "
            "telefondan START ya da arayüzden Durdur → Başlat ile devam eder.",
            "ERROR",
        )
    elif state.remote_paused:
        log_message("🛑 Telefondan verilen STOP yeniden başlatmadan sonra da geçerli. START bekleniyor.", "WARN")


def _save(stops) -> bool:
    if stops == state.saved_stops:
        return True
    try:
        save_stops(_account_id(), stops)
    except OSError as exc:
        message = f"Durdurma kaydı yazılamadı ({type(exc).__name__}); sonraki turda yeniden denenecek."
        if state.stops_error_logged != message:
            state.stops_error_logged = message
            log_message(message, "ERROR")
        return False
    state.saved_stops = stops
    state.stops_error_logged = None
    return True


def save_remote_stop(stopped: bool) -> bool:
    """Dönüş: kaydedildi mi. False iken sinyal emri MT5'te kalmalı."""
    remote_zones = sorted(state.remote_zones) if stopped else []
    return _save({**state.saved_stops, "remote_stop": stopped, "remote_zones": remote_zones})


def forget_restarted_remote_zones(zones, zone_states):
    """Telefon STOP'u sürerken arayüzden yeniden başlatılan bölge STOP'un kaydından düşer: kullanıcı onu sonra
    durdurursa telefondan START açmaz."""
    if not zones or not state.saved_stops["remote_stop"]:
        return
    stopped = {zone_magic(zone, i) for i, zone in enumerate(zones) if zone_states.get(i) in STOPPED_ZONE_STATES}
    state.remote_zones &= stopped
    save_remote_stop(True)


def save_zone_exits() -> bool:
    pending = {str(magic): target for magic, (target, _retry_at) in state.exit_close_pending.items()}
    entered = {str(magic): symbol for magic, symbol in state.entered_zones.items()}
    return _save({**state.saved_stops, "exit_close": pending, "entered": entered})
