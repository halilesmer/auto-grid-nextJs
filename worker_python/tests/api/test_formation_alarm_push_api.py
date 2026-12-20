"""FRM-84: Meldungen vom Worker an die Verbindungen des Benutzers und der Verlauf auf dem Worker (plan 1219-A1, Phase 4)."""
import json
import threading
import time

import pytest
from fastapi.testclient import TestClient

from src.api.auth import API_KEY_QUERY_PARAM
from src.utils import formation_alarm
from src.utils import formation_alarm_db as alarm_db
from tests.api.conftest import account

pytestmark = pytest.mark.feature("FRM-84")

NOW = 1_800_000_000_000
NOTICE = {"key": "k1", "symbol": "EURUSD", "form": "ABCD", "tf": "H1", "side": "buy", "events": ["valid"], "channels": {"card": True, "system": True, "sound": False, "telegram": False}, "trade": None}


@pytest.fixture
def multi(client, worker_dir, monkeypatch, seed_accounts):
    from src.api import auth, users_store

    admin = "admin-" + "key-for-tests"
    monkeypatch.setattr(auth, "WORKER_API_KEY", admin)
    anna, anna_key = users_store.create_user("Anna")
    ben, ben_key = users_store.create_user("Ben")
    anna, ben = anna["id"], ben["id"]
    seed_accounts(account("1001", owner=anna), account("1002", owner=ben))
    return {"anna": {"X-API-Key": anna_key}, "ben": {"X-API-Key": ben_key}, "admin": {"X-API-Key": admin}, "keys": {"anna": anna_key, "ben": ben_key, "admin": admin}, "ids": {"anna": anna, "ben": ben}}


def seed(uid, acc, key="k1", at=NOW):
    alarm_db.save_result(uid, acc, f"{acc}|EURUSD", "fp", {}, [{**NOTICE, "key": key}], "single", at_ms=at)
    return alarm_db.list_history(uid, acc)[0]["id"]


def test_history_route_is_own_and_since(client, multi):
    anna = multi["ids"]["anna"]
    first, second = seed(anna, "1001", "a"), seed(anna, "1001", "b")
    got = client.get("/api/me/formation-alarm/history?account=1001", headers=multi["anna"]).json()
    assert [e["id"] for e in got["entries"]] == [second, first] and got["latest_id"] == second and got["limit"] == 100
    assert [e["id"] for e in client.get(f"/api/me/formation-alarm/history?account=1001&since={first}", headers=multi["anna"]).json()["entries"]] == [second]
    assert client.get(f"/api/me/formation-alarm/history?account=1001&since={second}", headers=multi["anna"]).json()["entries"] == []
    # Ben und der Administrator sehen Annas Konto nicht; fremdes und fehlendes Konto = dieselbe 404
    assert client.get("/api/me/formation-alarm/history?account=1001", headers=multi["ben"]).status_code == 404
    assert client.get("/api/me/formation-alarm/history?account=9999", headers=multi["ben"]).status_code == 404
    # Der Administrator darf das Konto öffnen, sieht aber nur den eigenen (leeren) Verlauf, nie den von Anna
    assert client.get("/api/me/formation-alarm/history?account=1001", headers=multi["admin"]).json()["entries"] == []
    assert client.get("/api/me/formation-alarm/history?account=12ab", headers=multi["anna"]).status_code == 404
    assert client.get("/api/me/formation-alarm/history?account=1001").status_code == 401


def test_clear_only_own_history_and_access_is_checked(client, multi):
    anna, ben = multi["ids"]["anna"], multi["ids"]["ben"]
    seed(anna, "1001")
    seed(ben, "1002")
    assert client.delete("/api/me/formation-alarm/history?account=1001", headers=multi["ben"]).status_code == 404
    assert alarm_db.count_history(anna, "1001") == 1
    assert client.delete("/api/me/formation-alarm/history?account=1001", headers=multi["anna"]).json() == {"cleared": 1}
    assert alarm_db.count_history(anna, "1001") == 0 and alarm_db.count_history(ben, "1002") == 1
    assert client.delete("/api/me/formation-alarm/history?account=1001").status_code == 401


def test_numbers_do_not_come_back_after_clear(client, multi):
    anna = multi["ids"]["anna"]
    first = seed(anna, "1001")
    client.delete("/api/me/formation-alarm/history?account=1001", headers=multi["anna"])
    assert seed(anna, "1001") > first  # `since` einer Maschine bleibt gültig


def _app():
    """Kleine App mit der Lebensdauer des WebSocket-Routers (die Lebensdauer von `main.app` endet mit `os._exit`)."""
    from fastapi import FastAPI

    from src.api import api_router

    app = FastAPI(lifespan=ws_lifespan())
    app.include_router(api_router, prefix="/api")
    app.include_router(_ws().router, prefix="/ws")
    return app


