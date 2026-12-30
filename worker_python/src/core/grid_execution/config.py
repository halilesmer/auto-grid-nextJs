import math
from dataclasses import dataclass
from typing import Callable

from src.core.grid_helpers import log_message as default_log_message
from src.core.grid_orders import _get_mt5_instance, zone_magic
from src.core.state import state
from src.utils.symbol_name import clean_symbol
from src.utils.trade_utils import snap_volume
from .exceptions import InvalidGridStepError, InvalidZoneConfigError, MoneyDistanceUnknownError


@dataclass(slots=True)
class ZoneConfig:
    order_type: str
    min_price: float
    max_price: float
    grid_step: float
    lot_size: float
    take_profit: float
    stop_loss: float
    symbol: str
    sync_buy_sell: bool
    levels_below: int
    levels_above: int
    max_positions: int
    is_breakout: bool
    pullback_distance: float
    sell_grid_step: float
    sell_lot_size: float
    sell_take_profit: float
    sell_stop_loss: float
    sell_pullback_distance: float
    target_magic: int
    step_by_loss: bool = False
    instant_entry: bool = False
    # Giriş modu: "grid" (kayan ızgara) veya "fractal" (yalnızca fraktal seviyelerinde emir, fractal_entry.py)
    entry_mode: str = "grid"
    fractal_timeframe: str = "H4"
    fractal_order_mode: str = "breakout"  # breakout: kırılım (Stop) · rebound: dönüş (Limit)
    fractal_use_sl: bool = True  # False: Fraktal-Orders ohne Stop Loss
    fractal_sl_mode: str = "atr"  # atr · sar · opposite_fractal · buffer
    fractal_sl_buffer: float = 0.05
    fractal_atr_period: int = 14
    fractal_atr_multiplier: float = 1.5
    fractal_sar_step: float = 0.02
    fractal_sar_max: float = 0.2
    fractal_rr: float = 2.0  # TP = SL mesafesi × rr; 0 = TP yok
    # Yön başına en yeni kaç fraktala bekleyen emir konur (BUY / SELL); 1 = yalnızca en yeni fraktal
    fractal_order_count: int = 1
    sell_fractal_order_count: int = 1
    fractal_tp_by_money: bool = False  # True: TP = sabit tutar (hesap para birimi) → fiyat mesafesi
    fractal_tp_money: float = 10.0
    # Sonraki fraktal emri: yöndeki en son açılan pozisyon en az bu kadar zararda olunca (0 = sınır yok)
    fractal_next_loss: float = 0.0
    fractal_next_loss_unit_version: int = 0  # 0: eski fiyat mesafesi; 1: sembole göre pip/tick
    fractal_next_loss_mode: str = "money"  # money: pozisyon kârı ≤ −X · pips: sürüm 1 birim sayısı; sürüm 0 fiyat mesafesi


ENTRY_MODES = ("grid", "fractal")
FRACTAL_TIMEFRAMES = ("M1", "M5", "M15", "M30", "H1", "H4", "D1")
FRACTAL_ORDER_MODES = ("breakout", "rebound")
FRACTAL_SL_MODES = ("atr", "sar", "opposite_fractal", "buffer")
FRACTAL_NEXT_LOSS_MODES = ("money", "pips")
FRACTAL_MAX_ORDERS = 20


def _fractal_count(value, default: int) -> int:
    try:
        return min(FRACTAL_MAX_ORDERS, max(1, int(value)))
    except (TypeError, ValueError, OverflowError):
        return default


def _choice(value, allowed: tuple, default: str) -> str:
    value = str(value if value is not None else default)
    return value if value in allowed else default


def is_fractal_zone(zone_dict: dict) -> bool:
    return isinstance(zone_dict, dict) and zone_dict.get("entry_mode") == "fractal"


def take_profit_price(entry_price: float, distance: float, sign: int) -> float:
    """TP fiyatı; `sign` +1 BUY, −1 SELL. Mesafe 0 ya da negatifse TP yok (0.0, 1227-A3.2)."""
    return entry_price + sign * distance if distance > 0 else 0.0


# Terminalin kâr hesabı kuruşa yuvarlanır: kısa bir hareket en büyük lot ile ölçülüp bölünür
_PROFIT_PROBE_POINTS = 100


