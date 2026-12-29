"""ANA-13 GET /market/{id}/time-check: Brokerzeit ↔ VPS-UTC, letzte M1-Kerzen, letzter Deal,
Kontomodell und Symbolart – nur lesend, nur Admin, ohne erneuten MT5-Login.

MT5 ist FakeMT5; die Verbindung selbst ist ersetzt (sie ist in test_mt5_connect.py getestet).
Zeiten sind wie bei MT5 „Brokerzeit“: Sekunden, um den Broker-Abstand gegenüber UTC verschoben.
"""
import json
import secrets
import threading
import time

import pytest

import src.utils.market_db as market_db
import src.utils.mt5_connection as mc
import src.utils.mt5_market as mm
from tests.api.conftest import account
from tests.conftest import TEST_ACCOUNT_ID
from tests.fakes.fake_mt5 import FakeMT5

SYMBOL = "XAUUSD"
OFFSET = 3 * 3600  # Broker = UTC+3 (Sommerzeit vieler Broker)
URL = f"/api/market/{TEST_ACCOUNT_ID}/time-check"


@pytest.fixture
def broker(client, seed_accounts, monkeypatch):
    """Fake-Terminal im Testkonto; Tick 20 s alt, drei M1-Kerzen, Deals inkl. Einzahlung."""
    seed_accounts(account())
    fake = FakeMT5()
    fake.account.login = int(TEST_ACCOUNT_ID)
    fake.add_symbol(SYMBOL, 2650.0, digits=2, point=0.01, trade_calc_mode=2, swap_rollover3days=5)
    now_broker = int(time.time()) + OFFSET
    fake.ticks[SYMBOL].time = now_broker - 20
    fake.ticks[SYMBOL].time_msc = (now_broker - 20) * 1000
    minute = now_broker // 60 * 60
    fake.set_rates(
        SYMBOL,
        fake.TIMEFRAME_M1,
        [{"time": minute - 60 * i, "open": 1, "high": 2, "low": 0.5, "close": 1.5} for i in range(5, -1, -1)],
    )
    entry = fake.add_deal(SYMBOL, 0, 0, now_broker - 3600, volume=0.1, price=2640.0, magic=200001)
    fake.add_deal(SYMBOL, 1, 1, now_broker - 600, volume=0.1, price=2650.0, profit=10.0,
                  commission=-0.7, magic=200001, position_id=entry.ticket)
    fake.add_deal("", 2, 0, now_broker - 60, profit=500.0)  # Einzahlung (BALANCE) ist kein Trade

    calls = []

    def fake_connect(account_config, timeout=60, allow_restart=True, data_query=False):
        calls.append({"timeout": timeout, "allow_restart": allow_restart, "data_query": data_query})
        return True, False, None

    monkeypatch.setattr(mc, "mt5", fake, raising=False)
    monkeypatch.setattr(mc, "connect_to_mt5_with_timeout", fake_connect)
    fake.connect_calls = calls
    return fake


@pytest.mark.feature("ANA-13")
def test_zeitcheck_liefert_brokerzeit_kerzen_deal_und_modell(client, broker):
    res = client.get(URL, params={"symbol": SYMBOL})
    assert res.status_code == 200, res.text
    body = res.json()

    # Verbunden nur lesend: kurz, ohne Terminal-Neustart, ohne erneuten Login
    assert broker.connect_calls == [{"timeout": 15, "allow_restart": False, "data_query": True}]

    assert body["broker_offset"]["offset_sec"] == OFFSET
    assert body["broker_offset"]["offset_hours"] == 3
    assert body["broker_offset"]["reliable"] is True
    assert body["tick"]["time"] == broker.ticks[SYMBOL].time

    times = [b["time"] for b in body["rates_m1"]]
    assert len(times) == 3 and times == sorted(times)
    assert times[-1] == broker.rates[(SYMBOL, broker.TIMEFRAME_M1)][-1]["time"]

    deal = body["last_deal"]
    assert deal["type"] == 1 and deal["entry"] == 1 and deal["profit"] == 10.0
    assert deal["time_msc_matches_time"] is True
    assert body["deals_in_lookback"] == 3
    assert body["deals_lookback_days"] == 7
    assert body["errors"] == []

    assert body["account"]["margin_mode_name"] == "hedging"
    assert body["symbol_info"]["trade_calc_mode_name"] == "cfd"
    assert body["symbol_info"]["swap_rollover3days_name"] == "friday"
    assert body["symbol_info"]["trade_stops_level"] == 0  # BKT-04: gemeinsame Kostenfeld-Liste
    assert body["backtest_support"] == {"account_hedging": True, "calc_mode_supported": True}


