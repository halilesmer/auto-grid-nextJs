"""ENG-17 Grid-Abstand nach Verlust ($): Betrag → Preisabstand je Lot."""
import pytest

from src.core.grid_execution.config import extract_zone_config, money_to_price_distance
from src.core.grid_execution.exceptions import InvalidZoneConfigError
from tests.helpers import EngineHarness, make_zone, prices


def _cfg(fake_mt5, **zone):
    return extract_zone_config(make_zone(**zone), 0, symbol_infos=dict(fake_mt5.symbols), mt5=fake_mt5)


@pytest.mark.feature("ENG-17")
def test_betrag_wird_mit_tick_wert_in_preisabstand_umgerechnet(fake_mt5):
    # EURUSD: 1 Lot, 1 Tick (0,00001) = 1 $ → 0,10 Lot verliert 10 $ nach 0,00100
    fake_mt5.add_symbol("EURUSD", bid=1.10000, digits=5, point=0.00001,
                        trade_tick_size=0.00001, trade_tick_value=1.0, trade_contract_size=100000)
    assert money_to_price_distance(10, 0.10, "EURUSD", dict(fake_mt5.symbols)) == pytest.approx(0.001)
    # Doppelte Lotgröße → halber Abstand
    assert money_to_price_distance(10, 0.20, "EURUSD", dict(fake_mt5.symbols)) == pytest.approx(0.0005)


@pytest.mark.feature("ENG-17")
def test_ohne_tick_wert_gilt_die_gewinnrechnung_und_rundung_auf_point(fake_mt5):
    # USOUSD im Fixture: Kontrakt 1000, point 0,001 → 0,01 Lot = 10 $ je 1,0 Preis
    symbols = dict(fake_mt5.symbols)
    assert money_to_price_distance(1, 0.01, "USOUSD", symbols, mt5=fake_mt5) == pytest.approx(0.1)
    # Winziger Betrag → mindestens 1 point
    assert money_to_price_distance(0.0001, 0.01, "USOUSD", symbols, mt5=fake_mt5) == pytest.approx(0.001)
    assert money_to_price_distance(1, 0.01, "UNBEKANNT", symbols, mt5=fake_mt5) is None


@pytest.mark.feature("ENG-17")
def test_zone_config_rechnet_grid_und_pullback_je_seite_um(fake_mt5):
    cfg = _cfg(fake_mt5, step_by_loss=True, sync_buy_sell=False, grid_step=1, lot_size=0.01,
               sell_grid_step=1, sell_lot_size=0.02, pullback_distance=5, sell_pullback_distance=0)
    assert cfg.step_by_loss is True
    assert cfg.grid_step == pytest.approx(0.1)
    assert cfg.sell_grid_step == pytest.approx(0.05)
    assert cfg.pullback_distance == pytest.approx(0.5)
    assert cfg.sell_pullback_distance == 0.0  # 0 bleibt 0 (kein Mindestabstand)


@pytest.mark.feature("ENG-17")
def test_umrechnung_nutzt_den_lot_mit_broker_minimum(fake_mt5):
    # Minimum 0,1 Lot: gehandelt wird 0,1 (nicht 0,01) – der $-Abstand muss dafür gelten
    fake_mt5.add_symbol("EURUSD", bid=1.10000, digits=5, point=0.00001, volume_min=0.1, volume_step=0.1,
                        trade_tick_size=0.00001, trade_tick_value=1.0, trade_contract_size=100000)
    cfg = _cfg(fake_mt5, symbol="EURUSD", step_by_loss=True, grid_step=10, lot_size=0.01,
               pullback_distance=0, take_profit=0)
    assert cfg.lot_size == 0.1
    assert cfg.grid_step == pytest.approx(0.001)  # 10 $ bei 0,1 Lot (nicht 0,01 → 0,01)


@pytest.mark.feature("ENG-17")
def test_ohne_checkbox_bleiben_preisabstaende_unveraendert(fake_mt5):
    cfg = _cfg(fake_mt5, grid_step=1, pullback_distance=5)
    assert (cfg.step_by_loss, cfg.grid_step, cfg.pullback_distance) == (False, 1.0, 5.0)


@pytest.mark.feature("ENG-17")
def test_fehlende_symbolinfo_lehnt_zone_ab():
    with pytest.raises(InvalidZoneConfigError):
        extract_zone_config(make_zone(step_by_loss=True), 0, symbol_infos={})


