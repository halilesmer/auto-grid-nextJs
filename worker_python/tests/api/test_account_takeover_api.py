"""USR-03 / USR-05: Zugriffsfehler aus der Software-Prüfung 1227-A3 (Befunde 10, 18, 33).

- 10: dieselbe Login-Nummer in anderer Schreibweise ist dasselbe MT5-Konto.
- 18: ein neuer Besitzer einer gelöschten Konto-Kennung sieht keine Daten des alten Besitzers.
- 33: ein Lesefehler beendet die wiederholte Prüfung einer offenen WebSocket-Verbindung nicht.
"""
import asyncio
import json

import pytest

from tests.api.conftest import TEST_PASSWORD, account
from tests.api.test_users_api import PATH_A, PATH_B, PATH_NEW, _stored, multi  # noqa: F401
from tests.helpers import make_zone


# --------------------------------------------------------------------------- Befund 10
@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("login", [" 1002", "001002", "1002 ", "+1002"])
def test_login_collision(multi, login):  # noqa: F811
    r = multi.client.put(
        "/api/accounts/1001",
        json=account("1001", login=login, mt5_path=PATH_A, password=""),
        headers=multi.anna,
    )
    assert r.status_code == 409, r.text


@pytest.mark.feature("USR-03")
def test_login_collision_leaks_balance(multi, fake_mt5, monkeypatch):  # noqa: F811
    import sys

    import src.utils.mt5_connection as mt5_connection

    r = multi.client.put(
        "/api/accounts/1001",
        json=account("1001", login="001002", mt5_path=PATH_A, password=TEST_PASSWORD + "x"),
        headers=multi.anna,
    )
    # Auch wenn das Speichern abgelehnt wird: der Abruf danach darf den fremden Kontostand nicht zeigen
    monkeypatch.setattr(mt5_connection, "MT5_AVAILABLE", True)
    monkeypatch.setattr(mt5_connection, "mt5", fake_mt5, raising=False)
    monkeypatch.setitem(sys.modules, "MetaTrader5", fake_mt5)
    fake_mt5.account.login = 1002
    fake_mt5.account.balance = 4242.0
    if r.status_code == 200:
        r = multi.client.get(
            "/api/market/1001/calc-context", params={"symbol": "USOUSD"}, headers=multi.anna
        )
        assert "4242" not in r.text
    else:
        assert r.status_code == 409


@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("login", ["abc", "", "10 02", "10_02", "-1002", "++1002", "0", 0, -5, 1.5, None, "\u0661\u0660\u0660\u0662", "9" * 5000])
def test_login_nur_ziffern(multi, login):  # noqa: F811
    body = account("2001", login=login, mt5_path=PATH_NEW)
    assert multi.client.post("/api/accounts", json=body, headers=multi.anna).status_code == 422
    body = account("1001", login=login, mt5_path=PATH_A, password="")
    assert multi.client.put("/api/accounts/1001", json=body, headers=multi.anna).status_code == 422


@pytest.mark.feature("USR-03")
def test_login_wird_in_einer_form_gespeichert(multi):  # noqa: F811
    r = multi.client.post("/api/accounts", json=account("2001", login=" 002001 ", mt5_path=PATH_NEW), headers=multi.anna)
    assert r.status_code == 201 and r.json()["account"]["login"] == 2001
    assert _stored(multi.worker_dir)[-1]["login"] == 2001


@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("stored_login", [" 1002", "001002", "1002"])
def test_alte_schreibweise_im_bestand_kollidiert(multi, seed_accounts, stored_login):  # noqa: F811
    """Ein vor der Korrektur gespeicherter Wert wird beim Lesen in dieselbe Form gebracht."""
    seed_accounts(
        account("1001", owner=multi.anna_id, mt5_path=PATH_A),
        account("7777", login=stored_login, owner=multi.ben_id, mt5_path=PATH_B),
    )
    c = multi.client
    assert c.get("/api/accounts", headers=multi.ben).json()["accounts"][0]["login"] == 1002
    body = account("1001", login=1002, mt5_path=PATH_A, password="")
    assert c.put("/api/accounts/1001", json=body, headers=multi.anna).status_code == 409
    assert c.post("/api/accounts", json=account("1002", mt5_path=PATH_NEW), headers=multi.anna).status_code == 409


