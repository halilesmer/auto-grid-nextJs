"""ENG-36: geçersiz ızgara adımı (0, negatif, sembolün bir point'inden küçük) emir koymaz (denetim bulgusu 7)."""

import random
from types import SimpleNamespace

import pytest

from src.core import grid_helpers
from src.core.grid_execution.config import InvalidZoneConfigError, extract_zone_config
from src.core.grid_execution.levels import generate_levels
from src.utils.config import sanitize_settings
from tests.fakes.fake_mt5 import FakeMT5, SymbolInfo
from tests.helpers import EngineHarness, make_zone

pytestmark = pytest.mark.feature("ENG-36")

_quiet = lambda *a, **k: None  # noqa: E731


@pytest.fixture
def step_errors(monkeypatch, tmp_path):
    """Robot log dosyasındaki adım hatası satırları."""
    path = tmp_path / "err.log"
    monkeypatch.setattr(grid_helpers, "LOG_TO_FILE", True)
    monkeypatch.setattr(grid_helpers, "get_err_log_path", lambda _account: str(path))
    return lambda: [line for line in path.read_text(encoding="utf-8").splitlines() if "grid_step" in line]


def test_saved_step_zero(fake_mt5):
    zone = sanitize_settings({"ZONES": [make_zone(grid_step=0, levels_below=5, levels_above=5)]})["ZONES"][0]
    harness = EngineHarness(fake_mt5, [zone])

    for price in (100.0, 96.99):
        fake_mt5.set_price("USOUSD", price)
        harness.tick()

    assert fake_mt5.robot_orders() == []
    assert fake_mt5.positions == []


@pytest.mark.parametrize("overrides", [
    {"grid_step": -0.1},
    {"grid_step": 0.0005},  # USOUSD point 0.001
    {"grid_step": None},
    {"grid_step": ""},
    {"grid_step": 0, "step_by_loss": True},
    {"grid_step": -5, "step_by_loss": True},
    {"order_type": "SELL", "grid_step": 0},
    {"order_type": "BOTH", "sync_buy_sell": False, "sell_grid_step": 0},
    {"order_type": "BOTH", "sync_buy_sell": False, "sell_grid_step": 0, "step_by_loss": True, "grid_step": 1},
    {"instant_entry": True, "grid_step": 0},
])
def test_invalid_step_places_nothing(fake_mt5, overrides):
    harness = EngineHarness(fake_mt5, [make_zone(**overrides)])

    for _ in range(3):
        harness.tick()

    assert fake_mt5.robot_orders() == []
    assert fake_mt5.positions == []


def test_unused_side_does_not_block_the_zone(fake_mt5):
    # BUY bölgesinde satış adımı kullanılmaz: eski dosyadaki 0 bölgeyi durdurmamalı
    harness = EngineHarness(fake_mt5, [make_zone(sync_buy_sell=False, sell_grid_step=0)])

    harness.tick()

    assert fake_mt5.robot_orders()


def test_fractal_zone_does_not_need_a_step():
    config = extract_zone_config(make_zone(entry_mode="fractal", grid_step=0), 0, _quiet, FakeMT5().symbols)

    assert config.entry_mode == "fractal"


def test_step_of_one_point_is_valid(fake_mt5):
    config = extract_zone_config(make_zone(grid_step=0.001), 0, _quiet, dict(fake_mt5.symbols))

    assert config.grid_step == pytest.approx(0.001)


def test_reason_is_logged_once(fake_mt5, step_errors):
    harness = EngineHarness(fake_mt5, [make_zone(grid_step=0)])

    for _ in range(4):
        harness.tick()

    assert len(step_errors()) == 1


def test_reason_is_logged_again_after_a_repair(fake_mt5, step_errors):
    zone = make_zone(grid_step=0)
    harness = EngineHarness(fake_mt5, [zone])
    harness.tick()
    zone["grid_step"] = 0.1
    harness.tick()
    zone["grid_step"] = 0
    harness.tick()

    assert len(step_errors()) == 2


def test_existing_orders_stay(fake_mt5):
    # Geçersiz yapılandırmalı bölgede bugünkü davranış: bekleyen emirler silinmez, yenisi konmaz
    zone = make_zone()
    harness = EngineHarness(fake_mt5, [zone])
    harness.tick()
    before = sorted(o.ticket for o in fake_mt5.robot_orders())
    assert before

    zone["grid_step"] = 0
    harness.tick()

    assert sorted(o.ticket for o in fake_mt5.robot_orders()) == before


