"""FRM-77: "İşleme girdim" işaretleri (SQLite, data/entered_trades.sqlite).

Bir işaret kullanıcıya aittir (Principal), hesaba değil: liste her cihazda ve her seçili hesapta aynıdır (1216-A9.2 = B).
Tarama tarayıcıda yapılır; worker yalnız saklar. Satır anahtarı (user_id, key):

- `order`: "bu girişe emir verdim"; anahtar `form|tf|symbol|side|<pointsKey>`. Fiyat girişe gelince tarayıcı `fill` ile işlem işaretine taşır.
- `trade`: "bu işleme girdim"; anahtar = geçmiş kaydının işlem anahtarı (`HistoryTradeModel.key`). `state=declined`: "Hayır" cevabı.

Durum yalnız ileri gider (açık → TP1 → TP2 → bitmiş, `formation_history_db` ile aynı tafla); bitmiş satır açık bir yazmayla geri dönmez.
"Temizle" bitmiş satırı listeden saklar (`cleared`), kayıt Geçmiş penceresinde (`scope=all`) kalır. Saklama iki yıl, en çok 2000 satır.
"""
import json
import sqlite3
import threading
import time
from typing import Any

from src.utils.formation_history_db import _RANK, _ENDED_RANK, is_ended
from src.utils.paths import get_entered_trades_db_path, safe_user_id

SCHEMA_VERSION = 2
RETENTION_SEC = 730 * 86400
MAX_ROWS_PER_USER = 2000
PURGE_EVERY_SEC = 3600
CLOSED_RETENTION_SEC = 30 * 86400  # kapanan MT5 pozisyonlarının saklanma süresi (broker saati ≈ UTC ± 1 gün)
MAX_LINKS_PER_USER = 5000

_write_lock = threading.Lock()
_last_purge = 0.0


class LimitError(Exception):
    """Kullanıcı başına satır sınırı doldu."""


class NotFound(Exception):
    """İşaret yok ya da istenen türde değil."""


