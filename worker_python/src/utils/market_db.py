# src/utils/market_db.py
"""Analiz sayfasının veritabanı (SQLite, data/market.sqlite; docs/analyse-regeln.md §3).

VPS hesap yapmaz, yalnızca saklar ve verir: mumlar ve hangi aralıkların ne durumda olduğu
(rate_coverage), hesabın tüm deal'leri ve eşitlenmiş aralıklar (deal_coverage), bölge kaydı
(magic ↔ bölge, silinmiş bölgeler dahil) ve her kaydedilen bölge ayarı, broker saat farkı ölçümleri.

Kurallar:
- Zamanlar MT5 zamanıdır (saniye), dönüştürülmez.
- Aralıklar yarı açıktır: [from_t, to_t).
- Tek bekleme ayarı sqlite3.connect(timeout=10); ayrıca busy_timeout pragması YOK (meşgul
  işleyicisini değiştirirdi).
- Yazmalar modül genelindeki kilit arkasında, işlem başına tek transaction.
- Şema sürümü PRAGMA user_version'da. Göç öncesi yedek alınır, göç tek transaction'dır; başarısız
  olursa eski sürüm kalır, veri uçları 503 döner, işlem (bot) etkilenmez.
"""
import glob
import json
import os
import shutil
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone

from src.utils import clean_days, paths

DB_FILENAME = "market.sqlite"
BUSY_TIMEOUT_SEC = 10
BACKUP_KEEP = 7
# Başarısız günlük yedek (disk dolu) en erken bu kadar sonra yeniden denenir (1227-A3.24)
BACKUP_RETRY_SEC = 3600
# Veritabanı bu boyutu aşınca yeni mum saklanmaz (deal arşivi küçüktür, devam eder)
MAX_MB_DEFAULT = 10000
# "Mevcut değil" aralıkları bu kadar sonra yeniden denenir
UNAVAILABLE_RETRY_SEC = 24 * 3600

STATE_COMPLETE = "complete"
STATE_GAP = "gap_confirmed"
STATE_UNAVAILABLE = "unavailable"
COVERED_STATES = (STATE_COMPLETE, STATE_GAP)
# BKT-22: Version der Tick-Statistik (1 = ahi/alo/g); ältere Abdeckung wird einmal neu geholt
TICK_STATS_VERSION = 1

_WRITE_LOCK = threading.Lock()
# Yedek yazıcıları kilitlemez (SQLite backup API'si tutarlı kopya verir); yalnızca iki yedek aynı anda olmasın
_BACKUP_LOCK = threading.Lock()
_ready_paths: set[str] = set()
_backup_failed_at: dict[str, float] = {}  # veritabanı yolu → son başarısız günlük yedek
_backup_clock = time.monotonic


class MarketDbUnavailable(Exception):
    """Veritabanı kullanılamıyor (ör. başarısız göç). Veri uçları 503 döner."""


def _stored_account_servers() -> dict[str, str]:
    """accounts.json: hesap kimliği → MT5 sunucusu (boş sunucu yok sayılır). Dosya yoksa: hesap yok ({}).
    Dosya var ama okunamıyorsa (bozuk, yarım yazılmış) hata verir: göç geri alınır ve sonra yeniden denenir."""
    path = os.path.join(paths.CONFIGS_DIR, "accounts.json")
    if not os.path.exists(path):
        return {}
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    accounts = data.get("accounts", []) if isinstance(data, dict) else data
    return {str(a.get("id")): str(a.get("server") or "").strip() for a in accounts if isinstance(a, dict)}


def _csv_imports_add_server(conn):
    """SW / 1107-A6.2: CSV aktarmaları hesaba değil MT5 sunucusuna bağlanır.

    Tekrar çalışması zarar vermez: sütun varsa eklenmez, yalnız `server IS NULL` satırlar doldurulur,
    hiçbir satır silinmez. Hesabı artık olmayan (ya da sunucusu boş) aktarma NULL kalır; yalnız admin görür."""
    if "server" not in {row[1] for row in conn.execute("PRAGMA table_info(csv_imports)")}:
        conn.execute("ALTER TABLE csv_imports ADD COLUMN server TEXT")
    conn.execute("CREATE INDEX IF NOT EXISTS csv_imports_server ON csv_imports (server, symbol, timeframe)")
    pending = conn.execute("SELECT import_id, account_id FROM csv_imports WHERE server IS NULL").fetchall()
    if not pending:
        return
    servers = _stored_account_servers()  # okunamıyorsa göç geri alınır, hiçbir aktarma sessizce sunucusuz kalmaz
    for row in pending:
        server = servers.get(str(row[1]))
        if server:
            conn.execute("UPDATE csv_imports SET server=? WHERE import_id=?", (server, row[0]))


