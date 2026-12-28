"""FRM-91: Gemeinsame Suche je Broker-Server (1228-A7.4): ein Produkt wird für alle Benutzer desselben Servers einmal gesucht, die Kerzen
einmal gelesen; jeder Benutzer behält Gedächtnis, Verlauf, Kanäle und Ausfallzähler für die eigenen Konten."""
import json
import time

import pytest

from src.utils import formation_alarm_db as db
from src.utils import telegram_db as tdb
from tests.scan_service_helpers import TF_SEC, mock_page, shared_deno_dir  # noqa: F401
from tests.telegram_helpers import NOW, tg  # noqa: F401
from tests.unit.test_formation_alarm_worker import ACC, ACC2, FAV_ROWS, USER, USER2, Harness, hit, outage

pytestmark = pytest.mark.feature("FRM-91")

ACC3 = "1003"
ROWS_A = {ACC: {"fav": True}}
ROWS_B = {ACC2: {"fav": True}}
FORMING = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
VALID = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]


class Shared(Harness):
    """Zwei Konten auf einem Server: ACC gehört dem Admin, ACC2 Anna. `broken` = Konten, deren Terminal nicht antwortet."""

    def __init__(self, *args, **kwargs):
        self.broken: set[str] = set()
        self.readers: list[tuple[str, str, str]] = []  # (Konto, Produkt, Zeiteinheit) jeder Lesung
        super().__init__(*args, **kwargs)
        self.accounts[0]["account_name"] = "Admin-Konto-Name"
        self.accounts[1]["account_name"] = "Anna-Konto-Name"
        self.write_accounts(self._monkeypatch, self._tmp)

    def write_accounts(self, monkeypatch, tmp_path):
        self._monkeypatch, self._tmp = monkeypatch, tmp_path
        super().write_accounts(monkeypatch, tmp_path)

    def get_rates(self, account, symbol, timeframe, a, b, *args, **kwargs):
        kwargs.pop("use_cache", None)
        self.readers.append((account["id"], symbol, timeframe))
        if account["id"] in self.broken:
            self.rate_calls.append((symbol, timeframe))
            page = mock_page(TF_SEC[timeframe], a, a)
            page["missing"] = [{"from": a, "to": b, "reason": "error"}]
            return page
        return super().get_rates(account, symbol, timeframe, a, b, *args, **kwargs)

    def reads(self, symbol="EURUSD", tf="H4"):
        return [r for r in self.readers if r[1] == symbol and r[2] == tf]


@pytest.fixture
def h(tmp_path, monkeypatch, shared_deno_dir):  # noqa: F811
    harness = Shared(tmp_path, monkeypatch, shared_deno_dir)
    harness.prefs["admin"] = {"formation_alarm_rows": ROWS_A}
    harness.prefs[USER] = {"formation_alarm_rows": ROWS_B}
    yield harness
    harness.svc.close()


def go_valid(h):
    h.hits = FORMING
    h.run()
    h.next_slot()
    h.hits = VALID
    h.run()


def test_two_users_on_one_server_one_scan_two_histories(h):
    go_valid(h)
    assert h.scan_calls == 2  # eine Suche je Runde, nicht je Konto
    assert len(h.reads()) == 1  # die Kerzen (H4) wurden einmal gelesen
    mine, hers = h.notices("admin", ACC), h.notices(USER, ACC2)
    assert [n["events"] for n in mine] == [["valid"]] and [n["events"] for n in hers] == [["valid"]]
    assert h.notices("admin", ACC2) == [] and h.notices(USER, ACC) == []  # jeder nur im eigenen Konto
    status = h.worker.status()
    assert (status["scans"], status["calc_only"], status["shared_groups"]) == (1, 0, 1)
    assert (status["settings"], status["unread"]) == (1, 0)


def test_two_servers_two_scans(h):
    h.accounts[1]["server"] = "Other"
    h.write_accounts(h._monkeypatch, h._tmp)
    go_valid(h)
    assert h.scan_calls == 4 and len(h.reads()) == 2
    assert {r[0] for r in h.reads()} == {ACC, ACC2}  # jeder Server wird mit seinem eigenen Konto gelesen
    assert len(h.notices("admin", ACC)) == 1 and len(h.notices(USER, ACC2)) == 1
    assert h.worker.status()["shared_groups"] == 0


