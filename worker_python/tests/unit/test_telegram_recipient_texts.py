"""FRM-95: die Texte für eingeladene Empfänger (`format`, echtes Deno) in drei Sprachen und der Weg vom Alarm bis in den Chat."""
import time

import pytest

from src.utils import telegram_bot as tb
from src.utils import telegram_db as tdb
from src.utils import telegram_guests as tg_guests
from tests.scan_service_helpers import shared_deno_dir  # noqa: F401
from tests.telegram_helpers import NOW, tg  # noqa: F401
from tests.unit.test_formation_alarm_worker import ACC
from tests.unit.test_telegram_alarm import APP, BROKER, CHAT, NOTICE, TRADE, go_valid, h, hit, link_admin, service, with_trade  # noqa: F401

pytestmark = pytest.mark.feature("FRM-95")

GUEST = 5151
STOPS = {"entry": 1.105, "stop": 1.1, "stopState": "onClose", "emergency": 1.095, "target": 1.12}


@pytest.mark.parametrize("locale,sender,stop,emergency", [
    ("tr", "Gönderen: Halil", "Stop: 1.1 (H1 mum kapanışıyla)", "Acil stop: 1.095 (fiyat değince)"),
    ("en", "Sender: Halil", "Stop: 1.1 (on H1 candle close)", "Emergency stop: 1.095 (on price touch)"),
    ("de", "Absender: Halil", "Stop: 1.1 (bei Schluss der H1-Kerze)", "Not-Stop: 1.095 (bei Berührung)"),
])
def test_the_notice_of_an_invited_person(service, locale, sender, stop, emergency):  # noqa: F811
    # auch wenn Konto und Adresse mitkämen: mit `sender` stehen sie nicht in der Meldung
    out = service.call("format", kind="notice", locale=locale, notice=NOTICE, sender="Halil", accountName="Demo Konto", appUrl=APP, entryId=12,
                       brokerTime=BROKER, trade=STOPS)
    lines = out["text"].splitlines()
    assert lines[2] == sender and stop in lines and emergency in lines
    assert out["button"] is None and "Demo Konto" not in out["text"] and "http" not in out["text"]


def test_the_summary_of_an_invited_person_has_no_links(service):  # noqa: F811
    items = [{"symbol": s, "form": "ABCD", "side": "buy", "tf": "H1", "entry": 7} for s in ("AUDUSD", "EURUSD", "GBPUSD", "USDJPY")]
    out = service.call("format", kind="many", locale="tr", count=4, items=items, sender="Halil", accountName="Demo Konto", appUrl=APP)
    assert out["text"].splitlines()[:2] == ["4 yeni formasyon", "Gönderen: Halil"]
    assert out["button"] is None and "http" not in out["text"] and "Demo" not in out["text"]
    old = service.call("format", kind="many", locale="tr", count=4, symbols=["AUDUSD"], sender="Halil", appUrl=APP)
    assert old["button"] is None and "Gönderen: Halil" in old["text"]


def test_the_bot_texts_in_three_languages(service):  # noqa: F811
    assert service.call("format", kind="invite_invalid", locale="tr")["text"] == \
        "Bu davetin süresi dolmuş ya da daha önce kullanılmış. Seni davet eden kişiden yeni bir davet iste."
    for locale in ("tr", "en", "de"):
        welcome = service.call("format", kind="invite_welcome", locale=locale, sender="Halil")["text"]
        assert welcome.startswith("Halil ") and "/stop" in welcome
        assert "Halil" in service.call("format", kind="removed", locale=locale, sender="Halil")["text"]
        left = service.call("format", kind="left", locale=locale, senders=["Halil"], remaining=["Mert"])["text"].splitlines()
        assert "Halil" in left[0] and "Mert" in left[1]
        assert len(service.call("format", kind="left", locale=locale, senders=["Halil"], remaining=[])["text"].splitlines()) == 1
        choice = service.call("format", kind="stop_choice", locale=locale)
        assert choice["text"] and choice["own"] and choice["all"] and choice["button"] is None
        for kind in ("invite_invalid", "invite_own", "invite_already", "guest_help", "stop_choice"):
            text = service.call("format", kind=kind, locale=locale)["text"]
            assert text and "formation.alarm" not in text and "{" not in text
    hostile = "<b>x</b> {count} $&"
    assert hostile in service.call("format", kind="invite_welcome", locale="en", sender=hostile)["text"]


def test_from_the_alarm_to_both_chats(h, tg):  # noqa: F811
    link_admin()
    tg_guests.set_sender_name("admin", "Halil")
    code = tg_guests.new_invite_code()
    tg_guests.create_invite("admin", code, NOW)
    assert tg_guests.accept_invite(code, GUEST, "Anna", "en", NOW)[0] == "joined"
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.hits = [with_trade(hit("ABCD", "H1", "valid", ["A", "B", "C"]), {**TRADE, "emergencyStop": 1.095})]
    h.run()
    bot = tb.TelegramBot(formatter=lambda job: h.svc.call("format", **job), locale_fn=lambda uid: "de")
    now = time.time()
    for i in range(4):
        bot.process_outbox_once(now + 2 * i)
    own, guest = tg.sent(CHAT)[-1], tg.sent(GUEST)[-1]
    assert "Konto: Demo Hesap" in own["text"] and own["reply_markup"]
    assert guest["text"].splitlines()[0] == "Formation valid: EURUSD" and "Sender: Halil" in guest["text"]
    assert "Stop: 1.1 (on H1 candle close)" in guest["text"] and "Emergency stop: 1.095" in guest["text"]
    assert "reply_markup" not in guest and ACC not in str(guest) and "Demo" not in guest["text"] and "http" not in guest["text"]
    assert [m for m, _ in tg.calls].count("sendPhoto") == 0
    assert tdb.pending_count() == 0
