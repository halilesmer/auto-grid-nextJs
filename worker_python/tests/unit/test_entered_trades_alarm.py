"""FRM-86: girilen işlemler için TP1 / TP2 / Stop bildirimi (gerçek Deno, elle kurulmuş mumlar)."""
import pytest

from src.utils import entered_trades_db as marks
from src.utils import formation_alarm_db as db
from tests.scan_service_helpers import shared_deno_dir  # noqa: F401
from tests.unit.test_formation_alarm_worker import ACC, ACC2, FAV_ROWS, SLOT0, USER, Harness, hit

pytestmark = pytest.mark.feature("FRM-86")

H1 = 3600
ENTRY = (SLOT0 // H1) * H1 - 4 * H1  # vier H1-Kerzen vor dem laufenden Stundenbeginn
MINE = {"myTp1": True, "myTp2": True, "myStop": True}


def alarm(**events):
    return {"events": {"valid": False, "target": False, **events}, "system": True, "sound": False, "telegram": False}


def record(symbol="EURUSD", form="LIB", tf="H1", tp2=1.14, status="open"):
    fixed = {"tp1": 1.12} if tp2 is None else {"tp1": 1.12, "tp2": tp2}
    return {
        "key": f"{form}|{tf}|{symbol}|buy|{ENTRY}|1.1", "symbol": symbol, "form": form, "tf": tf, "side": "buy", "rule_version": 1,
        "points": {}, "entry": 1.1, "stop": 1.09, "tp1": 1.12, "tp2": tp2, "tp_big": None,
        "run": {"entryTime": ENTRY, "side": "buy", "entry": 1.1, "stop": 1.09, "emergencyStop": 1.08, "fixed": fixed},
        "entry_time": ENTRY, "valid_at": ENTRY + H1, "status": status, "big_open": False, "reentry_open": False, "end_time": None,
        "stop_by": None, "result_r": None, "partial": False, "checked_to": ENTRY + H1,
    }


def mark(trade, uid="admin"):
    return marks.upsert(uid, {"kind": "trade", "state": "entered", "source": "card", "marked_at": ENTRY, "order_key": None, "trade": trade})


class Entered(Harness):
    """`path[t] = (o, h, l, c)`: H1-Kerzen ab dem Einstieg; andere Kerzen kommen aus der Sinuskurve der Basis."""

    path: dict = {}
    calls = 0

    def candle(self, hours, high, low, close):
        self.path = {**self.path, ENTRY + hours * H1: (1.1, high, low, close)}

    def get_rates(self, account, symbol, timeframe, a, b, busy=False, **kw):
        if timeframe != "H1" or symbol not in self.traded:
            return super().get_rates(account, symbol, timeframe, a, b, busy, **kw)
        self.calls += 1
        if self.fail:
            raise RuntimeError("no candles")
        ts = [t for t in range(ENTRY - 5 * H1, int(self.now) + 1, H1) if a <= t < b]
        rows = [self.path.get(t, (1.1, 1.101, 1.099, 1.1)) for t in ts]
        return {"t": ts, "o": [r[0] for r in rows], "h": [r[1] for r in rows], "l": [r[2] for r in rows], "c": [r[3] for r in rows], "s": [0] * len(ts),
                "live_from": ts[-1] if ts else None, "digits": 5, "point": 0.00001, "next_from": None, "missing": [], "db_full": False}

    traded = {"EURUSD"}
    fail = False

    def next_hour(self):
        self.now += H1

    def events(self, uid="admin", acc=ACC):
        return [n["events"] for n in reversed(self.notices(uid, acc))]


@pytest.fixture
def h(tmp_path, monkeypatch, shared_deno_dir):  # noqa: F811
    x = Entered(tmp_path, monkeypatch, shared_deno_dir)
    x.path = {}
    x.prefs["admin"] = {"formation_alarm_rows": FAV_ROWS, "formation_alarm": alarm(**MINE)}
    yield x
    x.svc.close()


def test_tp1_then_tp2_are_one_notice_each_with_the_price(h):
    mark(record())
    h.run()
    assert h.events() == []
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    h.run()
    assert h.events() == [["myTp1"]]
    assert h.notices()[0]["trade"] == {"entry": 1.1, "target": 1.12}
    assert h.notices()[0]["channels"] == {"system": True, "sound": False, "telegram": False}
    h.candle(6, 1.141, 1.12, 1.14)
    h.next_hour()
    h.run()
    h.next_hour()
    h.run()
    assert h.events() == [["myTp1"], ["myTp2"]]


def test_a_running_candle_reports_the_touched_target_but_not_a_stop_by_close(h):
    h.now = ENTRY + 5 * H1 + 5  # Stundenbeginn: die drei nächsten M15-Abschnitte liegen in derselben H1-Kerze
    mark(record())
    h.run()
    hour = (h.now // H1) * H1
    n = int((hour - ENTRY) // H1)
    h.candle(n, 1.101, 1.085, 1.086)  # laufende Kerze steht jenseits des Stops, ist aber offen
    h.next_slot()
    h.run()
    assert h.events() == []
    h.candle(n, 1.121, 1.085, 1.11)  # dieselbe Kerze berührt TP1
    h.next_slot()
    h.run()
    assert h.events() == [["myTp1"]]


def test_stop_is_one_notice_with_the_stop_price_and_breakeven_is_silent(h):
    mark(record())
    h.run()
    h.candle(5, 1.1, 1.085, 1.086)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    h.next_hour()
    h.run()
    assert h.events() == [["myStop"]]
    assert h.notices()[0]["trade"] == {"entry": 1.1, "stop": 1.09, "stopState": "closedBeyond"}


def test_a_close_at_entry_after_tp1_sends_nothing_more(h):
    mark(record())
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.candle(6, 1.12, 1.095, 1.096)
    h.now = ENTRY + 7 * H1 + 5
    h.run()
    h.next_hour()
    h.run()
    assert h.events() == [["myTp1"]]


def test_a_single_target_is_tp1(h):
    mark(record(tp2=None))
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == [["myTp1"]]


def test_first_look_and_choices_that_were_off_are_never_reported_later(h):
    h.prefs["admin"]["formation_alarm"] = alarm()
    mark(record())
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == []
    h.prefs["admin"]["formation_alarm"] = alarm(**MINE)
    h.next_hour()
    h.run()
    assert h.events() == []  # TP1 fiel, als die Spalte aus war
    h.candle(8, 1.141, 1.12, 1.14)
    h.now = ENTRY + 9 * H1 + 5
    h.run()
    assert h.events() == [["myTp2"]]


def test_only_the_chosen_columns(h):
    h.prefs["admin"]["formation_alarm"] = alarm(myStop=True)
    mark(record())
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == []


def test_a_restart_does_not_repeat_and_catches_up(h):
    mark(record())
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run(h.new_worker())
    h.run(h.new_worker())
    assert h.events() == [["myTp1"]]


def test_the_browser_wrote_the_end_first_and_the_notice_still_comes(h):
    trade = record()
    mark(trade)
    h.run()
    h.candle(5, 1.1, 1.085, 1.086)
    h.now = ENTRY + 6 * H1 + 5
    marks.apply_status("admin", [{"key": trade["key"], "status": "stopped", "big_open": False, "reentry_open": False, "checked_to": ENTRY + 6 * H1, "end_time": ENTRY + 5 * H1}])
    h.run()
    assert h.events() == [["myStop"]]


def test_the_worker_never_writes_the_status_of_the_mark(h):
    mark(record())
    h.run()
    h.candle(5, 1.1, 1.085, 1.086)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert marks.list_marks("admin")[0]["trade"]["status"] == "open"  # 1216-A9.5: das Ende schreibt nur der Browser (offene MT5-Position)


@pytest.mark.parametrize("how", ["exit", "delete", "declined"])
def test_a_trade_that_is_no_longer_mine_is_silent(h, how):
    trade = record()
    mark(trade)
    h.run()
    if how == "exit":
        marks.exit_trade("admin", trade["key"], 1.105, ENTRY + 2 * H1, None)
    elif how == "delete":
        marks.delete("admin", trade["key"])
    else:
        marks.upsert("admin", {"kind": "trade", "state": "declined", "source": "card", "marked_at": ENTRY, "order_key": None, "trade": trade})
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == []


def test_a_product_without_a_row_uses_the_favorites_row_and_timeframes_do_not_silence_it(h):
    h.traded = {"GBPUSD"}
    h.prefs["admin"]["formation_alarm"] = {**alarm(**MINE), "tfs": {"M15": True, "H1": False, "H4": True, "D1": True}, "forms": []}
    mark(record("GBPUSD"))
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == [["myTp1"]]


def test_an_own_row_that_is_off_wins_over_the_favorites_row(h):
    h.prefs["admin"]["formation_alarm_rows"] = {ACC: {"fav": True, "rows": {"EURUSD": 0}}}
    mark(record())
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == []


def test_main_switch_off_is_silent_and_on_again_does_not_catch_up(h):
    mark(record())
    h.run()
    h.prefs["admin"]["formation_alarm"]["active"] = False
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    h.prefs["admin"]["formation_alarm"]["active"] = True
    h.next_hour()
    h.run()
    assert h.events() == []


def test_unreadable_candles_delay_the_notice(h):
    mark(record())
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.fail = True
    h.run()
    assert h.events() == []
    h.fail = False
    h.now += 150
    h.run()
    assert h.events() == [["myTp1"]]


def test_candles_are_read_once_per_quarter_hour(h):
    mark(record())
    h.run()
    base = h.calls
    for _ in range(3):
        h.now += 30
        h.run()
    assert h.calls == base


def test_marks_belong_to_their_user(h):
    h.prefs[USER] = {"formation_alarm_rows": {ACC2: {"fav": True}}, "formation_alarm": alarm(**MINE)}
    mark(record(), USER)
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == [] and h.events(USER, ACC2) == [["myTp1"]]


@pytest.mark.parametrize("mine", [True, False])
def test_both_stop_columns_give_one_notice_for_my_trade(h, mine):
    """1222-A3.2: „Stop“ (Aşamalar) und „Stop“ (İşlemdekiler) sind an: mein Handel meldet einmal, ein fremder über die Stufe."""
    h.prefs["admin"]["formation_alarm"] = alarm(stop=True, **MINE)
    if mine:
        mark(record(form="ABCD"))
    base = hit("ABCD", "H1", "valid", ["A", "B", "C", "D"])

    def traded(kind):
        return {**base, "candidate": {**base["candidate"], "trade": {"entry": 1.1, "entryIdx": 3, "stop": 1.09, "status": {"kind": kind, "stopNow": 1.09, "entryTime": ENTRY}}}}

    h.hits = [traded("open")]
    h.run()
    h.candle(5, 1.1, 1.085, 1.086)
    h.now = ENTRY + 6 * H1 + 5
    h.hits = [traded("stopped")]
    h.run()
    assert h.events() == ([["myStop"]] if mine else [["stop"]])


def _stage_sees_the_stop_later(h):
    """İki Stop sütunu açık: işlem kontrolü Stop'u bildirir, taramanın aşaması aynı Stop'u ancak sonraki turda görür."""
    h.prefs["admin"]["formation_alarm"] = alarm(stop=True, **MINE)
    mark(record(form="ABCD"))
    base = hit("ABCD", "H1", "valid", ["A", "B", "C", "D"])

    def traded(kind):
        return {**base, "candidate": {**base["candidate"], "trade": {"entry": 1.1, "entryIdx": 3, "stop": 1.09, "status": {"kind": kind, "stopNow": 1.09, "entryTime": ENTRY}}}}

    h.hits = [traded("open")]
    h.run()
    h.candle(5, 1.1, 1.085, 1.086)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == [["myStop"]]
    h.next_slot()
    h.hits = [traded("stopped")]


def test_an_error_after_the_stop_was_sent_does_not_send_it_again(h):
    """Denetim 61 (1227-A3.61): sonraki turda `enteredPlan` hata verirse aşama aynı Stop'u ikinci kez bildirmez."""
    _stage_sees_the_stop_later(h)
    real = h.svc.call

    def call(cmd, **fields):
        if cmd == "enteredPlan":
            raise RuntimeError("scan service down")
        return real(cmd, **fields)

    h.svc.call = call
    h.run()
    assert h.events() == [["myStop"]]


def test_a_restart_after_the_stop_was_sent_does_not_send_it_again(h):
    _stage_sees_the_stop_later(h)
    h.worker = h.new_worker()
    h.run()
    assert h.events() == [["myStop"]]


def test_an_error_right_after_the_delivery_does_not_lose_the_sent_mark(h, monkeypatch):
    """İşaret bildirimle aynı işlemde yazılır: teslimden sonraki adım hata verse de kalır."""
    from src.utils import formation_alarm

    def boom(*_a):
        raise RuntimeError("push broke")

    monkeypatch.setattr(formation_alarm, "_push_notices", boom)
    _stage_sees_the_stop_later(h)
    h.worker = h.new_worker()
    h.run()
    assert h.events() == [["myStop"]]


@pytest.mark.parametrize("how", ["exit", "delete"])
def test_a_trade_that_left_the_plan_does_not_block_the_other_trades(h, how):
    """Stop'unu "İşlemdekiler"in bildireceği bir işlem plandan düşünce aynı kullanıcının öteki işlemi yine kontrol edilir."""
    left, stays = record(), record(form="ABCD")
    mark(left)
    mark(stays)
    h.run()
    assert ("admin", left["key"]) in h.worker._entered_stop
    if how == "exit":
        marks.exit_trade("admin", left["key"], 1.105, ENTRY + 2 * H1, None)
    else:
        marks.delete("admin", left["key"])
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == [["myTp1"]]
    assert ("admin", left["key"]) not in h.worker._entered_stop


def test_memory_of_finished_marks_is_removed(h):
    trade = record()
    mark(trade)
    h.run()
    assert trade["key"] in db.get_entered_memory("admin")
    marks.delete("admin", trade["key"])
    h.run()
    assert db.get_entered_memory("admin") == {}


def test_a_gap_after_the_entry_waits_instead_of_guessing(h):
    """Fehlen Kerzen nach dem Einstieg (Terminal lädt noch), könnte dort der Stop liegen: keine Meldung, bis sie da sind."""
    mark(record())
    h.run()
    real, holes = h.get_rates, [{"from": ENTRY + 5 * H1, "to": ENTRY + 6 * H1, "reason": "syncing"}]
    h.candle(6, 1.121, 1.1, 1.12)
    h.now = ENTRY + 7 * H1 + 5
    h.worker._get_rates = lambda *a, **k: {**real(*a, **k), "missing": holes if a[2] == "H1" else []}
    h.run()
    assert h.events() == []
    h.worker._get_rates = real
    h.now += 30
    h.run()
    assert h.events() == [["myTp1"]]


@pytest.mark.parametrize("hidden,later,event", [((1.1, 1.085, 1.086), (1.121, 1.1, 1.12), "myStop"), ((1.121, 1.1, 1.12), (1.1, 1.085, 1.086), "myTp1")])
def test_nothing_is_reported_from_beyond_a_permanent_gap(h, hidden, later, event):
    """1227-A3.40: `unavailable` ist keine Wartezeit für den Worker; der Dienst rechnet trotzdem nur bis zum Beginn der Lücke. Kommen die Kerzen, meldet er einmal, was wirklich war."""
    mark(record())
    h.run()
    real, hole = h.get_rates, ENTRY + 5 * H1
    h.candle(5, *hidden)
    h.candle(6, *later)

    def rates(account, symbol, tf, *args, **kw):
        page = real(account, symbol, tf, *args, **kw)
        if tf != "H1":
            return page
        keep = [i for i, t in enumerate(page["t"]) if t != hole]
        return {**page, **{k: [page[k][i] for i in keep] for k in "tohlcs"}, "missing": [{"from": hole, "to": hole + H1, "reason": "unavailable"}]}

    h.worker._get_rates = rates
    h.now = ENTRY + 7 * H1 + 5
    h.run()
    h.next_hour()
    h.run()
    assert h.events() == []
    h.worker._get_rates = real
    h.next_hour()
    h.run()
    h.next_hour()
    h.run()
    assert h.events() == [[event]]


def test_an_account_that_was_taken_away_is_not_read(h):
    h.prefs[USER] = {"formation_alarm_rows": {ACC: {"fav": True}}, "formation_alarm": alarm(**MINE)}  # ACC gehört dem Administrator
    mark(record(), USER)
    h.run()
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events(USER, ACC) == [] and db.get_entered_memory(USER) == {}


def test_telegram_gets_the_text_of_the_trade(h, monkeypatch):
    from src.utils import telegram_db, telegram_bot

    monkeypatch.setattr(telegram_bot, "configured", lambda: True)
    got = []
    monkeypatch.setattr(telegram_db, "enqueue_notices", lambda conn, uid, ids, notices, *a: got.extend(notices))
    h.prefs["admin"]["formation_alarm"] = {**alarm(**MINE), "telegram": True}
    mark(record())
    h.run()
    h.candle(5, 1.1, 1.085, 1.086)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert [n["events"] for n in got] == [["myStop"]]
    text = h.svc.call("format", kind="notice", locale="tr", notice=got[0], trade=got[0]["trade"])["text"]
    assert text.splitlines()[0] == "İşlemin stop oldu: EURUSD" and "Stop: 1.09" in text


def test_a_symbol_the_first_account_does_not_know_is_read_from_the_next_one(h):
    """Der Broker des ersten Kontos nennt das Produkt anders: das zweite Konto prüft den Handel. Ein anderer Fehler wartet."""
    h.prefs["admin"]["formation_alarm_rows"] = {ACC: {"fav": True}, ACC2: {"fav": True}}
    real, detail = h.get_rates, ["[RATES] timeout"]
    first = []

    def rates(account, symbol, tf, a, b, *args, **kw):
        out = real(account, symbol, tf, a, b, *args, **kw)
        first.append(account["id"]) if not first else None
        if account["id"] != first[0]:
            return out
        return {**out, **{k: [] for k in "tohlcs"}, "missing": [{"from": a, "to": b, "reason": "error", "detail": detail[0]}]}

    h.worker._get_rates = rates
    mark(record())
    h.run()
    assert db.get_entered_memory("admin") == {}
    detail[0] = "[SYMBOL] EURUSD bu hesapta bulunamadı."
    h.now += 30
    h.run()
    assert list(db.get_entered_memory("admin").values()) == [{"events": [], "final": False}]


def linked(monkeypatch, trade, acc=ACC):
    monkeypatch.setattr(marks, "list_links", lambda uid, ids: [{"key": trade["key"], "account_id": acc, "declined": False}])


@pytest.mark.parametrize("price, events", [(1.0899, [["myStop"]]), (1.12, [["myTp1"]]), (1.1401, [["myTp1", "myTp2"]]), (1.105, [])])
def test_a_position_closed_in_mt5_still_reports_what_it_reached(h, monkeypatch, price, events):
    """Der Browser schreibt die Schließung vor der nächsten Prüfung des Workers: Ziel und Stop kommen trotzdem, einmal; ein Schließen dazwischen ist still."""
    trade = record()
    linked(monkeypatch, trade)
    mark(trade)
    h.run()
    marks.exit_trade("admin", trade["key"], price, int(h.now) + 10, None)
    h.now += 30
    h.run()
    h.run()
    assert h.events() == events
    if price < 1.1:
        assert h.notices()[0]["trade"] == {"entry": 1.1, "stop": price}
    h.candle(5, 1.15, 1.07, 1.075)  # was danach kommt, gehört dem Nutzer nicht mehr
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events() == events


def test_an_account_that_stays_unreadable_hands_over_to_the_next_one(h):
    h.prefs["admin"] = {"formation_alarm_rows": {ACC: {"fav": True}, ACC2: {"fav": True}}, "formation_alarm": alarm(stop=True, **MINE)}
    mark(record())
    h.run()
    assert len(h.worker._entered_stop) == 1
    real, bad = h.get_rates, min(ACC, ACC2)

    def rates(account, symbol, tf, *args, **kw):
        if account["id"] == bad and tf == "H1":
            raise RuntimeError("terminal down")
        return real(account, symbol, tf, *args, **kw)

    h.worker._get_rates = rates
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.run()
    assert h.events("admin", ACC) == h.events("admin", ACC2) == []
    h.now += 1800
    h.run()
    assert h.events("admin", ACC2 if bad == ACC else ACC) == [["myTp1"]] and len(h.worker._entered_stop) == 1


def test_a_trade_that_cannot_be_read_leaves_the_stop_to_the_stage(h):
    mark(record())
    h.run()
    assert len(h.worker._entered_stop) == 1
    h.fail = True
    h.now += 900
    h.run()
    assert len(h.worker._entered_stop) == 1  # ein Aussetzer: der eigene Stop kommt nach
    h.now += 1800
    h.run()
    assert h.worker._entered_stop == set()


def test_raw_candles_without_the_rollover_data_wait(h):
    mark(record())
    h.run()
    real = h.get_rates
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5
    h.worker._get_rates = lambda *a, **k: {**real(*a, **k), "clean_missing": [{"from": ENTRY + 5 * H1, "to": ENTRY + 6 * H1, "reason": "syncing"}] if a[2] == "H1" else []}
    h.run()
    assert h.events() == []


# --- 1222-A6.2: ein markierter Emir füllt sich, während die Seite zu ist

ORDER_KEY = "LIB|H1|EURUSD|buy|A:1000@1|B:1900@2"
RUN = {"entryTime": ENTRY, "side": "buy", "entry": 1.1, "stop": 1.09, "emergencyStop": 1.08, "fixed": {"tp1": 1.12, "tp2": 1.14}}


def order(symbol="EURUSD", price=1.1, uid="admin"):
    return marks.upsert(uid, {"kind": "order", "state": "entered", "source": "card", "marked_at": ENTRY, "order_key": ORDER_KEY.replace("EURUSD", symbol),
                              "symbol": symbol, "form": "LIB", "tf": "H1", "side": "buy", "order_price": price})



def order_hit(h, filled, kind="open", entry=1.1):
    """Treffer vor dem Einstieg (`filled` False) oder danach; der Schlüssel des Emirs kommt aus denselben Punkten."""
    base = hit("LIB", "H1", "valid", ["A", "B"])
    status = {"kind": kind, "stopNow": 1.09, "entryTime": ENTRY, "run": {**RUN, "entry": entry}} if filled else {"kind": "waiting"}
    trade = {"entry": entry, "stop": 1.09, "tp1": 1.12, "tp2": 1.14, "status": status, **({"entryIdx": 3} if filled else {})}
    h.hits = [{**base, "candidate": {**base["candidate"], "trade": trade}}]


def reach_tp1(h):
    h.candle(5, 1.121, 1.1, 1.12)
    h.now = ENTRY + 6 * H1 + 5


def test_an_order_that_fills_while_the_page_is_closed_reports_like_a_trade(h):
    order()
    order_hit(h, False)
    h.run()
    order_hit(h, True)
    h.next_slot()
    h.run()
    h.run()
    assert h.events() == []
    reach_tp1(h)
    h.run()
    h.run(h.new_worker())
    assert h.events() == [["myTp1"]]
    assert h.notices()[0]["trade"] == {"entry": 1.1, "target": 1.12}
    left = marks.list_marks("admin")
    assert [m["kind"] for m in left] == ["order"]  # der Worker schreibt das Kennzeichen nicht


def test_fill_and_target_between_two_scans_are_not_lost(h):
    order()
    order_hit(h, False)
    h.run()
    order_hit(h, True, "tp1")
    reach_tp1(h)
    h.run()
    h.run()
    assert h.events() == [["myTp1"]]


def test_an_order_first_seen_filled_starts_silent(h):
    order()
    order_hit(h, True)
    reach_tp1(h)
    h.run()
    h.run()
    assert h.events() == []


def test_the_browser_takes_over_the_fill_without_a_second_notice(h):
    order()
    order_hit(h, False)
    h.run()
    order_hit(h, True)
    reach_tp1(h)
    h.run()
    h.run()
    assert h.events() == [["myTp1"]]
    marks.fill("admin", ORDER_KEY, record(), ENTRY + H1)
    h.next_hour()
    h.run()
    h.run()
    assert h.events() == [["myTp1"]]
    assert db.get_entered_orders("admin") == {}


@pytest.mark.parametrize("how", ["delete", "price", "declined"])
def test_an_order_that_is_no_longer_mine_is_silent(h, how):
    order()
    order_hit(h, False)
    h.run()
    order_hit(h, True)
    h.next_slot()
    h.run()
    h.run()
    if how == "delete":
        marks.delete("admin", ORDER_KEY)
    elif how == "price":
        marks.set_order_price("admin", ORDER_KEY, 1.095)
    else:
        marks.upsert("admin", {"kind": "trade", "state": "declined", "source": "card", "marked_at": ENTRY, "order_key": None, "trade": record()})
    reach_tp1(h)
    h.run()
    h.run()
    assert h.events() == []


def test_an_entry_at_another_price_is_not_my_order(h):
    order(price=1.095)
    order_hit(h, False)
    h.run()
    order_hit(h, True)
    reach_tp1(h)
    h.run()
    h.run()
    assert h.events() == []


def test_an_order_on_a_product_without_a_row_is_searched_and_stays_out_of_the_stages(h):
    h.traded = {"GBPUSD"}
    h.prefs["admin"]["formation_alarm"] = {**alarm(**MINE), "events": {"valid": True, "target": True, "stop": True, **MINE}}
    order("GBPUSD")
    order_hit(h, False)
    h.run()
    calls = h.scan_calls
    h.now += 30
    h.run()
    assert h.scan_calls == calls  # einmal je M15-Abschnitt
    order_hit(h, True)
    h.next_slot()
    h.run()
    reach_tp1(h)
    h.run()
    h.run()
    assert [n["events"] for n in h.notices() if n["symbol"] == "GBPUSD"] == [["myTp1"]]


def test_without_a_chosen_column_no_extra_product_is_searched(h):
    h.prefs["admin"]["formation_alarm"] = alarm()
    h.run()
    base = h.scan_calls
    order("GBPUSD")
    order_hit(h, False)
    h.next_slot()
    h.run()
    assert h.scan_calls == base + 1 and db.get_entered_orders("admin") == {}


def test_an_unknown_product_of_an_order_is_no_outage_and_the_next_account_searches(h):
    h.traded = {"GBPUSD"}
    h.favorites = {ACC: [], ACC2: []}
    h.accounts[1]["owner"] = "admin"
    h.accounts_path.write_text(__import__("json").dumps(h.accounts), encoding="utf-8")
    h.prefs["admin"]["formation_alarm_rows"] = {ACC: {"fav": True}, ACC2: {"fav": True}}
    real = h.get_rates

    def rates(account, symbol, tf, a, b, *args, **kw):
        out = real(account, symbol, tf, a, b, *args, **kw)
        return {**out, **{k: [] for k in "tohlcs"}, "missing": [{"from": a, "to": b, "reason": "error", "detail": "[SYMBOL] ?"}]} if account["id"] == ACC else out

    h.worker._get_rates = rates
    order("GBPUSD")
    order_hit(h, False)
    h.run()
    h.now += 30
    h.run()
    assert list(db.get_entered_orders("admin").values()) == [None]
    for _ in range(4):
        h.next_slot()
        h.run()
    assert db.get_outage("admin", ACC)["failures"] == 0


def test_a_failed_order_check_does_not_stop_the_stages(h):
    h.prefs["admin"]["formation_alarm"] = {**alarm(**MINE), "events": {"valid": True, "target": False, **MINE}}
    order()
    real = h.svc.call

    def call(cmd, **fields):
        if cmd == "orderFills":
            raise RuntimeError("boom")
        return real(cmd, **fields)

    h.svc.call = call
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.next_slot()
    h.run()
    assert h.events() == [["valid"]]


def test_a_new_order_is_searched_at_once_and_only_once_in_the_running_quarter(h):
    """Das Produkt ist in diesem Abschnitt schon durchsucht: der neue Emir wird trotzdem sofort gesucht, sonst wäre seine Füllung bis zum nächsten Abschnitt ein stilles erstes Sehen."""
    order_hit(h, False)
    h.run()
    order()
    calls = h.scan_calls
    for _ in range(3):
        h.now += 30
        h.run()
    assert h.scan_calls == calls + 1 and db.get_entered_orders("admin") == {ORDER_KEY: None}
    marks.set_order_price("admin", ORDER_KEY, 1.095)
    h.now += 30
    h.run()
    assert h.scan_calls == calls + 1  # der wartende Emir ist schon bekannt


def test_an_order_whose_formation_is_not_shown_is_not_searched_again_every_turn(h):
    h.run()
    order()
    calls = h.scan_calls
    for _ in range(3):
        h.now += 30
        h.run()
    assert h.scan_calls == calls + 1


@pytest.mark.parametrize("ended", [False, True])
def test_the_browser_writes_the_fill_before_the_worker_and_the_target_still_comes(h, ended):
    order()
    order_hit(h, False)
    h.run()
    trade = record()
    marks.fill("admin", ORDER_KEY, trade, ENTRY + H1)
    if ended:
        h.candle(5, 1.1, 1.085, 1.086)
        h.now = ENTRY + 6 * H1 + 5
        marks.apply_status("admin", [{"key": trade["key"], "status": "stopped", "big_open": False, "reentry_open": False, "checked_to": ENTRY + 6 * H1, "end_time": ENTRY + 5 * H1}])
    else:
        reach_tp1(h)
    h.run()
    h.run()
    assert h.events() == ([["myStop"]] if ended else [["myTp1"]])


def test_an_order_is_searched_with_the_candles_of_every_broker(h):
    """Der Schlüssel des Emirs trägt die Preise der Punkte: nur die Kerzen seines Brokers zeigen ihn."""
    h.traded = {"GBPUSD"}
    h.favorites = {ACC: [], ACC2: []}
    h.accounts[1].update(owner="admin", server="Other")
    h.accounts_path.write_text(__import__("json").dumps(h.accounts), encoding="utf-8")
    h.prefs["admin"]["formation_alarm_rows"] = {ACC: {"fav": True}, ACC2: {"fav": True}}
    seen = []
    real = h.get_rates

    def rates(account, symbol, *args, **kw):
        seen.append((account["id"], symbol))
        return real(account, symbol, *args, **kw)

    h.worker._get_rates = rates
    order("GBPUSD")
    h.run()
    assert {(ACC, "GBPUSD"), (ACC2, "GBPUSD")} <= set(seen)


@pytest.mark.parametrize("how", ["switch", "column"])
def test_an_order_that_fills_while_the_alarm_is_off_is_not_reported_later(h, how):
    order()
    order_hit(h, False)
    h.run()
    assert db.get_entered_orders("admin") == {ORDER_KEY: None}
    on = h.prefs["admin"]["formation_alarm"]
    h.prefs["admin"]["formation_alarm"] = {**on, "active": False} if how == "switch" else alarm()
    h.next_slot()
    h.run()
    assert db.get_entered_orders("admin") == {}
    h.prefs["admin"]["formation_alarm"] = on
    order_hit(h, True)
    reach_tp1(h)
    h.run()
    h.run()
    assert h.events() == []


def test_a_fill_seen_before_the_alarm_was_off_is_silent_when_the_browser_takes_over(h):
    order()
    order_hit(h, False)
    h.run()
    order_hit(h, True)
    h.next_slot()
    h.run()
    h.prefs["admin"]["formation_alarm"]["active"] = False
    h.run()
    h.prefs["admin"]["formation_alarm"]["active"] = True
    marks.fill("admin", ORDER_KEY, record(), ENTRY + H1)
    reach_tp1(h)
    h.run()
    h.run()
    assert h.events() == []
