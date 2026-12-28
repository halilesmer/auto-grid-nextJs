"""Vorhandene, aber unlesbare Dateien werden nie überschrieben (Audit 1227-A3, Befunde 12 und 19).

SET-05: Teil-Speichern der Einstellungen · USR-02: Benutzer anlegen/erneuern/löschen.
„Unlesbar“ = gesperrt (PermissionError, Windows), kaputtes JSON oder unerwartete Struktur.
Fehlt die Datei, gilt sie weiter als leer.
"""
import asyncio
import builtins
import json
import os
import time

import pytest

from tests.api.conftest import TEST_ACCOUNT_ID
from tests.api.test_users_api import multi  # noqa: F401  (Fixture)
from tests.helpers import make_zone

URL = f"/api/settings/{TEST_ACCOUNT_ID}"
PARTIAL = {"settings": {"LOOP_INTERVAL_SECONDS": 2}}


def _lock_reads(monkeypatch, path, times=None):
    """Lesezugriffe auf `path` scheitern wie bei einer Windows-Dateisperre (`times` = nur die ersten n)."""
    real_open = builtins.open
    failed = []

    def fake_open(file, mode="r", *args, **kwargs):
        if (
            isinstance(file, (str, os.PathLike))
            and os.fspath(file) == str(path)
            and not set(mode) & set("wax+")
            and (times is None or len(failed) < times)
        ):
            failed.append(1)
            raise PermissionError(13, "locked")
        return real_open(file, mode, *args, **kwargs)

    monkeypatch.setattr(builtins, "open", fake_open)
    return failed


def _saved_settings(client, worker_dir):
    assert client.post(URL, json={"settings": {"ZONES": [make_zone()]}}).status_code == 200
    return worker_dir / "configs" / f"settings_{TEST_ACCOUNT_ID}.json"


def _assert_refused(response, path, before):
    assert response.status_code == 500, response.text
    assert "nothing was changed" in response.json()["detail"]
    assert path.read_bytes() == before
    assert not [p.name for p in path.parent.iterdir() if p.name.endswith(".tmp")]


# --------------------------------------------------------------------------- SET-05 (Befund 12)
BROKEN_SETTINGS = {
    "abgeschnitten": lambda raw: raw[:-5],
    "leer": lambda raw: b"",
    "kein-utf8": lambda raw: b"\xff\xfe" + raw,
    "liste": lambda raw: b"[]",
    "zones-kein-array": lambda raw: b'{"ZONES": {"a": 1}}',
    "zone-kein-objekt": lambda raw: b'{"ZONES": [1]}',
    "symbols-kaputt": lambda raw: b'{"SYMBOLS": [{"symbol": "USOUSD", "setups": {}}]}',
    "verschachtelt-kaputt": lambda raw: b'{"settings": {"SYMBOLS": "x"}}',
    "aussen-kaputt": lambda raw: b'{"SYMBOLS": "x", "settings": {}}',
}


@pytest.mark.feature("SET-05")
@pytest.mark.parametrize("damage", BROKEN_SETTINGS.values(), ids=BROKEN_SETTINGS.keys())
def test_kaputte_einstellungen_werden_nicht_ueberschrieben(client, worker_dir, damage, capsys):
    path = _saved_settings(client, worker_dir)
    path.write_bytes(damage(path.read_bytes()))
    before = path.read_bytes()

    _assert_refused(client.post(URL, json=PARTIAL), path, before)
    assert path.name in capsys.readouterr().out  # Logzeile


@pytest.mark.feature("SET-05")
def test_gesperrte_einstellungen_werden_nicht_ueberschrieben(client, worker_dir, monkeypatch):
    path = _saved_settings(client, worker_dir)
    before = path.read_bytes()
    with monkeypatch.context() as m:
        failed = _lock_reads(m, path)
        response = client.post(URL, json=PARTIAL)

    _assert_refused(response, path, before)
    assert len(failed) == 5  # begrenzte Wiederholung


@pytest.mark.feature("SET-05")
def test_kurze_sperre_wird_abgewartet(client, worker_dir, monkeypatch):
    path = _saved_settings(client, worker_dir)
    with monkeypatch.context() as m:
        _lock_reads(m, path, times=2)
        assert client.post(URL, json=PARTIAL).status_code == 200

    stored = json.loads(path.read_text(encoding="utf-8"))
    assert stored["LOOP_INTERVAL_SECONDS"] == 2
    assert stored["SYMBOLS"][0]["setups"][0]["magic"] == 200001


@pytest.mark.feature("SET-05")
def test_ohne_datei_wird_das_erste_speichern_geschrieben(client, worker_dir):
    assert client.post(URL, json=PARTIAL).status_code == 200
    path = worker_dir / "configs" / f"settings_{TEST_ACCOUNT_ID}.json"
    assert json.loads(path.read_text(encoding="utf-8")) == {"LOOP_INTERVAL_SECONDS": 2}