def test_the_clock_belongs_to_the_server(tmp_path, monkeypatch, shared_deno_dir):  # noqa: F811
    harness = Shared(tmp_path, monkeypatch, shared_deno_dir)
    asked = []
    try:
        harness.prefs["admin"] = {"formation_alarm_rows": ROWS_A}
        harness.prefs[USER] = {"formation_alarm_rows": ROWS_B}
        worker = harness.new_worker()
        worker._clock_fn = lambda acc, server: (asked.append(server), (harness.now, 0))[1]
        harness.run(worker)
        assert asked and set(asked) == {"Demo"}
        assert len(asked) <= 2  # einmal für die Runde, einmal für die Prüfung „Runde länger als M15“, nicht je Konto
    finally:
        harness.svc.close()


def test_other_settings_read_once_and_calculate_again(h):
    h.prefs[USER] = {"formation_alarm_rows": ROWS_B, "analysis_trend": {"trend": {"minSize": 3}}}
    fake = h.svc.call

    def call(cmd, **fields):
        out = fake(cmd, **fields)
        if cmd == "scan":  # der Treffer hängt von der Einstellung ab: nur Annas Zug findet die Formation
            return {**out, "hits": VALID if fields["trend"]["minSize"] == 3 and h.hits else FORMING}
        return out

    h.svc.call = call
    h.hits = []
    h.run()
    h.next_slot()
    h.hits = VALID
    h.run()
    assert h.scan_calls == 4 and len(h.reads()) == 1
    assert h.notices("admin", ACC) == [] and [n["events"] for n in h.notices(USER, ACC2)] == [["valid"]]
    status = h.worker.status()
    assert (status["scans"], status["calc_only"], status["shared_groups"]) == (2, 1, 0)
    assert status["settings"] == 2


def test_many_settings_one_read_per_product_one_calculation_per_key(h):
    h.users = [{"id": f"u_{i:08d}", "name": f"N{i}"} for i in range(1, 7)]
    h.accounts = [{"id": str(2000 + i), "server": "Demo", "owner": u["id"]} for i, u in enumerate(h.users)]
    h.write_accounts(h._monkeypatch, h._tmp)
    h.favorites = {a["id"]: ["EURUSD", "XAUUSD"] for a in h.accounts}
    h.prefs = {"admin": {}}
    for i, u in enumerate(h.users):
        h.prefs[u["id"]] = {"formation_alarm_rows": {str(2000 + i): {"fav": True}}, "analysis_trend": {"trend": {"minSize": 1.0 + i % 3}}}
    h.run()
    assert h.scan_calls == 6  # zwei Produkte × drei Einstellungen
    assert len(h.reads("EURUSD")) == 1 and len(h.reads("XAUUSD")) == 1
    status = h.worker.status()
    assert (status["scans"], status["calc_only"], status["shared_groups"]) == (6, 4, 6)


def test_the_groups_with_the_most_users_are_calculated_first(h):
    h.users = [{"id": USER, "name": "Anna"}, {"id": USER2, "name": "Ben"}]
    h.accounts.append({"id": ACC3, "server": "Demo", "owner": USER2})
    h.write_accounts(h._monkeypatch, h._tmp)
    h.favorites = {ACC: ["AAA"], ACC2: ["ZZZ"], ACC3: ["ZZZ"]}
    h.prefs["admin"] = {"formation_alarm_rows": ROWS_A}
    h.prefs[USER2] = {"formation_alarm_rows": {ACC3: {"fav": True}}}
    order = []
    fake = h.svc.call

    def call(cmd, **fields):
        if cmd == "scan":
            order.append(fields["symbol"])
        return fake(cmd, **fields)

    h.svc.call = call
    h.run()
    assert order == ["ZZZ", "AAA"]


def test_the_next_account_reads_when_the_first_terminal_does_not_answer(h):
    h.broken = {ACC}
    go_valid(h)
    assert {r[0] for r in h.reads()} == {ACC, ACC2} or {r[0] for r in h.reads()} == {ACC2}
    assert len(h.notices("admin", ACC)) == 1 and len(h.notices(USER, ACC2)) == 1
    assert outage("admin", ACC) == {"failures": 0, "state": "ok"} and outage(USER, ACC2) == {"failures": 0, "state": "ok"}


def test_a_broken_terminal_is_tried_first_only_once(h):
    h.broken = {ACC}
    h.favorites = {ACC: [f"SYM{i}" for i in range(5)], ACC2: [f"SYM{i}" for i in range(5)]}
    h.run()
    assert len([r for r in h.readers if r[0] == ACC]) == 1  # die erste Lesung der Runde; danach liest das Konto, das antwortet
    first = len(h.readers)
    h.next_slot()
    h.run()
    assert all(r[0] == ACC2 for r in h.readers[first:])  # auch in der nächsten Runde zuerst das Konto, das zuletzt geantwortet hat


