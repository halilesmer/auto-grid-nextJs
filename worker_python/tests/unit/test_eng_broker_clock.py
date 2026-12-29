"""Broker-Uhr (1228-A8.1/A8.2): Marktprüfung und Spread-Schutz mit echtem Versatz der Brokerzeit.

Die ersten Tests stammen aus der Software-Prüfung 1227-A3 (Befunde 4, 14, 15, 41, 42).
"""
import json

import pytest

from src.core import clock
from src.core.grid_helpers import is_market_open
from src.core.state import state
from tests.helpers import make_zone

OFFSETS = [10800, -18000, 0]
SYMBOL = "USOUSD"


def guarded(**fields):
    return make_zone(spread_guard={"enabled": True, "mode": "fixed", "max_spread": 0.02, **fields})


@pytest.fixture
def now(fake_mt5):
    t = [1700000000.0]
    fake_mt5.clock = lambda: t[0]
    clock.set_clock(lambda: t[0])
    fake_mt5.set_price(SYMBOL, 97, 97.01, fill=False)
    yield t
    clock.set_clock(None)


def spread(m, zone=None):
    from src.core.spread_guard import refresh_spread_guard

    refresh_spread_guard(m, [zone or guarded()], {})
    return status()["spread"]


def status():
    return state.spread_guard.status[200001]


# --------------------------------------------------------------------------- Tests der Prüfung 1227-A3
@pytest.mark.feature("ENG-15")
def test_alter_tick_bei_brokerzeit_plus_3_ist_geschlossen(fake_mt5):
    m = fake_mt5
    tick = m.ticks[SYMBOL]
    tick.time_msc = int(m.clock() * 1000) - 600_000 + 3 * 3600 * 1000
    tick.time = tick.time_msc // 1000
    assert is_market_open(m, SYMBOL) is False


@pytest.mark.feature("ENG-15")
def test_frischer_tick_bei_brokerzeit_minus_5_ist_offen(fake_mt5):
    m = fake_mt5
    tick = m.ticks[SYMBOL]
    tick.time_msc = int(m.clock() * 1000) - 5 * 3600 * 1000
    tick.time = tick.time_msc // 1000
    assert is_market_open(m, SYMBOL) is True


@pytest.mark.feature("ENG-31")
def test_alter_wochenend_tick_lernt_keinen_versatz_0(fake_mt5, now):
    m = fake_mt5
    last = now[0] + 3 * 3600  # letzter Tick, Brokerzeit = UTC+3
    m.ticks[SYMBOL].time = int(last)
    m.ticks[SYMBOL].time_msc = int(last * 1000)
    now[0] += 600  # Neustart 10 min nach Handelsschluss
    assert spread(m) is None
    while now[0] < last + 30:
        now[0] += 30
        assert spread(m) is None
    assert state.broker_clock.offset is None
    now[0] = last + 45 * 3600  # Marktöffnung, frische Ticks
    got = []
    for _ in range(600):
        now[0] += 1
        m.set_tick_age(SYMBOL, -3 * 3600)
        got.append(spread(m))
    assert any(v is not None for v in got)
    assert state.broker_clock.offset == 10800


@pytest.mark.feature("ENG-31")
def test_zeitumstellung_erholt_sich_ohne_neustart(fake_mt5, now):
    m = fake_mt5
    for _ in range(3):
        m.set_tick_age(SYMBOL, -10800)
        spread(m)
        now[0] += 2
    assert state.spread_guard.tick_offset == 10800
    got = []
    for _ in range(3600):
        m.set_tick_age(SYMBOL, -7200)
        got.append(spread(m))
        now[0] += 1
    assert any(v is not None for v in got)


@pytest.mark.feature("ENG-31")
def test_normaler_spread_0_sperrt_nicht_dauerhaft(fake_mt5, now):
    m = fake_mt5
    zone = guarded(mode="relative", multiplier=3, bootstrap="wait")
    for _ in range(60 * 5):
        now[0] += 60
        m.set_price(SYMBOL, 97, 97, fill=False)
        spread(m, zone)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("off", [0, 10800])
def test_feste_grenze_knapp_ueber_dem_spread(fake_mt5, now, off):
    m = fake_mt5
    zone = guarded(max_spread=0.011)
    for _ in range(600):
        m.set_tick_age(SYMBOL, -off)
        spread(m, zone)
        now[0] += 1
    assert status()["blocked"] is False


