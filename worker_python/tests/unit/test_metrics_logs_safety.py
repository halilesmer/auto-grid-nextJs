"""MET-03 WS-Metriken (Fallback) · MET-04 Bot-Telemetrie · LOG-05 Robot-Log
ACC-08 LIVE/DEMO-Sicherheitsprüfung · SET-04 Werte bereinigen."""
import json
import os
import time

import pytest

from src.core.grid_metrics import calculate_live_metrics
from src.utils.config import sanitize_settings
from src.utils.mt5_errors import verify_account_environment
from src.utils.trade_utils import TradeState
from tests.fakes.fake_mt5 import AccountInfo
from tests.helpers import MAGIC_ZONE_1


# --------------------------------------------------------------------------- MET-04
@pytest.mark.feature("MET-04")
def test_telemetrie_zaehlt_nur_robot_orders_und_positionen(fake_mt5):
    m = fake_mt5
    m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, magic=MAGIC_ZONE_1, profit=-1.25)
    m.add_position("USOUSD", m.POSITION_TYPE_SELL, 97.2, magic=200002, profit=0.5)
    m.add_position("USOUSD", m.POSITION_TYPE_BUY, 95.0, magic=0, profit=-99)  # manuell
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.8, magic=MAGIC_ZONE_1)
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 94.0, magic=0)

    metrics = calculate_live_metrics(m, {"USOUSD"}, connection_lost=False, remote_paused=True)

    assert metrics["open_positions"] == 2
    assert metrics["profit"] == -0.75
    assert metrics["pending_orders"] == 1
    assert metrics["current_price"] == 97.0
    assert metrics["symbol_prices"] == {"USOUSD": 97.0}
    assert metrics["mt5_connected"] and metrics["market_open"] and metrics["remote_paused"]
    assert metrics["algo_trading_error"] is False and metrics["order_rejected_alarm"] is False


@pytest.mark.feature("ANA-06")
def test_telemetrie_listet_robot_positionen_und_orders(fake_mt5, monkeypatch):
    m = fake_mt5
    m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, volume=0.02, tp=97.4, magic=MAGIC_ZONE_1, profit=-1.25)
    m.add_position("USOUSD", m.POSITION_TYPE_BUY, 95.0, magic=0)  # manuell: nicht gelistet
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.8, sl=96.0, magic=MAGIC_ZONE_1)

    metrics = calculate_live_metrics(m, {"USOUSD"}, connection_lost=False, remote_paused=False)

    [pos] = metrics["positions"]
    assert (pos["magic"], pos["type"], pos["price_open"], pos["volume"], pos["tp"], pos["profit"]) == (
        MAGIC_ZONE_1, m.POSITION_TYPE_BUY, 96.9, 0.02, 97.4, -1.25)
    [order] = metrics["orders"]
    assert (order["magic"], order["type"], order["price_open"], order["sl"]) == (
        MAGIC_ZONE_1, m.ORDER_TYPE_BUY_LIMIT, 96.8, 96.0)
    # Höchstens MAX_LISTED, die Zähler bleiben vollständig
    monkeypatch.setattr("src.core.grid_metrics.MAX_LISTED", 0)
    metrics = calculate_live_metrics(m, {"USOUSD"}, connection_lost=False, remote_paused=False)
    assert metrics["positions"] == [] and metrics["open_positions"] == 1


@pytest.mark.feature("ANA-06")
def test_ohne_positionen_leere_listen(fake_mt5):
    metrics = calculate_live_metrics(fake_mt5, {"USOUSD"}, False, False)
    assert metrics["positions"] == [] and metrics["orders"] == []


@pytest.mark.feature("MET-04")
def test_alarme_in_der_telemetrie(fake_mt5):
    fake_mt5.terminal.trade_allowed = False
    TradeState.last_error_message = "Reddedildi: 10006"
    metrics = calculate_live_metrics(fake_mt5, {"USOUSD"}, connection_lost=True, remote_paused=False)
    assert metrics["algo_trading_error"] is True
    assert metrics["order_rejected_alarm"] is True and metrics["last_error"] == "Reddedildi: 10006"
    assert metrics["connection_lost"] is True


@pytest.mark.feature("MET-04")
def test_zonen_zustaende_der_engine_werden_exportiert(fake_mt5):
    metrics = calculate_live_metrics(fake_mt5, {"USOUSD"}, False, False, {0: "AUTO_CLEAR", 2: "START"})
    assert metrics["zone_states"] == {"0": "AUTO_CLEAR", "2": "START"}
    assert calculate_live_metrics(fake_mt5, {"USOUSD"}, False, False)["zone_states"] == {}


