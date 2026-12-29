"""FRM-54: Formasyon geçmiş kaydı (SQLite, data/formation_history.sqlite).

Tarama tarayıcıda yapılır; worker yalnız saklar. Kayıt hesaba bağlıdır (Mac ve Vercel aynı kaydı görür) ve
"ayar kümesi" (`set_key`, trend ayarlarının parmak izi) başına ayrı tutulur.

- `trades`: bir satır = bir girilmiş işlem. Anahtar (account_id, set_key, key); yazma upsert'tir ve idempotenttir.
- `cursors`: "son taranan an" (set_key, symbol, form) başına. Yalnız eksiksiz taranan aralık kadar ilerler.
- `settings_sets`: kümenin normalize edilmiş ayarları.

Upsert kuralı (aynı anahtar): yüksek kural sürümü düşüğün yerini alır, düşük sürüm yok sayılır; aynı sürümde durum yalnız
ileri gider (açık → TP1 → TP2 → bitmiş) ve bitmiş kayıt açık bir yazmayla geri dönmez.
Saklama iki yıl (1202-A3.3): bitiş (bitmemişse giriş) zamanı bundan eskiyse silinir.
"""
import json
import os
import sqlite3
import threading
import time
from typing import Any, Iterable

from src.utils.paths import get_formation_history_db_path, safe_account_id

SCHEMA_VERSION = 1
RETENTION_SEC = 730 * 86400
MAX_SETS_PER_ACCOUNT = 100
PAGE_MAX = 2000
PURGE_EVERY_SEC = 3600

STATUSES = ("open", "tp1", "tp12", "tp123", "stopped", "breakeven", "target")
_RANK = {"open": 0, "tp1": 1, "tp12": 2}
_ENDED_RANK = 3

_write_lock = threading.Lock()
_last_purge = 0.0


class SetLimitError(Exception):
    """Hesap başına küme sınırı doldu."""


class CursorGapError(Exception):
    """Tarama aralığı kayıtlı aralığa bitişik değil (arada taranmamış boşluk kalırdı)."""

    def __init__(self, symbol: str, form: str, scanned_to: int, scanned_from: int | None = None):
        # `scanned_to`: kayıtlı aralığın sonu (ileri boşluk); `scanned_from`: kayıtlı aralığın başı (geriye boşluk, 1208-B1 adım 4)
        super().__init__(f"gap before {symbol}/{form}: recorded {scanned_from} to {scanned_to}")
        self.symbol, self.form, self.scanned_to, self.scanned_from = symbol, form, scanned_to, scanned_from


def is_ended(status: str, big_open: bool, reentry_open: bool = False) -> bool:
    """1202-A3.1: stopped, tp123, breakeven ve target (tek hedef alındı, 1203-P1.1) bitmiştir; tp12 yalnız büyük hedef ve yeniden giriş penceresi kapalıysa.

    `big_open`: AB=CD büyük hedefi açık (kalan üçte bir). `reentry_open`: yeniden giriş penceresi açık (1114-A4.4; D'deki
    Engulf bölgesi henüz bir kapanışla tüketilmedi). İkisi de yalnız `tp12` ile anlamlıdır; tarama düzeltmesi kuralı tek yerde tanımlar,
    istemci iki bayrağı hazır yazar."""
    return status in ("stopped", "tp123", "breakeven", "target") or (status == "tp12" and not big_open and not reentry_open)


def _rank(status: str, big_open: bool, reentry_open: bool) -> int:
    return _ENDED_RANK if is_ended(status, big_open, reentry_open) else _RANK[status]