# --------------------------------------------------------------------------- Uhr: Versatz lernen und neu messen
def ticks(m, now, seconds, step=3.0, zone=None, price=(97, 97.01)):
    """Frische Ticks alle `step` Sekunden; liefert die Spreads des Schutzes."""
    out = []
    for _ in range(int(seconds / step)):
        now[0] += step
        m.set_price(SYMBOL, *price, fill=False)
        out.append(spread(m, zone))
    return out


@pytest.mark.feature("ENG-15")
@pytest.mark.parametrize("off", OFFSETS)
def test_markt_schliesst_nach_180_sekunden_und_oeffnet_sofort(fake_mt5, now, off):
    m = fake_mt5
    m.broker_offset = off
    for _ in range(3):
        now[0] += 3
        m.set_price(SYMBOL, 97, 97.01, fill=False)
        assert is_market_open(m, SYMBOL) is True
    assert state.broker_clock.offset == off
    now[0] += 180
    assert is_market_open(m, SYMBOL) is True
    for wait in (1, 600, 1800 - 600, 3 * 3600, 45 * 3600):  # auch wenn der alte Tick wie frisch aussieht
        now[0] += wait
        assert is_market_open(m, SYMBOL) is False
    m.set_price(SYMBOL, 97, 97.01, fill=False)
    assert is_market_open(m, SYMBOL) is True


@pytest.mark.feature("ENG-15")
@pytest.mark.parametrize("off", OFFSETS)
@pytest.mark.parametrize("age,open_rounds", [(600, 0), (0, 4)])
def test_neustart_am_wochenende_haelt_den_markt_geschlossen(fake_mt5, now, off, age, open_rounds):
    """Ist der alte Tick volle halbe Stunden alt, sieht er höchstens 180 s frisch aus (vier Runden: 0–180 s)."""
    m = fake_mt5
    m.broker_offset = off
    m.set_tick_age(SYMBOL, 20 * 3600 + age)
    opened = []
    for i in range(4 * 60):  # 4 Stunden, eine Runde je Minute wie die Schleife
        if is_market_open(m, SYMBOL):
            opened.append(i)
        now[0] += 60
    assert opened == list(range(open_rounds))
    m.set_price(SYMBOL, 97, 97.01, fill=False)
    assert is_market_open(m, SYMBOL) is True


@pytest.mark.feature("ENG-15")
@pytest.mark.parametrize("off", OFFSETS)
def test_unbekannter_versatz_haelt_den_bot_nicht_an(fake_mt5, now, off):
    """Ticks sind immer 5 s alt: der Versatz ist nicht messbar, der Markt gilt trotzdem als offen."""
    m = fake_mt5
    m.broker_offset = off
    for _ in range(200):
        now[0] += 3
        m.set_tick_age(SYMBOL, 5)
        assert is_market_open(m, SYMBOL) is True
    assert state.broker_clock.offset is None
    now[0] += 181
    assert is_market_open(m, SYMBOL) is False


@pytest.mark.feature("ENG-15")
@pytest.mark.parametrize("off", OFFSETS)
@pytest.mark.parametrize("skew", [-400, -90, 90, 400])
def test_falsch_gehende_vps_uhr_haelt_den_bot_nicht_an(fake_mt5, now, off, skew):
    """Die VPS-Uhr geht vor (+) oder nach (−): der Versatz ist nicht messbar, neue Ticks zeigen trotzdem den offenen Markt."""
    m = fake_mt5
    m.broker_offset = off - skew
    m.set_price(SYMBOL, 97, 97.01, fill=False)
    is_market_open(m, SYMBOL)  # die erste Lesung allein kann das nicht wissen
    for step in [60, 60] + [3] * 200:
        now[0] += step
        m.set_price(SYMBOL, 97, 97.01, fill=False)
        assert is_market_open(m, SYMBOL) is True
    now[0] += 181
    assert is_market_open(m, SYMBOL) is False


@pytest.mark.feature("ENG-15")
def test_unbekannter_versatz_wird_einmal_geloggt(fake_mt5, now, monkeypatch):
    import src.core.grid_helpers as helpers

    logged = []
    monkeypatch.setattr(helpers, "log_message", lambda msg, level="INFO", **k: logged.append((level, msg)))
    fake_mt5.broker_offset = 10800
    fake_mt5.set_tick_age(SYMBOL, 600)
    for _ in range(100):
        is_market_open(fake_mt5, SYMBOL)
        now[0] += 60
    assert [level for level, _ in logged] == ["WARN"]
    for _ in range(3):
        now[0] += 3
        fake_mt5.set_price(SYMBOL, 97, 97.01, fill=False)
        is_market_open(fake_mt5, SYMBOL)
    assert logged[1:] == [("INFO", "Broker saat farkı ölçüldü: UTC+3")]


