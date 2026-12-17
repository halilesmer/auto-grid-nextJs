"""FRM-79: GET /me/positions und die Bindungen /me/entered-trades/links: Zugriff nur auf eigene Konten, nur lesend, ohne Login und Server."""
import pytest

import src.utils.mt5_connection as mc
from tests.api.conftest import account
from tests.fakes.fake_mt5 import FakeMT5

pytestmark = pytest.mark.feature("FRM-79")

T0 = 1_760_000_000
KEY = "BUT|H4|EURUSD|buy|1760000100|1.1"


@pytest.fixture
def world(client, seed_accounts, monkeypatch):
    from src.api import auth, entered_trades, users_store

    admin = "admin-" + "key-for-tests"
    monkeypatch.setattr(auth, "WORKER_API_KEY", admin)
    anna, anna_key = users_store.create_user("Anna")
    ben, ben_key = users_store.create_user("Ben")
    seed_accounts(
        account("1001", owner=anna["id"], account_name="Anna Demo", server="Secret-Server"),
        account("1002", owner=ben["id"], account_name="Ben Demo"),
        account("1003", account_name="Yönetici Demo"),  # sahibi boş
    )
    fakes = {}
    for login, ticket_base in (("1001", 10), ("1002", 20), ("1003", 30)):
        fake = FakeMT5()
        fake.account.login = int(login)
        fake.add_symbol("EURUSD", 1.1, digits=5, point=0.00001)
        fake.ticks["EURUSD"].time = T0 + 5000
        fake.add_position("EURUSD", 0, 1.1, volume=0.3, profit=4.0).time = T0 + 100
        fake.add_position("EURUSD", 1, 1.2, magic=200001)
        fake.add_order("EURUSD", 3, 1.25)
        fakes[login] = fake
    reads = []

    def fake_read(acc, since):
        from src.utils import manual_positions as mp
        reads.append((str(acc["id"]), since))
        return mp.collect(fakes[str(acc["id"])], acc, since)

    monkeypatch.setattr(entered_trades, "_read_snapshot", fake_read)
    entered_trades._snapshots.clear()
    return {"anna": {"X-API-Key": anna_key}, "ben": {"X-API-Key": ben_key}, "admin": {"X-API-Key": admin}, "fakes": fakes, "reads": reads}


def get(client, headers):
    res = client.get("/api/me/positions", headers=headers)
    assert res.status_code == 200, res.text
    return res.json()


def test_each_user_gets_only_own_accounts_and_admin_the_ownerless_ones(client, world):
    assert [a["name"] for a in get(client, world["anna"])["accounts"]] == ["Anna Demo"]
    assert [a["name"] for a in get(client, world["ben"])["accounts"]] == ["Ben Demo"]
    assert [a["name"] for a in get(client, world["admin"])["accounts"]] == ["Yönetici Demo"]
    assert client.get("/api/me/positions").status_code == 401


def test_answer_has_name_not_login_server_or_password(client, world):
    body = get(client, world["anna"])
    row = body["accounts"][0]
    assert row["ok"] is True and row["currency"] == "USD"
    assert [p["profit"] for p in row["positions"]] == [4.0] and [o["side"] for o in row["orders"]] == ["sell"]
    text = str(body)
    assert set(row) == {"account_id", "name", "ok", "error", "currency", "positions", "orders", "closed"}
    for secret in ("Secret-Server", "Fake-Demo", "password", "login", "server"):
        assert secret not in text, secret


def test_robot_orders_do_not_count(client, world):
    row = get(client, world["anna"])["accounts"][0]
    assert len(row["positions"]) == 1  # magic 200001 fehlt


def test_error_gives_short_code_and_other_accounts_still_answer(client, world, monkeypatch):
    from src.api import entered_trades
    from src.utils import mt5_market, mt5_reader

    def broken(acc, since):
        raise mt5_reader.ReaderTimeout("1001 login Secret-Server")

    monkeypatch.setattr(entered_trades, "_read_snapshot", broken)
    row = get(client, world["anna"])["accounts"][0]
    assert row["ok"] is False and row["error"] == "timeout" and row["positions"] == []
    monkeypatch.setattr(entered_trades, "_read_snapshot", lambda a, s: (_ for _ in ()).throw(mt5_market.MarketDataError("Terminal 1001 Secret-Server")))
    row = get(client, world["anna"])["accounts"][0]
    assert row["error"] == "unavailable" and "Secret" not in str(row)