@pytest.mark.feature("ANA-13")
def test_alter_tick_am_wochenende_ist_kein_verlaesslicher_abstand(client, broker):
    broker.ticks[SYMBOL].time -= 2 * 86400 + 7 * 60  # letzter Tick Freitagabend

    body = client.get(URL, params={"symbol": SYMBOL}).json()

    assert body["broker_offset"]["reliable"] is False


@pytest.mark.feature("ANA-13")
def test_abstand_aus_dem_frischesten_tick_der_marktuebersicht(client, broker):
    """Gold ruht (Wochenende), BTCUSD handelt rund um die Uhr: der Abstand kommt von BTCUSD."""
    broker.ticks[SYMBOL].time -= 2 * 86400 + 7 * 60
    broker.add_symbol("BTCUSD", 64000.0)
    broker.ticks["BTCUSD"].time = int(time.time()) + OFFSET - 2
    broker.add_symbol("HIDDEN", 1.0, visible=False)
    broker.ticks["HIDDEN"].time = int(time.time()) + OFFSET + 999  # nicht in der Marktübersicht

    offset = client.get(URL, params={"symbol": SYMBOL}).json()["broker_offset"]

    assert offset["source_symbol"] == "BTCUSD"
    assert offset["offset_sec"] == OFFSET and offset["reliable"] is True


@pytest.mark.feature("ANA-13")
def test_frischer_tick_der_zone_ohne_suche_in_der_marktuebersicht(client, broker, monkeypatch):
    """symbols_get() liefert alle Symbole des Servers: bei offenem Markt wird nicht gesucht."""
    monkeypatch.setattr(broker, "symbols_get", lambda: pytest.fail("Marktübersicht durchsucht"))

    offset = client.get(URL, params={"symbol": SYMBOL}).json()["broker_offset"]

    assert offset["source_symbol"] == SYMBOL and offset["reliable"] is True


@pytest.mark.feature("ANA-13")
def test_kerzen_als_numpy_array_wie_im_echten_paket(client, broker, monkeypatch):
    np = pytest.importorskip("numpy")
    dtype = [("time", "<i8"), ("open", "<f8"), ("high", "<f8"), ("low", "<f8"), ("close", "<f8"),
             ("tick_volume", "<u8"), ("spread", "<i4"), ("real_volume", "<u8")]
    bars = np.array([(1_700_000_000 + 60 * i, 1.0, 2.0, 0.5, 1.5, 7, 3, 0) for i in range(5)], dtype=dtype)
    monkeypatch.setattr(broker, "copy_rates_range", lambda *a: bars)

    body = client.get(URL, params={"symbol": SYMBOL}).json()

    assert body["rates_m1"][-1] == {"time": 1_700_000_240, "open": 1.0, "high": 2.0, "low": 0.5,
                                    "close": 1.5, "tick_volume": 7, "spread": 3}