@pytest.mark.feature("ENG-15")
@pytest.mark.parametrize("step", [3, 60])
@pytest.mark.parametrize("old,new", [(10800, 7200), (7200, 10800), (-18000, -14400), (0, 3600)])
def test_zeitumstellung_laesst_den_markt_offen(fake_mt5, now, old, new, step):
    m = fake_mt5
    m.broker_offset = old
    for _ in range(3):
        now[0] += 3
        m.set_price(SYMBOL, 97, 97.01, fill=False)
        is_market_open(m, SYMBOL)
    assert state.broker_clock.offset == old
    m.broker_offset = new
    for _ in range(20):
        now[0] += step
        m.set_price(SYMBOL, 97, 97.01, fill=False)
        assert is_market_open(m, SYMBOL) is True
    assert state.broker_clock.offset == new


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("wrong,off", [(0, 10800), (0, -18000), (7200, 10800), (14400, 10800)])
def test_falsch_gelernter_versatz_heilt_ohne_neustart(fake_mt5, now, wrong, off):
    m = fake_mt5
    m.broker_offset = off
    spread(m)
    state.broker_clock.offset = wrong
    got = ticks(m, now, 60)
    assert state.broker_clock.offset == off
    assert got[-1] == pytest.approx(0.01)
    assert None in got  # bis zum Beweis kein Einstieg mit falscher Uhr


@pytest.mark.feature("ENG-31")
def test_frischer_tick_der_alten_uhr_verwirft_den_neuen_versatz(fake_mt5, now):
    m = fake_mt5
    m.broker_offset = 10800
    ticks(m, now, 9)
    for _ in range(20):  # abwechselnd eine Stunde falsch und richtig: kein Wechsel
        now[0] += 10
        m.set_tick_age(SYMBOL, 3600)
        spread(m)
        now[0] += 10
        m.set_tick_age(SYMBOL, 0)
        assert spread(m) == pytest.approx(0.01)
    assert state.broker_clock.offset == 10800


# --------------------------------------------------------------------------- Sperre des Schutzes
@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("off", OFFSETS)
def test_neustart_hinterlaesst_keine_sperre(fake_mt5, now, off):
    """Automatischer Neustart bei normalem Spread knapp unter der Grenze: nach dem Uhr-Beweis sofort frei."""
    from src.core.spread_guard import SpreadGuard

    m = fake_mt5
    m.broker_offset = off
    zone = guarded(max_spread=0.011)
    ticks(m, now, 60, zone=zone)
    assert status()["blocked"] is False
    for _ in range(3):
        state.spread_guard = SpreadGuard()
        ticks(m, now, 6, zone=zone)
        assert status()["blocked"] is False
        assert state.spread_guard.latches == {}


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("off", OFFSETS)
def test_neustart_behaelt_sperre_wegen_hohem_spread(fake_mt5, now, off):
    from src.core.spread_guard import SpreadGuard

    m = fake_mt5
    m.broker_offset = off
    ticks(m, now, 9)
    ticks(m, now, 9, price=(97, 97.05))
    assert status()["reason"] == "high"
    state.spread_guard = SpreadGuard()
    ticks(m, now, 30)
    assert status()["blocked"] is True  # 30 s Erholung zählen neu
    ticks(m, now, 12)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("off", OFFSETS)
@pytest.mark.parametrize("bad", ["crossed", "stale", "missing"])
def test_ohne_frischen_kurs_gesperrt_aber_keine_dauersperre(fake_mt5, now, off, bad):
    """1228-A8.3 a: kein frischer Kurs ist keine Überschreitung; der nächste frische Tick entscheidet sofort."""
    m = fake_mt5
    m.broker_offset = off
    zone = guarded(max_spread=0.011)
    ticks(m, now, 9, zone=zone)
    now[0] += 61
    if bad == "crossed":
        m.set_price(SYMBOL, 97, 96, fill=False)
    elif bad == "missing":
        m.ticks.pop(SYMBOL)
    assert spread(m, zone) is None
    assert (status()["blocked"], status()["reason"]) == (True, "invalid_tick")
    assert state.spread_guard.latches == {}
    ticks(m, now, 3, zone=zone)
    assert (status()["blocked"], status()["reason"]) == (False, "ready")


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("off", OFFSETS)
def test_grenze_110_prozent_oeffnet_nach_dem_wochenende_beim_ersten_tick(fake_mt5, now, off):
    m = fake_mt5
    m.broker_offset = off
    zone = guarded(max_spread=0.011)
    ticks(m, now, 30, zone=zone)
    now[0] += 1  # 60 s alte Ticks gelten noch (ENG-31)
    for _ in range(49 * 60):
        now[0] += 60
        assert spread(m, zone) is None
    ticks(m, now, 3, zone=zone)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("off", OFFSETS)
