"""FRM-95: /api/me/telegram/{recipients,invites,sender-name}: eigene Daten, fremde Kennungen 404, nichts Geheimes in den Antworten."""
import re

import pytest

from src.utils import telegram_guests as tg_guests
from tests.api.test_telegram_api import bot, do_link, multi  # noqa: F401
from tests.telegram_helpers import tg, update  # noqa: F401

pytestmark = pytest.mark.feature("FRM-95")

BASE = "/api/me/telegram"
CHAT = 8880001112223  # länger als ein Zeitstempel: „888“ kam zufällig in `since` vor (CI rot 2027-01-02)


def make_invite(client, headers, name="Halil"):
    res = client.post(f"{BASE}/invites", headers=headers, json={} if name is None else {"sender_name": name})
    assert res.status_code == 200, res.text
    return res


def accept(bot, res, chat, upd, first="Anna"):  # noqa: F811
    code = res.json()["url"].split("start=")[1]
    bot.handle_update({"update_id": upd, "message": {"message_id": upd, "chat": {"id": chat, "type": "private"}, "text": f"/start {code}",
                                                      "from": {"first_name": first, "language_code": "en"}}})


def overview(client, headers):
    res = client.get(f"{BASE}/recipients", headers=headers)
    assert res.status_code == 200
    return res.json()


def test_invite_accept_list_pause_resume_remove(client, multi, bot, tg):  # noqa: F811
    h = multi["anna"]
    assert overview(client, h) == {"sender_name": None, "limit": 10, "used": 0, "persons": [], "invites": [], "expired": []}
    assert client.post(f"{BASE}/invites", headers=h, json={"sender_name": "Halil"}).status_code == 409  # eigenes Telegram fehlt
    do_link(client, bot, h, 777, 1)
    assert client.post(f"{BASE}/invites", headers=h, json={}).status_code == 422
    assert client.post(f"{BASE}/invites", headers=h, json={"sender_name": "  "}).status_code == 422
    assert client.post(f"{BASE}/invites", headers=h, json={"sender_name": "x" * 41}).status_code == 422
    res = make_invite(client, h)
    assert res.headers["cache-control"] == "no-store"
    body = res.json()
    assert set(body) == {"id", "url", "label", "created_at", "expires_at", "remaining"} and body["expires_at"] - body["created_at"] == 86400
    assert re.fullmatch(r"https://t\.me/grid_test_bot\?start=[A-Za-z0-9_-]{1,64}", body["url"])
    open_ = overview(client, h)
    assert open_["sender_name"] == "Halil" and open_["used"] == 1
    assert open_["invites"] == [{"id": body["id"], "label": None, "viewable": True, "created_at": body["created_at"], "expires_at": body["expires_at"]}]
    accept(bot, res, CHAT, 2)
    view = overview(client, h)
    assert view["invites"] == [] and view["used"] == 1
    person = view["persons"][0]
    assert set(person) == {"id", "name", "state", "since", "updated_at"} and person["name"] == "Anna" and person["state"] == "active"
    assert str(CHAT) not in str(view) and "hash" not in str(view) and body["url"].split("start=")[1] not in str(view)
    pid = person["id"]
    assert client.post(f"{BASE}/recipients/{pid}/pause", headers=h).json() == {"state": "paused"}
    assert client.post(f"{BASE}/recipients/{pid}/pause", headers=h).status_code == 409
    assert client.post(f"{BASE}/recipients/{pid}/resume", headers=h).json() == {"state": "active"}
    assert client.delete(f"{BASE}/recipients/{pid}", headers=h).json() == {"removed": True, "notified": True}
    assert client.delete(f"{BASE}/recipients/{pid}", headers=h).status_code == 404
    assert overview(client, h)["persons"] == []
    # das Feldschema der bisherigen Statusantwort bleibt
    assert set(client.get(BASE, headers=h).json()) == {"state", "configured", "linked", "blocked", "bot_username", "linked_at", "code_pending"}