@pytest.mark.feature("ANA-13")
def test_mt5_fehler_bei_abfragen_werden_gemeldet(client, broker, monkeypatch):
    """None von MT5 ist ein Fehler, kein leeres Konto: der Grund steht in errors."""
    monkeypatch.setattr(broker, "copy_rates_range", lambda *a: None)
    monkeypatch.setattr(broker, "history_deals_get", lambda *a, **k: None)
    broker._last_error = (-10004, "No IPC connection")

    body = client.get(URL, params={"symbol": SYMBOL}).json()

    assert body["rates_m1"] == [] and body["last_deal"] is None
    assert len(body["errors"]) == 2 and all("-10004" in e for e in body["errors"])


@pytest.mark.feature("ANA-13")
def test_leeres_ergebnis_ohne_mt5_fehler_ist_kein_fehler(client, broker, monkeypatch):
    monkeypatch.setattr(broker, "copy_rates_range", lambda *a: None)  # Feiertag: keine Kerzen
    monkeypatch.setattr(broker, "history_deals_get", lambda *a, **k: None)

    body = client.get(URL, params={"symbol": SYMBOL}).json()

    assert body["errors"] == []
    assert body["rates_m1"] == [] and body["last_deal"] is None
    assert body["deals_lookback_days"] == 90


@pytest.mark.feature("ANA-13")
def test_aelterer_letzter_trade_wird_im_langen_fenster_gefunden(client, broker):
    broker.deals = [d for d in broker.deals if d.type == 2]  # nur die Einzahlung ist jung
    broker.add_deal(SYMBOL, 0, 0, int(time.time()) + OFFSET - 30 * 86400, volume=0.1, price=2500.0)

    body = client.get(URL, params={"symbol": SYMBOL}).json()

    assert body["deals_lookback_days"] == 90
    assert body["last_deal"]["price"] == 2500.0


@pytest.mark.feature("ANA-13")
@pytest.mark.parametrize(
    "margin_mode, calc_mode, expected",
    [
        (0, 0, {"account_hedging": False, "calc_mode_supported": True}),  # Netting-Konto
        (2, 32, {"account_hedging": True, "calc_mode_supported": False}),  # Börsenaktie
    ],
)
def test_backtest_unterstuetzung_wird_gemeldet(client, broker, margin_mode, calc_mode, expected):
    broker.account.margin_mode = margin_mode
    broker.symbols[SYMBOL].trade_calc_mode = calc_mode

    body = client.get(URL, params={"symbol": SYMBOL}).json()

    assert body["backtest_support"] == expected


@pytest.mark.feature("ANA-13")
def test_ohne_symbol_gilt_das_symbol_der_ersten_zone(client, broker, worker_dir):
    (worker_dir / "configs" / f"settings_{TEST_ACCOUNT_ID}_Auto_Grid.json").write_text(
        json.dumps({"ZONES": [{"id": "z1", "symbol": SYMBOL}]}), encoding="utf-8"
    )

    res = client.get(URL)

    assert res.status_code == 200, res.text
    assert res.json()["symbol"] == SYMBOL


@pytest.mark.feature("ANA-13")
def test_ohne_symbol_und_ohne_zone_400(client, broker):
    res = client.get(URL)
    assert res.status_code == 400
    assert broker.connect_calls == []


@pytest.mark.feature("ANA-13")
def test_unbekanntes_symbol_404(client, broker):
    assert client.get(URL, params={"symbol": "NOPE"}).status_code == 404


@pytest.mark.feature("ANA-13")
def test_terminal_in_anderem_konto_wird_nicht_abgefragt(client, broker):
    broker.account.login = 4242

    res = client.get(URL, params={"symbol": SYMBOL})

    assert res.status_code == 503
    assert "[ACCOUNT]" in res.json()["detail"]


@pytest.mark.feature("ANA-13")
def test_verbindungsfehler_503_mit_grund(client, broker, monkeypatch):
    monkeypatch.setattr(mc, "connect_to_mt5_with_timeout", lambda *a, **k: (False, True, "[TIMEOUT] test"))

    res = client.get(URL, params={"symbol": SYMBOL})

    assert res.status_code == 503
    assert res.json()["detail"] == "[TIMEOUT] test"


