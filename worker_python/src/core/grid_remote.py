from src.core.grid_helpers import log_message
from src.core.grid_orders import cancel_order, get_all_robot_orders
from src.core.grid_zone_state import (
    STOPPED_ZONE_STATES,
    current_zone_states,
    write_zone_states,
    zone_enabled,
)
from src.core.saved_stops import save_remote_stop
from src.core.state import state
from src.utils.zone_magic import zone_magic

BASE_MAGIC_NUMBER = 200000
REMOTE_COMMAND_PREFIX = "GRID:"
REMOTE_SIGNAL_STOP_PRICE = 1.0
REMOTE_SIGNAL_START_PRICE = 2.0
REMOTE_SIGNAL_VOLUME = 0.01


def check_remote_commands(mt5, remote_paused, zones):
    if mt5 is None:
        return False, remote_paused, False

    orders = mt5.orders_get()
    if orders is None or len(orders) == 0:
        return False, remote_paused, False

    command_found = False
    active_zone_reset = False
    unsaved_stops = []  # diske yazılamadığı için MT5'te bekleyen STOP sinyalleri

    for order in orders:
        if BASE_MAGIC_NUMBER <= order.magic < BASE_MAGIC_NUMBER + 1000:
            continue

        order_volume = getattr(
            order, "volume_current", getattr(order, "volume_initial", 0.0)
        )
        is_signal_format = (
            order.type == mt5.ORDER_TYPE_BUY_LIMIT
            and abs(float(order_volume) - REMOTE_SIGNAL_VOLUME) < 1e-6
        )

        comment = order.comment or ""
        cmd = None

        if (
            is_signal_format
            and abs(float(order.price_open) - REMOTE_SIGNAL_STOP_PRICE) < 1e-6
        ):
            cmd = "STOP"
            command_found = True
            log_message(
                f"📡 MOBİL MT5 YORUMSUZ STOP SİNYALİ: $1 Buy Limit (Bilet: {order.ticket})",
                "WARN",
            )
        elif (
            is_signal_format
            and abs(float(order.price_open) - REMOTE_SIGNAL_START_PRICE) < 1e-6
        ):
            cmd = "START"
            command_found = True
            log_message(
                f"📡 MOBİL MT5 YORUMSUZ START SİNYALİ: $2 Buy Limit (Bilet: {order.ticket})",
                "WARN",
            )
        elif comment.strip().upper().startswith(REMOTE_COMMAND_PREFIX):
            cmd = comment.strip().upper().split(":")[-1].strip()
            command_found = True
            log_message(
                f"📡 Mobil MT5 UZAKTAN KOMUT ALINDI: {cmd} (Sinyal Bileti: {order.ticket})",
                "WARN",
            )
        else:
            continue

        if cmd == "STOP":
            if not remote_paused:
                remote_paused = True
                log_message(
                    "🛑 Motor uzaktan DURDURULDU. Bekleyen robot emirleri siliniyor.",
                    "WARN",
                )
                for ro in get_all_robot_orders(mt5) or []:
                    cancel_order(mt5, ro)
                state.remote_zones = _running_zones(zones)
            first_save = not state.saved_stops["remote_stop"]
            # Sinyal ancak STOP diske yazılınca silinir: süreç bu arada ölse de STOP kaybolmaz
            if not save_remote_stop(True):
                unsaved_stops.append(order)
                continue
            # Kayıttan sonra: süreç arada ölürse yeni süreç bu duraklatmaları güvenlik duraklaması sanırdı
            if first_save:
                _pause_remote_zones(zones)
        elif cmd == "START":
            if remote_paused:
                if not _restart_remote_zones(zones):
                    continue  # sinyal MT5'te kalır, START sonraki turda baştan denenir
                remote_paused = False
                active_zone_reset = True
                state.remote_zones = set()
                log_message("🚀 Motor uzaktan TEKRAR BAŞLATILDI. (GRID:START)", "WARN")
            if not save_remote_stop(False):
                continue
            # START'tan önceki bekleyen STOP geçersizdir; kalsaydı sonraki turda yeniden durdururdu
            for stop_order in unsaved_stops:
                cancel_order(mt5, stop_order)
            unsaved_stops.clear()

        if cancel_order(mt5, order):
            log_message(f"🧹 Sinyal emri {order.ticket} temizlendi (self-destruct).")

    return command_found, remote_paused, active_zone_reset


def _running_zones(zones):
    states = current_zone_states(zones)
    return {
        zone_magic(zone, idx)
        for idx, zone in enumerate(zones)
        if zone_enabled(zone) and states[idx] not in STOPPED_ZONE_STATES
    }


def _pause_remote_zones(zones):
    """Arayüz, STOP'un durdurduğu bölgeleri duraklamış gösterir (emirleri `remote_paused` engeller)."""
    changes = {idx: "PAUSE" for idx, zone in enumerate(zones) if zone_magic(zone, idx) in state.remote_zones}
    if changes:
        write_zone_states(changes)


def _restart_remote_zones(zones) -> bool:
    """Yalnız STOP'un durdurduğu bölgeleri açar (1227-A3.45). Dönüş: bölge durumları yazıldı mı."""
    states = current_zone_states(zones)
    changes, still_stopped = {}, []
    for idx, zone in enumerate(zones):
        if not zone_enabled(zone):
            continue
        by_remote = states[idx] == "PAUSE" and zone_magic(zone, idx) in state.remote_zones
        if by_remote or states[idx] not in STOPPED_ZONE_STATES:
            changes[idx] = "START"
        else:
            still_stopped.append(f"{idx + 1} ({states[idx]})")
    if changes and not write_zone_states(changes):
        return False
    if still_stopped:
        log_message(
            f"⏸️ START'ın açmadığı bölgeler: {', '.join(still_stopped)}. Onları telefon STOP'u durdurmadı; "
            "arayüzden \"Yeniden Başlat\" ile açılırlar.",
            "WARN",
        )
    return True