def _per_unit_from_terminal(symbol: str, info, mt5) -> float | None:
    """İlk başarılı değer sembol başına saklanır (tick değeriyle aynı ömür: bot süreci). Her turda
    yeniden hesaplansa kurla birlikte kayar ve bot emirleri sürekli silip koyar, TP/SL değiştirirdi."""
    cached = state.terminal_point_values.get(symbol)
    if cached is not None:
        return cached
    mt5 = _get_mt5_instance(mt5)
    point = float(getattr(info, "point", 0) or 0)
    if mt5 is None or point <= 0:
        return None
    tick = mt5.symbol_info_tick(symbol)
    if tick is None or not tick.ask > 0:
        return None
    move = point * _PROFIT_PROBE_POINTS
    volume = float(getattr(info, "volume_max", 0) or 0) or 1.0
    profit = mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, symbol, volume, tick.ask, tick.ask + move)
    if profit is None or not math.isfinite(profit) or profit <= 0:
        return None
    state.terminal_point_values[symbol] = profit / (volume * move)
    return state.terminal_point_values[symbol]


def money_per_price_unit(symbol: str, symbol_infos: dict | None, mt5=None) -> float | None:
    """1 lot pozisyonun fiyat 1,0 birim hareket ettiğinde kazandığı/kaybettiği tutar
    (hesap para birimi). MT5: trade_tick_value / trade_tick_size; tick değeri 0 ise terminalin
    kâr hesabı (order_calc_profit); ikisi de yoksa None. Kontrat büyüklüğü kullanılmaz: kâr
    para birimindedir, hesap para biriminde değil (1227-A3.43)."""
    info = (symbol_infos or {}).get(symbol)
    if info is None:
        return None
    tick_value = float(getattr(info, "trade_tick_value", 0) or 0)
    tick_size = float(getattr(info, "trade_tick_size", 0) or 0)
    if tick_value > 0 and tick_size > 0:
        return tick_value / tick_size
    return _per_unit_from_terminal(symbol, info, mt5)


def money_to_price_distance(
    amount: float, lot: float, symbol: str, symbol_infos: dict | None, mt5=None
) -> float | None:
    """"Zarara göre aralık": tutar ($) → fiyat mesafesi. `lot` hacimli bir pozisyon bu mesafede
    tam `amount` kadar zarar eder. Sembolün fiyat adımına (point) yuvarlanır, en az 1 point.
    Sembol bilgisi yoksa None."""
    per_unit = money_per_price_unit(symbol, symbol_infos, mt5)
    if not per_unit or lot <= 0:
        return None
    distance = float(amount) / (lot * per_unit)
    info = symbol_infos.get(symbol)
    point = float(getattr(info, "point", 0) or 0)
    if point > 0:
        distance = max(point, round(round(distance / point) * point, int(getattr(info, "digits", 5))))
    return distance


MAX_LOT = 5.0  # motorun lot üst sınırı (broker volume_max'ından bağımsız güvenlik sınırı)

# Yükseltilen lotu her döngüde tekrar loglamamak için: (bölge, sembol, taraf, girilen, kullanılan)
_lot_raised_logged: set = set()


def _lot_of(raw, symbol: str, symbol_infos: dict | None, zone_idx: int, side: str,
            log_message: Callable[[str, str], None]) -> float:
    """Zonedeki lot değerini sembolün broker kurallarına oturtur. Lot asla 0 kalmaz: 0, negatif,
    boş veya geçersiz değer sembolün `volume_min`'ine (brokera göre değişir) yükselir; adım
    `volume_step`, üst sınır MAX_LOT ve `volume_max`. Sembol bilgisi yoksa 0,01 tabanı geçerli."""
    try:
        lot = float(raw)
    except (TypeError, ValueError):
        lot = 0.0
    if lot != lot:  # NaN
        lot = 0.0
    capped = min(MAX_LOT, lot)
    info = (symbol_infos or {}).get(symbol)
    result = snap_volume(capped, info) if info is not None else max(0.01, capped)
    if result > lot + 1e-9:
        key = (zone_idx, symbol, side, lot, result)
        if key not in _lot_raised_logged:
            if len(_lot_raised_logged) > 200:
                _lot_raised_logged.clear()
            _lot_raised_logged.add(key)
            log_message(
                f"Zone {zone_idx + 1}: {side} lot {lot:g} {symbol} için geçersiz/minimumun altında "
                f"→ {result:g} kullanılıyor",
                "WARNING",
            )
    return result


def is_number(raw, kind: Callable = float) -> bool:
    try:
        value = kind(raw)
    except (TypeError, ValueError, OverflowError):
        return False
    return value == value  # NaN


