"""FRM-94: Formasyon bildirimi Telegram'a grafiğin resmiyle gider; resim olmazsa bugünkü metin gider, bildirim hiç düşmez."""
import pytest

from src.utils import shot_browser, telegram_shots as shots
from src.utils import telegram_bot as tb
from src.utils import telegram_db as tdb
from src.utils.telegram_bot import TelegramBot
from tests.telegram_helpers import NOW, Clock, fake_formatter, tg, update, url_error  # noqa: F401

pytestmark = pytest.mark.feature("FRM-94")
USER, CHAT = "u_aaaa1111", 4242
PNG = b"\x89PNG\r\n\x1a\npicture"
HIT = {"form": "ABCD", "tf": "H4", "candidate": {}}


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.setattr(shots, "_paused_until", 0.0)
    shots._kept.clear()
    shots._batches.clear()
    yield
    shots._kept.clear()
    shots._batches.clear()


@pytest.fixture
def rendered(monkeypatch):
    calls = []

    def render(payload, timeout, wait):
        calls.append(payload)
        if isinstance(render.answer, Exception):
            raise render.answer
        return render.answer, {"ms": 1, "peak_mb": 1}

    render.answer = PNG
    render.calls = calls
    monkeypatch.setattr(shot_browser, "render", render)
    return render


@pytest.fixture
def bot(tg):
    bot = TelegramBot(formatter=fake_formatter, locale_fn=lambda uid: "en", clock=Clock())
    tdb.new_code(USER, "code-1", now=NOW)
    bot.handle_update(update(1, CHAT, "/start code-1"))
    bot.process_outbox_once(NOW)
    tg.calls.clear()
    return bot


def queue(n=7, **extra):
    payload = {"kind": "notice", "entry": n, "account_name": "Demo", "broker_time": 1, "notice": {"symbol": "EURUSD", "form": "ABCD", "tf": "H4", "side": "buy", "events": ["valid"]}, **extra}
    tdb.enqueue(USER, f"notice:{n}", payload, now=NOW)


def test_picture_text_and_button_go_in_one_message(bot, tg, rendered, monkeypatch):
    monkeypatch.setenv("APP_PUBLIC_URL", "https://app.example.com")
    shots.keep(7, "EURUSD", 5, HIT, [{"t": [1]}])
    queue()
    assert bot.process_outbox_once(NOW + 5) == 1
    assert [m for m, _ in tg.calls] == ["sendPhoto"] and tg.photos == [PNG]
    sent = tg.calls[0][1]
    assert sent["caption"].startswith("notice|en|EURUSD") and sent["reply_markup"]["inline_keyboard"][0][0]["url"].endswith("alarm=7")
    assert rendered.calls[0]["symbol"] == "EURUSD" and rendered.calls[0]["hit"] == HIT and rendered.calls[0]["at"] == 5
    assert tdb.pending_count() == 0


def test_without_kept_data_the_text_goes(bot, tg, rendered):
    queue()
    assert bot.process_outbox_once(NOW + 5) == 1
    assert [m for m, _ in tg.calls] == ["sendMessage"] and rendered.calls == []


@pytest.mark.parametrize("error", [shot_browser.ShotError("time limit exceeded"), RuntimeError("boom")])
def test_failed_picture_sends_the_text_at_once_and_pauses_pictures(bot, tg, rendered, error):
    rendered.answer = error
    for n in (7, 8):
        shots.keep(n, "EURUSD", 5, HIT, [])
        queue(n)
    assert bot.process_outbox_once(NOW + 5) == 1 and bot.process_outbox_once(NOW + 10) == 1
    assert [m for m, _ in tg.calls] == ["sendMessage", "sendMessage"]
    assert len(rendered.calls) == 1  # ikinci bildirim bozuk tarayıcıyı beklemez


def test_picture_refused_by_telegram_falls_back_to_the_text(bot, tg, rendered):
    tg.script["sendPhoto"] = [(400, {"ok": False, "description": "Bad Request: PHOTO_INVALID_DIMENSIONS"})]
    shots.keep(7, "EURUSD", 5, HIT, [])
    queue()
    assert bot.process_outbox_once(NOW + 5) == 1
    assert [m for m, _ in tg.calls] == ["sendPhoto", "sendMessage"] and tdb.pending_count() == 0


