from src.core.grid_helpers import (
    get_current_market_price,
    get_mt5_timeframe,
    is_market_open,
    log_message,
)
from src.core.grid_orders import get_all_robot_orders, get_all_robot_positions, zone_index_by_magic, zone_magic
from src.core.state import state
from src.utils.trade_utils import AccountMismatch
from src.utils.turn_log import probe

from .grid_zone_selector import (
    detect_zone_entry,
    exit_follows_entry,
    is_zone_exited,
    zone_symbol_of,
)
from .grid_zone_state import STOPPED_ZONE_STATES, process_zone_commands, write_zone_states
from .grid_order_manager import (
    clean_zombie_orders,
    process_partial_fills_and_tpsl,
    handle_zone_exit,
    retry_exit_closes,
)
from .grid_execution.config import has_price_bounds
from .grid_execution.fractal_entry import refresh_fractal_record
from .grid_execution.handler import handle_sliding_grid
from .grid_execution.vanished import check_vanished_orders
from .saved_stops import forget_restarted_remote_zones, save_zone_exits
from .legacy_setup_orders import cancel_legacy_orders, without_legacy_orders
from .spread_guard import refresh_spread_guard
from src.utils.symbol_name import symbol_pending


def _is_enabled(zone):
    return str(zone.get("is_active", True)).lower() != "false"


def _symbol_changed(zone, sym):
    """Bölgenin sembolü kayıttakinden farklı mı? Adı çözülemeyen bölgede bilinmez: değişmedi sayılır."""
    return not symbol_pending(zone) and zone_symbol_of(zone) != sym


def _zone_symbols(zones):
    """Bölgelerdeki semboller, ilk görünme sırasıyla (boş semboller atlanır)."""
    symbols = []
    for zone in zones:
        sym = "" if symbol_pending(zone) else zone_symbol_of(zone)
        if sym and sym not in symbols:
            symbols.append(sym)
    return symbols


def _forget_entries(zones, states_before, active_zones_state):
    """Giriş kaydı (1227-A3.5) düşer: bölge silindi, kapatıldı ya da sembolü değişti; çıkışla durdu; kullanıcı
    duraklamış bölgeyi yeniden başlattı (yeni başlangıç: fiyat dışarıdaysa bölge onu bekler).

    AUTO_CLEAR burada yalnız _mark_auto_clear'ın düşüremediği kayıt içindir (dosya yazılamadı ya da süreç arada öldü);
    kayıt AUTO_CLEAR dosyaya yazılınca düşer."""
    if not zones:
        return  # ayarlar henüz okunamadı
    index_by_magic = zone_index_by_magic(zones)
    for magic, sym in list(state.entered_zones.items()):
        idx = index_by_magic.get(magic)
        zone_state = active_zones_state.get(idx)
        restarted = states_before.get(idx) == "PAUSE" and zone_state not in STOPPED_ZONE_STATES
        if (
            idx is None
            or not _is_enabled(zones[idx])
            or _symbol_changed(zones[idx], sym)
            or (zone_state in ("AUTO_CLEAR", "CLEAR") and idx not in state.unsaved_zone_stops)
            or restarted
        ):
            del state.entered_zones[magic]