SCHEMA = """
CREATE TABLE IF NOT EXISTS marks (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    kind TEXT NOT NULL,
    state TEXT NOT NULL,
    source TEXT NOT NULL,
    marked_at INTEGER NOT NULL,
    order_key TEXT,
    symbol TEXT NOT NULL,
    form TEXT NOT NULL,
    tf TEXT NOT NULL,
    side TEXT NOT NULL,
    order_price REAL,
    kept_price REAL,
    trade TEXT,
    from_fill INTEGER NOT NULL DEFAULT 0,
    filled_at INTEGER,
    status TEXT NOT NULL DEFAULT 'open',
    big_open INTEGER NOT NULL DEFAULT 0,
    reentry_open INTEGER NOT NULL DEFAULT 0,
    end_time INTEGER,
    stop_by TEXT,
    result_r REAL,
    result_pips REAL,
    checked_to INTEGER NOT NULL DEFAULT 0,
    exit_price REAL,
    exit_time INTEGER,
    ended INTEGER NOT NULL DEFAULT 0,
    cleared INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS marks_by_user ON marks (user_id, cleared, ended);
CREATE TABLE IF NOT EXISTS links (
    user_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    ticket INTEGER NOT NULL,
    key TEXT,
    declined INTEGER NOT NULL DEFAULT 0,
    manual INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, account_id, ticket)
);
CREATE TABLE IF NOT EXISTS deal_cursors (
    user_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    cursor INTEGER NOT NULL,
    PRIMARY KEY (user_id, account_id)
);
CREATE TABLE IF NOT EXISTS closed_positions (
    user_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    ticket INTEGER NOT NULL,
    time_close INTEGER NOT NULL,
    row TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, account_id, ticket)
);
"""


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(get_entered_trades_db_path(), timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.executescript(SCHEMA)
    conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
    return conn


def _now_ms() -> int:
    return int(time.time() * 1000)


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def _rank(status: str, big_open: bool, reentry_open: bool) -> int:
    return _ENDED_RANK if is_ended(status, big_open, reentry_open) else _RANK[status]


def _transaction(fn):
    """Yazma işlemi: kilit + BEGIN IMMEDIATE; hata olursa geri alır."""
    global _last_purge
    with _write_lock:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                result = fn(conn)
                if time.time() - _last_purge > PURGE_EVERY_SEC:
                    purge(conn, time.time())
                    _last_purge = time.time()
                conn.execute("COMMIT")
                return result
            except BaseException:
                conn.execute("ROLLBACK")
                raise
        finally:
            conn.close()


def purge(conn: sqlite3.Connection, now_sec: float) -> None:
    """İki yıldan eski işaretleri siler (bitiş, yoksa işaret zamanına göre)."""
    conn.execute("DELETE FROM marks WHERE coalesce(end_time, marked_at) < ?", (int(now_sec) - RETENTION_SEC,))
    conn.execute("DELETE FROM closed_positions WHERE time_close < ?", (int(now_sec) - CLOSED_RETENTION_SEC - 2 * 86400,))


def purge_now(now_sec: float | None = None) -> None:
    """Test ve bakım için: saklama süresini hemen uygular."""
    with _write_lock:
        conn = _connect()
        try:
            purge(conn, time.time() if now_sec is None else now_sec)
        finally:
            conn.close()


# ── okuma ────────────────────────────────────────────────────────────────


def _out(r: sqlite3.Row) -> dict:
    trade = None if r["trade"] is None else json.loads(r["trade"])
    if trade is not None:
        trade.update(
            status=r["status"], big_open=bool(r["big_open"]), reentry_open=bool(r["reentry_open"]), end_time=r["end_time"],
            stop_by=r["stop_by"], result_r=r["result_r"], checked_to=r["checked_to"],
        )
    exit_ = None if r["exit_time"] is None else {"price": r["exit_price"], "time": r["exit_time"]}
    return {
        "key": r["key"], "kind": r["kind"], "state": r["state"], "source": r["source"], "marked_at": r["marked_at"],
        "order_key": r["order_key"], "symbol": r["symbol"], "form": r["form"], "tf": r["tf"], "side": r["side"],
        "order_price": r["order_price"], "kept_price": r["kept_price"], "trade": trade, "from_fill": bool(r["from_fill"]), "filled_at": r["filled_at"],
        "exit": exit_, "result_pips": r["result_pips"], "ended": bool(r["ended"]), "cleared": bool(r["cleared"]), "updated_at": r["updated_at"],
    }


def list_marks(user_id: str, *, scope: str = "list") -> list[dict]:
    """`list`: temizlenmemişler; `all`: temizlenmişler de (Geçmiş penceresi süzgeci). Yeni işaret üstte."""
    uid = safe_user_id(user_id)
    import os
    if not os.path.exists(get_entered_trades_db_path()):
        return []
    conn = _connect()
    try:
        where = "user_id=?" if scope == "all" else "user_id=? AND cleared=0"
        rows = conn.execute(f"SELECT * FROM marks WHERE {where} ORDER BY marked_at DESC, key", (uid,)).fetchall()
        return [_out(r) for r in rows]
    finally:
        conn.close()


def _get(conn: sqlite3.Connection, uid: str, key: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM marks WHERE user_id=? AND key=?", (uid, key)).fetchone()


def _check_limit(conn: sqlite3.Connection, uid: str) -> None:
    if conn.execute("SELECT COUNT(*) FROM marks WHERE user_id=?", (uid,)).fetchone()[0] >= MAX_ROWS_PER_USER:
        raise LimitError(f"at most {MAX_ROWS_PER_USER} marks per user")


def _trade_columns(trade: dict) -> dict:
    big_open, reentry_open = bool(trade.get("big_open")), bool(trade.get("reentry_open"))
    return {
        "status": trade["status"], "big_open": int(big_open), "reentry_open": int(reentry_open), "end_time": trade.get("end_time"),
        "stop_by": trade.get("stop_by"), "result_r": trade.get("result_r"), "checked_to": trade["checked_to"],
        "ended": int(is_ended(trade["status"], big_open, reentry_open)),
    }


# ── yazma ────────────────────────────────────────────────────────────────


def upsert(user_id: str, mark: dict) -> dict:
    """Emir, işlem ya da "Hayır" işareti yazar. Aynı anahtar: bitmemiş satır güncellenir (işaret zamanı kalır), bitmiş satır değişmez."""
    uid = safe_user_id(user_id)
    now = _now_ms()
    trade = mark.get("trade")
    key = mark["order_key"] if mark["kind"] == "order" else trade["key"]
    symbol, form, tf, side = (trade[k] for k in ("symbol", "form", "tf", "side")) if trade else (mark[k] for k in ("symbol", "form", "tf", "side"))

    def run(conn: sqlite3.Connection) -> dict:
        row = _get(conn, uid, key)
        if row is not None and row["ended"]:
            return _out(row)
        cols = _trade_columns(trade) if trade else {"status": "open", "big_open": 0, "reentry_open": 0, "end_time": None, "stop_by": None, "result_r": None, "checked_to": 0, "ended": 0}
        if row is None:
            _check_limit(conn, uid)
            conn.execute(
                "INSERT INTO marks (user_id, key, kind, state, source, marked_at, order_key, symbol, form, tf, side, order_price, trade,"
                " status, big_open, reentry_open, end_time, stop_by, result_r, checked_to, ended, created_at, updated_at)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (uid, key, mark["kind"], mark["state"], mark["source"], mark["marked_at"], mark.get("order_key"), symbol, form, tf, side,
                 mark.get("order_price"), None if trade is None else _json(trade), cols["status"], cols["big_open"], cols["reentry_open"],
                 cols["end_time"], cols["stop_by"], cols["result_r"], cols["checked_to"], cols["ended"], now, now),
            )
        else:
            conn.execute(
                "UPDATE marks SET state=?, source=?, order_price=coalesce(?, order_price), updated_at=? WHERE user_id=? AND key=?",
                (mark["state"], mark["source"], mark.get("order_price"), now, uid, key),
            )
        return _out(_get(conn, uid, key))

    return _transaction(run)


def fill(user_id: str, order_key: str, trade: dict, filled_at: int) -> dict:
    """Emir işaretini işlem işaretine taşır (tek işlem): işaret zamanı kalır, `from_fill` ve `filled_at` yazılır. İşlem satırı zaten varsa emir yalnız silinir."""
    uid = safe_user_id(user_id)
    now = _now_ms()

    def run(conn: sqlite3.Connection) -> dict:
        order = _get(conn, uid, order_key)
        existing = _get(conn, uid, trade["key"])
        if order is None or order["kind"] != "order":
            if existing is not None:
                return _out(existing)
            raise NotFound("order mark not found")
        conn.execute("DELETE FROM marks WHERE user_id=? AND key=?", (uid, order_key))
        if existing is not None:
            return _out(existing)
        cols = _trade_columns(trade)
        conn.execute(
            "INSERT INTO marks (user_id, key, kind, state, source, marked_at, order_key, symbol, form, tf, side, order_price, trade, from_fill, filled_at,"
            " status, big_open, reentry_open, end_time, stop_by, result_r, checked_to, ended, created_at, updated_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (uid, trade["key"], "trade", "entered", order["source"], order["marked_at"], order_key, trade["symbol"], trade["form"], trade["tf"],
             trade["side"], order["order_price"], _json(trade), 1, filled_at, cols["status"], cols["big_open"], cols["reentry_open"],
             cols["end_time"], cols["stop_by"], cols["result_r"], cols["checked_to"], cols["ended"], order["created_at"], now),
        )
        return _out(_get(conn, uid, trade["key"]))

    return _transaction(run)


