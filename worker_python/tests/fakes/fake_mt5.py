"""In-Memory-Ersatz für das MetaTrader5-Paket (nur Windows) – für Tests auf Mac/CI.

Bildet genau die Teile der MT5-API nach, die die Grid-Engine benutzt: Konstanten,
Symbole/Ticks, Orders/Positionen, order_check/order_send, copy_rates_from_pos.

Zusätzlich gibt es Test-Hebel:
    set_price(sym, bid)       Kurs bewegen → Pending Orders füllen, TP/SL auslösen
    reject(retcode, times)    nächste order_check-Aufrufe ablehnen (z. B. 10016, 10027)
    silent_reject_next()      order_send meldet OK, Order erscheint aber nicht im Buch
    remove_externally(...)    Pending Orders verschwinden ohne order_send des Bots (Broker/anderes
                              Terminal löscht sie; Historie mit ORDER_STATE_CANCELED o. Ä.)
    broker_offset             Tick-Zeiten in Brokerzeit (Sekunden Abstand zu UTC; Vorgabe 0)
    set_closed_candle(...)    Schlusskurs der letzten geschlossenen Kerze (exit_condition)
    set_rates(sym, tf, bars)  vollständige OHLC-Kerzen (geschlossen, alt → neu) für Fraktale/ATR/SAR;
                              die laufende Kerze (Position 0) wird aus dem aktuellen Tick gebildet
    add_order/add_position    Ausgangslage aufbauen (auch manuelle Orders ohne Robot-Magic);
                              add_position(order_volume=...) = Position aus teilweise gefüllter Order
    partial_fill_next(vol)    nächste Füllung einer Pending Order nur mit `vol` (Rest verfällt, IOC)
    history                   Order-Historie (gefüllt/gelöscht) für history_orders_get
    add_deal(...)             Deal im Deal-Buch für history_deals_get (Zeit = Brokerzeit wie MT5)
    copy_rates_range/_from    liefert die mit set_rates gesetzten Kerzen im Zeitraum bzw. bis zu einem
                              Zeitpunkt (Brokerzeit)
    sent                      Liste aller order_send-Requests
"""
from __future__ import annotations

import itertools
import time
from dataclasses import dataclass, field


# --------------------------------------------------------------------------- Datentypen
@dataclass
class SymbolInfo:
    name: str
    point: float = 0.001
    digits: int = 3
    volume_min: float = 0.01
    volume_max: float = 50.0
    volume_step: float = 0.01
    trade_stops_level: int = 0
    trade_mode: int = 4  # SYMBOL_TRADE_MODE_FULL
    visible: bool = True
    filling_mode: int = 2  # Bitmaske: 1 = FOK, 2 = IOC
    trade_contract_size: float = 1000.0
    description: str = ""
    # 0 = nicht gesetzt → wie MT5: tick_value/tick_size; Fallback in money_per_price_unit ist contract_size
    trade_tick_size: float = 0.0
    trade_tick_value: float = 0.0
    trade_tick_value_profit: float = 0.0
    trade_tick_value_loss: float = 0.0
    trade_calc_mode: int = 0  # SYMBOL_CALC_MODE_FOREX
    currency_base: str = "USD"
    currency_profit: str = "USD"
    currency_margin: str = "USD"
    spread: int = 10
    swap_mode: int = 1  # SYMBOL_SWAP_MODE_POINTS
    swap_long: float = 0.0
    swap_short: float = 0.0
    swap_rollover3days: int = 3  # Mittwoch (0 = Sonntag)


@dataclass
class Tick:
    bid: float
    ask: float
    time_msc: int = 0
    time: int = 0  # Sekunden, Brokerzeit wie im echten Paket


@dataclass
class Order:
    ticket: int
    symbol: str
    type: int
    price_open: float
    volume_initial: float
    tp: float = 0.0
    sl: float = 0.0
    magic: int = 0
    comment: str = ""
    volume_current: float | None = None
    state: int = 1  # ORDER_STATE_PLACED; Historie: FILLED (4), CANCELED (2), EXPIRED (6) ...
    # BKT-24: Zeiten (Sekunden/Millisekunden Brokerzeit), 0 = offen bzw. unbekannt
    time_setup: int = 0
    time_setup_msc: int = 0
    time_done: int = 0
    time_done_msc: int = 0
    reason: int = 0
    position_id: int = 0

    def __post_init__(self):
        if self.volume_current is None:
            self.volume_current = self.volume_initial