@pytest.mark.feature("USR-03")
def test_id_mit_fuehrenden_nullen_kollidiert_mit_fremdem_konto(multi):  # noqa: F811
    body = account("001002", login=5555, mt5_path=PATH_NEW)
    assert multi.client.post("/api/accounts", json=body, headers=multi.anna).status_code == 409


# --------------------------------------------------------------------------- Befund 18
@pytest.mark.feature("USR-03")
def test_deleted_account_settings_not_inherited(multi, worker_dir):  # noqa: F811
    c = multi.client
    saved = c.post("/api/settings/1001", json={"settings": {"ZONES": [make_zone()]}}, headers=multi.anna)
    assert saved.status_code == 200
    log_dir = worker_dir / "logs" / "1001"
    log_dir.mkdir(parents=True, exist_ok=True)
    (log_dir / "err_1001.log").write_text("GEHEIM\n", encoding="utf-8")
    assert "GEHEIM" in c.get("/api/logs/1001", headers=multi.anna).text
    assert c.delete("/api/accounts/1001", headers=multi.anna).status_code == 200

    r = c.post("/api/accounts", json=account("1001", mt5_path=PATH_B), headers=multi.ben)
    assert r.status_code == 201, r.text
    assert "200001" not in c.get("/api/settings/1001", headers=multi.ben).text
    assert "GEHEIM" not in c.get("/api/logs/1001", headers=multi.ben).text


SECRET = "GEHEIM"
HISTORY_SET = "welle382|e1"


def _fill_account(multi, headers) -> list[str]:  # noqa: F811
    """Legt für 1001 je Dateityp Daten an (über die API, sonst als Datei); gibt die Pfade relativ zu worker_dir zurück."""
    c, root = multi.client, multi.worker_dir
    assert c.post("/api/settings/1001", json={"settings": {"ZONES": [make_zone(id=SECRET)]}}, headers=headers).status_code == 200
    assert c.put("/api/favorites/1001", json={"symbols": [SECRET]}, headers=headers).status_code == 200
    assert c.put("/api/ui-prefs/1001/news_filter", json={"value": {"x": SECRET}}, headers=headers).status_code == 200
    assert c.post("/api/ui-state/1001", json={"settings": {"states": {"0": SECRET}}}, headers=headers).status_code == 200
    trade = {
        "key": "k1", "symbol": "EURUSD", "form": "BUT", "tf": "H4", "side": "buy", "rule_version": 1, "points": {},
        "entry": 1.1, "stop": 1.0, "tp1": 1.2, "tp2": 1.3, "entry_time": 1_760_000_100, "valid_at": 1_760_000_200,
        "status": "stopped", "end_time": 1_760_000_500, "stop_by": "close", "result_r": -1.0, "checked_to": 1_760_000_500,
    }
    sync = {"set_key": HISTORY_SET, "settings": {"rule": SECRET}, "symbol": "EURUSD", "versions": {"BUT": 1},
            "scanned_from": 1_760_000_000, "scanned_to": 1_760_001_000, "complete_to": 1_760_001_000, "trades": [trade]}
    assert c.post("/api/formation-history/1001/sync", json=sync, headers=headers).status_code == 200
    files = {
        "configs/settings_1001_Auto_Grid.json": json.dumps({"ZONES": [], "x": SECRET}),
        "configs/backup/settings_1001_Auto_Grid.before-symbols.json": SECRET,
        "data/state_1001.json": json.dumps({"x": SECRET}),
        "data/fractal_state_1001.json": json.dumps({"x": SECRET}),
        "data/spread_state_1001.json": json.dumps({"x": SECRET}),
        "data/turns/1001/turns_20261201.csv.gz": SECRET,
        "logs/err_1001.log": SECRET,
        "logs/met_1001.json": json.dumps({"x": SECRET}),
        "logs/robot_1001_alt.json": SECRET,
        "logs/1001/err_1001.log": SECRET,
        "logs/1001/met_1001.json": json.dumps({"x": SECRET}),
        "logs/1001/symbols_1001.json": json.dumps([SECRET]),
        "logs/1001/mt5_terminal/MT5_Terminal_20261201.log": SECRET,
    }
    for rel, text in files.items():
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text(text, encoding="utf-8")
    return [*files, "configs/settings_1001.json", "configs/favorites_1001.json", "data/ui_prefs_1001.json", "logs/1001/ui_1001.json"]