@pytest.mark.feature("ANA-13")
def test_belegtes_konto_409_ohne_verbindung(client, broker, monkeypatch):
    import src.api.market as market

    monkeypatch.setattr(market, "is_account_busy", lambda account_id: True)

    assert client.get(URL, params={"symbol": SYMBOL}).status_code == 409
    assert broker.connect_calls == []


@pytest.mark.feature("ANA-13")
def test_wartet_nicht_endlos_auf_die_mt5_sperre(client, broker, monkeypatch):
    """Hält ein anderer Thread die MT5-Sperre, antwortet der Check nach seiner Frist mit 503."""
    monkeypatch.setattr(mm, "CONNECT_TIMEOUT_SEC", 0.2)
    holding, release = threading.Event(), threading.Event()

    def hold_lock():
        with mc._MT5_LOCK:
            holding.set()
            release.wait(5)

    t = threading.Thread(target=hold_lock)
    t.start()
    try:
        holding.wait(2)
        res = client.get(URL, params={"symbol": SYMBOL})
    finally:
        release.set()
        t.join()

    assert res.status_code == 503
    assert res.json()["detail"].startswith("[TIMEOUT]")
    assert broker.connect_calls == []


@pytest.mark.feature("ANA-13")
def test_nur_admin_und_nur_vorhandene_konten(client, broker, seed_accounts, monkeypatch):
    import src.api.auth as auth
    from src.api import users_store

    admin_key = secrets.token_urlsafe(24)  # zur Laufzeit erzeugt (Secret-Scan der Hooks)
    monkeypatch.setattr(auth, "WORKER_API_KEY", admin_key)
    owner, owner_key = users_store.create_user("Anna")
    seed_accounts(account(owner=owner["id"]))

    # Auch die Besitzerin des Kontos bekommt den Check nicht (Admin-Werkzeug)
    assert client.get(URL, params={"symbol": SYMBOL}, headers={"X-API-Key": owner_key}).status_code == 403
    assert client.get(URL, params={"symbol": SYMBOL}).status_code == 401
    assert client.get("/api/market/9999/time-check", params={"symbol": SYMBOL},
                      headers={"X-API-Key": admin_key}).status_code == 404
    assert client.get(URL, params={"symbol": SYMBOL}, headers={"X-API-Key": admin_key}).status_code == 200
    assert len(broker.connect_calls) == 1


# --------------------------------------------------------------------------- Brokeruhr (ANA-10)
CLOCK_URL = f"/api/market/{TEST_ACCOUNT_ID}/clock"


@pytest.fixture(autouse=True)
def empty_clock_cache(monkeypatch):
    import src.api.market as market

    monkeypatch.setattr(market, "_last_clock", {})
    monkeypatch.setattr(market, "_last_unsure", {})
    monkeypatch.setattr(market, "_clock_locks", {})


@pytest.mark.feature("ANA-10")
def test_uhr_liefert_brokerabstand_und_merkt_ihn_sich(client, broker):
    first = client.get(CLOCK_URL, params={"symbol": SYMBOL})
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["offset_sec"] == OFFSET and body["reliable"] is True and body["cached"] is False
    assert abs(body["server_now"] - (time.time() + OFFSET)) < 5

    again = client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()

    assert again["cached"] is True and again["offset_sec"] == OFFSET
    assert len(broker.connect_calls) == 1  # zweiter Aufruf ohne MT5


@pytest.mark.feature("ANA-10")
def test_uhr_ohne_symbol_nimmt_die_marktuebersicht(client, broker):
    body = client.get(CLOCK_URL).json()  # keine Zone gespeichert
    assert body["source_symbol"] == SYMBOL and body["reliable"] is True