@dataclass
class Position:
    ticket: int
    symbol: str
    type: int
    price_open: float
    volume: float
    tp: float = 0.0
    sl: float = 0.0
    magic: int = 0
    profit: float = 0.0
    comment: str = ""
    identifier: int = 0  # Positions-ID = Ticket der eröffnenden Order (wie im echten Paket)
    time: int = 0  # Öffnungszeit (Sekunden, Brokerzeit)

    def __post_init__(self):
        if not self.identifier:
            self.identifier = self.ticket


@dataclass
class TerminalInfo:
    connected: bool = True
    trade_allowed: bool = True
    data_path: str = ""
    path: str = ""  # Installationsordner (terminal_info().path im echten Paket)


@dataclass
class AccountInfo:
    login: int = 1001
    server: str = "Fake-Demo"
    trade_mode: int = 0  # ACCOUNT_TRADE_MODE_DEMO
    currency: str = "USD"
    margin_mode: int = 2  # ACCOUNT_MARGIN_MODE_RETAIL_HEDGING
    balance: float = 10000.0
    margin: float = 0.0
    margin_free: float = 10000.0
    margin_level: float = 0.0  # MT5: 0 ohne offene Positionen
    leverage: int = 100
    margin_so_mode: int = 0  # ACCOUNT_STOPOUT_MODE_PERCENT
    margin_so_so: float = 50.0  # Stop-out-Stufe


@dataclass
class Deal:
    ticket: int
    symbol: str
    type: int  # DEAL_TYPE_BUY / SELL / BALANCE ...
    entry: int  # DEAL_ENTRY_IN / OUT / INOUT / OUT_BY
    time: int  # Sekunden, Brokerzeit
    volume: float = 0.0
    price: float = 0.0
    profit: float = 0.0
    commission: float = 0.0
    swap: float = 0.0
    fee: float = 0.0
    magic: int = 0
    order: int = 0
    position_id: int = 0
    reason: int = 0
    comment: str = ""
    time_msc: int = 0

    def __post_init__(self):
        if not self.time_msc:
            self.time_msc = self.time * 1000


@dataclass
class Result:
    retcode: int
    order: int = 0
    comment: str = ""


@dataclass
class _Rejection:
    retcode: int
    remaining: int