def test_snapshot_is_cached_15_seconds(client, world):
    get(client, world["anna"])
    get(client, world["anna"])
    assert len(world["reads"]) == 1


def _deal_pair(fake, pid, t_close, profit):
    fake.add_deal("EURUSD", 0, 0, t_close - 600, volume=0.1, price=1.1, position_id=pid)
    fake.add_deal("EURUSD", 1, 1, t_close, volume=0.1, price=1.12, profit=profit, position_id=pid)


def _broker_clock(world, offset_hours):
    """Brokerzeit = UTC + Versatz (Tick und Deals laufen in Brokerzeit)."""
    import time
    from src.api import entered_trades
    fake = world["fakes"]["1001"]
    base = int(time.time()) + offset_hours * 3600
    fake.ticks["EURUSD"].time = base
    entered_trades._snapshots.clear()
    return fake, base


@pytest.mark.parametrize("offset_hours", [-7, 0, 3])
def test_first_read_has_no_backfill_and_later_closed_positions_are_not_skipped(client, world, offset_hours):
    fake, base = _broker_clock(world, offset_hours)
    _deal_pair(fake, 901, base - 3600, 9.0)  # vor der ersten Lesung (innerhalb des Spielraums)
    assert get(client, world["anna"])["accounts"][0]["closed"] == []
    from src.api import entered_trades
    entered_trades._snapshots.clear()
    _deal_pair(fake, 902, base + 60, 12.0)
    fake.ticks["EURUSD"].time = base + 120
    closed = get(client, world["anna"])["accounts"][0]["closed"]
    assert [(c["ticket"], c["profit"]) for c in closed] == [(902, 12.0)]


@pytest.mark.parametrize("offset_hours", [-7, 3])
def test_position_closed_inside_the_margin_before_the_cursor_is_found(client, world, offset_hours):
    """Der Zeiger kann in der falschen Zone stehen; ein Abschluss kurz vor ihm geht trotzdem nicht verloren."""
    fake, base = _broker_clock(world, offset_hours)
    get(client, world["anna"])
    from src.api import entered_trades
    from src.utils import entered_trades_db as db
    entered_trades._snapshots.clear()
    db.advance_cursor("anna", "1001", base + 12 * 3600)  # Zeiger hinter der Brokerzeit fälschlich weit vorn
    _deal_pair(fake, 903, base + 30, 5.0)
    assert [c["ticket"] for c in get(client, world["anna"])["accounts"][0]["closed"]] == [903]


def test_same_closed_position_in_two_reads_is_one_row(client, world):
    from src.api import entered_trades
    fake, base = _broker_clock(world, 2)
    get(client, world["anna"])
    fake.ticks["EURUSD"].time = base + 100
    _deal_pair(fake, 904, base + 50, 3.0)
    entered_trades._snapshots.clear()
    first = get(client, world["anna"])["accounts"][0]["closed"]
    entered_trades._snapshots.clear()
    second = get(client, world["anna"])["accounts"][0]["closed"]
    assert [c["ticket"] for c in first] == [904] and second == first
    assert [r for r in world["reads"]][-1][1] is not None


def test_deals_cursor_only_moves_forward(client, world):
    from src.utils import entered_trades_db as db
    assert db.advance_cursor("anna", "1001", 100) == 100
    assert db.advance_cursor("anna", "1001", 50) == 100
    assert db.advance_cursor("anna", "1001", 200) == 200
    assert db.get_cursor("ben", "1001") is None


def link(client, headers, **kw):
    body = {"account_id": "1001", "ticket": 11, "key": KEY, "declined": False, "manual": False}
    body.update(kw)
    return client.post("/api/me/entered-trades/links", json=body, headers=headers)


def tickets(client, headers):
    row = get(client, headers)["accounts"][0]
    return [p["ticket"] for p in row["positions"]], [o["ticket"] for o in row["orders"]]


