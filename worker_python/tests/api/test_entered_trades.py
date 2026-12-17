"""FRM-77: "İşleme girdim" işaretleri, kullanıcıya bağlı: okuma, yazma, taşıma (fill), ileri-yalnız durum, silme, temizleme, sınırlar."""
import json

import pytest

from tests.api.conftest import account

pytestmark = pytest.mark.feature("FRM-77")

T0 = 1_760_000_000
ORDER_KEY = "BUT|H4|EURUSD|buy|1@1.0|2@1.1|3@1.05|4@1.08"
TRADE_KEY = "BUT|H4|EURUSD|buy|1760000100|1.1"


@pytest.fixture
def multi(client, seed_accounts, monkeypatch):
    from src.api import auth, users_store

    admin = "admin-" + "key-for-tests"
    monkeypatch.setattr(auth, "WORKER_API_KEY", admin)
    _, anna_key = users_store.create_user("Anna")
    _, ben_key = users_store.create_user("Ben")
    seed_accounts(account("1001", mt5_path=""))
    return {"anna": {"X-API-Key": anna_key}, "ben": {"X-API-Key": ben_key}, "admin": {"X-API-Key": admin}}


def trade(**kw):
    data = {
        "key": TRADE_KEY, "symbol": "EURUSD", "form": "BUT", "tf": "H4", "side": "buy", "rule_version": 1,
        "points": {"X": {"time": T0, "price": 1.0}}, "entry": 1.1, "stop": 1.0, "tp1": 1.2, "tp2": 1.3,
        "entry_time": T0 + 100, "valid_at": T0 + 200, "status": "open", "checked_to": T0 + 200,
    }
    data.update(kw)
    return data


def order(**kw):
    data = {"kind": "order", "state": "entered", "source": "card", "marked_at": T0 + 50, "order_key": ORDER_KEY, "symbol": "EURUSD",
            "form": "BUT", "tf": "H4", "side": "buy", "order_price": 1.1}
    data.update(kw)
    return data


def mark(**kw):
    data = {"kind": "trade", "state": "entered", "source": "card", "marked_at": T0 + 300, "trade": trade()}
    data.update(kw)
    return data


def post(client, headers, path="", body=None):
    # Eigener Encoder: der TestClient lehnt NaN/Infinity schon beim Senden ab, der Worker soll sie aber selbst abweisen
    raw = json.dumps(body if body is not None else {})
    return client.post(f"/api/me/entered-trades{path}", content=raw, headers={**headers, "Content-Type": "application/json"})


def marks(client, headers, scope="list"):
    return client.get(f"/api/me/entered-trades?scope={scope}", headers=headers).json()["marks"]


def status(status_, **kw):
    data = {"key": TRADE_KEY, "status": status_, "big_open": False, "reentry_open": False, "checked_to": T0 + 1000}
    data.update(kw)
    return data


def test_empty_and_no_key_is_401(client, multi, worker_dir):
    assert marks(client, multi["anna"]) == []
    assert client.get("/api/me/entered-trades").status_code == 401
    assert not (worker_dir / "data" / "entered_trades.sqlite").exists()  # lesen legt keine Datei an


def test_user_does_not_see_marks_of_other_user_and_admin_has_own_rows(client, multi):
    assert post(client, multi["anna"], body=mark()).status_code == 200
    assert post(client, multi["admin"], body=mark(marked_at=T0 + 999)).status_code == 200
    assert [m["key"] for m in marks(client, multi["anna"])] == [TRADE_KEY]
    assert marks(client, multi["ben"]) == []
    assert marks(client, multi["admin"])[0]["marked_at"] == T0 + 999
    # Ben kann Annas Zeile weder löschen noch beenden
    assert client.delete(f"/api/me/entered-trades?key={TRADE_KEY}", headers=multi["ben"]).json() == {"deleted": False}
    assert post(client, multi["ben"], "/exit", {"key": TRADE_KEY, "price": 1.12, "time": T0 + 500, "result_pips": 20}).status_code == 404
    assert marks(client, multi["anna"])[0]["ended"] is False


def test_same_body_twice_is_one_row_and_keeps_mark_time(client, multi):
    assert post(client, multi["anna"], body=mark()).status_code == 200
    assert post(client, multi["anna"], body=mark(marked_at=T0 + 9999)).status_code == 200
    rows = marks(client, multi["anna"])
    assert len(rows) == 1 and rows[0]["marked_at"] == T0 + 300 and rows[0]["trade"]["entry"] == 1.1


def test_declined_mark_can_become_entered(client, multi):
    post(client, multi["anna"], body=mark(state="declined"))
    assert marks(client, multi["anna"])[0]["state"] == "declined"
    post(client, multi["anna"], body=mark(state="entered"))
    assert marks(client, multi["anna"])[0]["state"] == "entered"