def test_nachgehende_vps_uhr_setzt_orders_nicht_abwechselnd_neu(fake_mt5, now, off):
    """VPS-Uhr 0,5 s hinter dem Broker: jede zweite Lesung sieht einen Tick aus der „Zukunft“. Stabil gesperrt,
    kein Wechsel aus Löschen und Neusetzen in jeder Runde."""
    m = fake_mt5
    m.broker_offset = off
    zone = guarded(max_spread=0.011)
    ticks(m, now, 9, zone=zone)
    blocked = []
    for i in range(60):
        now[0] += 3
        m.set_tick_age(SYMBOL, -0.5 if i % 2 == 0 else 0.5)
        spread(m, zone)
        blocked.append(status()["blocked"])
    assert blocked == [True] * 60


# --------------------------------------------------------------------------- Sperre nach Überschreitung (1228-A8.3 b)
def learned(m, now, zone, price=(97, 97.01)):
    ticks(m, now, 61 * 60, step=60, zone=zone, price=price)
    assert status()["reference"] == pytest.approx(round(price[1] - price[0], 3))


def learning(m, now, zone):
    """Bis zum letzten Messwert vor der gelernten Grenze."""
    ticks(m, now, 60, step=60, zone=zone)
    while status()["samples"] < 59:
        ticks(m, now, 60, step=60, zone=zone)
    assert status()["reason"] == "learning"
    now[0] += 57  # der nächste Tick bringt Messwert 60


NEAR = [
    {"mode": "fixed", "max_spread": 0.011},
    {"mode": "relative", "multiplier": 1.1, "bootstrap": "wait"},
    {"mode": "grid", "grid_percent": 11},  # 11 % von 0,1
]


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("cfg", NEAR, ids=lambda c: c["mode"])
def test_sperre_oeffnet_wenn_der_spread_wieder_normal_ist(fake_mt5, now, cfg):
    m = fake_mt5
    zone = guarded(**cfg)
    learned(m, now, zone)
    ticks(m, now, 60, zone=zone)
    assert status()["blocked"] is False
    ticks(m, now, 3, zone=zone, price=(97, 97.02))
    assert status()["reason"] == "high"
    ticks(m, now, 30, zone=zone)
    assert status()["reason"] == "recovering"  # 30 s bleiben Pflicht
    ticks(m, now, 3, zone=zone)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
def test_sperre_vom_freitag_oeffnet_am_montag_trotz_abgelaufener_lerndaten(fake_mt5, now):
    from src.core.spread_guard import SpreadGuard

    m = fake_mt5
    zone = guarded(max_spread=0.011)
    learned(m, now, zone)
    ticks(m, now, 3, zone=zone, price=(97, 97.05))  # weiter Spread zum Handelsschluss
    now[0] += 49 * 3600
    state.spread_guard = SpreadGuard()
    ticks(m, now, 3, zone=zone)
    assert status()["reference"] is None
    ticks(m, now, 33, zone=zone)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
def test_alte_gespeicherte_sperre_oeffnet_nach_dem_lernen(fake_mt5, now):
    """Sperre einer älteren Version (ohne normalen Spread): öffnet, sobald 60 Messwerte da sind."""
    from src.utils.paths import get_spread_state_path

    m = fake_mt5
    zone = guarded(max_spread=0.011)
    signature = json.dumps([SYMBOL, zone["spread_guard"]], sort_keys=True)
    with open(get_spread_state_path("1001"), "w", encoding="utf-8") as f:
        json.dump({"histories": {}, "latches": {"200001": {"signature": signature, "limit": 0.011}}}, f)
    ticks(m, now, 60, zone=zone)
    assert status()["blocked"] is True
    ticks(m, now, 61 * 60, step=20, zone=zone)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("cfg", [{"max_spread": 0.009}, {"max_spread": 0.005}, {"mode": "relative", "multiplier": 0.9, "bootstrap": "wait"}])
