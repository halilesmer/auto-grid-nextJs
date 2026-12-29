"""1227-A3, Smaller observations: Belege ohne Schlüssel, Routen ohne Zugriffsabhängigkeit, Terminalpfade für Benutzer."""
import json
import secrets

import pytest

from tests.api.conftest import TEST_PASSWORD, account

DOC_PATHS = ("/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect")

STANDARD = "C:/Program Files/MetaTrader 5/terminal64.exe"
STANDARD_X86 = "C:/Program Files (x86)/MetaTrader 5/terminal64.exe"
ROOT = "C:/MT5_Demo/terminal64.exe"
OTHERS = "C:/Program Files/MT5_Ben/terminal64.exe"
PRIVATE = "C:/Users/privat/terminal64.exe"  # nur der Administrator kann so einen Pfad setzen


def _h(key: str) -> dict:
    return {"X-API-Key": key}


@pytest.fixture
def keys(client, monkeypatch, worker_dir):
    import src.api.accounts as accounts_api
    import src.api.auth as auth
    import src.api.system as system
    from src.api import users_store

    admin_key = secrets.token_urlsafe(24)
    monkeypatch.setattr(auth, "WORKER_API_KEY", admin_key)
    anna, anna_key = users_store.create_user("Anna")
    ben, _ = users_store.create_user("Ben")
    installed = [STANDARD, OTHERS, STANDARD_X86, ROOT]
    for module in (accounts_api, system):
        monkeypatch.setattr(module, "find_mt5_terminals", lambda: list(installed))
    monkeypatch.setattr(accounts_api, "is_bot_running", lambda _id: False)
    return {"admin": _h(admin_key), "anna": _h(anna_key), "anna_id": anna["id"], "ben_id": ben["id"]}


def _stored(worker_dir) -> list[dict]:
    return json.loads((worker_dir / "configs" / "accounts.json").read_text(encoding="utf-8"))["accounts"]


def _body(id_: str, path: str, **extra) -> dict:
    return {"id": id_, "account_name": "Neu", "login": int(id_), "password": TEST_PASSWORD, "server": "Fake-Demo",
            "mt5_path": path, **extra}


# --------------------------------------------------------------------------- Belege (Swagger, Schema)
@pytest.mark.feature("SYS-05")
@pytest.mark.parametrize("path", DOC_PATHS)
def test_api_belege_verlangen_den_schluessel(client, keys, path):
    assert client.get(path).status_code == 401
    assert client.head(path).status_code == 401
    assert client.get(path, headers=_h("falsch")).status_code == 401
    assert client.get(path, headers=keys["admin"]).status_code == 200


@pytest.mark.feature("SYS-05")
def test_unbekannte_adresse_ausserhalb_von_api_verlangt_den_schluessel(client, keys):
    """Neue Adressen neben /api sind ohne Zutun geschützt."""
    assert client.get("/gibt-es-nicht").status_code == 401
    assert client.get("/gibt-es-nicht", headers=keys["admin"]).status_code == 404


@pytest.mark.feature("SYS-05")
def test_benutzer_ohne_worker_schluessel_schliessen_die_belege(client, worker_dir):
    from src.api import users_store

    users_store.create_user("Anna")
    assert client.get("/openapi.json").status_code == 401


@pytest.mark.feature("SYS-05")
@pytest.mark.parametrize("path", DOC_PATHS)
def test_ohne_schluessel_konfiguration_bleiben_die_belege_offen(client, path):
    assert client.get(path).status_code == 200


@pytest.mark.feature("SYS-05")
def test_preflight_bleibt_ohne_schluessel_moeglich(client, keys):
    headers = {"Origin": "https://example.com", "Access-Control-Request-Method": "GET"}
    assert client.options("/api/accounts", headers=headers).status_code == 200


# --------------------------------------------------------------------------- Zugriffsabhängigkeit je Route
def _dependency_calls(dependant) -> set:
    found = set()
    for sub in dependant.dependencies:
        found |= {sub.call} | _dependency_calls(sub)
    return found


@pytest.mark.feature("USR-06")
def test_jede_api_route_nennt_ihren_zugriff():
    """Jede Route trägt account_access, require_admin oder get_principal; Ausnahmen stehen hier mit Grund."""
    from src.api import api_router
    from src.api.access import account_access
    from src.api.auth import get_principal, require_admin

    def routes(router):
        for route in router.routes:
            inner = getattr(route, "original_router", None)
            if inner is not None:
                yield from routes(inner)
            else:
                yield route

    guards = {account_access, require_admin, get_principal}
    checked = [r for r in routes(api_router) if hasattr(r, "dependant")]
    open_routes = {r.path for r in checked if not guards & _dependency_calls(r.dependant)}
    assert len(checked) > 80  # die Suche hat die Routen wirklich gefunden
    assert open_routes == {"/action"}  # Konto steht im Body: assert_account_access in der Funktion


