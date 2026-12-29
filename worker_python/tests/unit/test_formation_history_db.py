"""FRM-54: Formasyon geçmiş kaydı: Upsert-Regeln, Cursor (Grenzen, Lücke), Aufbewahrung, Mengenlimit."""
import time

import pytest

from src.utils import formation_history_db as db

pytestmark = pytest.mark.feature("FRM-54")

ACC = "1001"
SET = "welle382/1/0.5/1/12/26/close/14/mult/2.618|e1"
SETTINGS = {"rule": "welle382", "minSize": 1, "entryRule": True}
T0 = 1_760_000_000  # MT5 saniyesi


@pytest.fixture(autouse=True)
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "get_formation_history_db_path", lambda: str(tmp_path / "formation_history.sqlite"))
    monkeypatch.setattr(db, "_last_purge", 0.0)


def trade(key="BUT|H4|EURUSD|buy|1|1.1", **kw):
    t = {
        "key": key, "symbol": "EURUSD", "form": "BUT", "tf": "H4", "side": "buy", "rule_version": 1,
        "points": {"X": {"time": T0, "price": 1.0}}, "entry": 1.1, "stop": 1.0, "tp1": 1.2, "tp2": 1.3, "tp_big": None,
        "run": None, "entry_time": T0 + 100, "valid_at": T0 + 200, "status": "open", "big_open": False, "end_time": None,
        "stop_by": None, "result_r": None, "partial": False, "checked_to": T0 + 300,
    }
    t.update(kw)
    return t


def push(trades=(), *, versions=None, a=T0, b=T0 + 1000, complete=None, set_key=SET, symbol="EURUSD"):
    return db.sync(ACC, set_key=set_key, settings=SETTINGS, symbol=symbol, versions=versions or {"BUT": 1},
                   scanned_from=a, scanned_to=b, complete_to=b if complete is None else complete, trades=list(trades))


def stored(key="BUT|H4|EURUSD|buy|1|1.1"):
    return next(t for t in db.list_trades(ACC, SET)["trades"] if t["key"] == key)


@pytest.mark.parametrize("status,big,expected", [
    ("open", False, False), ("tp1", False, False), ("stopped", False, True), ("breakeven", False, True),
    ("tp123", False, True), ("tp12", False, True), ("tp12", True, False), ("target", False, True),
])
def test_is_ended_table(status, big, expected):  # 1202-A3.1
    assert db.is_ended(status, big) is expected


@pytest.mark.parametrize("status,reentry,expected", [("tp12", True, False), ("tp12", False, True), ("stopped", True, True), ("tp1", True, False)])
def test_open_reentry_window_keeps_tp12_current(status, reentry, expected):  # 1202-A3.1 (1114-A4.4)
    assert db.is_ended(status, False, reentry) is expected


def test_reentry_window_closing_ends_the_trade():
    push([trade(status="tp12", reentry_open=True)])
    assert stored()["ended"] is False and stored()["reentry_open"] is True
    push([trade(status="tp12", reentry_open=False, end_time=T0 + 700, checked_to=T0 + 700)])
    assert stored()["ended"] is True and stored()["end_time"] == T0 + 700


def test_same_write_twice_is_one_row():
    push([trade()])
    push([trade()])
    assert db.list_trades(ACC, SET)["total"] == 1


def test_status_only_moves_forward():
    push([trade(status="tp1", checked_to=T0 + 400)])
    push([trade(status="open", checked_to=T0 + 900)])  # eski/yarışan istemci geri götüremez
    assert stored()["status"] == "tp1"
    push([trade(status="stopped", end_time=T0 + 500, stop_by="close", result_r=-1.0, checked_to=T0 + 500)])
    assert stored()["status"] == "stopped" and stored()["ended"] is True
    push([trade(status="tp1", checked_to=T0 + 999)])
    assert stored()["status"] == "stopped"


def test_single_target_hit_is_ended_and_final():  # 1203-P1.1: tek hedef alındı = bitti
    push([trade(status="open", tp2=None)])
    push([trade(status="target", tp2=None, end_time=T0 + 600, result_r=2.0, checked_to=T0 + 600)])
    got = stored()
    assert got["status"] == "target" and got["ended"] is True and got["end_time"] == T0 + 600 and got["result_r"] == 2.0
    push([trade(status="open", tp2=None, checked_to=T0 + 900)])  # bitmiş işlem geri dönmez
    assert stored()["status"] == "target"


def test_tp12_with_open_big_target_is_not_ended_then_ends():
    push([trade(status="tp12", big_open=True)])
    assert stored()["ended"] is False
    push([trade(status="tp123", end_time=T0 + 900, result_r=2.0, checked_to=T0 + 900)])
    assert stored()["ended"] is True and stored()["end_time"] == T0 + 900