def test_grenze_unter_dem_normalen_spread_bleibt_zu_und_wird_einmal_geloggt(fake_mt5, now, monkeypatch, cfg):
    import src.core.grid_helpers as helpers

    logged = []
    monkeypatch.setattr(helpers, "log_message", lambda msg, level="INFO", **k: logged.append(msg))
    m = fake_mt5
    zone = guarded(**cfg)
    ticks(m, now, 61 * 60, step=60, zone=zone)
    ticks(m, now, 1800, zone=zone)
    assert status()["blocked"] is True
    assert len([msg for msg in logged if "normal spread" in msg]) == 1


@pytest.mark.feature("ENG-31")
def test_grenze_unter_dem_normalen_spread_behaelt_die_80_prozent(fake_mt5, now):
    """Nach einer Überschreitung reicht „unter der Grenze“ nicht, wenn die Grenze unter dem normalen Spread liegt."""
    m = fake_mt5
    zone = guarded(max_spread=0.009)
    learned(m, now, zone)
    ticks(m, now, 120, zone=zone, price=(97, 97.008))  # 89 % der Grenze
    assert status()["reason"] == "recovering"
    ticks(m, now, 36, zone=zone, price=(97, 97.007))
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
def test_lernen_ohne_ueberschreitung_oeffnet_nach_30_s_unter_der_grenze(fake_mt5, now):
    """Lernen ist keine Überschreitung: der Spread pendelt zwischen normal und Grenze, nie darüber."""
    m = fake_mt5
    zone = guarded(mode="relative", multiplier=1.2, bootstrap="wait")
    learning(m, now, zone)
    for i in range(20):
        ticks(m, now, 3, zone=zone, price=(97, 97.011 if i % 2 else 97.01))
    assert status()["limit"] == pytest.approx(0.012)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
def test_ueberschreitung_direkt_nach_dem_lernen_ist_eine_echte_sperre(fake_mt5, now):
    m = fake_mt5
    zone = guarded(mode="relative", multiplier=1.2, bootstrap="wait")
    learning(m, now, zone)
    ticks(m, now, 3, zone=zone, price=(97, 97.05))
    assert status()["reason"] == "high"
    ticks(m, now, 120, zone=zone, price=(97, 97.011))  # unter der Grenze, aber nicht normal
    assert status()["reason"] == "recovering"
    ticks(m, now, 36, zone=zone)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
def test_nachgehende_vps_uhr_ist_keine_ueberschreitung(fake_mt5, now):
    m = fake_mt5
    zone = guarded(max_spread=0.012)
    ticks(m, now, 9, zone=zone)
    now[0] += 3
    m.set_tick_age(SYMBOL, -0.5)
    spread(m, zone)
    assert status()["blocked"] is True
    ticks(m, now, 36, zone=zone, price=(97, 97.011))  # noch nichts gelernt, über 80 %, nie über der Grenze
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
def test_log_bleibt_zu_nur_wenn_auch_der_normale_spread_vor_der_sperre_zu_hoch_ist(fake_mt5, now, monkeypatch):
    import src.core.grid_helpers as helpers

    logged = []
    monkeypatch.setattr(helpers, "log_message", lambda msg, level="INFO", **k: logged.append(msg))
    m = fake_mt5
    zone = guarded(max_spread=0.011)
    learned(m, now, zone)
    ticks(m, now, 70 * 60, step=60, zone=zone, price=(97, 97.012))  # lange weit: der Median steigt über die Grenze
    assert status()["reference"] == pytest.approx(0.012)
    assert [msg for msg in logged if "normal spread" in msg] == []
    ticks(m, now, 36, zone=zone)
    assert status()["blocked"] is False


