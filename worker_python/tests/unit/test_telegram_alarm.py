"""FRM-82: Alarm-Ergebnis → Telegram: Kanal, Kesinti-Meldungen und der Text (`format`, echtes Deno) in drei Sprachen."""
import json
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


def with_trade(h_, trade):
    out = dict(h_)
    out["candidate"] = {**h_["candidate"], "trade": trade}
    return out


TRADE = {"entry": 1.105, "stop": 1.1, "emergencyStop": None, "tp1": 1.12, "reason": {}}


@pytest.mark.parametrize("trade,want", [
    (TRADE, {"entry": 1.105, "stop": 1.1, "stopState": "onClose", "target": 1.12}),
    ({**TRADE, "entry": None, "reason": {"entry": "LIB-04"}}, {"stop": 1.1, "stopState": "onClose", "target": 1.12}),  # nur vorhandene Werte
    ({**TRADE, "emergencyStop": 1.095}, {"entry": 1.105, "stop": 1.1, "stopState": "onClose", "emergency": 1.095, "target": 1.12}),
    ({**TRADE, "blocked": {"by": "crv"}}, None),  # Handel ohne Einstieg („İşlem yok“): kein Block
    (None, None),  # Formation ohne Handelswerte
])
def test_the_trade_block_of_the_hit_goes_into_history_queue_and_text(h, tg, trade, want):  # noqa: F811
    link_admin()
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    valid = hit("ABCD", "H1", "valid", ["A", "B", "C"])
    h.hits = [with_trade(valid, trade) if trade else valid]
    h.run()
    entry = h.notices()[0]
    assert entry["trade"] == want
    assert db.get_history_entry("admin", entry["id"])["trade"] == want
    row = queued("notice")[0]
    assert row["payload"].get("trade") == want
    bot = tb.TelegramBot(formatter=lambda job: h.svc.call("format", **job), locale_fn=lambda uid: "en")
    assert bot.process_outbox_once(time.time() + 10) == 1
    lines = tg.sent(CHAT)[-1]["text"].splitlines()
    trade_lines = [x for x in lines if x.startswith(("Entry:", "Stop:", "Emergency stop:", "Target:"))]
    text = {"entry": "Entry: {}", "stop": "Stop: {} (on H1 candle close)", "emergency": "Emergency stop: {} (on price touch)", "target": "Target: {}"}
    assert trade_lines == [line.format(want[key]) for key, line in text.items() if want and key in want]


def test_more_than_three_notices_of_one_turn_become_one_summary(h, tg):  # noqa: F811
    link_admin()
    h.favorites[ACC] = ["AUDUSD", "EURUSD", "GBPUSD", "USDJPY"]
    go_valid(h)
    assert len(h.notices()) == 4
    rows = queued()
    assert [r["payload"]["kind"] for r in rows] == ["many"]
    pl = rows[0]["payload"]
    assert pl["kind"] == "many" and pl["count"] == 4 and pl["symbols"] == ["AUDUSD", "EURUSD", "GBPUSD", "USDJPY"]
    assert [it["symbol"] for it in pl["items"]] == pl["symbols"] and all(isinstance(it["entry"], int) for it in pl["items"])
    assert pl["account_name"] == "Demo Hesap"
    bot = tb.TelegramBot(formatter=lambda job: h.svc.call("format", **job), locale_fn=lambda uid: "tr")
    assert bot.process_outbox_once(time.time() + 10) == 1
    sent = tg.sent(CHAT)
    assert len(sent) == 1
    lines = sent[0]["text"].splitlines()  # A3.8: Liste, jede Zeile mit eigenem Link (Zeilen: Kopf, Konto, Zeit, dann je Formation Leerzeile, Name, Link)
    assert lines[0] == "4 yeni formasyon" and lines[1] == "Hesap: Demo Hesap"
    urls = [x for x in lines if x.startswith("http")]
    assert urls == [f"{APP}/chart?alarm={it['entry']}" for it in pl["items"]]
    assert "parse_mode" not in sent[0] and "reply_markup" not in sent[0]
    h.run(h.new_worker())
    assert queued() == [] and tdb.release_held(time.time()) == 0  # Neustart: keine zweite Sammelmeldung, keine Einzelmeldungen