# Göçler: sürüm N, MIGRATIONS[N-1]'deki komutlarla kurulur. Var olan bir göç asla değiştirilmez.
# Bir giriş SQL metni ya da `fn(conn)` olabilir (veri doldurma).
MIGRATIONS: list[list] = [
    [
        """CREATE TABLE rates (
            source TEXT NOT NULL, symbol TEXT NOT NULL, timeframe INTEGER NOT NULL,
            t_mt5 INTEGER NOT NULL, o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL,
            c REAL NOT NULL, tick_volume INTEGER, spread INTEGER,
            PRIMARY KEY (source, symbol, timeframe, t_mt5)
        ) WITHOUT ROWID""",
        """CREATE TABLE rate_coverage (
            source TEXT NOT NULL, symbol TEXT NOT NULL, timeframe INTEGER NOT NULL,
            from_t INTEGER NOT NULL, to_t INTEGER NOT NULL, state TEXT NOT NULL,
            checked_at INTEGER NOT NULL
        )""",
        "CREATE INDEX rate_coverage_key ON rate_coverage (source, symbol, timeframe, from_t)",
        """CREATE TABLE symbol_meta (
            source TEXT NOT NULL, symbol TEXT NOT NULL, digits INTEGER, point REAL,
            updated_at INTEGER NOT NULL, PRIMARY KEY (source, symbol)
        )""",
        """CREATE TABLE broker_offset_log (
            server TEXT NOT NULL, observed_utc INTEGER NOT NULL, offset_sec INTEGER NOT NULL
        )""",
        "CREATE INDEX broker_offset_log_server ON broker_offset_log (server, observed_utc)",
        """CREATE TABLE deals (
            account_id TEXT NOT NULL, ticket INTEGER NOT NULL, "order" INTEGER, position_id INTEGER,
            t_mt5 INTEGER NOT NULL, time_msc INTEGER, type INTEGER, entry INTEGER, magic INTEGER,
            symbol TEXT, volume REAL, price REAL, profit REAL, commission REAL, swap REAL,
            fee REAL, comment TEXT, reason INTEGER,
            PRIMARY KEY (account_id, ticket)
        )""",
        "CREATE INDEX deals_time ON deals (account_id, t_mt5)",
        "CREATE INDEX deals_position ON deals (account_id, position_id)",
        """CREATE TABLE deal_coverage (
            account_id TEXT NOT NULL, from_t INTEGER NOT NULL, to_t INTEGER NOT NULL,
            synced_at INTEGER NOT NULL
        )""",
        """CREATE TABLE account_meta (
            account_id TEXT PRIMARY KEY, currency TEXT, balance REAL, margin_mode INTEGER,
            updated_at INTEGER NOT NULL
        )""",
        """CREATE TABLE zone_registry (
            account_id TEXT NOT NULL, magic INTEGER NOT NULL, zone_id TEXT, symbol TEXT,
            label TEXT, created_at INTEGER NOT NULL, deleted_at INTEGER,
            PRIMARY KEY (account_id, magic)
        )""",
        """CREATE TABLE zone_config_versions (
            account_id TEXT NOT NULL, magic INTEGER NOT NULL, version INTEGER NOT NULL,
            config_json TEXT NOT NULL, valid_from INTEGER NOT NULL,
            PRIMARY KEY (account_id, magic, version)
        )""",
    ],
    [
        # B9 / BKT-05: CSV-Importe. Kerzen eines Imports liegen in `rates` mit source = "csv:<import_id>".
        """CREATE TABLE csv_imports (
            import_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, symbol TEXT NOT NULL,
            timeframe INTEGER NOT NULL, filename TEXT, status TEXT NOT NULL,
            size_bytes INTEGER NOT NULL, received_bytes INTEGER NOT NULL DEFAULT 0,
            next_chunk INTEGER NOT NULL DEFAULT 0, offset_sec INTEGER NOT NULL DEFAULT 0,
            bars INTEGER, first_t INTEGER, last_t INTEGER, gaps INTEGER,
            created_at INTEGER NOT NULL, committed_at INTEGER
        )""",
        "CREATE INDEX csv_imports_account ON csv_imports (account_id, symbol, timeframe)",
    ],
    [
        # B8 / BKT-11: sahibi doğrulanmış kullanıcı; hesaplardan bağımsız parametre kopyaları.
        """CREATE TABLE backtest_presets (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
            payload TEXT NOT NULL, created_at INTEGER NOT NULL
        )""",
        "CREATE INDEX backtest_presets_owner ON backtest_presets (owner, created_at)",
    ],
    [
        # BKT-05: per-row UTC offsets are supplied by the file, not guessed from today's clock.
        "ALTER TABLE csv_imports ADD COLUMN offset_mode TEXT NOT NULL DEFAULT 'fixed'",
    ],
    [
        # BKT-14: gespeicherte Live-Backtest-Vergleiche; `payload` ist das vollständige, geprüfte JSON.
        """CREATE TABLE backtest_reports (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL,
            account_id TEXT NOT NULL, period_from INTEGER NOT NULL, period_to INTEGER NOT NULL,
            worker_version TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL,
            symbol_count INTEGER NOT NULL, passed_count INTEGER NOT NULL
        )""",
        "CREATE INDEX backtest_reports_owner ON backtest_reports (owner, created_at)",
    ],
    [
        # BKT-19: Minuten-Spread aus Ticks. Eigene Tabellen, weil store_rates die Kerzenzeilen ersetzt (INSERT OR
        # REPLACE) und die Tick-Spalten sonst verloren gingen; die Tick-Abdeckung lebt unabhängig von der Kerzen-Abdeckung.
        """CREATE TABLE tick_spread (
            source TEXT NOT NULL, symbol TEXT NOT NULL, t_mt5 INTEGER NOT NULL,
            sa REAL NOT NULL, sx INTEGER NOT NULL, n INTEGER NOT NULL,
            PRIMARY KEY (source, symbol, t_mt5)
        ) WITHOUT ROWID""",
        """CREATE TABLE tick_spread_coverage (
            source TEXT NOT NULL, symbol TEXT NOT NULL,
            from_t INTEGER NOT NULL, to_t INTEGER NOT NULL, state TEXT NOT NULL, checked_at INTEGER NOT NULL
        )""",
        "CREATE INDEX tick_spread_coverage_key ON tick_spread_coverage (source, symbol, from_t)",
    ],
    [
        # BKT-20: Tick-Replay. Die Ticks der Rollover-/Sprung-Minuten (Blob: zlib(JSON [ms[], bid[], ask[]]), Preise in
        # ganzen Punkten); `replay` in der Abdeckung = der Bereich ist auch auf Replay-Minuten geprüft (0 = nur BKT-19).
        """CREATE TABLE tick_replay (
            source TEXT NOT NULL, symbol TEXT NOT NULL, t_mt5 INTEGER NOT NULL,
            kind TEXT NOT NULL, ticks BLOB NOT NULL,
            PRIMARY KEY (source, symbol, t_mt5)
        ) WITHOUT ROWID""",
        "ALTER TABLE tick_spread_coverage ADD COLUMN replay INTEGER NOT NULL DEFAULT 0",
    ],
    [
        # ANA-07: SL/TP der Eröffnungsorder je Position (history_orders_get). Eine Zeile = nachgeschlagen;
        # sl/tp NULL = die Order trug keinen Wert oder ist nicht mehr in der MT5-Historie.
        """CREATE TABLE position_orders (
            account_id TEXT NOT NULL, position_id INTEGER NOT NULL, sl REAL, tp REAL,
            looked_up_at INTEGER NOT NULL, PRIMARY KEY (account_id, position_id)
        )""",
    ],
    [
        # BKT-22: Ask-Extreme (ganze Punkte, nur Ticks in der Minute), Kursraster der Minute (1 = keins) und die
        # Version der Tick-Statistik in der Abdeckung (0 = Stand von BKT-19/20, wird einmal neu geholt). NULL = unbekannt.
        "ALTER TABLE tick_spread ADD COLUMN ahi INTEGER",
        "ALTER TABLE tick_spread ADD COLUMN alo INTEGER",
        "ALTER TABLE tick_spread ADD COLUMN g INTEGER",
        "ALTER TABLE tick_spread_coverage ADD COLUMN stats INTEGER NOT NULL DEFAULT 0",
    ],
    [
        # 1107-A6.2: CSV-Importe gehören dem MT5-Server; Konten desselben Servers teilen sie.
        _csv_imports_add_server,
        # 1107-A6.3: Ein Konto-Löschen lässt das Archiv stehen. Diese Notiz merkt sich den Besitzer, damit ein anderer
        # Benutzer, der dieselbe Kennung neu anlegt, das Archiv nicht erbt (claim_account).
        "CREATE TABLE IF NOT EXISTS deleted_accounts (account_id TEXT PRIMARY KEY, owner TEXT NOT NULL, deleted_at INTEGER NOT NULL)",
    ],
    [
        # BKT-24 / 1111-K1.3: beendete Pending Orders (Typ 2-5) je Konto. Offene Orders werden nie gespeichert (sie
        # kommen bei jeder Anfrage frisch aus orders_get). live_order_coverage: "in diesem Bereich sind alle zu
        # irgendeinem Zeitpunkt wartenden und beendeten Orders gespeichert".
        """CREATE TABLE IF NOT EXISTS live_orders (
            account_id TEXT NOT NULL, ticket INTEGER NOT NULL, time_setup INTEGER, time_setup_msc INTEGER NOT NULL,
            time_done INTEGER, time_done_msc INTEGER NOT NULL, type INTEGER, state INTEGER, reason INTEGER,
            magic INTEGER, symbol TEXT, volume_initial REAL, volume_current REAL, price_open REAL, sl REAL, tp REAL,
            comment TEXT, position_id INTEGER, PRIMARY KEY (account_id, ticket)
        )""",
        "CREATE INDEX IF NOT EXISTS live_orders_setup ON live_orders (account_id, time_setup)",
        "CREATE INDEX IF NOT EXISTS live_orders_done ON live_orders (account_id, time_done)",
        """CREATE TABLE IF NOT EXISTS live_order_coverage (
            account_id TEXT NOT NULL, from_t INTEGER NOT NULL, to_t INTEGER NOT NULL, synced_at INTEGER NOT NULL
        )""",
    ],
    [
        # 1112-D1: Bis hierher wurden Strecken ohne M1-Kerzen als bestätigte Pause gespeichert, auch wenn Ticks da waren
        # (Terminal hatte die Kerzen nicht gebaut) und nie wieder gefragt. Alle Pausen (nicht von CSV-Importen) werden
        # gelöscht; Kerzen bleiben. Die nächste Anfrage fragt nur diese Lücken neu und bewertet sie mit der Tick-Probe
        # (Wochenenden werden wieder Pausen). Vor der Migration wird gesichert.
        "DELETE FROM rate_coverage WHERE state = 'gap_confirmed' AND source NOT LIKE 'csv:%'",
    ],
]
SCHEMA_VERSION = len(MIGRATIONS)


