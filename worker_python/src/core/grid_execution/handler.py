from typing import Callable

from src.core.grid_helpers import log_message as default_log_message, zone_log_context, zone_log_id, zone_label
from src.core.grid_orders import (
    cancel_order,
    get_existing_levels_by_direction,
)
from src.core.state import state

from .config import extract_zone_config, ZoneConfig
from .levels import generate_levels, is_position_anchored, LevelSets
from .instant_entry import open_instant_positions
from .fractal_entry import manage_fractal_orders
from .validation import OrderValidator
from .placement import OrderPlacer
from .exceptions import (
    InvalidZoneConfigError,
    OrderValidationError,
    OrderPlacementError,
    MT5ConnectionError,
)


def handle_sliding_grid(
    mt5_module,
    active_zone: dict,
    active_zone_idx: int,
    robot_positions: list,
    robot_orders: list,
    symbol_infos: dict,
    consecutive_errors: dict,
    active_zones_state: dict,
    current_avg_price: float,
    log_message: Callable[[str, str], None] = default_log_message,
) -> bool:
    # Bu bölgenin işlenmesi sırasında yazılan tüm loglar bölge id'siyle etiketlenir
    with zone_log_context(zone_log_id(active_zone, active_zone_idx)):
        return _handle_sliding_grid(
            mt5_module, active_zone, active_zone_idx, robot_positions, robot_orders, symbol_infos,
            consecutive_errors, active_zones_state, current_avg_price, log_message,
        )


def _warn_no_take_profit(config: ZoneConfig, zone_idx: int, log_message: Callable[[str, str], None]) -> None:
    """Kâr al 0 ya da negatifse (= TP yok, 1227-A3.2) bir kez uyarır: pozisyonlar birikebilir."""
    sides = [s for s in ("BUY", "SELL") if config.order_type in (s, "BOTH")]
    values = {"BUY": (config.take_profit, config.stop_loss), "SELL": (config.sell_take_profit, config.sell_stop_loss)}
    open_sides = [s for s in sides if values[s][0] <= 0]
    if not open_sides:
        state.no_take_profit_logged.pop(zone_idx, None)
        return
    side = f"{open_sides[0]} " if len(open_sides) < len(sides) else ""
    message = (
        f"{zone_label(zone_idx)}: {side}kâr al 0, bu bölgenin {side}emirleri ve pozisyonları kâr alsız çalışıyor."
    )
    if all(values[s][1] <= 0 for s in open_sides):
        message += " Zarar durdur da 0."
    if state.no_take_profit_logged.get(zone_idx) != message:
        state.no_take_profit_logged[zone_idx] = message
        log_message(message, "WARN")


def _handle_sliding_grid(
    mt5_module,
    active_zone: dict,
    active_zone_idx: int,
    robot_positions: list,
    robot_orders: list,
    symbol_infos: dict,
    consecutive_errors: dict,
    active_zones_state: dict,
    current_avg_price: float,
    log_message: Callable[[str, str], None],
) -> bool:
    try:
        config: ZoneConfig = extract_zone_config(active_zone, active_zone_idx, log_message, symbol_infos, mt5_module)
        state.invalid_step_logged.pop(active_zone_idx, None)

        if config.entry_mode == "fractal":
            # Izgara yok: anında giriş, seviye üretimi ve ızgara doğrulaması atlanır. Pozisyon sınırı
            # fractal_entry'de: sınırdaki bölgenin bekleyen emirlerini kendisi siler, SAR takibi ve
            # "işlenmiş" kaydı sürer.
            return manage_fractal_orders(
                mt5_module,
                config,
                active_zone_idx,
                zone_log_id(active_zone, active_zone_idx),
                robot_positions,
                robot_orders,
                symbol_infos,
                consecutive_errors,
                active_zones_state,
                log_message,
                allow_new_orders=not state.spread_guard.status.get(config.target_magic, {}).get("blocked", False),
            )

        _warn_no_take_profit(config, active_zone_idx, log_message)

        if state.spread_guard.status.get(config.target_magic, {}).get("blocked"):
            return True

        current_open_positions = len(
            [p for p in robot_positions if p.magic == config.target_magic]
        )

        at_limit = current_open_positions >= config.max_positions
        if at_limit:
            # Her döngü değil, yalnızca sınıra ulaşınca / sayı değişince (24.09: saniyede bir satır)
            if state.limit_warned_zones.get(active_zone_idx) != current_open_positions:
                state.limit_warned_zones[active_zone_idx] = current_open_positions
                log_message(
                    f"⚠️ DİKKAT: {zone_label(active_zone_idx)} Maksimum pozisyon sınırına ulaştı "
                    f"({current_open_positions}/{config.max_positions}). Yeni emir konmuyor.",
                    "WARN",
                )
        else:
            state.limit_warned_zones.pop(active_zone_idx, None)

        if at_limit:
            cancelled = sum(
                1 for o in robot_orders if o.magic == config.target_magic and cancel_order(mt5_module, o)
            )
            if cancelled > 0:
                log_message(
                    f"🛡️ Güvenlik Koruması: Sınır aşıldığı için {cancelled} bekleyen emir temizlendi.", "INFO"
                )
            return True

        if open_instant_positions(
            mt5_module, config, active_zone_idx, robot_positions, current_avg_price, symbol_infos, log_message
        ):
            # Yeni pozisyon bir sonraki turda görünür; ızgara ona göre kurulur
            return True

        levels: LevelSets = generate_levels(
            config, current_avg_price, robot_positions, symbol_infos, mt5_module, log_message
        )

        validator = OrderValidator(mt5_module, symbol_infos, log_message)
        validator.validate_and_cleanup(robot_orders, robot_positions, config, levels, active_zone_idx)

        exist_buy_levels, exist_sell_levels = get_existing_levels_by_direction(
            mt5_module, config.grid_step, config.sell_grid_step, config.symbol, symbol_infos,
            magic=config.target_magic,
            snap=not is_position_anchored(config),
        )

        placer = OrderPlacer(mt5_module, symbol_infos, log_message)
        placer.place_missing_orders(
            config,
            levels,
            exist_buy_levels,
            exist_sell_levels,
            active_zone_idx,
            consecutive_errors,
            active_zones_state,
        )

        return True

    except InvalidZoneConfigError as e:
        # Her turda değil: yalnız neden ilk kez ya da değişerek görüldüğünde
        if state.invalid_step_logged.get(active_zone_idx) != str(e):
            state.invalid_step_logged[active_zone_idx] = str(e)
            log_message(f"⛔ {e}", "ERROR")
        return False

    except (OrderValidationError, OrderPlacementError, MT5ConnectionError) as e:
        log_message(f"⚠️ Zone {active_zone_idx+1} error: {e}", "ERROR")
        consecutive_errors[active_zone_idx] = consecutive_errors.get(active_zone_idx, 0) + 1
        return False

    except Exception as e:
        log_message(f"🚨 Unexpected error in zone {active_zone_idx+1}: {e}", "ERROR")
        return False