@pytest.mark.feature("ANA-10")
def test_uhr_bei_geschlossenem_markt_ohne_abstand(client, broker):
    """Alter Tick: der daraus gerundete Abstand (hier „UTC−45“) wäre Unsinn → kein Abstand."""
    broker.ticks[SYMBOL].time -= 2 * 86400 + 7 * 60

    body = client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()

    assert body["reliable"] is False and body["cached"] is False
    assert body["offset_sec"] is None and body["offset_hours"] is None and body["server_now"] is None
    # Kurz danach: keine neue MT5-Verbindung
    client.get(CLOCK_URL, params={"symbol": SYMBOL})
    assert len(broker.connect_calls) == 1


@pytest.mark.feature("ANA-10")
def test_uhr_bei_geschlossenem_markt_mit_letzter_sicherer_messung(client, broker, monkeypatch):
    import src.api.market as market

    client.get(CLOCK_URL, params={"symbol": SYMBOL})
    monkeypatch.setattr(market, "CLOCK_CACHE_SEC", 0)
    broker.ticks[SYMBOL].time -= 2 * 86400 + 7 * 60

    body = client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()

    assert body["reliable"] is True and body["cached"] is True and body["offset_sec"] == OFFSET


@pytest.mark.feature("ANA-10")
def test_uhr_faellt_auf_letzte_sichere_messung_zurueck(client, broker, monkeypatch):
    import src.api.market as market

    client.get(CLOCK_URL, params={"symbol": SYMBOL})
    monkeypatch.setattr(market, "CLOCK_CACHE_SEC", 0)  # Messung abgelaufen
    monkeypatch.setattr(mc, "connect_to_mt5_with_timeout", lambda *a, **k: (False, True, "[TIMEOUT] test"))

    body = client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()

    assert body["cached"] is True and body["offset_sec"] == OFFSET and body["reliable"] is True


@pytest.mark.feature("ANA-10")
def test_uhr_ohne_messung_meldet_fehler(client, broker, monkeypatch):
    import src.api.market as market

    monkeypatch.setattr(market, "is_account_busy", lambda account_id: True)
    assert client.get(CLOCK_URL).status_code == 409
    monkeypatch.setattr(market, "is_account_busy", lambda account_id: False)
    monkeypatch.setattr(mc, "connect_to_mt5_with_timeout", lambda *a, **k: (False, True, "[TIMEOUT] test"))
    assert client.get(CLOCK_URL).status_code == 503


# 1227-A3.58: gleiche Kontonummer, anderer Server (Broker umgezogen, Demo statt Live): der alte Abstand gilt nicht weiter
OTHER_OFFSET = OFFSET - 3 * 3600


@pytest.mark.feature("ANA-10")
def test_uhr_misst_nach_einem_serverwechsel_neu(client, broker, seed_accounts):
    client.get(CLOCK_URL, params={"symbol": SYMBOL})
    seed_accounts(account(server="Neu-Demo"))
    broker.ticks[SYMBOL].time -= OFFSET - OTHER_OFFSET

    body = client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()

    assert body["cached"] is False and body["offset_sec"] == OTHER_OFFSET


@pytest.mark.feature("ANA-10")
def test_uhr_nimmt_nach_einem_serverwechsel_nicht_die_alte_messung_als_ersatz(client, broker, seed_accounts):
    client.get(CLOCK_URL, params={"symbol": SYMBOL})
    seed_accounts(account(server="Neu-Demo"))
    broker.ticks[SYMBOL].time -= 2 * 86400 + 7 * 60  # Markt zu: keine sichere Messung

    assert client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()["offset_sec"] is None


@pytest.mark.feature("ANA-10")
def test_unsichere_messung_des_alten_servers_verzoegert_die_neue_nicht(client, broker, seed_accounts):
    fresh = broker.ticks[SYMBOL].time
    broker.ticks[SYMBOL].time -= 2 * 86400 + 7 * 60
    assert client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()["offset_sec"] is None
    seed_accounts(account(server="Neu-Demo"))
    broker.ticks[SYMBOL].time = fresh

    assert client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()["offset_sec"] == OFFSET


