# src/core/startup.py
import os
import json
import time
from .state import state
from .wrappers import load_dynamic_settings
from src.utils.paths import get_symbols_path, get_metrics_path
from src.core.grid_helpers import log_message, is_market_open, determine_fill_mode
from src.core.grid_orders import (
    BASE_MAGIC_NUMBER,
    get_all_robot_orders,
    get_all_robot_positions,
    zone_index_by_magic,
)
from src.utils.mt5_terminal_guard import foreign_terminal_error, missing_path_error
from src.utils.mt5_market import MARGIN_MODE_HEDGING
from src.core.grid_zone_selector import zone_symbol_of
from src.core.grid_zone_state import restore_zone_states
from src.core.saved_stops import restore_saved_stops
from src.utils.symbol_name import symbol_pending


def _write_startup_error(account_id, message):
    """Başlangıç hatasını metrik dosyasına yazar ki arayüz kullanıcıya gösterebilsin."""
    try:
        metrics_file = get_metrics_path(account_id)
        if os.path.exists(metrics_file):
            with open(metrics_file, "r", encoding="utf-8") as f:
                metrics_data = json.load(f)
            metrics_data["startup_error"] = message
            tmp_metrics_file = metrics_file + ".tmp"
            with open(tmp_metrics_file, "w", encoding="utf-8") as f:
                json.dump(metrics_data, f)
            os.replace(tmp_metrics_file, metrics_file)
    except Exception:
        pass


def netting_conflict(margin_mode, zones):
    """Aynı sembolün kurguları aynı anda işlem görür (ENG-01). Netting hesapta MT5 bir sembolün
    pozisyonlarını tek pozisyonda birleştirir; kurgular birbirinin pozisyonunu kapatırdı.
    margin_mode: başlangıçta okunan hesap türü (None: bilinmiyor).
    Dönüş: hata mesajı ya da None (Hedging hesap, hesap türü bilinmiyor veya sembol başına tek kurgu)."""
    if margin_mode is None or margin_mode == MARGIN_MODE_HEDGING:
        return None
    counts = {}
    for zone in zones:
        sym = zone_symbol_of(zone)
        if sym and str(zone.get("is_active", True)).lower() != "false":
            counts[sym] = counts.get(sym, 0) + 1
    shared_symbols = sorted(sym for sym, n in counts.items() if n > 1)
    if not shared_symbols:
        return None
    return (
        f"Hesap Hedging değil: {', '.join(shared_symbols)} için birden çok kurgu aynı anda "
        "çalışamaz. Hedging hesap kullanın ya da sembol başına tek kurgu bırakın."
    )


