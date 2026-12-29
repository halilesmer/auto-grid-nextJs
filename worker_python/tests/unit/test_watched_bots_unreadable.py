"""BOT-07: an unreadable watched_bots.json is not overwritten (audit 1227-A3, open point of PR 939)."""
import builtins
import json
from pathlib import Path

import pytest

import src.utils.bot_watchdog as wd
import src.utils.paths as paths
from tests.api.test_unreadable_files_api import _lock_reads

pytestmark = pytest.mark.feature("BOT-07")

STORED = {"1001": "Auto Grid", "2002": "Auto Grid"}
DAMAGE = {"truncated": '{"1001": "Au', "empty": "", "list": "[1]"}


@pytest.fixture
def path():
    wd._watched.clear()
    yield Path(paths.get_watched_bots_path())
    wd._watched.clear()
    wd.load_persisted()  # leaves no "unreadable" state for the next test


@pytest.mark.parametrize("damage", DAMAGE.values(), ids=DAMAGE.keys())
def test_damaged_file_is_not_overwritten(path, damage):
    path.write_text(damage, encoding="utf-8")
    assert wd.load_persisted() == {}
    wd.watch("3003")
    wd.unwatch("3003")
    assert path.read_text(encoding="utf-8") == damage


def test_locked_at_start_keeps_the_old_entries(path, monkeypatch):
    path.write_text(json.dumps(STORED), encoding="utf-8")
    with monkeypatch.context() as m:
        _lock_reads(m, path)
        assert wd.load_persisted() == {}
    wd.watch("3003")
    assert json.loads(path.read_text(encoding="utf-8")) == {**STORED, "3003": "Auto Grid"}
    wd.unwatch("2002")  # stop of a bot that was never resumed
    assert json.loads(path.read_text(encoding="utf-8")) == {"1001": "Auto Grid", "3003": "Auto Grid"}


def test_stop_while_locked_stays_stopped(path, monkeypatch):
    path.write_text(json.dumps(STORED), encoding="utf-8")
    with monkeypatch.context() as m:
        _lock_reads(m, path)
        assert wd.load_persisted() == {}
        wd.unwatch("2002")
    wd.watch("3003")
    assert json.loads(path.read_text(encoding="utf-8")) == {"1001": "Auto Grid", "3003": "Auto Grid"}


def test_short_lock_is_waited_for(path, monkeypatch):
    path.write_text(json.dumps(STORED), encoding="utf-8")
    with monkeypatch.context() as m:
        _lock_reads(m, path, times=2)
        assert wd.load_persisted() == STORED


def test_deleted_damaged_file_is_written_again(path):
    path.write_text("{", encoding="utf-8")
    wd.load_persisted()
    path.unlink()
    wd.watch("3003")
    assert json.loads(path.read_text(encoding="utf-8")) == {"3003": "Auto Grid"}


def test_unreadable_accounts_at_start_keeps_the_entries(path, monkeypatch):
    """startup_maintenance stops before the resume: a later Start must not drop the other bots."""
    from src.api import bot_control

    path.write_text(json.dumps(STORED), encoding="utf-8")
    persisted = wd.load_persisted()

    def broken():
        raise OSError("locked")

    monkeypatch.setattr(bot_control, "_load_accounts", broken)
    bot_control.startup_maintenance(persisted)
    wd.watch("3003")
    assert json.loads(path.read_text(encoding="utf-8")) == {**STORED, "3003": "Auto Grid"}
