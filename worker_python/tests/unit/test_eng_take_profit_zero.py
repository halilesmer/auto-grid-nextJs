"""ENG-05/06/08 Take Profit 0 = kein Take Profit (1227-A3.2): Order, Prüfung, Teilfüllung, Abgleich."""
import pytest

from tests.helpers import MAGIC_ZONE_1, EngineHarness, make_zone


def _tps(orders):
    return [o.tp for o in orders]


@pytest.mark.feature("ENG-05")
def test_tp_null_setzt_grid_orders_ohne_tp(fake_mt5):
    EngineHarness(fake_mt5, [make_zone(order_type="BUY", take_profit=0)]).tick()
    orders = fake_mt5.robot_orders(MAGIC_ZONE_1)
    assert orders and all(tp == 0.0 for tp in _tps(orders))


@pytest.mark.feature("ENG-05")
def test_tp_null_wird_nicht_auf_den_stops_abstand_geschoben(fake_mt5):
    fake_mt5.symbols["USOUSD"].trade_stops_level = 20
    EngineHarness(fake_mt5, [make_zone(order_type="BUY", take_profit=0)]).tick()
    orders = fake_mt5.robot_orders(MAGIC_ZONE_1)
    assert orders and all(tp == 0.0 for tp in _tps(orders))


@pytest.mark.feature("ENG-05")
@pytest.mark.parametrize("tp", [0, -0.5])
def test_verkaufsseite_ohne_tp_auch_bei_negativem_wert(fake_mt5, tp):
    zone = make_zone(order_type="BOTH", sync_buy_sell=False, take_profit=0.2, sell_take_profit=tp,
                     sell_grid_step=0.1)
    EngineHarness(fake_mt5, [zone]).tick()
    sells = [o for o in fake_mt5.robot_orders(MAGIC_ZONE_1) if o.type in fake_mt5.SELL_TYPES]
    buys = [o for o in fake_mt5.robot_orders(MAGIC_ZONE_1) if o.type in fake_mt5.BUY_TYPES]
    assert sells and all(o.tp == 0.0 for o in sells)
    assert buys and all(o.tp == pytest.approx(o.price_open + 0.2) for o in buys)


@pytest.mark.feature("ENG-06")
def test_alte_order_mit_tp_am_einstieg_wird_einmal_ersetzt(fake_mt5):
    zone = make_zone(order_type="BUY", take_profit=0)
    harness = EngineHarness(fake_mt5, [zone])
    harness.tick()
    for order in fake_mt5.orders:  # Stand vor dem Fix: TP = Einstiegspreis
        order.tp = order.price_open
    old = {o.ticket for o in fake_mt5.orders}
    harness.tick()
    new = fake_mt5.robot_orders(MAGIC_ZONE_1)
    assert new and not old & {o.ticket for o in new}
    assert all(tp == 0.0 for tp in _tps(new))
    sent = len(fake_mt5.sent)
    harness.tick()
    harness.tick()
    assert len(fake_mt5.sent) == sent  # danach keine Sende-/Lösch-Schleife


@pytest.mark.feature("ENG-08")
def test_gefuellte_order_bleibt_position_ohne_tp(fake_mt5):
    zone = make_zone(order_type="BUY", take_profit=0, levels_below=3, levels_above=0)
    harness = EngineHarness(fake_mt5, [zone])
    harness.tick()
    fake_mt5.set_price("USOUSD", 96.88)  # Ask 96,89: die oberste Stufe 96,9 füllt
    for _ in range(3):
        harness.tick()
    positions = fake_mt5.robot_positions(MAGIC_ZONE_1)
    assert len(positions) == 1 and positions[0].tp == 0.0
    # Die Stufe mit offener Position gilt als belegt: keine zweite Order auf demselben Preis
    assert not [o for o in fake_mt5.robot_orders(MAGIC_ZONE_1)
                if abs(o.price_open - positions[0].price_open) < 0.05]
    sent = len(fake_mt5.sent)
    harness.tick()
    assert len(fake_mt5.sent) == sent


