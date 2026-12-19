"""FRM-82: Alarm-Ergebnis → Telegram: Kanal, Kesinti-Meldungen und der Text (`format`, echtes Deno) in drei Sprachen."""
import re
import time

import pytest

from src.utils import formation_alarm_db as db
from src.utils import telegram_bot as tb
from src.utils import telegram_db as tdb
from src.utils.scan_service import ScanService
from tests.scan_service_helpers import need_deno, shared_deno_dir  # noqa: F401
from tests.telegram_helpers import NOW, TOKEN, tg  # noqa: F401
from tests.unit.test_formation_alarm_worker import ACC, FAV_ROWS, Harness, hit, outage

pytestmark = pytest.mark.feature("FRM-82")

CHAT = 4242
APP = "https://app.example.test"
TG_ON = {"active": True, "telegram": True}


@pytest.fixture
def h(tmp_path, monkeypatch, shared_deno_dir, tg):  # noqa: F811
    harness = Harness(tmp_path, monkeypatch, shared_deno_dir)
    harness.accounts[0]["account_name"] = "Demo Hesap"
    harness.write_accounts(monkeypatch, tmp_path)
    harness.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS, "formation_alarm": TG_ON, "locale": {"locale": "de"}}
    monkeypatch.setenv("APP_PUBLIC_URL", APP)
    yield harness
    harness.svc.close()


def link_admin():
    tdb.new_code("admin", "admin-code-1", now=NOW)
    assert tdb.consume_code("admin-code-1", CHAT, NOW)[0] == "linked"


def go_valid(h):
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.run()


def queued(kind=None):
    return [r for r in tdb.due_messages(time.time() + 1e6) if kind is None or r["payload"]["kind"] == kind]


def test_a_notice_with_the_telegram_channel_is_queued_once_with_the_history_entry(h):
    link_admin()
    go_valid(h)
    entry = h.notices()[0]
    assert entry["channels"]["telegram"] is True
    rows = queued("notice")
    assert len(rows) == 1 and rows[0]["payload"]["entry"] == entry["id"] and rows[0]["payload"]["account_name"] == "Demo Hesap"
    assert rows[0]["payload"]["notice"] == {"symbol": "EURUSD", "form": "ABCD", "tf": "H1", "side": "buy", "events": ["valid"]}
    h.run(h.new_worker())  # Neustart im selben Abschnitt: nichts doppelt
    h.next_slot()
    h.run()
    assert len(queued("notice")) == 1 and len(h.notices()) == 1


def test_a_product_row_with_mask_bit_9_sends_to_telegram(h):
    link_admin()
    h.prefs["admin"] = {"formation_alarm_rows": {ACC: {"rows": {"EURUSD": 2 | 4 | 512}}}, "formation_alarm": {"active": True}}
    go_valid(h)
    assert len(queued("notice")) == 1
    # dieselbe Zeile ohne Bit 9: Karte im Browser ja, Telegram nein
    h2_prefs = {"formation_alarm_rows": {ACC: {"rows": {"EURUSD": 2 | 4}}}, "formation_alarm": {"active": True}}
    h.prefs["admin"] = h2_prefs
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C", "D"])]
    h.run()
    assert len(h.notices()) == 2 and len(queued("notice")) == 1


@pytest.mark.parametrize("case", ["channel_off", "not_linked", "no_token", "blocked"])
def test_nothing_goes_out_without_channel_link_token_or_when_blocked(h, monkeypatch, case):
    if case != "not_linked":
        link_admin()
    if case == "channel_off":
        h.prefs["admin"]["formation_alarm"] = {"active": True}
    if case == "no_token":
        monkeypatch.delenv("TELEGRAM_BOT_TOKEN")
    if case == "blocked":
        tdb.set_active(CHAT, False)
    go_valid(h)
    assert len(h.notices()) == 1  # die Karte im Browser bleibt
    assert queued() == []


def test_outage_sends_one_message_when_stopped_and_one_when_it_runs_again(h):
    link_admin()
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.missing = True
    for _ in range(3):
        h.next_slot()
        h.run()
    assert outage()["state"] == "stopped"
    assert [r["payload"]["kind"] for r in queued()] == ["outage_stopped"]
    h.next_slot()
    h.run()  # weiter gestört: keine zweite Meldung
    h.run(h.new_worker())
    assert [r["payload"]["kind"] for r in queued()] == ["outage_stopped"]
    h.missing = False
    h.run()
    assert outage()["state"] == "ok"
    assert [r["payload"]["kind"] for r in queued()] == ["outage_stopped", "outage_resumed"]
    h.run(h.new_worker())
    assert len(queued()) == 2
    assert queued()[0]["payload"]["account_name"] == "Demo Hesap"


