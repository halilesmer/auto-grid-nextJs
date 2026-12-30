"""FRM-82: Telegram bağlantısı, bağlama kodu ve giden kuyruk (plan 1219-A1, Faz 2).

Tablolar `formation_alarm.sqlite` içinde durur (şema `formation_alarm_db.py`): bildirim kuyruğa hafıza ve geçmişle AYNI işlemde yazılır
(`save_result(..., extra=...)`); çökme bildirimi kaybettirmez, `dedupe` anahtarı aynı bildirimi iki kez göndermez.
- `tg_link`: kullanıcı başına bir sohbet (`chat_id` tek kullanıcıya aittir). `active=0`: kullanıcı botu engelledi (403).
- `tg_code`: kullanıcı başına en çok bir bekleyen kod; yalnız SHA-256 özeti saklanır (kodun kendisi hiç yazılmaz).
- `tg_kv`: yoklama offset'i.
- `tg_outbox`: giden kuyruk. `payload` JSON (mesajın türü ve alanları); metin gönderirken `format` komutuyla üretilir. Hesap numarası
  kuyrukta ve mesajda YOKTUR (yalnız hesap adı).
- FRM-95 davetliler (`telegram_guests.py`): `recipient_id` dolu satır o kişiye giden bildirimdir (sohbet gönderirken çözülür), `guest=1`
  davetli sohbete giden her satırdır ve kullanıcının kendi bağlantısına hiç dokunmaz. Davetli satırında hesap adı ve kayıt numarası yoktur.
Sohbet kimliği API yanıtlarına ve loga girmez.
"""
import hashlib
import json
import re
import time

from src.utils.formation_alarm_db import _read, _transaction
from src.utils.paths import safe_user_id

CODE_TTL_SEC = 600  # A1.2: 10 dk
CODE_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")  # /start parametresi: en çok 64 karakter
KEEP_DONE_SEC = 7 * 86400  # gönderilmiş satırlar (dedupe belleği)
MAX_SINGLE_NOTICES = 3  # alarmNotify.ts: bir turda bundan fazla bildirim = tek özet mesaj
MAX_PER_CHAT = 3  # bir gönderme turunda sohbet başına okunan satır: bir sohbetin birikmesi ötekileri durdurmaz
# 1229-A3.5: davetliye giden olaylar. İzin listesi: yeni bir olay türü kendiliğinden gitmez (`MY_EVENTS`, kesinti ve deneme hiç gitmez)
GUEST_EVENTS = ("watch", "valid", "target", "stop")


def hash_code(code: str) -> str:
    return hashlib.sha256(code.encode("utf-8")).hexdigest()


