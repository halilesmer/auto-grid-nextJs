"""FRM-95 (1229-A3.13.11): eingeladene Empfänger bekommen den Formations-Stop immer, auch wenn er beim Benutzer wegen „İşlemdekiler · Stop“ (FRM-86)
unterdrückt ist. Echtes Deno, die Warteschlange wird gelesen, nichts gesendet."""
import json
import sqlite3

import pytest

from src.utils import formation_alarm_db as db
from src.utils import telegram_bot
from src.utils import telegram_db as tdb
from src.utils import telegram_guests as guests
from tests.scan_service_helpers import shared_deno_dir  # noqa: F401
from tests.unit.test_entered_trades_alarm import ENTRY, H1, MINE, Entered, alarm, mark, record
from tests.unit.test_formation_alarm_worker import FAV_ROWS, hit
from tests.unit.test_telegram_recipients import BROKER, OWNER, alarm_file, deliver, link, notice  # noqa: F401
from tests.telegram_helpers import NOW, Clock

pytestmark = pytest.mark.feature("FRM-95")

ANNA = 2001


def guest():
    code = guests.new_invite_code()
    guests.create_invite(OWNER, code, NOW, "Halil")
    assert guests.accept_invite(code, ANNA, "Anna", "tr", NOW)[0] == "joined"


def queued(recipient: bool):
    conn = sqlite3.connect(db.get_formation_alarm_db_path())
    try:
        found = conn.execute(f"SELECT payload FROM tg_outbox WHERE recipient_id IS {'NOT ' if recipient else ''}NULL ORDER BY id").fetchall()
    finally:
        conn.close()
    return [p for p in (json.loads(r[0]) for r in found) if p["kind"] == "notice"]


def events(recipient: bool):
    return [p["notice"]["events"] for p in queued(recipient)]


@pytest.fixture
def h(tmp_path, monkeypatch, shared_deno_dir):  # noqa: F811
    monkeypatch.setattr(telegram_bot, "configured", lambda: True)
    x = Entered(tmp_path, monkeypatch, shared_deno_dir)
    x.path = {}
    link()
    guest()
    yield x
    x.svc.close()


def settings(h, telegram=True, **stages):
    h.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS, "formation_alarm": {**alarm(**stages, **MINE), "telegram": telegram}}


def formation(points, kind):
    base = hit("ABCD", "H1", "forming" if kind is None else "valid", points)
    if kind is None:
        return base
    trade = {"entry": 1.1, "entryIdx": 3, "stop": 1.09, "status": {"kind": kind, "stopNow": 1.09, "entryTime": ENTRY}}
    return {**base, "candidate": {**base["candidate"], "trade": trade}}


def stop_later(h, first):
    """Markierter Handel: erster Lauf mit `first`, danach ist er ausgestoppt (Kerze und Treffer)."""
    mark(record(form="ABCD"))
    h.hits = [first]
    h.run()
    h.candle(5, 1.1, 1.085, 1.086)
    h.now = ENTRY + 6 * H1 + 5
    h.hits = [formation(["A", "B", "C", "D"], "stopped")]
    h.run()


def test_a_stop_that_is_the_only_event_still_reaches_the_invited_person(h):
    settings(h, stop=True)
    stop_later(h, formation(["A", "B", "C", "D"], "open"))
    assert h.events() == [["myStop"]]  # der Benutzer: wie bisher, kein zweiter Stop, kein Verlaufseintrag
    assert events(False) == [["myStop"]]
    assert events(True) == [["stop"]]
    assert queued(True)[0]["trade"]["stop"] == 1.09 and "entry" not in queued(True)[0]


def test_the_stop_is_taken_out_only_of_the_users_message(h):
    settings(h, stop=True, valid=True, target=True)
    stop_later(h, formation(["A", "B", "C"], None))
    assert [e for e in h.events() if e != ["myStop"]] == [["valid", "target"]]
    assert [e for e in events(False) if e != ["myStop"]] == [["valid", "target"]]
    assert events(True) == [["valid", "target", "stop"]]


@pytest.mark.parametrize("off", ["stage", "telegram"])
def test_without_the_stop_stage_or_the_telegram_channel_nothing_goes_out(h, off):
    settings(h, telegram=off != "telegram", stop=off != "stage")
    stop_later(h, formation(["A", "B", "C", "D"], "open"))
    assert h.events() == [["myStop"]] and events(True) == []


@pytest.mark.parametrize("muted_first", [True, False])
def test_the_same_stop_from_two_accounts_goes_out_once(alarm_file, muted_first):  # noqa: F811
    link()
    guest()
    full = {**notice(events=("target", "stop"), trade={"entry": 1.1, "stop": 1.09}), "key": "ABCD|H1|EURUSD|buy|1"}
    clock = Clock(NOW)

    def muted():
        rest = {**full, "events": ["target"]}
        tdb._transaction(lambda conn: tdb.enqueue_notices(conn, OWNER, [2], [rest], "Demo Konto", BROKER, clock.now, "turn-1", [full]))

    def plain():
        deliver(clock, [full], ids=[1])

    for step in (muted, plain) if muted_first else (plain, muted):
        step()
    tdb.release_held(clock.now)
    assert events(True) == [["target", "stop"]]