@pytest.mark.feature("MET-04")
def test_marktstatus_pro_zone(fake_mt5):
    zones = [{"symbol": "USOUSD"}, {"symbol": "usousd "}, {"symbol": ""}, {"symbol": "NOSUCH"}]
    metrics = calculate_live_metrics(fake_mt5, {"USOUSD"}, False, False, zones=zones)
    assert metrics["zone_market_open"] == {"0": True, "1": True, "2": False, "3": False}
    assert calculate_live_metrics(fake_mt5, {"USOUSD"}, False, False)["zone_market_open"] == {}
    fake_mt5.terminal.connected = False
    metrics = calculate_live_metrics(fake_mt5, {"USOUSD"}, False, False, zones=zones)
    assert not any(metrics["zone_market_open"].values())


@pytest.mark.feature("MET-04")
def test_ohne_terminal_nicht_verbunden(fake_mt5):
    fake_mt5.terminal.connected = False
    metrics = calculate_live_metrics(fake_mt5, {"USOUSD"}, False, False)
    assert (metrics["mt5_connected"], metrics["market_open"]) == (False, False)
    assert calculate_live_metrics(None, set(), False, False)["mt5_connected"] is False


# --------------------------------------------------------------------------- MET-03
@pytest.mark.feature("MET-03")
def test_ws_fallback_liest_frische_bot_metriken(monkeypatch, tmp_path):
    import src.api.ws_server as ws

    path = tmp_path / "met.json"
    path.write_text(json.dumps({"current_price": 97.199, "profit": -25.68, "open_positions": 14,
                                "pending_orders": 5, "market_open": True, "mt5_connected": True}))
    monkeypatch.setattr(ws, "get_metrics_path", lambda acc: str(path))
    monkeypatch.setattr(ws, "is_bot_running", lambda acc: True)

    payload = ws.read_bot_metrics("1001", "USOUSD")
    assert payload["symbol"] == "USOUSD" and payload["price"] == 97.199
    assert payload["open_positions"] == 14 and "rsi" not in payload

    monkeypatch.setattr(ws, "is_bot_running", lambda acc: False)
    assert ws.read_bot_metrics("1001") is None
    monkeypatch.setattr(ws, "is_bot_running", lambda acc: True)
    old = time.time() - 120
    os.utime(path, (old, old))
    assert ws.read_bot_metrics("1001") is None


@pytest.mark.feature("MET-03")
def test_ws_fallback_preis_gehoert_zum_gemeldeten_symbol(monkeypatch, tmp_path):
    """Der Bot schreibt current_price des alphabetisch ersten Symbols: der Stream darf ihn nicht
    unter dem Symbol einer anderen Zone senden (der Analyse-Chart würde sonst die Live-Kerze verfälschen)."""
    import src.api.ws_server as ws

    path = tmp_path / "met.json"
    path.write_text(json.dumps({"current_price": 1.1242, "symbol_prices": {"EURUSD": 1.1242, "USOUSD": 95.98},
                                "mt5_connected": True}))
    monkeypatch.setattr(ws, "get_metrics_path", lambda acc: str(path))
    monkeypatch.setattr(ws, "is_bot_running", lambda acc: True)

    assert (ws.read_bot_metrics("1001", "USOUSD")["symbol"], ws.read_bot_metrics("1001", "USOUSD")["price"]) == ("USOUSD", 95.98)
    # Unbekanntes oder leeres Symbol: das Symbol, zu dem der Preis gehört
    payload = ws.read_bot_metrics("1001", "")
    assert (payload["symbol"], payload["price"]) == ("EURUSD", 1.1242)


@pytest.mark.feature("MET-03")
def test_stream_symbol_auch_aus_settings_ohne_motorname(tmp_path):
    import src.api.ws_server as ws

    (tmp_path / "configs").mkdir(exist_ok=True)
    (tmp_path / "configs" / "settings_1001.json").write_text(json.dumps({"ZONES": [{"symbol": "usousd"}]}))
    (tmp_path / "configs" / "settings_1001_Other.json").write_text(json.dumps({"ZONES": [{"symbol": "XAUUSD"}]}))
    assert ws.first_zone_symbol(str(tmp_path), "1001") == "usousd"


# --------------------------------------------------------------------------- LOG-05
@pytest.mark.feature("LOG-05")
def test_log_message_schreibt_jede_zeile_genau_einmal(robot_log, capsys):
    from src.core.grid_helpers import log_message

    for i in range(20):
        log_message(f"Meldung {i}")
    lines = [line for line in robot_log() if "Meldung" in line]
    assert len(lines) == 20 and len(set(lines)) == 20
    assert capsys.readouterr().out == ""  # kein zweiter Weg über stdout (Bot-Prozess: stdout = Log-Datei)