def test_link_foreign_account_is_404_and_unknown_ticket_is_404(client, world):
    get(client, world["anna"])
    assert link(client, world["ben"]).status_code == 404  # Annas Konto
    assert link(client, world["admin"]).status_code == 404  # Konto mit Besitzer
    assert link(client, world["anna"], ticket=99999).status_code == 404
    assert client.delete("/api/me/entered-trades/links?account_id=1001&ticket=11", headers=world["ben"]).status_code == 404


def test_one_ticket_has_one_link_and_wrong_match_blocks_auto_link(client, world):
    pos, orders = tickets(client, world["anna"])
    t = pos[0]
    assert link(client, world["anna"], ticket=t).status_code == 200
    assert link(client, world["anna"], ticket=t, key="BUT|H4|EURUSD|buy|1|2", manual=True).status_code == 200
    links = get(client, world["anna"])["links"]
    assert links == [{"account_id": "1001", "ticket": t, "key": "BUT|H4|EURUSD|buy|1|2", "declined": False, "manual": True}]
    res = client.delete(f"/api/me/entered-trades/links?account_id=1001&ticket={t}", headers=world["anna"])
    assert res.status_code == 200
    assert get(client, world["anna"])["links"] == [{"account_id": "1001", "ticket": t, "key": None, "declined": True, "manual": False}]
    assert client.delete(f"/api/me/entered-trades/links?account_id=1001&ticket={t}", headers=world["anna"]).status_code == 404  # kein Bund mehr
    assert get(client, world["ben"])["links"] == []


def test_link_body_is_validated(client, world):
    pos, _ = tickets(client, world["anna"])
    assert link(client, world["anna"], ticket=pos[0], key=None, declined=False).status_code == 422
    assert link(client, world["anna"], ticket=pos[0], declined=True).status_code == 422
    assert link(client, world["anna"], ticket=pos[0], key=None, declined=True).status_code == 200


def test_only_reads_the_terminal_through_the_reader_without_orders(client, seed_accounts, monkeypatch):
    """Ganzer Weg über den Leser (inline) mit fake_mt5: Datenabfrage-Modus, kein Order-Aufruf."""
    from src.api import entered_trades
    seed_accounts(account("1001"))
    fake = FakeMT5()
    fake.account.login = 1001
    fake.add_symbol("EURUSD", 1.1, digits=5, point=0.00001)
    fake.add_position("EURUSD", 0, 1.1)
    calls = []
    monkeypatch.setattr(mc, "mt5", fake, raising=False)
    monkeypatch.setattr(mc, "connect_to_mt5_with_timeout", lambda cfg, timeout=60, allow_restart=True, data_query=False: calls.append((allow_restart, data_query)) or (True, False, None))
    monkeypatch.setenv("MT5_READER", "inline")
    monkeypatch.setattr(fake, "order_send", lambda *a, **k: pytest.fail("order_send"))
    entered_trades._snapshots.clear()
    res = client.get("/api/me/positions")
    assert res.status_code == 200 and res.json()["accounts"][0]["positions"][0]["symbol"] == "EURUSD"
    assert calls == [(False, True)]


def test_cached_answer_is_not_given_after_owner_login_or_server_changed(client, world, seed_accounts):
    """Kimlik değişirse (yeniden adlandırma, silip başka sahibe açma) önbellekteki cevap başka hesaba ya da sahibe gitmez."""
    from src.api import users_store
    ticket = get(client, world["anna"])["accounts"][0]["positions"][0]["ticket"]
    assert len(world["reads"]) == 1
    ben_id = next(u["id"] for u in users_store.load_users() if u["name"] == "Ben")
    seed_accounts(account("1001", owner=ben_id, account_name="Ben neu", server="Other-Server"))
    # okumadan önce: Anna'nın önbellekteki biletine Ben bağ yazamaz
    assert link(client, world["ben"], ticket=ticket).status_code == 404
    world["fakes"]["1001"].positions = []
    row = next(a for a in get(client, world["ben"])["accounts"] if a["account_id"] == "1001")
    assert row["name"] == "Ben neu" and row["positions"] == [] and len(world["reads"]) == 2


def test_ticket_beyond_sqlite_range_is_422_not_500(client, world):
    get(client, world["anna"])
    huge = 2**63
    assert link(client, world["anna"], ticket=huge).status_code == 422
    assert client.delete(f"/api/me/entered-trades/links?account_id=1001&ticket={huge}", headers=world["anna"]).status_code == 422