SCHEMA = """
CREATE TABLE IF NOT EXISTS settings_sets (
    account_id TEXT NOT NULL,
    set_key TEXT NOT NULL,
    settings TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, set_key)
);
CREATE TABLE IF NOT EXISTS trades (
    account_id TEXT NOT NULL,
    set_key TEXT NOT NULL,
    key TEXT NOT NULL,
    symbol TEXT NOT NULL,
    form TEXT NOT NULL,
    tf TEXT NOT NULL,
    side TEXT NOT NULL,
    rule_version INTEGER NOT NULL,
    points TEXT NOT NULL,
    entry REAL NOT NULL,
    stop REAL NOT NULL,
    tp1 REAL,
    tp2 REAL,
    tp_big REAL,
    run TEXT,
    entry_time INTEGER NOT NULL,
    valid_at INTEGER NOT NULL,
    status TEXT NOT NULL,
    big_open INTEGER NOT NULL DEFAULT 0,
    reentry_open INTEGER NOT NULL DEFAULT 0,
    ended INTEGER NOT NULL DEFAULT 0,
    end_time INTEGER,
    stop_by TEXT,
    result_r REAL,
    partial INTEGER NOT NULL DEFAULT 0,
    checked_to INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, set_key, key)
);
CREATE INDEX IF NOT EXISTS trades_by_end ON trades (account_id, set_key, ended, end_time);
CREATE TABLE IF NOT EXISTS cursors (
    account_id TEXT NOT NULL,
    set_key TEXT NOT NULL,
    symbol TEXT NOT NULL,
    form TEXT NOT NULL,
    rule_version INTEGER NOT NULL,
    scanned_from INTEGER NOT NULL,
    scanned_to INTEGER NOT NULL,
    partial_from INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, set_key, symbol, form)
);
"""


_TABLES = ("settings_sets", "trades", "cursors")


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(get_formation_history_db_path(), timeout=10, isolation_level=None)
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


# ── yazma ────────────────────────────────────────────────────────────────


def _touch_set(conn: sqlite3.Connection, acc: str, set_key: str, settings: dict, now: int) -> None:
    row = conn.execute("SELECT 1 FROM settings_sets WHERE account_id=? AND set_key=?", (acc, set_key)).fetchone()
    if row:
        conn.execute("UPDATE settings_sets SET last_used_at=? WHERE account_id=? AND set_key=?", (now, acc, set_key))
        return
    count = conn.execute("SELECT COUNT(*) FROM settings_sets WHERE account_id=?", (acc,)).fetchone()[0]
    if count >= MAX_SETS_PER_ACCOUNT:
        raise SetLimitError(f"at most {MAX_SETS_PER_ACCOUNT} setting sets per account")
    conn.execute(
        "INSERT INTO settings_sets (account_id, set_key, settings, created_at, last_used_at) VALUES (?,?,?,?,?)",
        (acc, set_key, _json(settings), now, now),
    )