# --------------------------------------------------------------------------- dosya ve bağlantı
def db_path() -> str:
    return os.path.join(paths.DATA_DIR, DB_FILENAME)


def backups_dir() -> str:
    return os.path.join(paths.DATA_DIR, "backups")


def max_bytes() -> int:
    try:
        mb = float(os.getenv("MARKET_DB_MAX_MB", MAX_MB_DEFAULT))
    except ValueError:
        mb = MAX_MB_DEFAULT
    return int(mb * 1024 * 1024)


def size_bytes() -> int:
    path = db_path()
    total = 0
    for p in (path, path + "-wal"):
        try:
            total += os.path.getsize(p)
        except FileNotFoundError:
            # exists()+getsize() ist nicht atomar: SQLite löscht die -wal-Datei beim Checkpoint
            # dazwischen (HTTP 500 auf /rates). Fehlende Datei zählt als 0 Byte.
            pass
    return total


def is_full() -> bool:
    return size_bytes() >= max_bytes()


def _open(path: str) -> sqlite3.Connection:
    try:
        conn = sqlite3.connect(path, timeout=BUSY_TIMEOUT_SEC, isolation_level=None)
    except sqlite3.Error as exc:
        raise MarketDbUnavailable(f"Veritabanı açılamadı: {exc}") from exc
    conn.row_factory = sqlite3.Row
    return conn