# --------------------------------------------------------------------------- Fake
class FakeMT5:
    # Positions-/Ordertypen (Werte wie im echten Paket)
    POSITION_TYPE_BUY = 0
    POSITION_TYPE_SELL = 1
    ORDER_TYPE_BUY = 0
    ORDER_TYPE_SELL = 1
    ORDER_TYPE_BUY_LIMIT = 2
    ORDER_TYPE_SELL_LIMIT = 3
    ORDER_TYPE_BUY_STOP = 4
    ORDER_TYPE_SELL_STOP = 5
    # Trade-Aktionen
    TRADE_ACTION_DEAL = 1
    TRADE_ACTION_PENDING = 5
    TRADE_ACTION_SLTP = 6
    TRADE_ACTION_MODIFY = 7
    TRADE_ACTION_REMOVE = 8
    ORDER_TIME_GTC = 0
    ORDER_STATE_PLACED = 1
    ORDER_STATE_CANCELED = 2
    ORDER_STATE_FILLED = 4
    ORDER_STATE_EXPIRED = 6
    ORDER_FILLING_FOK = 0
    ORDER_FILLING_IOC = 1
    ORDER_FILLING_RETURN = 2
    TRADE_RETCODE_DONE = 10009
    SYMBOL_TRADE_MODE_DISABLED = 0
    SYMBOL_TRADE_MODE_FULL = 4
    ACCOUNT_TRADE_MODE_DEMO = 0
    ACCOUNT_TRADE_MODE_REAL = 2
    # Gewinnberechnungsarten (Auswahl)
    SYMBOL_CALC_MODE_FOREX = 0
    SYMBOL_CALC_MODE_FUTURES = 1
    SYMBOL_CALC_MODE_CFD = 2
    SYMBOL_CALC_MODE_CFDINDEX = 3
    SYMBOL_CALC_MODE_CFDLEVERAGE = 4
    SYMBOL_CALC_MODE_FOREX_NO_LEVERAGE = 5
    SYMBOL_CALC_MODE_EXCH_STOCKS = 32
    # Zeitrahmen
    TIMEFRAME_M1 = 1
    TIMEFRAME_M5 = 5
    TIMEFRAME_M15 = 15
    TIMEFRAME_M30 = 30
    TIMEFRAME_H1 = 16385
    TIMEFRAME_H4 = 16388
    TIMEFRAME_D1 = 16408

    BUY_TYPES = (ORDER_TYPE_BUY_LIMIT, ORDER_TYPE_BUY_STOP)
    SELL_TYPES = (ORDER_TYPE_SELL_LIMIT, ORDER_TYPE_SELL_STOP)

    def __init__(self):
        self.symbols: dict[str, SymbolInfo] = {}
        self.ticks: dict[str, Tick] = {}
        self.orders: list[Order] = []
        self.positions: list[Position] = []
        self.terminal = TerminalInfo()
        self.account = AccountInfo()
        self.sent: list[dict] = []
        self.checked: list[dict] = []
        self.closed_candles: dict[tuple[str, int], float] = {}
        self.rates: dict[tuple[str, int], list[dict]] = {}
        self.shutdown_called = False
        self.initialize_calls = 0
        self.login_calls = 0
        self._tickets = itertools.count(1000)
        self._rejections: list[_Rejection] = []
        self._silent_reject = 0
        self._partial_fills: list[float] = []
        self.history: dict[int, Order] = {}
        self.deals: list[Deal] = []
        self._last_error = (1, "Success")
        self.clock = time.time  # Tick-Zeit; Musterlösungen (tests/parity) setzen eine simulierte Uhr
        self.broker_offset = 0  # Sekunden Brokerzeit − UTC: set_price/set_tick_age stempeln Ticks damit wie echtes MT5

    # ------------------------------------------------------------------ Aufbau (Test-Hebel)
    def add_symbol(self, name: str, bid: float, ask: float | None = None, **info) -> SymbolInfo:
        self.symbols[name] = SymbolInfo(name=name, **info)
        self.set_price(name, bid, ask, fill=False)
        return self.symbols[name]

    def set_price(self, symbol: str, bid: float, ask: float | None = None, fill: bool = True):
        """Setzt den Kurs. Mit fill=True werden Pending Orders ausgeführt und TP/SL ausgelöst."""
        info = self.symbols[symbol]
        ask = round(bid + 10 * info.point, info.digits) if ask is None else ask
        now_msc = int((self.clock() + self.broker_offset) * 1000)
        self.ticks[symbol] = Tick(bid=bid, ask=ask, time_msc=now_msc, time=now_msc // 1000)
        if fill:
            self._fill_pending(symbol)
            self._trigger_tp_sl(symbol)

    def set_tick_age(self, symbol: str, seconds: float):
        """Letzten Tick künstlich altern lassen (Markt geschlossen / keine Ticks)."""
        self.ticks[symbol].time_msc = int((self.clock() + self.broker_offset - seconds) * 1000)
        self.ticks[symbol].time = self.ticks[symbol].time_msc // 1000

    def set_closed_candle(self, symbol: str, timeframe: int, close: float):
        self.closed_candles[(symbol, timeframe)] = close

    def set_rates(self, symbol: str, timeframe: int, bars: list[dict]):
        """bars: geschlossene Kerzen alt → neu, je {time, open, high, low, close}."""
        self.rates[(symbol, timeframe)] = [dict(b) for b in bars]

    def _forming_bar(self, symbol: str, bars: list[dict]) -> dict:
        step = bars[-1]["time"] - bars[-2]["time"] if len(bars) >= 2 else 60
        bid = self.ticks[symbol].bid
        return {"time": bars[-1]["time"] + step, "open": bid, "high": bid, "low": bid, "close": bid}

    def add_deal(self, symbol, type, entry, time, **fields) -> Deal:
        deal = Deal(next(self._tickets), symbol, type, entry, time, **fields)
        self.deals.append(deal)
        return deal

    def add_order(self, symbol, type, price, volume=0.01, tp=0.0, sl=0.0, magic=0, comment="") -> Order:
        order = Order(next(self._tickets), symbol, type, price, volume, tp, sl, magic, comment)
        self.orders.append(order)
        return order

    def add_position(self, symbol, type, price, volume=0.01, tp=0.0, sl=0.0, magic=0, profit=0.0,
                     order_volume: float | None = None) -> Position:
        """Offene Position samt eröffnender Order in der Historie. order_volume > volume =
        die Order wurde nur teilweise gefüllt (Rest verfallen)."""
        pos = Position(next(self._tickets), symbol, type, price, volume, tp, sl, magic, profit)
        order_type = self.ORDER_TYPE_BUY if type == self.POSITION_TYPE_BUY else self.ORDER_TYPE_SELL
        self.history[pos.identifier] = Order(pos.identifier, symbol, order_type, price,
                                             order_volume if order_volume is not None else volume,
                                             tp, sl, magic, volume_current=0.0, state=self.ORDER_STATE_FILLED)
        self.positions.append(pos)
        return pos

    def partial_fill_next(self, volume: float, times: int = 1):
        """Die nächsten `times` Füllungen von Pending Orders nur mit `volume` (Rest verfällt)."""
        self._partial_fills.extend([volume] * times)

    def reject(self, retcode: int, times: int = 1):
        """Die nächsten `times` order_check-Aufrufe liefern `retcode` statt 0."""
        self._rejections.append(_Rejection(retcode, times))

    def silent_reject_next(self, times: int = 1):
        self._silent_reject += times

    def remove_externally(self, tickets=None, state: int | None = None) -> list[Order]:
        """Löscht Pending Orders (alle Robot-Orders oder `tickets`) an order_send vorbei – wie ein
        Broker/Dealer oder ein anderes Terminal am selben Konto. Historie-Status: `state`
        (Standard ORDER_STATE_CANCELED)."""
        wanted = set(tickets) if tickets is not None else {o.ticket for o in self.robot_orders()}
        removed = [o for o in self.orders if o.ticket in wanted]
        self.orders = [o for o in self.orders if o.ticket not in wanted]
        for o in removed:
            o.state = self.ORDER_STATE_CANCELED if state is None else state
            self.history[o.ticket] = o
        return removed

    # Abfragen für Assertions
    def robot_orders(self, magic: int | None = None) -> list[Order]:
        return [o for o in self.orders if 200000 <= o.magic < 201000 and (magic is None or o.magic == magic)]

    def robot_positions(self, magic: int | None = None) -> list[Position]:
        return [p for p in self.positions if 200000 <= p.magic < 201000 and (magic is None or p.magic == magic)]

    # ------------------------------------------------------------------ MT5-API
    def initialize(self, **kwargs):
        self.initialize_calls += 1
        return self.terminal.connected

    def login(self, login, password=None, server=None):
        self.login_calls += 1
        return self.terminal.connected

    def shutdown(self):
        self.shutdown_called = True

    def last_error(self):
        return self._last_error

    def terminal_info(self):
        return self.terminal if self.terminal.connected else None

    def account_info(self):
        return self.account

    def order_calc_margin(self, action, symbol, volume, price):
        """Vereinfacht wie CFD: Preis * Volumen * Kontraktgröße / Hebel (None = Berechnung nicht möglich)."""
        info = self.symbols.get(symbol)
        if info is None or getattr(self, "margin_calc_fails", False):
            return None
        return price * volume * info.trade_contract_size / max(self.account.leverage, 1)

    def order_calc_profit(self, action, symbol, volume, price_open, price_close):
        """Kontraktgröße × Preisdifferenz in Kontowährung, auf Cent gerundet; None = nicht berechenbar."""
        info = self.symbols.get(symbol)
        if info is None or getattr(self, "profit_calc_fails", False):
            return None
        diff = price_close - price_open if action == self.ORDER_TYPE_BUY else price_open - price_close
        profit = diff * volume * info.trade_contract_size
        if info.currency_profit != self.account.currency:
            if info.currency_base != self.account.currency:
                return None
            profit /= price_close
        return round(profit, 2)

    def symbol_select(self, symbol, enable=True):
        return symbol in self.symbols

    def symbol_info(self, symbol):
        return self.symbols.get(symbol)

    def symbols_get(self):
        return list(self.symbols.values())

    def symbol_info_tick(self, symbol):
        return self.ticks.get(symbol)

    def orders_get(self, ticket=None, symbol=None):
        items = [o for o in self.orders if (ticket is None or o.ticket == ticket) and (symbol is None or o.symbol == symbol)]
        return tuple(items)

    def positions_get(self, ticket=None, symbol=None):
        items = [p for p in self.positions if (ticket is None or p.ticket == ticket) and (symbol is None or p.symbol == symbol)]
        return tuple(items)

    # BKT-24: In welcher Zeit filtert history_orders_get den Bereich? Die MT5-Dokumentation sagt es nicht;
    # Tests prüfen beide Lesarten ("setup" = time_setup, "done" = time_done).
    history_range_by = "setup"
    history_orders_calls: list

    def history_orders_get(self, date_from=None, date_to=None, group=None, ticket=None, position=None):
        if not hasattr(self, "history_orders_calls"):
            self.history_orders_calls = []
        self.history_orders_calls.append((date_from, date_to, ticket, position))
        if date_from is not None and date_to is not None:
            key = "time_done" if self.history_range_by == "done" else "time_setup"
            return tuple(o for o in self.history.values() if int(date_from) <= getattr(o, key) <= int(date_to))
        if ticket is not None:
            order = self.history.get(ticket)
            return (order,) if order else ()
        if position is not None:
            return tuple(o for t, o in self.history.items() if t == position)
        return tuple(self.history.values())

    def history_deals_get(self, date_from=None, date_to=None, group=None, ticket=None, position=None):
        items = [
            d for d in self.deals
            if (date_from is None or d.time >= int(date_from)) and (date_to is None or d.time <= int(date_to))
            and (ticket is None or d.ticket == ticket) and (position is None or d.position_id == position)
        ]
        return tuple(items)

    def copy_rates_range(self, symbol, timeframe, date_from, date_to):
        bars = self.rates.get((symbol, timeframe)) or []
        found = [dict(b) for b in bars if int(date_from) <= b["time"] <= int(date_to)]
        return found or None

    COPY_TICKS_ALL = -1

    def set_tick_history(self, symbol, rows):
        """rows: dicts mit time_msc/bid/ask/flags (Test-Hebel für copy_ticks_range)."""
        self.tick_history = getattr(self, "tick_history", {})
        self.tick_history[symbol] = [dict(r) for r in rows]

    def copy_ticks_range(self, symbol, date_from, date_to, flags):
        """Wie MT5: Ticks mit date_from <= Sekunde <= date_to, alt → neu; None ohne Treffer."""
        rows = getattr(self, "tick_history", {}).get(symbol) or []
        found = [dict(r) for r in rows if int(date_from) * 1000 <= r["time_msc"] <= int(date_to) * 1000 + 999]
        return found or None

    COPY_TICKS_INFO = 1
    TICK_FLAG_BID = 2
    TICK_FLAG_ASK = 4

    def copy_ticks_from(self, symbol, date_from, count, flags):
        """Wie MT5: die ersten `count` Ticks ab date_from (Sekunde), alt → neu; None ohne Treffer."""
        rows = getattr(self, "tick_history", {}).get(symbol) or []
        found = [dict(r, time=r["time_msc"] // 1000) for r in rows if r["time_msc"] >= int(date_from) * 1000]
        return found[:count] or None

    def copy_rates_from(self, symbol, timeframe, date_from, count):
        """Wie MT5: `count` Kerzen bis einschließlich date_from (Brokerzeit), alt → neu."""
        bars = [dict(b) for b in self.rates.get((symbol, timeframe)) or [] if b["time"] <= int(date_from)]
        return bars[-count:] or None

    def copy_rates_from_pos(self, symbol, timeframe, start_pos, count):
        bars = self.rates.get((symbol, timeframe))
        if bars:
            # Wie MT5: Position 0 = laufende Kerze, Ergebnis alt → neu
            full = bars + [self._forming_bar(symbol, bars)]
            end = len(full) - start_pos
            if end <= 0:
                return None
            return [dict(b) for b in full[max(0, end - count) : end]]
        close = self.closed_candles.get((symbol, timeframe))
        if close is None:
            return None
        return [{"close": close}]

    def order_check(self, request):
        self.checked.append(dict(request))
        if self._rejections:
            rej = self._rejections[0]
            rej.remaining -= 1
            if rej.remaining <= 0:
                self._rejections.pop(0)
            return Result(retcode=rej.retcode, comment="rejected by FakeMT5")
        return Result(retcode=0)

    def order_send(self, request):
        self.sent.append(dict(request))
        action = request.get("action")

        if action == self.TRADE_ACTION_PENDING:
            if self._silent_reject:
                self._silent_reject -= 1
                return Result(retcode=self.TRADE_RETCODE_DONE, order=next(self._tickets))
            order = self.add_order(
                request["symbol"], request["type"], request["price"], request["volume"],
                request.get("tp", 0.0), request.get("sl", 0.0), request.get("magic", 0), request.get("comment", ""),
            )
            return Result(retcode=self.TRADE_RETCODE_DONE, order=order.ticket)

        if action == self.TRADE_ACTION_REMOVE:
            removed = [o for o in self.orders if o.ticket == request["order"]]
            self.orders = [o for o in self.orders if o.ticket != request["order"]]
            for o in removed:
                o.state = self.ORDER_STATE_CANCELED
                self.history[o.ticket] = o
            return Result(retcode=self.TRADE_RETCODE_DONE if removed else 10013)

        if action == self.TRADE_ACTION_MODIFY:
            for o in self.orders:
                if o.ticket == request["order"]:
                    o.price_open = request.get("price", o.price_open)
                    o.sl, o.tp = request.get("sl", 0.0), request.get("tp", 0.0)
                    return Result(retcode=self.TRADE_RETCODE_DONE)
            return Result(retcode=10013)

        if action == self.TRADE_ACTION_SLTP:
            for p in self.positions:
                if p.ticket == request["position"]:
                    p.tp, p.sl = request.get("tp", 0.0), request.get("sl", 0.0)
                    return Result(retcode=self.TRADE_RETCODE_DONE)
            return Result(retcode=10013)

        if action == self.TRADE_ACTION_DEAL:
            if "position" in request:  # Position schließen
                self.positions = [p for p in self.positions if p.ticket != request["position"]]
                return Result(retcode=self.TRADE_RETCODE_DONE)
            pos_type = self.POSITION_TYPE_BUY if request["type"] == self.ORDER_TYPE_BUY else self.POSITION_TYPE_SELL
            pos = self.add_position(request["symbol"], pos_type, request["price"], request["volume"],
                                    request.get("tp", 0.0), request.get("sl", 0.0), request.get("magic", 0))
            return Result(retcode=self.TRADE_RETCODE_DONE, order=pos.ticket)

        return Result(retcode=10013, comment="unsupported action")

    # ------------------------------------------------------------------ Markt-Simulation
    def _fill_pending(self, symbol):
        tick = self.ticks[symbol]
        still_open = []
        for o in self.orders:
            if o.symbol != symbol:
                still_open.append(o)
                continue
            filled = (
                (o.type == self.ORDER_TYPE_BUY_LIMIT and tick.ask <= o.price_open)
                or (o.type == self.ORDER_TYPE_BUY_STOP and tick.ask >= o.price_open)
                or (o.type == self.ORDER_TYPE_SELL_LIMIT and tick.bid >= o.price_open)
                or (o.type == self.ORDER_TYPE_SELL_STOP and tick.bid <= o.price_open)
            )
            if filled:
                pos_type = self.POSITION_TYPE_BUY if o.type in self.BUY_TYPES else self.POSITION_TYPE_SELL
                volume = o.volume_current
                if self._partial_fills:
                    volume = min(volume, self._partial_fills.pop(0))
                self.positions.append(Position(o.ticket, o.symbol, pos_type, o.price_open, volume,
                                               o.tp, o.sl, o.magic, 0.0, o.comment))
                o.volume_current = 0.0
                o.state = self.ORDER_STATE_FILLED
                self.history[o.ticket] = o
            else:
                still_open.append(o)
        self.orders = still_open

    def _trigger_tp_sl(self, symbol):
        tick = self.ticks[symbol]
        remaining = []
        for p in self.positions:
            if p.symbol == symbol:
                if p.type == self.POSITION_TYPE_BUY and ((p.tp and tick.bid >= p.tp) or (p.sl and tick.bid <= p.sl)):
                    continue
                if p.type == self.POSITION_TYPE_SELL and ((p.tp and tick.ask <= p.tp) or (p.sl and tick.ask >= p.sl)):
                    continue
            remaining.append(p)
        self.positions = remaining
