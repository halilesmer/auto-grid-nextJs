"""FRM-81: Formasyon alarmı taraması worker'da (Faz 1): gerçek Deno, sahte mumlar, sahte `get_rates`."""
import json
import subprocess

import pytest

from src.api import helpers
from src.utils import formation_alarm as fa
from src.utils import formation_alarm_db as db
from src.utils.formation_alarm import FormationAlarmWorker
from src.utils.scan_service import FRONTEND_DIR, ScanService
from tests.scan_service_helpers import TF_SEC, mock_page, need_deno, shared_deno_dir  # noqa: F401

pytestmark = pytest.mark.feature("FRM-81")

SLOT0 = ((1_765_000_000 + 3 * 86400) // 900) * 900  # Dienstag, M15-Grenze
ACC = "1001"
ACC2 = "1002"
USER = "u_aaaa1111"
USER2 = "u_bbbb2222"
FAV_ROWS = {ACC: {"fav": True}}  # Zeile „Alle Favoriten“ des Kontos (Favoriten: EURUSD)


def hit(form, tf, verdict, points, side="buy"):
    pts = {p: {"time": 1000 + i * 900, "price": 1.0 + i} for i, p in enumerate(points)}
    return {"form": form, "tf": tf, "candidate": {"code": "x", "side": side, "tf": tf, "verdict": verdict, "checks": [], "drawings": [], "points": pts}}


class Harness:
    """Ein Worker mit echtem Deno-Dienst, erfundenen Mumlisten und Treffern."""

    def __init__(self, tmp_path, monkeypatch, shared, limit=None):
        need_deno()
        self.accounts = [{"id": ACC, "server": "Demo", "owner": "admin"}, {"id": ACC2, "server": "Demo", "owner": USER}]
        self.write_accounts(monkeypatch, tmp_path)
        self.prefs = {"admin": {}, USER: {}, USER2: {}}
        self.users = [{"id": USER, "name": "Anna"}]
        self.favorites = {ACC: ["EURUSD"], ACC2: ["EURUSD"]}
        self.now = SLOT0 + 5
        self.cutoff = None  # M15-Kerzen nur bis hierher (Markt zu)
        self.missing = False
        self.hits = []
        self.scan_calls = 0
        self.eval_calls = 0
        self.rate_calls = []
        self.svc = ScanService(deno_dir=shared)
        real = self.svc.call

        def call(cmd, **fields):
            if cmd == "scan":
                self.scan_calls += 1
                return {"hits": self.hits, "gap": None, "ms": 0, "at": 1, "digits": 5}
            if cmd == "evaluate":
                self.eval_calls += 1
            return real(cmd, **fields)

        self.svc.call = call
        self.limit = limit
        self.worker = self.new_worker()

    def write_accounts(self, monkeypatch, tmp_path):
        path = tmp_path / "configs" / "accounts.json"
        path.write_text(json.dumps(self.accounts), encoding="utf-8")
        monkeypatch.setattr(helpers, "ACCOUNTS_FILE", str(path))
        self.accounts_path = path

    def get_rates(self, account, symbol, timeframe, a, b, busy=False, tick_spread=False, tick_replay=False, clean=False):
        assert clean is True
        self.rate_calls.append((symbol, timeframe))
        page = mock_page(TF_SEC[timeframe], a, b if self.cutoff is None or timeframe != "M15" else min(b, self.cutoff))
        if self.missing:
            page["missing"] = [[a, b]]
        return page

    def new_worker(self):
        return FormationAlarmWorker(
            service=self.svc,
            get_rates=self.get_rates,
            users_fn=lambda: self.users,
            prefs_fn=lambda uid: self.prefs.get(uid),
            favorites_fn=lambda acc: self.favorites.get(acc, []),
            clock_fn=lambda acc, server: (self.now, 0),
            limit=self.limit,
        )

    def run(self, worker=None):
        return (worker or self.worker).run_once(now=self.now)

    def fingerprint(self):
        return self.svc.call("prepare")["key"]

    def next_slot(self):
        self.now += 900

    def notices(self, uid="admin", acc=ACC):
        return db.list_history(uid, acc)


@pytest.fixture
def h(tmp_path, monkeypatch, shared_deno_dir):  # noqa: F811
    harness = Harness(tmp_path, monkeypatch, shared_deno_dir)
    harness.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS}
    yield harness
    harness.svc.close()