def test_three_notices_of_one_turn_go_one_by_one(h):
    link_admin()
    h.favorites[ACC] = ["AUDUSD", "EURUSD", "GBPUSD"]
    go_valid(h)
    assert [r["payload"]["kind"] for r in queued()] == ["notice"] * 3


@pytest.mark.feature("FRM-85")
def test_the_summary_marks_a_stop(h, tg):  # noqa: F811
    """FRM-85: in der Sammelmeldung ist ein Stop keine „yeni formasyon“; seine Zeile nennt ihn."""
    link_admin()
    base = {"form": "ABCD", "tf": "H1", "side": "buy", "channels": {"telegram": True}}
    notices = [{**base, "symbol": s, "events": ["stop"] if s == "EURUSD" else ["valid"]} for s in ("AUDUSD", "EURUSD", "GBPUSD", "USDJPY")]
    now = time.time()
    tdb._transaction(lambda conn: tdb.enqueue_notices(conn, "admin", [1, 2, 3, 4], notices, "Demo", 0, now, "turn"))
    tdb.release_held(now)
    pl = queued()[0]["payload"]
    assert [it["events"] for it in pl["items"]] == [["valid"], ["stop"], ["valid"], ["valid"]]
    bot = tb.TelegramBot(formatter=lambda job: h.svc.call("format", **job), locale_fn=lambda uid: "tr")
    assert bot.process_outbox_once(now + 10) == 1
    lines = tg.sent(CHAT)[-1]["text"].splitlines()
    assert lines[0] == "4 formasyon bildirimi"
    assert [x.endswith("· Stop oldu") for x in lines if " · H1" in x] == [False, True, False, False]


@pytest.mark.feature("FRM-85")
@pytest.mark.parametrize("locale,title", [("tr", "Formasyon stop oldu: EURUSD"), ("en", "Formation stopped out: EURUSD"), ("de", "Formation ausgestoppt: EURUSD")])
def test_format_of_a_stop_notice(service, locale, title):
    out = service.call("format", kind="notice", locale=locale, notice={**NOTICE, "events": ["stop"]}, trade={"entry": 1.1, "stop": 1.095})
    lines = out["text"].splitlines()
    assert lines[0] == title and lines[-1] == "Stop: 1.095"


def test_held_rows_of_an_interrupted_turn_are_released_later():
    tdb.new_code("admin", "c-1", now=NOW)
    tdb.consume_code("c-1", CHAT, NOW)
    notice = {"symbol": "EURUSD", "form": "ABCD", "tf": "H1", "side": "buy", "events": ["valid"]}
    for i in range(2):
        tdb._transaction(lambda conn, i=i: tdb.enqueue_in(conn, "admin", f"notice:{i}", {"kind": "notice", "entry": i, "notice": notice}, NOW, batch_key="t1"))
    assert tdb.due_messages(NOW + 1e6) == []  # gehalten
    assert tdb.release_held(NOW + 60, before=NOW) == 0  # zu jung
    assert tdb.release_held(NOW + 1000, before=NOW + 900) == 1
    assert len(tdb.due_messages(NOW + 1e6)) == 2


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


@pytest.mark.feature("FRM-90")
def test_format_of_the_answers_for_chats_without_a_user(service):
    """1228-A7.2: die freigegebenen Texte, in drei Sprachen."""
    text = lambda kind, locale: service.call("format", kind=kind, locale=locale)["text"]  # noqa: E731
    assert text("code_invalid", "tr") == "Bu bağlantının süresi dolmuş ya da daha önce kullanılmış. ChartFo’da Ayarlar › Bildirimler › Telegram’dan yeni bir bağlantı al."
    assert text("not_linked", "tr") == "Merhaba. Bu sohbeti bağlamak için ChartFo’da Ayarlar › Bildirimler › Telegram’ı aç ve oradaki bağlantıya bas."
    assert text("chat_taken", "tr") == "Bu Telegram başka bir ChartFo kullanıcısına bağlı. Burayı bağlamak için önce /stop yaz, sonra ChartFo’daki bağlantıyı yeniden aç."
    paths = {"en": "Settings › Notifications › Telegram", "de": "Einstellungen › Benachrichtigungen › Telegram"}
    for locale, path in paths.items():
        assert path in text("code_invalid", locale) and path in text("not_linked", locale)
        assert "/stop" in text("chat_taken", locale) and "ChartFo" in text("chat_taken", locale)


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