def manage_dynamic_grid(
    mt5,
    zones,
    active_zones,
    remote_paused,
    symbol_infos,
    consecutive_errors,
    active_zones_state,
    filling_mode,
    legacy_orders_mode="",
):
    """Bir motor turu. Her etkin bölge (kurgu) kendi magic'i ve durumuyla bağımsız işlem görür;
    aynı sembolün birden çok bölgesi aynı anda çalışır (ENG-01, backtest ile aynı).
    active_zones: bölge indeksi → sembol; bu turda grid'i yönetilen bölgeler (fiyat bölge
    dışındaysa da). Bir sonraki turda bu bölgeler için çıkış kontrolü yapılır (eski davranış).
    Dönüş: (ok, active_zones)."""
    states_before = dict(active_zones_state)
    process_zone_commands(zones, active_zones_state)
    _forget_entries(zones, states_before, active_zones_state)
    active_zones = dict(active_zones or {})

    refresh_spread_guard(mt5, zones, symbol_infos)
    refresh_fractal_record()

    if remote_paused:
        save_zone_exits()  # az önce düşen giriş kayıtları
        forget_restarted_remote_zones(zones, active_zones_state)
        return True, active_zones

    # Silinen / pasifleştirilen / sembolü değişen bölgeleri unut
    for idx, sym in list(active_zones.items()):
        if not (0 <= idx < len(zones)) or not _is_enabled(zones[idx]) or _symbol_changed(zones[idx], sym):
            del active_zones[idx]

    robot_positions = get_all_robot_positions(mt5)
    robot_orders = get_all_robot_orders(mt5)
    if robot_positions is None or robot_orders is None:
        return False, active_zones

    symbols = _zone_symbols(zones)
    # Yalnız adı çözülemeyen bölgeler varsa tur sürer: kullanıcının durdurduğu bölgenin emirleri yine silinir
    only_pending = not symbols and any(symbol_pending(zone) for zone in zones)
    if not symbols and not only_pending:
        return False, active_zones

    prices = {}
    for sym in symbols:
        buy = get_current_market_price(mt5, sym, "BUY")
        sell = get_current_market_price(mt5, sym, "SELL")
        if buy is not None and sell is not None:
            prices[sym] = (buy + sell) / 2.0
    probe.mark_snap()  # ENG-35: fiyat okuması bitti (ölçüm, davranış aynı)
    if not prices and not only_pending:
        return False, active_zones

    if only_pending:  # döngünün piyasa kontrolü bu bölgelerde yoktur: emrin kendi sembolüne bakılır
        robot_orders = [order for order in robot_orders if is_market_open(mt5, order.symbol)]
    clean_zombie_orders(mt5, robot_orders, zones, active_zones_state)
    # Kaldırılan ek kurguların emirleri yalnızca kullanıcı onayıyla silinir (ENG-29)
    cancel_legacy_orders(mt5, legacy_orders_mode, log_message)
    robot_orders = get_all_robot_orders(mt5)
    robot_positions = get_all_robot_positions(mt5)
    if robot_orders is None or robot_positions is None:
        return False, active_zones

    # Bot silmeden kaybolan emirler: logla, sel olursa bölgeyi durdur (ENG-25)
    check_vanished_orders(mt5, zones, robot_orders, robot_positions, active_zones_state)

    process_partial_fills_and_tpsl(
        mt5,
        robot_positions,
        robot_orders,
        zones,
        symbol_infos,
        active_zones_state,
        consecutive_errors,
    )

    retry_exit_closes(mt5, zones, robot_positions, active_zones_state, filling_mode)
    save_zone_exits()

    ok = len(prices) == len(symbols)
    probe.mark_z0()  # ENG-35: zone döngüsü başlıyor
    for idx, zone in enumerate(zones):
        sym = zone_symbol_of(zone)
        if sym not in prices or symbol_pending(zone) or not _is_enabled(zone):
            continue
        zone_ok, entered = _manage_zone(
            mt5,
            zone,
            idx,
            idx in active_zones,
            prices[sym],
            symbol_infos,
            consecutive_errors,
            active_zones_state,
            filling_mode,
        )
        ok = ok and zone_ok
        if entered:
            active_zones[idx] = sym
        else:
            active_zones.pop(idx, None)

    save_zone_exits()  # bu turda girilen bölgeler
    return ok, active_zones


def _mark_auto_clear(zone_idx, magic, active_zones_state):
    # Hafızada da hemen işaretle: aynı turda bölge sınırda tekrar emir
    # koymasın (dosya ancak sonraki turda okunur).
    active_zones_state[zone_idx] = "AUTO_CLEAR"
    # Bölge durumundan önce: AUTO_CLEAR kalıcıdır, kapatılamayan pozisyon yalnız bu kayıtla yeniden denenir
    save_zone_exits()
    if write_zone_states({zone_idx: "AUTO_CLEAR"}):
        state.entered_zones.pop(magic, None)
    else:
        # Giriş kaydı yazıma kadar kalır: süreç arada ölürse eski dosya START der, çıkış temizliği yeniden çalışır
        state.unsaved_zone_stops[zone_idx] = "AUTO_CLEAR"


