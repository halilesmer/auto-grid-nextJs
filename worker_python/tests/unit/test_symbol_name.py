"""ENG-37: sembol adı brokerın yazdığı gibi kullanılır (denetim 1227-A3 bulgu 48)."""

import json

import pytest

from src.core import clock, loop, wrappers
from src.core.startup import run_startup_checks
from src.core.grid_zone_state import write_zone_states
from src.core.state import state
from src.utils import config as settings_config
from src.utils.symbol_name import SymbolResolver, match_symbol
from src.utils.paths import get_fractal_state_path, get_spread_state_path
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import EngineHarness, make_zone
from tests.unit.test_eng_fractal_entry import FLAT, SHAPE, bars, fractal_zone

pytestmark = pytest.mark.feature("ENG-37")


@pytest.fixture
def small_letters(fake_mt5):
    fake_mt5.add_symbol("EURUSDm", bid=1.1, digits=5, point=0.00001)
    return fake_mt5


def _start(mt5, monkeypatch, zones):
    monkeypatch.setattr(wrappers, "mt5", mt5)
    monkeypatch.setattr(settings_config, "load_settings", lambda *a, **k: {"ZONES": zones})
    wrappers.load_dynamic_settings()
    return run_startup_checks(mt5)


@pytest.mark.parametrize(
    "name, names, expected",
    [
        ("EURUSD", ["EURUSD", "XAUUSD"], "EURUSD"),
        (" eurusd ", ["EURUSD"], "EURUSD"),
        ("EURUSDM", ["EURUSDm"], "EURUSDm"),
        ("EURUSDm", ["EURUSDM", "EURUSDm"], "EURUSDm"),
        ("eurusdm", ["EURUSDM", "EURUSDm"], None),  # yalnız harf büyüklüğünde ayrılan iki sembol: tam eşleşme gerekir
        ("GBPUSD", ["EURUSD"], None),
        ("", ["EURUSD"], None),
    ],
)
def test_match_symbol(name, names, expected):
    assert match_symbol(name, names) == expected


def test_lowercase_suffix_symbol(small_letters):
    """Denetimin kırmızı testi: eski arayüz/motor adı büyük harfe çevirmişti."""
    zone = make_zone(symbol="EURUSDm")
    state.zones = [zone]
    state.active_symbols = {str(zone["symbol"]).upper().strip()}
    state.symbol_infos = dict(small_letters.symbols)
    assert run_startup_checks(small_letters)
    assert state.active_symbols == {"EURUSDm"}


@pytest.mark.parametrize("typed", ["EURUSDm", "EURUSDM", " eurusdm "])
def test_bot_trades_a_symbol_with_small_letters(small_letters, monkeypatch, typed):
    """Bot emirlerini brokerın adıyla koyar ve kendi emirlerini sonraki turda silmez."""
    saved = make_zone(symbol=typed, min_price=1.0, max_price=1.2, grid_step=0.001, take_profit=0.001)
    assert _start(small_letters, monkeypatch, [saved])
    assert state.active_symbols == {"EURUSDm"} and saved["symbol"] == typed  # okunan ayar değişmez

    engine = EngineHarness(small_letters, state.zones)
    engine.symbol_infos = state.symbol_infos
    assert engine.tick()
    placed = {(o.ticket, o.symbol) for o in small_letters.robot_orders()}
    assert len(placed) == 6 and {symbol for _, symbol in placed} == {"EURUSDm"}
    engine.tick()
    assert {(o.ticket, o.symbol) for o in small_letters.robot_orders()} == placed


def test_two_symbols_that_differ_only_by_case_need_the_exact_name(small_letters, monkeypatch, robot_log):
    small_letters.add_symbol("EURUSDM", bid=2.2, digits=5, point=0.00001)
    assert _start(small_letters, monkeypatch, [make_zone(symbol="EURUSDM")])
    assert state.active_symbols == {"EURUSDM"}
    assert not _start(small_letters, monkeypatch, [make_zone(symbol="eurusdm")])
    assert any("eurusdm" in line for line in robot_log())


def test_metrics_carry_the_brokers_name(small_letters, monkeypatch):
    assert _start(small_letters, monkeypatch, [make_zone(symbol="EURUSDM")])
    metrics = wrappers.get_live_metrics()
    assert metrics["symbol_prices"] == {"EURUSDm": 1.1} and metrics["zone_market_open"] == {"0": True}


def test_resolver_asks_the_terminal_once(small_letters, monkeypatch):
    calls = []
    real = small_letters.symbols_get
    monkeypatch.setattr(small_letters, "symbols_get", lambda: calls.append(1) or real())
    names = SymbolResolver()
    assert names.resolve(small_letters, "EURUSDm") == "EURUSDm" and calls == []  # aynı yazım: liste istenmez
    assert [names.resolve(small_letters, "eurusdm") for _ in range(3)] == ["EURUSDm"] * 3
    assert len(calls) == 1
    # Listede olmayan ad: yazıldığı gibi kalır, liste her turda yeniden istenmez
    assert [names.resolve(small_letters, "NOPE") for _ in range(3)] == ["NOPE"] * 3
    assert len(calls) == 2 and names.is_unknown("NOPE")