def _ws():
    import src.api.ws_server as ws

    return ws


def ws_lifespan():
    return _ws().router_lifespan


class Collector:
    """Liest die Nachrichten einer Verbindung in einem Thread (das Streamen schickt jede Sekunde Metriken; ein blockierendes Lesen im Test würde hängen)."""

    def __init__(self, conn):
        self.messages: list[dict] = []
        self.conn = conn
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        try:
            while True:
                self.messages.append(json.loads(self.conn.receive_text()))
        except Exception:  # noqa: BLE001  (Verbindung geschlossen)
            pass

    def alarms(self, kind="formation_alarm", wait=0.0):
        end = time.time() + wait
        while True:
            found = [m for m in self.messages if m["type"] == kind]
            if found or time.time() >= end:
                return found
            time.sleep(0.02)


def _wait_connections(ws, n):
    for _ in range(150):
        if len(ws.manager.owners) == n:
            return
        time.sleep(0.02)
    raise AssertionError("connections not registered")


def test_push_goes_only_to_the_connections_of_that_user(multi, monkeypatch):
    import src.api.ws_server as ws

    monkeypatch.setattr(ws.manager, "active_connections", {})
    monkeypatch.setattr(ws.manager, "owners", {})
    anna = multi["ids"]["anna"]
    k = API_KEY_QUERY_PARAM
    with TestClient(_app()) as client:
        with client.websocket_connect(f"/ws/stream?account_id=1001&{k}={multi['keys']['anna']}") as a1, client.websocket_connect(f"/ws/stream?account_id=1001&{k}={multi['keys']['anna']}") as a2, client.websocket_connect(
            f"/ws/stream?account_id=1002&{k}={multi['keys']['ben']}"
        ) as b:
            ca1, ca2, cb = Collector(a1), Collector(a2), Collector(b)
            _wait_connections(ws, 3)
            entry_id = seed(anna, "1001")
            formation_alarm._push_notices(anna, "1001", [entry_id])
            for c in (ca1, ca2):  # beide Geräte (zwei Verbindungen) von Anna
                got = c.alarms(wait=3)
                assert len(got) == 1 and got[0]["payload"]["account_id"] == "1001"
                assert [e["id"] for e in got[0]["payload"]["entries"]] == [entry_id] and got[0]["payload"]["entries"][0]["channels"]["system"] is True
            # Ben bekommt nichts, auch nicht den Hinweis auf Annas Konto
            time.sleep(0.5)
            assert cb.alarms() == [] and cb.alarms("formation_alarm_clear") == []
            # Leeren schickt an Annas Geräte, nicht an Ben
            assert client.delete("/api/me/formation-alarm/history?account=1001", headers=multi["anna"]).status_code == 200
            assert ca2.alarms("formation_alarm_clear", wait=3)
            time.sleep(0.5)
            assert cb.alarms("formation_alarm_clear") == []


def test_access_is_checked_again_for_each_message(multi, monkeypatch, seed_accounts):
    import src.api.ws_server as ws

    monkeypatch.setattr(ws.manager, "active_connections", {})
    monkeypatch.setattr(ws.manager, "owners", {})
    monkeypatch.setattr(ws, "WS_REVALIDATE_SECONDS", 3600.0)  # die Prüfschleife schließt hier nicht; die Zustellung prüft selbst
    anna, ben = multi["ids"]["anna"], multi["ids"]["ben"]
    with TestClient(_app()) as client:
        with client.websocket_connect(f"/ws/stream?account_id=1001&{API_KEY_QUERY_PARAM}={multi['keys']['anna']}") as a:
            ca = Collector(a)
            _wait_connections(ws, 1)
            # Das Konto gehört jetzt Ben: Anna bekommt nichts mehr, obwohl die Verbindung offen ist
            seed_accounts(account("1001", owner=ben), account("1002", owner=ben))
            entry_id = seed(anna, "1001")
            formation_alarm._push_notices(anna, "1001", [entry_id])
            time.sleep(0.7)
            assert ca.alarms() == []
            assert ws.manager.user_connections(anna, "1001") == []


def test_no_sink_means_no_push_and_no_error():
    formation_alarm.set_notice_sink(None)
    formation_alarm._push_notices("u", "1001", [1])
    formation_alarm.set_notice_sink(lambda *a: (_ for _ in ()).throw(RuntimeError("1001")))
    try:
        formation_alarm._push_notices("u", "1001", [1])  # Fehler der Senke stoppt die Suche nicht
    finally:
        formation_alarm.set_notice_sink(None)