def _migrate(path: str):
    """Şemayı güncel sürüme getirir. Hata → eski sürüm kalır, MarketDbUnavailable."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    existed = os.path.exists(path)
    conn = _open(path)
    try:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise MarketDbUnavailable(
                f"Veritabanı sürümü {version}, bu worker {SCHEMA_VERSION}'i tanıyor; worker'ı güncelleyin."
            )
        if version == SCHEMA_VERSION:
            conn.execute("PRAGMA journal_mode=WAL")
            return
        if existed and version > 0:
            backup(tag=f"pre-v{SCHEMA_VERSION}")
        if version == 0:
            # İlk tablodan önce: sonradan değiştirilemez (VACUUM gerekir)
            conn.execute("PRAGMA auto_vacuum=INCREMENTAL")
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("BEGIN IMMEDIATE")
        try:
            for target in range(version + 1, SCHEMA_VERSION + 1):
                for statement in MIGRATIONS[target - 1]:
                    if callable(statement):
                        statement(conn)
                    else:
                        conn.execute(statement)
            conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            conn.execute("COMMIT")
        except Exception as exc:
            conn.execute("ROLLBACK")
            raise MarketDbUnavailable(f"Veritabanı göçü başarısız (sürüm {version} kaldı): {exc}") from exc
    finally:
        conn.close()


def _ensure_ready() -> str:
    path = db_path()
    if path not in _ready_paths:
        with _WRITE_LOCK:
            if path not in _ready_paths:
                try:
                    _migrate(path)
                except sqlite3.Error as exc:  # kilitli, disk dolu, bozuk dosya …
                    raise MarketDbUnavailable(f"Veritabanı hazırlanamadı: {exc}") from exc
                _ready_paths.add(path)
    _daily_backup()
    return path


@contextmanager
def reading():
    conn = _open(_ensure_ready())
    try:
        yield conn
    except sqlite3.Error as exc:
        raise MarketDbUnavailable(f"Veritabanı okunamadı: {exc}") from exc
    finally:
        conn.close()


@contextmanager
def writing():
    """Kilit + tek transaction; hata olursa geri alınır. SQLite hataları → MarketDbUnavailable."""
    path = _ensure_ready()
    with _WRITE_LOCK:
        conn = _open(path)
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                yield conn
            except BaseException:
                conn.execute("ROLLBACK")
                raise
            conn.execute("COMMIT")
        except sqlite3.Error as exc:
            raise MarketDbUnavailable(f"Veritabanına yazılamadı: {exc}") from exc
        finally:
            conn.close()


def reset_cache():
    """Testler ve geri yükleme için: bir sonraki erişimde şema yeniden kontrol edilir."""
    _ready_paths.clear()


# --------------------------------------------------------------------------- yedek
def _today() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d")


def backup(tag: str | None = None) -> str | None:
    """Connection.backup ile tutarlı kopya: data/backups/market-YYYYMMDD[-tag].sqlite. En yeni 7 kalır."""
    path = db_path()
    if not os.path.exists(path):
        return None
    os.makedirs(backups_dir(), exist_ok=True)
    name = f"market-{_today()}" + (f"-{tag}" if tag else "") + ".sqlite"
    target = os.path.join(backups_dir(), name)
    src = _open(path)
    try:
        dst = sqlite3.connect(target + ".tmp")
        try:
            src.backup(dst)
        finally:
            dst.close()
        os.replace(target + ".tmp", target)
    except BaseException:
        for leftover in (target + ".tmp", target + ".tmp-journal"):
            try:
                os.remove(leftover)
            except OSError:
                pass  # asıl hata yukarı gider
        raise
    finally:
        src.close()
    for old in sorted(glob.glob(os.path.join(backups_dir(), "market-*.sqlite")))[:-BACKUP_KEEP]:
        os.remove(old)
    return target


def _daily_backup():
    """Günde bir yedek (o gün ilk erişimde). Yedek hatası veriyi asla engellemez.

    Başarısız yedek BACKUP_RETRY_SEC dolmadan yeniden denenmez; hata, bir sonraki başarıya kadar bir kez loglanır."""
    if os.path.exists(os.path.join(backups_dir(), f"market-{_today()}.sqlite")):
        return
    path = db_path()
    if not _BACKUP_LOCK.acquire(blocking=False):
        return  # başka bir istek şu an yedekliyor
    try:
        failed = _backup_failed_at.get(path)
        if failed is not None and _backup_clock() - failed < BACKUP_RETRY_SEC:
            return
        try:
            backup()
            _backup_failed_at.pop(path, None)
        except Exception as exc:  # noqa: BLE001
            if failed is None:
                print(f"⚠️ [MARKET-DB] Günlük yedek alınamadı: {exc}")
            _backup_failed_at[path] = _backup_clock()
    finally:
        _BACKUP_LOCK.release()


def restore(backup_file: str):
    """Yedeği geri yükler (worker çalışırken de: aynı kilit). Mevcut dosya .broken olarak kalır."""
    if not os.path.exists(backup_file):
        raise FileNotFoundError(backup_file)
    path = db_path()
    with _WRITE_LOCK:
        for suffix in ("-wal", "-shm"):
            if os.path.exists(path + suffix):
                os.remove(path + suffix)
        if os.path.exists(path):
            shutil.move(path, path + ".broken")
        src = sqlite3.connect(backup_file)
        dst = sqlite3.connect(path)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()
        _ready_paths.discard(path)
        clean_days.clear()


# --------------------------------------------------------------------------- aralıklar
def subtract(ranges: list[tuple[int, int]], cut: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """ranges − cut (yarı açık aralıklar), sıralı."""
    result = []
    cut = sorted(cut)
    for a, b in ranges:
        pos = a
        for x, y in cut:
            if y <= pos or x >= b:
                continue
            if x > pos:
                result.append((pos, x))
            pos = max(pos, y)
            if pos >= b:
                break
        if pos < b:
            result.append((pos, b))
    return result


def _replace_segment(conn, table: str, where: str, args: tuple, a: int, b: int, values: dict, merge_key: str):
    """[a, b) aralığını yeni değerle yazar: çakışan satırlar kırpılır, eşit komşular birleşir."""
    rows = [dict(r) for r in conn.execute(
        f"SELECT rowid AS rid, * FROM {table} WHERE {where} AND to_t >= ? AND from_t <= ?", (*args, a, b)
    )]
    lo, hi = a, b
    for row in rows:
        conn.execute(f"DELETE FROM {table} WHERE rowid = ?", (row["rid"],))
        keys = (merge_key,) if isinstance(merge_key, str) else merge_key
        same = all(row[k] == values[k] for k in keys)
        if same and values.get("state") == STATE_UNAVAILABLE:
            # 1227-A3.35: "mevcut değil" 24 saat sayacı taşır; farklı zamanda denetlenen komşu kendi zamanını korur
            same = row["checked_at"] == values["checked_at"]
        if same:  # aynı durumdaki komşu veya çakışan satır birleşir
            lo, hi = min(lo, row["from_t"]), max(hi, row["to_t"])
            continue
        rest = {k: v for k, v in row.items() if k not in ("rid", "from_t", "to_t")}
        for x, y in subtract([(row["from_t"], row["to_t"])], [(a, b)]):
            _insert(conn, table, {**rest, "from_t": x, "to_t": y})
    _insert(conn, table, {**values, "from_t": lo, "to_t": hi})


def _insert(conn, table: str, row: dict):
    cols = ", ".join(f'"{k}"' for k in row)
    conn.execute(f"INSERT INTO {table} ({cols}) VALUES ({', '.join('?' for _ in row)})", tuple(row.values()))


# --------------------------------------------------------------------------- mumlar
def rate_coverage(source: str, symbol: str, timeframe: int, a: int, b: int) -> list[dict]:
    with reading() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT from_t, to_t, state, checked_at FROM rate_coverage "
            "WHERE source=? AND symbol=? AND timeframe=? AND to_t > ? AND from_t < ? ORDER BY from_t",
            (source, symbol, timeframe, a, b),
        )]


def rate_coverage_union(sources: list[str], symbol: str, timeframe: int, a: int, b: int) -> list[dict]:
    """Abdeckung mehrerer Quellen (CSV-Serie) im Bereich; die Aufrufer vereinigen die abgedeckten Teile selbst."""
    marks = ",".join("?" for _ in sources)
    with reading() as conn:
        return [dict(r) for r in conn.execute(
            f"SELECT from_t, to_t, state, checked_at FROM rate_coverage WHERE source IN ({marks}) AND symbol=? "
            "AND timeframe=? AND to_t > ? AND from_t < ? ORDER BY from_t",
            (*sources, symbol, timeframe, a, b))]


def read_rates_union(sources: list[str], symbol: str, timeframe: int, a: int, b: int, limit: int) -> list[dict]:
    """Kerzen [a, b) aus mehreren Quellen; `sources` nach Vorrang (die erste gewinnt eine doppelte Minute).

    MIN(Rang) mit „bare columns“: SQLite liefert die übrigen Spalten aus der Zeile mit dem kleinsten Rang."""
    rank = "CASE source " + " ".join("WHEN ? THEN ?" for _ in sources) + " END"
    rank_args = [x for i, source in enumerate(sources) for x in (source, i)]
    marks = ",".join("?" for _ in sources)
    with reading() as conn:
        rows = conn.execute(
            "SELECT t_mt5 AS time, o AS open, h AS high, l AS low, c AS close, tick_volume, spread, "
            f"MIN({rank}) AS rank FROM rates WHERE source IN ({marks}) AND symbol=? AND timeframe=? "
            "AND t_mt5 >= ? AND t_mt5 < ? GROUP BY t_mt5 ORDER BY t_mt5 LIMIT ?",
            (*rank_args, *sources, symbol, timeframe, a, b, limit)).fetchall()
    return [{k: r[k] for k in r.keys() if k != "rank"} for r in rows]


def plan_rates(source: str, symbol: str, timeframe: int, a: int, b: int, now: float | None = None):
    """[a, b) için: MT5'ten alınacak parçalar ve henüz yeniden denenmeyecek "mevcut değil" parçaları."""
    now = time.time() if now is None else now
    covered, waiting = [], []
    for seg in rate_coverage(source, symbol, timeframe, a, b):
        if seg["state"] in COVERED_STATES:
            covered.append((seg["from_t"], seg["to_t"]))
        elif now - seg["checked_at"] < UNAVAILABLE_RETRY_SEC:
            x, y = max(a, seg["from_t"]), min(b, seg["to_t"])
            covered.append((x, y))
            waiting.append({"from": x, "to": y, "reason": STATE_UNAVAILABLE, "checked_at": seg["checked_at"]})
    return subtract([(a, b)], covered), waiting