def test_first_seen_is_silent_then_one_notice_per_transition(h):
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    assert h.notices() == []  # ilk görülen sessiz
    assert db.get_memory("admin", f"{ACC}|EURUSD", h.fingerprint()) is not None
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.run()
    got = h.notices()
    assert len(got) == 1 and got[0]["events"] == ["valid"] and got[0]["symbol"] == "EURUSD" and got[0]["form"] == "ABCD" and got[0]["batch"] == "single"
    # aynı durum sürüyor: ikinci bildirim yok
    h.next_slot()
    h.run()
    assert len(h.notices()) == 1
    # Zielpunkt gelir: ikinci geçiş, ayrı bildirim
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C", "D"])]
    h.run()
    assert [n["events"] for n in h.notices()] == [["target"], ["valid"]]


@pytest.mark.feature("FRM-85")
def test_the_stop_of_an_entered_trade_is_one_notice(h):
    """FRM-85: Stop am offenen Handel = eine Meldung mit dem Stop, der auslöste; ohne gewählte Stufe keine."""
    def traded(kind):
        base = hit("ABCD", "H1", "valid", ["A", "B", "C", "D"])
        return {**base, "candidate": {**base["candidate"], "trade": {"entry": 1.1, "stop": 1.09, "tp1": 1.12, "status": {"kind": kind, "stopNow": 1.095}}}}

    h.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS, "formation_alarm": {"events": {"valid": True, "target": True, "stop": True}}}
    h.hits = [traded("open")]
    h.run()
    h.next_slot()
    h.hits = [traded("stopped")]
    h.run()
    h.next_slot()
    h.run()
    got = h.notices()
    assert [n["events"] for n in got] == [["stop"]] and got[0]["trade"] == {"entry": 1.1, "stop": 1.095, "target": 1.12}


@pytest.mark.feature("FRM-85")
def test_the_stop_stage_is_off_without_a_choice(h):
    base = hit("ABCD", "H1", "valid", ["A", "B", "C", "D"])
    for kind in ("open", "stopped"):
        h.hits = [{**base, "candidate": {**base["candidate"], "trade": {"entry": 1.1, "stop": 1.09, "status": {"kind": kind, "stopNow": 1.09}}}}]
        h.run()
        h.next_slot()
    assert h.notices() == []


@pytest.mark.feature("FRM-84")
def test_a_notice_goes_to_the_sink_with_the_written_entry_after_the_commit(h):
    """FRM-84: nach dem Schreiben bekommt die Senke (WebSocket) genau die geschriebenen Einträge; ein Fehler der Senke stoppt die Suche nicht."""
    got = []
    fa.set_notice_sink(lambda uid, acc, entries: got.append((uid, acc, entries, [e["id"] for e in db.list_history(uid, acc)])))
    try:
        h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
        h.run()
        assert got == []  # erstes Sehen still: nichts geschrieben, nichts geschickt
        h.next_slot()
        h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
        h.run()
        assert len(got) == 1
        uid, acc, entries, stored = got[0]
        assert (uid, acc) == ("admin", ACC) and len(entries) == 1 and entries[0]["id"] in stored  # schon im Verlauf (nach dem Commit)
        assert entries[0]["form"] == "ABCD" and entries[0]["events"] == ["valid"] and "channels" in entries[0]
        # Ein Fehler der Senke ändert nichts am Verlauf und am Gedächtnis
        fa.set_notice_sink(lambda *a: (_ for _ in ()).throw(RuntimeError("boom")))
        h.next_slot()
        h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C", "D"])]
        h.run()
        assert len(h.notices()) == 2
    finally:
        fa.set_notice_sink(None)


def test_restart_does_not_repeat_a_notice(h):
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.run()
    assert len(h.notices()) == 1
    # Worker startet neu (Speicher im Prozess weg), derselbe Zeitabschnitt und der nächste
    again = h.new_worker()
    h.run(again)
    h.next_slot()
    h.run(again)
    assert len(h.notices()) == 1


