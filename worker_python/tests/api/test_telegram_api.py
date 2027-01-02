"""FRM-82: /api/me/telegram* und /api/me/formation-alarm/entry/{id}: Bindung, Zugriffsschutz, Benutzertrennung. Falsches Telegram-HTTP."""
import re
import time

import pytest

from src.utils import formation_alarm_db as alarm_db
from src.utils import telegram_bot as tb
from src.utils import telegram_db as tdb
from tests.api.conftest import account
from tests.telegram_helpers import NOW, TOKEN, fake_formatter, tg, update  # noqa: F401

pytestmark = pytest.mark.feature("FRM-82")


@pytest.fixture
def multi(client, worker_dir, monkeypatch):
    from src.api import auth, users_store

    admin = "admin-" + "key-for-tests"
    monkeypatch.setattr(auth, "WORKER_API_KEY", admin)
    anna, anna_key = users_store.create_user("Anna")
    ben, ben_key = users_store.create_user("Ben")
    return {"anna": {"X-API-Key": anna_key}, "ben": {"X-API-Key": ben_key}, "admin": {"X-API-Key": admin}, "ids": {"anna": anna["id"], "ben": ben["id"]}}


@pytest.fixture
def bot(tg):
    b = tb.TelegramBot(formatter=fake_formatter, locale_fn=lambda uid: "en")
    tb._bot = b
    return b


def do_link(client, bot, headers, chat, upd):
    url = client.post("/api/me/telegram/link", headers=headers).json()["url"]
    bot.handle_update(update(upd, chat, f"/start {url.split('start=')[1]}"))


def test_not_set_up_without_a_token(client, multi, monkeypatch):
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    state = client.get("/api/me/telegram", headers=multi["anna"]).json()
    assert state["state"] == "not_configured" and state["configured"] is False and state["linked"] is False and state["bot_username"] is None
    assert client.post("/api/me/telegram/link", headers=multi["anna"]).status_code == 503
    assert client.post("/api/me/telegram/test", headers=multi["anna"]).status_code == 503
    assert client.delete("/api/me/telegram", headers=multi["anna"]).status_code == 200


CHAT = 7770001112223  # länger als ein Zeitstempel: „777“ kann zufällig in `linked_at` vorkommen


def test_link_flow_state_test_and_unlink(client, multi, bot, tg):
    h = multi["anna"]
    state = client.get("/api/me/telegram", headers=h).json()
    assert state["state"] == "not_linked" and state["bot_username"] == "grid_test_bot" and state["linked_at"] is None
    res = client.post("/api/me/telegram/link", headers=h)
    assert res.status_code == 200 and res.headers["cache-control"] == "no-store"
    body = res.json()
    assert re.fullmatch(r"https://t\.me/grid_test_bot\?start=[A-Za-z0-9_-]{1,64}", body["url"]) and body["expires_in"] == 600
    assert client.get("/api/me/telegram", headers=h).json()["code_pending"] is True
    # ein zweiter Code macht den ersten ungültig
    second = client.post("/api/me/telegram/link", headers=h).json()["url"]
    bot.handle_update(update(1, CHAT, "/start " + body["url"].split("start=")[1]))
    assert client.get("/api/me/telegram", headers=h).json()["linked"] is False
    bot.handle_update(update(2, CHAT, "/start " + second.split("start=")[1]))
    state = client.get("/api/me/telegram", headers=h).json()
    assert state["state"] == "linked" and state["linked"] is True and state["linked_at"] > 0 and state["code_pending"] is False
    assert str(CHAT) not in str(state) and "chat" not in " ".join(state)  # keine Chat-Kennung nach außen
    # Test-Nachricht
    assert client.post("/api/me/telegram/test", headers=h).json() == {"queued": True}
    bot.process_outbox_once()
    bot.process_outbox_once(time.time() + 5)  # zwischen zwei Nachrichten an einen Chat liegt mindestens eine Sekunde
    assert [m["text"].split("|")[0] for m in tg.sent(CHAT)] == ["linked", "test"]
    # Lösen
    assert client.delete("/api/me/telegram", headers=h).json() == {"linked": False, "was_linked": True}
    assert client.get("/api/me/telegram", headers=h).json()["state"] == "not_linked"
    assert client.post("/api/me/telegram/test", headers=h).status_code == 409


def test_blocked_state_after_a_403(client, multi, bot, tg):
    do_link(client, bot, multi["anna"], 777, 1)
    bot.process_outbox_once()
    client.post("/api/me/telegram/test", headers=multi["anna"])
    tg.script["sendMessage"] = [(403, {"ok": False, "description": "Forbidden"})]
    bot.process_outbox_once(time.time() + 5)
    state = client.get("/api/me/telegram", headers=multi["anna"]).json()
    assert state["state"] == "blocked" and state["blocked"] is True and state["linked"] is False