@pytest.mark.feature("ENG-31")
def test_spread_knapp_unter_der_grenze_flattert_nicht(fake_mt5, now):
    """Nach einer Überschreitung pendelt der Spread zwischen normal und knapp unter der Grenze: ein Wechsel, kein Flattern."""
    m = fake_mt5
    zone = guarded(max_spread=0.015)
    learned(m, now, zone)

    def run(prices, rounds):
        states = []
        for i in range(rounds):
            ticks(m, now, 3, zone=zone, price=(97, prices[i % len(prices)]))
            states.append(status()["blocked"])
        return states

    assert set(run((97.014, 97.01, 97.015), 200)) == {False}  # ohne Überschreitung bleibt offen
    assert set(run((97.016, 97.01, 97.014), 200)) == {True}  # jede Überschreitung hält die Sperre
    assert set(run((97.014, 97.01), 200)) == {True}  # knapp unter der Grenze setzt die 30 s zurück
    states = run((97.01,), 20)
    assert states == sorted(states, reverse=True) and states[-1] is False  # normal: genau ein Wechsel


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("off", OFFSETS)
def test_unbewiesene_uhr_loescht_orders_und_sperrt_einstiege(fake_mt5, now, off):
    from src.core.spread_guard import entry_allowed

    m = fake_mt5
    m.broker_offset = off
    own = m.add_order(SYMBOL, m.ORDER_TYPE_BUY_LIMIT, 96, magic=200001)
    m.set_tick_age(SYMBOL, 5)
    if off:
        assert spread(m) is None
        assert own not in m.orders
        assert entry_allowed(m, 200001) is False
    else:
        assert spread(m) == pytest.approx(0.01)
        assert own in m.orders


# --------------------------------------------------------------------------- Normaler Spread 0 (1228-A8.2)
@pytest.mark.feature("ENG-31")
def test_normaler_spread_0_rechnet_mit_einem_punkt(fake_mt5, now):
    m = fake_mt5
    zone = guarded(mode="relative", multiplier=3, bootstrap="wait")
    ticks(m, now, 62 * 60, step=60, zone=zone, price=(97, 97))
    ticks(m, now, 36, zone=zone, price=(97, 97))
    assert status()["reference"] == 0
    assert status()["limit"] == pytest.approx(0.003)  # 3 × 1 Punkt (0,001)
    assert status()["blocked"] is False
    ticks(m, now, 3, zone=zone, price=(97, 97.004))
    assert status()["reason"] == "high"


@pytest.mark.feature("ENG-31")
def test_gespeicherte_sperre_mit_grenze_0_wird_geheilt(fake_mt5, now):
    from src.core.spread_guard import SpreadGuard
    from src.utils.paths import get_spread_state_path

    m = fake_mt5
    zone = guarded(mode="relative", multiplier=3, bootstrap="wait")
    signature = json.dumps([SYMBOL, zone["spread_guard"]], sort_keys=True)
    samples = [[now[0] - 60 * i, 0.0] for i in range(60, 0, -1)]
    with open(get_spread_state_path("1001"), "w", encoding="utf-8") as f:
        json.dump({"histories": {SYMBOL: {"samples": samples, "reference": 0.0}},
                   "latches": {"200001": {"signature": signature, "limit": 0.0}}}, f)
    state.spread_guard = SpreadGuard()
    ticks(m, now, 60, zone=zone, price=(97, 97))
    assert status()["blocked"] is False


# --------------------------------------------------------------------------- Schleife
@pytest.mark.feature("ENG-15")
@pytest.mark.parametrize("off", OFFSETS)
def test_schleife_wartet_in_der_tagespause_und_laeuft_danach_weiter(fake_mt5, now, monkeypatch, off):
    """5 min Handel, 1 h Pause, 5 min Handel: volle Runden nur bei offenem Markt, sonst eine Prüfung je Minute."""
    import src.core.loop as loop

    m = fake_mt5
    m.broker_offset = off
    start = now[0]
    turns = []

    def sleep(seconds):
        now[0] += seconds
        t = now[0] - start
        if t < 300 or t >= 3900:
            m.set_price(SYMBOL, 97, 97.01, fill=False)
        if t >= 4200:
            state.is_running = False

    monkeypatch.setattr(loop, "load_dynamic_settings", lambda: None)
    monkeypatch.setattr(loop, "run_startup_checks", lambda mt5: True)
    monkeypatch.setattr(loop, "check_connection_health", lambda *a: (True, 0))
    monkeypatch.setattr(loop, "check_remote_commands_wrapper", lambda: None)
    monkeypatch.setattr(loop, "_cleanup", lambda mt5: None)
    monkeypatch.setattr(loop, "manage_dynamic_grid", lambda: turns.append(now[0] - start))
    monkeypatch.setattr(loop.time, "sleep", sleep)
    state.active_symbols.add(SYMBOL)
    state.loop_interval_seconds = 3.0
    m.set_price(SYMBOL, 97, 97.01, fill=False)
    loop.main_loop(m, 1001, "pw", "srv")

    assert [t for t in turns if 490 < t < 3900] == []
    assert turns[0] == 0
    assert min(t for t in turns if t >= 3900) <= 3960