def test_sender_name_can_be_read_and_changed(client, multi, bot):  # noqa: F811
    h = multi["anna"]
    assert client.get(f"{BASE}/sender-name", headers=h).json() == {"sender_name": None}
    assert client.put(f"{BASE}/sender-name", headers=h, json={"sender_name": " Halil "}).json() == {"sender_name": "Halil"}
    assert client.get(f"{BASE}/sender-name", headers=h).json() == {"sender_name": "Halil"}
    assert client.put(f"{BASE}/sender-name", headers=h, json={"sender_name": ""}).status_code == 422
    do_link(client, bot, h, 777, 1)
    make_invite(client, h, name=None)  # der gespeicherte Name genügt


def test_cancel_and_limit(client, multi, bot):  # noqa: F811
    h = multi["anna"]
    do_link(client, bot, h, 777, 1)
    ids = [make_invite(client, h).json()["id"] for _ in range(10)]
    res = client.post(f"{BASE}/invites", headers=h, json={})
    assert res.status_code == 409 and res.json()["detail"] == "recipient limit reached"
    assert client.delete(f"{BASE}/invites/{ids[0]}", headers=h).json() == {"cancelled": True}
    assert client.delete(f"{BASE}/invites/{ids[0]}", headers=h).status_code == 404
    make_invite(client, h)


def test_ids_of_another_user_are_404(client, multi, bot):  # noqa: F811
    anna, ben = multi["anna"], multi["ben"]
    do_link(client, bot, anna, 777, 1)
    accept(bot, make_invite(client, anna), 888, 2)
    invite_id = make_invite(client, anna).json()["id"]
    pid = overview(client, anna)["persons"][0]["id"]
    for who in (ben, multi["admin"]):
        assert client.delete(f"{BASE}/invites/{invite_id}", headers=who).status_code == 404
        assert client.get(f"{BASE}/invites/{invite_id}/link", headers=who).status_code == 404
        assert client.post(f"{BASE}/invites/{invite_id}/renew", headers=who).status_code == 404
        assert client.put(f"{BASE}/invites/{invite_id}/label", headers=who, json={"label": "x"}).status_code == 404
        assert client.post(f"{BASE}/recipients/{pid}/pause", headers=who).status_code == 404
        assert client.post(f"{BASE}/recipients/{pid}/resume", headers=who).status_code == 404
        assert client.delete(f"{BASE}/recipients/{pid}", headers=who).status_code == 404
        assert overview(client, who)["persons"] == [] == overview(client, who)["invites"]
    after = overview(client, anna)
    assert after["persons"][0]["state"] == "active" and len(after["invites"]) == 1


def test_every_endpoint_needs_a_key(client, multi):  # noqa: F811
    for method, path in (("get", "/recipients"), ("post", "/invites"), ("delete", "/invites/1"), ("get", "/invites/1/link"), ("post", "/invites/1/renew"), ("put", "/invites/1/label"),
                         ("post", "/recipients/1/pause"),
                         ("post", "/recipients/1/resume"), ("delete", "/recipients/1"), ("get", "/sender-name"), ("put", "/sender-name")):
        assert getattr(client, method)(BASE + path).status_code == 401, path


def test_without_a_bot_token_no_invitation(client, multi, monkeypatch):  # noqa: F811
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    assert client.post(f"{BASE}/invites", headers=multi["anna"], json={"sender_name": "A"}).status_code == 503
    assert client.get(f"{BASE}/recipients", headers=multi["anna"]).status_code == 200


def test_deleting_a_user_removes_invitations_and_persons(client, multi, bot):  # noqa: F811
    anna = multi["ids"]["anna"]
    do_link(client, bot, multi["anna"], 777, 1)
    accept(bot, make_invite(client, multi["anna"]), 888, 2)
    make_invite(client, multi["anna"])
    assert client.delete(f"/api/users/{anna}", headers=multi["admin"]).status_code == 200
    view = tg_guests.overview(anna, 0)
    assert view["persons"] == [] == view["invites"] and tg_guests.sender_name(anna) is None