def test_no_access_no_scan_and_memory_forgotten(h):
    h.prefs["admin"] = {}
    h.prefs[USER] = {"formation_alarm_rows": {ACC2: {"fav": True}}}
    h.run()
    assert db.get_memory(USER, f"{ACC2}|EURUSD", h.fingerprint()) is not None
    # Konto gehört jetzt jemand anderem
    h.accounts[1]["owner"] = USER2
    h.accounts_path.write_text(json.dumps(h.accounts), encoding="utf-8")
    h.next_slot()
    before = h.scan_calls
    h.run()
    assert h.scan_calls == before
    assert db.get_memory(USER, f"{ACC2}|EURUSD", h.fingerprint()) is None
    assert h.worker.status()["users"][USER]["products"] == 0


def test_two_users_same_product_one_scan_two_evaluations(h):
    h.accounts[0]["owner"] = "admin"
    h.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS}
    # Anna besitzt ACC2; beide Kontos: gleiche Einstellungen, aber verschiedene Konten → nur ACC2 teilen: Admin darf jedes Konto
    h.prefs[USER] = {"formation_alarm_rows": {ACC2: {"fav": True}}}
    h.prefs["admin"] = {"formation_alarm_rows": {ACC2: {"fav": True}}}
    h.run()
    assert h.scan_calls == 1 and h.eval_calls == 2
    assert db.get_memory("admin", f"{ACC2}|EURUSD", h.fingerprint()) is not None
    assert db.get_memory(USER, f"{ACC2}|EURUSD", h.fingerprint()) is not None


def test_different_trend_settings_scan_separately(h):
    h.prefs[USER] = {"formation_alarm_rows": {ACC2: {"fav": True}}, "analysis_trend": {"trend": {"minSize": 3}}}
    h.prefs["admin"] = {"formation_alarm_rows": {ACC2: {"fav": True}}}
    h.run()
    assert h.scan_calls == 2 and h.eval_calls == 2
    # die Kerzen wurden trotzdem nur einmal gelesen (Zeitabschnitts-Speicher)
    assert len([c for c in h.rate_calls if c == ("EURUSD", "H4")]) == 1


def test_timeframe_cache_reads_a_timeframe_only_after_a_new_candle(h):
    h.run()
    first = len([c for c in h.rate_calls if c == ("EURUSD", "H4")])
    h.next_slot()  # neue M15-Kerze, gleiche H4-Kerze
    h.run()
    assert len([c for c in h.rate_calls if c == ("EURUSD", "H4")]) == first


def outage(uid="admin", acc=ACC):
    o = db.get_outage(uid, acc)
    return {"failures": o["failures"], "state": o["state"]}


def test_missing_candles_keep_memory_and_count_outage_per_m15_slot(h):
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    mem = db.get_memory("admin", f"{ACC}|EURUSD", h.fingerprint())
    assert mem
    h.next_slot()
    h.missing = True
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    # Wiederholungen im selben M15-Abschnitt (Prüfung alle 30 s) zählen einmal
    for _ in range(3):
        h.run()
        h.now += 30
    assert outage() == {"failures": 1, "state": "ok"}
    h.next_slot()
    h.run()
    assert outage() == {"failures": 2, "state": "ok"}
    h.next_slot()
    h.run()
    assert outage() == {"failures": 3, "state": "stopped"}
    assert h.notices() == [] and db.get_memory("admin", f"{ACC}|EURUSD", h.fingerprint()) == mem  # Stand blieb
    assert h.worker.status()["users"]["admin"]["accounts"][fa.account_label(ACC)]["state"] == "stopped"
    # wieder lesbar: Zähler zurück, Vergleich holt den Übergang nach
    h.missing = False
    h.run()
    assert outage() == {"failures": 0, "state": "ok"}
    assert len(h.notices()) == 1


def test_closed_market_slot_does_not_count_for_the_outage(h):
    h.run()
    h.missing = True
    h.next_slot()
    h.run()
    assert outage() == {"failures": 1, "state": "ok"}
    # Markt zu: keine neue M15-Kerze, lesbar → kein Versuch, der Abschnitt zählt nicht
    h.missing = False
    h.next_slot()
    h.cutoff = h.now - 120
    h.run()
    assert outage() == {"failures": 1, "state": "ok"}
    h.cutoff = None
    h.missing = True
    h.next_slot()
    h.run()
    assert outage() == {"failures": 2, "state": "ok"}
    h.next_slot()
    h.run()
    assert outage() == {"failures": 3, "state": "stopped"}