@pytest.mark.parametrize("locale,lines", [
    ("tr", ["5 yeni formasyon", "AUDUSD, EURUSD, GBPUSD ve diğerleri"]),
    ("en", ["5 new formations", "AUDUSD, EURUSD, GBPUSD and more"]),
    ("de", ["5 neue Formationen", "AUDUSD, EURUSD, GBPUSD und weitere"]),
])
def test_format_summary_in_three_languages(service, locale, lines):
    out = service.call("format", kind="many", locale=locale, count=5, symbols=["AUDUSD", "EURUSD", "EURUSD", "GBPUSD", "USDJPY"], appUrl=APP)
    assert out["text"].splitlines() == lines and out["button"]["url"] == f"{APP}/chart"
    few = service.call("format", kind="many", locale=locale, count=4, symbols=["AUDUSD", "AUDUSD", "EURUSD"])
    assert few["text"].splitlines()[1] == "AUDUSD, EURUSD" and few["button"] is None


# ---------------------------------------------------------------- Faz 3b (A3.6, A3.8, A3.9)
T0 = 1_797_000_000 - (1_797_000_000 % 900)  # bir M15 diliminin başı (broker saati)


@pytest.mark.feature("FRM-83")
def test_outage_texts_have_duration_times_and_the_warning(service):
    stopped = service.call("format", kind="outage_stopped", locale="tr", accountName="Demo", last_ok=T0, failures=3)["text"].splitlines()
    assert stopped[0] == "Formasyon alarmı durdu" and stopped[1] == "Hesap: Demo"
    assert "3 turdur" in stopped[2] and "son başarılı tarama 2026-" in stopped[2]
    resumed = service.call("format", kind="outage_resumed", locale="en", accountName="Demo", last_ok=T0, until=T0 + 52 * 60)["text"]
    assert "Outage: 52 min (" in resumed and "may not have been reported" in resumed
    long = service.call("format", kind="outage_resumed", locale="de", accountName="Demo", last_ok=T0, until=T0 + 125 * 60)["text"]
    assert "2 Std. 5 Min." in long and "möglicherweise nicht gemeldet" in long
    # Bilinmeyen letzte Zeit (alte Zeile oder Neustart): kurze Form, aber die Warnung bleibt
    bare = service.call("format", kind="outage_resumed", locale="tr", accountName="Demo")["text"]
    assert "bildirilmemiş olabilir" in bare and "Kesinti:" not in bare


@pytest.mark.feature("FRM-83")
def test_outage_payload_carries_last_ok_and_the_resume_slot(h):
    link_admin()
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.missing = True
    for _ in range(3):
        h.next_slot()
        h.run()
    stopped = queued()[0]["payload"]
    assert stopped["failures"] == 3 and stopped["last_ok"] > 0 and stopped["until"] > stopped["last_ok"]
    h.missing = False
    h.next_slot()
    h.run()
    resumed = queued()[1]["payload"]
    assert resumed["last_ok"] == stopped["last_ok"] and resumed["until"] > stopped["until"]
    assert "account" not in json.dumps(stopped).lower().replace("account_name", "")


