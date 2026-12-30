"""FRM-95: davetli Telegram alıcıları (plan 1229-A3, adım 2): davet, kabul, durumlar, ayrılma.

Tablolar `formation_alarm.sqlite` içindedir (`formation_alarm_db.py`), kuyruk `telegram_db.py`'dedir. Her değişiklik tek işlemdedir
(`BEGIN IMMEDIATE`): kod bir kez tüketilir ve sınır yarışta aşılmaz.
- Davet: tek kişilik, 24 saat; yalnız SHA-256 özeti saklanır. Önek ve uzunluk kendi bağlama kodundan ayırır.
- Bağlantı yeniden gösterilebilir (1230-A1): kod = HMAC(bot anahtarı, `nonce`). Dosyada yalnız `nonce` ve özet durur; dosya tek başına bağlantıyı
  vermez. Bot anahtarı değişirse ya da davet eski sürümdense (`nonce` boş) yalnız `renew_invite` kalır.
- Süresi dolan davet 7 gün listede kalır (`expired`), yer tutmaz ve kabul edilemez.
- Kişi durumları: `active` (alıyor), `paused`, `unreachable` (403), `left` (kendisi ayrıldı). Çıkarılan kişinin kaydı silinir.
Sohbet kimliği, ad ve kod API yanıtlarına (ad dışında) ve loga girmez.
"""
import base64
import hashlib
import hmac
import secrets
import time
import unicodedata

from src.utils.formation_alarm_db import _read, _transaction
from src.utils.paths import safe_user_id
from src.utils.telegram_db import enqueue_in, hash_code

MAX_RECIPIENTS = 10  # 1229-A3.9
INVITE_TTL_SEC = 86400  # 1229-A3.1
INVITE_KEEP_SEC = 7 * 86400  # 1230-A1.3: süresi dolan davet bu kadar daha listede
INVITE_PREFIX = "inv-"
INVITE_CODE_LEN = len(INVITE_PREFIX) + 32  # kendi bağlama kodu 22 karakterdir: ikisi karışmaz
SENDER_NAME_MAX = 40
LABEL_MAX = 40
PERSON_NAME_MAX = 64


class BadName(ValueError):
    pass


class NotLinked(Exception):
    pass


class LimitReached(Exception):
    pass


class NotShown(Exception):
    """Davet açık, ama bağlantısı yeniden hesaplanamaz (eski sürüm ya da bot anahtarı değişti)."""


def _plain(value) -> str:
    """Düz tek satır: denetim ve yön karakterleri (Unicode C*) atılır, boşluklar birleşir."""
    if not isinstance(value, str):
        return ""
    spaced = " ".join(value.split())
    return " ".join("".join(c for c in spaced if not unicodedata.category(c).startswith("C")).split())


def new_invite_code() -> str:
    return INVITE_PREFIX + secrets.token_urlsafe(24)


def new_nonce() -> str:
    return secrets.token_urlsafe(24)


def derive_code(key: str, nonce: str) -> str:
    digest = hmac.new(key.encode("utf-8"), b"chartfo-invite-v1:" + nonce.encode("utf-8"), hashlib.sha256).digest()
    return INVITE_PREFIX + base64.urlsafe_b64encode(digest[:24]).decode("ascii")


def _shown_code(row, key: str) -> str | None:
    if not key or not row["nonce"]:
        return None
    code = derive_code(key, row["nonce"])
    return code if hmac.compare_digest(hash_code(code), row["code_hash"]) else None


def is_invite_code(code: str) -> bool:
    return len(code) == INVITE_CODE_LEN and code.startswith(INVITE_PREFIX)


# ---------------------------------------------------------------------- gönderen adı
def clean_sender_name(value) -> str:
    name = _plain(value)
    if not name or len(name) > SENDER_NAME_MAX:
        raise BadName(f"sender name must have 1 to {SENDER_NAME_MAX} characters")
    return name


def clean_label(value) -> str | None:
    """Kullanıcının davete yazdığı not („Kimin için?“); boş = yok."""
    label = _plain(value)
    if len(label) > LABEL_MAX:
        raise BadName(f"label must have at most {LABEL_MAX} characters")
    return label or None


def _sender(conn, uid: str) -> str | None:
    row = conn.execute("SELECT name FROM tg_sender WHERE user_id = ?", (uid,)).fetchone()
    return row["name"] if row else None


def sender_name(user_id: str) -> str | None:
    uid = safe_user_id(user_id)
    return _read(lambda conn: _sender(conn, uid))