def _json(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


# ---------------------------------------------------------------------- bağlama
def new_code(user_id: str, code: str, now: float | None = None) -> float:
    """Kullanıcının bekleyen kodunu değiştirir (eski kod geçersizleşir). Dönen: bitiş zamanı."""
    uid = safe_user_id(user_id)
    expires = (time.time() if now is None else now) + CODE_TTL_SEC

    def run(conn):
        conn.execute(
            "INSERT INTO tg_code (user_id, code_hash, expires_at) VALUES (?, ?, ?) "
            "ON CONFLICT (user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at",
            (uid, hash_code(code), expires),
        )

    _transaction(run)
    return expires


def code_pending(user_id: str, now: float | None = None) -> bool:
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now
    return _read(lambda conn: conn.execute("SELECT 1 FROM tg_code WHERE user_id = ? AND expires_at > ?", (uid, t)).fetchone() is not None)


def consume_code(code: str, chat_id: int, now: float | None = None) -> tuple[str, str | None]:
    """`/start <kod>`: (`linked`, kullanıcı) | (`invalid`, None) | (`chat_taken`, None). Kod bir kez geçer ve bağlanınca silinir.
    Bu sohbet başka bir kullanıcıya bağlıysa reddedilir (önce o kullanıcı `/stop` yazmalı)."""
    t = time.time() if now is None else now

    def run(conn):
        row = conn.execute("SELECT user_id, expires_at FROM tg_code WHERE code_hash = ?", (hash_code(code),)).fetchone()
        if row is None:
            return ("invalid", None)
        uid = row["user_id"]
        if row["expires_at"] <= t:
            conn.execute("DELETE FROM tg_code WHERE user_id = ?", (uid,))
            return ("invalid", None)
        other = conn.execute("SELECT user_id FROM tg_link WHERE chat_id = ?", (chat_id,)).fetchone()
        if other is not None and other["user_id"] != uid:
            return ("chat_taken", None)
        conn.execute(
            "INSERT INTO tg_link (user_id, chat_id, active, linked_at) VALUES (?, ?, 1, ?) "
            "ON CONFLICT (user_id) DO UPDATE SET chat_id = excluded.chat_id, active = 1, linked_at = excluded.linked_at",
            (uid, chat_id, t),
        )
        conn.execute("DELETE FROM tg_code WHERE user_id = ?", (uid,))
        # Kullanıcının kendi sohbeti kendi davetlisi olamaz (her mesaj iki kez giderdi)
        for r in conn.execute("SELECT id FROM tg_recipient WHERE user_id = ? AND chat_id = ?", (uid, chat_id)).fetchall():
            conn.execute("DELETE FROM tg_outbox WHERE recipient_id = ? AND status IN ('pending', 'held')", (r["id"],))
            conn.execute("DELETE FROM tg_recipient WHERE id = ?", (r["id"],))
        return ("linked", uid)

    return _transaction(run)


def get_link(user_id: str) -> dict | None:
    uid = safe_user_id(user_id)

    def run(conn):
        r = conn.execute("SELECT chat_id, active, linked_at FROM tg_link WHERE user_id = ?", (uid,)).fetchone()
        return {"chat_id": r["chat_id"], "active": bool(r["active"]), "linked_at": r["linked_at"]} if r else None

    return _read(run)


def link_by_chat(chat_id: int) -> dict | None:
    def run(conn):
        r = conn.execute("SELECT user_id, active FROM tg_link WHERE chat_id = ?", (chat_id,)).fetchone()
        return {"user_id": r["user_id"], "active": bool(r["active"])} if r else None

    return _read(run)


def set_active(chat_id: int, active: bool) -> None:
    _transaction(lambda conn: conn.execute("UPDATE tg_link SET active = ? WHERE chat_id = ?", (1 if active else 0, chat_id)))


def unlink(user_id: str) -> bool:
    """Bağlantıyı, bekleyen kodu ve bekleyen (ve tur sonunu bekleyen) mesajları siler; davetlilere giden bildirimler de gider, davetli listesi
    ve davetler kalır (1229-A3.11). Davetliye giden hizmet mesajı (karşılama, çıkarıldı) kalır. `/stop` ve `DELETE /api/me/telegram` bunu
    çağırır. Dönen: bağlantı vardı mı."""
    uid = safe_user_id(user_id)

    def run(conn):
        had = conn.execute("DELETE FROM tg_link WHERE user_id = ?", (uid,)).rowcount > 0
        conn.execute("DELETE FROM tg_code WHERE user_id = ?", (uid,))
        conn.execute("DELETE FROM tg_outbox WHERE user_id = ? AND status IN ('pending', 'held') AND (guest = 0 OR recipient_id IS NOT NULL)", (uid,))
        return had

    return _transaction(run)


def delete_user(user_id: str) -> None:
    """`DELETE /api/users/{id}`: bağlantı, kod, gönderen adı, davetler, davetliler ve bütün kuyruk satırları."""
    uid = safe_user_id(user_id)

    def run(conn):
        for table in ("tg_link", "tg_code", "tg_sender", "tg_invite", "tg_recipient", "tg_outbox"):
            conn.execute(f"DELETE FROM {table} WHERE user_id = ?", (uid,))

    _transaction(run)


def get_kv(key: str) -> str | None:
    return _read(lambda conn: (lambda r: r["v"] if r else None)(conn.execute("SELECT v FROM tg_kv WHERE k = ?", (key,)).fetchone()))


def set_kv(key: str, value: str) -> None:
    _transaction(lambda conn: conn.execute("INSERT INTO tg_kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", (key, value)))


# ---------------------------------------------------------------------- kuyruk
def enqueue_in(conn, user_id: str, dedupe: str, payload: dict, now: float, chat_id: int | None = None, batch_key: str | None = None,
               recipient_id: int | None = None, guest: bool = False) -> bool:
    """Verilen işlemde kuyruğa yazar. `chat_id` yoksa (bildirimler) kullanıcının AKTİF bağlantısı gerekir; yoksa hiçbir şey yazılmaz.
    Aynı `dedupe` ikinci kez yazılmaz. `batch_key` verilirse satır `held` olarak bekler (tur sonunda `release_held`). Dönen: yazıldı mı."""
    if chat_id is None and conn.execute("SELECT 1 FROM tg_link WHERE user_id = ? AND active = 1", (user_id,)).fetchone() is None:
        return False
    cur = conn.execute(
        "INSERT OR IGNORE INTO tg_outbox (user_id, chat_id, dedupe, batch_key, payload, status, created_at, recipient_id, guest) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (user_id, chat_id, dedupe, batch_key, _json(payload), "held" if batch_key else "pending", now, recipient_id,
         1 if guest or recipient_id is not None else 0),
    )
    return cur.rowcount > 0