# --------------------------------------------------------------------------- LOG-07
@pytest.mark.feature("LOG-07")
def test_bolgen_loglari_tragen_zonen_id(robot_log):
    from src.core.grid_helpers import log_message, zone_log_context

    log_message("ohne Zone")
    log_message("explizit", zone_id="z-a")
    with zone_log_context("z-b"):
        log_message("im Kontext")
    log_message("danach")
    lines = robot_log()
    assert any(ln.endswith("[INFO] ohne Zone") for ln in lines)
    assert any(ln.endswith("[INFO] [Z:z-a] explizit") for ln in lines)
    assert any(ln.endswith("[INFO] [Z:z-b] im Kontext") for ln in lines)
    assert any(ln.endswith("[INFO] danach") for ln in lines)


@pytest.mark.feature("LOG-07")
def test_bolgen_handler_etikettiert_seine_loglari(robot_log, fake_mt5):
    from src.core.grid_execution.handler import handle_sliding_grid

    zone = {"id": "zone-42", "symbol": "USOUSD", "min_price": 100, "max_price": 90}  # ungültig → Fehlerlog
    assert handle_sliding_grid(fake_mt5, zone, 0, [], [], {}, {}, {}, 95.0) is False
    assert any("[Z:zone-42]" in ln and "Zone 1: min_price" in ln for ln in robot_log())


# --------------------------------------------------------------------------- ACC-08
@pytest.mark.feature("ACC-08")
@pytest.mark.parametrize(
    "env_type, mt5_mode, ok",
    [
        ("LIVE", "DEMO", False),
        ("DEMO", "REAL", False),
        ("TEST", "REAL", False),
        ("DEMO", "DEMO", True),
        ("LIVE", "REAL", True),
    ],
)
def test_live_demo_sicherheitspruefung(fake_mt5, env_type, mt5_mode, ok):
    mode = fake_mt5.ACCOUNT_TRADE_MODE_DEMO if mt5_mode == "DEMO" else fake_mt5.ACCOUNT_TRADE_MODE_REAL
    valid, msg = verify_account_environment({"env_type": env_type}, AccountInfo(trade_mode=mode), fake_mt5)
    assert valid is ok
    assert (msg is None) is ok


# --------------------------------------------------------------------------- SET-04
@pytest.mark.feature("SET-04")
def test_fliesskomma_rauschen_wird_gerundet():
    raw = {
        "LOOP_INTERVAL_SECONDS": 1.00000001,
        "ZONES": [{"lot_size": 0.0100000001, "grid_step": 0.30000000000000004, "take_profit": 0.105,
                   "symbol": "USOUSD", "levels_below": 5}],
    }
    clean = sanitize_settings(raw)
    assert clean["LOOP_INTERVAL_SECONDS"] == 1.0
    zone = clean["ZONES"][0]
    assert (zone["lot_size"], zone["grid_step"], zone["take_profit"]) == (0.01, 0.3, 0.105)
    assert zone["symbol"] == "USOUSD" and zone["levels_below"] == 5


@pytest.mark.feature("ENG-29")
def test_orders_entfernter_setups_werden_gemeldet(fake_mt5):
    legacy = fake_mt5.add_order("USOUSD", fake_mt5.ORDER_TYPE_BUY_STOP, 98.0, magic=200001,
                                comment="AutoGrid_Z1_F2U1700000000")
    fake_mt5.add_order("USOUSD", fake_mt5.ORDER_TYPE_BUY_STOP, 97.6, magic=200001, comment="AutoGrid_Z1_FU1700000000")
    metrics = calculate_live_metrics(fake_mt5, {"USOUSD"}, False, False)
    assert [o["ticket"] for o in metrics["legacy_setup_orders"]] == [legacy.ticket]
    assert metrics["legacy_setup_orders"][0]["price_open"] == 98.0
    assert len(metrics["orders"]) == 2


@pytest.mark.feature("ENG-34")
def test_marj_werte_in_der_telemetrie(fake_mt5):
    fake_mt5.account = AccountInfo(margin=120.5, margin_free=9879.5, margin_level=8300.0)
    m = calculate_live_metrics(fake_mt5, ["EURUSD"], False, False)
    assert (m["margin"], m["margin_free"], m["margin_level"]) == (120.5, 9879.5, 8300.0)