def _visible(multi, headers) -> list[str]:  # noqa: F811
    """Alle Leserouten des Kontos 1001, deren Antwort die alten Daten zeigt."""
    import io
    import zipfile

    c = multi.client
    urls = [
        "/api/settings/1001", "/api/favorites/1001", "/api/ui-prefs/1001", "/api/ui-state/1001", "/api/logs/1001",
        "/api/formation-history/1001/sets",
    ]
    hits = []
    for url in urls:
        res = c.get(url, headers=headers)
        assert res.status_code == 200, (url, res.text)
        if SECRET in res.text:
            hits.append(url)
    if c.get(f"/api/formation-history/1001?set={HISTORY_SET}", headers=headers).json()["total"]:
        hits.append("/api/formation-history/1001")
    archive = zipfile.ZipFile(io.BytesIO(c.get("/api/logs/download/1001", headers=headers).content))
    if any(SECRET.encode() in archive.read(name) for name in archive.namelist()):
        hits.append("/api/logs/download/1001")
    return hits


def _detached(root):
    return sorted((root / "data" / "detached_accounts" / "1001").glob("*"))


@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("way", ["create", "rename", "admin_for_ben", "admin"])
def test_neuer_besitzer_sieht_keine_alten_daten_und_nichts_wird_geloescht(multi, way):  # noqa: F811
    c, root = multi.client, multi.worker_dir
    files = _fill_account(multi, multi.anna)
    before = {rel: (root / rel).read_bytes() for rel in files}
    assert len(_visible(multi, multi.anna)) == 8  # Kontrolle: der alte Besitzer sieht jede Route
    # Fremde Dateien, deren Name die Ziffern nur enthält, bleiben liegen
    others = ["data/user_prefs_u_1001.json", "configs/settings_11001.json", "configs/settings_10011_Auto_Grid.json", "logs/err_21001.log"]
    for rel in others:
        (root / rel).write_text("{}", encoding="utf-8")
    assert c.delete("/api/accounts/1001", headers=multi.anna).status_code == 200

    if way == "create":
        r, reader = c.post("/api/accounts", json=account("1001", mt5_path=PATH_B), headers=multi.ben), multi.ben
    elif way == "rename":
        r, reader = c.put("/api/accounts/1002", json=account("1001", mt5_path=PATH_B, password=""), headers=multi.ben), multi.ben
    elif way == "admin_for_ben":
        r, reader = c.post("/api/accounts", json=account("1001", mt5_path=PATH_B, owner=multi.ben_id), headers=multi.admin), multi.ben
    else:
        r, reader = c.post("/api/accounts", json=account("1001", mt5_path=PATH_B), headers=multi.admin), multi.admin
    assert r.status_code in (200, 201), r.text
    assert _visible(multi, reader) == []

    (moved,) = _detached(root)
    assert multi.anna_id in moved.name
    assert {rel: (moved / rel).read_bytes() for rel in files} == before
    note = json.loads((moved / "detached.json").read_text(encoding="utf-8"))
    assert note["previous_owner"] == multi.anna_id and note["formation_history_rows"] == 3
    assert all((root / rel).exists() for rel in others)