def test_no_equal_levels_from_one_point_on():
    """Denetimin rastgele girdi gözlemi: eşit seviye yalnız aralık bir point'ten küçükken çıkar."""
    rnd = random.Random(1)
    symbols = [("XAUUSD", 0.01, 2, 2650.0), ("USOUSD", 0.001, 3, 70.0), ("EURUSD", 1e-5, 5, 1.08), ("US500", 0.1, 1, 5900.0)]
    for _ in range(3000):
        name, point, digits, price = rnd.choice(symbols)
        infos = {name: SymbolInfo(name=name, point=point, digits=digits, trade_tick_size=point)}
        step = rnd.choice([point, point * rnd.randint(1, 2000), point * rnd.uniform(0.01, 3.0)])
        zone = make_zone(
            symbol=name, grid_step=step, order_type="BOTH",
            min_price=price * (1 - rnd.uniform(0, 0.03)), max_price=price * (1 + rnd.uniform(0.0001, 0.03)),
            levels_below=rnd.randint(0, 12), levels_above=rnd.randint(0, 12),
        )
        try:
            config = extract_zone_config(zone, 0, _quiet, infos)
        except InvalidZoneConfigError:
            assert step < point
            continue
        assert step >= point * (1 - 1e-6)
        positions = [SimpleNamespace(magic=config.target_magic, type=0, price_open=round(price, digits), ticket=1, time_msc=1)]
        levels = generate_levels(config, price * (1 + rnd.uniform(-0.02, 0.02)), positions, infos, FakeMT5, _quiet)
        for side in (levels.desired_buy, levels.desired_sell):
            assert len(set(side)) == len(side), (name, step)


@pytest.mark.feature("ENG-36")
def test_log_memo_moves_with_the_zone_when_another_is_deleted():
    """Silinen bölgenin 'bir kez loglandı' kaydı arkadaki bölgeye kalmaz."""
    from src.core.grid_zone_state import rekey_zone_state
    from src.core.state import state

    old = [{"id": "a", "magic": 200001}, {"id": "b", "magic": 200002}]
    state.invalid_step_logged[0] = "Zone 1: grid_step"
    assert rekey_zone_state(state, old, old[1:]) is True
    assert state.invalid_step_logged == {}


# --------------------------------------------------------------------------- Ters fiyat aralığı (1227-A3 gözlemi)
@pytest.mark.feature("ENG-36")
@pytest.mark.parametrize("limits", [(97.0, 97.0), (100.0, 90.0)], ids=["equal", "reversed"])
def test_reversed_price_range_is_logged_once_until_it_changes(fake_mt5, robot_log, limits):
    def errors():
        return [line for line in robot_log() if "[ERROR]" in line]

    zone = make_zone(min_price=limits[0], max_price=limits[1])
    engine = EngineHarness(fake_mt5, [zone])
    for _ in range(4):
        engine.tick()
    assert fake_mt5.robot_orders() == [] and engine.consecutive_errors == {}
    assert len(errors()) == 1 and "min_price" in errors()[0]

    zone["max_price"] = limits[1] - 1  # değişti, hâlâ geçersiz
    for _ in range(2):
        engine.tick()
    assert len(errors()) == 2

    zone.update(min_price=90.0, max_price=110.0)
    engine.tick()
    assert fake_mt5.robot_orders() and len(errors()) == 2
    zone.update(min_price=limits[0], max_price=limits[1])  # yeniden bozuldu
    engine.tick()
    assert len(errors()) == 3


# --------------------------------------------------------------------------- Sayı olmayan ayar (1227-A3 kalanı)
@pytest.mark.feature("ENG-36")
@pytest.mark.parametrize(
    "field, value",
    [("min_price", "abc"), ("max_price", ""), ("max_price", None), ("min_price", "nan"),
     ("take_profit", "abc"), ("stop_loss", None), ("pullback_distance", "1,5"), ("levels_below", "x"),
     ("max_positions", "x")],
)
def test_text_in_a_number_field_is_logged_once_and_stops_only_that_zone(fake_mt5, robot_log, field, value):
    def errors():
        return [line for line in robot_log() if "[ERROR]" in line]

    broken = make_zone(id="a", magic=200001)
    healthy = make_zone(id="b", magic=200002, symbol="XAUUSD", min_price=1900.0, max_price=2100.0, grid_step=1.0)
    good = broken[field]
    fake_mt5.add_symbol("XAUUSD", bid=2000.0, ask=2000.1, point=0.01, digits=2)
    broken[field] = value
    engine = EngineHarness(fake_mt5, [broken, healthy])
    for _ in range(4):
        engine.tick()
    assert {o.magic for o in fake_mt5.robot_orders()} == {200002}
    assert len(errors()) == 1 and field in errors()[0]
    if field in ("min_price", "max_price"):
        assert 200001 not in state_of_entries()

    broken[field] = good
    engine.tick()
    assert {o.magic for o in fake_mt5.robot_orders()} == {200001, 200002} and len(errors()) == 1


def state_of_entries():
    from src.core.state import state

    return state.entered_zones


@pytest.mark.feature("ENG-36")
def test_zone_already_running_survives_a_text_price(fake_mt5, robot_log):
    """Fiyat metne dönerse: bölge girilmiş kalır, çıkış sayılmaz, emirleri durur, öteki turlar sürer."""
    zone = make_zone(clear_on_exit=True, magic=200001)
    engine = EngineHarness(fake_mt5, [zone])
    engine.tick()
    orders = len(fake_mt5.robot_orders())
    assert orders > 0
    zone["max_price"] = "abc"
    for _ in range(3):
        engine.tick()
    assert len(fake_mt5.robot_orders()) == orders and engine.active_zones_state.get(0) != "AUTO_CLEAR"
    assert 200001 in state_of_entries()
    assert sum("[ERROR]" in line for line in robot_log()) == 1
