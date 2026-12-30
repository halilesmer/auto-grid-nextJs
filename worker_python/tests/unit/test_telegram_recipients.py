"""FRM-95: eingeladene Telegram-Empfänger (Plan 1229-A3, Schritt 2): Einladung, Annahme, Grenze, Zustände, Warteschlange, /stop, Migration.

Falsches Telegram-HTTP; der Formatierer ist nachgemacht (die echten Texte: test_telegram_recipient_texts.py, echtes Deno)."""
import hashlib
import json
import sqlite3
import threading

import pytest

from src.utils import formation_alarm_db as db
from src.utils import telegram_bot as tb
from src.utils import telegram_db as tdb
from src.utils import telegram_guests as tg_guests
from tests.telegram_helpers import NOW, Clock, tg  # noqa: F401

pytestmark = pytest.mark.feature("FRM-95")

OWNER = "admin"
OWNER_CHAT = 1000
ANNA = 2001
BEA = 2002
BROKER = 1_765_259_200
DAY = 86400


@pytest.fixture(autouse=True)
def alarm_file(tmp_path, monkeypatch):
    path = tmp_path / "formation_alarm.sqlite"
    monkeypatch.setattr(db, "get_formation_alarm_db_path", lambda: str(path))
    db._initialized.discard(str(path))
    return path


@pytest.fixture
def clock():
    return Clock(NOW)


@pytest.fixture
def jobs():
    return []


@pytest.fixture
def bot(tg, clock, jobs):  # noqa: F811
    def formatter(job):
        jobs.append(dict(job))
        notice = job.get("notice") or {}
        text = f"{job['kind']}|{job.get('locale')}|{job.get('sender', '')}|{notice.get('symbol', '')}"
        out = {"text": text, "button": None}
        if job["kind"] == "stop_choice":
            out.update(own="my own", all="all of them")
        return out

    return tb.TelegramBot(formatter=formatter, locale_fn=lambda uid: "tr", clock=clock)


def message(update_id, chat_id, text, lang="de", first="Anna", last="K.", chat_type="private"):
    sender = {"language_code": lang, "first_name": first}
    if last:
        sender["last_name"] = last
    return {"update_id": update_id, "message": {"message_id": update_id, "chat": {"id": chat_id, "type": chat_type}, "text": text, "from": sender}}


def press(update_id, chat_id, data, lang="de"):
    return {"update_id": update_id, "callback_query": {"id": f"cb{update_id}", "data": data, "from": {"id": chat_id, "language_code": lang},
                                                       "message": {"message_id": 1, "chat": {"id": chat_id, "type": "private"}}}}


def link(user=OWNER, chat=OWNER_CHAT, code="own-code-1", now=NOW):
    tdb.new_code(user, code, now=now)
    assert tdb.consume_code(code, chat, now)[0] == "linked"


def invite(user=OWNER, name="Halil", now=NOW):
    tg_guests.set_sender_name(user, name)
    code = tg_guests.new_invite_code()
    info = tg_guests.create_invite(user, code, now)
    return code, info


def join(bot, chat=ANNA, user=OWNER, name="Halil", upd=1, **who):
    code, _ = invite(user, name, bot._clock())
    bot.handle_update(message(upd, chat, f"/start {code}", **who))
    person = [p for p in tg_guests.overview(user, bot._clock())["persons"] if tg_guests.chat_of(p["id"]) == chat]
    assert len(person) == 1
    return person[0]["id"]


def flush(bot, clock, seconds=2):
    """Alles Fällige senden; zwischen zwei Nachrichten an einen Chat liegt mindestens eine Sekunde."""
    for _ in range(8):
        clock.now += seconds
        bot.process_outbox_once()
    bot.process_replies_once()


def texts(tg, chat):  # noqa: F811
    return [m["text"] for m in tg.sent(chat)]


def kinds(tg, chat):  # noqa: F811
    return [t.split("|")[0] for t in texts(tg, chat)]


def notice(symbol="EURUSD", events=("valid",), trade=None, telegram=True):
    out = {"symbol": symbol, "form": "ABCD", "tf": "H1", "side": "buy", "events": list(events), "channels": {"telegram": telegram}}
    if trade:
        out["trade"] = trade
    return out


def deliver(clock, notices, user=OWNER, ids=None, turn="turn-1"):
    ids = ids or list(range(1, len(notices) + 1))
    tdb._transaction(lambda conn: tdb.enqueue_notices(conn, user, ids, notices, "Demo Konto", BROKER, clock.now, turn))
    tdb.release_held(clock.now)


def states(user=OWNER, now=NOW):
    return {p["name"]: p["state"] for p in tg_guests.overview(user, now)["persons"]}


def rows(where="1=1"):
    conn = sqlite3.connect(db.get_formation_alarm_db_path())
    try:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute(f"SELECT * FROM tg_outbox WHERE {where} ORDER BY id")]
    finally:
        conn.close()


# ---------------------------------------------------------------- Einladung (1)
def test_an_invitation_keeps_only_the_hash_and_differs_from_the_own_link_code(alarm_file):
    link()
    code, info = invite()
    assert tg_guests.is_invite_code(code) and tdb.CODE_RE.fullmatch(code) and len(code) <= 64
    import secrets

    assert not any(tg_guests.is_invite_code(secrets.token_urlsafe(16)) for _ in range(50))  # der eigene Code ist nie eine Einladung
    assert info["expires_at"] == NOW + DAY
    tdb._read(lambda conn: conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone())
    assert code.encode() not in alarm_file.read_bytes()
    stored = tdb._read(lambda conn: [r["code_hash"] for r in conn.execute("SELECT code_hash FROM tg_invite")])
    assert stored == [hashlib.sha256(code.encode()).hexdigest()]