# ---------------------------------------------------------------- 1230-A1: Einladung ansehen und erneut einladen
def test_the_open_invitation_can_be_shown_again_and_renewed(client, multi, bot):  # noqa: F811
    h = multi["anna"]
    do_link(client, bot, h, 777, 1)
    made = client.post(f"{BASE}/invites", headers=h, json={"sender_name": "Halil", "label": "  Ayşe "})
    first = made.json()
    assert first["label"] == "Ayşe" and first["remaining"] == 86400
    for _ in range(2):
        res = client.get(f"{BASE}/invites/{first['id']}/link", headers=h)
        assert res.status_code == 200 and res.headers["cache-control"] == "no-store"
        assert res.json()["url"] == first["url"] and res.json()["expires_at"] == first["expires_at"] and 0 < res.json()["remaining"] <= 86400
    res = client.post(f"{BASE}/invites/{first['id']}/renew", headers=h)
    assert res.status_code == 200 and res.headers["cache-control"] == "no-store"
    second = res.json()
    assert second["id"] == first["id"] and second["url"] != first["url"] and second["label"] == "Ayşe"
    assert client.get(f"{BASE}/invites/{first['id']}/link", headers=h).json()["url"] == second["url"]
    assert overview(client, h)["used"] == 1
    accept(bot, made, 888, 2)  # der alte Link gilt nicht mehr
    assert overview(client, h)["persons"] == []
    accept(bot, res, 888, 3)
    assert [p["state"] for p in overview(client, h)["persons"]] == ["active"]
    assert client.get(f"{BASE}/invites/{first['id']}/link", headers=h).status_code == 404
    assert client.post(f"{BASE}/invites/{first['id']}/renew", headers=h).status_code == 404


def test_the_label_can_be_changed_and_cleared(client, multi, bot):  # noqa: F811
    h = multi["anna"]
    do_link(client, bot, h, 777, 1)
    iid = make_invite(client, h).json()["id"]
    path = f"{BASE}/invites/{iid}/label"
    assert client.put(path, headers=h, json={"label": " Ayşe  K. "}).json() == {"label": "Ayşe K."}
    assert overview(client, h)["invites"][0]["label"] == "Ayşe K."
    assert client.put(path, headers=h, json={"label": "x" * 41}).status_code == 422
    assert client.put(path, headers=h, json={"label": ""}).json() == {"label": None}
    assert client.post(f"{BASE}/invites", headers=h, json={"label": "x" * 41}).status_code == 422
    assert overview(client, h)["used"] == 1


def test_after_a_change_of_the_bot_token_only_renewing_helps(client, multi, bot, monkeypatch):  # noqa: F811
    h = multi["anna"]
    do_link(client, bot, h, 777, 1)
    iid = make_invite(client, h).json()["id"]
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "999:another-token")
    assert overview(client, h)["invites"][0]["viewable"] is False
    res = client.get(f"{BASE}/invites/{iid}/link", headers=h)
    assert res.status_code == 409 and res.json()["detail"] == "link cannot be shown"
    assert client.post(f"{BASE}/invites/{iid}/renew", headers=h).status_code == 200
    assert overview(client, h)["invites"][0]["viewable"] is True


def test_renewing_needs_the_own_telegram(client, multi, bot):  # noqa: F811
    h = multi["anna"]
    do_link(client, bot, h, 777, 1)
    iid = make_invite(client, h).json()["id"]
    assert client.delete(BASE, headers=h).status_code == 200
    res = client.post(f"{BASE}/invites/{iid}/renew", headers=h)
    assert res.status_code == 409 and res.json()["detail"] == "telegram is not linked"
