# src/utils/manual_positions.py
"""FRM-79: Bir hesabın elle açılmış pozisyonları, bekleyen emirleri ve kapanan pozisyonları (yalnız okuma).

`account_snapshot` okuyucu sürecinde koşar (`mt5_reader.JOBS`, şerit `account`): API sürecinin MT5
bağlantısına (`_MT5_LOCK`, hesap değişimi) ve canlı akışa dokunmaz (1216-A9.8 = C). Arka planda
çağrılabilecek şekilde yazıldı (1216-A9.7.2): bağımsız, durumsuz, yalnız `account` ve `since` alır.

Robotun grid emirleri ve pozisyonları (magic 200000–200999) sayılmaz. Emir açmaz, değiştirmez, kapatmaz.
Zamanlar broker saatindedir (MT5 ham saniye), mum saatiyle aynı. Cevapta hesap numarası ve sunucu yoktur.
"""
from __future__ import annotations

import time

from src.utils import mt5_market as mm

ROBOT_MAGIC_FIRST = 200000
ROBOT_MAGIC_LAST = 200999
DEAL_LOOKAHEAD_SEC = 2 * 86400  # broker saati UTC'den ileride olabilir
CLOSED_LIMIT = 200

_DEAL_ENTRY_IN = 0
_DEAL_TYPES_TRADE = (0, 1)  # buy, sell (bakiye, kredi vb. dışarıda)
_DEAL_ENTRY_OUT = (1, 2, 3)  # OUT, INOUT, OUT_BY


def is_robot(magic) -> bool:
    try:
        return ROBOT_MAGIC_FIRST <= int(magic or 0) <= ROBOT_MAGIC_LAST
    except (TypeError, ValueError):
        return False


def _side_of_position(type_) -> str:
    return "sell" if int(type_) == 1 else "buy"


def _side_of_order(type_) -> str:
    """ORDER_TYPE: 0 buy, 1 sell, 2 buy limit, 3 sell limit, 4 buy stop, 5 sell stop, 6/7 stop limit. Çift = alış."""
    return "buy" if int(type_) % 2 == 0 else "sell"


def _num(value) -> float:
    return round(float(value or 0.0), 8)


def _position(p) -> dict:
    return {
        "ticket": int(p.ticket), "symbol": str(p.symbol), "side": _side_of_position(p.type), "volume": _num(p.volume),
        "price_open": _num(p.price_open), "time": int(getattr(p, "time", 0) or 0), "profit": _num(p.profit),
    }


def _order(o) -> dict:
    return {
        "ticket": int(o.ticket), "symbol": str(o.symbol), "side": _side_of_order(o.type), "type": int(o.type),
        "volume": _num(getattr(o, "volume_current", None) or o.volume_initial), "price": _num(o.price_open),
        "time": int(getattr(o, "time_setup", 0) or 0),
    }


def broker_now(mt5) -> int:
    """Şimdiki broker saati: en taze tick'ten fark; tick yoksa UTC (bu durumda kapananlar için ileri güvenli tarafta kalınır)."""
    utc = time.time()
    try:
        _name, tick, utc_at = mm._freshest_reading(mt5, None, None, utc)
    except Exception:  # fark ölçülemezse saat UTC sayılır
        tick = None
    if tick is not None and getattr(tick, "time", 0):
        return int(tick.time + (utc - utc_at))
    return int(utc)


def closed_since(mt5, since: int) -> list[dict]:
    """`since`'den (hariç) sonra kapanan elle pozisyonlar; sonuç = para (komisyon, swap, ücret dahil)."""
    deals = mt5.history_deals_get(int(since), int(time.time()) + DEAL_LOOKAHEAD_SEC)
    if deals is None:
        return []
    out_by_position: dict[int, list] = {}
    for d in deals:
        if int(d.type) in _DEAL_TYPES_TRADE and int(d.entry) in _DEAL_ENTRY_OUT and int(d.time) > int(since):
            out_by_position.setdefault(int(d.position_id), []).append(d)
    rows: list[dict] = []
    for pid, outs in out_by_position.items():
        full = mt5.history_deals_get(position=pid) or ()
        trades = [d for d in full if int(d.type) in _DEAL_TYPES_TRADE]
        ins = [d for d in trades if int(d.entry) == _DEAL_ENTRY_IN]
        if not ins or any(is_robot(d.magic) for d in trades):
            continue
        first, last = min(ins, key=lambda d: d.time), max(outs, key=lambda d: d.time)
        still_open = mt5.positions_get(ticket=pid)
        if still_open:  # kısmi kapanış: pozisyon sürüyor
            continue
        rows.append({
            "ticket": pid, "symbol": str(first.symbol), "side": "sell" if int(first.type) == 1 else "buy",
            "volume": _num(sum(d.volume for d in ins)), "price_open": _num(first.price), "price_close": _num(last.price),
            "time_open": int(first.time), "time_close": int(last.time),
            "profit": round(sum(float(d.profit or 0) + float(d.commission or 0) + float(d.swap or 0) + float(d.fee or 0) for d in trades), 2),
        })
    rows.sort(key=lambda r: r["time_close"])
    return rows[-CLOSED_LIMIT:]


def collect(mt5, account: dict, since: int | None) -> dict:
    acc = mm._check_account(mt5, account)
    positions = [_position(p) for p in (mt5.positions_get() or ()) if not is_robot(p.magic)]
    orders = [_order(o) for o in (mt5.orders_get() or ()) if not is_robot(o.magic)]
    now = broker_now(mt5)
    closed = closed_since(mt5, since) if since is not None else []
    mm._check_account(mt5, account)  # okuma sırasında terminal başka hesaba geçtiyse sonuç atılır
    return {
        "currency": str(getattr(acc, "currency", "") or ""), "now": now, "since": since,
        "positions": positions, "orders": orders, "closed": closed,
    }


def account_snapshot(account: dict, since: int | None) -> dict:
    """Okuyucu işi: veri sorgusu kipinde bağlanır (çalışan botun oturumu değişmez) ve bir hesabı okur."""
    return mm._connected(account, lambda mt5: collect(mt5, account, since))