def test_higher_rule_version_replaces_lower_is_ignored():
    push([trade(status="stopped", end_time=T0 + 500, checked_to=T0 + 500)])
    push([trade(rule_version=2, status="open", checked_to=T0 + 600)], versions={"BUT": 2})
    assert stored()["rule_version"] == 2 and stored()["status"] == "open"
    push([trade(rule_version=1, status="stopped", end_time=T0 + 500)], versions={"BUT": 1})
    assert stored()["rule_version"] == 2 and stored()["status"] == "open"


def test_ended_filter_and_pagination_order():
    push([trade(f"k{i}", status="stopped", end_time=T0 + 1000 + i, entry_time=T0 + i) for i in range(5)] + [trade("open1")])
    page = db.list_trades(ACC, SET, ended=True, limit=2)
    assert page["total"] == 5 and [t["key"] for t in page["trades"]] == ["k4", "k3"] and page["next_offset"] == 2
    last = db.list_trades(ACC, SET, ended=True, limit=2, offset=4)
    assert [t["key"] for t in last["trades"]] == ["k0"] and last["next_offset"] is None
    window = db.list_trades(ACC, SET, ended=True, from_=T0 + 1001, to=T0 + 1003)
    assert sorted(t["key"] for t in window["trades"]) == ["k1", "k2"]


def test_sets_are_separate_and_listed():
    other = SET + "x"
    push([trade()])
    push([trade(), trade("k2")], set_key=other)
    assert db.list_trades(ACC, SET)["total"] == 1 and db.list_trades(ACC, other)["total"] == 2
    sets = {s["set_key"]: s for s in db.list_sets(ACC)}
    assert sets[SET]["trade_count"] == 1 and sets[other]["trade_count"] == 2
    assert sets[SET]["settings"] == SETTINGS and sets[SET]["oldest_scanned_to"] == T0 + 1000
    assert db.list_sets("2002") == []


def test_account_is_separate():
    push([trade()])
    assert db.list_trades("2002", SET)["total"] == 0


def test_cursor_advances_only_to_complete_to():
    push(a=T0, b=T0 + 1000, complete=T0 + 600)
    cur = db.list_trades(ACC, SET)["cursors"][0]
    assert (cur["scanned_to"], cur["partial_from"]) == (T0 + 600, T0 + 600)
    push(a=T0 + 600, b=T0 + 2000)  # boşluk kapandı
    cur = db.list_trades(ACC, SET)["cursors"][0]
    assert (cur["scanned_from"], cur["scanned_to"], cur["partial_from"]) == (T0, T0 + 2000, None)


def test_cursor_gap_is_rejected_and_nothing_is_written():
    push(a=T0, b=T0 + 1000)
    with pytest.raises(db.CursorGapError):
        push([trade("late")], a=T0 + 5000, b=T0 + 6000)
    assert db.list_trades(ACC, SET)["total"] == 0
    assert db.list_trades(ACC, SET)["cursors"][0]["scanned_to"] == T0 + 1000


@pytest.mark.feature("BKT-37")
def test_backward_chunk_adjacent_overlapping_and_gap():  # 1208-B1 adım 4: geriye tarama
    push(a=T0 + 5000, b=T0 + 6000)
    push([trade("adjacent", entry_time=T0 + 4500, valid_at=T0 + 4600, checked_to=T0 + 6000)], a=T0 + 4000, b=T0 + 5000)  # bitişik
    cur = db.list_trades(ACC, SET)["cursors"][0]
    assert (cur["scanned_from"], cur["scanned_to"]) == (T0 + 4000, T0 + 6000)
    push(a=T0 + 3500, b=T0 + 4200)  # üst üste biner
    assert db.list_trades(ACC, SET)["cursors"][0]["scanned_from"] == T0 + 3500
    with pytest.raises(db.CursorGapError) as err:
        push([trade("hole")], a=T0, b=T0 + 3000)  # 3000 < 3500: arada boşluk kalırdı
    assert (err.value.scanned_from, err.value.scanned_to) == (T0 + 3500, T0 + 6000)
    assert db.list_trades(ACC, SET)["total"] == 1  # hiçbir şey yazılmadı
    assert db.list_trades(ACC, SET)["cursors"][0]["scanned_from"] == T0 + 3500


@pytest.mark.feature("BKT-37")
def test_backward_gap_is_checked_with_scanned_to_not_complete_to():
    push(a=T0 + 5000, b=T0 + 6000)
    # parça kayıtlı başlangıca değiyor (scanned_to = 5000) ama mumları eksik (complete_to = 4200): bitişiktir, `partial_from` işaretler
    push(a=T0 + 4000, b=T0 + 5000, complete=T0 + 4200)
    cur = db.list_trades(ACC, SET)["cursors"][0]
    assert (cur["scanned_from"], cur["scanned_to"], cur["partial_from"]) == (T0 + 4000, T0 + 6000, T0 + 4200)