def store_rates(source: str, symbol: str, timeframe: int, bars: list[dict], segments: list[tuple[int, int, str]],
                checked_at: int | None = None) -> bool:
    """Mumları ve aralık durumlarını tek transaction'da yazar. Veritabanı doluysa yazmaz → False."""
    if is_full():
        return False
    checked_at = int(time.time()) if checked_at is None else checked_at
    with writing() as conn:
        conn.executemany(
            "INSERT OR REPLACE INTO rates VALUES (?,?,?,?,?,?,?,?,?,?)",
            [(source, symbol, timeframe, int(r["time"]), r["open"], r["high"], r["low"], r["close"],
              r.get("tick_volume"), r.get("spread")) for r in bars],
        )
        for x, y, state in segments:
            if y > x:
                _replace_segment(
                    conn, "rate_coverage", "source=? AND symbol=? AND timeframe=?", (source, symbol, timeframe),
                    x, y, {"source": source, "symbol": symbol, "timeframe": timeframe, "state": state,
                           "checked_at": checked_at}, merge_key="state",
                )
    if timeframe == 300:  # FRM-73: gemerkte saubere Kerzen dieser Tage gelten nicht mehr (nach dem COMMIT)
        clean_days.forget(clean_scope(source, symbol), [(int(r["time"]), int(r["time"]) + 300) for r in bars]
                          + [(x, y) for x, y, _ in segments])
    return True


def clean_scope(source: str, symbol: str) -> tuple:
    """Schlüssel für `clean_days`: dieselbe Reihe in einer anderen Datenbankdatei ist eine andere."""
    return db_path(), source, symbol


def read_rates(source: str, symbol: str, timeframe: int, a: int, b: int, limit: int,
               with_ticks: bool = False) -> list[dict]:
    """Kerzen [a, b). `with_ticks` (nur M1): dazu sa/sx aus tick_spread (None ohne Tick-Daten)."""
    with reading() as conn:
        if with_ticks:
            return [dict(r) for r in conn.execute(
                "SELECT r.t_mt5 AS time, r.o AS open, r.h AS high, r.l AS low, r.c AS close, r.tick_volume, "
                "r.spread, t.sa AS sa, t.sx AS sx, t.ahi AS ahi, t.alo AS alo, t.g AS g FROM rates r LEFT JOIN tick_spread t "
                "ON t.source = r.source AND t.symbol = r.symbol AND t.t_mt5 = r.t_mt5 "
                "WHERE r.source=? AND r.symbol=? AND r.timeframe=? AND r.t_mt5 >= ? AND r.t_mt5 < ? "
                "ORDER BY r.t_mt5 LIMIT ?",
                (source, symbol, timeframe, a, b, limit),
            )]
        return [dict(r) for r in conn.execute(
            "SELECT t_mt5 AS time, o AS open, h AS high, l AS low, c AS close, tick_volume, spread "
            "FROM rates WHERE source=? AND symbol=? AND timeframe=? AND t_mt5 >= ? AND t_mt5 < ? "
            "ORDER BY t_mt5 LIMIT ?",
            (source, symbol, timeframe, a, b, limit),
        )]


# --------------------------------------------------------------------------- Tick-Spread (BKT-19)
def complete_candle_ranges(source: str, symbol: str, timeframe: int, a: int, b: int) -> list[tuple[int, int]]:
    """Teile von [a, b) mit Kerzen-Abdeckung `complete` (nur dort gibt es Kerzen, also Tick-Arbeit)."""
    return [(max(a, x["from_t"]), min(b, x["to_t"])) for x in rate_coverage(source, symbol, timeframe, a, b)
            if x["state"] == STATE_COMPLETE]


def plan_tick_spread(source: str, symbol: str, a: int, b: int, now: float | None = None, replay: bool = False):
    """[a, b) für M1: aus MT5 zu berechnende Teile und noch nicht erneut zu versuchende „nicht verfügbar“-Teile.

    `replay`: auch Bereiche, die nur für BKT-19 (ohne Replay-Minuten) gespeichert sind, werden noch einmal geholt."""
    now = time.time() if now is None else now
    with reading() as conn:
        segs = [dict(r) for r in conn.execute(
            "SELECT from_t, to_t, state, checked_at, replay, stats FROM tick_spread_coverage "
            "WHERE source=? AND symbol=? AND to_t > ? AND from_t < ? ORDER BY from_t", (source, symbol, a, b))]
    covered, waiting = [], []
    for seg in segs:
        if seg["state"] in COVERED_STATES:
            if seg["stats"] >= TICK_STATS_VERSION and (not replay or seg["replay"]):
                covered.append((seg["from_t"], seg["to_t"]))
        elif now - seg["checked_at"] < UNAVAILABLE_RETRY_SEC:
            x, y = max(a, seg["from_t"]), min(b, seg["to_t"])
            covered.append((x, y))
            waiting.append({"from": x, "to": y, "reason": STATE_UNAVAILABLE, "checked_at": seg["checked_at"]})
    todo = subtract(complete_candle_ranges(source, symbol, 60, a, b), covered)
    return todo, waiting


def store_tick_spread(source: str, symbol: str, rows: list[tuple],
                      segments: list[tuple[int, int, str]], checked_at: int | None = None,
                      replay_rows: list[tuple[int, str, bytes]] | None = None, replay: bool = False,
                      stats: bool = False) -> bool:
    """Minutenwerte (t, sa, sx, n[, ahi, alo, g]), Replay-Minuten (t, Art, Blob) und Abdeckung in einer Transaktion.

    `stats`: die Zeilen tragen ahi/alo/g (BKT-22), die Abdeckung bekommt TICK_STATS_VERSION. Datenbank voll → False."""
    if is_full():
        return False
    checked_at = int(time.time()) if checked_at is None else checked_at
    with writing() as conn:
        conn.executemany(
            "INSERT OR REPLACE INTO tick_spread (source, symbol, t_mt5, sa, sx, n, ahi, alo, g) VALUES (?,?,?,?,?,?,?,?,?)",
            [(source, symbol, int(r[0]), round(float(r[1]), 2), int(r[2]), int(r[3]),
              *((None if v is None else int(v)) for v in (tuple(r[4:7]) + (None, None, None))[:3])) for r in rows],
        )
        if replay_rows:
            conn.executemany(
                "INSERT OR REPLACE INTO tick_replay VALUES (?,?,?,?,?)",
                [(source, symbol, int(t), kind, blob) for t, kind, blob in replay_rows],
            )
        for x, y, state in segments:
            if y > x:
                _replace_segment(
                    conn, "tick_spread_coverage", "source=? AND symbol=?", (source, symbol), x, y,
                    {"source": source, "symbol": symbol, "state": state, "checked_at": checked_at,
                     "replay": 1 if replay else 0, "stats": TICK_STATS_VERSION if stats else 0},
                    merge_key=("state", "replay", "stats"),
                )
    return True


def read_tick_replay(source: str, symbol: str, a: int, b: int) -> list[tuple[int, str, bytes]]:
    """Replay-Minuten [a, b): (Minute, Art, Blob)."""
    with reading() as conn:
        return [(r["t_mt5"], r["kind"], bytes(r["ticks"])) for r in conn.execute(
            "SELECT t_mt5, kind, ticks FROM tick_replay WHERE source=? AND symbol=? AND t_mt5 >= ? AND t_mt5 < ? "
            "ORDER BY t_mt5", (source, symbol, a, b))]