def run_startup_checks(mt5_module) -> bool:
    state.consecutive_errors.clear()
    log_message("=" * 60)
    log_message("ChartFo (AUTO GRID) Baslatiliyor...")
    log_message("=" * 60)

    account_id = os.environ.get("ACTIVE_ACCOUNT_ID", "default")
    term_info = mt5_module.terminal_info() if mt5_module else None
    if term_info is None or not getattr(term_info, "connected", False):
        log_message("🔴 MT5 bağlantısı koptu! Terminal bilgisi alınamadı.", "ERROR")
        if mt5_module:
            mt5_module.shutdown()
        return False

    account_info = mt5_module.account_info() if mt5_module else None
    if account_info is not None:
        log_message(
            f"✅ MT5 bağlantısı canlı doğrulandı (Hesap: {account_info.login}, Sunucu: {account_info.server})"
        )
    else:
        log_message(
            "⚠️ Hesap bilgisi alınamadı ama terminal bağlı. Devam ediliyor...",
            "WARN",
        )

    # Ayarlar bağlantıdan önce okundu: semboller şimdi brokerın adını alır (1227-A3.48)
    state.symbol_names.forget_misses()
    state.zones = state.symbol_names.resolve_zones(mt5_module, state.zones, log_message)
    names = state.active_symbols | {zone_symbol_of(zone) for zone in state.zones if symbol_pending(zone)}
    # Liste okunamadığı için çözülemeyen ad başlangıcı durdurmaz: bölgesi bekler. Listede olmayan ad aşağıda bildirilir
    state.active_symbols = {
        state.symbol_names.resolve(mt5_module, name) for name in names
        if state.symbol_names.find(mt5_module, name) or state.symbol_names.is_unknown(name)
    }

    # Döngü her turda MT5'e sormaz: hesap türü oturum boyunca değişmez
    state.account_margin_mode = account_info.margin_mode if account_info is not None else None
    message = netting_conflict(state.account_margin_mode, state.zones)
    if message:
        log_message(f"🚨 {message}", "ERROR")
        _write_startup_error(account_id, message)
        mt5_module.shutdown()
        return False

    try:
        if mt5_module and hasattr(mt5_module, "symbols_get"):
            all_symbols = mt5_module.symbols_get()
            if all_symbols:
                sym_data = {
                    s.name: {
                        "vol_min": getattr(s, "volume_min", 0.01),
                        "vol_max": getattr(s, "volume_max", 100.0),
                        "vol_step": getattr(s, "volume_step", 0.01),
                        "contract_size": getattr(s, "trade_contract_size", 100000.0),
                        "digits": getattr(s, "digits", 5),
                        "point": getattr(s, "point", 0.00001),
                    }
                    for s in all_symbols
                    if hasattr(s, "name")
                }
                if sym_data:
                    sym_file = get_symbols_path(account_id)
                    tmp_sym = sym_file + ".tmp"
                    with open(tmp_sym, "w", encoding="utf-8") as f:
                        json.dump(sym_data, f)
                    os.replace(tmp_sym, sym_file)
    except Exception as e:
        log_message(f"Sembol listesi güncellenemedi: {e}", "WARN")

    for sym in list(state.active_symbols):
        if mt5_module:
            mt5_module.symbol_select(sym, True)
            info = mt5_module.symbol_info(sym)
            if info is None or not info.visible:
                log_message(
                    f"🚨 HATA: Sembol ({sym}) aracı kurum sunucusunda bulunamadı!",
                    "ERROR",
                )
                log_message(
                    "Lütfen arayüze girdiğiniz sembol adının brokerınızla aynı olduğundan emin olun.",
                    "ERROR",
                )
                _write_startup_error(account_id, f"Sembol hatası: {sym} piyasa izleminde yok.")
                mt5_module.shutdown()
                return False
            if determine_fill_mode(mt5_module, sym, state.symbol_infos, state.filling_mode) is None:
                mt5_module.shutdown()
                return False

    if state.active_symbols and not any(is_market_open(mt5_module, sym) for sym in state.active_symbols):
        log_message("Piyasalar su anda kapali. Acilmasi bekleniyor...", "WARN")
    else:
        log_message("Aktif piyasalar acik ve isleme hazir.")

    state.active_zones_state = {}
    robot_positions = get_all_robot_positions(mt5_module)
    robot_orders = get_all_robot_orders(mt5_module)
    if robot_positions is None or robot_orders is None:
        log_message(
            "Kritik Hata: MT5'ten veri alınamadı. Bağlantı stabil değil.", "ERROR"
        )
        if mt5_module:
            mt5_module.shutdown()
        return False

    # Emri/pozisyonu olan bölgeler: magic → bugünkü sıra (silinmiş bölgenin magic'i atlanır).
    # Ayarlar henüz okunmadıysa eski hesap: sıra = magic - BASE - 1
    index_by_magic = zone_index_by_magic(state.zones)
    for item in robot_positions + robot_orders:
        zone_idx = index_by_magic.get(item.magic)
        if zone_idx is None and not state.zones:
            zone_idx = item.magic - BASE_MAGIC_NUMBER - 1
        if zone_idx is not None:
            state.active_zones_state[zone_idx] = "START"

    if state.active_zones_state:
        log_message(
            f"🧠 Hafıza Kurtarıldı: Aktif bölgeler: {list(state.active_zones_state.keys())}"
        )

    # Süreci kimin başlattığı burada önemli değil: elle başlatmada /start dosyaları önceden siler (bot_stops)
    restore_saved_stops()
    restore_zone_states(state, state.zones, log=log_message)

    log_message("Tum baslangic kontrolleri basarili!")
    return True


def _reconnect_mt5(mt5_module, account_id, password, server, max_retries=3, base_delay=2, mt5_path=None):
    # İlk bağlantıyla aynı terminale bağlan (birden fazla MT5 kuruluysa varsayılan yanlış olabilir).
    # Yol girilmiş ama yoksa yolsuz initialize başka hesabın terminaline bağlanırdı (ACC-11).
    # Reddedilince shutdown: modül yabancı terminale bağlı kalıp uzaktan komut/_cleanup ile
    # o hesabın emirlerine dokunmasın.
    path_err = missing_path_error(mt5_path)
    if path_err:
        log_message(path_err, "ERROR")
        mt5_module.shutdown()
        return False
    mt5_path = (mt5_path or "").strip()
    init_kwargs = {"path": os.path.normpath(mt5_path)} if mt5_path else {}
    for attempt in range(max_retries):
        if mt5_module.initialize(**init_kwargs):
            foreign_err = foreign_terminal_error(mt5_module, account_id)
            if foreign_err:
                log_message(foreign_err, "ERROR")
                mt5_module.shutdown()
                return False
            if mt5_module.login(account_id, str(password), str(server)):
                time.sleep(1.0)
                account_info = mt5_module.account_info()
                if account_info is not None:
                    return True
        last_err = mt5_module.last_error()
        err_code = last_err[0] if last_err else 0
        if err_code in (-10005, -10003, -10004, 1002, 2):
            delay = base_delay * (2 ** attempt)
            log_message(f"MT5 yeniden bağlanma denemesi {attempt + 1}/{max_retries} başarısız, {delay}s bekleniyor...", "WARN")
            time.sleep(delay)
            continue
        break
    return False