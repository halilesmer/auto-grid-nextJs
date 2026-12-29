"""SET-01 Laden · SET-04 Bereinigen · SET-05 Merge · ZON-08 Start/Pause pro Zone (ui-state)."""
import json
from unittest.mock import ANY

import pytest

from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import make_zone

URL = f"/api/settings/{TEST_ACCOUNT_ID}"


def _write_settings(worker_dir, data, name=f"settings_{TEST_ACCOUNT_ID}_Auto_Grid.json"):
    path = worker_dir / "configs" / name
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


# --------------------------------------------------------------------------- SET-01
@pytest.mark.feature("SET-01")
def test_ohne_datei_leere_einstellungen(client):
    assert client.get(URL).json() == {"account_id": TEST_ACCOUNT_ID, "settings": {}, "revision": ANY}


@pytest.mark.feature("SET-01")
def test_flache_datei_mit_motorname(client, worker_dir):
    _write_settings(worker_dir, {"LOOP_INTERVAL_SECONDS": 1.0, "ZONES": [make_zone()]})
    body = client.get(URL).json()
    assert body["file"] == f"settings_{TEST_ACCOUNT_ID}_Auto_Grid.json"
    assert body["settings"]["SYMBOLS"][0]["symbol"] == "USOUSD"
    assert client.get(URL).headers["cache-control"].startswith("no-store")


@pytest.mark.feature("SET-01")
def test_verschachtelte_alte_datei_wird_ausgepackt(client, worker_dir):
    _write_settings(worker_dir, {"settings": {"settings": {"LOOP_INTERVAL_SECONDS": 2.0}}},
                    name=f"settings_{TEST_ACCOUNT_ID}.json")
    assert client.get(URL).json()["settings"] == {"LOOP_INTERVAL_SECONDS": 2.0}


# --------------------------------------------------------------------------- SET-05
@pytest.mark.feature("SET-05")
def test_speichern_fuehrt_zusammen_statt_zu_ueberschreiben(client, worker_dir):
    path = _write_settings(worker_dir, {"LOOP_INTERVAL_SECONDS": 1.0, "ZONES": [make_zone()]})
    assert client.post(URL, json={"settings": {"LOOP_INTERVAL_SECONDS": 2.5}}).json()["status"] == "saved"
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert saved["LOOP_INTERVAL_SECONDS"] == 2.5 and saved["SYMBOLS"][0]["setups"][0]["id"] == "zone-test"


@pytest.mark.feature("SET-05")
def test_verschachtelte_nutzlast_wird_flach_gespeichert(client, worker_dir):
    client.post(URL, json={"settings": {"settings": {"LOOP_INTERVAL_SECONDS": 3.0}}})
    files = list((worker_dir / "configs").glob(f"settings_{TEST_ACCOUNT_ID}*.json"))
    assert len(files) == 1
    assert json.loads(files[0].read_text(encoding="utf-8")) == {"LOOP_INTERVAL_SECONDS": 3.0}


# --------------------------------------------------------------------------- SET-04
@pytest.mark.feature("SET-04")
def test_speichern_rundet_fliesskomma(client, worker_dir):
    path = _write_settings(worker_dir, {})
    client.post(URL, json={"settings": {"LOOP_INTERVAL_SECONDS": 1.00000001,
                                        "ZONES": [make_zone(lot_size=0.0100000001)]}})
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert saved["LOOP_INTERVAL_SECONDS"] == 1.0 and saved["SYMBOLS"][0]["setups"][0]["lot_size"] == 0.01


@pytest.mark.feature("SET-04")
def test_speichern_behaelt_fuenfstellige_forex_werte(client, worker_dir):
    path = _write_settings(worker_dir, {})
    zone = make_zone(symbol="EURCHF", take_profit=0.0008, grid_step=0.0011, min_price=1.12299, max_price=1.10005)
    assert client.post(URL, json={"settings": {"ZONES": [zone]}}).json()["status"] == "saved"
    saved = json.loads(path.read_text(encoding="utf-8"))["SYMBOLS"][0]["setups"][0]
    assert (saved["take_profit"], saved["grid_step"], saved["min_price"], saved["max_price"]) == (
        0.0008, 0.0011, 1.12299, 1.10005)