def store_replay_minutes(source: str, symbol: str, rows: list[tuple[int, str, bytes]]) -> bool:
    """BKT-23: Trigger-Minuten (t, Art, Blob). Bestehende Zeilen (S/J aus BKT-20) werden nie überschrieben.

    Datenbank voll → False."""
    if is_full():
        return False
    if rows:
        with writing() as conn:
            conn.executemany(
                "INSERT OR IGNORE INTO tick_replay VALUES (?,?,?,?,?)",
                [(source, symbol, int(t), kind, blob) for t, kind, blob in rows],
            )
    return True


def tick_coverage_summary(source: str, symbol: str) -> list[dict]:
    with reading() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT state, replay, stats, MIN(from_t) AS first, MAX(to_t) AS last, COUNT(*) AS segments "
            "FROM tick_spread_coverage WHERE source=? AND symbol=? GROUP BY state, replay, stats "
            "ORDER BY state, replay, stats",
            (source, symbol))]


def save_symbol_meta(source: str, symbol: str, digits, point):
    with writing() as conn:
        conn.execute("INSERT OR REPLACE INTO symbol_meta VALUES (?,?,?,?,?)",
                     (source, symbol, digits, point, int(time.time())))


def symbol_meta(source: str, symbol: str) -> dict | None:
    with reading() as conn:
        row = conn.execute("SELECT digits, point FROM symbol_meta WHERE source=? AND symbol=?",
                           (source, symbol)).fetchone()
    return dict(row) if row else None


def coverage_summary(source: str, symbol: str) -> list[dict]:
    with reading() as conn:
        rows = conn.execute(
            "SELECT timeframe, state, MIN(from_t) AS first, MAX(to_t) AS last, COUNT(*) AS segments "
            "FROM rate_coverage WHERE source=? AND symbol=? GROUP BY timeframe, state ORDER BY timeframe, state",
            (source, symbol),
        ).fetchall()
        counts = dict(conn.execute(
            "SELECT timeframe, COUNT(*) FROM rates WHERE source=? AND symbol=? GROUP BY timeframe", (source, symbol)
        ).fetchall())
    # Kerzen liegen nur in "complete"-Bereichen; Pause/nicht verfügbar haben per Definition keine
    return [{**dict(r), "bars": counts.get(r["timeframe"], 0) if r["state"] == STATE_COMPLETE else 0} for r in rows]


def last_broker_offset(server: str, max_age_sec: int) -> int | None:
    """Jüngster protokollierter (verlässlicher) Broker-Abstand des Servers, höchstens max_age_sec alt."""
    with reading() as conn:
        row = conn.execute(
            "SELECT offset_sec FROM broker_offset_log WHERE server=? AND observed_utc>=? "
            "ORDER BY observed_utc DESC LIMIT 1", (server, int(time.time()) - max_age_sec),
        ).fetchone()
    return int(row[0]) if row else None


CONSENSUS_WINDOW_SEC = 7 * 86400
CONSENSUS_RECENT_SEC = 86400
CONSENSUS_RANGE = (-12 * 3600, 14 * 3600)  # olası broker farkı (market.py OFFSET_RANGE)


def consensus_broker_offset(server: str, now: float | None = None) -> int | None:
    """Kayıtta son 7 günde en sık görülen fark; son 24 saatte tam 1 saat farklı bir değer baskınsa o (yaz saati).

    Piyasa kapalıyken bayat tick her yarım saatte ~4 dk "güvenilir" görünür ve yanlış bir fark yazar (VPS 2026-12-20: −34,5 sa).
    Böyle bir değer yalnız kısa bir patlamadır; gerçek fark günlerce görülür. En son satıra bakan `last_broker_offset` buna kanar."""
    now = time.time() if now is None else now

    def mode(since: float) -> int | None:
        with reading() as conn:
            row = conn.execute(
                "SELECT offset_sec FROM broker_offset_log WHERE server=? AND observed_utc>=? AND offset_sec BETWEEN ? AND ? "
                "GROUP BY offset_sec ORDER BY COUNT(*) DESC, MAX(observed_utc) DESC LIMIT 1",
                (server, int(now - since), *CONSENSUS_RANGE),
            ).fetchone()
        return int(row[0]) if row else None

    week = mode(CONSENSUS_WINDOW_SEC)
    if week is None:
        return None
    day = mode(CONSENSUS_RECENT_SEC)
    return day if day is not None and abs(day - week) == 3600 else week


def log_broker_offset(server: str, observed_utc: float, offset_sec: int):
    with writing() as conn:
        conn.execute("INSERT INTO broker_offset_log VALUES (?,?,?)", (server, int(observed_utc), int(offset_sec)))


# --------------------------------------------------------------------------- deal'ler
IN_CHUNK = 900
DEAL_COLUMNS = ("ticket", "order", "position_id", "time", "time_msc", "type", "entry", "magic", "symbol",
                "volume", "price", "profit", "commission", "swap", "fee", "comment", "reason")


def deal_gaps(account_id: str, a: int, b: int) -> list[tuple[int, int]]:
    with reading() as conn:
        covered = [(r[0], r[1]) for r in conn.execute(
            "SELECT from_t, to_t FROM deal_coverage WHERE account_id=? AND to_t > ? AND from_t < ?",
            (account_id, a, b),
        )]
    return subtract([(a, b)], covered)


def store_deals(account_id: str, deals: list[dict], synced: list[tuple[int, int]], account: dict | None = None):
    now = int(time.time())
    with writing() as conn:
        conn.executemany(
            "INSERT OR REPLACE INTO deals (account_id, ticket, \"order\", position_id, t_mt5, time_msc, type, entry, "
            "magic, symbol, volume, price, profit, commission, swap, fee, comment, reason) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(account_id, *(d.get(c) for c in DEAL_COLUMNS)) for d in deals],
        )
        for x, y in synced:
            if y > x:
                _replace_segment(conn, "deal_coverage", "account_id=?", (account_id,), x, y,
                                 {"account_id": account_id, "synced_at": now}, merge_key="account_id")
        if account:
            conn.execute("INSERT OR REPLACE INTO account_meta VALUES (?,?,?,?,?)",
                         (account_id, account.get("currency"), account.get("balance"),
                          account.get("margin_mode"), now))


def _deal_row(row) -> dict:
    d = dict(row)
    d["time"] = d.pop("t_mt5")
    d.pop("account_id", None)
    return d


def entries_without_levels(account_id: str, a: int, b: int, entry_in: int = 0) -> list[dict]:
    """Einstiegs-Deals im Zeitraum, deren Eröffnungsorder noch nicht nachgeschlagen wurde (neueste zuerst)."""
    with reading() as conn:
        return [{"position_id": r[0], "order": r[1]} for r in conn.execute(
            "SELECT d.position_id, MAX(d.\"order\") FROM deals d WHERE d.account_id=? AND d.t_mt5 >= ? "
            "AND d.t_mt5 < ? AND d.entry=? AND d.position_id > 0 AND NOT EXISTS (SELECT 1 FROM position_orders p "
            "WHERE p.account_id=d.account_id AND p.position_id=d.position_id) "
            "GROUP BY d.position_id ORDER BY MAX(d.t_mt5) DESC",
            (account_id, a, b, entry_in),
        )]