def _manage_zone(
    mt5,
    zone,
    zone_idx,
    entered,
    current_avg_price,
    symbol_infos,
    consecutive_errors,
    active_zones_state,
    filling_mode,
):
    """Tek bölge: çıkış kontrolü, giriş tespiti ve kayan grid. Fiyat bölgede değilse de
    (giriş yok) bölge kendi grid'ini yönetir; backtest tek bölgeyle aynı davranır.
    Dönüş: (ok, bölge active_zones'ta kalır mı: grid yönetildiyse ya da girildiyse)."""
    zone_symbol = zone_symbol_of(zone)
    magic = zone_magic(zone, zone_idx)

    robot_orders = get_all_robot_orders(mt5)
    robot_positions = get_all_robot_positions(mt5)
    if robot_orders is None or robot_positions is None:
        return False, entered

    # Fiyat sınırı sayı değilse giriş/çıkış bilinemez: durum olduğu gibi kalır, grid nedeni bir kez loglar ve emir koymaz
    bounds_ok = has_price_bounds(zone)
    if entered and bounds_ok:
        exit_cond = zone.get("exit_condition", "Anlık Fiyat")

        close_price = current_avg_price
        if exit_cond != "Anlık Fiyat":
            tf_str = zone.get("exit_timeframe", "M15")
            tf = get_mt5_timeframe(mt5, tf_str)
            rates = mt5.copy_rates_from_pos(zone_symbol, tf, 1, 1) if mt5 else None
            if rates is not None and len(rates) > 0:
                close_price = (
                    rates[0]["close"]
                    if isinstance(rates[0], dict)
                    else getattr(
                        rates[0],
                        "close",
                        (
                            rates[0][4]
                            if isinstance(rates[0], tuple)
                            else rates[0]["close"]
                        ),
                    )
                )

        if is_zone_exited(mt5, zone, current_avg_price, zone_symbol):
            entered = False
            zone_positions = [p for p in robot_positions if p.magic == magic]
            left = exit_follows_entry(
                mt5, zone, zone_symbol, current_avg_price, magic in state.entered_zones, zone_positions
            )
            # Fiyat hiç girmediyse çıkış yok: bölge fiyatın önünde bekler (1227-A3.5)
            try:
                should_mark_cleared = left and handle_zone_exit(
                    mt5,
                    zone,
                    zone_idx,
                    robot_orders,
                    robot_positions,
                    filling_mode,
                    current_avg_price,
                    close_price,
                    exit_cond,
                )
            except AccountMismatch:
                # Çıkış bir kez görülür: temizlik yarıda kalsa da bölge durur (ACC-11)
                _mark_auto_clear(zone_idx, magic, active_zones_state)
                raise

            # Arayüze "DURDURULDU" bilgisini yalnızca clear_on_exit açıksa ilet
            # (eski davranış). Kapalıysa bölgenin bekleyen emirleri korunur.
            if should_mark_cleared:
                _mark_auto_clear(zone_idx, magic, active_zones_state)

    if bounds_ok:
        entered = detect_zone_entry(mt5, zone, zone_idx, entered)
    if bounds_ok and entered and active_zones_state.get(zone_idx) not in ("AUTO_CLEAR", "CLEAR"):
        state.entered_zones[magic] = zone_symbol

    is_zone_active = _is_enabled(zone)
    # Sadece PAUSE değil: AUTO_CLEAR/CLEAR bölgesi de emir koymamalı. Aksi halde
    # clean_zombie_orders her tur siliyor, burada her tur yeniden konuyordu.
    if active_zones_state.get(zone_idx) in STOPPED_ZONE_STATES:
        is_zone_active = False
    if not is_zone_active:
        return True, entered

    # Kaldırılan ek kurguların emirleri bölgenin emri sayılmaz: fraktal/ızgara onları silmez (ENG-29)
    robot_orders = without_legacy_orders(get_all_robot_orders(mt5))
    robot_positions = get_all_robot_positions(mt5)
    if robot_orders is None or robot_positions is None:
        return False, True

    handle_sliding_grid(
        mt5,
        zone,
        zone_idx,
        robot_positions,
        robot_orders,
        symbol_infos,
        consecutive_errors,
        active_zones_state,
        current_avg_price,
    )

    return True, True
