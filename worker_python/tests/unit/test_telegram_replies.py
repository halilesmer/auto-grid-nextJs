"""FRM-90 (1228-A7.2): Antworten des Bots an Chats ohne Bindung bzw. mit unbrauchbarem Code. Falsches Telegram-HTTP."""
import logging
import time

import pytest

from src.utils import telegram_bot as tb
from src.utils import telegram_db as tdb
from src.utils.telegram_bot import TelegramBot
from tests.telegram_helpers import NOW, Clock, fake_formatter, tg, update, url_error  # noqa: F401

pytestmark = pytest.mark.feature("FRM-90")

USER, USER2 = "u_aaaa1111", "u_bbbb2222"
CHAT, CHAT2 = 4242, 5353


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def bot(tg, clock):
    return TelegramBot(formatter=fake_formatter, locale_fn=lambda uid: "tr", clock=clock)


def say(bot, text, chat=CHAT, lang="en", upd=1, chat_type="private"):
    """Eine Nachricht an den Bot; danach die wartenden Antworten senden."""
    bot.handle_update(update(upd, chat, text, chat_type=chat_type, lang=lang))
    bot.process_replies_once()


def texts(tg, chat=CHAT):
    return [m["text"] for m in tg.sent(chat)]


def kinds(tg, chat=CHAT):
    return [t.split("|")[0] for t in texts(tg, chat)]


def link(bot, user=USER, chat=CHAT, code="link-code-1"):
    tdb.new_code(user, code, now=NOW)
    bot.handle_update(update(100, chat, f"/start {code}"))
    bot.process_outbox_once(NOW)


@pytest.mark.parametrize("text", ["/start", "/stop", "hello", "/start@grid_test_bot", "/start two words"])
def test_a_chat_without_a_link_learns_how_to_link(bot, tg, text):
    say(bot, text)
    assert kinds(tg) == ["not_linked"]
    assert tdb.pending_count() == 0  # kein Benutzer, keine Zeile in der Warteschlange


def test_expired_used_and_unknown_codes_get_the_identical_answer(bot, tg, clock):
    tdb.new_code(USER, "expired-code", now=NOW - tdb.CODE_TTL_SEC - 1)
    tdb.new_code(USER2, "used-code", now=NOW)
    link(bot, USER2, CHAT2, "used-code")
    for chat, text in ((11, "/start expired-code"), (12, "/start used-code"), (13, "/start never-existed"), (14, "/start " + "x" * 65)):
        say(bot, text, chat=chat)
    answers = [tg.sent(chat) for chat in (11, 12, 13, 14)]
    assert all(len(a) == 1 for a in answers)
    assert len({a[0]["text"] for a in answers}) == 1 and answers[0][0]["text"].startswith("code_invalid|en")
    assert all(set(a[0]) == {"chat_id", "text", "disable_web_page_preview"} for a in answers)


def test_a_chat_of_another_user_is_told_to_stop_first(bot, tg):
    link(bot, USER2, CHAT, "user-two")
    tdb.new_code(USER, "user-one", now=NOW)
    say(bot, "/start user-one", upd=2)
    assert kinds(tg)[-1] == "chat_taken"
    assert tdb.link_by_chat(CHAT)["user_id"] == USER2 and tdb.code_pending(USER, NOW)  # der Code bleibt für den zweiten Versuch


def test_an_old_link_in_a_linked_chat_gets_the_help_answer(bot, tg):
    """1228-A7.2.1: der Chat ist schon gebunden, „neuen Link holen“ wäre falsch."""
    link(bot)
    say(bot, "/start link-code-1", upd=2)
    bot.process_outbox_once(NOW + 5)
    assert kinds(tg) == ["linked", "help"]


@pytest.mark.parametrize("lang,locale", [("tr", "tr"), ("en", "en"), ("de", "de"), ("de-AT", "de"), ("TR", "tr"), ("fr", "en"), (None, "en"), ("", "en")])
def test_the_language_comes_from_the_message(bot, tg, lang, locale):
    say(bot, "hello", lang=lang)
    assert texts(tg)[0].split("|")[1] == locale


def test_a_broken_from_field_means_english(bot, tg):
    for upd, sender in enumerate(("x", {"language_code": 7}, None), start=1):
        msg = update(upd, CHAT + upd, "hello")
        msg["message"]["from"] = sender
        bot.handle_update(msg)
    bot.process_replies_once()
    assert [m["text"].split("|")[1] for m in tg.sent()] == ["en", "en", "en"]