@pytest.mark.feature("USR-03")
def test_derselbe_besitzer_bekommt_alles_zurueck(multi):  # noqa: F811
    c = multi.client
    _fill_account(multi, multi.anna)
    assert c.delete("/api/accounts/1001", headers=multi.anna).status_code == 200
    assert c.post("/api/accounts", json=account("1001", mt5_path=PATH_A), headers=multi.anna).status_code == 201
    assert len(_visible(multi, multi.anna)) == 8 and _detached(multi.worker_dir) == []


@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("who,kept", [("ben", False), ("admin", True)])
def test_unbekannter_alter_besitzer(multi, seed_accounts, who, kept):  # noqa: F811
    """Vor 1107-A6.3 gelöschte Konten haben keine Löschnotiz: nur der Administrator bekommt die alten Daten."""
    _fill_account(multi, multi.anna)
    seed_accounts(account("1003", mt5_path="C:/MT5/admin/terminal64.exe"))
    headers = getattr(multi, who)
    assert multi.client.post("/api/accounts", json=account("1001", mt5_path=PATH_NEW), headers=headers).status_code == 201
    assert (len(_visible(multi, headers)) == 8) is kept
    assert ["unknown" in p.name for p in _detached(multi.worker_dir)] == ([] if kept else [True])


@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("again", ["anna", "ben"])
def test_konto_wird_nicht_angelegt_wenn_das_trennen_scheitert(multi, monkeypatch, again):  # noqa: F811
    from src.utils import account_data

    c = multi.client
    _fill_account(multi, multi.anna)
    assert c.delete("/api/accounts/1001", headers=multi.anna).status_code == 200
    real_move, moved = account_data._move, []

    def failing(source, target):
        if len(moved) == 2 and "detached_accounts" in target:
            raise PermissionError(13, "gesperrt", source)
        moved.append(source)
        real_move(source, target)

    monkeypatch.setattr(account_data, "_move", failing)
    body = account("1001", mt5_path=PATH_B)
    r = c.post("/api/accounts", json=body, headers=multi.ben)
    assert r.status_code == 500 and str(multi.worker_dir) not in r.text and "gesperrt" not in r.text
    assert [a["id"] for a in _stored(multi.worker_dir)] == ["1002", "1003"]

    # Nichts bleibt halb getrennt: der alte Besitzer bekommt beim Neuanlegen alles zurück
    monkeypatch.setattr(account_data, "_move", real_move)
    assert _detached(multi.worker_dir) == []
    if again == "anna":
        assert c.post("/api/accounts", json=account("1001", mt5_path=PATH_A), headers=multi.anna).status_code == 201
        assert len(_visible(multi, multi.anna)) == 8
        return
    assert c.post("/api/accounts", json=body, headers=multi.ben).status_code == 201
    assert _visible(multi, multi.ben) == []
    (moved_dir,) = _detached(multi.worker_dir)
    assert multi.anna_id in moved_dir.name


@pytest.mark.feature("USR-03")
def test_scheitert_der_verlauf_kommen_die_dateien_zurueck(multi, monkeypatch):  # noqa: F811
    from src.utils import formation_history_db

    c = multi.client
    _fill_account(multi, multi.anna)
    assert c.delete("/api/accounts/1001", headers=multi.anna).status_code == 200

    def broken(*_):
        raise OSError("x")

    monkeypatch.setattr(formation_history_db, "detach_account", broken)
    assert c.post("/api/accounts", json=account("1001", mt5_path=PATH_B), headers=multi.ben).status_code == 500
    assert c.post("/api/accounts", json=account("1001", mt5_path=PATH_A), headers=multi.anna).status_code == 201
    assert len(_visible(multi, multi.anna)) == 8 and _detached(multi.worker_dir) == []