# --------------------------------------------------------------------------- USR-02 (Befund 19)
BROKEN_USERS = {
    "abgeschnitten": lambda raw: raw[:-4],
    "leer": lambda raw: b"",
    "liste": lambda raw: b"[]",
    "ohne-users": lambda raw: b"{}",
    "users-kein-array": lambda raw: b'{"users": {}}',
    "eintrag-ohne-hash": lambda raw: b'{"users": [{"id": "u_1", "name": "x"}]}',
}


def _write_calls(api, user_id):
    return {
        "anlegen": lambda: api.client.post("/api/users", json={"name": "Neu"}, headers=api.admin),
        "erneuern": lambda: api.client.post(f"/api/users/{user_id}/key", headers=api.admin),
        "loeschen": lambda: api.client.delete(f"/api/users/{user_id}", headers=api.admin),
    }


@pytest.mark.feature("USR-02")
@pytest.mark.parametrize("action", ["anlegen", "erneuern", "loeschen"])
@pytest.mark.parametrize("damage", BROKEN_USERS.values(), ids=BROKEN_USERS.keys())
def test_kaputte_users_json_wird_nicht_ueberschrieben(multi, damage, action, capsys):
    path = multi.worker_dir / "configs" / "users.json"
    path.write_bytes(damage(path.read_bytes()))
    before = path.read_bytes()

    _assert_refused(_write_calls(multi, multi.anna_id)[action](), path, before)
    assert "users.json" in capsys.readouterr().out


@pytest.mark.feature("USR-02")
@pytest.mark.parametrize("action", ["anlegen", "erneuern", "loeschen"])
def test_gesperrte_users_json_wird_nicht_ueberschrieben(multi, monkeypatch, action):
    path = multi.worker_dir / "configs" / "users.json"
    before = path.read_bytes()
    with monkeypatch.context() as m:
        _lock_reads(m, path)
        response = _write_calls(multi, multi.anna_id)[action]()

    _assert_refused(response, path, before)


@pytest.mark.feature("USR-02")
def test_erster_benutzer_ohne_datei(multi):
    path = multi.worker_dir / "configs" / "users.json"
    path.unlink()
    response = multi.client.post("/api/users", json={"name": "Neu"}, headers=multi.admin)
    assert response.status_code == 201, response.text
    assert [u["name"] for u in json.loads(path.read_text(encoding="utf-8"))["users"]] == ["Neu"]


@pytest.mark.feature("USR-02")
def test_kurze_sperre_laesst_keinen_doppelten_namen_zu(multi, monkeypatch):
    path = multi.worker_dir / "configs" / "users.json"
    before = path.read_bytes()
    with monkeypatch.context() as m:
        _lock_reads(m, path, times=1)
        response = multi.client.post("/api/users", json={"name": "Anna"}, headers=multi.admin)

    assert response.status_code == 409, response.text
    assert path.read_bytes() == before


# --------------------------------------------------------------------------- Gleichzeitige Schreiber
@pytest.mark.feature("SET-05")
def test_gleichzeitige_speichervorgaenge_verlieren_nichts(client, worker_dir, monkeypatch):
    """Das Lesen läuft in einem Thread: ohne Sperre läsen beide Speichervorgänge denselben Stand."""
    from src.api import settings as settings_api
    from src.api.models import SettingsPayload

    path = _saved_settings(client, worker_dir)
    real_read = settings_api.read_json_for_write

    def slow_read(target):
        data = real_read(target)
        time.sleep(0.1)
        return data

    monkeypatch.setattr(settings_api, "read_json_for_write", slow_read)

    async def both():
        await asyncio.gather(*(
            settings_api.update_settings(TEST_ACCOUNT_ID, SettingsPayload(settings=body))
            for body in ({"LOOP_INTERVAL_SECONDS": 2}, {"SECOND": 3})
        ))

    asyncio.run(both())
    stored = json.loads(path.read_text(encoding="utf-8"))
    assert (stored.get("LOOP_INTERVAL_SECONDS"), stored.get("SECOND")) == (2, 3)


@pytest.mark.feature("USR-02")
def test_gleichzeitiges_anlegen_mit_demselben_namen(multi):
    from fastapi import HTTPException

    from src.api import users
    from src.api.models import UserCreate

    async def both():
        return await asyncio.gather(
            *(users.create_user(UserCreate(name="Neu")) for _ in range(2)), return_exceptions=True
        )

    results = asyncio.run(both())
    assert sorted(getattr(r, "status_code", 201) for r in results) == [201, 409], results
    path = multi.worker_dir / "configs" / "users.json"
    names = [u["name"] for u in json.loads(path.read_text(encoding="utf-8"))["users"]]
    assert names.count("Neu") == 1