def set_sender_name(user_id: str, value) -> str:
    uid = safe_user_id(user_id)
    name = clean_sender_name(value)
    _transaction(lambda conn: conn.execute("INSERT INTO tg_sender (user_id, name) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET name = excluded.name", (uid, name)))
    return name


# ---------------------------------------------------------------------- davet
def _used(conn, uid: str, now: float) -> int:
    return (conn.execute("SELECT COUNT(*) FROM tg_recipient WHERE user_id = ? AND state != 'left'", (uid,)).fetchone()[0]
            + conn.execute("SELECT COUNT(*) FROM tg_invite WHERE user_id = ? AND expires_at > ?", (uid, now)).fetchone()[0])


def create_invite(user_id: str, code: str, now: float | None = None, name=None, nonce: str | None = None, label=None) -> dict:
    """Yeni davet. `name` verilirse gönderen adı da aynı işlemde yazılır. Hata: `NotLinked`, `BadName`, `LimitReached`."""
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now
    cleaned = None if name is None else clean_sender_name(name)
    note = clean_label(label)

    def run(conn):
        if conn.execute("SELECT 1 FROM tg_link WHERE user_id = ? AND active = 1", (uid,)).fetchone() is None:
            raise NotLinked()
        if cleaned is None and _sender(conn, uid) is None:
            raise BadName("sender name required")
        if _used(conn, uid, t) >= MAX_RECIPIENTS:
            raise LimitReached()
        if cleaned is not None:
            conn.execute("INSERT INTO tg_sender (user_id, name) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET name = excluded.name", (uid, cleaned))
        cur = conn.execute("INSERT INTO tg_invite (user_id, code_hash, created_at, expires_at, nonce, label) VALUES (?, ?, ?, ?, ?, ?)",
                           (uid, hash_code(code), t, t + INVITE_TTL_SEC, nonce, note))
        return {"id": int(cur.lastrowid), "label": note, "created_at": int(t), "expires_at": int(t + INVITE_TTL_SEC)}

    return _transaction(run)


def _invite_row(conn, uid: str, invite_id: int, now: float):
    """Listede duran davet (açık ya da son 7 günde dolmuş)."""
    return conn.execute("SELECT * FROM tg_invite WHERE id = ? AND user_id = ? AND expires_at > ?", (invite_id, uid, now - INVITE_KEEP_SEC)).fetchone()


def open_link(user_id: str, invite_id: int, key: str, now: float | None = None) -> dict | None:
    """Açık davetin aynı kodu. `None`: açık davet yok; `NotShown`: kod yeniden hesaplanamaz."""
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now
    row = _read(lambda conn: _invite_row(conn, uid, invite_id, t))
    if row is None or row["expires_at"] <= t:
        return None
    code = _shown_code(row, key)
    if code is None:
        raise NotShown()
    return {"id": row["id"], "code": code, "label": row["label"], "created_at": int(row["created_at"]), "expires_at": int(row["expires_at"])}


def renew_invite(user_id: str, invite_id: int, key: str, now: float | None = None) -> dict | None:
    """Aynı kayda yeni kod ve 24 saat; eski kod hemen geçersizdir. Süresi dolmuş davet yeniden yer tutar (sınır denetlenir). `None`: kayıt yok."""
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now
    nonce = new_nonce()
    code = derive_code(key, nonce)

    def run(conn):
        row = _invite_row(conn, uid, invite_id, t)
        if row is None:
            return None
        if conn.execute("SELECT 1 FROM tg_link WHERE user_id = ? AND active = 1", (uid,)).fetchone() is None:
            raise NotLinked()
        if row["expires_at"] <= t and _used(conn, uid, t) >= MAX_RECIPIENTS:
            raise LimitReached()
        conn.execute("UPDATE tg_invite SET code_hash = ?, nonce = ?, created_at = ?, expires_at = ? WHERE id = ?",
                     (hash_code(code), nonce, t, t + INVITE_TTL_SEC, invite_id))
        return {"id": invite_id, "code": code, "label": row["label"], "created_at": int(t), "expires_at": int(t + INVITE_TTL_SEC)}

    return _transaction(run)


def set_invite_label(user_id: str, invite_id: int, value, now: float | None = None) -> tuple[bool, str | None]:
    """(kayıt var mı, temizlenmiş not). Hata: `BadName`."""
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now
    label = clean_label(value)

    def run(conn):
        if _invite_row(conn, uid, invite_id, t) is None:
            return False
        conn.execute("UPDATE tg_invite SET label = ? WHERE id = ?", (label, invite_id))
        return True

    return _transaction(run), label