def test_market_closed_no_scan_and_no_outage_count(h):
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.cutoff = SLOT0 + 900 - 60  # in diesem Abschnitt gibt es keine neue M15-Kerze
    scans = h.scan_calls
    for _ in range(4):
        h.run()
    assert h.scan_calls == scans
    assert outage() == {"failures": 0, "state": "ok"}
    # Markt öffnet: gescannt wird wieder
    h.cutoff = None
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.now += 60
    h.run()
    assert h.scan_calls == scans + 1 and len(h.notices()) == 1


def test_product_limit_of_50(tmp_path, monkeypatch, shared_deno_dir):  # noqa: F811
    harness = Harness(tmp_path, monkeypatch, shared_deno_dir, limit=50)
    try:
        harness.favorites[ACC] = [f"SYM{i:03d}" for i in range(60)]
        harness.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS}
        harness.run()
        info = harness.worker.status()["users"]["admin"]
        assert info["products"] == 50 and len(info["skipped"]) == 10
        assert harness.scan_calls == 50
        assert all(s["account"] == fa.account_label(ACC) and ACC not in json.dumps(s) for s in info["skipped"])
    finally:
        harness.svc.close()


def test_unreadable_prefs_and_inactive_alarm_scan_nothing(h):
    h.prefs["admin"] = None  # Datei unlesbar
    h.run()
    assert h.scan_calls == 0 and h.worker.status()["users"]["admin"]["readable"] is False
    h.prefs["admin"] = {"formation_alarm": {"active": False}, "formation_alarm_rows": FAV_ROWS}
    h.run()
    assert h.scan_calls == 0


def _change_during_scan(h, change):
    """Der Benutzer speichert, während das Produkt gerade gesucht wird (die Runde hat ihre Einstellungen schon gelesen)."""
    real = h.svc.call

    def call(cmd, **fields):
        out = real(cmd, **fields)
        if cmd == "scan":
            change()
        return out

    h.svc.call = call
    return lambda: setattr(h.svc, "call", real)


def _alarm(**events):
    return {"active": True, "events": {"watch": False, "valid": True, "target": True, **events}}


@pytest.mark.parametrize(
    "prefs",
    [
        {"formation_alarm": _alarm(valid=False), "formation_alarm_rows": FAV_ROWS},  # Stufe abgewählt
        {"formation_alarm": {**_alarm(), "active": False}, "formation_alarm_rows": FAV_ROWS},  # Hauptschalter aus
        {"formation_alarm": _alarm(), "formation_alarm_rows": {}},  # Zeile „Favoriler“ aus
        None,  # Datei gerade nicht lesbar
    ],
    ids=["stage", "switch", "row", "unreadable"],
)
def test_a_choice_changed_during_the_turn_counts_at_once(h, prefs):
    """1223-A1.1: Eine Runde dauert bis zu 2 Minuten; eine Abwahl gilt ab dem nächsten Produkt, nicht erst ab der nächsten Runde."""
    h.prefs["admin"] = {"formation_alarm": _alarm(), "formation_alarm_rows": FAV_ROWS}
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    _change_during_scan(h, lambda: h.prefs.update(admin=prefs))
    h.run()
    assert h.notices() == []


def test_unreadable_prefs_during_the_turn_only_delay_the_notice(h):
    good = {"formation_alarm": _alarm(), "formation_alarm_rows": FAV_ROWS}
    h.prefs["admin"] = good
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    restore = _change_during_scan(h, lambda: h.prefs.update(admin=None))
    h.run()
    assert h.notices() == []
    restore()
    h.prefs["admin"] = good
    h.run()  # nächste Kontrolle im selben Abschnitt
    assert [n["events"] for n in h.notices()] == [["valid"]]