def test_users_are_separate(client, multi, bot):
    do_link(client, bot, multi["anna"], 777, 1)
    assert client.get("/api/me/telegram", headers=multi["ben"]).json()["state"] == "not_linked"
    assert client.post("/api/me/telegram/test", headers=multi["ben"]).status_code == 409
    assert client.delete("/api/me/telegram", headers=multi["ben"]).json()["was_linked"] is False
    assert client.get("/api/me/telegram", headers=multi["anna"]).json()["linked"] is True
    assert client.get("/api/me/telegram", headers=multi["admin"]).json()["linked"] is False
    # Annas Chat bindet sich nicht an Ben
    code = client.post("/api/me/telegram/link", headers=multi["ben"]).json()["url"].split("start=")[1]
    bot.handle_update(update(5, 777, f"/start {code}"))
    assert client.get("/api/me/telegram", headers=multi["ben"]).json()["linked"] is False
    assert client.get("/api/me/telegram", headers=multi["anna"]).json()["linked"] is True


def test_every_endpoint_needs_a_key(client, multi):
    for method, path in (("get", "/api/me/telegram"), ("post", "/api/me/telegram/link"), ("post", "/api/me/telegram/test"), ("delete", "/api/me/telegram"),
                         ("get", "/api/me/formation-alarm/entry/1")):
        assert getattr(client, method)(path).status_code == 401, path


def seed_entry(user_id, account_id):
    notice = {"key": "k1", "symbol": "EURUSD", "form": "ABCD", "tf": "H1", "side": "buy", "events": ["valid"], "channels": {"system": False, "sound": False, "telegram": True},
              "trade": {"entry": 1.1, "stop": 1.0, "target": 1.3}}
    alarm_db.save_result(user_id, account_id, f"{account_id}|EURUSD", "fp", {}, [notice], "single", at_ms=NOW)
    return alarm_db.list_history(user_id, account_id)[0]["id"]


def test_entry_is_only_for_its_owner_and_checks_account_access_again(client, multi, seed_accounts):
    anna = multi["ids"]["anna"]
    path = seed_accounts(account("1001", owner=anna))
    entry_id = seed_entry(anna, "1001")
    got = client.get(f"/api/me/formation-alarm/entry/{entry_id}", headers=multi["anna"])
    assert got.status_code == 200
    assert got.json() | {"channels": None} == {"id": entry_id, "account_id": "1001", "key": "k1", "symbol": "EURUSD", "form": "ABCD", "tf": "H1", "side": "buy", "at": NOW, "batch": "single", "events": ["valid"], "channels": None,
                                         "trade": {"entry": 1.1, "stop": 1.0, "target": 1.3}}
    assert client.get(f"/api/me/formation-alarm/entry/{entry_id}", headers=multi["ben"]).status_code == 404
    assert client.get(f"/api/me/formation-alarm/entry/{entry_id}", headers=multi["admin"]).status_code == 404  # auch der Administrator: der Eintrag gehört Anna
    assert client.get("/api/me/formation-alarm/entry/99999", headers=multi["anna"]).status_code == 404
    # Das Konto gehört Anna nicht mehr: der Zugriff wird bei jeder Anfrage neu geprüft
    path.write_text(path.read_text().replace(anna, multi["ids"]["ben"]), encoding="utf-8")
    assert client.get(f"/api/me/formation-alarm/entry/{entry_id}", headers=multi["anna"]).status_code == 404


def test_deleting_a_user_removes_link_code_and_queue(client, multi, bot, tg):
    anna = multi["ids"]["anna"]
    do_link(client, bot, multi["anna"], 777, 1)
    client.post("/api/me/telegram/test", headers=multi["anna"])
    client.post("/api/me/telegram/link", headers=multi["anna"])  # ein neuer Code wartet
    tdb.enqueue(anna, "notice:held", {"kind": "notice"}, now=NOW)
    assert tdb.pending_count(anna) >= 1 and tdb.code_pending(anna)
    do_link(client, bot, multi["ben"], 888, 2)
    assert client.delete(f"/api/users/{anna}", headers=multi["admin"]).status_code == 200
    assert tdb.get_link(anna) is None and not tdb.code_pending(anna) and tdb.pending_count(anna) == 0
    assert tdb.link_by_chat(777) is None
    before = len(tg.calls)
    bot.handle_update(update(9, 777, "hello"))  # der Chat des gelöschten Benutzers bekommt keine Hilfe mehr
    assert tdb.pending_count() == 1 and len(tg.calls) == before  # nur Bens Bestätigung wartet noch
    assert tdb.get_link(multi["ids"]["ben"])["chat_id"] == 888  # andere Benutzer bleiben gebunden