def test_the_account_of_a_done_member_still_reads_for_a_new_member(h):
    h.prefs[USER] = {}
    h.run()  # der Admin ist in diesem Abschnitt fertig
    h.prefs[USER] = {"formation_alarm_rows": ROWS_B}
    h.broken = {ACC2}
    h.hits = FORMING
    h.run()
    assert db.get_memory(USER, f"{ACC2}|EURUSD", h.fingerprint()) is not None
    assert outage(USER, ACC2) == {"failures": 0, "state": "ok"}


def test_the_counter_rises_only_when_all_accounts_fail(h):
    h.run()
    h.broken = {ACC, ACC2}
    h.next_slot()
    h.run()
    assert outage("admin", ACC) == {"failures": 1, "state": "ok"} and outage(USER, ACC2) == {"failures": 1, "state": "ok"}
    h.broken = {ACC2}
    h.next_slot()
    h.run()
    assert outage("admin", ACC) == {"failures": 0, "state": "ok"} and outage(USER, ACC2) == {"failures": 0, "state": "ok"}


def test_an_account_without_access_does_not_read(h):
    h.accounts[1]["owner"] = USER2  # Annas Konto gehört jetzt jemand anderem
    h.write_accounts(h._monkeypatch, h._tmp)
    h.broken = {ACC}
    h.run()
    assert {r[0] for r in h.readers} == {ACC}


def test_the_memory_from_before_the_update_stays_valid(h):
    """Der Schlüssel des Gedächtnisses ist wie vor der gemeinsamen Suche: `Konto|Produkt` und der Fingerabdruck der Einstellung."""
    for uid, acc in (("admin", ACC), (USER, ACC2)):
        out = h.svc.call("evaluate", accountId=acc, symbol="EURUSD", prefs=h.prefs[uid], favoriteSymbols=["EURUSD"], hits=FORMING, memory=None, enteredStops=[])
        db.save_result(uid, acc, f"{acc}|EURUSD", h.fingerprint(), out["memory"], [], "single")
    h.hits = VALID
    h.run()
    assert [n["events"] for n in h.notices("admin", ACC)] == [["valid"]] and [n["events"] for n in h.notices(USER, ACC2)] == [["valid"]]


def test_one_user_with_two_accounts_on_one_server(h):
    h.accounts.append({"id": ACC3, "server": "Demo", "owner": USER})
    h.write_accounts(h._monkeypatch, h._tmp)
    h.favorites[ACC3] = ["EURUSD"]
    h.prefs["admin"] = {}
    h.prefs[USER] = {"formation_alarm_rows": {ACC2: {"fav": True}, ACC3: {"fav": True}}}
    go_valid(h)
    assert h.scan_calls == 2
    assert len(h.notices(USER, ACC2)) == 1 and len(h.notices(USER, ACC3)) == 1
    assert db.get_memory(USER, f"{ACC2}|EURUSD", h.fingerprint()) and db.get_memory(USER, f"{ACC3}|EURUSD", h.fingerprint())
    assert h.worker.status()["shared_groups"] == 0  # ein Benutzer, zwei Konten: keine Gruppe über Benutzer hinweg


def test_the_account_of_another_user_appears_in_no_output(h, monkeypatch, tg):  # noqa: F811
    """Gelesen wird mit dem Konto des Admins; in Annas Verlauf, Status, Meldungen und Ausfallmeldungen steht es nirgends."""
    for user, chat in (("admin", 1), (USER, 2)):
        tdb.new_code(user, f"code-{chat}", now=NOW)
        assert tdb.consume_code(f"code-{chat}", chat, NOW)[0] == "linked"
    on = {"active": True, "telegram": True}
    h.prefs["admin"] = {"formation_alarm_rows": ROWS_A, "formation_alarm": on}
    h.prefs[USER] = {"formation_alarm_rows": ROWS_B, "formation_alarm": on}
    go_valid(h)
    assert {r[0] for r in h.readers} == {ACC}
    hers = [r for r in tdb.due_messages(time.time() + 1e6) if r["user_id"] == USER]
    assert [m["payload"]["account_name"] for m in hers] == ["Anna-Konto-Name"]
    h.broken = {ACC, ACC2}
    for _ in range(3):
        h.next_slot()
        h.run()
    assert outage(USER, ACC2)["state"] == "stopped"
    text = json.dumps(
        {
            "history": h.notices(USER, ACC2),
            "status": h.worker.status()["users"][USER],
            "outbox": [r["payload"] for r in tdb.due_messages(time.time() + 1e6) if r["user_id"] == USER],
        }
    )
    assert "Admin-Konto-Name" not in text and f'"{ACC}"' not in text and f"{ACC}|" not in text


