"""FRM-82: Telegram botu (plan 1219-A1, Faz 2). Yalnız standart kütüphane (`urllib`), yeni bağımlılık yok.

- Anahtar yalnız VPS ortam değişkeni `TELEGRAM_BOT_TOKEN`'dır. Yoksa Telegram kapalıdır, thread başlamaz, hiçbir şey gitmez.
  Anahtar loga, hata metnine ve durum uçlarına HİÇ girmez: URL yalnız `call_api` içinde kurulur, ağ hataları anahtarsız `TelegramApiError`
  olur (zincirleme yok), loglar yalnız hata türünü yazar.
- Yoklama thread'i: `getUpdates` uzun yoklama (webhook ile birlikte çalışmaz: başlangıçta `deleteWebhook`; dışarıya uç açılmaz).
  Offset kalıcıdır (`tg_kv`). `/start <kod>` bağlar, `/stop` çözer, bağlı sohbetin başka mesajı kısa yardım alır. Grup ve kanallar yok sayılır.
- Davetliler (FRM-95, `telegram_guests.py`): `/start <davet>` sohbeti gönderenin listesine ekler (ChartFo hesabı gerekmez). `/stop` tek kaynakta
  hemen ayrılır, birden çok kaynakta (kendi bağlantısı dahil) düğme gösterir (`callback_query`). Düğme verisi yalnız basan sohbetin kayıtlarında
  iş görür ve yalnız düğme gösterilirken var olanlara dokunur. Davetli satırı gönderim anında yeniden denetlenir (kişi alıyor, kullanıcının
  bağlantısı etkin); 403 yalnız o kişiyi "ulaşılamıyor" yapar.
- Yanıt thread'i (FRM-90, 1228-A7.2): bağlanamayan özel sohbete üç yanıttan biri (kod geçersiz, sohbet bağlı değil, sohbet başka kullanıcıda).
  Kullanıcısı yoktur: `tg_outbox` satırı yazılmaz, yeniden deneme yok. Sohbet başına dakikada bir, hepsi için dakikada en çok `REPLY_GLOBAL_MAX`
  (yabancılar botun Telegram kotasını tüketip formasyon mesajlarını geciktirmesin). Dil mesajın `from.language_code`'undan.
- Gönderme thread'i: giden kuyruk (SQLite, `telegram_db`). Sohbet başına ≥1 sn ara; 429'da `retry_after`. Geçici hata (ağ, zaman aşımı,
  5xx, geçersiz anahtar, metin üretilemedi) deneme sayısıyla düşürmez: bekleme büyür, 5 dakikada durur. Kalıcı hata (400, 403) hemen düşer
  (403 ve "chat not found": bağlantı pasif). Yalnız 6 saatten eski satır yaştan düşer. Alarm, yardım cevabından önce gider ve bir turda
  sohbet başına sınırlı satır okunur (`due_messages`). Kuyruk yeniden başlatmada kaybolmaz; aynı bildirim `dedupe` ile iki kez yazılmaz.
  Gönderim sonrası çökme en kötü durumda tek bir yinelemeye yol açar (en az bir kez).
- Mesaj metni Deno servisinin `format` komutundan gelir (kullanıcının dilinde, tarayıcı metinleriyle).
"""
from __future__ import annotations

import json
import os
import queue
import re
import secrets
import threading
import time
import urllib.error
import urllib.request
from collections import OrderedDict, deque

from src.utils import telegram_db as tdb
from src.utils import telegram_guests as guests
from src.utils import telegram_shots
from src.utils.worker_obs import obs_log

API_BASE = "https://api.telegram.org"
POLL_TIMEOUT_SEC = 25
MIN_CHAT_INTERVAL_SEC = 1.0
MAX_AGE_SEC = 6 * 3600
RETRY_BASE_SEC = 2.0
FORMAT_RETRY_BASE_SEC = 30.0
RETRY_MAX_SEC = 300.0
IDENTITY_RETRY_SEC = 30
HELD_RELEASE_SEC = 900
REPLY_CHAT_INTERVAL_SEC = 60.0  # FRM-90: aynı sohbete en çok bir yanıt; toplam sınırın penceresi de budur
REPLY_GLOBAL_MAX = 20  # pencere başına bütün sohbetler
REPLY_QUEUE_MAX = 20  # bekleyen yanıtlar; dolunca yenisi düşer
REPLY_CHAT_MEMORY = 1000  # sohbet sınırının belleği; dolunca en eski düşer
CAPTION_MAX = 1024  # Telegram: resim altı yazısı; uzunu metin mesajı olarak gider
PHOTO_TIMEOUT_SEC = 30.0
REPLY_LOCALES = ("tr", "en", "de")
# /stop düğmesi: `s:r:<kişi kaydı>:<an>` | `s:o:<an>` (kendi bağlantısı) | `s:a:<an>` (hepsi); Telegram sınırı 64 bayt
BUTTON_RE = re.compile(r"s:(?:r:(\d{1,12})|(o)|(a)):(\d{1,12})")