def test_switch_off_starts_no_thread(monkeypatch):
    monkeypatch.delenv("FORMATION_ALARM_WORKER", raising=False)
    assert fa.start_if_enabled() is None
    assert fa.status()["enabled"] is False
    monkeypatch.setenv("FORMATION_ALARM_WORKER", "1")
    monkeypatch.setattr(fa, "_worker", FormationAlarmWorker())
    monkeypatch.setattr(fa, "FIRST_TICK_DELAY_SEC", 600)
    thread = fa.start_if_enabled()
    try:
        assert thread is not None and thread.is_alive()
    finally:
        fa.get_worker().stop()
        thread.join(timeout=5)


def test_history_keeps_the_last_100_per_user_and_account():
    for i in range(130):
        n = {"key": f"k{i}", "symbol": "EURUSD", "form": "ABCD", "tf": "H1", "side": "buy", "events": ["valid"], "channels": {"system": False, "sound": False}}
        db.save_result("admin", ACC, f"{ACC}|EURUSD", "fp", {}, [n], "single", at_ms=i)
    assert db.count_history("admin", ACC) == 100
    assert db.list_history("admin", ACC)[0]["key"] == "k129"


def test_evaluate_matches_the_browser():
    deno = need_deno()
    cmd = [deno, "run", "--quiet", "--no-prompt", "--no-lock", "--config", "scan-service/test/deno.test.json", f"--allow-read={FRONTEND_DIR}", "scan-service/test/evaluate.ts"]
    res = subprocess.run(cmd, cwd=FRONTEND_DIR, env={"DENO_NO_UPDATE_CHECK": "1", "PATH": ""}, capture_output=True, text=True, timeout=300)
    assert res.returncode == 0, res.stderr[-2000:]
    assert json.loads(res.stdout.strip().splitlines()[-1]) == {"failed": 0}


def test_real_scan_chain_runs_end_to_end(tmp_path, monkeypatch, shared_deno_dir):  # noqa: F811
    harness = Harness(tmp_path, monkeypatch, shared_deno_dir)
    try:
        harness.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS}
        harness.svc.call = ScanService.call.__get__(harness.svc)  # echter `scan` statt der erfundenen Treffer
        harness.run()
        status = harness.worker.status()
        assert status["ticks"] == 1 and status["users"]["admin"]["products"] == 1
        # Die echte Suche lief: entweder Lücke (nichts gemerkt, Zähler 1) oder Stand gemerkt; nie ein Absturz
        outage = db.get_outage("admin", ACC)
        remembered = db.get_memory("admin", f"{ACC}|EURUSD", harness.fingerprint()) is not None
        assert remembered or outage["failures"] == 1
    finally:
        harness.svc.close()


def test_turn_longer_than_a_slot_continues_with_the_next_slot(h):
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    real = h.get_rates

    def slow(*a, **k):  # jede Lesung dauert 5 Minuten Brokerzeit: die Runde überschreitet den Abschnitt
        h.now += 300
        return real(*a, **k)

    h.worker._get_rates = slow
    status = h.run()
    assert status["turn_over_slot"] is True
    assert len(h.notices()) == 1  # der Übergang des alten Abschnitts ist nicht verloren
    # die nächste Runde läuft im laufenden Abschnitt und sucht wieder (nichts wird übersprungen oder doppelt gemeldet)
    h.worker._get_rates = real
    scans = h.scan_calls
    h.run()
    assert h.scan_calls == scans + 1 and len(h.notices()) == 1
    assert h.worker.status()["turn_over_slot"] is False


def test_two_services_split_the_products(tmp_path, monkeypatch, shared_deno_dir):  # noqa: F811
    harness = Harness(tmp_path, monkeypatch, shared_deno_dir)
    try:
        harness.favorites[ACC] = [f"SYM{i:02d}" for i in range(6)]
        harness.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS}
        harness.worker = FormationAlarmWorker(service=harness.svc, get_rates=harness.get_rates, users_fn=lambda: [], prefs_fn=lambda uid: harness.prefs.get(uid), favorites_fn=lambda acc: harness.favorites.get(acc, []), clock_fn=lambda acc, server: (harness.now, 0), services=2)
        status = harness.run()
        assert status["services"] == 2 and status["users"]["admin"]["products"] == 6
        assert all(db.get_memory("admin", f"{ACC}|SYM{i:02d}", harness.fingerprint()) is not None for i in range(6))
        for svc in harness.worker._pool.queue:
            svc.close()
    finally:
        harness.svc.close()