@pytest.mark.feature("ANA-10")
def test_kerzen_und_abdeckung_nutzen_nach_einem_serverwechsel_nicht_den_alten_abstand(client, broker, seed_accounts):
    import src.api.market as market

    client.get(CLOCK_URL, params={"symbol": SYMBOL})
    assert market._clock_now(TEST_ACCOUNT_ID, "Fake-Demo")[1] == OFFSET
    assert market._clock_now(TEST_ACCOUNT_ID, "Neu-Demo") == (None, None)
    market_db.log_broker_offset("Neu-Demo", time.time() - 60, OTHER_OFFSET)
    seed_accounts(account(server="Neu-Demo"))

    body = client.get(f"/api/market/{TEST_ACCOUNT_ID}/coverage", params={"symbol": SYMBOL}).json()

    assert body["offset_sec"] == OTHER_OFFSET


DAY = 86400


@pytest.mark.feature("BKT-38")
def test_uhr_bei_geschlossenem_markt_aus_dem_protokoll(client, broker):
    """1213-A1.1.2: nach Neustart am Wochenende kommt der Abstand aus dem Protokoll, nicht „null“."""
    market_db.log_broker_offset("Fake-Demo", time.time() - 3 * DAY, OFFSET)
    broker.ticks[SYMBOL].time -= 2 * DAY + 7 * 60

    body = client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()

    # `reliable` bleibt false: Grafik und Statistik warnen wie bisher
    assert body["reliable"] is False and body["source"] == "log" and body["cached"] is True
    assert body["offset_sec"] == OFFSET and body["offset_hours"] == OFFSET / 3600
    assert abs(body["server_now"] - (time.time() + OFFSET)) < 5
    # Kurz danach ohne neue MT5-Verbindung dieselbe Antwort
    again = client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()
    assert again["offset_sec"] == OFFSET and again["source"] == "log"
    assert len(broker.connect_calls) == 1


@pytest.mark.feature("BKT-38")
def test_uhr_protokoll_hoechstens_30_tage_und_nur_eigener_server(client, broker):
    market_db.log_broker_offset("Fake-Demo", time.time() - 31 * DAY, OFFSET)
    market_db.log_broker_offset("Anderer-Server", time.time() - DAY, OFFSET)
    broker.ticks[SYMBOL].time -= 2 * DAY + 7 * 60

    body = client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()

    assert body["offset_sec"] is None and "source" not in body


@pytest.mark.feature("BKT-38")
def test_uhr_nimmt_keinen_unsinnigen_abstand_aus_dem_protokoll(client, broker):
    market_db.log_broker_offset("Fake-Demo", time.time() - DAY, -45 * 3600)
    broker.ticks[SYMBOL].time -= 2 * DAY + 7 * 60

    assert client.get(CLOCK_URL, params={"symbol": SYMBOL}).json()["offset_sec"] is None


@pytest.mark.feature("BKT-38")
def test_uhr_ohne_mt5_nimmt_das_protokoll(client, broker, monkeypatch):
    import src.api.market as market

    market_db.log_broker_offset("Fake-Demo", time.time() - DAY, OFFSET)
    monkeypatch.setattr(market, "is_account_busy", lambda account_id: True)

    res = client.get(CLOCK_URL)

    assert res.status_code == 200 and res.json()["offset_sec"] == OFFSET and res.json()["source"] == "log"


@pytest.mark.feature("ANA-10")
def test_uhr_fuer_eigene_konten_auch_ohne_admin(client, broker, seed_accounts, monkeypatch):
    import src.api.auth as auth
    from src.api import users_store

    monkeypatch.setattr(auth, "WORKER_API_KEY", secrets.token_urlsafe(24))
    owner, owner_key = users_store.create_user("Anna")
    other, other_key = users_store.create_user("Ben")
    seed_accounts(account(owner=owner["id"]))

    assert client.get(CLOCK_URL, headers={"X-API-Key": owner_key}).status_code == 200
    assert client.get(CLOCK_URL, headers={"X-API-Key": other_key}).status_code == 404
