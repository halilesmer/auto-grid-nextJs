"""FRM-54: Formasyon geçmiş kaydı je Konto: lesen, schreiben (idempotent), Fremdzugriff und Eingabeschutz."""
import copy

import pytest

from tests.api.conftest import account

pytestmark = pytest.mark.feature("FRM-54")

SET = "welle382/1/0.5/1/12/26/close/14/mult/2.618|e1"
T0 = 1_760_000_000


@pytest.fixture
def multi(client, seed_accounts, monkeypatch):
    from src.api import auth, users_store

    admin = "admin-" + "key-for-tests"
    monkeypatch.setattr(auth, "WORKER_API_KEY", admin)
    anna, anna_key = users_store.create_user("Anna")
    _, ben_key = users_store.create_user("Ben")
    seed_accounts(account("1001", owner=anna["id"], mt5_path=""), account("1002", mt5_path=""))
    return {"anna": {"X-API-Key": anna_key}, "ben": {"X-API-Key": ben_key}, "admin": {"X-API-Key": admin}}


def body(**kw):
    trade = {
        "key": "BUT|H4|EURUSD|buy|1|1.1", "symbol": "EURUSD", "form": "BUT", "tf": "H4", "side": "buy", "rule_version": 1,
        "points": {"X": {"time": T0, "price": 1.0}}, "entry": 1.1, "stop": 1.0, "tp1": 1.2, "tp2": 1.3,
        "entry_time": T0 + 100, "valid_at": T0 + 200, "status": "stopped", "end_time": T0 + 500, "stop_by": "close",
        "result_r": -1.0, "checked_to": T0 + 500,
    }
    data = {"set_key": SET, "settings": {"rule": "welle382"}, "symbol": "EURUSD", "versions": {"BUT": 1},
            "scanned_from": T0, "scanned_to": T0 + 1000, "complete_to": T0 + 1000, "trades": [trade]}
    data.update(kw)
    return data


def sync(client, headers, acc="1001", **kw):
    return client.post(f"/api/formation-history/{acc}/sync", json=body(**kw), headers=headers)


def test_empty_write_and_read(client, multi):
    got = client.get(f"/api/formation-history/1001?set={SET}", headers=multi["anna"]).json()
    assert got["trades"] == [] and got["total"] == 0
    assert client.get("/api/formation-history/1001/sets", headers=multi["anna"]).json()["sets"] == []
    res = sync(client, multi["anna"])
    assert res.status_code == 200 and res.json()["cursors"][0]["scanned_to"] == T0 + 1000
    got = client.get(f"/api/formation-history/1001?set={SET}&ended=true", headers=multi["admin"]).json()
    assert got["total"] == 1 and got["trades"][0]["status"] == "stopped" and got["trades"][0]["ended"] is True
    sets = client.get("/api/formation-history/1001/sets", headers=multi["anna"]).json()["sets"]
    assert sets[0]["set_key"] == SET and sets[0]["trade_count"] == 1 and sets[0]["settings"] == {"rule": "welle382"}


def test_single_target_hit_is_written_as_ended(client, multi):  # 1203-P1.1
    trade = {**body()["trades"][0], "status": "target", "tp2": None, "stop_by": None, "result_r": 2.0}
    assert sync(client, multi["anna"], trades=[trade]).status_code == 200
    got = client.get(f"/api/formation-history/1001?set={SET}&ended=true", headers=multi["anna"]).json()
    assert got["total"] == 1 and got["trades"][0]["status"] == "target" and got["trades"][0]["ended"] is True


def test_same_body_twice_is_one_record(client, multi):
    assert sync(client, multi["anna"]).status_code == 200
    assert sync(client, multi["admin"]).status_code == 200
    assert client.get(f"/api/formation-history/1001?set={SET}", headers=multi["anna"]).json()["total"] == 1


def test_foreign_account_is_404_and_no_key_is_401(client, multi):
    for call in (
        lambda h: client.get(f"/api/formation-history/1001?set={SET}", headers=h),
        lambda h: client.get("/api/formation-history/1001/sets", headers=h),
        lambda h: sync(client, h),
    ):
        assert call(multi["ben"]).status_code == 404
    assert client.get(f"/api/formation-history/1001?set={SET}").status_code == 401
    assert client.post("/api/formation-history/1001/sync", json=body()).status_code == 401


def test_admin_sync_for_unknown_account_is_404_and_writes_no_file(client, multi, worker_dir):
    assert sync(client, multi["admin"], acc="9999").status_code == 404
    assert not (worker_dir / "data" / "formation_history.sqlite").exists()
    assert client.get(f"/api/formation-history/9999?set={SET}", headers=multi["admin"]).json()["trades"] == []
    assert not (worker_dir / "data" / "formation_history.sqlite").exists()


def _mut(path, value):
    data = body()
    target = data
    for p in path[:-1]:
        target = target[p]
    target[path[-1]] = value
    return data


