"""FRM-82: Telegram-Bot (Faz 2): Binden, Warteschlange, Grenzen. Falsches Telegram-HTTP, nie eine echte Anfrage."""
import logging

import pytest

from src.utils import telegram_bot as tb
from src.utils import telegram_db as tdb
from src.utils.telegram_bot import TelegramBot, TelegramApiError
from tests.telegram_helpers import NOW, TOKEN, Clock, fake_formatter, tg, update, url_error  # noqa: F401

pytestmark = pytest.mark.feature("FRM-82")

USER, USER2 = "u_aaaa1111", "u_bbbb2222"
CHAT, CHAT2 = 4242, 5353


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def bot(tg, clock):
    return TelegramBot(formatter=fake_formatter, locale_fn=lambda uid: "en", clock=clock)


def link(bot, user=USER, chat=CHAT, code="code-" + "A1b2C3", upd=1):
    tdb.new_code(user, code, now=NOW)
    bot.handle_update(update(upd, chat, f"/start {code}"))


def notice(n, user=USER):
    payload = {"kind": "notice", "entry": n, "account_name": "Demo", "broker_time": 1, "notice": {"symbol": f"S{n}", "form": "ABCD", "tf": "H1", "side": "buy", "events": ["valid"]}}
    return tdb.enqueue(user, f"notice:{n}", payload, now=NOW)


# ------------------------------------------------------------------ Binden
def test_start_with_a_valid_code_links_and_confirms(bot, tg):
    link(bot)
    assert tdb.get_link(USER)["chat_id"] == CHAT and tdb.get_link(USER)["active"]
    assert not tdb.code_pending(USER, NOW)  # Code nach dem Binden gelöscht
    assert bot.process_outbox_once(NOW) == 1
    assert tg.sent(CHAT)[0]["text"].startswith("linked|en")


def test_code_expires_after_ten_minutes(bot, clock):
    tdb.new_code(USER, "abc", now=NOW)
    clock.now = NOW + tdb.CODE_TTL_SEC + 1
    bot.handle_update(update(1, CHAT, "/start abc"))
    assert tdb.get_link(USER) is None
    # kurz davor gilt er noch
    tdb.new_code(USER, "abd", now=NOW)
    clock.now = NOW + tdb.CODE_TTL_SEC - 1
    bot.handle_update(update(2, CHAT, "/start abd"))
    assert tdb.get_link(USER) is not None


def test_code_works_once(bot):
    tdb.new_code(USER, "once", now=NOW)
    bot.handle_update(update(1, CHAT, "/start once"))
    bot.handle_update(update(2, CHAT2, "/start once"))
    assert tdb.link_by_chat(CHAT2) is None and tdb.get_link(USER)["chat_id"] == CHAT


def test_new_code_invalidates_the_old_one(bot):
    tdb.new_code(USER, "old-code", now=NOW)
    tdb.new_code(USER, "new-code", now=NOW)
    bot.handle_update(update(1, CHAT, "/start old-code"))
    assert tdb.get_link(USER) is None
    bot.handle_update(update(2, CHAT, "/start new-code"))
    assert tdb.get_link(USER) is not None


def test_wrong_code_and_a_foreign_code_do_not_link_and_queue_nothing(bot, tg):
    tdb.new_code(USER, "mine-1", now=NOW)
    bot.handle_update(update(1, CHAT2, "/start wrong-code"))
    bot.handle_update(update(2, CHAT2, "/start " + "x" * 65))  # zu lang: kein Code
    bot.handle_update(update(3, CHAT2, "/start bad code"))
    assert tdb.link_by_chat(CHAT2) is None and tdb.pending_count() == 0
    # Chat von Benutzer 2 ist gebunden: der Code von Benutzer 1 bindet ihn nicht um, Benutzer 1 bleibt ungebunden
    link(bot, USER2, CHAT2, code="user-two-1", upd=4)
    bot.handle_update(update(5, CHAT2, "/start mine-1"))
    assert tdb.get_link(USER) is None and tdb.get_link(USER2)["chat_id"] == CHAT2
    assert tdb.link_by_chat(CHAT2)["user_id"] == USER2


