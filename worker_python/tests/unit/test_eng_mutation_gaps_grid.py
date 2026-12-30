"""Izgara motorunda denetimin (1227-A3) mutasyonlarla bulduğu test boşlukları: ENG-03, ENG-08, ENG-10, ENG-18."""
import pytest

from src.core.grid_zone_selector import is_zone_exited
from tests.helpers import MAGIC_ZONE_1, EngineHarness, make_zone, prices


# --------------------------------------------------------------------------- ENG-18
@pytest.mark.feature("ENG-18")
def test_raster_haengt_an_der_zuletzt_eroeffneten_position(fake_mt5):
    # Zwei offene Käufe abseits des festen Rasters. Der jüngere (nach Zeit, nicht nach Ticket) ist der Anker.
    newer = fake_mt5.add_position("USOUSD", fake_mt5.POSITION_TYPE_BUY, 96.93, magic=MAGIC_ZONE_1)
    older = fake_mt5.add_position("USOUSD", fake_mt5.POSITION_TYPE_BUY, 97.06, magic=MAGIC_ZONE_1)
    newer.time_msc, older.time_msc = 2_000, 1_000
    EngineHarness(fake_mt5, [make_zone(instant_entry=True)]).tick()
    assert fake_mt5.orders
    # Alle Orders liegen ganze Grid-Schritte (0,1) von 96,93 entfernt
    steps = [(o.price_open - 96.93) / 0.1 for o in fake_mt5.orders]
    assert steps == pytest.approx([round(s) for s in steps], abs=1e-6)


# --------------------------------------------------------------------------- ENG-03
@pytest.mark.feature("ENG-03")
def test_ausbruch_stufe_genau_im_pullback_abstand_wird_gesetzt(fake_mt5):
    # Kurs 97,0, Grid 0,1, Pullback 0,5: die erste Order steht genau 0,5 entfernt, näher nichts
    fake_mt5.set_price("USOUSD", 97.0, 97.0, fill=False)
    zone = make_zone(order_type="BOTH", is_breakout=True, pullback_distance=0.5, levels_below=6, levels_above=6)
    EngineHarness(fake_mt5, [zone]).tick()
    sells = [o for o in fake_mt5.orders if o.type == fake_mt5.ORDER_TYPE_SELL_STOP]
    buys = [o for o in fake_mt5.orders if o.type == fake_mt5.ORDER_TYPE_BUY_STOP]
    assert prices(sells) == [96.4, 96.5]
    assert prices(buys) == [97.5, 97.6]


# --------------------------------------------------------------------------- ENG-08
@pytest.mark.feature("ENG-08")
def test_zweite_teilfuellung_wird_bis_zum_urspruenglichen_lot_ergaenzt(fake_mt5):
    # Lot 0,05: erst 0,02 gefüllt → Nachorder 0,03; davon nur 0,01 → Nachorder 0,02 (nicht: nichts)
    h = EngineHarness(fake_mt5, [make_zone(lot_size=0.05, levels_below=1, levels_above=0)])
    h.tick()
    assert [(round(o.price_open, 3), o.volume_initial) for o in fake_mt5.orders] == [(96.9, 0.05)]

    def fill_partly(volume):
        fake_mt5.partial_fill_next(volume)
        fake_mt5.set_price("USOUSD", 96.89, 96.9)  # Ask erreicht 96,9
        fake_mt5.set_price("USOUSD", 96.95, 96.96, fill=False)

    def completion():
        return [o.volume_initial for o in fake_mt5.orders if o.price_open == pytest.approx(96.9)]

    fill_partly(0.02)
    h.tick()
    assert completion() == [pytest.approx(0.03)]
    fill_partly(0.01)
    h.tick()
    assert completion() == [pytest.approx(0.02)]


# --------------------------------------------------------------------------- ENG-10
@pytest.mark.feature("ENG-10")
@pytest.mark.parametrize("price,exited", [(96.0, False), (98.0, False), (95.999, True), (98.001, True)])
@pytest.mark.parametrize("condition", ["Anlık Fiyat", "Mum Kapanışı"])
def test_zonengrenze_selbst_ist_kein_ausstieg(fake_mt5, condition, price, exited):
    zone = make_zone(min_price=96.0, max_price=98.0, exit_condition=condition)
    if condition == "Mum Kapanışı":
        fake_mt5.set_closed_candle("USOUSD", fake_mt5.TIMEFRAME_M15, price)
        current = 97.0
    else:
        current = price
    assert is_zone_exited(fake_mt5, zone, current, "USOUSD") is exited
