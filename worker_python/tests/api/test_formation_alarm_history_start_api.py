"""FRM-81: alarm okuması gerçek `market_sync.get_rates` ile (bulgu 1227-A3.13): geçmişin başlangıcı boşluk değildir."""
from types import SimpleNamespace

import pytest

from src.utils.formation_alarm import FormationAlarmWorker
from tests.api.conftest import TEST_ACCOUNT_ID, account
from tests.api.test_market_db_api import DAY, MON, SYMBOL, broker  # noqa: F401

pytestmark = pytest.mark.feature("FRM-81")

FROM = MON - 1100 * DAY


def read_d1(broker, days):
    """`days`: MT5'in D1 mumu olan günleri (MON'dan geriye)."""
    bars = [{"time": MON - n * DAY, "open": 1.0, "high": 2.0, "low": 0.5, "close": 1.5, "tick_volume": 1, "spread": 1} for n in sorted(days, reverse=True)]
    broker.set_rates(SYMBOL, broker.TIMEFRAME_D1, bars)
    svc = SimpleNamespace(call=lambda cmd, **fields: {"to": MON, "requests": [{"tf": "D1", "from": FROM, "to": MON}]})
    return FormationAlarmWorker(service=svc)._read_symbol(account(), TEST_ACCOUNT_ID, SYMBOL, float(MON), 0, MON)


def test_history_that_starts_inside_the_window_is_read(broker):
    for _ in range(2):  # ikinci okuma aralıkları veritabanından alır
        read = read_d1(broker, range(0, 101))
        assert read is not None
        pages = read["pages"]["D1"]
        assert sum(len(p["t"]) for p in pages) == 100 and all(p["missing"] == [] for p in pages)


# Tek MT5 cevabı içindeki delik `complete` sayılır (classify); delik D1 parça sınırına (MON − 100 gün) denk gelince bildirilir
@pytest.mark.parametrize("days", [[*range(0, 90), *range(110, 201)], [0, *range(10, 101)]], ids=["middle", "end"])
def test_a_real_hole_is_still_unreadable(broker, days):
    assert read_d1(broker, days) is None