def _upsert_cursor(conn: sqlite3.Connection, acc: str, set_key: str, symbol: str, form: str, version: int,
                   scanned_from: int, scanned_to: int, complete_to: int, now: int) -> None:
    row = conn.execute(
        "SELECT * FROM cursors WHERE account_id=? AND set_key=? AND symbol=? AND form=?", (acc, set_key, symbol, form)
    ).fetchone()
    partial_from = complete_to if complete_to < scanned_to else None
    if row is None or version > row["rule_version"]:
        # Yeni imleç ya da kural sürümü arttı: bu formasyonun taraması baştan başlar
        conn.execute(
            "INSERT OR REPLACE INTO cursors (account_id, set_key, symbol, form, rule_version, scanned_from, scanned_to, partial_from, updated_at)"
            " VALUES (?,?,?,?,?,?,?,?,?)",
            (acc, set_key, symbol, form, version, scanned_from, complete_to, partial_from, now),
        )
        return
    if version < row["rule_version"]:
        return  # eski kuralla çalışan bir istemci: imleç yerinde kalır
    if scanned_from > row["scanned_to"]:
        raise CursorGapError(symbol, form, row["scanned_to"], row["scanned_from"])
    # Geriye tarama (1208-B1 adım 4): kayıtlı başlangıcın öncesine yazılan parça, `scanned_to` ile kayıtlı başlangıca değmeli ya da onu aşmalı.
    # `complete_to` değil `scanned_to`: eksik mumlu parça da bitişiktir (`partial_from` işaretler). İleri taramanın öndeki boş paketleri
    # (scanned_from = scanned_to = kayıtlı sonu ya da en geç şimdi − 10 gün) bu denetime girmez: scanned_from kayıtlı başlangıçtan küçük değildir.
    if scanned_from < row["scanned_from"] and scanned_to < row["scanned_from"]:
        raise CursorGapError(symbol, form, row["scanned_to"], row["scanned_from"])
    old_partial = row["partial_from"]
    # 1227-A3.21: işaret yalnız bu yazma boşluğu gerçekten taradıysa düşer. Boşluğun sonu saklanmadığı için "tarandı" =
    # boşluğun başından kayıtlı sona kadar eksiksiz; daha azı işareti korur
    if old_partial is not None and scanned_from <= old_partial < complete_to and complete_to >= row["scanned_to"]:
        old_partial = None
    marks = [m for m in (old_partial, partial_from) if m is not None]
    merged_partial = min(marks) if marks else None
    conn.execute(
        "UPDATE cursors SET scanned_from=?, scanned_to=?, partial_from=?, updated_at=?"
        " WHERE account_id=? AND set_key=? AND symbol=? AND form=?",
        (min(row["scanned_from"], scanned_from), max(row["scanned_to"], complete_to), merged_partial, now, acc, set_key, symbol, form),
    )


def _upsert_trade(conn: sqlite3.Connection, acc: str, set_key: str, t: dict, now: int) -> None:
    big_open = bool(t.get("big_open"))
    reentry_open = bool(t.get("reentry_open"))
    ended = is_ended(t["status"], big_open, reentry_open)
    row = conn.execute(
        "SELECT rule_version, status, big_open, reentry_open, checked_to FROM trades WHERE account_id=? AND set_key=? AND key=?",
        (acc, set_key, t["key"]),
    ).fetchone()
    values = (
        t["symbol"], t["form"], t["tf"], t["side"], t["rule_version"], _json(t["points"]),
        t["entry"], t["stop"], t.get("tp1"), t.get("tp2"), t.get("tp_big"),
        None if t.get("run") is None else _json(t["run"]),
        t["entry_time"], t["valid_at"], t["status"], int(big_open), int(reentry_open), int(ended), t.get("end_time"), t.get("stop_by"),
        t.get("result_r"), int(bool(t.get("partial"))), t["checked_to"], now,
    )
    if row is None:
        conn.execute(
            "INSERT INTO trades (account_id, set_key, key, symbol, form, tf, side, rule_version, points, entry, stop, tp1, tp2, tp_big,"
            " run, entry_time, valid_at, status, big_open, reentry_open, ended, end_time, stop_by, result_r, partial, checked_to, updated_at, created_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (acc, set_key, t["key"], *values, now),
        )
        return
    if t["rule_version"] < row["rule_version"]:
        return
    if t["rule_version"] == row["rule_version"]:
        old = _rank(row["status"], bool(row["big_open"]), bool(row["reentry_open"]))
        new = _rank(t["status"], big_open, reentry_open)
        if new < old or (new == old and t["checked_to"] < row["checked_to"]):
            return
    conn.execute(
        "UPDATE trades SET symbol=?, form=?, tf=?, side=?, rule_version=?, points=?, entry=?, stop=?, tp1=?, tp2=?, tp_big=?, run=?,"
        " entry_time=?, valid_at=?, status=?, big_open=?, reentry_open=?, ended=?, end_time=?, stop_by=?, result_r=?, partial=?, checked_to=?, updated_at=?"
        " WHERE account_id=? AND set_key=? AND key=?",
        (*values, acc, set_key, t["key"]),
    )


