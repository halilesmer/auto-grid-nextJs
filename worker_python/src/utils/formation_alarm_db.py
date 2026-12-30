"""FRM-81: Formasyon alarmı worker taraması için SQLite (data/formation_alarm.sqlite).

Üç tablo, hepsi kullanıcıya bağlı (`entered_trades_db.py` kalıbı):
- `memory`: kullanıcı + `hesap|ürün` için tarayıcıdaki `AlarmMemory` (JSON) ve o hafızanın ait olduğu trend/kural parmak izi.
- `history`: bildirim geçmişi; kullanıcı + hesap başına son 100 kayıt (tarayıcıdaki HISTORY_LIMIT).
- `outage`: kullanıcı + hesap için mumları okunamayan ardışık M15 dilimi sayısı, son sayılan dilim ve durum (`ok` / `stopped`).
- `entered_memory` (FRM-86): kullanıcı + işlem anahtarı için girilen işlemde bildirilmiş TP1/TP2/Stop (JSON, `EnteredSeen`).
- `entered_orders` (1222-A6.2): işaretli emir; `data` boş = tarama onu girişten önce gördü, dolu = worker'ın gördüğü dolum (işlem kopyası).
- `tg_*` (FRM-82, Faz 2): Telegram bağlantısı, bağlama kodu (yalnız hash), yoklama offset'i ve giden kuyruk. Mantığı `telegram_db.py`'dedir;
  tablolar burada durur, çünkü bildirim kuyruğa hafıza ve geçmişle AYNI işlemde yazılır (`extra` geri çağrısı): çökme bildirimi kaybettirmez.
  FRM-95 (1229-A3): `tg_sender` (davetlinin gördüğü ad), `tg_invite` (kod özeti, `nonce` ve not; kodun kendisi hiç), `tg_recipient` (davetli kişiler; mantığı
  `telegram_guests.py`) ve `tg_outbox.recipient_id` / `guest`.
Hafıza ile bildirimler aynı işlemde yazılır: yeniden başlatmada aynı bildirim ikinci kez çıkmaz.
Hesap numarası (`account_id`) yalnız bu dosyada durur; loga, mesaja ve günlüğe yazılmaz.
"""
import json
import sqlite3
import threading
import time
from typing import Any

from src.utils.paths import get_formation_alarm_db_path, safe_user_id

SCHEMA_VERSION = 7
HISTORY_LIMIT = 100  # tarayıcıdaki HISTORY_LIMIT (alarmHistory.ts)

_write_lock = threading.RLock()  # RLock: `_transaction` tutarken ilk `_connect` şemayı aynı kilitle kurar

SCHEMA = """
CREATE TABLE IF NOT EXISTS memory (
    user_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, scope)
);
CREATE TABLE IF NOT EXISTS entered_memory (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS entered_orders (
    user_id TEXT NOT NULL,
    order_key TEXT NOT NULL,
    data TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, order_key)
);
CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    key TEXT NOT NULL,
    symbol TEXT NOT NULL,
    form TEXT NOT NULL,
    tf TEXT NOT NULL,
    side TEXT NOT NULL,
    events TEXT NOT NULL,
    channels TEXT NOT NULL,
    at INTEGER NOT NULL,
    batch TEXT NOT NULL,
    trade TEXT
);
CREATE INDEX IF NOT EXISTS history_by_user ON history (user_id, account_id, id);
CREATE TABLE IF NOT EXISTS tg_link (
    user_id TEXT PRIMARY KEY,
    chat_id INTEGER NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    linked_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS tg_code (
    user_id TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL UNIQUE,
    expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS tg_kv (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tg_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    chat_id INTEGER,
    dedupe TEXT NOT NULL UNIQUE,
    batch_key TEXT,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    not_before REAL NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    sent_at REAL,
    recipient_id INTEGER,
    guest INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS tg_outbox_due ON tg_outbox (status, not_before);
CREATE TABLE IF NOT EXISTS tg_sender (
    user_id TEXT PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tg_invite (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,
    created_at REAL NOT NULL,
    expires_at REAL NOT NULL,
    nonce TEXT,
    label TEXT
);
CREATE TABLE IF NOT EXISTS tg_recipient (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    chat_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    locale TEXT NOT NULL,
    state TEXT NOT NULL,
    since REAL NOT NULL,
    updated_at REAL NOT NULL,
    UNIQUE (user_id, chat_id)
);
CREATE TABLE IF NOT EXISTS outage (
    user_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'ok',
    slot INTEGER NOT NULL DEFAULT 0,
    last_ok INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, account_id)
);
"""