@pytest.mark.feature("ENG-17")
def test_engine_setzt_orders_im_verlust_abstand(fake_mt5):
    # 1 $ bei 0,01 Lot = 0,1 Preis → gleiche Level wie grid_step 0,1 im Preis-Modus
    zone = make_zone(step_by_loss=True, grid_step=1, lot_size=0.01, levels_below=3, levels_above=0)
    EngineHarness(fake_mt5, [zone]).tick()
    assert prices(fake_mt5.orders) == [96.7, 96.8, 96.9]


def _usdjpy(fake_mt5):
    return fake_mt5.add_symbol("USDJPY", bid=155.0, digits=3, point=0.001, trade_contract_size=100000.0,
                               trade_tick_size=0.001, trade_tick_value=0.0,
                               currency_base="USD", currency_profit="JPY")


@pytest.mark.feature("ENG-17")
def test_tick_wert_null_nutzt_die_gewinnrechnung_des_terminals(fake_mt5):
    info = _usdjpy(fake_mt5)
    d0 = money_to_price_distance(10, 0.01, "USDJPY", {"USDJPY": info}, mt5=fake_mt5)
    info.trade_tick_value = 0.645
    d1 = money_to_price_distance(10, 0.01, "USDJPY", {"USDJPY": info}, mt5=fake_mt5)
    assert d0 == pytest.approx(d1, rel=0.01)
    assert d0 == pytest.approx(1.55, rel=0.01)


@pytest.mark.feature("ENG-17")
def test_ohne_tick_wert_und_gewinnrechnung_keine_kontraktgroesse(fake_mt5):
    info = _usdjpy(fake_mt5)
    fake_mt5.profit_calc_fails = True
    assert money_to_price_distance(10, 0.01, "USDJPY", {"USDJPY": info}, mt5=fake_mt5) is None


@pytest.mark.feature("ENG-17")
def test_zone_ohne_punktwert_setzt_keine_orders_und_loggt_einmal(fake_mt5):
    from src.core.grid_execution import handler

    fake_mt5.profit_calc_fails = True
    lines = []

    zone = make_zone(step_by_loss=True, grid_step=1)
    for _ in range(3):
        handler.handle_sliding_grid(fake_mt5, zone, 0, [], [], dict(fake_mt5.symbols), {}, {}, 97.0,
                                    lambda msg, level="INFO": lines.append(msg))
    assert not fake_mt5.sent
    assert len([m for m in lines if "USOUSD" in m]) == 1


@pytest.mark.feature("ENG-17")
def test_terminal_punktwert_bleibt_fest_wenn_der_kurs_wandert(fake_mt5):
    # Gewinnwährung JPY: die Gewinnrechnung hängt am Kurs. Der Abstand darf nicht mit ihm wandern,
    # sonst löscht und setzt der Bot die Orders bei jeder Kursbewegung neu (1227-A3.43)
    _usdjpy(fake_mt5)
    zone = make_zone(symbol="USDJPY", order_type="BUY", step_by_loss=True, grid_step=10, take_profit=10,
                     min_price=150.0, max_price=160.0, levels_below=3, levels_above=0)
    engine = EngineHarness(fake_mt5, [zone])
    engine.tick()
    fake_mt5.add_position("USDJPY", fake_mt5.POSITION_TYPE_BUY, 155.0, tp=0.0, magic=200001)
    engine.tick()
    tp = fake_mt5.robot_positions(200001)[0].tp
    engine.tick()
    sent = len(fake_mt5.sent)
    fake_mt5.set_price("USDJPY", 156.0, fill=False)
    engine.tick()
    assert fake_mt5.robot_positions(200001)[0].tp == tp
    assert [r for r in fake_mt5.sent[sent:] if r["action"] == fake_mt5.TRADE_ACTION_SLTP] == []
    fake_mt5.set_price("USDJPY", 155.0, fill=False)
    engine.tick()
    fake_mt5.set_price("USDJPY", 155.02, fill=False)
    engine.tick()
    sent = len(fake_mt5.sent)
    fake_mt5.set_price("USDJPY", 155.5, fill=False)
    fake_mt5.set_price("USDJPY", 155.02, fill=False)
    engine.tick()
    assert len(fake_mt5.sent) == sent


@pytest.mark.feature("ENG-17")
def test_terminal_punktwert_auch_bei_winzigem_kontrakt(fake_mt5):
    # 1 Lot × 100 Points wären 0,001 $ → auf Cent 0; mit dem größten Lot bleibt der Wert messbar
    info = fake_mt5.add_symbol("MICRO", bid=1.0, digits=5, point=0.00001, trade_contract_size=1.0,
                               volume_max=1000.0)
    assert money_to_price_distance(0.01, 1.0, "MICRO", {"MICRO": info}, mt5=fake_mt5) == pytest.approx(0.01)