@pytest.mark.feature("USR-03")
@pytest.mark.parametrize("again", ["anna", "ben"])
def test_loeschnotiz_ueberlebt_ein_gescheitertes_speichern(multi, monkeypatch, again):  # noqa: F811
    """Der alte Besitzer legt neu an, accounts.json lässt sich nicht schreiben: danach ist er noch bekannt."""
    from src.api import accounts as accounts_api
    from src.utils import market_db

    c = multi.client
    _fill_account(multi, multi.anna)
    market_db.store_deals("1001", [{"ticket": 7, "time": 1_760_000_000, "type": 0, "entry": 0, "symbol": "XAUUSD"}],
                          [(1_760_000_000 - 60, 1_760_000_000 + 60)])
    assert c.delete("/api/accounts/1001", headers=multi.anna).status_code == 200
    real_save = accounts_api._save_accounts

    def broken(accounts):
        raise PermissionError("x")

    monkeypatch.setattr(accounts_api, "_save_accounts", broken)
    assert c.post("/api/accounts", json=account("1001", mt5_path=PATH_A), headers=multi.anna).status_code == 500
    monkeypatch.setattr(accounts_api, "_save_accounts", real_save)

    headers, path = (multi.anna, PATH_A) if again == "anna" else (multi.ben, PATH_B)
    assert c.post("/api/accounts", json=account("1001", mt5_path=path), headers=headers).status_code == 201
    deals = [d["ticket"] for d in market_db.read_deals("1001", 0, 2_000_000_000)]
    assert (len(_visible(multi, headers)), deals) == ((8, [7]) if again == "anna" else (0, []))


@pytest.mark.feature("USR-03")
def test_symbolcache_des_alten_besitzers_wird_verworfen(multi):  # noqa: F811
    import os

    from src.utils import mt5_helpers

    cache = {"1001": {SECRET: {"name": SECRET}}, "1002": {"EURUSD": {"name": "EURUSD"}}}
    with open(mt5_helpers.CACHE_FILE, "w", encoding="utf-8") as fh:
        json.dump(cache, fh)
    os.utime(mt5_helpers.CACHE_FILE, (1_760_000_000, 1_760_000_000))
    c = multi.client
    assert c.delete("/api/accounts/1001", headers=multi.anna).status_code == 200
    assert c.post("/api/accounts", json=account("1001", mt5_path=PATH_B), headers=multi.ben).status_code == 201
    with open(mt5_helpers.CACHE_FILE, encoding="utf-8") as fh:
        assert json.load(fh) == {"1002": cache["1002"]}
    assert os.path.getmtime(mt5_helpers.CACHE_FILE) == 1_760_000_000  # TTL der anderen Konten unverändert


@pytest.mark.feature("USR-03")
def test_bot_findet_konto_mit_fuehrenden_nullen(worker_dir, seed_accounts):
    """id "002001" bleibt Text, login wird 2001: Bot und Wächter suchen wie /start über id oder login."""
    from src.utils.bot_watchdog import account_exists

    seed_accounts(account("002001"))
    assert account_exists("002001") and account_exists("2001") and not account_exists("1")


@pytest.mark.feature("USR-03")
def test_neues_konto_ohne_alte_daten_legt_keinen_ordner_an(multi):  # noqa: F811
    assert multi.client.post("/api/accounts", json=account("2001", mt5_path=PATH_NEW), headers=multi.anna).status_code == 201
    assert not (multi.worker_dir / "data" / "detached_accounts").exists()