@pytest.mark.parametrize("raw,want", [("  Halil  ", "Halil"), ("Ha\nlil‮\x00", "Ha lil"), ("Ali   Veli", "Ali Veli"), ("x" * 40, "x" * 40)])
def test_the_sender_name_is_trimmed_plain_text(raw, want):
    assert tg_guests.set_sender_name(OWNER, raw) == want
    assert tg_guests.sender_name(OWNER) == want


@pytest.mark.parametrize("raw", ["", "   ", "\n\t", "x" * 41, None, 5])
def test_a_missing_or_too_long_sender_name_is_refused(raw):
    with pytest.raises(tg_guests.BadName):
        tg_guests.set_sender_name(OWNER, raw)
    assert tg_guests.sender_name(OWNER) is None


def test_an_invitation_needs_a_name_and_an_active_own_link():
    with pytest.raises(tg_guests.NotLinked):
        tg_guests.create_invite(OWNER, tg_guests.new_invite_code(), NOW, name="Halil")
    link()
    with pytest.raises(tg_guests.BadName):
        tg_guests.create_invite(OWNER, tg_guests.new_invite_code(), NOW)
    tdb.set_active(OWNER_CHAT, False)
    with pytest.raises(tg_guests.NotLinked):
        invite()


# ---------------------------------------------------------------- Annahme (2)
@pytest.mark.parametrize("lang,locale", [("tr", "tr"), ("de-AT", "de"), ("en", "en"), ("uk", "en"), (None, "en")])
def test_accepting_welcomes_in_the_language_of_the_invited_person(bot, tg, clock, jobs, lang, locale):  # noqa: F811
    link()
    join(bot, lang=lang)
    flush(bot, clock)
    assert texts(tg, ANNA) == [f"invite_welcome|{locale}|Halil|"]
    assert states() == {"Anna K.": "active"}


def test_the_telegram_name_is_cleaned_and_never_logged(bot, clock, caplog):
    link()
    join(bot, first="Zeynep‮\n", last="")
    join(bot, chat=BEA, upd=2, first="y" * 200, last="")
    assert states() == {"Zeynep": "active", "y" * 64: "active"}
    flush(bot, clock)
    assert "Zeynep" not in caplog.text and "Halil" not in caplog.text and str(ANNA) not in caplog.text


@pytest.mark.parametrize("case", ["expired", "used", "cancelled", "unknown"])
def test_dead_invitations_get_the_same_generic_answer(bot, tg, clock, case):  # noqa: F811
    link()
    code, info = invite()
    if case == "expired":
        clock.now = NOW + DAY + 1
    if case == "used":
        bot.handle_update(message(1, BEA, f"/start {code}"))
    if case == "cancelled":
        assert tg_guests.cancel_invite(OWNER, info["id"]) is True
    if case == "unknown":
        code = tg_guests.new_invite_code()
    bot.handle_update(message(2, ANNA, f"/start {code}"))
    bot.process_replies_once()
    assert kinds(tg, ANNA) == ["invite_invalid"]
    assert all(tg_guests.chat_of(p["id"]) != ANNA for p in tg_guests.overview(OWNER, clock.now)["persons"])


def test_guessing_keeps_the_existing_reply_limit(bot, tg):  # noqa: F811
    for i in range(5):
        bot.handle_update(message(i + 1, ANNA, f"/start {tg_guests.new_invite_code()}"))
    bot.process_replies_once()
    assert kinds(tg, ANNA) == ["invite_invalid"]


@pytest.mark.parametrize("active", [True, False])
def test_the_own_chat_cannot_accept_and_does_not_use_up_the_invitation(bot, tg, clock, active):  # noqa: F811
    link()
    code, _ = invite()
    tdb.set_active(OWNER_CHAT, active)
    bot.handle_update(message(1, OWNER_CHAT, f"/start {code}"))
    bot.process_replies_once()
    assert kinds(tg, OWNER_CHAT) == ["invite_own"] and tg_guests.overview(OWNER, NOW)["persons"] == []
    bot.handle_update(message(2, ANNA, f"/start {code}"))
    assert states() == {"Anna K.": "active"}


@pytest.mark.parametrize("state", ["active", "paused"])
def test_the_same_person_is_listed_once_and_the_invitation_stays_usable(bot, tg, clock, state):  # noqa: F811
    link()
    rid = join(bot)
    if state == "paused":
        assert tg_guests.pause(OWNER, rid) == "ok"
    code, _ = invite()
    clock.now += 61
    bot.handle_update(message(2, ANNA, f"/start {code}"))
    bot.process_replies_once()
    assert kinds(tg, ANNA)[-1] == "invite_already" and states() == {"Anna K.": state}
    bot.handle_update(message(3, BEA, f"/start {code}", first="Bea", last=""))
    assert states() == {"Anna K.": state, "Bea": "active"}


def test_one_person_can_be_invited_by_two_users(bot, clock):
    link()
    link("u_other", 1001, "own-code-2")
    join(bot)
    join(bot, user="u_other", name="Mert", upd=2)
    assert states() == states("u_other") == {"Anna K.": "active"}