def test_an_error_for_one_member_does_not_stop_the_others(h):
    h.hits = FORMING
    h.run()
    h.next_slot()
    h.hits = VALID
    real = h.svc.call

    def call(cmd, **fields):
        if cmd == "evaluate" and fields["accountId"] == ACC:
            raise RuntimeError("boom")
        return real(cmd, **fields)

    h.svc.call = call
    h.run()
    assert h.notices("admin", ACC) == [] and len(h.notices(USER, ACC2)) == 1


def test_the_status_counters_carry_no_account(h):
    h.run()
    status = h.worker.status()
    counters = {k: status[k] for k in ("scans", "calc_only", "shared_groups", "read_ms", "scan_ms", "last_turn_ms")}
    assert all(isinstance(v, int) for v in counters.values())


def failed_page(tf, a, b, reason="error"):
    page = mock_page(TF_SEC[tf], a, a)
    page["missing"] = [{"from": a, "to": b, "reason": reason}]
    return page


def rebuild(h, wrap):
    """`wrap(hesap, ürün, zaman dilimi, a, b, gerçek)` ile yeni worker."""
    real = h.get_rates
    h.get_rates = lambda account, symbol, tf, a, b, *args, **kw: wrap(account["id"], tf, a, b, lambda: real(account, symbol, tf, a, b, *args, **kw))
    h.worker = h.new_worker()


def test_a_busy_terminal_hands_the_clean_read_to_the_next_account(h):
    def wrap(acc, tf, a, b, real):
        page = real()
        if acc == ACC and tf == "D1":
            page["clean_missing"] = [{"from": b - 2 * 86400, "to": b - 86400, "reason": "busy"}]
        return page

    rebuild(h, wrap)
    h.run()
    assert [r[0] for r in h.reads(tf="D1")] == [ACC, ACC2]
    assert outage("admin", ACC) == {"failures": 0, "state": "ok"} and db.get_memory("admin", f"{ACC}|EURUSD", h.fingerprint()) is not None


def test_a_hanging_terminal_gives_the_next_check_to_the_other_account(h):
    """Üretimdeki okuyucu süreç: asılı bir iş sürerken ortak şerit ötekileri hemen reddeder (yavaş başarısızlık + anında red)."""
    lane = {"busy": False}

    def wrap(acc, tf, a, b, real):
        if acc == ACC:
            time.sleep(0.05)
            lane["busy"] = True
            return failed_page(tf, a, b, "syncing")
        return failed_page(tf, a, b, "syncing") if lane["busy"] else real()

    rebuild(h, wrap)
    h.run()
    lane["busy"] = False  # 30 sn sonra asılı iş bitti
    h.now += 30
    h.run()
    assert db.get_memory(USER, f"{ACC2}|EURUSD", h.fingerprint()) is not None
    assert db.get_memory("admin", f"{ACC}|EURUSD", h.fingerprint()) is not None


def test_a_stale_terminal_does_not_silence_the_other_accounts(h):
    """Brokera bağlı olmayan terminal eski mumları hatasız verir ("piyasa kapalı"): bir başka hesaba da sorulur."""
    stale = {"on": False}

    def wrap(acc, tf, a, b, real):
        page = real()
        if stale["on"] and acc == ACC and tf == "M15":
            return mock_page(TF_SEC[tf], a, b - 3600)
        return page

    rebuild(h, wrap)
    h.hits = FORMING
    h.run()
    h.next_slot()
    h.hits = VALID
    stale["on"] = True
    h.run()
    assert [n["events"] for n in h.notices(USER, ACC2)] == [["valid"]] and [n["events"] for n in h.notices("admin", ACC)] == [["valid"]]