@pytest.mark.parametrize("answer", ["network", (502, {})])
def test_uncertain_failure_keeps_the_notice_and_the_next_try_is_text(bot, tg, rendered, answer):
    tg.script["sendPhoto"] = [url_error() if answer == "network" else answer]
    shots.keep(7, "EURUSD", 5, HIT, [])
    queue()
    assert bot.process_outbox_once(NOW + 5) == 0 and tdb.pending_count() == 1
    assert bot.process_outbox_once(NOW + 60) == 1
    assert [m for m, _ in tg.calls] == ["sendPhoto", "sendMessage"]


def test_wait_answer_keeps_the_picture_and_waits(bot, tg, rendered):
    tg.script["sendPhoto"] = [(429, {"ok": False, "parameters": {"retry_after": 10}})]
    shots.keep(7, "EURUSD", 5, HIT, [])
    queue()
    assert bot.process_outbox_once(NOW + 5) == 0 and bot.process_outbox_once(NOW + 10) == 0
    assert [m for m, _ in tg.calls] == ["sendPhoto"]
    assert bot.process_outbox_once(NOW + 30) == 1
    assert [m for m, _ in tg.calls] == ["sendPhoto", "sendPhoto"] and len(rendered.calls) == 1


def test_a_busy_browser_or_a_slow_upload(bot, tg, rendered):
    rendered.answer = shot_browser.ShotBusy("another picture is running")
    shots.keep(7, "EURUSD", 5, HIT, [])
    assert shots.picture(7, dict) is None
    rendered.answer = PNG
    shots.keep(8, "EURUSD", 5, HIT, [])
    assert shots.picture(8, dict) == PNG  # meşgul tarayıcı ara verdirmez
    tg.script["sendPhoto"] = [url_error()]
    shots.keep(9, "EURUSD", 5, HIT, [])
    queue(9)
    bot.process_outbox_once(NOW + 5)
    shots.keep(10, "EURUSD", 5, HIT, [])
    assert shots.picture(10, dict) is None  # takılan yükleme verdirir


def test_notices_of_a_summary_do_not_push_out_the_picture_of_another_user():
    shots.keep(1, "EURUSD", 5, HIT, [], batch="other|1")
    for n in range(100, 100 + shots.MAX_KEPT + 5):
        shots.keep(n, "EURUSD", 5, HIT, [], batch="busy|1")
    assert list(shots._kept) == [1]


def test_long_text_and_other_kinds_stay_text(bot, tg, rendered, monkeypatch):
    shots.keep(7, "EURUSD", 5, HIT, [])
    queue()
    monkeypatch.setattr(bot, "_formatter", lambda job: {"text": "x" * (tb.CAPTION_MAX + 1), "button": None})
    bot.process_outbox_once(NOW + 5)
    tdb.enqueue(USER, "many", {"kind": "many", "count": 5, "symbols": []}, now=NOW)
    bot.process_outbox_once(NOW + 10)
    assert [m for m, _ in tg.calls] == ["sendMessage", "sendMessage"] and rendered.calls == []


def test_store_is_limited_in_number_and_age_and_can_be_switched_off(rendered, monkeypatch):
    for n in range(shots.MAX_KEPT + 5):
        shots.keep(n, "EURUSD", 5, HIT, [])
    assert len(shots._kept) == shots.MAX_KEPT and shots.picture(0, dict) is None and shots.picture(28, dict) == PNG
    shots._kept[27]["since"] -= shots.MAX_AGE_SEC + 1
    assert shots.picture(27, dict) is None
    monkeypatch.setenv("TELEGRAM_FORMATION_IMAGE", "0")
    assert shots.picture(26, dict) is None
    shots.keep(99, "EURUSD", 5, HIT, [])
    assert 99 not in shots._kept


def test_multipart_carries_the_fields_and_the_file():
    body, kind = tb._multipart({"chat_id": 5, "caption": "Giriş 1,1\nStop", "reply_markup": {"a": [1]}}, PNG)
    from email.parser import BytesParser

    parts = BytesParser().parsebytes(f"Content-Type: {kind}\r\n\r\n".encode() + body).get_payload()
    got = {p.get_param("name", header="content-disposition"): p.get_payload(decode=True) for p in parts}
    assert got == {"chat_id": b"5", "caption": "Giriş 1,1\nStop".encode(), "reply_markup": b'{"a": [1]}', "photo": PNG}
    assert parts[-1].get_filename() == "formation.png" and parts[-1].get_content_type() == "image/png"