def test_one_answer_a_minute_for_each_chat(bot, tg, clock):
    say(bot, "hello")
    clock.now = NOW + tb.REPLY_CHAT_INTERVAL_SEC - 1
    say(bot, "/start unknown-code", upd=2)  # auch eine andere Art zählt
    assert len(texts(tg)) == 1
    say(bot, "hello", chat=CHAT2, upd=3)  # ein anderer Chat wartet nicht
    assert len(texts(tg, CHAT2)) == 1
    clock.now = NOW + tb.REPLY_CHAT_INTERVAL_SEC
    say(bot, "hello", upd=4)
    assert len(texts(tg)) == 2


def test_all_chats_together_have_a_ceiling(bot, tg, clock):
    for chat in range(1, tb.REPLY_GLOBAL_MAX + 6):
        say(bot, "hello", chat=chat, upd=chat)
    assert len(tg.sent()) == tb.REPLY_GLOBAL_MAX
    clock.now = NOW + tb.REPLY_CHAT_INTERVAL_SEC
    say(bot, "hello", chat=999, upd=999)
    assert len(tg.sent()) == tb.REPLY_GLOBAL_MAX + 1


def test_a_chat_refused_by_the_ceiling_is_not_blocked_afterwards(bot, tg, clock, monkeypatch):
    monkeypatch.setattr(tb, "REPLY_GLOBAL_MAX", 1)
    say(bot, "hello", chat=1)
    clock.now = NOW + 30
    say(bot, "hello", chat=CHAT)  # Obergrenze erreicht
    clock.now = NOW + tb.REPLY_CHAT_INTERVAL_SEC
    say(bot, "hello", chat=CHAT)
    assert len(texts(tg)) == 1


def test_the_memory_of_the_limit_is_bounded(bot, tg, monkeypatch):
    monkeypatch.setattr(tb, "REPLY_CHAT_MEMORY", 3)
    for chat in (1, 2, 3, 4):
        say(bot, "hello", chat=chat, upd=chat)
    assert len(bot._replied) == 3
    say(bot, "hello", chat=1, upd=5)  # der älteste Eintrag ist gefallen
    say(bot, "hello", chat=4, upd=6)  # der jüngste gilt noch
    assert len(tg.sent(1)) == 2 and len(tg.sent(4)) == 1


def test_a_valid_code_links_when_the_ceiling_is_reached(bot, tg, monkeypatch):
    monkeypatch.setattr(tb, "REPLY_GLOBAL_MAX", 1)
    say(bot, "hello")
    tdb.new_code(USER, "valid-1", now=NOW)
    say(bot, "/start valid-1", upd=2)
    assert tdb.get_link(USER)["chat_id"] == CHAT
    assert bot.process_outbox_once(NOW + 2) == 1 and kinds(tg)[-1] == "linked"


def test_groups_channels_and_non_text_get_no_answer(bot, tg):
    for upd, chat_type in enumerate(("group", "supergroup", "channel"), start=1):
        say(bot, "hello", chat=-upd, upd=upd, chat_type=chat_type)
        say(bot, "/start unknown", chat=-upd, upd=upd + 10, chat_type=chat_type)
    bot.handle_update({"update_id": 20, "message": {"chat": {"id": CHAT, "type": "private"}, "sticker": {}}})
    bot.process_replies_once()
    assert tg.sent() == []


def test_receiving_does_not_send_or_format(tg, clock):
    """Die Abholschleife wartet weder auf den Deno-Dienst noch auf Telegram."""
    jobs: list[dict] = []
    b = TelegramBot(formatter=lambda job: jobs.append(job) or fake_formatter(job), clock=clock)
    b.handle_update(update(1, CHAT, "hello"))
    assert jobs == [] and tg.calls == []


def test_a_failed_send_is_dropped_and_holds_up_nothing(bot, tg, caplog):
    link(bot, USER2, CHAT2, "user-two")
    tdb.enqueue(USER2, "t:1", {"kind": "test"}, now=NOW)
    tg.script["sendMessage"] = [url_error(), (429, {"ok": False, "parameters": {"retry_after": 30}})]
    with caplog.at_level(logging.DEBUG):
        say(bot, "/start secret-code-9", chat=CHAT)
        say(bot, "hello", chat=7, upd=2)
        say(bot, "hello", chat=8, upd=3)
    assert bot.process_outbox_once(NOW + 5) == 1  # die Formationsmeldung geht hinaus
    assert len(tg.sent(CHAT)) == 1 and len(tg.sent(7)) == 1 and len(tg.sent(8)) == 1  # kein zweiter Versuch
    assert "secret-code-9" not in caplog.text and str(CHAT) not in caplog.text