def test_stop_unlinks_drops_pending_and_confirms(bot, tg):
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)
    bot.handle_update(update(2, CHAT, "/stop"))
    assert tdb.get_link(USER) is None
    bot.process_outbox_once(NOW + 5)
    texts = [m["text"] for m in tg.sent(CHAT)]
    assert texts[-1].startswith("unlinked|en") and not any(t.startswith("notice") for t in texts)
    assert not notice(2)  # ohne Bindung wird nichts mehr eingereiht


def test_other_messages_get_a_short_help_and_strangers_and_groups_queue_nothing(bot, tg):
    link(bot)
    bot.process_outbox_once(NOW)
    bot.handle_update(update(2, CHAT, "hello"))
    bot.process_outbox_once(NOW + 2)
    assert tg.sent(CHAT)[-1]["text"].startswith("help|en")
    before = len(tg.calls)
    bot.handle_update(update(3, 999, "hello"))  # unbekannter Chat
    bot.handle_update(update(4, 999, "/stop"))
    bot.handle_update(update(5, -100, "/start whatever", chat_type="group"))
    bot.handle_update({"update_id": 6, "edited_message": {}})
    assert tdb.pending_count() == 0 and len(tg.calls) == before


def test_help_uses_the_language_of_the_user(tg, clock):
    langs = {USER: "de"}
    b = TelegramBot(formatter=fake_formatter, locale_fn=lambda uid: langs.get(uid), clock=clock)
    link(b)
    b.process_outbox_once(NOW)
    assert tg.sent(CHAT)[0]["text"].startswith("linked|de")


def test_poll_keeps_the_offset_across_restarts(bot, tg, clock):
    tdb.new_code(USER, "poll-1", now=NOW)
    tg.updates = [update(10, CHAT, "/start poll-1"), update(11, CHAT, "hello")]
    assert bot.poll_once(timeout=0) == 2
    assert tdb.get_kv("offset") == "12"
    # neuer Prozess: gleiche Datei, der nächste getUpdates trägt den Offset
    TelegramBot(formatter=fake_formatter, clock=clock).poll_once(timeout=0)
    assert [p for m, p in tg.calls if m == "getUpdates"][-1]["offset"] == 12


def test_start_prepares_identity_and_removes_a_webhook(bot, tg):
    assert bot.prepare() and bot.username == "grid_test_bot"
    assert [m for m, _ in tg.calls] == ["getMe", "deleteWebhook"]
    assert bot.prepare() and len(tg.calls) == 2  # nur einmal


# ------------------------------------------------------------------ Warteschlange
def test_at_least_one_second_between_two_messages_to_one_chat(bot, tg):
    link(bot)
    bot.process_outbox_once(NOW)  # Bestätigung
    for n in (1, 2, 3):
        notice(n)
    t = NOW + 10
    assert bot.process_outbox_once(t) == 1
    assert bot.process_outbox_once(t + 0.5) == 0
    assert bot.process_outbox_once(t + 1.0) == 1
    assert bot.process_outbox_once(t + 1.5) == 0
    assert bot.process_outbox_once(t + 2.0) == 1
    assert [m["text"].split("|")[2] for m in tg.sent(CHAT)[1:]] == ["S1", "S2", "S3"]  # Reihenfolge bleibt


def test_two_chats_do_not_wait_for_each_other(bot, tg):
    link(bot, USER, CHAT, "c-user-1", 1)
    link(bot, USER2, CHAT2, "c-user-2", 2)
    bot.process_outbox_once(NOW)
    notice(1, USER)
    notice(2, USER2)
    assert bot.process_outbox_once(NOW + 10) == 2


def test_429_waits_retry_after_and_does_not_count_as_an_attempt(bot, tg):
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)
    tg.script["sendMessage"] = [(429, {"ok": False, "parameters": {"retry_after": 7}})]
    t = NOW + 10
    assert bot.process_outbox_once(t) == 0
    row = tdb.due_messages(t + 100)[0]
    assert row["attempts"] == 0 and tdb.pending_count() == 1
    assert bot.process_outbox_once(t + 7) == 0  # noch im Warten (7 s + 1 s Reserve)
    assert bot.process_outbox_once(t + 8.5) == 1