def test_outage_message_only_for_a_user_with_a_telegram_row(h):
    link_admin()
    h.prefs["admin"]["formation_alarm"] = {"active": True}  # Telegram aus
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.missing = True
    for _ in range(3):
        h.next_slot()
        h.run()
    assert outage()["state"] == "stopped" and queued() == []


def test_the_message_has_no_account_number_and_the_button_has_only_the_entry_number(h, tg):  # noqa: F811
    link_admin()
    go_valid(h)
    entry = h.notices()[0]
    bot = tb.TelegramBot(formatter=lambda job: h.svc.call("format", **job), locale_fn=lambda uid: "de")
    assert bot.process_outbox_once(time.time() + 10) == 1
    sent = tg.sent(CHAT)[-1]
    blob = str(sent)
    assert ACC not in blob
    assert sent["text"].splitlines()[0] == "Formation gültig: EURUSD"  # Titel = Text der Browser-Systemmeldung, Sprache des Benutzers
    assert "Demo Hesap" in sent["text"] and "Brokerzeit: " in sent["text"]
    button = sent["reply_markup"]["inline_keyboard"][0][0]
    assert button["url"] == f"{APP}/chart?alarm={entry['id']}" and button["text"] == "Im Chart öffnen"
    assert TOKEN not in blob


@pytest.fixture
def service(shared_deno_dir):  # noqa: F811
    need_deno()
    svc = ScanService(deno_dir=shared_deno_dir)
    yield svc
    svc.close()


NOTICE = {"symbol": "EURUSD", "form": "ABCD", "tf": "H1", "side": "buy", "events": ["valid", "target"]}
BROKER = 1_765_259_200  # 2025-12-09 05:46:40 (Broker-Wanduhr)


@pytest.mark.parametrize("locale,title,account,time_label,button", [
    ("tr", "Formasyon geçerli, hedef noktası ulaşıldı: EURUSD", "Hesap: Demo", "Broker saati: 2025-12-09 05:46", "Grafikte aç"),
    ("en", "Formation valid, target point reached: EURUSD", "Account: Demo", "Broker time: 2025-12-09 05:46", "Open in chart"),
    ("de", "Formation gültig, Zielpunkt erreicht: EURUSD", "Konto: Demo", "Brokerzeit: 2025-12-09 05:46", "Im Chart öffnen"),
])
def test_format_in_three_languages(service, locale, title, account, time_label, button):
    out = service.call("format", kind="notice", locale=locale, notice=NOTICE, accountName="Demo", brokerTime=BROKER, appUrl=APP + "/", entryId=12)
    lines = out["text"].splitlines()
    assert lines[0] == title and account in lines and time_label in lines
    assert lines[1].endswith("· H1") and "ABCD" in lines[1]
    assert out["button"] == {"text": button, "url": f"{APP}/chart?alarm=12"}


def test_format_trade_block_missing_values_and_other_kinds(service):
    out = service.call("format", kind="notice", locale="en", notice={**NOTICE, "events": ["watch"]}, trade={"entry": 1.1, "stop": 1.05, "target": 1.2})
    assert out["text"].splitlines()[0] == "Formation entered Takip: EURUSD"
    assert out["text"].splitlines()[-3:] == ["Entry: 1.1", "Stop: 1.05", "Target: 1.2"] and out["button"] is None  # ohne Adresse kein Knopf
    for bad in ("", "ftp://x.test", "javascript:alert(1)", "not a url"):
        assert service.call("format", kind="notice", locale="en", notice=NOTICE, appUrl=bad, entryId=1)["button"] is None
    assert service.call("format", kind="notice", locale="xx", notice=NOTICE)["text"].startswith("Formasyon")  # unbekannte Sprache = Standard (tr)
    for locale, fragments in (("tr", ("durdu", "yeniden çalışıyor")), ("en", ("stopped", "runs again")), ("de", ("gestoppt", "läuft wieder"))):
        stopped = service.call("format", kind="outage_stopped", locale=locale, accountName="Demo")["text"]
        resumed = service.call("format", kind="outage_resumed", locale=locale, accountName="Demo")["text"]
        assert fragments[0] in stopped and "Demo" in stopped and fragments[1] in resumed and "Demo" in resumed
        for kind in ("test", "linked", "unlinked", "help"):
            text = service.call("format", kind=kind, locale=locale)["text"]
            assert text and "formation.alarm" not in text  # kein roher Schlüssel
    assert re.search(r"/stop", service.call("format", kind="linked", locale="en")["text"])