@pytest.mark.feature("NWS-01")
def test_nachrichten_und_plattform_fuer_jede_rolle(client, keys):
    for path in ("/api/system/platform", "/api/news/events"):
        assert client.get(path).status_code == 401
        assert client.get(path, headers=keys["anna"]).status_code == 200
        assert client.get(path, headers=keys["admin"]).status_code == 200


# --------------------------------------------------------------------------- MT5-Suche
@pytest.mark.feature("SYS-04")
def test_benutzer_sieht_terminalnamen_statt_pfade(client, keys):
    assert client.get("/api/system/scan-mt5", headers=keys["admin"]).json()["paths"] == [STANDARD, OTHERS, STANDARD_X86, ROOT]
    answer = client.get("/api/system/scan-mt5", headers=keys["anna"])
    assert answer.json()["paths"] == ["MetaTrader 5", "MT5_Ben", "MetaTrader 5 (x86)", "MT5_Demo (C:)"]
    assert "terminal64" not in answer.text and "Program Files" not in answer.text


@pytest.mark.feature("SYS-04")
@pytest.mark.parametrize("name,path", [
    ("MetaTrader 5", STANDARD), ("MetaTrader 5 (x86)", STANDARD_X86), ("MT5_Demo (C:)", ROOT), ("metatrader 5", STANDARD),
    (STANDARD, STANDARD),  # ein vor dem Update geladenes Formular schickt noch den Pfad
])
def test_benutzer_legt_ein_konto_mit_dem_terminalnamen_an(client, keys, worker_dir, seed_accounts, name, path):
    seed_accounts()
    answer = client.post("/api/accounts", json=_body("3003", name), headers=keys["anna"])
    assert answer.status_code == 201, answer.text
    assert _stored(worker_dir)[0]["mt5_path"] == path  # der Bot braucht den echten Pfad
    assert "terminal64" not in answer.text


@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("name", ["", "Unbekannt", "MetaTrader 5/..", "//server/share/terminal64.exe", "MT5_Ben"])
def test_unbekannter_oder_fremder_terminalname_wird_abgelehnt(client, keys, worker_dir, seed_accounts, name):
    seed_accounts(account("1002", owner=keys["ben_id"], mt5_path=OTHERS))
    assert client.post("/api/accounts", json=_body("3003", name), headers=keys["anna"]).status_code == 422
    assert len(_stored(worker_dir)) == 1


@pytest.mark.feature("USR-03")
def test_kontoliste_zeigt_dem_benutzer_keinen_pfad(client, keys, seed_accounts):
    seed_accounts(
        account("1001", owner=keys["anna_id"], mt5_path=STANDARD),
        account("1002", owner=keys["anna_id"], mt5_path=PRIVATE),
        account("1003", owner=keys["anna_id"], mt5_path=""),
    )
    answer = client.get("/api/accounts", headers=keys["anna"])
    shown = [a["mt5_path"] for a in answer.json()["accounts"]]
    assert shown[0] == "MetaTrader 5"  # gleich wie in der Suche: das Formular findet den Eintrag wieder
    assert shown[1].startswith("MT5 #") and shown[2] == ""
    assert "terminal64" not in answer.text and "privat" not in answer.text
    admin = client.get("/api/accounts", headers=keys["admin"]).json()["accounts"]
    assert [a["mt5_path"] for a in admin] == [STANDARD, PRIVATE, ""]


@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("path", [STANDARD, PRIVATE])
def test_bearbeiten_behaelt_den_gespeicherten_pfad(client, keys, worker_dir, seed_accounts, path):
    seed_accounts(account("1001", owner=keys["anna_id"], mt5_path=path))
    shown = client.get("/api/accounts", headers=keys["anna"]).json()["accounts"][0]
    answer = client.put("/api/accounts/1001", json={**shown, "notes": "neu"}, headers=keys["anna"])
    assert answer.status_code == 200, answer.text
    assert answer.json()["account"]["mt5_path"] == shown["mt5_path"]
    stored = _stored(worker_dir)[0]
    assert (stored["mt5_path"], stored["notes"]) == (path, "neu")


@pytest.mark.feature("USR-03")
def test_duplikat_antwort_zeigt_dem_benutzer_keinen_pfad(client, keys, seed_accounts):
    seed_accounts(account("1001", owner=keys["anna_id"], mt5_path=STANDARD))
    answer = client.post("/api/accounts", json=_body("1001", "MT5_Demo (C:)"), headers=keys["anna"])
    assert answer.status_code == 409
    assert answer.json()["detail"]["existing_account"]["mt5_path"] == "MetaTrader 5"


@pytest.mark.feature("USR-03")
def test_administrator_speichert_den_pfad_unveraendert(client, keys, worker_dir, seed_accounts):
    seed_accounts()
    assert client.post("/api/accounts", json=_body("3003", PRIVATE), headers=keys["admin"]).status_code == 201
    assert _stored(worker_dir)[0]["mt5_path"] == PRIVATE
