"""Unreadable is not empty, second part (audit 1227-A3, open points of PR 939).

The places: ui_state, user_prefs, ui_prefs, account media, favorites, user list, nested settings.
"Unreadable" = locked (PermissionError, Windows), damaged JSON or wrong structure. A missing file is empty.
"""
import json

import pytest

from tests.api.conftest import TEST_ACCOUNT_ID, account
from tests.api.test_unreadable_files_api import _assert_refused, _lock_reads
from tests.api.test_users_api import multi  # noqa: F401  (fixture)
from tests.helpers import make_zone

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16

DAMAGE = {
    "truncated": b'{"0": "PAU',
    "empty": b"",
    "list": b"[1]",
    "not-utf8": b"\xff\xfe{}",
}


@pytest.fixture
def seeded(client, seed_accounts):
    seed_accounts(account(mt5_path=""))
    return client


def _damaged(path, damage, monkeypatch, request_fn, valid):
    """Write the damaged file (or lock a valid one), run the request, return (response, bytes before)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if damage == "locked":
        path.write_bytes(valid)
        with monkeypatch.context() as m:
            _lock_reads(m, path)
            return request_fn(), valid
    path.write_bytes(DAMAGE[damage])
    return request_fn(), DAMAGE[damage]


CASES = [*DAMAGE, "locked"]


# --------------------------------------------------------------------------- ui_state (zone commands)
@pytest.mark.feature("ZON-08")
@pytest.mark.parametrize("damage", CASES)
def test_zone_command_does_not_drop_other_pauses(seeded, worker_dir, monkeypatch, damage):
    from pathlib import Path

    from src.utils.paths import get_ui_state_path

    path = Path(get_ui_state_path(TEST_ACCOUNT_ID))
    response, before = _damaged(
        path, damage, monkeypatch,
        lambda: seeded.post(f"/api/ui-state/{TEST_ACCOUNT_ID}", json={"settings": {"states": {"1": "START"}}}),
        b'{"0": "PAUSE"}',
    )
    _assert_refused(response, path, before)


# --------------------------------------------------------------------------- preferences
@pytest.mark.feature("USR-09")
@pytest.mark.parametrize("damage", CASES)
@pytest.mark.parametrize("method", ["put", "get", "import"])
def test_user_prefs(seeded, monkeypatch, damage, method):
    from pathlib import Path

    from src.utils.paths import get_user_prefs_path

    path = Path(get_user_prefs_path("admin"))
    calls = {
        "put": lambda: seeded.put("/api/me/prefs/theme", json={"value": {"theme": "dark"}}),
        "get": lambda: seeded.get("/api/me/prefs"),
        "import": lambda: seeded.post(f"/api/me/prefs/import-account/{TEST_ACCOUNT_ID}"),
    }
    response, before = _damaged(path, damage, monkeypatch, calls[method], b'{"locale": {"locale": "de"}}')
    _assert_refused(response, path, before)


@pytest.mark.feature("USR-09")
@pytest.mark.parametrize("damage", CASES)
def test_worker_read_of_user_prefs_stays_unknown(worker_dir, monkeypatch, damage):
    """The worker itself (alarm scan, Telegram) gets None, not {}."""
    from pathlib import Path

    from src.api.user_prefs import read_user_prefs
    from src.utils.paths import get_user_prefs_path

    path = Path(get_user_prefs_path("admin"))
    result, before = _damaged(path, damage, monkeypatch, lambda: read_user_prefs("admin"), b'{"a": {}}')
    assert result is None
    assert path.read_bytes() == before


@pytest.mark.feature("NWS-02")
@pytest.mark.parametrize("damage", CASES)
@pytest.mark.parametrize("method", ["put", "get"])
def test_ui_prefs(seeded, monkeypatch, damage, method):
    from pathlib import Path

    from src.utils.paths import get_ui_prefs_path

    path = Path(get_ui_prefs_path(TEST_ACCOUNT_ID))
    url = f"/api/ui-prefs/{TEST_ACCOUNT_ID}"
    calls = {
        "put": lambda: seeded.put(f"{url}/news_alerts", json={"value": {"a": 1}}),
        "get": lambda: seeded.get(url),
    }
    response, before = _damaged(path, damage, monkeypatch, calls[method], b'{"news_filter": {}}')
    _assert_refused(response, path, before)


@pytest.mark.feature("USR-11")
@pytest.mark.parametrize("damage", CASES)
def test_import_with_unreadable_account_prefs_is_an_error(seeded, monkeypatch, damage):
    """A 200 with nothing imported would end the one-time migration for this browser session."""
    from pathlib import Path

    from src.utils.paths import get_ui_prefs_path

    path = Path(get_ui_prefs_path(TEST_ACCOUNT_ID))
    response, before = _damaged(
        path, damage, monkeypatch,
        lambda: seeded.post(f"/api/me/prefs/import-account/{TEST_ACCOUNT_ID}"),
        b'{"news_filter": {}}',
    )
    _assert_refused(response, path, before)


# --------------------------------------------------------------------------- favorites
@pytest.mark.feature("FRM-28")
@pytest.mark.parametrize("damage", CASES)
@pytest.mark.parametrize("method", ["put", "get"])
def test_favorites(seeded, monkeypatch, damage, method):
    from pathlib import Path

    from src.utils.paths import get_favorites_path

    path = Path(get_favorites_path(TEST_ACCOUNT_ID))
    url = f"/api/favorites/{TEST_ACCOUNT_ID}"
    calls = {
        "put": lambda: seeded.put(url, json={"symbols": ["EURUSD"]}),
        "get": lambda: seeded.get(url),
    }
    response, before = _damaged(path, damage, monkeypatch, calls[method], b'{"symbols": ["XAUUSD"]}')
    _assert_refused(response, path, before)


# --------------------------------------------------------------------------- account media
def _media_setup(client):
    res = client.post(f"/api/accounts/{TEST_ACCOUNT_ID}/media", params={"name": "a.png"}, content=PNG)
    assert res.status_code == 201, res.text
    return res.json()["id"]


@pytest.mark.feature("ACC-12")
@pytest.mark.parametrize("damage", CASES)
@pytest.mark.parametrize("method", ["upload", "list", "delete", "download"])
def test_media(seeded, worker_dir, monkeypatch, damage, method):
    media_id = _media_setup(seeded)
    path = worker_dir / "data" / "media" / TEST_ACCOUNT_ID / "index.json"
    files = sorted(p.name for p in path.parent.iterdir())
    url = f"/api/accounts/{TEST_ACCOUNT_ID}/media"
    calls = {
        "upload": lambda: seeded.post(url, params={"name": "b.png"}, content=PNG),
        "list": lambda: seeded.get(url),
        "delete": lambda: seeded.delete(f"{url}/{media_id}"),
        "download": lambda: seeded.get(f"{url}/{media_id}"),
    }
    response, before = _damaged(path, damage, monkeypatch, calls[method], path.read_bytes())
    _assert_refused(response, path, before)
    assert sorted(p.name for p in path.parent.iterdir()) == files


@pytest.mark.feature("ACC-12")
@pytest.mark.parametrize("damage", CASES)
def test_new_account_keeps_media_it_cannot_check(seeded, worker_dir, monkeypatch, damage):
    """The same ID is created again: with an unreadable index the folder is not deleted and no account is created."""
    _media_setup(seeded)
    assert seeded.delete(f"/api/accounts/{TEST_ACCOUNT_ID}").status_code == 200
    path = worker_dir / "data" / "media" / TEST_ACCOUNT_ID / "index.json"
    files = sorted(p.name for p in path.parent.iterdir())
    accounts = worker_dir / "configs" / "accounts.json"
    accounts_before = accounts.read_bytes()
    record = account(mt5_path="")

    response, before = _damaged(path, damage, monkeypatch, lambda: seeded.post("/api/accounts", json=record), path.read_bytes())

    _assert_refused(response, path, before)
    assert sorted(p.name for p in path.parent.iterdir()) == files
    assert accounts.read_bytes() == accounts_before


# --------------------------------------------------------------------------- user list
@pytest.mark.feature("USR-02")
@pytest.mark.parametrize("damage", CASES)
def test_user_list_is_not_empty_on_error(multi, monkeypatch, damage):
    path = multi.worker_dir / "configs" / "users.json"
    response, before = _damaged(
        path, damage, monkeypatch, lambda: multi.client.get("/api/users", headers=multi.admin), path.read_bytes()
    )
    # A locked or damaged file also stops the user keys (401 is not possible for the admin key)
    _assert_refused(response, path, before)


# --------------------------------------------------------------------------- nested old settings file
@pytest.mark.feature("SET-05")
def test_partial_save_on_nested_file_is_visible(client, worker_dir):
    path = worker_dir / "configs" / f"settings_{TEST_ACCOUNT_ID}.json"
    zone = {**make_zone(), "magic": 200005}
    path.write_text(json.dumps({"settings": {"ZONES": [zone], "LOOP_INTERVAL_SECONDS": 1}}), encoding="utf-8")
    url = f"/api/settings/{TEST_ACCOUNT_ID}"

    assert client.post(url, json={"settings": {"LOOP_INTERVAL_SECONDS": 7}}).status_code == 200

    shown = client.get(url).json()["settings"]
    assert shown["LOOP_INTERVAL_SECONDS"] == 7
    assert shown["SYMBOLS"][0]["setups"][0]["magic"] == 200005


@pytest.mark.feature("SET-05")
def test_full_save_on_nested_file_keeps_the_magic(client, worker_dir):
    path = worker_dir / "configs" / f"settings_{TEST_ACCOUNT_ID}.json"
    zone = {**make_zone(), "magic": 200005}
    path.write_text(json.dumps({"settings": {"ZONES": [zone]}}), encoding="utf-8")
    url = f"/api/settings/{TEST_ACCOUNT_ID}"
    sent = {k: v for k, v in zone.items() if k != "magic"}
    added = {**sent, "id": "zone-2"}

    assert client.post(url, json={"settings": {"ZONES": [sent, added]}}).status_code == 200

    setups = client.get(url).json()["settings"]["SYMBOLS"][0]["setups"]
    assert len(setups) == 2
    assert setups[0]["magic"] == 200005


# --------------------------------------------------------------------------- watched bots
@pytest.mark.feature("BOT-07")
def test_deleted_account_leaves_no_entry_to_resume(seeded):
    """An entry that was not resumed must not start a bot for a new account with the same ID."""
    from src.utils import bot_watchdog as wd

    wd._watched.clear()
    wd.load_persisted()
    wd.keep_for_next_start({TEST_ACCOUNT_ID: "Auto Grid"})

    assert seeded.delete(f"/api/accounts/{TEST_ACCOUNT_ID}").status_code == 200

    assert TEST_ACCOUNT_ID not in wd._carried