@pytest.mark.parametrize("data", [
    _mut(["set_key"], "bad key!"), _mut(["set_key"], ""), _mut(["set_key"], "a" * 201),
    _mut(["symbol"], ""), _mut(["versions"], {}), _mut(["versions"], {"XXX": 1}), _mut(["versions"], {"BUT": 0}),
    _mut(["complete_to"], T0 - 1), _mut(["complete_to"], T0 + 2000), _mut(["scanned_to"], T0 - 1),
    _mut(["trades", 0, "form"], "GAR"),          # form fehlt in versions
    _mut(["trades", 0, "symbol"], "GBPUSD"),     # anderes Symbol als die Anfrage
    _mut(["trades", 0, "status"], "weird"), _mut(["trades", 0, "side"], "long"), _mut(["trades", 0, "tf"], "M5"),
    _mut(["trades", 0, "end_time"], None),       # bitmiş işlem bitiş zamanı ister
    body(trades=[{**body()["trades"][0], "status": "target", "end_time": None}]),  # tek hedef alındı = bitti, bitiş zamanı ister
    _mut(["trades", 0, "end_time"], T0),         # Ende vor Einstieg
    _mut(["trades", 0, "big_open"], True),       # big_open nur mit tp12
    _mut(["trades", 0, "reentry_open"], True),   # reentry_open nur mit tp12
    _mut(["trades", 0, "entry"], "nan"), _mut(["trades", 0, "key"], ""),
    _mut(["trades", 0, "points"], {"x": "y" * 5000}),
    _mut(["settings"], {"x": "y" * 5000}),
    _mut(["trades"], [copy.deepcopy(body()["trades"][0]) for _ in range(501)]),
    {"set_key": SET},
])
def test_invalid_content_is_422(client, multi, data):
    assert client.post("/api/formation-history/1001/sync", json=data, headers=multi["anna"]).status_code == 422


def test_invalid_query_is_422(client, multi):
    for q in ("", "?set=bad key", f"?set={SET}&limit=0", f"?set={SET}&limit=2001", f"?set={SET}&offset=-1"):
        assert client.get(f"/api/formation-history/1001{q}", headers=multi["anna"]).status_code == 422


def test_gap_is_409_and_set_limit_is_409(client, multi, monkeypatch):
    assert sync(client, multi["anna"]).status_code == 200
    res = sync(client, multi["anna"], scanned_from=T0 + 9000, scanned_to=T0 + 9500, complete_to=T0 + 9500)
    assert res.status_code == 409 and res.json()["detail"]["code"] == "gap"
    from src.utils import formation_history_db as db

    monkeypatch.setattr(db, "MAX_SETS_PER_ACCOUNT", 1)
    assert sync(client, multi["anna"], set_key="other").status_code == 409


@pytest.mark.feature("BKT-37")
def test_backward_gap_is_409_with_recorded_start_and_old_forward_packets_pass(client, multi):  # 1208-B1 adım 4
    h = multi["anna"]
    assert sync(client, h, scanned_from=T0 + 5000, scanned_to=T0 + 6000, complete_to=T0 + 6000).status_code == 200
    res = sync(client, h, scanned_from=T0, scanned_to=T0 + 3000, complete_to=T0 + 3000)
    assert res.status_code == 409
    detail = res.json()["detail"]
    assert detail["code"] == "gap" and detail["scanned_from"] == T0 + 5000 and detail["scanned_to"] == T0 + 6000
    # bitişik geriye parça: öndeki boş paket parça sonunda, son paket aralığı taşır
    assert sync(client, h, scanned_from=T0 + 5000, scanned_to=T0 + 5000, complete_to=T0 + 5000).status_code == 200
    assert sync(client, h, scanned_from=T0 + 4000, scanned_to=T0 + 5000, complete_to=T0 + 5000).status_code == 200
    # eski ön yüzün ileri taraması: öndeki boş paketler kayıtlı sonda, ardından uzatan paket
    for a, b in ((T0 + 6000, T0 + 6000), (T0 + 6000, T0 + 7000)):
        assert sync(client, h, scanned_from=a, scanned_to=b, complete_to=b).status_code == 200
    cur = client.get(f"/api/formation-history/1001?set={SET}", headers=h).json()["cursors"][0]
    assert (cur["scanned_from"], cur["scanned_to"]) == (T0 + 4000, T0 + 7000)


def test_pagination(client, multi):
    trades = []
    for i in range(3):
        t = copy.deepcopy(body()["trades"][0])
        t.update(key=f"k{i}", end_time=T0 + 500 + i)
        trades.append(t)
    assert sync(client, multi["anna"], trades=trades).status_code == 200
    first = client.get(f"/api/formation-history/1001?set={SET}&limit=2", headers=multi["anna"]).json()
    assert [t["key"] for t in first["trades"]] == ["k2", "k1"] and first["next_offset"] == 2
    rest = client.get(f"/api/formation-history/1001?set={SET}&limit=2&offset=2", headers=multi["anna"]).json()
    assert [t["key"] for t in rest["trades"]] == ["k0"] and rest["next_offset"] is None