def enqueue(user_id: str, dedupe: str, payload: dict, chat_id: int | None = None, now: float | None = None) -> bool:
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now
    return _transaction(lambda conn: enqueue_in(conn, uid, dedupe, payload, t, chat_id))


def enqueue_notices(conn, user_id: str, ids: list[int], notices: list[dict], account_name: str, broker_time: int, now: float, batch_key: str, muted: list[dict] | None = None) -> int:
    """`save_result`'ın `extra`'sı: Telegram kanalı açık bildirimler (bağlı sohbet varsa), `held` olarak: turun sonunda `release_held` sayıya göre
    tek tek ya da tek özet mesaj olarak bırakır. Alan her davetli (FRM-95) kendi satırını ve `dedupe` anahtarını alır (kullanıcının
    anahtarı geçmiş kaydına, davetlininki sinyale bağlıdır). `muted` (1229-A3.13.11):
    kullanıcıda "İşlemdekiler · Stop" yüzünden Stop'u düşmüş bildirimlerin tam hâli; yalnız davetlilere gider. Dönen: kullanıcının
    kendi kuyruğuna yazılan sayı."""
    guests = [r["id"] for r in conn.execute("SELECT id FROM tg_recipient WHERE user_id = ? AND state = 'active' ORDER BY id", (user_id,))]
    count = 0
    for entry_id, n in zip(ids, notices):
        if not (n.get("channels") or {}).get("telegram"):
            continue
        payload = {"kind": "notice", "entry": entry_id, "account_name": account_name, "broker_time": broker_time, "notice": _base(n)}
        if n.get("trade"):
            payload["trade"] = n["trade"]
        if enqueue_in(conn, user_id, f"notice:{entry_id}", payload, now, batch_key=batch_key):
            count += 1
    if not guests:
        return count
    full = {n["key"]: n for n in muted or []}
    theirs = [(entry_id, full.pop(n.get("key"), n)) for entry_id, n in zip(ids, notices)]
    for entry_id, n in [*theirs, *((None, n) for n in full.values())]:
        events = [e for e in n["events"] if e in GUEST_EVENTS]
        if not (n.get("channels") or {}).get("telegram") or not events:
            continue
        message = {"kind": "notice", "broker_time": broker_time, "notice": {**_base(n), "events": events}}
        # Olayların bir kısmı kişisel işlemdense işlem değerleri de ondandır: gitmez
        if n.get("trade") and len(events) == len(n["events"]):
            message["trade"] = n["trade"]
        # 1229-A3.13.10: davetli hesap adını görmez; aynı formasyon (`key`), aynı olaylar ve aynı fiyatlar ona hesap sayısı kadar değil bir kez gider
        signal = f"signal:{hash_code(_json([n['key'], sorted(n['events']), n.get('trade')]))}" if n.get("key") else f"notice:{entry_id}"
        for rid in guests:
            enqueue_in(conn, user_id, f"{signal}:r{rid}", message, now, batch_key=batch_key, recipient_id=rid)
    return count


def _base(notice: dict) -> dict:
    return {key: notice[key] for key in ("symbol", "form", "tf", "side", "events")}


def enqueue_outage(conn, user_id: str, kind: str, dedupe: str, account_name: str, now: float, info: dict | None = None) -> bool:
    """`set_outage`'ın `extra`'sı: `outage_stopped` / `outage_resumed` (hesap adı + A3.9 süre bilgisi: broker saati saniyesi, hesap numarası yok)."""
    payload = {"kind": kind, "account_name": account_name}
    if info:
        payload.update({k: int(v) for k, v in info.items() if isinstance(v, (int, float))})
    return enqueue_in(conn, user_id, dedupe, payload, now)