def test_delete_leaves_no_row(client, multi):
    post(client, multi["anna"], body=order())
    assert client.delete(f"/api/me/entered-trades?key={ORDER_KEY}", headers=multi["anna"]).json() == {"deleted": True}
    assert marks(client, multi["anna"], "all") == []


def test_fill_moves_order_to_trade_and_keeps_marked_at(client, multi):
    post(client, multi["anna"], body=order())
    res = post(client, multi["anna"], "/fill", {"order_key": ORDER_KEY, "trade": trade(), "filled_at": T0 + 200})
    assert res.status_code == 200
    rows = marks(client, multi["anna"])
    assert [r["key"] for r in rows] == [TRADE_KEY]
    assert rows[0]["kind"] == "trade" and rows[0]["marked_at"] == T0 + 50 and rows[0]["from_fill"] is True and rows[0]["filled_at"] == T0 + 200
    # zweimal derselbe Aufruf ändert nichts (zweiter Tab)
    again = post(client, multi["anna"], "/fill", {"order_key": ORDER_KEY, "trade": trade(), "filled_at": T0 + 200})
    assert again.status_code == 200 and len(marks(client, multi["anna"])) == 1
    # ohne Emir und ohne Handel: 404
    assert post(client, multi["anna"], "/fill", {"order_key": "x", "trade": trade(key="other"), "filled_at": 1}).status_code == 404


def test_unfill_deletes_only_a_filled_mark(client, multi):
    post(client, multi["anna"], body=mark())
    assert post(client, multi["anna"], "/unfill", {"key": TRADE_KEY}).status_code == 404  # manuell, nicht aus einem Emir
    client.delete(f"/api/me/entered-trades?key={TRADE_KEY}", headers=multi["anna"])
    post(client, multi["anna"], body=order())
    post(client, multi["anna"], "/fill", {"order_key": ORDER_KEY, "trade": trade(), "filled_at": T0 + 200})
    assert post(client, multi["anna"], "/unfill", {"key": TRADE_KEY}).status_code == 200
    assert marks(client, multi["anna"], "all") == []


def test_order_price_moves_only_an_order(client, multi):
    post(client, multi["anna"], body=order())
    assert post(client, multi["anna"], "/order-price", {"key": ORDER_KEY, "price": 1.12}).status_code == 200
    assert marks(client, multi["anna"])[0]["order_price"] == 1.12
    post(client, multi["anna"], body=mark())
    assert post(client, multi["anna"], "/order-price", {"key": TRADE_KEY, "price": 1.2}).status_code == 404


def test_keep_price_is_stored_for_the_user_and_cleared_by_a_move(client, multi):
    post(client, multi["anna"], body=order())
    assert marks(client, multi["anna"])[0]["kept_price"] is None
    assert post(client, multi["anna"], "/keep-price", {"key": ORDER_KEY, "price": 1.12}).status_code == 200
    # ein zweites Gerät desselben Benutzers liest dieselbe Antwort; ein anderer Benutzer hat die Zeile nicht
    assert marks(client, multi["anna"])[0]["kept_price"] == 1.12
    assert post(client, multi["ben"], "/keep-price", {"key": ORDER_KEY, "price": 1.12}).status_code == 404
    # „Taşıdım“ setzt den Emir-Preis neu und löscht die frühere Antwort
    post(client, multi["anna"], "/order-price", {"key": ORDER_KEY, "price": 1.12})
    assert marks(client, multi["anna"])[0]["kept_price"] is None
    # nur ein Emir kennt die Antwort
    post(client, multi["anna"], body=mark())
    assert post(client, multi["anna"], "/keep-price", {"key": TRADE_KEY, "price": 1.2}).status_code == 404


def test_exit_without_pips_is_allowed(client, multi):
    post(client, multi["anna"], body=mark())
    assert post(client, multi["anna"], "/exit", {"key": TRADE_KEY, "price": 1.15, "time": T0 + 500, "result_pips": None}).status_code == 200
    row = marks(client, multi["anna"])[0]
    assert row["ended"] is True and row["result_pips"] is None and row["exit"] == {"price": 1.15, "time": T0 + 500}


def test_status_goes_only_forward_and_ended_does_not_reopen(client, multi):
    post(client, multi["anna"], body=mark())
    assert post(client, multi["anna"], "/status", {"items": [status("tp1")]}).json() == {"updated": 1, "ignored": 0}
    # zurück auf open: ignoriert
    assert post(client, multi["anna"], "/status", {"items": [status("open", checked_to=T0 + 2000)]}).json() == {"updated": 0, "ignored": 1}
    assert marks(client, multi["anna"])[0]["trade"]["status"] == "tp1"
    ended = status("stopped", end_time=T0 + 3000, stop_by="close", result_r=-1.0, result_pips=-100.0, checked_to=T0 + 3000)
    assert post(client, multi["anna"], "/status", {"items": [ended]}).json()["updated"] == 1
    row = marks(client, multi["anna"])[0]
    assert row["ended"] is True and row["result_pips"] == -100.0 and row["trade"]["end_time"] == T0 + 3000
    # beendet bleibt beendet
    assert post(client, multi["anna"], "/status", {"items": [status("open", checked_to=T0 + 9000)]}).json()["updated"] == 0
    assert marks(client, multi["anna"])[0]["trade"]["status"] == "stopped"