def test_without_the_format_service_the_answer_is_skipped(tg, clock):
    def broken(job):
        raise RuntimeError("service down")

    b = TelegramBot(formatter=broken, clock=clock)
    say(b, "hello")
    assert tg.sent() == []


def test_each_text_is_formatted_only_once(tg, clock):
    """Der Deno-Dienst teilt seine Sperre mit der Suche: gleiche Art und Sprache werden nicht neu erzeugt."""
    jobs: list[dict] = []
    b = TelegramBot(formatter=lambda job: jobs.append(job) or fake_formatter(job), clock=clock)
    say(b, "hello", chat=1)
    say(b, "hello", chat=2, upd=2)
    say(b, "hello", chat=3, upd=3, lang="de")
    assert jobs == [{"kind": "not_linked", "locale": "en"}, {"kind": "not_linked", "locale": "de"}]
    assert len(tg.sent()) == 3


def test_the_reply_thread_sends_and_survives_an_error(tg):
    calls: list[dict] = []

    def flaky(job):
        calls.append(job)
        if len(calls) == 1:
            raise RuntimeError("service down")
        return fake_formatter(job)

    b = TelegramBot(formatter=flaky)
    b.handle_update(update(1, CHAT, "hello"))
    b.handle_update(update(2, CHAT2, "hello"))
    thread = tb.threading.Thread(target=b._reply_loop, daemon=True)
    thread.start()
    deadline = time.monotonic() + 5
    while not tg.sent(CHAT2) and time.monotonic() < deadline:
        time.sleep(0.01)
    b.stop()
    thread.join(timeout=5)
    assert len(tg.sent(CHAT2)) == 1 and tg.sent(CHAT) == [] and not thread.is_alive()


def test_start_runs_the_reply_thread(tg, monkeypatch):
    monkeypatch.setattr(TelegramBot, "_poll_loop", lambda self: None)
    monkeypatch.setattr(TelegramBot, "_send_loop", lambda self: None)
    b = TelegramBot(formatter=fake_formatter)
    b.handle_update(update(1, CHAT, "hello"))
    b.start()
    deadline = time.monotonic() + 5
    while not tg.sent(CHAT) and time.monotonic() < deadline:
        time.sleep(0.01)
    b.stop()
    for thread in b._threads:
        thread.join(timeout=5)
    assert len(tg.sent(CHAT)) == 1 and not any(t.is_alive() for t in b._threads)


def test_late_answers_do_not_break_the_limits(bot, tg, clock, monkeypatch):
    """Der Antwort-Thread hängt (Deno, Netz): die Grenzen gelten für das Senden, nicht für das Einreihen."""
    monkeypatch.setattr(tb, "REPLY_GLOBAL_MAX", 2)
    bot.handle_update(update(1, CHAT, "hello"))
    clock.now = NOW + 70
    bot.handle_update(update(2, CHAT, "hello"))
    bot.handle_update(update(3, 1, "hello"))
    bot.process_replies_once()
    assert len(tg.sent(CHAT)) == 1 and len(tg.sent(1)) == 1
    say(bot, "hello", chat=2, upd=4)  # zwei gerade gesendet: die Obergrenze ist erreicht
    assert len(tg.sent()) == 2


@pytest.mark.parametrize("first", ["hello", "/start unknown-code", "/start user-one"])
def test_a_waiting_answer_is_dropped_when_the_link_changed(bot, tg, first):
    """Eine alte Antwort („tippe /stop“, „verbinde dich“) kommt nicht mehr nach dem Neuverbinden an."""
    if first == "/start user-one":
        link(bot, USER2, CHAT, "user-two")
        tdb.new_code(USER, "user-one", now=NOW)
    bot.handle_update(update(1, CHAT, first))
    bot.handle_update(update(2, CHAT, "/stop"))
    tdb.new_code(USER, "fresh-code", now=NOW)
    bot.handle_update(update(3, CHAT, "/start fresh-code"))
    before = len(tg.sent(CHAT))
    bot.process_replies_once()
    assert len(tg.sent(CHAT)) == before