@pytest.mark.feature("ENG-08")
def test_offene_position_mit_altem_tp_am_einstieg_verliert_ihn(fake_mt5):
    zone = make_zone(order_type="BOTH", take_profit=0, min_price=95, max_price=99)
    fake_mt5.add_position("USOUSD", fake_mt5.POSITION_TYPE_BUY, 96.5, tp=96.5, magic=MAGIC_ZONE_1)
    EngineHarness(fake_mt5, [zone]).tick()
    assert fake_mt5.robot_positions(MAGIC_ZONE_1)[0].tp == 0.0


@pytest.mark.feature("ENG-08")
def test_teilfuellung_wird_ohne_tp_ergaenzt(fake_mt5):
    zone = make_zone(order_type="BUY", take_profit=0, lot_size=0.05)
    fake_mt5.add_position("USOUSD", fake_mt5.POSITION_TYPE_BUY, 96.9, volume=0.02,
                          order_volume=0.05, magic=MAGIC_ZONE_1)
    EngineHarness(fake_mt5, [zone]).tick()
    rest = [o for o in fake_mt5.robot_orders(MAGIC_ZONE_1) if o.price_open == pytest.approx(96.9)]
    assert rest and rest[0].volume_initial == pytest.approx(0.03) and rest[0].tp == 0.0


def _warnings(monkeypatch, tmp_path):
    """Motorun log dosyasındaki "kâr al" satırları: (metin, seviye)."""
    from src.core import grid_helpers

    from src.core.state import state

    # Etiket bot döngüsündeki güncel listeden gelir; test koşumunda liste elle verilir
    monkeypatch.setattr(state, "zones", [{"symbol": "USOUSD"}])
    path = tmp_path / "err.log"
    path.touch()
    monkeypatch.setattr(grid_helpers, "LOG_TO_FILE", True)
    monkeypatch.setattr(grid_helpers, "get_err_log_path", lambda _account: str(path))

    def read():
        out = []
        for line in path.read_text(encoding="utf-8").splitlines():
            if "kâr al 0" in line:
                level = line.split("] [")[1].split("]")[0]
                text = line.split("] ")[-1]
                out.append((text, level))
        return out

    return read


@pytest.mark.feature("ENG-05")
@pytest.mark.parametrize("tp", [0, -0.5])
def test_zone_ohne_tp_warnt_einmal(fake_mt5, monkeypatch, tmp_path, tp):
    lines = _warnings(monkeypatch, tmp_path)
    harness = EngineHarness(fake_mt5, [make_zone(order_type="BUY", take_profit=tp, stop_loss=1.0)])
    for _ in range(3):
        harness.tick()
    assert lines() == [
        ("USOUSD · Setup 1: kâr al 0, bu bölgenin emirleri ve pozisyonları kâr alsız çalışıyor.", "WARN")
    ]


@pytest.mark.feature("ENG-05")
def test_zone_ohne_tp_und_sl_nennt_beides_in_einer_zeile(fake_mt5, monkeypatch, tmp_path):
    lines = _warnings(monkeypatch, tmp_path)
    harness = EngineHarness(fake_mt5, [make_zone(order_type="BUY", take_profit=0, stop_loss=0)])
    harness.tick()
    assert [msg for msg, _ in lines()] == [
        "USOUSD · Setup 1: kâr al 0, bu bölgenin emirleri ve pozisyonları kâr alsız çalışıyor. Zarar durdur da 0."
    ]


@pytest.mark.feature("ENG-05")
def test_nur_eine_seite_ohne_tp_nennt_die_seite(fake_mt5, monkeypatch, tmp_path):
    lines = _warnings(monkeypatch, tmp_path)
    zone = make_zone(order_type="BOTH", sync_buy_sell=False, take_profit=0.2, sell_take_profit=0,
                     sell_grid_step=0.1, stop_loss=1.0, sell_stop_loss=1.0)
    harness = EngineHarness(fake_mt5, [zone])
    harness.tick()
    assert [msg for msg, _ in lines()] == [
        "USOUSD · Setup 1: SELL kâr al 0, bu bölgenin SELL emirleri ve pozisyonları kâr alsız çalışıyor."
    ]


@pytest.mark.feature("ENG-05")
def test_zone_mit_tp_warnt_nicht(fake_mt5, monkeypatch, tmp_path):
    lines = _warnings(monkeypatch, tmp_path)
    harness = EngineHarness(fake_mt5, [make_zone(order_type="BOTH")])
    harness.tick()
    assert not lines()