def has_price_bounds(zone_dict: dict) -> bool:
    """Bölgenin alt ve üst fiyatı sayı mı? Değilse giriş/çıkış denetimi atlanır, nedeni extract_zone_config söyler."""
    return is_number(zone_dict.get("min_price", 0)) and is_number(zone_dict.get("max_price", 0))


def _number(zone_dict: dict, field: str, default, zone_idx: int, kind: Callable = float):
    """Ayardaki sayı; metin, boş ya da NaN ise bölge atlanır (handler nedeni bir kez loglar)."""
    raw = zone_dict.get(field, default)
    if not is_number(raw, kind):
        raise InvalidZoneConfigError(f"Zone {zone_idx + 1}: {field} geçersiz ({raw!r}); sayı değil, bu bölge emir koymuyor")
    return kind(raw)


def max_positions_of(zone_dict: dict) -> int:
    """Bölgenin pozisyon sınırı (0 = sınırsız → 500). Max-pozisyon koruması (handler) ve kısmi
    dolum tamamlaması (grid_order_manager) aynı sınırı kullanmalı: biri emir koyup diğeri
    her döngüde silmesin (24.09: ~8.700 Sell-Stop gönder/sil döngüsü)."""
    return int(zone_dict.get("max_positions", 10)) or 500


def parse_step(raw) -> float:
    """Ayardaki ızgara adımı; sayı değilse NaN."""
    if isinstance(raw, bool):
        return math.nan
    try:
        value = float(raw)
    except (TypeError, ValueError, OverflowError):
        return math.nan
    return value if math.isfinite(value) else math.nan


def step_fields_used(entry_mode: str, order_type: str, is_sync: bool) -> tuple[str, ...]:
    """Motorun gerçekten okuduğu adım alanları (kayıt denetimi ve motor aynı kuralı kullanır)."""
    if entry_mode != "grid":
        return ()
    buy = order_type in ("BUY", "BOTH")
    sell = order_type in ("SELL", "BOTH")
    used = []
    if buy or (sell and is_sync):
        used.append("grid_step")
    if sell and not is_sync:
        used.append("sell_grid_step")
    return tuple(used)


def invalid_saved_steps(zone_dict: dict) -> dict:
    """Kayıtlı/gelen bölgede motorun okuyacağı, 0'dan büyük olmayan adımlar: alan → ham değer.
    Point denetimi motordadır (kayıt anında sembol bilgisi yok). Eksik alan motor varsayılanını alır."""
    entry_mode = _choice(zone_dict.get("entry_mode"), ENTRY_MODES, "grid")
    order_type = str(zone_dict.get("order_type", "BUY")).upper()
    raw_step = zone_dict.get("grid_step", 0.05)
    raw = {"grid_step": raw_step, "sell_grid_step": zone_dict.get("sell_grid_step", raw_step)}
    used = step_fields_used(entry_mode, order_type, bool(zone_dict.get("sync_buy_sell", True)))
    return {field: raw[field] for field in used if not parse_step(raw[field]) > 0}


def _checked_step(value: float, used: bool, min_step: float, zone_idx: int, field: str, raw) -> float:
    """Emir konan yönün adımı geçersizse bölge atlanır; kullanılmayan yön eski tabanı alır
    (levels.py sıfıra bölmesin)."""
    if value > 0 and value >= min_step * (1 - 1e-6):
        return value
    if used:
        raise InvalidGridStepError(
            f"Zone {zone_idx + 1}: {field} geçersiz ({raw!r}); adım sembolün fiyat adımından küçük "
            "ya da 0 olamaz, bu bölge emir koymuyor"
        )
    return max(0.00001, value) if value == value else 0.00001