def store_position_orders(account_id: str, rows: list[dict]):
    now = int(time.time())
    with writing() as conn:
        conn.executemany(
            "INSERT OR REPLACE INTO position_orders (account_id, position_id, sl, tp, looked_up_at) VALUES (?,?,?,?,?)",
            [(account_id, r["position_id"], r.get("sl"), r.get("tp"), now) for r in rows],
        )


# --------------------------------------------------------------------------- Pending Orders (BKT-24)
LIVE_ORDER_COLUMNS = ("ticket", "time_setup", "time_setup_msc", "time_done", "time_done_msc", "type", "state", "reason",
                      "magic", "symbol", "volume_initial", "volume_current", "price_open", "sl", "tp", "comment",
                      "position_id")


def live_order_gaps(account_id: str, a: int, b: int) -> list[tuple[int, int]]:
    with reading() as conn:
        covered = [(r[0], r[1]) for r in conn.execute(
            "SELECT from_t, to_t FROM live_order_coverage WHERE account_id=? AND to_t > ? AND from_t < ?",
            (account_id, a, b),
        )]
    return subtract([(a, b)], covered)


def store_live_orders(account_id: str, orders: list[dict], synced: list[tuple[int, int]]):
    now = int(time.time())
    with writing() as conn:
        conn.executemany(
            f"INSERT OR REPLACE INTO live_orders (account_id, {', '.join(LIVE_ORDER_COLUMNS)}) "
            f"VALUES (?{',?' * len(LIVE_ORDER_COLUMNS)})",
            [(account_id, *(o.get(c) for c in LIVE_ORDER_COLUMNS)) for o in orders],
        )
        for x, y in synced:
            if y > x:
                _replace_segment(conn, "live_order_coverage", "account_id=?", (account_id,), x, y,
                                 {"account_id": account_id, "synced_at": now}, merge_key="account_id")


def read_live_orders(account_id: str, a: int, b: int) -> list[dict]:
    """Gespeicherte (beendete) Orders, die irgendwann in [a, b) warteten: gesetzt vor b, beendet ab a."""
    with reading() as conn:
        return [dict(r) for r in conn.execute(
            f"SELECT {', '.join(LIVE_ORDER_COLUMNS)} FROM live_orders WHERE account_id=? AND time_setup_msc < ? "
            "AND time_done_msc >= ? ORDER BY time_setup_msc, ticket",
            (account_id, b * 1000, a * 1000),
        )]


def _in_chunks(values) -> list[list]:
    """SQLite sorgu başına değişken sayısını sınırlar (32.766, eski sürümlerde 999) (1227-A3.22)."""
    values = list(values)
    return [values[i:i + IN_CHUNK] for i in range(0, len(values), IN_CHUNK)]


def _attach_open_levels(conn, account_id: str, deals: list[dict]) -> None:
    """Einstiegs-Deals bekommen open_sl/open_tp der Eröffnungsorder (None = unbekannt)."""
    ids = {d["position_id"] for d in deals if d.get("position_id")}
    levels = {}
    for part in _in_chunks(ids):
        marks = ",".join("?" for _ in part)
        levels.update({r[0]: (r[1], r[2]) for r in conn.execute(
            f"SELECT position_id, sl, tp FROM position_orders WHERE account_id=? AND position_id IN ({marks})",
            (account_id, *part),
        )})
    for d in deals:
        sl, tp = levels.get(d.get("position_id"), (None, None))
        d["open_sl"], d["open_tp"] = sl, tp


def read_deals(account_id: str, a: int, b: int, symbol: str | None = None) -> list[dict]:
    """Aralıktaki deal'ler + aralıktan önce açılmış pozisyonların giriş deal'leri (eşleştirme için).

    `symbol`: yalnız bu sembol (büyük/küçük harf fark etmez; bir pozisyonun tek sembolü vardır)."""
    only = " AND UPPER(symbol)=UPPER(?)" if symbol else ""
    with reading() as conn:
        inside = [_deal_row(r) for r in conn.execute(
            f"SELECT * FROM deals WHERE account_id=? AND t_mt5 >= ? AND t_mt5 < ?{only} ORDER BY time_msc, ticket",
            (account_id, a, b, *([symbol] if symbol else [])),
        )]
        positions = {d["position_id"] for d in inside if d["position_id"]}
        tickets = {d["ticket"] for d in inside}
        earlier = []
        for part in _in_chunks(positions):
            marks = ",".join("?" for _ in part)
            earlier += [_deal_row(r) for r in conn.execute(
                f"SELECT * FROM deals WHERE account_id=? AND t_mt5 < ? AND position_id IN ({marks})",
                (account_id, a, *part),
            ) if r["ticket"] not in tickets]
        earlier.sort(key=lambda d: (d["time_msc"] is not None, d["time_msc"] or 0, d["ticket"]))  # SQL: ORDER BY time_msc, ticket
        merged = earlier + inside
        _attach_open_levels(conn, account_id, merged)
    return merged


def count_other_symbol_trades(account_id: str, a: int, b: int, symbol: str) -> int:
    """Aralıkta kapanan, başka sembollere ait işlemler: her çıkış deal'i bir işlemdir (tradePairing.ts gibi).

    Para yatırma/çekme (type > 1) ve temel magic 200000 orada da sayılmaz."""
    with reading() as conn:
        return conn.execute(
            "SELECT COUNT(*) FROM deals WHERE account_id=? AND t_mt5 >= ? AND t_mt5 < ? AND type IN (0, 1) "
            "AND entry IN (1, 2, 3) AND COALESCE(magic, 0) <> 200000 AND UPPER(COALESCE(symbol, '')) <> UPPER(?)",
            (account_id, a, b, symbol),
        ).fetchone()[0]


def positions_without_entry(account_id: str, a: int, b: int, entry_in: int = 0) -> list[int]:
    """Aralıktaki deal'lerin pozisyonlarından giriş deal'i arşivde olmayanlar."""
    with reading() as conn:
        return [r[0] for r in conn.execute(
            "SELECT DISTINCT position_id FROM deals d WHERE account_id=? AND t_mt5 >= ? AND t_mt5 < ? "
            "AND position_id > 0 AND NOT EXISTS (SELECT 1 FROM deals e WHERE e.account_id=d.account_id "
            "AND e.position_id=d.position_id AND e.entry=?)",
            (account_id, a, b, entry_in),
        )]


def account_meta(account_id: str) -> dict | None:
    with reading() as conn:
        row = conn.execute("SELECT currency, balance, margin_mode, updated_at FROM account_meta WHERE account_id=?",
                           (account_id,)).fetchone()
    return dict(row) if row else None