def test_exit_ends_a_trade_and_later_status_does_not_reopen(client, multi):
    post(client, multi["anna"], body=mark())
    res = post(client, multi["anna"], "/exit", {"key": TRADE_KEY, "price": 1.15, "time": T0 + 500, "result_pips": 50})
    assert res.status_code == 200
    row = marks(client, multi["anna"])[0]
    assert row["ended"] is True and row["exit"] == {"price": 1.15, "time": T0 + 500} and row["result_pips"] == 50
    assert post(client, multi["anna"], "/status", {"items": [status("tp1", checked_to=T0 + 9000)]}).json()["updated"] == 0
    # zweiter Aufruf ändert das Ergebnis nicht
    post(client, multi["anna"], "/exit", {"key": TRADE_KEY, "price": 1.3, "time": T0 + 900, "result_pips": 200})
    assert marks(client, multi["anna"])[0]["result_pips"] == 50


def test_clear_hides_ended_from_list_but_keeps_in_all(client, multi):
    post(client, multi["anna"], body=mark())
    post(client, multi["anna"], "/exit", {"key": TRADE_KEY, "price": 1.15, "time": T0 + 500, "result_pips": 50})
    post(client, multi["anna"], body=order())
    assert post(client, multi["anna"], "/clear").json() == {"cleared": 1}
    assert [m["key"] for m in marks(client, multi["anna"])] == [ORDER_KEY]  # offener Emir bleibt
    assert {m["key"] for m in marks(client, multi["anna"], "all")} == {ORDER_KEY, TRADE_KEY}
    # ein beendeter Handel kehrt nach „Temizle“ nicht in die Liste zurück, auch nicht durch dasselbe Setzen
    post(client, multi["anna"], body=mark())
    assert [m["key"] for m in marks(client, multi["anna"])] == [ORDER_KEY]


def test_limit_is_413(client, multi, monkeypatch):
    from src.utils import entered_trades_db as db

    monkeypatch.setattr(db, "MAX_ROWS_PER_USER", 2)
    for i in range(2):
        assert post(client, multi["anna"], body=order(order_key=f"k{i}")).status_code == 200
    assert post(client, multi["anna"], body=order(order_key="k2")).status_code == 413
    # derselbe Schlüssel bleibt erlaubt (Update)
    assert post(client, multi["anna"], body=order(order_key="k1")).status_code == 200
    # ein anderer Nutzer hat sein eigenes Limit
    assert post(client, multi["ben"], body=order(order_key="k2")).status_code == 200


def test_bad_input_is_422(client, multi):
    anna = multi["anna"]
    assert post(client, anna, body=order(order_key="x" * 301)).status_code == 422
    assert post(client, anna, body=order(order_price=None)).status_code == 422
    assert post(client, anna, body=order(order_price="nan")).status_code == 422
    assert post(client, anna, body={**mark(), "trade": None}).status_code == 422
    assert post(client, anna, body=mark(trade=trade(entry="inf"))).status_code in (422, 400)
    assert post(client, anna, body=mark(trade=trade(status="stopped"))).status_code == 422  # beendet ohne end_time
    assert post(client, anna, "/status", {"items": [status("tp1", big_open=True)]}).status_code == 422
    assert post(client, anna, "/exit", {"key": TRADE_KEY, "price": 1.1, "time": 1, "result_pips": "nan"}).status_code == 422
    assert client.delete("/api/me/entered-trades?key=", headers=anna).status_code == 422
    assert client.get("/api/me/entered-trades?scope=nope", headers=anna).status_code == 422
    assert marks(client, anna, "all") == []


def test_status_batch_is_limited_to_500(client, multi):
    items = [status("tp1", key=f"k{i}") for i in range(501)]
    assert post(client, multi["anna"], "/status", {"items": items}).status_code == 422


def test_retention_two_years(client, multi, monkeypatch):
    import time

    from src.utils import entered_trades_db as db

    post(client, multi["anna"], body=order(marked_at=1_000_000))
    post(client, multi["anna"], body=order(order_key="young", marked_at=int(time.time())))
    db.purge_now()
    assert [m["key"] for m in marks(client, multi["anna"], "all")] == ["young"]