_initialized: set[str] = set()


def _migrate(conn: sqlite3.Connection) -> None:
    """Sürüm 1 dosyası (Faz 1): `history.trade` sütunu yok (FRM-82, A1.5 işlem bloğu). Eski kayıtlarda boş kalır."""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(history)")}
    if "trade" not in cols:
        conn.execute("ALTER TABLE history ADD COLUMN trade TEXT")
    # Faz 3b (A3.9): son başarılı M15 diliminin başı (broker saati, saniye); 0 = bilinmiyor
    if "last_ok" not in {r[1] for r in conn.execute("PRAGMA table_info(outage)")}:
        conn.execute("ALTER TABLE outage ADD COLUMN last_ok INTEGER NOT NULL DEFAULT 0")
    # Sürüm 6 (FRM-95): davetli satırları. Her sütun ayrı denetlenir: yarıda kalan taşıma yeniden çalışır. Yeni tablolar SCHEMA'dadır.
    outbox = {r[1] for r in conn.execute("PRAGMA table_info(tg_outbox)")}
    if "recipient_id" not in outbox:
        conn.execute("ALTER TABLE tg_outbox ADD COLUMN recipient_id INTEGER")
    if "guest" not in outbox:
        conn.execute("ALTER TABLE tg_outbox ADD COLUMN guest INTEGER NOT NULL DEFAULT 0")
    # Sürüm 7 (1230-A1): `nonce` boş = eski davet, bağlantısı yeniden gösterilemez
    invite = {r[1] for r in conn.execute("PRAGMA table_info(tg_invite)")}
    for column in ("nonce", "label"):
        if column not in invite:
            conn.execute(f"ALTER TABLE tg_invite ADD COLUMN {column} TEXT")