# --------------------------------------------------------------------------- ZON-08
@pytest.mark.feature("ZON-08")
def test_zonen_befehle_werden_gespeichert_und_gelesen(client, ui_state_file):
    url = f"/api/ui-state/{TEST_ACCOUNT_ID}"
    assert client.get(url).json()["states"] == {}

    res = client.post(url, json={"settings": {"states": {"0": "start", "1": "PAUSE", "x": "START"}}})
    assert res.json()["states"] == {"0": "START", "1": "PAUSE"}  # nur Zonen-Indizes, groß geschrieben

    client.post(url, json={"settings": {"states": {"1": "START"}}})  # zusammenführen, nicht ersetzen
    assert client.get(url).json()["states"] == {"0": "START", "1": "START"}
    assert json.loads(ui_state_file.read_text()) == {"0": "START", "1": "START"}


@pytest.mark.feature("ZON-08")
def test_zonen_befehle_auch_ohne_states_huelle(client):
    url = f"/api/ui-state/{TEST_ACCOUNT_ID}"
    client.post(url, json={"settings": {"2": "pause"}})
    assert client.get(url).json()["states"] == {"2": "PAUSE"}


# --------------------------------------------------------------------------- ZON-08 atomares Schreiben
URL_UI = f"/api/ui-state/{TEST_ACCOUNT_ID}"


def _post_start(client, idx="1"):
    return client.post(URL_UI, json={"settings": {"states": {idx: "START"}}})


@pytest.mark.feature("ZON-08")
def test_ui_state_schreiben_ersetzt_datei_erst_am_ende(client, ui_state_file, monkeypatch):
    """Beim Austausch ist die Zieldatei noch komplett alt; die Temp-Datei ist komplett neu und heisst nicht .tmp (Bot)."""
    import os

    ui_state_file.write_text(json.dumps({"0": "PAUSE"}), encoding="utf-8")
    seen = {}
    real_replace = os.replace

    def spy(src, dst):
        seen["target"] = json.loads(open(dst, encoding="utf-8").read())
        seen["tmp"] = json.loads(open(src, encoding="utf-8").read())
        seen["src"] = str(src)
        return real_replace(src, dst)

    monkeypatch.setattr(os, "replace", spy)
    assert _post_start(client).status_code == 200
    assert seen["target"] == {"0": "PAUSE"}
    assert seen["tmp"] == {"0": "PAUSE", "1": "START"}
    assert seen["src"] != str(ui_state_file) + ".tmp"
    assert json.loads(ui_state_file.read_text()) == {"0": "PAUSE", "1": "START"}


@pytest.mark.feature("ZON-08")
def test_ui_state_alter_inhalt_bleibt_wenn_replace_scheitert(client, ui_state_file, monkeypatch):
    import os

    ui_state_file.write_text(json.dumps({"0": "PAUSE"}), encoding="utf-8")
    monkeypatch.setattr(os, "replace", lambda *a, **k: (_ for _ in ()).throw(PermissionError("busy")))
    monkeypatch.setattr("time.sleep", lambda s: None)
    res = _post_start(client)
    assert res.status_code == 500
    assert json.loads(ui_state_file.read_text()) == {"0": "PAUSE"}
    assert [p.name for p in ui_state_file.parent.iterdir() if p.name.endswith(".tmp")] == []


@pytest.mark.feature("ZON-08")
def test_ui_state_replace_wird_bei_permissionerror_wiederholt(client, ui_state_file, monkeypatch):
    import os

    real_replace = os.replace
    calls = {"n": 0}

    def flaky(src, dst):
        calls["n"] += 1
        if calls["n"] < 3:
            raise PermissionError("busy")
        return real_replace(src, dst)

    monkeypatch.setattr(os, "replace", flaky)
    monkeypatch.setattr("time.sleep", lambda s: None)
    assert _post_start(client).status_code == 200
    assert calls["n"] == 3
    assert json.loads(ui_state_file.read_text()) == {"1": "START"}


@pytest.mark.feature("ZON-08")
def test_ui_state_abbruch_beim_schreiben_laesst_datei_unberuehrt(client, ui_state_file, monkeypatch):
    ui_state_file.write_text(json.dumps({"0": "PAUSE"}), encoding="utf-8")

    def boom(*a, **k):
        raise OSError("disk full")

    monkeypatch.setattr("json.dump", boom)
    assert _post_start(client).status_code == 500
    assert json.loads(ui_state_file.read_text()) == {"0": "PAUSE"}
    assert [p.name for p in ui_state_file.parent.iterdir() if p.name.endswith(".tmp")] == []