def test_one_invitation_has_one_winner_when_two_accept_at_once():
    link()
    code, _ = invite()
    results, gate = [], threading.Barrier(8)

    def run(chat):
        gate.wait()
        results.append(tg_guests.accept_invite(code, chat, "P", "en", NOW)[0])

    threads = [threading.Thread(target=run, args=(3000 + i,)) for i in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == ["invalid"] * 7 + ["joined"]
    assert len(tg_guests.overview(OWNER, NOW)["persons"]) == 1


# ---------------------------------------------------------------- Grenze (3)
def test_ten_places_active_paused_unreachable_and_open_invitations_count(bot, clock):
    link()
    first = join(bot)
    second = join(bot, chat=BEA, upd=2)
    third = join(bot, chat=2003, upd=3)
    tg_guests.pause(OWNER, first)
    tg_guests.set_unreachable(second)
    for _ in range(7):
        invite()
    view = tg_guests.overview(OWNER, clock.now)
    assert view["used"] == view["limit"] == 10
    with pytest.raises(tg_guests.LimitReached):
        invite()
    bot.handle_update(message(4, 2003, "/stop"))  # wer gegangen ist, hält keinen Platz
    assert tg_guests.overview(OWNER, clock.now)["used"] == 9
    invite()
    # abgelaufene Einladungen halten keinen Platz
    assert tg_guests.overview(OWNER, NOW + DAY + 1)["used"] == 2
    assert tg_guests.overview(OWNER, NOW + DAY + 1)["invites"] == []
    assert third


def test_the_limit_holds_when_many_invitations_are_made_at_once():
    link()
    tg_guests.set_sender_name(OWNER, "Halil")
    results, gate = [], threading.Barrier(25)

    def run():
        gate.wait()
        try:
            tg_guests.create_invite(OWNER, tg_guests.new_invite_code(), NOW)
            results.append("ok")
        except tg_guests.LimitReached:
            results.append("limit")

    threads = [threading.Thread(target=run) for _ in range(25)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == ["limit"] * 15 + ["ok"] * 10


# ---------------------------------------------------------------- Zustände (4)
def test_pausing_is_silent_and_resuming_brings_new_messages_only(bot, tg, clock):  # noqa: F811
    link()
    rid = join(bot)
    flush(bot, clock)
    assert tg_guests.pause(OWNER, rid) == "ok" and tg_guests.pause(OWNER, rid) == "state"
    deliver(clock, [notice("AUDUSD")], ids=[1])
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome"]
    assert tg_guests.resume(OWNER, rid) == "ok" and tg_guests.resume(OWNER, rid) == "state"
    deliver(clock, [notice("GBPUSD")], ids=[2], turn="turn-2")
    flush(bot, clock)
    assert [t.split("|")[3] for t in texts(tg, ANNA)] == ["", "GBPUSD"]


def test_a_removed_person_is_told_once_and_gets_nothing_that_waited(bot, tg, clock):  # noqa: F811
    link()
    rid = join(bot)
    flush(bot, clock)
    deliver(clock, [notice()])
    assert tg_guests.remove(OWNER, rid, clock.now) == {"notified": True}
    assert tg_guests.remove(OWNER, rid, clock.now) is None
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome", "removed"] and texts(tg, ANNA)[1] == "removed|de|Halil|"
    assert states() == {}


@pytest.mark.parametrize("state", ["left", "unreachable"])
def test_deleting_an_inactive_entry_sends_nothing(bot, tg, clock, state):  # noqa: F811
    link()
    rid = join(bot)
    flush(bot, clock)
    if state == "left":
        bot.handle_update(message(2, ANNA, "/stop"))
    else:
        tg_guests.set_unreachable(rid)
    flush(bot, clock)
    before = len(tg.sent(ANNA))
    assert tg_guests.remove(OWNER, rid, clock.now) == {"notified": False}
    flush(bot, clock)
    assert len(tg.sent(ANNA)) == before


def test_a_403_makes_only_that_person_unreachable_and_a_new_invitation_brings_them_back(bot, tg, clock):  # noqa: F811
    link()
    rid = join(bot)
    join(bot, chat=BEA, upd=2, first="Bea", last="")
    flush(bot, clock)
    deliver(clock, [notice()])
    tg.script["sendMessage"] = [(200, {"ok": True, "result": {}}), (403, {"ok": False, "description": "Forbidden: bot was blocked"})]  # Besitzer, Anna
    flush(bot, clock)
    assert states(now=clock.now) == {"Anna K.": "unreachable", "Bea": "active"}
    assert tdb.get_link(OWNER)["active"] is True
    assert kinds(tg, BEA) == ["invite_welcome", "notice"]
    bot.handle_update(message(3, ANNA, "hallo"))  # nur eine neue Einladung holt zurück
    assert states(now=clock.now)["Anna K."] == "unreachable"
    assert join(bot, upd=4) == rid
    assert states(now=clock.now)["Anna K."] == "active"


def test_a_chat_that_is_own_link_and_recipient_keeps_two_separate_states(bot, tg, clock):  # noqa: F811
    link()
    link("u_other", BEA, "own-code-2")
    rid = join(bot, chat=BEA)  # der andere Benutzer ist Empfänger von OWNER
    flush(bot, clock)
    deliver(clock, [notice()])
    tg.script["sendMessage"] = [(200, {"ok": True, "result": {}}), (403, {"ok": False, "description": "Forbidden"})]
    flush(bot, clock)
    assert tdb.get_link("u_other")["active"] is True  # der Zustand als Empfänger ändert die eigene Bindung nicht
    assert states(now=clock.now)["Anna K."] == "unreachable" and rid
    # und umgekehrt
    join(bot, chat=BEA, upd=5)
    flush(bot, clock)  # die Begrüßung zuerst, sonst verbraucht sie die 403-Antwort
    tdb.enqueue("u_other", "test:1", {"kind": "test"}, now=clock.now)
    tg.script["sendMessage"] = [(403, {"ok": False, "description": "Forbidden"})]
    flush(bot, clock)
    assert tdb.get_link("u_other")["active"] is False
    assert states(now=clock.now)["Anna K."] == "active"


def test_a_blocked_welcome_makes_the_person_unreachable(bot, tg, clock):  # noqa: F811
    link()
    join(bot)
    tg.script["sendMessage"] = [(403, {"ok": False, "description": "Forbidden: bot was blocked by the user"})]
    flush(bot, clock)
    assert states(now=clock.now) == {"Anna K.": "unreachable"}
    assert tdb.get_link(OWNER)["active"] is True


def test_a_rejected_button_message_is_dropped_and_does_not_block_the_queue(bot, tg, clock):  # noqa: F811
    link()
    link("u_other", BEA, "own-code-2")
    tdb.enqueue(OWNER, "choice:1", {"kind": "stop_choice", "locale": "en", "senders": ["Halil"], "choices": [["s:o:1", None]]}, chat_id=ANNA, now=clock.now)
    tdb.enqueue("u_other", "test:1", {"kind": "test"}, now=clock.now)
    tg.script["sendMessage"] = [(400, {"ok": False, "description": "Bad Request: something else"})]
    flush(bot, clock)
    assert tdb.pending_count() == 0
    assert kinds(tg, BEA)[-1] == "test"


# ---------------------------------------------------------------- was ankommt (5, 6)
@pytest.mark.parametrize("events,want", [
    (("watch",), ["watch"]), (("valid", "target"), ["valid", "target"]), (("stop",), ["stop"]),
    (("myTp1",), None), (("myTp2",), None), (("myStop",), None), (("myStop", "myTp1"), None), (("somethingNew",), None),
    (("valid", "myTp1"), ["valid"]), (("myStop", "stop"), ["stop"]),
])
def test_invited_persons_get_only_formation_events(clock, events, want):
    link()
    tg_guests.set_sender_name(OWNER, "Halil")
    tg_guests.accept_invite(invite()[0], ANNA, "Anna", "en", NOW)
    trade = {"entry": 1.1, "stop": 1.0}
    deliver(clock, [notice(events=events, trade=trade)])
    got = [p["payload"] for p in tdb.due_messages(clock.now + 1) if p["recipient_id"]]
    if want is None:
        assert got == []
        return
    assert got[0]["notice"]["events"] == want
    assert got[0].get("trade") == (trade if len(want) == len(events) else None)  # Werte eines eigenen Handels gehen nicht mit
    own = [p["payload"] for p in tdb.due_messages(clock.now + 1) if not p["recipient_id"] and p["payload"]["kind"] == "notice"]
    assert own[0]["notice"]["events"] == list(events) and own[0]["trade"] == trade  # die eigene Meldung bleibt


def test_the_message_of_an_invited_person_has_the_sender_and_no_account_link_or_button(bot, tg, clock, jobs, monkeypatch):  # noqa: F811
    monkeypatch.setenv("APP_PUBLIC_URL", "https://app.example.test")
    link()
    join(bot, lang="de")
    deliver(clock, [notice(trade={"entry": 1.1})], ids=[7])
    flush(bot, clock)
    guest = [j for j in jobs if j["kind"] == "notice" and j.get("sender")]
    assert len(guest) == 1
    assert guest[0]["sender"] == "Halil" and guest[0]["locale"] == "de" and guest[0]["brokerTime"] == BROKER and guest[0]["trade"] == {"entry": 1.1}
    assert not set(guest[0]) & {"accountName", "appUrl", "entryId"}
    assert "Demo Konto" not in str([r["payload"] for r in rows("recipient_id IS NOT NULL")])
    own = [j for j in jobs if j["kind"] == "notice" and not j.get("sender")]
    assert own[0]["accountName"] == "Demo Konto" and own[0]["entryId"] == 7 and own[0]["appUrl"] and own[0]["locale"] == "tr"


def test_the_summary_of_an_invited_person_has_no_links_and_counts_only_their_events(bot, tg, clock, jobs, monkeypatch):  # noqa: F811
    monkeypatch.setenv("APP_PUBLIC_URL", "https://app.example.test")
    link()
    join(bot)
    symbols = ["AUDUSD", "EURUSD", "GBPUSD", "USDJPY", "XAUUSD"]
    deliver(clock, [notice(s, ("myTp1",) if s == "XAUUSD" else ("valid",)) for s in symbols])
    flush(bot, clock)
    many = [j for j in jobs if j["kind"] == "many"]
    guest, own = [j for j in many if j.get("sender")], [j for j in many if not j.get("sender")]
    assert own[0]["count"] == 5 and guest[0]["count"] == 4 and guest[0]["symbols"] == symbols[:4]
    assert all("entry" not in item for item in guest[0]["items"]) and not set(guest[0]) & {"accountName", "appUrl", "entryId"}


def test_outage_and_test_messages_never_reach_invited_persons(bot, tg, clock):  # noqa: F811
    link()
    join(bot)
    flush(bot, clock)
    tdb._transaction(lambda conn: tdb.enqueue_outage(conn, OWNER, "outage_stopped", "o:1", "Demo Konto", clock.now))
    tdb.enqueue(OWNER, "test:1", {"kind": "test"}, now=clock.now)
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome"] and kinds(tg, OWNER_CHAT) == ["outage_stopped", "test"]


# ---------------------------------------------------------------- Warteschlange (7, 8)
def test_one_row_for_each_recipient_with_its_own_dedupe_key(bot, clock):
    link()
    a = join(bot)
    b = join(bot, chat=BEA, upd=2)
    deliver(clock, [notice()], ids=[5])
    deliver(clock, [notice()], ids=[5], turn="turn-2")
    keys = [r["dedupe"] for r in rows("payload LIKE '%\"kind\":\"notice\"%'")]
    assert keys == ["notice:5", f"notice:5:r{a}", f"notice:5:r{b}"]


@pytest.mark.parametrize("failure", [(429, {"ok": False, "parameters": {"retry_after": 30}}), (500, {"ok": False}), (400, {"ok": False, "description": "bad"})])
def test_the_error_of_one_person_delays_nobody_else(bot, tg, clock, failure):  # noqa: F811
    link()
    join(bot)
    join(bot, chat=BEA, upd=2)
    flush(bot, clock)
    deliver(clock, [notice()])
    tg.script["sendMessage"] = [(200, {"ok": True, "result": {}}), failure]  # Besitzer gut, Anna Fehler
    clock.now += 2
    bot.process_outbox_once()
    assert kinds(tg, OWNER_CHAT)[-1] == "notice" and kinds(tg, BEA)[-1] == "notice"
    assert tdb.get_link(OWNER)["active"] is True and states(now=clock.now)["Anna K."] == "active"


@pytest.mark.parametrize("change", ["pause", "remove", "leave"])
def test_waiting_rows_of_a_paused_removed_or_left_person_are_not_sent(bot, tg, clock, change):  # noqa: F811
    link()
    rid = join(bot)
    flush(bot, clock)
    tdb._transaction(lambda conn: tdb.enqueue_notices(conn, OWNER, [1], [notice()], "Demo", BROKER, clock.now, "t"))  # noch "held"
    if change == "pause":
        tg_guests.pause(OWNER, rid)
    elif change == "remove":
        tg_guests.remove(OWNER, rid, clock.now)
    else:
        bot.handle_update(message(2, ANNA, "/stop"))
    tdb.release_held(clock.now)
    flush(bot, clock)
    assert "notice" not in kinds(tg, ANNA) and "notice" in kinds(tg, OWNER_CHAT)


@pytest.mark.parametrize("own", ["blocked", "unlinked"])
def test_without_an_active_own_link_nothing_goes_to_invited_persons_and_the_list_stays(bot, tg, clock, own):  # noqa: F811
    link()
    join(bot)
    flush(bot, clock)
    deliver(clock, [notice("AUDUSD")])  # wartet schon
    if own == "blocked":
        tdb.set_active(OWNER_CHAT, False)
    else:
        tdb.unlink(OWNER)
    deliver(clock, [notice("EURUSD")], ids=[2], turn="turn-2")
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome"] and states(now=clock.now) == {"Anna K.": "active"}
    link(code="own-code-9")
    deliver(clock, [notice("GBPUSD")], ids=[3], turn="turn-3")
    flush(bot, clock)
    assert [t.split("|")[3] for t in texts(tg, ANNA)] == ["", "GBPUSD"]


def test_a_notice_that_does_not_go_to_the_user_does_not_go_to_invited_persons(bot, tg, clock):  # noqa: F811
    link()
    join(bot)
    flush(bot, clock)
    deliver(clock, [notice(telegram=False)])
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome"]


def test_linking_the_own_chat_removes_it_from_the_own_list():
    code_owner = invite  # Lesbarkeit
    link()
    code, _ = code_owner()
    tdb.unlink(OWNER)
    assert tg_guests.accept_invite(code, ANNA, "Ich", "en", NOW)[0] == "joined"
    link(chat=ANNA, code="own-code-7")  # derselbe Chat verbindet sich als eigener
    assert tg_guests.overview(OWNER, NOW)["persons"] == []


# ---------------------------------------------------------------- /stop (9)
def keyboard(tg, chat):  # noqa: F811
    markup = tg.sent(chat)[-1]["reply_markup"]["inline_keyboard"]
    assert all(len(b["callback_data"].encode()) <= 64 for row in markup for b in row)
    return {row[0]["text"]: row[0]["callback_data"] for row in markup}


def test_stop_with_one_sender_leaves_at_once(bot, tg, clock):  # noqa: F811
    link()
    join(bot)
    bot.handle_update(message(2, ANNA, "/stop"))
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome", "left"] and states(now=clock.now) == {"Anna K.": "left"}
    assert "reply_markup" not in tg.sent(ANNA)[-1]


def two_senders(bot, clock):
    link()
    link("u_other", 1001, "own-code-2")
    join(bot)
    join(bot, user="u_other", name="Mert", upd=2)


def test_stop_with_two_senders_asks_and_leaves_the_chosen_one(bot, tg, clock, jobs):  # noqa: F811
    two_senders(bot, clock)
    bot.handle_update(message(3, ANNA, "/stop"))
    flush(bot, clock)
    buttons = keyboard(tg, ANNA)
    assert list(buttons) == ["Halil", "Mert", "all of them"]
    assert states() == {"Anna K.": "active"} == states("u_other")  # noch ist nichts geschehen
    bot.handle_update(press(4, ANNA, buttons["Halil"]))
    flush(bot, clock)
    assert states(now=clock.now) == {"Anna K.": "left"} and states("u_other", clock.now) == {"Anna K.": "active"}
    left = [j for j in jobs if j["kind"] == "left"][-1]
    assert left["senders"] == ["Halil"] and left["remaining"] == ["Mert"]
    assert [m for m, _ in tg.calls].count("answerCallbackQuery") == 1


def test_stop_all_leaves_every_source_including_the_own_link(bot, tg, clock):  # noqa: F811
    two_senders(bot, clock)
    link("u_anna", ANNA, "own-code-3")
    bot.handle_update(message(3, ANNA, "/stop"))
    flush(bot, clock)
    buttons = keyboard(tg, ANNA)
    assert list(buttons) == ["my own", "Halil", "Mert", "all of them"]
    bot.handle_update(press(4, ANNA, buttons["all of them"]))
    flush(bot, clock)
    assert tdb.get_link("u_anna") is None
    assert states(now=clock.now) == {"Anna K.": "left"} == states("u_other", clock.now)
    assert sorted(kinds(tg, ANNA)[-2:]) == ["left", "unlinked"]


def test_the_own_button_removes_only_the_own_link(bot, tg, clock):  # noqa: F811
    link()
    join(bot)
    link("u_anna", ANNA, "own-code-3")
    bot.handle_update(message(3, ANNA, "/stop"))
    flush(bot, clock)
    bot.handle_update(press(4, ANNA, keyboard(tg, ANNA)["my own"]))
    assert tdb.get_link("u_anna") is None and states() == {"Anna K.": "active"}


def test_a_forged_button_cannot_touch_another_chat(bot, tg, clock):  # noqa: F811
    link()
    rid = join(bot)
    link("u_anna", ANNA, "own-code-3")
    later = int(clock.now) + 100
    for n, data in enumerate((f"s:r:{rid}:{later}", f"s:o:{later}", f"s:a:{later}")):
        bot.handle_update(press(10 + n, BEA, data))
    flush(bot, clock)
    assert states() == {"Anna K.": "active"} and tdb.get_link("u_anna") and tdb.get_link(OWNER)
    assert tg.sent(BEA) == []


@pytest.mark.parametrize("data", ["", "s:r:x:1", "s:r:1", "s:a", "drop table", "s:r:99999999999999999999:1", None])
def test_a_broken_button_is_ignored(bot, tg, data):  # noqa: F811
    link()
    join(bot)
    update = press(9, ANNA, "x")
    if data is None:
        del update["callback_query"]["data"]
    else:
        update["callback_query"]["data"] = data
    bot.handle_update(update)
    assert states() == {"Anna K.": "active"} and [m for m, _ in tg.calls].count("answerCallbackQuery") == 1


def test_an_old_button_does_not_remove_what_came_later(bot, tg, clock):  # noqa: F811
    two_senders(bot, clock)
    bot.handle_update(message(3, ANNA, "/stop"))
    flush(bot, clock)
    buttons = keyboard(tg, ANNA)
    bot.handle_update(press(4, ANNA, buttons["all of them"]))
    flush(bot, clock)
    clock.now += 60
    join(bot, upd=5)  # neu eingeladen
    link("u_anna", ANNA, "own-code-3", now=clock.now)
    bot.handle_update(press(6, ANNA, buttons["all of them"]))
    bot.handle_update(press(7, ANNA, buttons["Halil"]))
    assert states(now=clock.now) == {"Anna K.": "active"} and tdb.get_link("u_anna")
    before = len(tg.sent(ANNA))
    bot.handle_update(press(8, ANNA, buttons["Mert"]))  # schon gegangen: nichts
    flush(bot, clock)
    assert len(tg.sent(ANNA)) == before + 1  # nur die Begrüßung der neuen Einladung


def test_the_poll_asks_for_button_updates(bot, tg):  # noqa: F811
    bot.poll_once(timeout=0)
    assert [p["allowed_updates"] for m, p in tg.calls if m == "getUpdates"] == [["message", "callback_query"]]


def test_a_recipient_who_writes_gets_the_recipient_help_with_the_reply_limit(bot, tg, clock):  # noqa: F811
    link()
    join(bot)
    flush(bot, clock)
    for i in range(3):
        bot.handle_update(message(5 + i, ANNA, "hi"))
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome", "guest_help"]


# ---------------------------------------------------------------- Benutzer löschen und Migration (11)
def test_deleting_the_user_removes_invitations_persons_name_and_rows(bot, clock):
    link()
    link("u_other", 1001, "own-code-2")
    join(bot)
    join(bot, user="u_other", name="Mert", upd=2)
    invite()
    deliver(clock, [notice()])
    tdb.delete_user(OWNER)
    assert tdb.get_link(OWNER) is None and tg_guests.sender_name(OWNER) is None
    assert tg_guests.overview(OWNER, NOW)["persons"] == [] == tg_guests.overview(OWNER, NOW)["invites"]
    assert rows(f"user_id = '{OWNER}'") == []
    assert states("u_other") == {"Anna K.": "active"} and tg_guests.sender_name("u_other") == "Mert"


V5_OUTBOX = """CREATE TABLE tg_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, chat_id INTEGER, dedupe TEXT NOT NULL UNIQUE,
    batch_key TEXT, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
    not_before REAL NOT NULL DEFAULT 0, created_at REAL NOT NULL, sent_at REAL)"""


@pytest.mark.parametrize("half_done", [False, True])
def test_a_version_5_file_is_upgraded_without_loss_and_a_broken_off_upgrade_runs_again(alarm_file, half_done):
    conn = sqlite3.connect(alarm_file)
    conn.execute(V5_OUTBOX)
    conn.execute("CREATE TABLE tg_link (user_id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, linked_at REAL NOT NULL)")
    conn.execute("INSERT INTO tg_link VALUES ('admin', ?, 1, ?)", (OWNER_CHAT, NOW))
    conn.execute("INSERT INTO tg_outbox (user_id, dedupe, payload, created_at) VALUES ('admin', 'test:old', '{\"kind\":\"test\"}', ?)", (NOW,))
    if half_done:
        conn.execute("ALTER TABLE tg_outbox ADD COLUMN recipient_id INTEGER")
    conn.execute("PRAGMA user_version = 5")
    conn.commit()
    conn.close()
    due = tdb.due_messages(NOW + 1)
    assert [(d["payload"]["kind"], d["recipient_id"], d["guest"]) for d in due] == [("test", None, 0)]
    assert tdb.get_link(OWNER)["chat_id"] == OWNER_CHAT
    assert tdb._read(lambda c: c.execute("PRAGMA user_version").fetchone()[0]) == db.SCHEMA_VERSION == 7
    db._initialized.discard(str(alarm_file))
    assert len(tdb.due_messages(NOW + 1)) == 1
    invite()
    assert tg_guests.overview(OWNER, NOW)["used"] == 1


# ---------------------------------------------------------------- Annahme ohne eigene Verbindung (1229-A3.13.9)
@pytest.mark.parametrize("lose", ["blocked", "unlinked"])
def test_accepting_while_the_owner_is_not_linked_sends_no_notices_until_the_owner_links_again(bot, tg, clock, lose):  # noqa: F811
    link()
    tg_guests.set_sender_name(OWNER, "Halil")
    code = invite()[0]
    tdb.set_active(OWNER_CHAT, False) if lose == "blocked" else tdb.unlink(OWNER)
    bot.handle_update(message(1, ANNA, f"/start {code}"))
    flush(bot, clock)
    deliver(clock, [notice()], turn="turn-1")
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome"]
    link(code="own-code-3", now=clock.now)
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome"]  # nichts Altes wird nachgeholt
    deliver(clock, [notice("GBPUSD")], ids=[2], turn="turn-2")
    flush(bot, clock)
    assert kinds(tg, ANNA) == ["invite_welcome", "notice"]


# ---------------------------------------------------------------- ein Produkt auf zwei Konten (1229-A3.13.10)
PRICES = {"entry": 1.1, "stop": 1.09, "target": 1.12}


def keyed(events=("valid",), trade=PRICES, key="EURUSD|ABCD|H1|buy|100-200-300", symbol="EURUSD"):
    return {**notice(symbol, events, trade), "key": key}


def two_accounts(clock, first, second):
    """Zwei Konten: je eigener Verlaufseintrag, eigene Sendezeit."""
    deliver(clock, [first], ids=[1], turn="turn-1")
    tdb._transaction(lambda conn: tdb.enqueue_notices(conn, OWNER, [2], [second], "Zweites Konto", BROKER + 30, clock.now, "turn-2"))
    tdb.release_held(clock.now)


def guest_rows():
    return [json.loads(r["payload"]) for r in rows("recipient_id IS NOT NULL AND status != 'merged'")]


@pytest.mark.parametrize("second,want", [
    (keyed(), 1),
    (keyed(trade={**PRICES, "entry": 1.1002}), 2),
    (keyed(events=("target",)), 2),
    (keyed(events=("valid", "target")), 2),
    (keyed(key="EURUSD|ABCD|H1|buy|400-500-600"), 2),
])
def test_an_invited_person_gets_the_same_signal_of_two_accounts_once(bot, clock, second, want):  # noqa: F811
    link()
    join(bot)
    two_accounts(clock, keyed(), second)
    assert len(guest_rows()) == want
    assert len(rows("recipient_id IS NULL AND guest = 0")) == 2  # der Besitzer behält beide


def test_the_same_signal_without_prices_is_sent_once(bot, clock):  # noqa: F811
    link()
    join(bot)
    two_accounts(clock, keyed(("watch",), None), keyed(("watch",), None))
    assert len(guest_rows()) == 1


def test_the_summary_of_an_invited_person_names_each_signal_once(bot, clock):  # noqa: F811
    link()
    join(bot)
    batch = [keyed(key=f"{s}|ABCD|H1|buy|1", symbol=s) for s in ("EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "XAUUSD")]
    deliver(clock, batch + batch, turn="turn-1")
    summaries = [p for p in guest_rows() if p["kind"] == "many"]
    assert [(p["count"], len(p["symbols"])) for p in summaries] == [(5, 5)]


# ---------------------------------------------------------------- Bild (1229-A3.13.8): nur der Besitzer
def test_an_invited_person_gets_text_and_never_uses_the_picture_of_the_owner(bot, tg, clock, monkeypatch):  # noqa: F811
    from src.utils import telegram_shots

    asked = []
    monkeypatch.setattr(telegram_shots, "picture", lambda entry, prefs: asked.append(entry) or b"png")
    link()
    join(bot)
    flush(bot, clock)
    deliver(clock, [notice()], ids=[7])
    flush(bot, clock)
    assert asked == [7]  # einmal, für die Zeile des Besitzers
    assert [m for m, p in tg.calls if m == "sendPhoto" and p["chat_id"] == ANNA] == []
    assert [p["chat_id"] for m, p in tg.calls if m == "sendPhoto"] == [OWNER_CHAT]
    assert kinds(tg, ANNA) == ["invite_welcome", "notice"]
    # auch eine Gastzeile mit `entry` fragt nie nach dem Bild
    assert tb.TelegramBot._photo({"guest": 1, "user_id": OWNER, "payload": {"kind": "notice", "entry": 7}}, {"text": "x"}) is None
    assert asked == [7]


# ---------------------------------------------------------------- 1230-A1: Link wieder zeigen, erneut einladen
BOT_KEY = "123:bot-token"


def shown_invite(label=None, now=NOW):
    tg_guests.set_sender_name(OWNER, "Halil")
    nonce = tg_guests.new_nonce()
    code = tg_guests.derive_code(BOT_KEY, nonce)
    return code, tg_guests.create_invite(OWNER, code, now, nonce=nonce, label=label)["id"]


def test_the_file_alone_does_not_give_the_link(alarm_file):
    link()
    code, iid = shown_invite()
    assert tg_guests.is_invite_code(code) and tdb.CODE_RE.fullmatch(code)
    assert tg_guests.open_link(OWNER, iid, BOT_KEY, NOW)["code"] == code
    tdb._read(lambda conn: conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone())
    raw = alarm_file.read_bytes()
    assert code.encode() not in raw and code[4:].encode() not in raw and BOT_KEY.encode() not in raw
    with pytest.raises(tg_guests.NotShown):
        tg_guests.open_link(OWNER, iid, "", NOW)


def test_an_invitation_of_the_previous_version_can_only_be_renewed():
    link()
    old, info = invite()
    assert tg_guests.overview(OWNER, NOW, BOT_KEY)["invites"][0]["viewable"] is False
    with pytest.raises(tg_guests.NotShown):
        tg_guests.open_link(OWNER, info["id"], BOT_KEY, NOW)
    new = tg_guests.renew_invite(OWNER, info["id"], BOT_KEY, NOW + 5)
    assert new["code"] != old and new["expires_at"] == NOW + 5 + DAY
    assert tg_guests.accept_invite(old, ANNA, "Anna", "de", NOW + 6)[0] == "invalid"
    assert tg_guests.accept_invite(new["code"], ANNA, "Anna", "de", NOW + 6)[0] == "joined"


def test_an_expired_invitation_stays_seven_days_without_a_place_and_can_be_renewed():
    link()
    code, iid = shown_invite("Ayşe")
    late = NOW + DAY
    tg_guests.prune(late)
    view = tg_guests.overview(OWNER, late, BOT_KEY)
    assert view["invites"] == [] and view["used"] == 0
    assert view["expired"] == [{"id": iid, "label": "Ayşe", "created_at": NOW, "expires_at": NOW + DAY}]
    assert tg_guests.accept_invite(code, ANNA, "Anna", "de", late)[0] == "invalid"
    assert tg_guests.open_link(OWNER, iid, BOT_KEY, late) is None
    assert tg_guests.set_invite_label(OWNER, iid, "Ayşe K.", late) == (True, "Ayşe K.")
    renewed = tg_guests.renew_invite(OWNER, iid, BOT_KEY, late)
    view = tg_guests.overview(OWNER, late, BOT_KEY)
    assert view["used"] == 1 and view["expired"] == [] and view["invites"][0]["label"] == "Ayşe K."
    assert tg_guests.accept_invite(renewed["code"], ANNA, "Anna", "de", late)[0] == "joined"

    _, second = shown_invite(now=NOW)
    tg_guests.prune(NOW + 8 * DAY - 1)
    assert [e["id"] for e in tg_guests.overview(OWNER, NOW + 8 * DAY - 1)["expired"]] == [second]
    assert tg_guests.overview(OWNER, NOW + 8 * DAY)["expired"] == []  # auch vor dem Aufräumen
    assert tg_guests.renew_invite(OWNER, second, BOT_KEY, NOW + 8 * DAY) is None
    tg_guests.prune(NOW + 8 * DAY)
    assert tdb._read(lambda c: c.execute("SELECT COUNT(*) FROM tg_invite").fetchone()[0]) == 0


def test_a_full_list_blocks_renewing_an_expired_invitation_but_not_an_open_one():
    link()
    _, old = shown_invite()
    late = NOW + DAY
    ids = [shown_invite(now=late)[1] for _ in range(10)]
    with pytest.raises(tg_guests.LimitReached):
        tg_guests.renew_invite(OWNER, old, BOT_KEY, late)
    assert tg_guests.renew_invite(OWNER, ids[0], BOT_KEY, late)["id"] == ids[0]
    assert tg_guests.overview(OWNER, late)["used"] == 10


def test_a_version_6_file_keeps_its_open_invitations(alarm_file):
    conn = sqlite3.connect(alarm_file)
    conn.execute("CREATE TABLE tg_invite (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, code_hash TEXT NOT NULL UNIQUE, "
                 "created_at REAL NOT NULL, expires_at REAL NOT NULL)")
    code = tg_guests.new_invite_code()
    conn.execute("INSERT INTO tg_invite (user_id, code_hash, created_at, expires_at) VALUES ('admin', ?, ?, ?)", (tdb.hash_code(code), NOW, NOW + DAY))
    conn.execute("PRAGMA user_version = 6")
    conn.commit()
    conn.close()
    assert [(i["label"], i["viewable"]) for i in tg_guests.overview(OWNER, NOW, BOT_KEY)["invites"]] == [(None, False)]
    assert tg_guests.accept_invite(code, ANNA, "Anna", "de", NOW)[0] == "joined"