def cancel_invite(user_id: str, invite_id: int) -> bool:
    uid = safe_user_id(user_id)
    return _transaction(lambda conn: conn.execute("DELETE FROM tg_invite WHERE id = ? AND user_id = ?", (invite_id, uid)).rowcount > 0)


def accept_invite(code: str, chat_id: int, name: str, locale: str, now: float | None = None, dedupe: str | None = None) -> tuple[str, str | None]:
    """`/start <davet>`: (`joined`, gönderen) | (`own`, None) | (`already`, None) | (`invalid`, None). `own` ve `already` daveti tüketmez.
    Kabulde karşılama mesajı aynı işlemde kuyruğa girer."""
    t = time.time() if now is None else now
    person = _plain(name)[:PERSON_NAME_MAX].strip()

    def run(conn):
        row = conn.execute("SELECT id, user_id, expires_at FROM tg_invite WHERE code_hash = ?", (hash_code(code),)).fetchone()
        if row is None or row["expires_at"] <= t:
            return ("invalid", None)
        uid = row["user_id"]
        if conn.execute("SELECT 1 FROM tg_link WHERE user_id = ? AND chat_id = ?", (uid, chat_id)).fetchone() is not None:
            return ("own", None)
        known = conn.execute("SELECT id, state FROM tg_recipient WHERE user_id = ? AND chat_id = ?", (uid, chat_id)).fetchone()
        if known is not None and known["state"] in ("active", "paused"):
            return ("already", None)
        if known is None:
            conn.execute("INSERT INTO tg_recipient (user_id, chat_id, name, locale, state, since, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
                         (uid, chat_id, person, locale, t, t))
        else:
            conn.execute("UPDATE tg_recipient SET name = ?, locale = ?, state = 'active', since = ?, updated_at = ? WHERE id = ?",
                         (person, locale, t, t, known["id"]))
        conn.execute("DELETE FROM tg_invite WHERE id = ?", (row["id"],))
        sender = _sender(conn, uid) or ""
        enqueue_in(conn, uid, dedupe or f"welcome:{row['id']}", {"kind": "invite_welcome", "sender": sender, "locale": locale}, t, chat_id=chat_id, guest=True)
        return ("joined", sender)

    return _transaction(run)


# ---------------------------------------------------------------------- kullanıcının listesi
def overview(user_id: str, now: float | None = None, key: str = "") -> dict:
    """`expired` ayrı listedir: eski arayüz `invites` içinde yalnız açık davet bekler. `viewable`: bağlantısı `key` ile yeniden gösterilebilir."""
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now

    def run(conn):
        persons = [{"id": r["id"], "name": r["name"], "state": r["state"], "since": int(r["since"]), "updated_at": int(r["updated_at"])}
                   for r in conn.execute("SELECT * FROM tg_recipient WHERE user_id = ? ORDER BY id", (uid,))]
        invites = [{"id": r["id"], "label": r["label"], "viewable": _shown_code(r, key) is not None, "created_at": int(r["created_at"]), "expires_at": int(r["expires_at"])}
                   for r in conn.execute("SELECT * FROM tg_invite WHERE user_id = ? AND expires_at > ? ORDER BY id", (uid, t))]
        expired = [{"id": r["id"], "label": r["label"], "created_at": int(r["created_at"]), "expires_at": int(r["expires_at"])}
                   for r in conn.execute("SELECT * FROM tg_invite WHERE user_id = ? AND expires_at <= ? AND expires_at > ? ORDER BY id", (uid, t, t - INVITE_KEEP_SEC))]
        return {"sender_name": _sender(conn, uid), "limit": MAX_RECIPIENTS, "used": _used(conn, uid, t), "persons": persons,
                "invites": invites, "expired": expired}

    return _read(run)


def chat_of(recipient_id: int) -> int | None:
    return _read(lambda conn: (lambda r: r["chat_id"] if r else None)(conn.execute("SELECT chat_id FROM tg_recipient WHERE id = ?", (recipient_id,)).fetchone()))


def _drop_waiting(conn, recipient_id: int) -> None:
    conn.execute("DELETE FROM tg_outbox WHERE recipient_id = ? AND status IN ('pending', 'held')", (recipient_id,))


def _switch(user_id: str, recipient_id: int, before: str, after: str, now: float | None) -> str:
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now

    def run(conn):
        row = conn.execute("SELECT state FROM tg_recipient WHERE id = ? AND user_id = ?", (recipient_id, uid)).fetchone()
        if row is None:
            return "missing"
        if row["state"] != before:
            return "state"
        conn.execute("UPDATE tg_recipient SET state = ?, updated_at = ? WHERE id = ?", (after, t, recipient_id))
        if after == "paused":
            _drop_waiting(conn, recipient_id)  # sürdürünce eski bildirimler yığılmaz
        return "ok"

    return _transaction(run)