def _connect() -> sqlite3.Connection:
    path = get_formation_alarm_db_path()
    conn = sqlite3.connect(path, timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000")
    conn.execute("PRAGMA synchronous = NORMAL")
    # Şema ve WAL dosya başına bir kez, kilit altında: iki tarama thread'i (FORMATION_ALARM_SERVICES=2) aynı anda bağlanınca
    # WAL geçişi ve CREATE, öteki thread'in yazma işlemiyle çakışıp "database is locked" veriyordu
    if path not in _initialized:
        with _write_lock:
            if path not in _initialized:
                conn.execute("PRAGMA journal_mode = WAL")
                conn.executescript(SCHEMA)
                _migrate(conn)
                conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
                _initialized.add(path)
    return conn


def _now_ms() -> int:
    return int(time.time() * 1000)


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def _transaction(fn):
    with _write_lock:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                result = fn(conn)
                conn.execute("COMMIT")
                return result
            except BaseException:
                conn.execute("ROLLBACK")
                raise
        finally:
            conn.close()


def _read(fn):
    conn = _connect()
    try:
        return fn(conn)
    finally:
        conn.close()


# ---------------------------------------------------------------------- hafıza
def get_memory(user_id: str, scope: str, fingerprint: str) -> dict | None:
    """Hafıza; yoksa ya da başka bir trend/kural parmak iziyle yazılmışsa `None` (= sessiz baseline, tarayıcıda hafızanın silinmesi)."""
    uid = safe_user_id(user_id)

    def run(conn):
        row = conn.execute("SELECT fingerprint, data FROM memory WHERE user_id = ? AND scope = ?", (uid, scope)).fetchone()
        if row is None or row["fingerprint"] != fingerprint:
            return None
        return json.loads(row["data"])

    return _read(run)


def _write_notices(conn, uid: str, account_id: str, notices: list[dict], batch: str, at: int, extra) -> None:
    """Geçmiş satırları, `extra(conn, ids)` ve hesap başına sınır; çağıranın işlemi içinde."""
    ids: list[int] = []
    for n in notices:
        cur = conn.execute(
            "INSERT INTO history (user_id, account_id, key, symbol, form, tf, side, events, channels, at, batch, trade) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (uid, account_id, n["key"], n["symbol"], n["form"], n["tf"], n["side"], _json(n["events"]), _json(n["channels"]), at, batch, _json(n["trade"]) if n.get("trade") else None),
        )
        ids.append(int(cur.lastrowid))
    if extra is not None:
        extra(conn, ids)
    if notices:
        conn.execute(
            "DELETE FROM history WHERE user_id = ? AND account_id = ? AND id NOT IN "
            "(SELECT id FROM history WHERE user_id = ? AND account_id = ? ORDER BY id DESC LIMIT ?)",
            (uid, account_id, uid, account_id, HISTORY_LIMIT),
        )


def save_result(user_id: str, account_id: str, scope: str, fingerprint: str, memory: dict, notices: list[dict], batch: str, at_ms: int | None = None, extra=None) -> int:
    """Hafıza ve bildirimler tek işlemde. Dönen: yazılan bildirim sayısı.
    `extra(conn, ids)` (FRM-82): aynı işlemde çalışır, `ids` = yazılan geçmiş kayıtlarının numaraları (Telegram kuyruğu için)."""
    uid = safe_user_id(user_id)
    at = at_ms if at_ms is not None else _now_ms()

    def run(conn):
        conn.execute(
            "INSERT INTO memory (user_id, scope, fingerprint, data, updated_at) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (user_id, scope) DO UPDATE SET fingerprint = excluded.fingerprint, data = excluded.data, updated_at = excluded.updated_at",
            (uid, scope, fingerprint, _json(memory), at),
        )
        _write_notices(conn, uid, account_id, notices, batch, at, extra)
        return len(notices)

    return _transaction(run)


# ---------------------------------------------------------------------- girilen işlemler (FRM-86)
def get_entered_memory(user_id: str) -> dict[str, dict]:
    """İşlem anahtarı → bildirilmiş ya da sessizce hatırlanmış olaylar (`EnteredSeen`)."""
    uid = safe_user_id(user_id)
    return _read(lambda conn: {r["key"]: json.loads(r["data"]) for r in conn.execute("SELECT key, data FROM entered_memory WHERE user_id = ?", (uid,))})


def save_entered(user_id: str, account_id: str, key: str, seen: dict, notices: list[dict], extra=None) -> None:
    """Bir işlemin hafızası ve bildirimi tek işlemde: yeniden başlatma bildirimi ne kaybeder ne tekrarlar."""
    uid = safe_user_id(user_id)
    at = _now_ms()

    def run(conn):
        conn.execute(
            "INSERT INTO entered_memory (user_id, key, data, updated_at) VALUES (?,?,?,?) "
            "ON CONFLICT (user_id, key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
            (uid, key, _json(seen), at),
        )
        _write_notices(conn, uid, account_id, notices, "single", at, extra)

    _transaction(run)


def drop_entered_memory(user_id: str, keys: list[str]) -> None:
    uid = safe_user_id(user_id)
    if keys:
        _transaction(lambda conn: conn.executemany("DELETE FROM entered_memory WHERE user_id = ? AND key = ?", [(uid, k) for k in keys]))


def get_entered_orders(user_id: str) -> dict[str, dict | None]:
    """Emir anahtarı → worker'ın gördüğü dolum (`{trade, filledAt}`); `None` = tarama emri girişten önce gördü, henüz dolmadı."""
    uid = safe_user_id(user_id)
    return _read(lambda conn: {r["order_key"]: None if r["data"] is None else json.loads(r["data"]) for r in conn.execute("SELECT order_key, data FROM entered_orders WHERE user_id = ?", (uid,))})


def save_entered_orders(user_id: str, states: list[dict]) -> None:
    """Taramadaki emir durumları. İlk dolum kalır. Beklerken görülmüş emrin işlemi boş hafızayla başlar: dolumla sonraki kontrol arasındaki TP/Stop da
    bildirilir; ilk kez dolmuş görülen emir hafızasız kalır (sessiz ilk bakış, geriye dönük bildirim yok)."""
    uid = safe_user_id(user_id)
    if not states:
        return
    at = _now_ms()

    def run(conn):
        for s in states:
            row = conn.execute("SELECT data FROM entered_orders WHERE user_id = ? AND order_key = ?", (uid, s["key"])).fetchone()
            if s["trade"] is None:
                conn.execute("INSERT OR IGNORE INTO entered_orders (user_id, order_key, data, updated_at) VALUES (?,?,NULL,?)", (uid, s["key"], at))
                continue
            if row is not None and row["data"] is not None:
                continue
            conn.execute("INSERT OR REPLACE INTO entered_orders (user_id, order_key, data, updated_at) VALUES (?,?,?,?)", (uid, s["key"], _json({"trade": s["trade"], "filledAt": s["filledAt"]}), at))
            if row is not None:
                conn.execute("INSERT OR IGNORE INTO entered_memory (user_id, key, data, updated_at) VALUES (?,?,?,?)", (uid, s["trade"]["key"], _json({"events": [], "final": False}), at))

    _transaction(run)


def drop_entered_orders(user_id: str, keys: list[str]) -> None:
    uid = safe_user_id(user_id)
    if keys:
        _transaction(lambda conn: conn.executemany("DELETE FROM entered_orders WHERE user_id = ? AND order_key = ?", [(uid, k) for k in keys]))


def prune_memory(user_id: str, account_id: str, keep_scopes: set[str]) -> int:
    """Artık alarm ürünü olmayanların hafızasını siler (tarayıcıdaki `stale` etkisi): yeniden açılınca sessizce yeniden hatırlanır.
    `account_id` verilirse yalnız o hesabın kapsamları (`hesap|ürün`) incelenir."""
    uid = safe_user_id(user_id)
    prefix = f"{account_id}|"

    def run(conn):
        rows = conn.execute("SELECT scope FROM memory WHERE user_id = ?", (uid,)).fetchall()
        gone = [r["scope"] for r in rows if r["scope"].startswith(prefix) and r["scope"] not in keep_scopes]
        for scope in gone:
            conn.execute("DELETE FROM memory WHERE user_id = ? AND scope = ?", (uid, scope))
        return len(gone)

    return _transaction(run)


def memory_accounts(user_id: str) -> set[str]:
    """Hafızası olan hesaplar (kapsamın `hesap|` ön eki)."""
    uid = safe_user_id(user_id)
    return _read(lambda conn: {r["scope"].split("|", 1)[0] for r in conn.execute("SELECT scope FROM memory WHERE user_id = ?", (uid,))})


# ---------------------------------------------------------------------- geçmiş
def _trade(row) -> dict | None:
    """İşlem bloğu (giriş/stop/hedef; FRM-82); yoksa `None`."""
    return json.loads(row["trade"]) if row["trade"] else None


def list_history(user_id: str, account_id: str, limit: int = HISTORY_LIMIT) -> list[dict]:
    uid = safe_user_id(user_id)

    def run(conn):
        rows = conn.execute("SELECT * FROM history WHERE user_id = ? AND account_id = ? ORDER BY id DESC LIMIT ?", (uid, account_id, limit)).fetchall()
        return [{**{k: r[k] for k in ("id", "key", "symbol", "form", "tf", "side", "at", "batch")}, "events": json.loads(r["events"]), "channels": json.loads(r["channels"]), "trade": _trade(r)} for r in rows]

    return _read(run)


def get_history_entry(user_id: str, entry_id: int) -> dict | None:
    """Bir kullanıcının geçmiş kaydı (`GET /api/me/formation-alarm/entry/{id}`); başkasının ya da olmayan kayıt `None`."""
    uid = safe_user_id(user_id)

    def run(conn):
        r = conn.execute("SELECT * FROM history WHERE id = ? AND user_id = ?", (entry_id, uid)).fetchone()
        if r is None:
            return None
        return {**{k: r[k] for k in ("id", "account_id", "key", "symbol", "form", "tf", "side", "at", "batch")}, "events": json.loads(r["events"]), "channels": json.loads(r["channels"]), "trade": _trade(r)}

    return _read(run)


def list_history_since(user_id: str, account_id: str, since_id: int = 0, limit: int = HISTORY_LIMIT) -> list[dict]:
    """FRM-84: Einträge mit Nummer > `since_id`, neueste zuerst (das Gerät fragt damit „seit dem letzten Öffnen“)."""
    uid = safe_user_id(user_id)

    def run(conn):
        rows = conn.execute("SELECT * FROM history WHERE user_id = ? AND account_id = ? AND id > ? ORDER BY id DESC LIMIT ?", (uid, account_id, since_id, limit)).fetchall()
        return [{**{k: r[k] for k in ("id", "account_id", "key", "symbol", "form", "tf", "side", "at", "batch")}, "events": json.loads(r["events"]), "channels": json.loads(r["channels"]), "trade": _trade(r)} for r in rows]

    return _read(run)


def latest_history_id(user_id: str, account_id: str) -> int:
    uid = safe_user_id(user_id)
    return _read(lambda conn: int(conn.execute("SELECT COALESCE(MAX(id), 0) FROM history WHERE user_id = ? AND account_id = ?", (uid, account_id)).fetchone()[0]))


def clear_history(user_id: str, account_id: str) -> int:
    """FRM-84: leert den Verlauf eines Kontos dieses Benutzers; die Hafızası (`memory`) bleibt, sonst käme Gemeldetes noch einmal."""
    uid = safe_user_id(user_id)
    return _transaction(lambda conn: conn.execute("DELETE FROM history WHERE user_id = ? AND account_id = ?", (uid, account_id)).rowcount)


def count_history(user_id: str, account_id: str) -> int:
    uid = safe_user_id(user_id)
    return _read(lambda conn: conn.execute("SELECT COUNT(*) FROM history WHERE user_id = ? AND account_id = ?", (uid, account_id)).fetchone()[0])


# ---------------------------------------------------------------------- kesinti
def get_outage(user_id: str, account_id: str) -> dict:
    uid = safe_user_id(user_id)

    def run(conn):
        row = conn.execute("SELECT failures, state, slot, last_ok FROM outage WHERE user_id = ? AND account_id = ?", (uid, account_id)).fetchone()
        return {"failures": row["failures"], "state": row["state"], "slot": row["slot"], "last_ok": row["last_ok"]} if row else {"failures": 0, "state": "ok", "slot": 0, "last_ok": 0}

    return _read(run)


def set_outage(user_id: str, account_id: str, failures: int, state: str, slot: int = 0, extra=None, last_ok: int = 0) -> None:
    uid = safe_user_id(user_id)

    def run(conn):
        conn.execute(
            "INSERT INTO outage (user_id, account_id, failures, state, slot, last_ok, updated_at) VALUES (?,?,?,?,?,?,?) "
            "ON CONFLICT (user_id, account_id) DO UPDATE SET failures = excluded.failures, state = excluded.state, slot = excluded.slot, last_ok = excluded.last_ok, updated_at = excluded.updated_at",
            (uid, account_id, failures, state, slot, last_ok, _now_ms()),
        )
        if extra is not None:
            extra(conn)  # FRM-82: kesinti mesajı aynı işlemde kuyruğa

    _transaction(run)
