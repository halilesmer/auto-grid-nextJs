"""ENG-31 Spread-Schutz: Testlücken aus den Mutationen der Prüfung 1227-A3."""
import pytest

from src.core import clock
from src.core.state import state
from tests.helpers import EngineHarness, make_zone

pytestmark = pytest.mark.feature("ENG-31")


@pytest.fixture
def simulated_clock(fake_mt5):
    now = [1700000000.0]
    fake_mt5.clock = lambda: now[0]
    clock.set_clock(lambda: now[0])
    yield now
    clock.set_clock(None)


def run(fake_mt5, h, ask):
    fake_mt5.set_price("USOUSD", 97.0, ask, fill=False)
    h.tick()


def test_genau_80_prozent_der_grenze_loest_die_sperre_nicht(fake_mt5, simulated_clock):
    # Grenze 0,5 (80 % = 0,4 ohne Rundungsrest), feste Methode ohne gelernten Normalspread
    guard = {"enabled": True, "mode": "fixed", "max_spread": 0.5}
    h = EngineHarness(fake_mt5, [make_zone(magic=200001, spread_guard=guard)])
    run(fake_mt5, h, 97.6)  # 0,6 über der Grenze → gesperrt
    for _ in range(3):  # 0,4 = genau 80 %: auch nach mehr als 30 s gesperrt
        run(fake_mt5, h, 97.4)
        simulated_clock[0] += 31
    assert state.spread_guard.status[200001]["blocked"]
    assert fake_mt5.orders == []
    run(fake_mt5, h, 97.399)  # darunter: nach 30 s frei
    simulated_clock[0] += 31
    run(fake_mt5, h, 97.399)
    assert not state.spread_guard.status[200001]["blocked"]
    assert fake_mt5.orders


def test_gesperrt_wird_nicht_gelernt_auch_unter_der_grenze(fake_mt5, simulated_clock):
    guard = {"enabled": True, "mode": "relative", "multiplier": 2, "bootstrap": "wait"}
    h = EngineHarness(fake_mt5, [make_zone(magic=200001, spread_guard=guard)])
    h.remote_paused = True
    for _ in range(60):  # Normalspread 0,01, Grenze 0,02
        run(fake_mt5, h, 97.01)
        simulated_clock[0] += 60
    run(fake_mt5, h, 97.05)  # Überschreitung → Sperre
    assert state.spread_guard.status[200001]["blocked"]
    learned = len(state.spread_guard.histories["USOUSD"]["samples"])
    for _ in range(5):  # 0,018: unter der Grenze, aber über 80 % → Sperre bleibt, Referenz eingefroren
        simulated_clock[0] += 60
        run(fake_mt5, h, 97.018)
    assert state.spread_guard.status[200001]["blocked"]
    assert len(state.spread_guard.histories["USOUSD"]["samples"]) == learned
    assert state.spread_guard.histories["USOUSD"]["reference"] == 0.01