def extract_zone_config(
    zone_dict: dict,
    zone_idx: int,
    log_message: Callable[[str, str], None] = default_log_message,
    symbol_infos: dict | None = None,
    mt5=None,
) -> ZoneConfig:
    """`step_by_loss` açıksa grid_step / sell_grid_step / pullback / TP / SL değerleri fiyat
    değil tutar ($) olarak girilmiştir; burada ilgili lot ile fiyat mesafesine çevrilir
    (symbol_infos gerekir). Döngünün geri kalanı yalnızca fiyat mesafesi görür."""
    if not isinstance(zone_dict, dict):
        raise InvalidZoneConfigError(f"Zone {zone_idx + 1}: config must be a dict")

    # Bilinmeyen order_type hata fırlatmaz: hiç seviye üretilmez ama pencere
    # dışı emir temizliği ve max-pozisyon koruması çalışmaya devam eder (eski davranış).
    order_type = str(zone_dict.get("order_type", "BUY")).upper()

    min_price = _number(zone_dict, "min_price", 0, zone_idx)
    max_price = _number(zone_dict, "max_price", 0, zone_idx)
    if min_price >= max_price:
        raise InvalidZoneConfigError(f"Zone {zone_idx + 1}: min_price ({min_price}) must be < max_price ({max_price})")

    raw_step = zone_dict.get("grid_step", 0.05)
    grid_step = parse_step(raw_step)
    tp_val = _number(zone_dict, "take_profit", 0.05, zone_idx)
    sl_val = _number(zone_dict, "stop_loss", 0.0, zone_idx)
    symbol = clean_symbol(zone_dict.get("symbol"))
    if not symbol:
        raise InvalidZoneConfigError(f"Zone {zone_idx + 1}: symbol is required")
    lot_val = _lot_of(zone_dict.get("lot_size", 0.01), symbol, symbol_infos, zone_idx, "BUY", log_message)

    is_sync = bool(zone_dict.get("sync_buy_sell", True))
    if is_sync:
        raw_sell_step = raw_step
        sell_grid_step = grid_step
        sell_lot_val = lot_val
        sell_tp_val = tp_val
        sell_sl_val = sl_val
        sell_pullback_distance = _number(zone_dict, "pullback_distance", 0.50, zone_idx)
    else:
        raw_sell_step = zone_dict.get("sell_grid_step", raw_step)
        sell_grid_step = parse_step(raw_sell_step)
        raw_sell_lot = zone_dict.get("sell_lot_size")
        sell_lot_val = (
            lot_val
            if raw_sell_lot in (None, "")
            else _lot_of(raw_sell_lot, symbol, symbol_infos, zone_idx, "SELL", log_message)
        )
        sell_tp_val = _number(zone_dict, "sell_take_profit", tp_val, zone_idx)
        sell_sl_val = _number(zone_dict, "sell_stop_loss", sl_val, zone_idx)
        sell_pullback_distance = _number(
            zone_dict, "sell_pullback_distance", zone_dict.get("pullback_distance", 0.50), zone_idx
        )

    levels_below = _number(zone_dict, "levels_below", 5, zone_idx, int)
    levels_above = _number(zone_dict, "levels_above", 5, zone_idx, int)
    _number(zone_dict, "max_positions", 10, zone_idx, int)
    max_positions_allowed = max_positions_of(zone_dict)

    is_breakout = bool(zone_dict.get("is_breakout", False))
    pullback_distance = _number(zone_dict, "pullback_distance", 0.50, zone_idx)

    # Kalıcı bölge numarası (ayarlardaki `magic`); eski bölgelerde sıradan
    target_magic = zone_magic(zone_dict, zone_idx)

    entry_mode = _choice(zone_dict.get("entry_mode"), ENTRY_MODES, "grid")
    # Fraktal modunda ızgara/TP/SL alanları kullanılmaz; $ → fiyat dönüşümü (tick değeri
    # gerektirir) gereksiz yere hata fırlatmasın
    step_by_loss = bool(zone_dict.get("step_by_loss", False)) and entry_mode == "grid"
    # Ayrı SELL sayısı yalnızca "BOTH + eşit değil" iken geçerli (UI'de de ancak o zaman görünür)
    fractal_order_count = _fractal_count(zone_dict.get("fractal_order_count", 1), 1)
    sell_fractal_order_count = fractal_order_count
    if order_type == "BOTH" and not is_sync:
        sell_fractal_order_count = _fractal_count(
            zone_dict.get("sell_fractal_order_count", fractal_order_count), fractal_order_count
        )
    fractal_timeframe = _choice(zone_dict.get("fractal_timeframe"), FRACTAL_TIMEFRAMES, "H4")
    fractal_rr = max(0.0, _number(zone_dict, "fractal_rr", 2.0, zone_idx))
    fractal_tp_money = max(0.0, _number(zone_dict, "fractal_tp_money", 10.0, zone_idx))
    # Izgara adımı yalnız emir konan yönlerde denetlenir; fraktal modu adımı kullanmaz. Tutar
    # modunda değer paradır (> 0), fiyat modunda sembolün bir point'inden küçük olamaz
    used = step_fields_used(entry_mode, order_type, is_sync)
    info = (symbol_infos or {}).get(symbol)
    min_step = 0.0 if step_by_loss else float(getattr(info, "point", 0) or 0)
    grid_step = _checked_step(grid_step, "grid_step" in used, min_step, zone_idx, "grid_step", raw_step)
    # Eşit modda sell = grid: yukarıda denetlendi
    sell_grid_step = _checked_step(
        sell_grid_step, "sell_grid_step" in used, min_step, zone_idx, "sell_grid_step", raw_sell_step
    )

    if step_by_loss:
        def _conv(amount: float, lot: float) -> float:
            d = money_to_price_distance(amount, lot, symbol, symbol_infos, mt5)
            if d is None:
                raise MoneyDistanceUnknownError(
                    f"Zone {zone_idx + 1}: {symbol} için tick değeri yok, zarara göre aralık hesaplanamıyor; "
                    "bu bölge emir koymuyor"
                )
            return d

        def _conv0(amount: float, lot: float) -> float:
            # Pullback / TP / SL 0 olabilir (= yok); 0'ı 1 point'e yükseltme
            return _conv(amount, lot) if amount > 0 else 0.0

        grid_step = _conv(grid_step, lot_val)
        sell_grid_step = _conv(sell_grid_step, sell_lot_val)
        pullback_distance = _conv0(pullback_distance, lot_val)
        sell_pullback_distance = _conv0(sell_pullback_distance, sell_lot_val)
        tp_val = _conv0(tp_val, lot_val)
        sl_val = _conv0(sl_val, lot_val)
        sell_tp_val = _conv0(sell_tp_val, sell_lot_val)
        sell_sl_val = _conv0(sell_sl_val, sell_lot_val)

    return ZoneConfig(
        order_type=order_type,
        min_price=min_price,
        max_price=max_price,
        grid_step=grid_step,
        lot_size=lot_val,
        take_profit=tp_val,
        stop_loss=sl_val,
        symbol=symbol,
        sync_buy_sell=is_sync,
        levels_below=levels_below,
        levels_above=levels_above,
        max_positions=max_positions_allowed,
        is_breakout=is_breakout,
        pullback_distance=pullback_distance,
        sell_grid_step=sell_grid_step,
        sell_lot_size=sell_lot_val,
        sell_take_profit=sell_tp_val,
        sell_stop_loss=sell_sl_val,
        sell_pullback_distance=sell_pullback_distance,
        target_magic=target_magic,
        step_by_loss=step_by_loss,
        instant_entry=bool(zone_dict.get("instant_entry", False)),
        entry_mode=entry_mode,
        fractal_timeframe=fractal_timeframe,
        fractal_order_mode=_choice(zone_dict.get("fractal_order_mode"), FRACTAL_ORDER_MODES, "breakout"),
        fractal_use_sl=bool(zone_dict.get("fractal_use_sl", True)),
        fractal_sl_mode=_choice(zone_dict.get("fractal_sl_mode"), FRACTAL_SL_MODES, "atr"),
        fractal_sl_buffer=max(0.0, _number(zone_dict, "fractal_sl_buffer", 0.05, zone_idx)),
        fractal_atr_period=max(1, _number(zone_dict, "fractal_atr_period", 14, zone_idx, int)),
        fractal_atr_multiplier=max(0.0, _number(zone_dict, "fractal_atr_multiplier", 1.5, zone_idx)),
        fractal_sar_step=max(0.001, _number(zone_dict, "fractal_sar_step", 0.02, zone_idx)),
        fractal_sar_max=max(0.001, _number(zone_dict, "fractal_sar_max", 0.2, zone_idx)),
        fractal_rr=fractal_rr,
        fractal_order_count=fractal_order_count,
        sell_fractal_order_count=sell_fractal_order_count,
        fractal_tp_by_money=bool(zone_dict.get("fractal_tp_by_money", False)),
        fractal_tp_money=fractal_tp_money,
        fractal_next_loss=max(0.0, _number(zone_dict, "fractal_next_loss", 0.0, zone_idx) if zone_dict.get("fractal_next_loss") else 0.0),
        fractal_next_loss_unit_version=(zone_dict.get("fractal_next_loss_unit_version") if zone_dict.get("fractal_next_loss_unit_version") is not None else 0),
        fractal_next_loss_mode=_choice(zone_dict.get("fractal_next_loss_mode"), FRACTAL_NEXT_LOSS_MODES, "money"),
    )