def test_403_makes_the_link_inactive_and_nothing_more_is_queued(bot, tg):
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)
    tg.script["sendMessage"] = [(403, {"ok": False, "description": "Forbidden: bot was blocked by the user"})]
    assert bot.process_outbox_once(NOW + 10) == 0
    assert tdb.get_link(USER)["active"] is False and tdb.pending_count() == 0
    assert not notice(2)  # inaktive Bindung: keine neuen Meldungen
    # der Benutzer schreibt dem Bot wieder: erreichbar
    bot.handle_update(update(9, CHAT, "hello"))
    assert tdb.get_link(USER)["active"] is True


def test_a_network_error_is_retried_and_then_delivered(bot, tg):
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)
    tg.script["sendMessage"] = [url_error()]
    assert bot.process_outbox_once(NOW + 10) == 0
    assert bot.process_outbox_once(NOW + 10.5) == 0  # Wartezeit
    assert bot.process_outbox_once(NOW + 20) == 1


def test_two_minute_network_loss(bot, tg):
    """Denetim 30 (1227-A3.30): 2 dakikalık ağ kesintisi mesajı düşürmez."""
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)
    t = NOW + 10
    tg.script["sendMessage"] = []
    while t < NOW + 130:
        tg.script["sendMessage"] = [url_error()]
        bot.process_outbox_once(t)
        t += 1
    tg.script["sendMessage"] = []
    n = 0
    while t < NOW + 3600:
        n += bot.process_outbox_once(t)
        t += 10
    assert n == 1


@pytest.mark.parametrize("failure", ["network", "server", "auth"])
def test_a_temporary_error_keeps_the_message_until_it_is_six_hours_old(bot, tg, failure):
    """Deneme sayısı atma nedeni değildir; bekleme büyür, 5 dakikada durur."""
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)

    def broken():
        if failure == "network":
            return url_error()
        return (502 if failure == "server" else 401, {"ok": False, "description": "boom"})

    t = NOW + 10
    tried = []
    while t < NOW + tb.MAX_AGE_SEC - 300:
        tg.script["sendMessage"] = [broken()]
        before = len(tg.sent(CHAT))
        bot.process_outbox_once(t)
        if len(tg.sent(CHAT)) > before:
            tried.append(t)
        t += 1 if t < NOW + 900 else 300  # önce saniye saniye (bekleme ölçülür), sonra seyrek
    assert tdb.pending_count() == 1
    gaps = [b - a for a, b in zip(tried, tried[1:]) if b < NOW + 900]  # saniye adımıyla ölçülen kısım
    assert gaps[:3] == [2, 4, 8] and max(gaps) == tb.RETRY_MAX_SEC == 300
    assert len(tried) > 60  # ~6 saat boyunca denendi
    tg.script["sendMessage"] = []
    bot.process_outbox_once(NOW + tb.MAX_AGE_SEC + tb.RETRY_MAX_SEC + 1)  # sıradaki vadesinde
    assert tdb.pending_count() == 0 and len(tg.sent(CHAT)) == len(tried) + 1  # yaşlandı: gönderilmeden düşer


@pytest.mark.parametrize("status,description", [
    (400, "Bad Request: chat not found"),
    (400, "Bad Request: message is too long"),
    (403, "Forbidden: bot was blocked by the user"),
])
def test_a_permanent_error_drops_the_message_at_once_and_writes_a_log_line(bot, tg, caplog, status, description):
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)
    tg.script["sendMessage"] = [(status, {"ok": False, "description": description})]
    with caplog.at_level(logging.INFO):
        assert bot.process_outbox_once(NOW + 10) == 0
    assert tdb.pending_count() == 0
    assert "[telegram]" in caplog.text


def test_a_message_that_gets_too_old_writes_a_log_line(bot, tg, caplog):
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)
    with caplog.at_level(logging.INFO):
        bot.process_outbox_once(NOW + tb.MAX_AGE_SEC + 5)
    assert "[telegram]" in caplog.text