def set_order_price(user_id: str, key: str, price: float) -> dict:
    uid = safe_user_id(user_id)

    def run(conn: sqlite3.Connection) -> dict:
        row = _get(conn, uid, key)
        if row is None or row["kind"] != "order":
            raise NotFound("order mark not found")
        conn.execute("UPDATE marks SET order_price=?, kept_price=NULL, updated_at=? WHERE user_id=? AND key=?", (price, _now_ms(), uid, key))
        return _out(_get(conn, uid, key))

    return _transaction(run)


def keep_order_price(user_id: str, key: str, price: float) -> dict:
    """"Eski yerde kalsın": der Nutzer hat für diesen neuen Einstieg geantwortet, der Emir bleibt am alten Preis. Gilt auf jedem Gerät (1216-A9.2 = B)."""
    uid = safe_user_id(user_id)

    def run(conn: sqlite3.Connection) -> dict:
        row = _get(conn, uid, key)
        if row is None or row["kind"] != "order":
            raise NotFound("order mark not found")
        conn.execute("UPDATE marks SET kept_price=?, updated_at=? WHERE user_id=? AND key=?", (price, _now_ms(), uid, key))
        return _out(_get(conn, uid, key))

    return _transaction(run)


def apply_status(user_id: str, items: list[dict]) -> dict:
    """Yeniden kontrolün durumunu yazar. Yalnız ileri: düşük sıra ya da bitmiş/çıkılmış satır yok sayılır; sıra eşitse yalnız daha yeni `checked_to`.
    Dönen: `{updated, ignored}`; bilinmeyen anahtar `ignored` sayılır."""
    uid = safe_user_id(user_id)

    def run(conn: sqlite3.Connection) -> dict:
        updated = ignored = 0
        for it in items:
            row = _get(conn, uid, it["key"])
            if row is None or row["kind"] != "trade" or row["state"] != "entered" or row["ended"]:
                ignored += 1
                continue
            old = _rank(row["status"], bool(row["big_open"]), bool(row["reentry_open"]))
            new = _rank(it["status"], bool(it["big_open"]), bool(it["reentry_open"]))
            if new < old or (new == old and it["checked_to"] <= row["checked_to"]):
                ignored += 1
                continue
            ended = is_ended(it["status"], bool(it["big_open"]), bool(it["reentry_open"]))
            conn.execute(
                "UPDATE marks SET status=?, big_open=?, reentry_open=?, end_time=?, stop_by=?, result_r=?, result_pips=?, checked_to=?, ended=?, updated_at=?"
                " WHERE user_id=? AND key=?",
                (it["status"], int(it["big_open"]), int(it["reentry_open"]), it.get("end_time"), it.get("stop_by"), it.get("result_r"),
                 it.get("result_pips") if ended else None, it["checked_to"], int(ended), _now_ms(), uid, it["key"]),
            )
            updated += 1
        return {"updated": updated, "ignored": ignored}

    return _transaction(run)