# --------------------------------------------------------------------------- bölge kaydı
def record_zones(account_id: str, zones: list[dict], now: int | None = None):
    """Ayar kaydında: her bölgenin magic'i kayda (silinen bölge deleted_at alır), değişen ayar yeni sürüm."""
    from src.utils.zone_magic import zone_magic

    now = int(time.time()) if now is None else now
    with writing() as conn:
        present = set()
        for idx, zone in enumerate(zones or []):
            if not isinstance(zone, dict):
                continue
            magic = zone_magic(zone, idx)
            present.add(magic)
            label = zone.get("name") or f"Z{magic - 200000}"
            exists = conn.execute("SELECT 1 FROM zone_registry WHERE account_id=? AND magic=?",
                                  (account_id, magic)).fetchone()
            if exists:
                conn.execute("UPDATE zone_registry SET zone_id=?, symbol=?, label=?, deleted_at=NULL "
                             "WHERE account_id=? AND magic=?",
                             (zone.get("id"), zone.get("symbol"), label, account_id, magic))
            else:
                conn.execute("INSERT INTO zone_registry VALUES (?,?,?,?,?,?,NULL)",
                             (account_id, magic, zone.get("id"), zone.get("symbol"), label, now))
            config = json.dumps(zone, sort_keys=True, ensure_ascii=False)
            last = conn.execute("SELECT version, config_json FROM zone_config_versions WHERE account_id=? AND magic=? "
                                "ORDER BY version DESC LIMIT 1", (account_id, magic)).fetchone()
            if last is None or last["config_json"] != config:
                conn.execute("INSERT INTO zone_config_versions VALUES (?,?,?,?,?)",
                             (account_id, magic, (last["version"] + 1) if last else 1, config, now))
        for row in conn.execute("SELECT magic FROM zone_registry WHERE account_id=? AND deleted_at IS NULL",
                                (account_id,)).fetchall():
            if row["magic"] not in present:
                conn.execute("UPDATE zone_registry SET deleted_at=? WHERE account_id=? AND magic=?",
                             (now, account_id, row["magic"]))


def zone_registry(account_id: str) -> list[dict]:
    with reading() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT magic, zone_id, symbol, label, created_at, deleted_at FROM zone_registry "
            "WHERE account_id=? ORDER BY magic", (account_id,)
        )]


def zone_versions(account_id: str, magic: int) -> list[dict]:
    with reading() as conn:
        return [{**dict(r), "config": json.loads(r["config_json"])} for r in conn.execute(
            "SELECT version, valid_from, config_json FROM zone_config_versions WHERE account_id=? AND magic=? "
            "ORDER BY version", (account_id, magic)
        )]


# --------------------------------------------------------------------------- csv içe aktarma
CSV_SOURCE_PREFIX = "csv:"


def csv_source(import_id: str) -> str:
    return f"{CSV_SOURCE_PREFIX}{import_id}"


def imports_dir() -> str:
    return os.path.join(paths.DATA_DIR, "imports")


def staging_file(import_id: str) -> str:
    return os.path.join(imports_dir(), f"{import_id}.csv")


def remove_csv_import(conn, import_id: str):
    """Kayıt, mumlar ve aralıklar (transaction içinde) ve hazırlık dosyası. Dosya hatası yutulmaz.

    Yalnız elle silmede (admin), yarım kalan yüklemeyi iptalde ve hatalı dosyada kullanılır; hesap silme çağırmaz."""
    src = csv_source(import_id)
    conn.execute("DELETE FROM rates WHERE source=?", (src,))
    conn.execute("DELETE FROM rate_coverage WHERE source=?", (src,))
    conn.execute("DELETE FROM csv_imports WHERE import_id=?", (import_id,))
    try:
        os.remove(staging_file(import_id))
    except FileNotFoundError:
        pass  # onaylanmış içe aktarmanın dosyası zaten silinmiştir


# --------------------------------------------------------------------------- yer geri verme
# Hesap silinince veri silinmez (1107-A6.3): deal arşivi, hesap bilgisi, backtest raporları, CSV aktarmaları ve
# favoriler kalır; hesap aynı kimlikle yeniden eklenirse yeniden görünür. Silme yalnız elle (admin) yapılır.
RECLAIM_STEP_PAGES = 1000


def reclaim_space():
    """Silinen sayfaları dosyadan geri verir (aksi halde boyut küçülmez ve is_full() doğru kalır).

    Parça parça: her parça kendi kısa işlemi, arada yazma kilidi boş kalır. `execute` pragmayı tek adım (1 sayfa)
    koşturur, `executescript` sonuna kadar (1227-A3.36). En iyi çaba: hata silme işlemini bozmaz."""
    if not os.path.exists(db_path()):
        return
    conn = _open(db_path())
    try:
        free = conn.execute("PRAGMA freelist_count").fetchone()[0]
        while free:
            with _WRITE_LOCK:
                conn.executescript(f"PRAGMA incremental_vacuum({RECLAIM_STEP_PAGES})")
            left = conn.execute("PRAGMA freelist_count").fetchone()[0]
            if left >= free:  # auto_vacuum kapalı eski dosya: ilerleme yok
                break
            free = left
            time.sleep(0.01)
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")  # boyut ancak checkpoint'te küçülür
    except sqlite3.Error as exc:
        print(f"⚠️ [MARKET-DB] Boş sayfalar geri verilemedi: {exc}")
    finally:
        conn.close()


# --------------------------------------------------------------------------- Konto gelöscht / neu angelegt
# Archiv, das an einer Konto-Kennung hängt (nicht an einem Server): Deals, Kontoinfo, SL/TP-Nachschlagen, Zonenregister.
_ACCOUNT_ARCHIVE_TABLES = ("deals", "deal_coverage", "account_meta", "position_orders", "zone_registry", "zone_config_versions",
                           "live_orders", "live_order_coverage")


def note_account_deleted(account_id: str, owner: str | None):
    """Der Kontoeintrag wurde gelöscht; das Archiv bleibt (1107-A6.3). Merkt sich, wem es gehörte ('' = Administrator)."""
    with writing() as conn:
        conn.execute("INSERT OR REPLACE INTO deleted_accounts VALUES (?,?,?)", (account_id, owner or "", int(time.time())))


def deleted_account_owner(account_id: str) -> str | None:
    """Besitzer der gelöschten Kennung ('' = Administrator); None: keine Notiz (nie gelöscht oder vor 1107-A6.3 gelöscht)."""
    with reading() as conn:
        row = conn.execute("SELECT owner FROM deleted_accounts WHERE account_id=?", (account_id,)).fetchone()
    return None if row is None else row["owner"]


def claim_account(account_id: str, owner: str | None) -> bool:
    """Ein Konto mit dieser Kennung wurde angelegt. Gehörte das gelöschte Konto einem anderen Besitzer, wird das
    Archiv verworfen (sonst läse der neue Besitzer fremde Trades). Gleicher Besitzer: alles bleibt. True = verworfen."""
    with writing() as conn:
        row = conn.execute("SELECT owner FROM deleted_accounts WHERE account_id=?", (account_id,)).fetchone()
        if row is None:
            return False
        # Gleicher Besitzer: die Notiz bleibt. Scheitert danach das Speichern des Kontos, wäre sonst der Besitzer unbekannt
        # und ein anderer bekäme das Archiv. Das nächste Löschen überschreibt sie.
        if row["owner"] == (owner or ""):
            return False
        conn.execute("DELETE FROM deleted_accounts WHERE account_id=?", (account_id,))
        for table in _ACCOUNT_ARCHIVE_TABLES:
            conn.execute(f"DELETE FROM {table} WHERE account_id=?", (account_id,))
    return True