def pause(user_id: str, recipient_id: int, now: float | None = None) -> str:
    """`ok` | `missing` | `state`. Sessizdir: kişiye mesaj gitmez (1229-A3.10)."""
    return _switch(user_id, recipient_id, "active", "paused", now)


def resume(user_id: str, recipient_id: int, now: float | None = None) -> str:
    return _switch(user_id, recipient_id, "paused", "active", now)


def remove(user_id: str, recipient_id: int, now: float | None = None) -> dict | None:
    """Çıkar / listeden sil. Alan ya da duraklatılmış kişiye bot bir kez haber verir. `None`: bu kullanıcının böyle bir kaydı yok."""
    uid = safe_user_id(user_id)
    t = time.time() if now is None else now

    def run(conn):
        row = conn.execute("SELECT chat_id, state, locale FROM tg_recipient WHERE id = ? AND user_id = ?", (recipient_id, uid)).fetchone()
        if row is None:
            return None
        _drop_waiting(conn, recipient_id)
        conn.execute("DELETE FROM tg_recipient WHERE id = ?", (recipient_id,))
        notified = row["state"] in ("active", "paused")
        if notified:
            payload = {"kind": "removed", "sender": _sender(conn, uid) or "", "locale": row["locale"]}
            enqueue_in(conn, uid, f"removed:{recipient_id}", payload, t, chat_id=row["chat_id"], guest=True)
        return {"notified": notified}

    return _transaction(run)


# ---------------------------------------------------------------------- gönderim
def deliverable(recipient_id: int) -> dict | None:
    """Gönderim anındaki kapı: kişi alıyor VE kullanıcının kendi bağlantısı etkin. Dönen: sohbet, dil, gönderen adı."""

    def run(conn):
        r = conn.execute(
            "SELECT g.chat_id, g.locale, s.name FROM tg_recipient g JOIN tg_link l ON l.user_id = g.user_id AND l.active = 1 "
            "LEFT JOIN tg_sender s ON s.user_id = g.user_id WHERE g.id = ? AND g.state = 'active'", (recipient_id,)).fetchone()
        return {"chat_id": r["chat_id"], "locale": r["locale"], "sender": r["name"] or ""} if r else None

    return _read(run)


def set_unreachable(recipient_id: int, now: float | None = None) -> None:
    t = time.time() if now is None else now

    def run(conn):
        conn.execute("UPDATE tg_recipient SET state = 'unreachable', updated_at = ? WHERE id = ? AND state != 'left'", (t, recipient_id))
        _drop_waiting(conn, recipient_id)

    _transaction(run)


def set_unreachable_chat(user_id: str, chat_id: int, now: float | None = None) -> None:
    uid = safe_user_id(user_id)
    row = _read(lambda conn: conn.execute("SELECT id FROM tg_recipient WHERE user_id = ? AND chat_id = ?", (uid, chat_id)).fetchone())
    if row is not None:
        set_unreachable(row["id"], now)


# ---------------------------------------------------------------------- davetli tarafı (/stop)
def sources_for_chat(chat_id: int) -> list[dict]:
    """Bu sohbete mesaj gönderen (ayrılmadığı) kullanıcılar."""

    def run(conn):
        rows = conn.execute("SELECT g.id, g.user_id, g.since, s.name FROM tg_recipient g LEFT JOIN tg_sender s ON s.user_id = g.user_id "
                            "WHERE g.chat_id = ? AND g.state != 'left' ORDER BY g.id", (chat_id,)).fetchall()
        return [{"id": r["id"], "user_id": r["user_id"], "since": r["since"], "sender": r["name"] or ""} for r in rows]

    return _read(run)


def leave(chat_id: int, recipient_id: int, now: float | None = None) -> bool:
    """Kişi ayrılır. Kayıt yalnız bu sohbete aitse değişir (sahte düğme başkasına dokunamaz)."""
    t = time.time() if now is None else now

    def run(conn):
        cur = conn.execute("UPDATE tg_recipient SET state = 'left', updated_at = ? WHERE id = ? AND chat_id = ? AND state != 'left'", (t, recipient_id, chat_id))
        if cur.rowcount == 0:
            return False
        _drop_waiting(conn, recipient_id)
        return True

    return _transaction(run)


def prune(now: float) -> None:
    _transaction(lambda conn: conn.execute("DELETE FROM tg_invite WHERE expires_at <= ?", (now - INVITE_KEEP_SEC,)))