# --------------------------------------------------------------------------- çözülemeyen ad: bölge bekler
@pytest.fixture
def running(fake_mt5, monkeypatch):
    """Fraktal bölgesi (spread öğrenmeli) + ızgara bölgesi; tur, botun döngüsündeki gibi ayarları okur."""
    fake_mt5.set_rates("USOUSD", fake_mt5.TIMEFRAME_H4, bars(FLAT + SHAPE))
    now = max(b["time"] for b in bars(FLAT + SHAPE)) + 60
    fake_mt5.clock = lambda: now
    fake_mt5.set_price("USOUSD", fake_mt5.ticks["USOUSD"].bid, fill=False)
    clock.set_clock(lambda: now)
    monkeypatch.setattr(wrappers, "mt5", fake_mt5)
    guard = {"enabled": True, "mode": "fixed", "max_spread": 0.05}

    def turn(symbol):
        zones = [
            fractal_zone(id="f", magic=200001, symbol=symbol, spread_guard=guard),
            make_zone(id="g", magic=200002, symbol=symbol),
        ]
        monkeypatch.setattr(settings_config, "load_settings", lambda *a, **k: {"ZONES": zones})
        wrappers.load_dynamic_settings()
        wrappers.manage_dynamic_grid()

    yield turn
    clock.set_clock(None)


def _records():
    """Sembolü taşıyan bütün kalıcı kayıtlar."""
    return {
        "fractal": {k: set(v) for k, v in state.fractal_done.items()},
        "spread": set(state.spread_guard.histories),
        "entered": dict(state.entered_zones),
        "active": dict(state.active_zones),
    }


def _files():
    texts = []
    for path in (get_fractal_state_path(TEST_ACCOUNT_ID), get_spread_state_path(TEST_ACCOUNT_ID)):
        with open(path, encoding="utf-8") as f:
            texts.append(f.read())
    return texts


def _delete_a_fractal_order(fake_mt5):
    """Elle silinen fraktal emri "işlenmiş" kaydını yazdırır."""
    fake_mt5.orders.remove(next(o for o in fake_mt5.robot_orders(200001) if o.type == fake_mt5.ORDER_TYPE_BUY_STOP))


@pytest.mark.parametrize("typed", ["USOUSD", "usousd"])
def test_all_saved_keys_carry_the_brokers_name(running, fake_mt5, typed):
    running(typed)
    _delete_a_fractal_order(fake_mt5)
    running(typed)
    records = _records()
    assert list(records["fractal"]) == ["f:USOUSD:H4:U"] and records["spread"] == {"USOUSD"}
    assert records["entered"][200002] == "USOUSD" and set(records["active"].values()) == {"USOUSD"}
    assert "f:USOUSD:H4:U" in _files()[0] and '"USOUSD"' in _files()[1]


def test_records_of_todays_files_are_read_for_another_spelling(running, fake_mt5):
    running("USOUSD")
    _delete_a_fractal_order(fake_mt5)
    running("USOUSD")
    before = {o.ticket for o in fake_mt5.orders}
    state.fractal_done.clear()  # bot yeniden başladı: kayıt dosyadan gelir
    state.fractal_done_loaded = False
    state.symbol_names = SymbolResolver()
    running("usousd")
    assert {o.ticket for o in fake_mt5.orders} == before  # işlenmiş fraktal yeniden emir almaz


def test_zone_waits_while_the_symbol_list_cannot_be_read(running, fake_mt5, monkeypatch, robot_log):
    running("USOUSD")
    _delete_a_fractal_order(fake_mt5)
    running("USOUSD")
    orders, records, files, sent = {o.ticket for o in fake_mt5.orders}, _records(), _files(), len(fake_mt5.sent)
    assert orders and records["fractal"]

    real = fake_mt5.symbols_get
    monkeypatch.setattr(fake_mt5, "symbols_get", lambda: None)
    for _ in range(3):
        running("usousd")
        assert {o.ticket for o in fake_mt5.orders} == orders and len(fake_mt5.sent) == sent
        assert _records() == records and _files() == files
    assert len([line for line in robot_log() if "çözülemedi" in line]) == 1

    # Fiyat yürürken de bekler; liste gelince ızgara yeni fiyata taşınır, kayıtlar aynı anahtarla sürer
    fake_mt5.set_price("USOUSD", 97.45, 97.46, fill=False)
    running("usousd")
    assert len(fake_mt5.sent) == sent
    monkeypatch.setattr(fake_mt5, "symbols_get", real)
    running("usousd")
    assert len(fake_mt5.sent) > sent
    assert set(_records()["fractal"]) == set(records["fractal"]) and _records()["spread"] == {"USOUSD"}
    assert {o.symbol for o in fake_mt5.orders} == {"USOUSD"}


