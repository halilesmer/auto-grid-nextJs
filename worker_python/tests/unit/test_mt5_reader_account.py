"""FRM-79: der Job `account_snapshot` läuft in der Spur `account`, ein Zeitlimit überspringt das Konto, der API-Lock bleibt frei."""
import threading

import pytest

from src.utils import mt5_connection as mc
from src.utils import mt5_reader

pytestmark = pytest.mark.feature("FRM-79")


def test_job_and_lane_are_registered():
    assert mt5_reader.JOBS["account_snapshot"] == "src.utils.manual_positions:account_snapshot"
    assert mt5_reader.LANES["account"] == 1


def test_account_lane_runs_in_its_own_process_without_the_api_lock(monkeypatch):
    monkeypatch.setenv("MT5_READER", "process")
    monkeypatch.setenv("MT5_READER_EXTRA_JOBS", "account_snapshot=tests.fakes.reader_jobs:snapshot_stub")
    monkeypatch.setattr(mt5_reader, "_pools", {})
    got = {}
    try:
        with mc._MT5_LOCK:  # API-Prozess hält die Verbindung: der Leser wartet nicht darauf
            t = threading.Thread(target=lambda: got.update(mt5_reader.run("account_snapshot", ({"id": "7"}, 5), 30, lane="account")))
            t.start()
            t.join(40)
        import os
        assert got["since"] == 5 and got["account"] == "7" and got["pid"] != os.getpid()
    finally:
        for pool in mt5_reader._pools.values():
            pool.close()


def test_account_lane_does_not_wait_for_a_busy_reader(monkeypatch):
    calls = []

    class Pool:
        def call(self, job, args, timeout, wait_busy=True):
            calls.append(wait_busy)
            raise mt5_reader.ReaderTimeout("x")

    monkeypatch.setenv("MT5_READER", "process")
    monkeypatch.setattr(mt5_reader, "_pools", {"account": Pool()})
    with pytest.raises(mt5_reader.ReaderTimeout):
        mt5_reader.run("account_snapshot", ({}, None), 1, lane="account")
    assert calls == [False]


def test_hung_terminal_of_one_account_does_not_block_the_others(monkeypatch):
    """Jedes Konto hat seinen eigenen Leser: hängt ein Terminal, antworten die anderen Konten sofort."""
    import time

    monkeypatch.setenv("MT5_READER", "process")
    monkeypatch.setenv("MT5_READER_EXTRA_JOBS", "account_snapshot=tests.fakes.reader_jobs:snapshot_stub")
    monkeypatch.setattr(mt5_reader, "_pools", {})
    try:
        with pytest.raises(mt5_reader.ReaderTimeout):
            mt5_reader.run("account_snapshot", ({"id": "slow", "sleep": 5}, None), 1, lane="account", key="slow")
        t0 = time.monotonic()
        out = mt5_reader.run("account_snapshot", ({"id": "fast"}, None), 20, lane="account", key="fast")
        assert out["account"] == "fast" and time.monotonic() - t0 < 4  # Start eines eigenen Prozesses, kein Warten auf "slow"
        # Der Leser von "slow" ist weiter belegt: ein zweiter Abruf dort fällt sofort heraus, statt zu warten
        t1 = time.monotonic()
        with pytest.raises(mt5_reader.ReaderTimeout):
            mt5_reader.run("account_snapshot", ({"id": "slow", "sleep": 5}, 1), 10, lane="account", key="slow")
        assert time.monotonic() - t1 < 2
        # Pool- und Prozessname tragen eine Prüfsumme, nicht die Kontokennung
        assert all("slow" not in r.name and "fast" not in r.name for p in mt5_reader._pools.values() for r in p.readers)
    finally:
        for pool in mt5_reader._pools.values():
            pool.close()