def sync(account_id: str, *, set_key: str, settings: dict, symbol: str, versions: dict[str, int],
         scanned_from: int, scanned_to: int, complete_to: int, trades: Iterable[dict]) -> dict:
    """Bir ürünün tarama sonucunu tek işlemde yazar. Boşluk varsa `CursorGapError`; hiçbir şey yazılmaz."""
    global _last_purge
    acc = safe_account_id(account_id)
    now = _now_ms()
    with _write_lock:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                _touch_set(conn, acc, set_key, settings, now)
                for form, version in versions.items():
                    _upsert_cursor(conn, acc, set_key, symbol, form, version, scanned_from, scanned_to, complete_to, now)
                for t in trades:
                    _upsert_trade(conn, acc, set_key, t, now)
                if time.time() - _last_purge > PURGE_EVERY_SEC:
                    purge(conn, time.time())
                    _last_purge = time.time()
                conn.execute("COMMIT")
            except BaseException:
                conn.execute("ROLLBACK")
                raise
            return {"cursors": _cursors(conn, acc, set_key)}
        finally:
            conn.close()


def purge(conn: sqlite3.Connection, now_sec: float) -> None:
    """İki yıldan eski kayıtları, boşalan imleçleri ve kullanılmayan boş kümeleri siler (1202-A3.3)."""
    cutoff = int(now_sec) - RETENTION_SEC
    conn.execute("DELETE FROM trades WHERE coalesce(end_time, entry_time) < ?", (cutoff,))
    conn.execute("DELETE FROM cursors WHERE scanned_to < ?", (cutoff,))
    conn.execute(
        "DELETE FROM settings_sets WHERE last_used_at < ? AND NOT EXISTS ("
        " SELECT 1 FROM trades t WHERE t.account_id = settings_sets.account_id AND t.set_key = settings_sets.set_key)",
        (cutoff * 1000,),
    )


def count_rows(account_id: str) -> int:
    """Hesabın bütün tablolardaki satır sayısı (0: ayrılacak bir şey yok)."""
    if not _has_db():
        return 0
    acc = safe_account_id(account_id)
    conn = _connect()
    try:
        return sum(conn.execute(f"SELECT COUNT(*) FROM {table} WHERE account_id=?", (acc,)).fetchone()[0] for table in _TABLES)
    finally:
        conn.close()


def detach_account(account_id: str, detached_key: str) -> int:
    """Hesabın kayıtlarını `detached_key` altına alır: yeni sahip göremez, satırlar silinmez (1227-A3.18). Dönen: satır sayısı.
    `detached_key` rakam dışı karakter taşır; okuma uçları yalnız rakamlı numarayla aradığı için ona ulaşamaz."""
    if detached_key == safe_account_id(detached_key):
        raise ValueError("detached key must not be a valid account id")
    if not _has_db():
        return 0
    acc = safe_account_id(account_id)
    with _write_lock:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                rows = sum(
                    conn.execute(f"UPDATE {table} SET account_id=? WHERE account_id=?", (detached_key, acc)).rowcount
                    for table in _TABLES
                )
                conn.execute("COMMIT")
            except BaseException:
                conn.execute("ROLLBACK")
                raise
            return rows
        finally:
            conn.close()


def purge_now(now_sec: float | None = None) -> None:
    """Test ve bakım için: saklama süresini hemen uygular."""
    with _write_lock:
        conn = _connect()
        try:
            purge(conn, time.time() if now_sec is None else now_sec)
        finally:
            conn.close()


# ── okuma ────────────────────────────────────────────────────────────────


def _cursors(conn: sqlite3.Connection, acc: str, set_key: str) -> list[dict]:
    rows = conn.execute(
        "SELECT symbol, form, rule_version, scanned_from, scanned_to, partial_from FROM cursors"
        " WHERE account_id=? AND set_key=? ORDER BY symbol, form", (acc, set_key)
    ).fetchall()
    return [dict(r) for r in rows]


