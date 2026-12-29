"""FRM-81 (1222): Alarmın broker saati, piyasa kapalıyken bayat tick'ten ölçülen yanlış farka kanmaz.

VPS 2026-12-20/22: hafta sonu bayat tick her yarım saatte ~4 dk "güvenilir" sayıldı (ör. −34,5 sa); bu fark `/clock` belleğine ve
`broker_offset_log`'a girdi. Alarm dilimi ~34,5 sa geride kaldı: açık piyasada hafta sonu aralığını okudu, sayaç yanlış saydı ya da hiç saymadı.
"""
import time

import pytest

import src.api.market as market
from src.utils import market_db
from src.utils.formation_alarm import FormationAlarmWorker

pytestmark = pytest.mark.feature("FRM-81")

SERVER = "Demo"
ACC = "1001"
HOUR = 3600
DAY = 86400
TRUE = 2 * HOUR  # Brokerabstand (Winterzeit)
BOGUS = -124200  # VPS 2026-12-20: Freitagstick vom Sonntag aus gemessen


@pytest.fixture(autouse=True)
def empty_clock_memory(monkeypatch):
    monkeypatch.setattr(market, "_last_clock", {})


def log_rows(offset: int, start: float, end: float, step: int = 300) -> None:
    t = start
    while t < end:
        market_db.log_broker_offset(SERVER, t, offset)
        t += step


def clock(now: float | None = None) -> tuple[float, int]:
    now = time.time() if now is None else now
    return FormationAlarmWorker()._clock(ACC, SERVER, now)


def test_weekend_memory_with_a_stale_tick_does_not_move_the_alarm_clock():
    """Pazar: `/clock` belleğinde bayat tick'ten −34,5 sa var, kayıtta günlerce 2 sa. Alarm 2 sa kullanır."""
    now = time.time()
    log_rows(TRUE, now - 4 * DAY, now - 2 * DAY)  # Freitag und davor
    market._last_clock[(ACC, SERVER)] = ({"offset_sec": BOGUS, "reliable": True}, time.monotonic())

    # Çağrının hemen önü ve arkası: kayıtların yazılma süresi (yavaş CI'da > 1 sn) ölçüme girmez
    before = time.time()
    server_now, offset = clock(now)
    after = time.time()

    assert offset == TRUE
    assert before + TRUE <= server_now <= after + TRUE


def test_a_short_burst_of_stale_offsets_in_the_log_does_not_win():
    """Son satır bayat bir ölçüm olsa da (piyasa açılırken yine görüldü) günlerdir görülen fark geçerlidir."""
    now = time.time()
    log_rows(TRUE, now - 3 * DAY, now - HOUR)
    log_rows(-167400, now - 10 * 60, now - 6 * 60, step=20)  # 4-Minuten-Fenster, viele Symbole

    assert clock(now)[1] == TRUE


def test_offsets_outside_the_possible_range_never_count():
    now = time.time()
    log_rows(TRUE, now - 2 * DAY, now - DAY, step=3600)
    log_rows(BOGUS, now - DAY, now, step=10)  # mehr Zeilen, aber unmöglich (−34,5 h)

    assert clock(now)[1] == TRUE


def test_daylight_saving_change_is_taken_within_a_day():
    """Yaz saati: 7 gün eski fark çoğunlukta, ama son 24 saatte tam 1 sa farklı değer baskın → yeni değer."""
    now = time.time()
    log_rows(3 * HOUR, now - 7 * DAY, now - 20 * HOUR)
    log_rows(TRUE, now - 6 * HOUR, now)

    assert clock(now)[1] == TRUE


def test_without_a_log_the_measured_clock_is_used():
    now = time.time()
    market._last_clock[(ACC, SERVER)] = ({"offset_sec": TRUE, "reliable": True}, time.monotonic())

    assert clock(now)[1] == TRUE


def test_without_log_and_measurement_the_alarm_uses_utc():
    now = time.time()

    assert clock(now) == (now, 0)