@pytest.mark.feature("BKT-37")
def test_backward_leading_empty_packet_at_chunk_end_is_adjacent():
    push(a=T0 + 5000, b=T0 + 6000)
    # öndeki paket: aralık boş, parça sonunda (= kayıtlı başlangıç); son paket aralığı taşır
    push([trade("lead")], a=T0 + 5000, b=T0 + 5000)
    push([trade("last", entry_time=T0 + 4500, valid_at=T0 + 4600)], a=T0 + 4000, b=T0 + 5000)
    cur = db.list_trades(ACC, SET)["cursors"][0]
    assert (cur["scanned_from"], cur["scanned_to"]) == (T0 + 4000, T0 + 6000)
    assert db.list_trades(ACC, SET)["total"] == 2


@pytest.mark.feature("BKT-37")
def test_forward_leading_empty_packets_of_an_old_client_still_pass():
    # eski ön yüz (ileri tarama): öndeki paketler scanned_from = scanned_to = kayıtlı son; son paket ileriye uzatır
    push(a=T0, b=T0 + 1000)
    push([trade("lead")], a=T0 + 1000, b=T0 + 1000)
    push([trade("last2", entry_time=T0 + 1100, valid_at=T0 + 1200)], a=T0 + 1000, b=T0 + 2000)
    # ilk taramada `now − 10 gün`: kayıtlı başlangıçtan önce olamaz; eşitse öndeki paket de geçer
    push(a=T0, b=T0)
    cur = db.list_trades(ACC, SET)["cursors"][0]
    assert (cur["scanned_from"], cur["scanned_to"]) == (T0, T0 + 2000)


def test_rule_version_increase_restarts_that_form_only():
    push(versions={"BUT": 1, "GAR": 1}, a=T0, b=T0 + 1000)
    push(versions={"BUT": 2, "GAR": 1}, a=T0 + 900, b=T0 + 2000)
    cursors = {c["form"]: c for c in db.list_trades(ACC, SET)["cursors"]}
    assert (cursors["BUT"]["rule_version"], cursors["BUT"]["scanned_from"]) == (2, T0 + 900)
    assert (cursors["GAR"]["scanned_from"], cursors["GAR"]["scanned_to"]) == (T0, T0 + 2000)


def test_stale_client_does_not_move_a_newer_cursor():
    push(versions={"BUT": 2}, a=T0, b=T0 + 1000)
    push(versions={"BUT": 1}, a=T0, b=T0 + 5000)
    assert db.list_trades(ACC, SET)["cursors"][0]["scanned_to"] == T0 + 1000


def test_set_limit(monkeypatch):
    monkeypatch.setattr(db, "MAX_SETS_PER_ACCOUNT", 2)
    push(set_key="a")
    push(set_key="b")
    push(set_key="a")  # var olan küme sınıra takılmaz
    with pytest.raises(db.SetLimitError):
        push(set_key="c")
    assert len(db.list_sets(ACC)) == 2


def test_purge_removes_trades_older_than_two_years_and_unused_sets():
    now = time.time()
    old_end = int(now) - db.RETENTION_SEC - 10
    push([trade("old", status="stopped", end_time=old_end, entry_time=old_end - 100),
          trade("fresh", status="stopped", end_time=int(now) - 100, entry_time=int(now) - 200),
          trade("openold", entry_time=old_end - 50)], a=old_end - 1000, b=int(now))
    db.purge_now(now)
    assert sorted(t["key"] for t in db.list_trades(ACC, SET)["trades"]) == ["fresh"]
    assert len(db.list_sets(ACC)) == 1  # kayıtlı işlemi olan küme kalır


def test_reading_without_a_database_creates_no_file(tmp_path):
    assert db.list_trades(ACC, SET)["trades"] == [] and db.list_sets(ACC) == []
    assert not (tmp_path / "formation_history.sqlite").exists()


@pytest.mark.feature("BKT-37")
def test_partial_marker_survives_forward_scan():  # denetim 1227-A3 bulgu 21
    push(a=T0 + 5000, b=T0 + 6000)
    push(a=T0 + 4000, b=T0 + 5000, complete=T0 + 4200)
    push(a=T0 + 6000, b=T0 + 7000)
    assert db.list_trades(ACC, SET)["cursors"][0]["partial_from"] == T0 + 4200
    push(a=T0 + 4000, b=T0 + 4500)  # boşluğun yalnız bir parçası tarandı
    assert db.list_trades(ACC, SET)["cursors"][0]["partial_from"] == T0 + 4200


@pytest.mark.feature("BKT-37")
def test_partial_marker_drops_when_the_gap_was_scanned():
    push(a=T0 + 5000, b=T0 + 6000)
    push(a=T0 + 4000, b=T0 + 5000, complete=T0 + 4200)
    push(a=T0 + 4000, b=T0 + 6000)  # boşluktan kayıtlı sona kadar eksiksiz
    assert db.list_trades(ACC, SET)["cursors"][0]["partial_from"] is None


@pytest.mark.feature("BKT-37")
def test_partial_marker_stays_for_an_empty_leading_packet():
    push(a=T0, b=T0 + 1000, complete=T0 + 600)
    push(a=T0 + 600, b=T0 + 600)  # ön paket: hiçbir şey taranmadı
    assert db.list_trades(ACC, SET)["cursors"][0]["partial_from"] == T0 + 600