def token() -> str:
    return os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()


def configured() -> bool:
    return bool(token())


def app_url() -> str:
    return os.environ.get("APP_PUBLIC_URL", "").strip()


class TelegramApiError(Exception):
    """Bot API hatası. Metni ve alanları anahtar, URL ya da sohbet kimliği taşımaz (yalnız tür ve durum kodu)."""

    def __init__(self, kind: str, status: int | None = None, retry_after: float | None = None, description: str = ""):
        super().__init__(f"{kind} {status or ''}".strip())
        self.kind = kind  # network | rate | forbidden | bad_request | auth | conflict | server | other
        self.status = status
        self.retry_after = retry_after
        self.description = description.lower()[:200]


def _multipart(payload: dict, photo: bytes) -> tuple[bytes, str]:
    """Alanlar ve `photo` dosyası (`multipart/form-data`): gövde ve içerik türü. Liste ve nesneler JSON olarak yazılır."""
    mark = f"chartfo-{secrets.token_hex(16)}"
    parts = []
    for name, value in payload.items():
        text = value if isinstance(value, str) else json.dumps(value)
        parts.append(f'--{mark}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{text}\r\n'.encode("utf-8"))
    parts.append(f'--{mark}\r\nContent-Disposition: form-data; name="photo"; filename="formation.png"\r\nContent-Type: image/png\r\n\r\n'.encode("utf-8"))
    return b"".join([*parts, photo, f"\r\n--{mark}--\r\n".encode("ascii")]), f"multipart/form-data; boundary={mark}"


