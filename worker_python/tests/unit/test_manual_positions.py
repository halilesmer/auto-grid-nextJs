"""FRM-79: elle pozisyonlar, bekleyen emirler ve kapananlar (fake_mt5); robot magic'i sayılmaz, yalnız okuma."""
import pytest

from src.utils import manual_positions as mp
from tests.fakes.fake_mt5 import FakeMT5

pytestmark = pytest.mark.feature("FRM-79")

T0 = 1_760_000_000


@pytest.fixture
def broker():
    fake = FakeMT5()
    fake.account.login = 1001
    fake.account.currency = "EUR"
    fake.add_symbol("EURUSD", 1.1, digits=5, point=0.00001)
    fake.ticks["EURUSD"].time = T0 + 5000
    return fake


ACCOUNT = {"id": "1001", "login": 1001}


def test_robot_magic_is_not_listed_and_fields_are_plain(broker):
    manual = broker.add_position("EURUSD", broker.POSITION_TYPE_BUY, 1.1, volume=0.2, profit=12.5)
    manual.time = T0 + 100
    broker.add_position("EURUSD", broker.POSITION_TYPE_SELL, 1.2, magic=200000, profit=1)
    broker.add_position("EURUSD", broker.POSITION_TYPE_SELL, 1.2, magic=200999, profit=1)
    edge = broker.add_position("EURUSD", broker.POSITION_TYPE_SELL, 1.3, magic=201000, profit=-3)  # robot aralığının dışı
    broker.add_order("EURUSD", broker.ORDER_TYPE_SELL_LIMIT, 1.15, volume=0.1)
    broker.add_order("EURUSD", broker.ORDER_TYPE_BUY_STOP, 1.16, magic=200500)
    snap = mp.collect(broker, ACCOUNT, None)
    assert [p["ticket"] for p in snap["positions"]] == [manual.ticket, edge.ticket]
    assert snap["positions"][0] == {"ticket": manual.ticket, "symbol": "EURUSD", "side": "buy", "volume": 0.2, "price_open": 1.1,
                                    "time": T0 + 100, "profit": 12.5}
    assert [(o["side"], o["type"], o["price"]) for o in snap["orders"]] == [("sell", 3, 1.15)]
    assert snap["currency"] == "EUR" and snap["closed"] == [] and "login" not in str(snap)


def _close(broker, pos_ticket, t_open, t_close, profit, magic=0, commission=-0.5):
    broker.positions = [p for p in broker.positions if p.ticket != pos_ticket]
    broker.add_deal("EURUSD", 0, 0, t_open, volume=0.1, price=1.1, position_id=pos_ticket, magic=magic)
    broker.add_deal("EURUSD", 1, 1, t_close, volume=0.1, price=1.12, profit=profit, commission=commission, position_id=pos_ticket, magic=magic)


def test_closed_manual_positions_since_a_time_with_money_result(broker):
    _close(broker, 501, T0, T0 + 1000, 20.0)
    _close(broker, 502, T0, T0 + 3000, -8.0)
    _close(broker, 503, T0, T0 + 3500, 5.0, magic=200010)  # robot
    broker.add_deal("EURUSD", 2, 0, T0 + 3600, profit=100.0)  # bakiye hareketi
    assert mp.collect(broker, ACCOUNT, T0 + 2000)["closed"] == [
        {"ticket": 502, "symbol": "EURUSD", "side": "buy", "volume": 0.1, "price_open": 1.1, "price_close": 1.12,
         "time_open": T0, "time_close": T0 + 3000, "profit": -8.5},
    ]
    assert [c["ticket"] for c in mp.collect(broker, ACCOUNT, T0 - 1)["closed"]] == [501, 502]
    assert mp.collect(broker, ACCOUNT, T0 + 3000)["closed"] == []  # imleç dışlayıcı


def test_partially_closed_position_is_not_closed(broker):
    pos = broker.add_position("EURUSD", broker.POSITION_TYPE_BUY, 1.1)
    broker.add_deal("EURUSD", 0, 0, T0, volume=0.2, price=1.1, position_id=pos.ticket)
    broker.add_deal("EURUSD", 1, 1, T0 + 100, volume=0.1, price=1.12, profit=2, position_id=pos.ticket)
    assert mp.collect(broker, ACCOUNT, T0 - 1)["closed"] == []


def test_broker_now_follows_the_tick_clock(broker):
    assert abs(mp.collect(broker, ACCOUNT, None)["now"] - (T0 + 5000)) < 5


def test_other_account_gives_no_data(broker):
    from src.utils import mt5_market as mm
    with pytest.raises(mm.MarketDataError):
        mp.collect(broker, {"id": "9", "login": 999}, None)
