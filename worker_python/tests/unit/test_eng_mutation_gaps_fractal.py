"""Fraktal girişinde denetimin (1227-A3) mutasyonlarla bulduğu test boşlukları: ENG-19, ENG-20, ENG-22, ENG-23.

Kursbild wie in test_eng_fractal_entry.py: oberes Fraktal bei 97,6, unteres bei 96,5 (USOUSD, H4).
"""
import pytest

from src.core.grid_execution.fractal_signals import find_fractals, parabolic_sar
from tests.helpers import MAGIC_ZONE_1
from tests.unit.test_eng_fractal_entry import _broker_clock, bars, order_of, setup  # noqa: F401  (Fixture)

RISING = [(95.5 + 0.05 * i, 95.3 + 0.05 * i) for i in range(30)]
FALLING = [(98.5 - 0.05 * i, 98.3 - 0.05 * i) for i in range(30)]


# --------------------------------------------------------------------------- ENG-19
@pytest.mark.feature("ENG-19")
def test_gleich_hoch_und_tief_beim_zweiten_linken_nachbarn_ist_ein_fraktal():
    # MT5 Fractals.mq5: >= (bzw. <=) für BEIDE linken Kerzen, auch die zweite
    ups, _ = find_fractals(bars([(12, 9), (11, 9), (12, 9), (11, 9), (10, 9)]))
    assert [(f.index, f.price) for f in ups] == [(2, 12)]
    _, downs = find_fractals(bars([(12, 8), (12, 9), (12, 8), (12, 9), (12, 10)]))
    assert [(f.index, f.price) for f in downs] == [(2, 8)]


# Schritt 0,1, Maximum 0,2, Handrechnung Wilder (kurz): Start SAR 100, EP 98.
# Das erste neue Tief (95) hebt den Faktor auf 0,2 = Maximum; jedes weitere Tief darf ihn nicht erhöhen.
SHORT = [(100, 99), (99, 98), (96, 95), (93, 92), (90, 89)]
SHORT_SAR = [100, 100, 99, 97.6, 95.88]  # 97,6 = 99 + 0,2 × (92 − 99); 95,88 = 97,6 + 0,2 × (89 − 97,6)


@pytest.mark.feature("ENG-19")
@pytest.mark.parametrize("mirror", [False, True], ids=["short", "long"])
def test_parabolic_sar_beschleunigung_bleibt_beim_maximum(mirror):
    # Long ist das Spiegelbild um 100 (Preis v → 200 − v)
    hl = [(200 - lo, 200 - h) for h, lo in SHORT] if mirror else SHORT
    sar, longs = parabolic_sar(bars(hl), 0.1, 0.2)
    expected = [200 - v for v in SHORT_SAR] if mirror else SHORT_SAR
    assert sar[1:] == pytest.approx(expected)
    assert longs[1:] == [mirror] * len(SHORT)


# --------------------------------------------------------------------------- ENG-22
@pytest.mark.feature("ENG-22")
def test_sl_gegenfraktal_einer_sell_order_liegt_ueber_dem_oberen_fraktal(fake_mt5):
    setup(fake_mt5, order_type="SELL", fractal_sl_mode="opposite_fractal").tick()
    sell = order_of(fake_mt5, fake_mt5.ORDER_TYPE_SELL_STOP)
    assert sell.price_open == pytest.approx(96.5)
    assert sell.sl == pytest.approx(97.65)  # oberes Fraktal 97,6 PLUS Puffer 0,05
    assert sell.tp == pytest.approx(94.2)  # 96,5 − 2 × 1,15


# --------------------------------------------------------------------------- ENG-20: Abstand zum Einstieg
# Stops Level 100 Points = 0,1. Eine Sell-Order füllt am Bid, also zählt der Abstand zum Bid.
# Spread hier 0,1: mit dem Ask gerechnet käme die jeweils andere Antwort heraus.
@pytest.mark.feature("ENG-20")
def test_sell_stop_wartet_wenn_der_bid_naeher_als_stops_level_ist(fake_mt5):
    h = setup(fake_mt5, order_type="SELL")
    fake_mt5.symbols["USOUSD"].trade_stops_level = 100
    fake_mt5.set_price("USOUSD", 96.55, 96.65, fill=False)  # Bid 0,05 über 96,5
    h.tick()
    assert fake_mt5.orders == []
    fake_mt5.set_price("USOUSD", 96.65, 96.75, fill=False)  # Bid 0,15 über 96,5
    h.tick()
    assert order_of(fake_mt5, fake_mt5.ORDER_TYPE_SELL_STOP).price_open == pytest.approx(96.5)