def _trade_out(r: sqlite3.Row) -> dict:
    out = {k: r[k] for k in (
        "key", "symbol", "form", "tf", "side", "rule_version", "entry", "stop", "tp1", "tp2", "tp_big", "entry_time",
        "valid_at", "status", "end_time", "stop_by", "result_r", "checked_to", "updated_at",
    )}
    out.update(points=json.loads(r["points"]), run=None if r["run"] is None else json.loads(r["run"]),
               big_open=bool(r["big_open"]), reentry_open=bool(r["reentry_open"]), ended=bool(r["ended"]), partial=bool(r["partial"]))
    return out


def _has_db() -> bool:
    return os.path.exists(get_formation_history_db_path())


def list_trades(account_id: str, set_key: str, *, ended: bool = False, from_: int | None = None, to: int | None = None,
                limit: int = PAGE_MAX, offset: int = 0) -> dict:
    """Kümenin kayıtları (en yeni bitiş üstte); yalnız bitmiş istenebilir, `from_`/`to` bitiş zamanına göre süzer."""
    acc = safe_account_id(account_id)
    empty = {"trades": [], "total": 0, "next_offset": None, "cursors": [], "versions_seen": {}}
    if not _has_db():
        return empty
    limit = max(1, min(limit, PAGE_MAX))
    where, args = ["account_id=?", "set_key=?"], [acc, set_key]
    if ended:
        where.append("ended=1")
    if from_ is not None:
        where.append("end_time >= ?")
        args.append(from_)
    if to is not None:
        where.append("end_time < ?")
        args.append(to)
    cond = " AND ".join(where)
    conn = _connect()
    try:
        total = conn.execute(f"SELECT COUNT(*) FROM trades WHERE {cond}", args).fetchone()[0]
        rows = conn.execute(
            f"SELECT * FROM trades WHERE {cond} ORDER BY coalesce(end_time, entry_time) DESC, key LIMIT ? OFFSET ?",
            (*args, limit, offset),
        ).fetchall()
        cursors = _cursors(conn, acc, set_key)
    finally:
        conn.close()
    versions: dict[str, int] = {}
    for c in cursors:
        versions[c["form"]] = max(versions.get(c["form"], 0), c["rule_version"])
    nxt = offset + len(rows)
    return {"trades": [_trade_out(r) for r in rows], "total": total, "next_offset": nxt if nxt < total else None,
            "cursors": cursors, "versions_seen": versions}


def list_sets(account_id: str) -> list[dict]:
    """Hesabın taranmış ayar kümeleri; yeni kullanılan üstte."""
    acc = safe_account_id(account_id)
    if not _has_db():
        return []
    conn = _connect()
    try:
        sets = conn.execute(
            "SELECT set_key, settings, created_at, last_used_at FROM settings_sets WHERE account_id=? ORDER BY last_used_at DESC, set_key",
            (acc,),
        ).fetchall()
        out = []
        for s in sets:
            t = conn.execute(
                "SELECT COUNT(*) AS n, COALESCE(SUM(ended), 0) AS ended, MIN(entry_time) AS first_entry, MAX(end_time) AS last_end"
                " FROM trades WHERE account_id=? AND set_key=?", (acc, s["set_key"]),
            ).fetchone()
            c = conn.execute(
                "SELECT MIN(scanned_to) AS oldest, MAX(scanned_to) AS newest, MIN(scanned_from) AS first,"
                " MAX(partial_from IS NOT NULL) AS partial FROM cursors WHERE account_id=? AND set_key=?", (acc, s["set_key"]),
            ).fetchone()
            out.append({
                "set_key": s["set_key"], "settings": json.loads(s["settings"]),
                "trade_count": t["n"], "ended_count": t["ended"], "first_entry": t["first_entry"], "last_end": t["last_end"],
                "scanned_from": c["first"], "oldest_scanned_to": c["oldest"], "newest_scanned_to": c["newest"],
                "partial": bool(c["partial"]), "created_at": s["created_at"], "last_used_at": s["last_used_at"],
            })
        return out
    finally:
        conn.close()