def release_held(now: float, before: float | None = None) -> int:
    """Tur sonu (A1.5 toplu gönderim, tarayıcıyla aynı kural): bir alıcının (kullanıcı ya da davetli) aynı turdaki (`batch_key`) bekleyen bildirimleri
    `MAX_SINGLE_NOTICES`'ı aşarsa tek özet mesaj (`many`: sayı + ürünler), değilse her biri ayrı gider. `before`: yalnız bu zamandan eski
    gruplar (yarıda kalan turun artığı; gönderme thread'i 15 dk sonra bırakır). Dönen: bırakılan grup sayısı."""

    def run(conn):
        rows = conn.execute("SELECT id, user_id, batch_key, payload, created_at, recipient_id FROM tg_outbox WHERE status = 'held' ORDER BY id").fetchall()
        groups: dict[tuple[str, int | None, str], list] = {}
        for r in rows:
            groups.setdefault((r["user_id"], r["recipient_id"], r["batch_key"] or ""), []).append(r)
        released = 0
        for (uid, rid, key), members in groups.items():
            if before is not None and max(m["created_at"] for m in members) >= before:
                continue
            ids = [m["id"] for m in members]
            marks = ",".join("?" * len(ids))
            if len(members) > MAX_SINGLE_NOTICES:
                conn.execute(f"UPDATE tg_outbox SET status = 'merged', sent_at = ? WHERE id IN ({marks})", (now, *ids))
                payloads = [json.loads(m["payload"]) for m in members]
                # A3.8: her satır kendi bağlantısıyla; hesap adı yalnız tek hesap varsa yazılır (karışık hesapta yanıltıcı olur)
                items = [{**p["notice"], "entry": p.get("entry")} for p in payloads]
                items = [{k: it[k] for k in ("symbol", "form", "side", "tf", "entry", "events") if it.get(k) is not None} for it in items]
                names = {p.get("account_name") or "" for p in payloads}
                many = {"kind": "many", "count": len(members), "symbols": [it["symbol"] for it in items], "items": items}
                if len(names) == 1 and next(iter(names)):
                    many["account_name"] = next(iter(names))
                    many["broker_time"] = payloads[0].get("broker_time")
                if rid is None:
                    enqueue_in(conn, uid, f"many:{uid}:{key}", many, now)
                else:
                    # Davetli satırında hesap adı yok: saat yalnız hepsinde aynıysa yazılır
                    times = {p.get("broker_time") for p in payloads}
                    if len(times) == 1:
                        many["broker_time"] = times.pop()
                    enqueue_in(conn, uid, f"many:{uid}:{rid}:{key}", many, now, recipient_id=rid)
            else:
                conn.execute(f"UPDATE tg_outbox SET status = 'pending' WHERE id IN ({marks})", ids)
            released += 1
        return released

    return _transaction(run)


def due_messages(now: float, per_chat: int = MAX_PER_CHAT) -> list[dict]:
    """Vadesi gelen satırlar, adil sırayla: sohbet başına en çok `per_chat`; yardım cevabı bütün öteki satırlardan (alarm) sonra gelir,
    kendi sohbetinde de. Her sohbetin ilk satırı hiçbir sohbetin ikincisinden sonra kalmaz. Burada satır atılmaz."""
    help_payload = _json({"kind": "help"})

    def run(conn):
        rows = conn.execute(
            "SELECT * FROM (SELECT o.*, o.payload = ? AS low, ROW_NUMBER() OVER ("
            "PARTITION BY COALESCE(o.chat_id, g.chat_id, l.chat_id, o.user_id) ORDER BY o.payload = ?, o.id) AS turn "
            "FROM tg_outbox o LEFT JOIN tg_link l ON l.user_id = o.user_id LEFT JOIN tg_recipient g ON g.id = o.recipient_id "
            "WHERE o.status = 'pending' AND o.not_before <= ?) "
            "WHERE turn <= ? ORDER BY low, turn, id",
            (help_payload, help_payload, now, per_chat),
        ).fetchall()
        return [{**{k: r[k] for k in ("id", "user_id", "chat_id", "attempts", "created_at", "recipient_id", "guest")}, "payload": json.loads(r["payload"])}
                for r in rows]

    return _read(run)


def mark(row_id: int, status: str, now: float) -> None:
    """`sent` | `dropped`: satır dedupe belleği olarak kalır, `prune` siler."""
    _transaction(lambda conn: conn.execute("UPDATE tg_outbox SET status = ?, sent_at = ? WHERE id = ?", (status, now, row_id)))


def reschedule(row_id: int, not_before: float, attempts: int) -> None:
    _transaction(lambda conn: conn.execute("UPDATE tg_outbox SET not_before = ?, attempts = ? WHERE id = ?", (not_before, attempts, row_id)))


def pending_count(user_id: str | None = None) -> int:
    def run(conn):
        if user_id is None:
            return conn.execute("SELECT COUNT(*) FROM tg_outbox WHERE status = 'pending'").fetchone()[0]
        return conn.execute("SELECT COUNT(*) FROM tg_outbox WHERE status = 'pending' AND user_id = ?", (safe_user_id(user_id),)).fetchone()[0]

    return _read(run)


def prune(now: float) -> None:
    def run(conn):
        conn.execute("DELETE FROM tg_outbox WHERE status != 'pending' AND COALESCE(sent_at, created_at) < ?", (now - KEEP_DONE_SEC,))
        conn.execute("DELETE FROM tg_code WHERE expires_at <= ?", (now,))

    _transaction(run)