def exit_trade(user_id: str, key: str, price: float, at: int, result_pips: float | None) -> dict:
    """"İşlemden çıktım": işlemi bu fiyat ve zamanla bitirir. Bitmiş satır değişmez."""
    uid = safe_user_id(user_id)

    def run(conn: sqlite3.Connection) -> dict:
        row = _get(conn, uid, key)
        if row is None or row["kind"] != "trade" or row["state"] != "entered":
            raise NotFound("trade mark not found")
        if not row["ended"]:
            conn.execute(
                "UPDATE marks SET exit_price=?, exit_time=?, end_time=?, result_pips=?, ended=1, updated_at=? WHERE user_id=? AND key=?",
                (price, at, max(at, 0), result_pips, _now_ms(), uid, key),
            )
        return _out(_get(conn, uid, key))

    return _transaction(run)


def unfill(user_id: str, key: str) -> None:
    """"Emrim dolmadı": kendiliğinden dolan emrin işlem işaretini siler."""
    uid = safe_user_id(user_id)

    def run(conn: sqlite3.Connection) -> None:
        row = _get(conn, uid, key)
        if row is None or not row["from_fill"]:
            raise NotFound("filled mark not found")
        conn.execute("DELETE FROM marks WHERE user_id=? AND key=?", (uid, key))

    _transaction(run)


def delete(user_id: str, key: str) -> bool:
    """İz bırakmadan siler; satır yoksa `False` (idempotent)."""
    uid = safe_user_id(user_id)
    return _transaction(lambda conn: conn.execute("DELETE FROM marks WHERE user_id=? AND key=?", (uid, key)).rowcount > 0)


def clear_ended(user_id: str) -> int:
    """"Temizle": bitmiş satırlar listeden kalkar (`cleared`), kayıt `scope=all` ile okunur."""
    uid = safe_user_id(user_id)
    return _transaction(lambda conn: conn.execute("UPDATE marks SET cleared=1, updated_at=? WHERE user_id=? AND ended=1 AND cleared=0", (_now_ms(), uid)).rowcount)


# ── MT5 bağları, deals imleci, kapanan pozisyonlar (FRM-79) ───────────────


def get_cursor(user_id: str, account_id: str) -> int | None:
    import os
    if not os.path.exists(get_entered_trades_db_path()):
        return None
    conn = _connect()
    try:
        row = conn.execute("SELECT cursor FROM deal_cursors WHERE user_id=? AND account_id=?", (safe_user_id(user_id), account_id)).fetchone()
        return None if row is None else int(row["cursor"])
    finally:
        conn.close()