@pytest.mark.feature("ENG-20")
def test_sell_limit_kommt_wenn_der_bid_weit_genug_ist(fake_mt5):
    h = setup(fake_mt5, order_type="SELL", fractal_order_mode="rebound", fractal_sl_buffer=0.2)
    fake_mt5.symbols["USOUSD"].trade_stops_level = 100
    fake_mt5.set_price("USOUSD", 97.45, 97.55, fill=False)  # Bid 0,15 unter 97,6; Ask nur 0,05
    h.tick()
    assert order_of(fake_mt5, fake_mt5.ORDER_TYPE_SELL_LIMIT).price_open == pytest.approx(97.6)


# --------------------------------------------------------------------------- ENG-23: SAR nachziehen
@pytest.mark.feature("ENG-23")
def test_sar_zieht_den_sl_einer_sell_position_nur_nach_unten(fake_mt5):
    h = setup(fake_mt5, FALLING, order_type="SELL", fractal_sl_mode="sar")
    fake_mt5.set_price("USOUSD", 96.7, 96.71)  # unter der letzten Kerze
    sell = fake_mt5.POSITION_TYPE_SELL
    loose = fake_mt5.add_position("USOUSD", sell, 98.0, sl=110.0, magic=MAGIC_ZONE_1)
    none = fake_mt5.add_position("USOUSD", sell, 98.0, sl=0.0, magic=MAGIC_ZONE_1)
    tight = fake_mt5.add_position("USOUSD", sell, 98.0, sl=96.73, magic=MAGIC_ZONE_1)  # enger als jeder SAR hier
    h.tick()
    assert loose.sl == none.sl
    # Wilder: der SAR liegt nie innerhalb der letzten zwei Kerzen (Hochs 97,10 und 97,05)
    assert 97.1 <= loose.sl < 98.5
    assert tight.sl == pytest.approx(96.73)  # nie in Verlustrichtung zurück


@pytest.mark.feature("ENG-23")
@pytest.mark.parametrize("direction", ["BUY", "SELL"])
def test_sar_zieht_nicht_naeher_als_stops_level(fake_mt5, direction):
    buy = direction == "BUY"
    series = RISING if buy else FALLING
    sar = round(parabolic_sar(bars(series), 0.02, 0.2)[0][-1], 3)  # nur Ausgangslage: wo der Kurs stehen muss
    h = setup(fake_mt5, series, order_type=direction, fractal_sl_mode="sar")
    fake_mt5.symbols["USOUSD"].trade_stops_level = 100  # 0,1

    def quote(distance):  # Kurs der Ausstiegsseite (Buy: Bid, Sell: Ask) im Abstand `distance` zum SAR
        if buy:
            fake_mt5.set_price("USOUSD", round(sar + distance, 3), round(sar + distance + 0.01, 3))
        else:
            fake_mt5.set_price("USOUSD", round(sar - distance - 0.01, 3), round(sar - distance, 3))

    quote(0.05)
    old_sl = 90.0 if buy else 110.0
    pos_type = fake_mt5.POSITION_TYPE_BUY if buy else fake_mt5.POSITION_TYPE_SELL
    pos = fake_mt5.add_position("USOUSD", pos_type, 96.0 if buy else 98.0, sl=old_sl, magic=MAGIC_ZONE_1)
    h.tick()
    assert pos.sl == old_sl  # näher als der Broker erlaubt: nichts senden
    assert not [r for r in fake_mt5.sent if r["action"] == fake_mt5.TRADE_ACTION_SLTP]

    quote(0.2)
    h.tick()
    assert pos.sl == pytest.approx(sar)