def test_a_waiting_zone_does_not_stop_the_other_zones(running, fake_mt5, monkeypatch):
    zones = [make_zone(id="a", magic=200001, symbol="NOPE"), make_zone(id="b", magic=200002)]
    kept = fake_mt5.add_order("USOUSD", fake_mt5.ORDER_TYPE_BUY_LIMIT, 96, magic=200001)
    monkeypatch.setattr(settings_config, "load_settings", lambda *a, **k: {"ZONES": zones})
    wrappers.load_dynamic_settings()
    wrappers.manage_dynamic_grid()
    assert fake_mt5.robot_orders(200001) == [kept] and fake_mt5.robot_orders(200002)


@pytest.mark.parametrize("other_zone", [True, False])
@pytest.mark.parametrize("stop, stays", [("inactive", False), ("PAUSE", False), ("AUTO_CLEAR", False), (None, True)])
def test_the_users_stop_works_for_a_waiting_zone(fake_mt5, monkeypatch, stop, stays, other_zone):
    """Yalnız sembol karşılaştırması bekler: kapatılan ya da durdurulan bölgenin emirleri yine silinir."""
    zones = [make_zone(id="a", magic=200001, symbol="NOPE", is_active=stop != "inactive")]
    if other_zone:
        zones.append(make_zone(id="b", magic=200002))
    order = fake_mt5.add_order("USOUSD", fake_mt5.ORDER_TYPE_BUY_LIMIT, 96, magic=200001)
    monkeypatch.setattr(wrappers, "mt5", fake_mt5)
    monkeypatch.setattr(settings_config, "load_settings", lambda *a, **k: {"ZONES": zones})
    wrappers.load_dynamic_settings()
    state.entered_zones[200001] = "USOUSD"
    state.active_zones = {0: "USOUSD"}
    if stop in ("PAUSE", "AUTO_CLEAR"):
        assert write_zone_states({0: stop})
    wrappers.manage_dynamic_grid()
    assert (order in fake_mt5.orders) is stays
    # Kayıtlar da çözülmüş bölgedeki kurala uyar: kapatma ve çıkış düşürür, duraklatma ve bekleme korur
    assert (200001 in state.entered_zones) is (stop in ("PAUSE", None))
    assert (0 in state.active_zones) is (stop != "inactive")


@pytest.mark.parametrize("market_open", [True, False])
def test_the_loop_reaches_the_only_zone_while_its_name_waits(fake_mt5, monkeypatch, market_open):
    """Ham adın fiyatı yoktur: "piyasa kapalı" sayılıp tur atlanırsa durdurulan bölgenin emri kalırdı."""
    order = fake_mt5.add_order("USOUSD", fake_mt5.ORDER_TYPE_BUY_LIMIT, 96, magic=200001)
    if not market_open:
        fake_mt5.symbols["USOUSD"].trade_mode = 0
    monkeypatch.setattr(wrappers, "mt5", fake_mt5)
    monkeypatch.setattr(settings_config, "load_settings",
                        lambda *a, **k: {"ZONES": [make_zone(magic=200001, symbol="NOPE", is_active=False)]})
    monkeypatch.setattr(loop, "run_startup_checks", lambda _m: True)
    monkeypatch.setattr(loop, "check_connection_health", lambda *a, **k: (True, 0))
    monkeypatch.setattr(loop, "check_remote_commands_wrapper", lambda: None)
    monkeypatch.setattr(loop, "_cleanup", lambda _m: None)
    monkeypatch.setattr(loop.time, "sleep", lambda s: s < 1 or setattr(state, "is_running", False))
    loop.main_loop(fake_mt5, int(TEST_ACCOUNT_ID), "pw", "srv")
    # Emrin piyasası kapalıyken istek gönderilmez: her turda reddedilirdi
    assert (order in fake_mt5.orders) is not market_open and len(fake_mt5.sent) == int(market_open)


def test_start_waits_when_the_list_cannot_be_read_and_fails_for_an_unknown_name(fake_mt5, monkeypatch):
    real = fake_mt5.symbols_get
    monkeypatch.setattr(fake_mt5, "symbols_get", lambda: None)
    assert _start(fake_mt5, monkeypatch, [make_zone(symbol="usousd")])
    assert state.active_symbols == set()
    monkeypatch.setattr(fake_mt5, "symbols_get", real)
    wrappers.load_dynamic_settings()
    assert state.active_symbols == {"USOUSD"}
    assert not _start(fake_mt5, monkeypatch, [make_zone(symbol="NOPE")])


def test_stream_finds_the_price_of_the_brokers_name(monkeypatch, tmp_path):
    from src.api import ws_server

    path = tmp_path / "met.json"
    path.write_text(json.dumps({"symbol_prices": {"AUDUSD": 0.6, "EURUSDm": 1.1}}), encoding="utf-8")
    monkeypatch.setattr(ws_server, "is_bot_running", lambda _acc: True)
    monkeypatch.setattr(ws_server, "get_metrics_path", lambda _acc: str(path))
    payload = ws_server.read_bot_metrics("1", "EURUSDM")
    assert (payload["symbol"], payload["price"]) == ("EURUSDM", 1.1)