def test_a_closed_market_asks_at_most_two_accounts(h):
    h.accounts.append({"id": ACC3, "server": "Demo", "owner": "admin"})
    h.write_accounts(h._monkeypatch, h._tmp)
    h.prefs["admin"] = {"formation_alarm_rows": {**ROWS_A, ACC3: {"fav": True}}}
    h.favorites[ACC3] = ["EURUSD"]
    h.run()
    h.next_slot()
    h.cutoff = h.now - 3600
    before = len(h.reads(tf="M15"))
    scans = h.scan_calls
    h.run()
    assert len(h.reads(tf="M15")) - before == 2 and h.scan_calls == scans


def test_a_cached_read_says_nothing_about_the_account(h):
    h.prefs[USER] = {}
    h.run()
    h.prefs[USER] = {"formation_alarm_rows": ROWS_B}
    h.worker._reader["Demo"] = "other"
    h.run()  # aynı dilim: her şey önbellekten
    assert h.worker._reader["Demo"] == "other"
    assert db.get_memory(USER, f"{ACC2}|EURUSD", h.fingerprint()) is not None


def test_the_second_opinion_is_not_answered_from_the_candle_cache(h):
    """`market_sync` merkt Antworten je Server: die zweite Frage muss an diesem Speicher vorbei ans andere Terminal."""
    stale, cache = {"on": False}, {}
    real = h.get_rates

    def get_rates(account, symbol, tf, a, b, *args, use_cache=True, **kwargs):
        key = (symbol, tf, a, b)
        if use_cache and key in cache:
            return cache[key]
        page = mock_page(TF_SEC[tf], a, b - 3600) if stale["on"] and account["id"] == ACC and tf == "M15" else real(account, symbol, tf, a, b, *args, **kwargs)
        cache[key] = page
        return page

    h.get_rates = get_rates
    h.worker = h.new_worker()
    h.hits = FORMING
    h.run()
    h.next_slot()
    h.hits = VALID
    stale["on"] = True
    h.run()
    assert [n["events"] for n in h.notices(USER, ACC2)] == [["valid"]]


def test_the_second_opinion_skips_the_account_that_said_closed(h):
    """Mit zwei Diensten ändert ein anderes Produkt `_reader`, bevor nachgefragt wird."""
    def wrap(acc, tf, a, b, real):
        return mock_page(TF_SEC[tf], a, b - 3600) if h.broken and acc == ACC and tf == "M15" else real()

    rebuild(h, wrap)
    h.hits = FORMING
    h.run()
    h.next_slot()
    h.hits = VALID
    h.broken = {"stale"}
    real = h.worker._with_reader

    def racing(product, accounts, read):
        out = real(product, accounts, read)
        if out == "closed":
            h.worker._reader["Demo"] = ACC2  # der Faden eines anderen Produkts
        return out

    h.worker._with_reader = racing
    h.run()
    assert [n["events"] for n in h.notices(USER, ACC2)] == [["valid"]]


def loading_page(acc_loading):
    def wrap(acc, tf, a, b, real):
        page = real()
        if acc in acc_loading and tf == "D1":
            page["clean_missing"] = [{"from": b - 2 * 86400, "to": b - 86400, "reason": "syncing"}]
        return page

    return wrap


def test_candles_still_loading_on_one_terminal_are_read_by_the_next(h):
    rebuild(h, loading_page({ACC}))
    h.run()
    assert [r[0] for r in h.reads(tf="D1")] == [ACC, ACC2]
    assert db.get_memory(USER, f"{ACC2}|EURUSD", h.fingerprint()) is not None and h.worker.status()["unread"] == 0


def test_loading_candles_ask_at_most_two_accounts(h):
    h.accounts.append({"id": ACC3, "server": "Demo", "owner": "admin"})
    h.write_accounts(h._monkeypatch, h._tmp)
    h.prefs["admin"] = {"formation_alarm_rows": {**ROWS_A, ACC3: {"fav": True}}}
    h.favorites[ACC3] = ["EURUSD"]
    rebuild(h, loading_page({ACC, ACC2, ACC3}))
    h.run()
    assert len(h.reads(tf="D1")) == 2 and h.scan_calls == 0 and h.worker.status()["unread"] == 1


def test_the_candle_cache_can_be_skipped(monkeypatch):
    from src.utils import market_sync

    asked = []
    monkeypatch.setattr(market_sync, "_get_rates", lambda *a: asked.append(1) or {"t": [], "live_from": 1, "missing": []})
    monkeypatch.setattr(market_sync, "_tail_cache", {})
    account = {"id": ACC, "server": "Demo"}
    for use_cache in (True, True, False):
        market_sync.get_rates(account, "EURUSD", "M15", 0, 900, use_cache=use_cache)
    assert len(asked) == 2