def advance_cursor(user_id: str, account_id: str, cursor: int) -> int:
    """İmleç yalnız ileri gider; ilk okumada `cursor` = okuma anı (geriye dönük okuma yok, 1216-A9.7.1)."""
    uid = safe_user_id(user_id)

    def run(conn):
        row = conn.execute("SELECT cursor FROM deal_cursors WHERE user_id=? AND account_id=?", (uid, account_id)).fetchone()
        value = int(cursor) if row is None else max(int(row["cursor"]), int(cursor))
        conn.execute("INSERT OR REPLACE INTO deal_cursors (user_id, account_id, cursor) VALUES (?,?,?)", (uid, account_id, value))
        return value

    return _transaction(run)


def store_closed(user_id: str, account_id: str, rows: list[dict], hidden: bool = False) -> None:
    """Bir bilet bir kez saklanır (örtüşen okumalar tekrar getirir, ilk satır kalır). `hidden`: ilk okumadan önce kapananlar, listede görünmez."""
    uid = safe_user_id(user_id)
    if not rows:
        return

    def run(conn):
        for r in rows:
            conn.execute("INSERT OR IGNORE INTO closed_positions (user_id, account_id, ticket, time_close, row, hidden) VALUES (?,?,?,?,?,?)",
                         (uid, account_id, int(r["ticket"]), int(r["time_close"]), _json(r), int(hidden)))

    _transaction(run)


def list_closed(user_id: str, account_id: str, since: int) -> list[dict]:
    """`since`'den (dahil) sonra kapananlar; tarayıcı işlemediyse bir sonraki okumada yine görür."""
    import os
    if not os.path.exists(get_entered_trades_db_path()):
        return []
    conn = _connect()
    try:
        rows = conn.execute("SELECT row FROM closed_positions WHERE user_id=? AND account_id=? AND hidden=0 AND time_close>=? ORDER BY time_close",
                            (safe_user_id(user_id), account_id, int(since))).fetchall()
        return [json.loads(r["row"]) for r in rows]
    finally:
        conn.close()


def list_links(user_id: str, account_ids: list[str]) -> list[dict]:
    import os
    if not account_ids or not os.path.exists(get_entered_trades_db_path()):
        return []
    conn = _connect()
    try:
        marks = ",".join("?" * len(account_ids))
        rows = conn.execute(f"SELECT * FROM links WHERE user_id=? AND account_id IN ({marks}) ORDER BY account_id, ticket",
                            (safe_user_id(user_id), *account_ids)).fetchall()
        return [{"account_id": r["account_id"], "ticket": r["ticket"], "key": r["key"], "declined": bool(r["declined"]),
                 "manual": bool(r["manual"])} for r in rows]
    finally:
        conn.close()


def put_link(user_id: str, account_id: str, ticket: int, key: str | None, declined: bool, manual: bool) -> dict:
    """Bir bilet en çok bir bağ taşır. `key` boşsa satır "formasyonsuz" demektir (`declined`: kendiliğinden bağlama kapalı)."""
    uid = safe_user_id(user_id)

    def run(conn):
        exists = conn.execute("SELECT 1 FROM links WHERE user_id=? AND account_id=? AND ticket=?", (uid, account_id, int(ticket))).fetchone()
        if exists is None and conn.execute("SELECT count(*) FROM links WHERE user_id=?", (uid,)).fetchone()[0] >= MAX_LINKS_PER_USER:
            raise LimitError("link limit reached")
        conn.execute("INSERT OR REPLACE INTO links (user_id, account_id, ticket, key, declined, manual, updated_at) VALUES (?,?,?,?,?,?,?)",
                     (uid, account_id, int(ticket), key, int(declined), int(manual), _now_ms()))
        return {"account_id": account_id, "ticket": int(ticket), "key": key, "declined": declined, "manual": manual}

    return _transaction(run)


def unlink(user_id: str, account_id: str, ticket: int) -> dict:
    """"Yanlış eşleşme": bağ kalkar, bilet formasyonsuz kalır ve kendiliğinden yeniden bağlanmaz."""
    uid = safe_user_id(user_id)

    def run(conn):
        row = conn.execute("SELECT key FROM links WHERE user_id=? AND account_id=? AND ticket=?", (uid, account_id, int(ticket))).fetchone()
        if row is None or row["key"] is None:
            raise NotFound("no link")
        conn.execute("UPDATE links SET key=NULL, declined=1, manual=0, updated_at=? WHERE user_id=? AND account_id=? AND ticket=?",
                     (_now_ms(), uid, account_id, int(ticket)))
        return {"account_id": account_id, "ticket": int(ticket), "key": None, "declined": True, "manual": False}

    return _transaction(run)