@pytest.mark.feature("USR-03")
def test_jede_kontodatei_aus_paths_wird_getrennt(worker_dir):
    """Schutz für später: ein neuer Pfad je Konto in paths.py fehlt sonst still in account_data.account_paths."""
    import inspect
    import os

    from src.utils import account_data, paths

    own_rule = {"get_media_dir"}  # account_media.claim_account
    checked = 0
    for name, fn in inspect.getmembers(paths, inspect.isfunction):
        if not name.startswith("get_") or "account_id" not in inspect.signature(fn).parameters or name in own_rule:
            continue
        path = fn("1001")
        target = path if os.path.splitext(path)[1] else os.path.join(path, "x")
        os.makedirs(os.path.dirname(target), exist_ok=True)
        open(target, "w").close()
        found = account_data.account_paths("1001")
        assert any(path == p or path.startswith(p + os.sep) for p in found), name
        checked += 1
    assert checked >= 13


@pytest.mark.feature("USR-03")
def test_botstart_holt_keine_logs_fremder_konten(worker_dir):
    """Die Kennung muss im Dateinamen allein stehen: "1" (oder "100") darf nicht err_1001.log einsammeln."""
    from src.utils import paths

    logs = worker_dir / "logs"
    for name in ("err_1001.log", "met_1001.json", "met_100.json", "err_100.log.1", "robot_100_alt.json", "MT5_20260100.log"):
        (logs / name).write_text(name, encoding="utf-8")
    paths.migrate_orphan_logs("1")
    paths.migrate_orphan_logs("100")
    assert sorted(p.name for p in logs.iterdir() if p.is_file()) == ["MT5_20260100.log", "err_1001.log", "met_1001.json"]
    assert sorted(p.name for p in (logs / "100").iterdir()) == ["err_100.log.1", "met_100.json", "robot_100_alt.json"]
    assert list((logs / "1").iterdir()) == []


# --------------------------------------------------------------------------- Befund 33
@pytest.mark.feature("USR-05")
def test_revalidate_survives_read_error(multi, monkeypatch):  # noqa: F811
    from src.api import ws_server

    monkeypatch.setattr(ws_server, "WS_REVALIDATE_SECONDS", 0)
    calls = [0]

    def access(principal, account_id):
        calls[0] += 1
        if calls[0] == 1:
            raise json.JSONDecodeError("x", "", 0)
        return False

    monkeypatch.setattr(ws_server, "can_access_account", access)
    closed = []

    class WS:
        async def close(self, code):
            closed.append(code)

    try:
        asyncio.run(ws_server._revalidate(WS(), multi.anna["X-API-Key"], "1001"))
    except json.JSONDecodeError:
        pass  # so endete die Prüfung vor der Korrektur; `closed` bleibt dann leer
    assert closed == [1008]


@pytest.mark.feature("USR-05")
def test_dauerhafter_lesefehler_schliesst_die_verbindung(multi, monkeypatch):  # noqa: F811
    """Kann der Worker die Berechtigung mehrmals nacheinander nicht prüfen, bleibt die Verbindung nicht offen."""
    from src.api import ws_server

    monkeypatch.setattr(ws_server, "WS_REVALIDATE_SECONDS", 0)
    # Fehler, ok, dann nur noch Fehler: der Zähler beginnt nach einer gelungenen Prüfung neu
    answers = [OSError("x"), OSError("x"), True] + [OSError("x")] * 3
    calls = []

    def access(principal, account_id):
        answer = answers[len(calls)]
        calls.append(answer)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(ws_server, "can_access_account", access)
    closed = []

    class WS:
        async def close(self, code):
            closed.append(code)

    asyncio.run(ws_server._revalidate(WS(), multi.anna["X-API-Key"], "1001"))
    assert closed == [1011] and len(calls) == len(answers)


@pytest.mark.feature("USR-05")
def test_accounts_json_wird_atomar_ersetzt(multi, monkeypatch):  # noqa: F811
    """Ursache des Lesefehlers: die Datei wurde an Ort und Stelle geschrieben. Scheitert das Schreiben, bleibt die alte."""
    from src.api import helpers

    before = _stored(multi.worker_dir)
    with pytest.raises(TypeError):
        helpers._save_accounts([{"id": "1", "x": object()}])
    assert _stored(multi.worker_dir) == before