def test_a_format_failure_is_retried_and_does_not_block_the_chat(tg, clock):
    """Metin üretilemeyen satır (tarama servisi kapalı, bozuk satır) sayıyla düşmez ve sohbetin öteki mesajlarını bekletmez."""
    broken = {"S1": True}

    def formatter(job):
        if broken.get((job.get("notice") or {}).get("symbol")):
            raise RuntimeError("no formatter")
        return fake_formatter(job)

    b = TelegramBot(formatter=formatter, locale_fn=lambda u: "tr", clock=clock)
    link(b)
    b.process_outbox_once(NOW)
    notice(1)
    notice(2)
    t = NOW + 10
    for _ in range(12):  # eski sınır: 6 deneme
        b.process_outbox_once(t)
        t += 400
    assert [m["text"].split("|")[2] for m in tg.sent(CHAT)[1:]] == ["S2"]
    broken.clear()
    assert b.process_outbox_once(t) == 1


def test_help_flood_blocks_others(bot, tg):
    """Denetim 37 (1227-A3.37): bir sohbetin yardım cevapları başka kullanıcının alarmını bekletmez."""
    link(bot)
    link(bot, USER2, CHAT2, "code-zz", 2)
    for i in range(5):
        bot.process_outbox_once(NOW + i * 2)
    for i in range(60):
        bot.handle_update(update(10 + i, CHAT, "hallo"))
    notice(7, USER2)
    bot._chat_free_at[CHAT] = NOW + 100
    assert bot.process_outbox_once(NOW + 20) == 1


def test_an_alarm_goes_out_before_the_help_answers_of_the_same_chat(bot, tg):
    link(bot)
    bot.process_outbox_once(NOW)
    for i in range(10):
        bot.handle_update(update(10 + i, CHAT, "hallo"))
    notice(7)
    assert bot.process_outbox_once(NOW + 10) == 1
    assert tg.sent(CHAT)[-1]["text"].split("|")[2] == "S7"
    assert tdb.pending_count() == 10  # yardım cevapları düşmez, sırasını bekler


def test_the_backlog_of_one_chat_does_not_stop_the_others(bot, tg):
    """Alarm birikmesi de: bir turda sohbet başına sınırlı satır okunur."""
    link(bot)
    link(bot, USER2, CHAT2, "code-zz", 2)
    for i in range(5):
        bot.process_outbox_once(NOW + i * 2)
    for n in range(100, 160):
        notice(n)
    notice(7, USER2)
    bot._chat_free_at[CHAT] = NOW + 100
    assert bot.process_outbox_once(NOW + 20) == 1
    assert tg.sent(CHAT2)[-1]["text"].split("|")[2] == "S7"
    assert tdb.pending_count() == 60


def test_queue_survives_a_restart_and_a_notice_goes_out_only_once(tg, clock):
    first = TelegramBot(formatter=fake_formatter, locale_fn=lambda u: "tr", clock=clock)
    link(first)
    first.process_outbox_once(NOW)
    assert notice(1) and not notice(1)  # gleicher Eintrag: ein zweites Mal wird nichts eingereiht
    # Prozess endet vor dem Senden; ein neuer Prozess sendet
    second = TelegramBot(formatter=fake_formatter, locale_fn=lambda u: "tr", clock=clock)
    assert second.process_outbox_once(NOW + 10) == 1
    third = TelegramBot(formatter=fake_formatter, locale_fn=lambda u: "tr", clock=clock)
    assert third.process_outbox_once(NOW + 20) == 0
    assert not notice(1)  # auch nach dem Senden bleibt der Schlüssel (Dedupe-Gedächtnis)
    assert len([p for p in tg.sent(CHAT) if p["text"].startswith("notice")]) == 1


def test_old_messages_are_dropped(bot, tg):
    link(bot)
    bot.process_outbox_once(NOW)
    notice(1)
    assert bot.process_outbox_once(NOW + tb.MAX_AGE_SEC + 5) == 0 and tdb.pending_count() == 0