def _http_post(url: str, payload: dict, timeout: float, photo: bytes | None = None) -> tuple[int, dict]:
    """Tek HTTP isteği (testlerde değiştirilir). Ağ hatası `OSError`. HTTP hata koduları (4xx/5xx) dönüş değeridir."""
    data, kind = (json.dumps(payload).encode("utf-8"), "application/json") if photo is None else _multipart(payload, photo)
    request = urllib.request.Request(url, data=data, headers={"Content-Type": kind}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 (https, sabit sunucu)
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as exc:
        status = exc.code
        try:
            raw = exc.read()
        except OSError:
            raw = b""
    try:
        body = json.loads(raw)
    except ValueError:
        body = {}
    return status, body if isinstance(body, dict) else {}


def call_api(method: str, params: dict | None = None, timeout: float = 15.0, photo: bytes | None = None):
    """Bot API çağrısı; dönen `result`. Hata: `TelegramApiError` (anahtarsız)."""
    tok = token()
    if not tok:
        raise TelegramApiError("auth")
    failed = False
    try:
        extra = {} if photo is None else {"photo": photo}
        status, body = _http_post(f"{API_BASE}/bot{tok}/{method}", params or {}, timeout, **extra)
    except Exception:  # noqa: BLE001  (URLError, zaman aşımı, SSL … hata metni URL taşıyabilir: bilerek atılır)
        failed = True
    if failed:  # `except` bloğunun dışında: `__context__` zinciri de anahtarı taşımaz
        raise TelegramApiError("network")
    if status == 200 and body.get("ok"):
        return body.get("result")
    params_ = body.get("parameters") if isinstance(body.get("parameters"), dict) else {}
    desc = str(body.get("description") or "")
    retry = params_.get("retry_after")
    if status == 429:
        raise TelegramApiError("rate", status, float(retry) if isinstance(retry, (int, float)) else 5.0, desc)
    if status == 403:
        raise TelegramApiError("forbidden", status, description=desc)
    if status == 400:
        raise TelegramApiError("bad_request", status, description=desc)
    if status in (401, 404):
        raise TelegramApiError("auth", status, description=desc)
    if status == 409:
        raise TelegramApiError("conflict", status, description=desc)
    if status >= 500:
        raise TelegramApiError("server", status, description=desc)
    raise TelegramApiError("other", status, description=desc)


def _default_formatter(job: dict) -> dict:
    from src.utils.scan_service import get_service

    return get_service().call("format", **job)


def _default_locale(user_id: str) -> str | None:
    from src.api.user_prefs import read_user_prefs

    prefs = read_user_prefs(user_id) or {}
    value = prefs.get("locale")
    locale = value.get("locale") if isinstance(value, dict) else None
    return locale if isinstance(locale, str) else None


def _default_state(user_id: str) -> dict | None:
    """FRM-89: `linked` mesajı için kullanıcının alarm durumu (alanlar ve yalnız erişebildiği hesaplar, favorileriyle). Sayımı Deno
    servisi yapar (`telegramReady.ts`, tarayıcıyla aynı tanım). `None` = bilinmiyor ya da tarama sunucuda kapalı: mesaj söz vermez."""
    from src.api.access import can_access_account
    from src.api.auth import ADMIN, ROLE_USER, Principal
    from src.api.favorites import _read
    from src.api.helpers import _load_accounts
    from src.api.user_prefs import read_user_prefs
    from src.utils import formation_alarm

    if not formation_alarm.enabled():
        return None
    prefs = read_user_prefs(user_id)
    if prefs is None:
        return None
    rows = prefs.get("formation_alarm_rows")
    rows = rows if isinstance(rows, dict) else {}
    principal = ADMIN if user_id == ADMIN.user_id else Principal(user_id=user_id, name="", role=ROLE_USER)
    accounts = []
    for account in _load_accounts():
        acc_id = str(account.get("id"))
        entry = rows.get(acc_id)
        # Worker'ın taradığıyla aynı: sunucusu olan ve kullanıcının erişebildiği hesap
        if not isinstance(entry, dict) or not str(account.get("server") or "").strip() or not can_access_account(principal, acc_id):
            continue
        accounts.append({"id": acc_id, "favorites": [s for s in _read(acc_id) if isinstance(s, str)] if entry.get("fav") is True else []})
    return {
        "prefs": {"formation_alarm": prefs.get("formation_alarm"), "formation_alarm_rows": rows},
        "accounts": accounts,
        "limit": formation_alarm.max_products(),
    }


def _person_name(message: dict) -> str:
    """Davetlinin Telegram adı: kullanıcının listesinde görünür, loga girmez."""
    sender = message.get("from")
    if not isinstance(sender, dict):
        return ""
    return " ".join(str(sender.get(key) or "") for key in ("first_name", "last_name"))


def _reply_locale(message: dict) -> str:
    sender = message.get("from")
    code = sender.get("language_code") if isinstance(sender, dict) else None
    base = code.split("-")[0].lower() if isinstance(code, str) else ""
    return base if base in REPLY_LOCALES else "en"


class TelegramBot:
    def __init__(self, formatter=None, locale_fn=None, clock=time.time, state_fn=None):
        self._formatter = formatter or _default_formatter
        self._locale_fn = locale_fn or _default_locale
        self._state_fn = state_fn or _default_state
        self._clock = clock
        self._username: str | None = None
        self._identity_tried = 0.0
        self._prepared = False
        self._chat_free_at: dict[int, float] = {}
        self._stop = threading.Event()
        self._wake_event = threading.Event()
        self._threads: list[threading.Thread] = []
        self._identity_lock = threading.Lock()
        # FRM-90: kullanıcısız yanıtlar. Yoklama yalnız kuyruğa yazar; sınır alanlarını yalnız yanıt thread'i kullanır.
        self._replies: queue.Queue[tuple[int, str, str, str | None]] = queue.Queue(maxsize=REPLY_QUEUE_MAX)
        self._replied: OrderedDict[int, float] = OrderedDict()
        self._reply_times: deque[float] = deque()
        self._reply_texts: dict[tuple[str, str], str] = {}

    # ------------------------------------------------------------ kimlik
    @property
    def username(self) -> str | None:
        return self._username

    def ensure_username(self, timeout: float = 10.0) -> str | None:
        """Botun kullanıcı adı (`getMe`, önbellekli). Ulaşılamazsa `None` (30 sn'de bir yeniden denenir)."""
        if self._username or not configured():
            return self._username
        with self._identity_lock:
            if self._username or self._clock() - self._identity_tried < IDENTITY_RETRY_SEC:
                return self._username
            self._identity_tried = self._clock()
            try:
                me = call_api("getMe", timeout=timeout)
                name = me.get("username") if isinstance(me, dict) else None
                self._username = name if isinstance(name, str) and name else None
            except TelegramApiError as exc:
                obs_log.info("[telegram] getMe failed: %s", exc.kind)
        return self._username

    def prepare(self) -> bool:
        """Yoklamadan önce: kimlik ve (varsa) webhook'u kaldırma. Dönen: hazır mı."""
        if self._prepared:
            return True
        if self.ensure_username() is None:
            return False
        try:
            call_api("deleteWebhook", {"drop_pending_updates": False})
        except TelegramApiError as exc:
            obs_log.info("[telegram] deleteWebhook failed: %s", exc.kind)
            return False
        self._prepared = True
        return True

    # ------------------------------------------------------------ gelen
    def poll_once(self, timeout: int = POLL_TIMEOUT_SEC) -> int:
        """Bir `getUpdates` turu; dönen: işlenen güncelleme sayısı. Offset her güncellemeden sonra kalıcıdır."""
        raw = tdb.get_kv("offset")
        params: dict = {"timeout": timeout, "allowed_updates": ["message", "callback_query"]}
        if raw is not None:
            params["offset"] = int(raw)
        updates = call_api("getUpdates", params, timeout=timeout + 10) or []
        for update in updates:
            if not isinstance(update, dict) or not isinstance(update.get("update_id"), int):
                continue
            try:
                self.handle_update(update)
            except Exception as exc:  # noqa: BLE001  (tek güncelleme turu durdurmasın)
                obs_log.warning("[telegram] update failed: %s", type(exc).__name__)
            tdb.set_kv("offset", str(update["update_id"] + 1))
        return len(updates)

    def handle_update(self, update: dict) -> None:
        query = update.get("callback_query")
        if isinstance(query, dict):
            self._handle_button(update["update_id"], query)
            return
        message = update.get("message")
        if not isinstance(message, dict):
            return
        chat = message.get("chat")
        if not isinstance(chat, dict) or chat.get("type") != "private" or not isinstance(chat.get("id"), int):
            return  # grup ve kanallar yok sayılır
        chat_id = chat["id"]
        text = message.get("text")
        if not isinstance(text, str):
            return
        parts = text.strip().split()
        command = parts[0].split("@")[0].lower() if parts else ""
        now = self._clock()
        update_id = update["update_id"]
        with_code = command == "/start" and len(parts) == 2
        if with_code and guests.is_invite_code(parts[1]):
            self._accept(chat_id, parts[1], message, update_id, now)
            return
        if with_code:
            result, user_id = tdb.consume_code(parts[1], chat_id, now) if tdb.CODE_RE.fullmatch(parts[1]) else ("invalid", None)
            if result == "linked" and user_id:
                tdb.enqueue(user_id, f"upd:{update_id}", {"kind": "linked"}, chat_id=chat_id, now=now)
                self.wake()
                return
            if result == "chat_taken":
                self._queue_reply(chat_id, "chat_taken", _reply_locale(message))
                return
        link = tdb.link_by_chat(chat_id)
        sources = guests.sources_for_chat(chat_id)
        if command == "/stop" and sources:
            if link is None and len(sources) == 1:
                self._leave(chat_id, sources, _reply_locale(message), update_id, now)
            else:
                self._ask_which(chat_id, link, sources, _reply_locale(message), update_id, now)
            self.wake()
            return
        if link is None and sources and not with_code:
            self._queue_reply(chat_id, "guest_help", _reply_locale(message))
            return
        if link is None:
            # süresi geçmiş, kullanılmış ve hiç var olmamış kod aynı yanıtı alır (kodun var olup olmadığı anlaşılmaz)
            self._queue_reply(chat_id, "code_invalid" if with_code else "not_linked", _reply_locale(message))
            return
        # bağlı sohbette geçersiz kod `help` alır (1228-A7.2.1: eski bağlantıya yeniden basılmış)
        user_id = link["user_id"]
        if not link["active"]:
            tdb.set_active(chat_id, True)  # kullanıcı yazdı: sohbet yeniden ulaşılabilir
        if command == "/stop":
            tdb.unlink(user_id)
            tdb.enqueue(user_id, f"upd:{update_id}", {"kind": "unlinked"}, chat_id=chat_id, now=now)
        else:
            tdb.enqueue(user_id, f"upd:{update_id}", {"kind": "help"}, chat_id=chat_id, now=now)
        self.wake()

    # ------------------------------------------------------------ davetliler (FRM-95)
    def _accept(self, chat_id: int, code: str, message: dict, update_id: int, now: float) -> None:
        locale = _reply_locale(message)
        result = guests.accept_invite(code, chat_id, _person_name(message), locale, now, dedupe=f"upd:{update_id}")[0] if tdb.CODE_RE.fullmatch(code) else "invalid"
        if result == "joined":
            self.wake()  # karşılama kabul ile aynı işlemde kuyruğa girdi
        else:
            self._queue_reply(chat_id, f"invite_{result}", locale)

    def _leave(self, chat_id: int, sources: list[dict], locale: str, update_id: int, now: float) -> None:
        gone = [s for s in sources if guests.leave(chat_id, s["id"], now)]
        if not gone:
            return
        payload = {"kind": "left", "senders": [s["sender"] for s in gone], "remaining": [s["sender"] for s in guests.sources_for_chat(chat_id)], "locale": locale}
        tdb._transaction(lambda conn: tdb.enqueue_in(conn, gone[0]["user_id"], f"left:{update_id}", payload, now, chat_id=chat_id, guest=True))

    def _ask_which(self, chat_id: int, link: dict | None, sources: list[dict], locale: str, update_id: int, now: float) -> None:
        issued = int(now)
        choices = [[f"s:o:{issued}", None]] if link else []
        choices += [[f"s:r:{s['id']}:{issued}", s["sender"]] for s in sources]
        choices.append([f"s:a:{issued}", False])
        uid = link["user_id"] if link else sources[0]["user_id"]
        payload = {"kind": "stop_choice", "choices": choices, "locale": locale}
        tdb._transaction(lambda conn: tdb.enqueue_in(conn, uid, f"upd:{update_id}", payload, now, chat_id=chat_id, guest=True))

    def _handle_button(self, update_id: int, query: dict) -> None:
        message = query.get("message")
        chat = message.get("chat") if isinstance(message, dict) else None
        if not isinstance(chat, dict) or chat.get("type") != "private" or not isinstance(chat.get("id"), int):
            return
        chat_id = chat["id"]
        if isinstance(query.get("id"), str):
            try:  # düğmedeki bekleme işaretini kapatır; başarısızlığı işlemi durdurmaz
                call_api("answerCallbackQuery", {"callback_query_id": query["id"]}, timeout=5.0)
            except TelegramApiError as exc:
                obs_log.info("[telegram] answerCallbackQuery failed: %s", exc.kind)
        data = query.get("data")
        match = BUTTON_RE.fullmatch(data) if isinstance(data, str) else None
        if match is None:
            return
        person, own, everything, issued = match.group(1), match.group(2), match.group(3), int(match.group(4))
        now = self._clock()
        # Yalnız bu sohbetin, düğme gösterildiğinde var olan kayıtları: eski ya da uydurulmuş düğme başka bir şeye dokunmaz
        sources = [s for s in guests.sources_for_chat(chat_id) if int(s["since"]) <= issued and (everything or person == str(s["id"]))]
        link = tdb.link_by_chat(chat_id) if own or everything else None
        if link is not None and int((tdb.get_link(link["user_id"]) or {}).get("linked_at", issued + 1)) <= issued:
            tdb.unlink(link["user_id"])
            tdb.enqueue(link["user_id"], f"upd:{update_id}", {"kind": "unlinked"}, chat_id=chat_id, now=now)
        self._leave(chat_id, sources, _reply_locale(query), update_id, now)
        self.wake()

    # ------------------------------------------------------------ kullanıcısız yanıtlar (FRM-90)
    def _queue_reply(self, chat_id: int, kind: str, locale: str) -> None:
        """Yanıtı yanıt thread'ine bırakır; yoklamayı bekletmez, kuyruk doluysa düşürür. Sohbetin o anki sahibi de gider: bağlantı
        değişirse yanıt geçersizleşir."""
        try:
            self._replies.put_nowait((chat_id, kind, locale, self._chat_owner(chat_id)))
        except queue.Full:
            return

    @staticmethod
    def _chat_owner(chat_id: int) -> str | None:
        link = tdb.link_by_chat(chat_id)
        return link["user_id"] if link else None

    def _reply_allowed(self, chat_id: int, now: float) -> bool:
        last = self._replied.get(chat_id)
        if last is not None and now - last < REPLY_CHAT_INTERVAL_SEC:
            return False
        while self._reply_times and now - self._reply_times[0] >= REPLY_CHAT_INTERVAL_SEC:
            self._reply_times.popleft()
        return len(self._reply_times) < REPLY_GLOBAL_MAX

    def _count_reply(self, chat_id: int, now: float) -> None:
        self._reply_times.append(now)
        self._replied[chat_id] = now
        self._replied.move_to_end(chat_id)
        while len(self._replied) > REPLY_CHAT_MEMORY:
            self._replied.popitem(last=False)

    def _send_reply(self, chat_id: int, kind: str, locale: str, owner: str | None) -> None:
        """Tek deneme; hata (Deno servisi hazır değil, Telegram reddi, ağ) yanıtı düşürür. Sınır gönderim anında sayılır (geciken
        kuyruk toplu gitmez); başarısız deneme de sayılır. Loga yalnız hata türü girer."""
        if not self._reply_allowed(chat_id, self._clock()):
            return
        counted = True
        try:
            text = self._reply_texts.get((kind, locale))
            if text is None:
                # metin sabittir ve bir kez üretilir: Deno servisinin kilidi tarama ve formasyon mesajlarıyla ortaktır
                text = str(self._formatter({"kind": kind, "locale": locale}).get("text") or "")
                if not text:
                    return
                self._reply_texts[(kind, locale)] = text
            if self._chat_owner(chat_id) != owner:
                counted = False  # beklerken bağlandı ya da çözüldü: eski öneri yanıltır
                return
            call_api("sendMessage", {"chat_id": chat_id, "text": text, "disable_web_page_preview": True})
        except TelegramApiError as exc:
            obs_log.info("[telegram] reply failed: %s", exc.kind)
        except Exception as exc:  # noqa: BLE001
            obs_log.info("[telegram] reply skipped: %s", type(exc).__name__)
        finally:
            if counted:
                self._count_reply(chat_id, self._clock())

    def process_replies_once(self) -> None:
        """Bekleyen yanıtları gönderir (testler; thread aynı işi `_reply_loop` içinde yapar)."""
        while True:
            try:
                item = self._replies.get_nowait()
            except queue.Empty:
                return
            self._send_reply(*item)

    def _reply_loop(self) -> None:
        while not self._stop.is_set():
            try:
                item = self._replies.get(timeout=1.0)
            except queue.Empty:
                continue
            self._send_reply(*item)

    # ------------------------------------------------------------ giden
    def wake(self) -> None:
        self._wake_event.set()

    def _render(self, row: dict, gate: dict | None = None) -> dict:
        payload = row["payload"]
        # Davetlinin dili kendi Telegram dilidir; kullanıcının ayarı yalnız kendi mesajlarında
        locale = gate["locale"] if gate else payload.get("locale") or self._locale_fn(row["user_id"])
        job: dict = {"kind": payload["kind"], "locale": locale}
        job.update({key: payload[key] for key in ("sender", "senders", "remaining") if key in payload})
        if payload["kind"] == "stop_choice":
            out = self._formatter(job)
            labels = {None: out.get("own"), False: out.get("all")}  # None: kendi bağlantısı, False: hepsi
            return {"text": out.get("text"), "keyboard": [[str(labels.get(sender, sender) or "—"), data] for data, sender in payload["choices"]]}
        if payload["kind"] == "linked":
            try:
                state = self._state_fn(row["user_id"])
            except Exception as exc:  # noqa: BLE001  (okunamayan durum mesajı geciktirmez; söz vermeyen metin gider)
                obs_log.info("[telegram] alarm state unreadable: %s", type(exc).__name__)
                state = None
            if state is not None:
                job["state"] = state
        elif payload["kind"] == "notice":
            job.update(notice=payload["notice"], accountName=payload.get("account_name") or "", brokerTime=payload.get("broker_time"),
                       appUrl=app_url(), entryId=payload.get("entry"))
            if payload.get("trade"):
                job["trade"] = payload["trade"]
        elif payload["kind"] == "many":
            job.update(count=payload.get("count"), symbols=payload.get("symbols") or [], appUrl=app_url(), items=payload.get("items"),
                       accountName=payload.get("account_name") or "", brokerTime=payload.get("broker_time"))
        elif payload["kind"].startswith("outage_"):
            job["accountName"] = payload.get("account_name") or ""
            job.update({k: payload[k] for k in ("last_ok", "failures", "until") if k in payload})
        if gate:  # 1229-A3.6: davetlide hesap adı, düğme ve uygulama bağlantısı yok
            job["sender"] = gate["sender"]
            for key in ("accountName", "appUrl", "entryId"):
                job.pop(key, None)
        return self._formatter(job)

    def process_outbox_once(self, now: float | None = None) -> int:
        """Vadesi gelen mesajları gönderir (sohbet başına en çok bir, ≥1 sn ara). Dönen: gönderilen sayı."""
        now = self._clock() if now is None else now
        sent = 0
        for row in tdb.due_messages(now):
            if now - row["created_at"] > MAX_AGE_SEC:
                tdb.mark(row["id"], "dropped", now)
                obs_log.info("[telegram] message too old, dropped")
                continue
            chat_id = row["chat_id"]
            gate = None
            if row["recipient_id"] is not None:
                gate = guests.deliverable(row["recipient_id"])
                if gate is None:  # duraklatıldı, ayrıldı, çıkarıldı ya da kullanıcının bağlantısı etkin değil
                    tdb.mark(row["id"], "dropped", now)
                    continue
                chat_id = gate["chat_id"]
            elif chat_id is None:
                link = tdb.get_link(row["user_id"])
                if link is None or not link["active"]:
                    tdb.mark(row["id"], "dropped", now)  # bağlantı kalktı ya da bot engellendi
                    continue
                chat_id = link["chat_id"]
            if self._chat_free_at.get(chat_id, 0.0) > now:
                continue
            try:
                message = self._render(row, gate)
            except Exception as exc:  # noqa: BLE001
                obs_log.warning("[telegram] format failed: %s", type(exc).__name__)
                self._retry(row, None, now, FORMAT_RETRY_BASE_SEC)  # sohbetin suçu değil: öteki mesajları beklemez
                continue
            photo = self._photo(row, message)
            now = max(now, self._clock())  # resim (olmasa da denemesi) saniyeler sürer: beklemeler gönderim anından sayılır
            if self._send(row, chat_id, message, now, photo):
                sent += 1
        return sent

    def _retry(self, row: dict, chat_id: int | None, now: float, base: float) -> None:
        """Geçici hata: satır kalır (6 saatlik yaşına kadar). `attempts` yalnız beklemeyi büyütür; `chat_id` verilirse sohbet de bekler."""
        attempts = row["attempts"] + 1
        delay = min(base * (2 ** min(attempts - 1, 16)), RETRY_MAX_SEC)
        tdb.reschedule(row["id"], now + delay, attempts)
        if chat_id is not None:
            self._chat_free_at[chat_id] = max(self._chat_free_at.get(chat_id, 0.0), now + delay)

    @staticmethod
    def _photo(row: dict, message: dict) -> bytes | None:
        """FRM-94: tek formasyon bildiriminin resmi. Özet, kesinti ve kendi işlemlerinin mesajları metindir. Davetliye yalnız metin gider
        (1229-A3.13.8): resim tek kullanımlıktır ve kullanıcının tercihleriyle üretilir, davetli satırı onu hiç istemez."""
        payload = row["payload"]
        if row.get("guest") or payload["kind"] != "notice" or not payload.get("entry") or len(str(message.get("text") or "")) > CAPTION_MAX:
            return None
        from src.api.user_prefs import read_user_prefs

        return telegram_shots.picture(payload["entry"], lambda: read_user_prefs(row["user_id"]))

    def _send(self, row: dict, chat_id: int, message: dict, now: float, photo: bytes | None = None) -> bool:
        text = str(message.get("text") or "")
        button = message.get("button")
        if photo is not None:
            done = self._send_photo(row, chat_id, text, button, now, photo)
            if done is not None:
                return done
        params: dict = {"chat_id": chat_id, "text": text, "disable_web_page_preview": True}
        if isinstance(button, dict) and button.get("url"):
            params["reply_markup"] = {"inline_keyboard": [[{"text": str(button.get("text") or ""), "url": str(button["url"])}]]}
        elif message.get("keyboard"):
            params["reply_markup"] = {"inline_keyboard": [[{"text": label, "callback_data": data}] for label, data in message["keyboard"]]}
        for second_try in (False, True):
            try:
                call_api("sendMessage", params)
            except TelegramApiError as exc:
                if exc.kind == "rate":
                    wait = (exc.retry_after or 5.0) + 1.0
                    tdb.reschedule(row["id"], now + wait, row["attempts"])  # 429 deneme sayılmaz
                    self._chat_free_at[chat_id] = now + wait
                    obs_log.info("[telegram] rate limited, wait %ss", int(wait))
                    return False
                if exc.kind == "forbidden" or (exc.kind == "bad_request" and "chat not found" in exc.description):
                    # Engelleyen kim olarak alıyorsa yalnız o kayıt değişir: davetlinin hatası kullanıcının bağlantısına dokunmaz ve tersi
                    if row["recipient_id"] is not None:
                        guests.set_unreachable(row["recipient_id"], now)
                    elif row["guest"]:
                        guests.set_unreachable_chat(row["user_id"], chat_id, now)  # karşılama satırı: davetli kaydı sohbetten bulunur
                    else:
                        tdb.set_active(chat_id, False)  # kullanıcı botu engelledi: bağlantı pasif
                    tdb.mark(row["id"], "dropped", now)
                    obs_log.info("[telegram] chat unreachable")
                    return False
                if exc.kind == "bad_request" and "url" in params.get("reply_markup", {}).get("inline_keyboard", [[{}]])[0][0] and not second_try:
                    # Düğme adresi reddedildi (örn. localhost): düğmesiz, adres metnin altında yeniden dene
                    url = params.pop("reply_markup")["inline_keyboard"][0][0]["url"]
                    params["text"] = f"{text}\n{url}"
                    continue
                if exc.kind in ("bad_request", "other"):
                    tdb.mark(row["id"], "dropped", now)
                    obs_log.warning("[telegram] message rejected: %s", exc.kind)
                    return False
                obs_log.info("[telegram] send failed: %s", exc.kind)
                self._retry(row, chat_id, now, RETRY_BASE_SEC)
                return False
            tdb.mark(row["id"], "sent", now)
            self._chat_free_at[chat_id] = now + MIN_CHAT_INTERVAL_SEC
            return True
        return False

    def _send_photo(self, row: dict, chat_id: int, text: str, button: object, now: float, photo: bytes) -> bool | None:
        """Resim, altında metin ve düğme. `None`: Telegram resmi reddetti, çağıran aynı bildirimi hemen metin olarak yollar. Belirsiz hatada
        (ağ, 5xx) satır kuyrukta kalır ve sonraki deneme metindir: hemen yollamak bildirimi iki kez gösterebilirdi."""
        params: dict = {"chat_id": chat_id, "caption": text}
        if isinstance(button, dict) and button.get("url"):
            params["reply_markup"] = {"inline_keyboard": [[{"text": str(button.get("text") or ""), "url": str(button["url"])}]]}
        try:
            call_api("sendPhoto", params, timeout=PHOTO_TIMEOUT_SEC, photo=photo)
        except TelegramApiError as exc:
            if exc.kind == "rate":
                wait = (exc.retry_after or 5.0) + 1.0
                tdb.reschedule(row["id"], now + wait, row["attempts"])  # 429 deneme sayılmaz
                self._chat_free_at[chat_id] = now + wait
                telegram_shots.give_back(row["payload"]["entry"], photo)
                obs_log.info("[telegram] rate limited, wait %ss", int(wait))
                return False
            if exc.kind not in ("network", "server"):
                obs_log.info("[telegram] picture not accepted (%s), text only", exc.kind)
                return None
            obs_log.info("[telegram] send failed: %s", exc.kind)
            telegram_shots.pause()  # yükleme takılıyorsa arkadaki mesajlar her resimde yeniden beklemesin
            self._retry(row, chat_id, now, RETRY_BASE_SEC)
            return False
        tdb.mark(row["id"], "sent", now)
        self._chat_free_at[chat_id] = now + MIN_CHAT_INTERVAL_SEC
        return True

    # ------------------------------------------------------------ thread'ler
    def _poll_loop(self) -> None:
        failures = 0
        while not self._stop.is_set():
            delay = 0.0
            try:
                if not self.prepare():
                    delay = 30.0
                else:
                    self.poll_once()
                    failures = 0
            except TelegramApiError as exc:
                failures += 1
                if exc.kind == "rate":
                    delay = exc.retry_after or 5.0
                elif exc.kind in ("conflict", "auth"):
                    delay = 60.0 if exc.kind == "auth" else 30.0
                else:
                    delay = min(5.0 * 2 ** min(failures, 4), 60.0)
                obs_log.info("[telegram] poll failed: %s", exc.kind)
            except Exception as exc:  # noqa: BLE001
                delay = 15.0
                obs_log.warning("[telegram] poll error: %s", type(exc).__name__)
            if delay and self._stop.wait(delay):
                return

    def _send_loop(self) -> None:
        last_prune = 0.0
        while not self._stop.is_set():
            try:
                now = self._clock()
                if now - last_prune > 3600:
                    tdb.prune(now)
                    guests.prune(now)
                    last_prune = now
                tdb.release_held(now, before=now - HELD_RELEASE_SEC)  # yarıda kalan alarm turunun artığı
                self.process_outbox_once(now)
            except Exception as exc:  # noqa: BLE001
                obs_log.warning("[telegram] send loop error: %s", type(exc).__name__)
            self._wake_event.wait(1.0)
            self._wake_event.clear()

    def start(self) -> None:
        if any(t.is_alive() for t in self._threads):
            return
        self._stop.clear()
        self._threads = [threading.Thread(target=self._poll_loop, name="telegram-poll", daemon=True),
                         threading.Thread(target=self._send_loop, name="telegram-send", daemon=True),
                         threading.Thread(target=self._reply_loop, name="telegram-reply", daemon=True)]
        for t in self._threads:
            t.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake_event.set()


_bot: TelegramBot | None = None
_bot_lock = threading.Lock()


def get_bot() -> TelegramBot:
    global _bot
    with _bot_lock:
        if _bot is None:
            _bot = TelegramBot()
        return _bot


def start_if_configured() -> TelegramBot | None:
    """`main.py` startup: anahtar yoksa thread başlamaz."""
    if not configured():
        obs_log.info("[telegram] not set up (TELEGRAM_BOT_TOKEN missing)")
        return None
    from src.utils import shot_browser

    threading.Thread(target=shot_browser.clean_up, name="shot-clean-up", daemon=True).start()  # FRM-92: kapanışta yarım kalan resmin artığı
    bot = get_bot()
    bot.start()
    obs_log.info("[telegram] bot started")
    return bot