@pytest.mark.feature("FRM-83")
def test_summary_rows_are_plain_text_and_a_hostile_product_name_cannot_inject_markup(service):
    hostile = '<a href="https://evil.example">x</a> *b* [c](https://evil.example)'
    items = [{"symbol": hostile, "form": "ABCD", "side": "buy", "tf": "M15", "entry": 7 + i} for i in range(4)]
    out = service.call("format", kind="many", locale="tr", count=4, items=items, appUrl=APP, accountName="Demo")
    assert out["button"] is None
    assert hostile in out["text"]  # Zeichen für Zeichen, nichts wird ersetzt oder entfernt
    urls = [x for x in out["text"].splitlines() if x.startswith("http")]
    assert urls == [f"{APP}/chart?alarm={7 + i}" for i in range(4)]  # Adresse nur aus APP_PUBLIC_URL und einer ganzen Zahl
    bad = service.call("format", kind="many", locale="tr", count=1, items=[{**items[0], "entry": "1&x=<b>"}], appUrl=APP)
    assert not [x for x in bad["text"].splitlines() if x.startswith("http")]  # kaputte Nummer: keine Adresse
    many = service.call("format", kind="many", locale="en", count=40, items=[{**items[0], "entry": i} for i in range(40)], appUrl=APP)
    assert len([x for x in many["text"].splitlines() if x.startswith("http")]) == 15 and "and 25 more" in many["text"] and len(many["text"]) < 4096


@pytest.mark.feature("FRM-83")
def test_summary_is_sent_without_parse_mode(h, tg):  # noqa: F811
    link_admin()
    h.favorites[ACC] = ["AUDUSD", "EURUSD", "GBPUSD", "USDJPY"]
    go_valid(h)
    bot = tb.TelegramBot(formatter=lambda job: h.svc.call("format", **job), locale_fn=lambda uid: "tr")
    assert bot.process_outbox_once(time.time() + 10) == 1
    sent = tg.sent(CHAT)[-1]
    assert "parse_mode" not in sent  # düz metin: biçim işareti yok, enjeksiyon yüzeyi yok


@pytest.mark.feature("FRM-83")
def test_single_notice_has_labelled_lines_in_the_designed_order(h, tg):  # noqa: F811
    link_admin()
    go_valid(h)
    bot = tb.TelegramBot(formatter=lambda job: h.svc.call("format", **job), locale_fn=lambda uid: "tr")
    assert bot.process_outbox_once(time.time() + 10) == 1
    lines = tg.sent(CHAT)[-1]["text"].splitlines()
    labels = [x.split(":")[0] for x in lines if ":" in x]
    assert labels[1:3] == ["Hesap", "Broker saati"]  # A3.6: etiketli satırlar alt alta


@pytest.mark.feature("FRM-94")
def test_a_telegram_notice_keeps_its_formation_and_candles_for_the_picture(h, monkeypatch):
    from src.utils import telegram_shots

    kept = {}
    monkeypatch.setattr(telegram_shots, "keep", lambda entry, symbol, at, found, pages, batch: kept.update({entry: (symbol, at, found, pages)}))
    link_admin()
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    assert kept == {}
    h.next_slot()
    h.hits = [hit("GAR", "H4", "forming", ["X", "A", "B", "C"]), hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.run()
    entries = {n["form"]: n for n in h.notices()}
    symbol, _, found, pages = kept[entries["ABCD"]["id"]]
    assert symbol == "EURUSD" and found["form"] == "ABCD" and found["tf"] == "H1" and found["candidate"]["verdict"] == "valid"
    assert pages and all("t" in p for p in pages) and pages[0]["t"][1] - pages[0]["t"][0] == 3600  # Kerzen der Zeiteinheit der Formation


@pytest.mark.feature("FRM-94")
def test_without_the_telegram_channel_nothing_is_kept_and_a_defect_loses_no_notice(h, monkeypatch):
    from src.utils import telegram_shots

    calls = []

    def broken(*args, **_kw):
        calls.append(args)
        raise RuntimeError("boom")

    monkeypatch.setattr(telegram_shots, "keep", broken)
    link_admin()
    go_valid(h)
    assert len(calls) == 1 and len(queued("notice")) == 1
    h.prefs["admin"]["formation_alarm"] = {"active": True, "telegram": False}
    h.next_slot()
    h.hits = [hit("BAT", "H1", "valid", ["X", "A", "B", "C"])]
    h.run()
    assert len(h.notices()) == 2 and len(calls) == 1