def test_button_is_sent_and_a_rejected_address_falls_back_to_text(bot, tg, monkeypatch):
    monkeypatch.setenv("APP_PUBLIC_URL", "http://localhost:3000")
    link(bot)
    bot.process_outbox_once(NOW)
    notice(7)
    tg.script["sendMessage"] = [(400, {"ok": False, "description": "Bad Request: wrong HTTP URL"})]
    assert bot.process_outbox_once(NOW + 10) == 1
    first, second = tg.sent(CHAT)[-2:]
    assert first["reply_markup"]["inline_keyboard"][0][0]["url"] == "http://localhost:3000/chart?alarm=7"
    assert "reply_markup" not in second and second["text"].endswith("/chart?alarm=7")


# ------------------------------------------------------------------ Schlüssel
def test_without_a_token_nothing_runs_or_goes_out(monkeypatch, tg):
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN")
    assert not tb.configured() and tb.start_if_configured() is None
    with pytest.raises(TelegramApiError):
        tb.call_api("getMe")
    assert tg.calls == []


def test_the_token_never_reaches_logs_or_error_text(bot, tg, caplog):
    link(bot)
    tg.script["getMe"] = [url_error()]
    tg.script["sendMessage"] = [url_error(), (500, {"ok": False, "description": "boom"})]
    notice(1)
    with caplog.at_level(logging.DEBUG):
        bot.ensure_username()
        bot.process_outbox_once(NOW + 10)
        bot.process_outbox_once(NOW + 500)
        with pytest.raises(TelegramApiError) as caught:
            tg.script["getUpdates"] = [url_error()]
            bot.poll_once(timeout=0)
    err = caught.value
    assert TOKEN not in str(err) and TOKEN not in repr(err) and err.__context__ is None and err.__cause__ is None
    assert TOKEN not in caplog.text


# ------------------------------------------------------------------ FRM-89: Stand in der Bot-Meldung `linked`
def capture(jobs):
    def formatter(job):
        jobs.append(job)
        return fake_formatter(job)

    return formatter


@pytest.mark.feature("FRM-89")
def test_linked_message_carries_the_state_of_the_user(tg, clock):
    jobs: list[dict] = []
    state = {"prefs": {"formation_alarm": {"telegram": True}}, "accounts": [], "limit": 50}
    b = TelegramBot(formatter=capture(jobs), locale_fn=lambda u: "tr", clock=clock, state_fn=lambda uid: state if uid == USER else None)
    link(b)
    assert b.process_outbox_once(NOW) == 1
    assert jobs[-1]["kind"] == "linked" and jobs[-1]["state"] == state


@pytest.mark.feature("FRM-89")
def test_linked_message_without_a_readable_state_promises_nothing(tg, clock):
    jobs: list[dict] = []

    def broken(uid):
        raise OSError("unreadable")

    b = TelegramBot(formatter=capture(jobs), locale_fn=lambda u: "tr", clock=clock, state_fn=broken)
    link(b)
    assert b.process_outbox_once(NOW) == 1
    assert "state" not in jobs[-1]


@pytest.mark.feature("FRM-89")
def test_state_counts_only_accounts_the_user_may_access(monkeypatch):
    from src.api import helpers, user_prefs
    from src.utils import formation_alarm

    accounts = [{"id": "1", "server": "s", "owner": USER}, {"id": "2", "server": "s", "owner": USER2}, {"id": "3", "server": "", "owner": USER}]
    rows = {key: {"fav": True, "rows": {}} for key in ("1", "2", "3")}
    monkeypatch.setattr(helpers, "_load_accounts", lambda: accounts)
    monkeypatch.setattr("src.api.access._load_accounts", lambda: accounts)
    monkeypatch.setattr(user_prefs, "read_user_prefs", lambda uid: {"formation_alarm": {"telegram": True}, "formation_alarm_rows": rows})
    monkeypatch.setattr("src.api.favorites._read", lambda account_id: [f"P{account_id}"])
    monkeypatch.setattr(formation_alarm, "enabled", lambda: True)

    state = tb._default_state(USER)
    assert state["accounts"] == [{"id": "1", "favorites": ["P1"]}]
    assert state["limit"] == formation_alarm.max_products()
    # Alarm-Suche auf dem Server aus: kein Stand, also kein Versprechen
    monkeypatch.setattr(formation_alarm, "enabled", lambda: False)
    assert tb._default_state(USER) is None
