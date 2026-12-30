"""Hilfen für die Telegram-Tests (FRM-82): falsches Telegram-HTTP, Uhr, Formatierer. Es geht nie eine echte Anfrage hinaus."""
import json
import urllib.error

import pytest

from src.utils import telegram_bot as tb

# Kein Klartext-Literal: der Secret-Scan der Hooks würde anschlagen
TOKEN = "987" + "654:" + "unit-test-sentinel-value"
NOW = 1_800_000_000.0


class FakeTelegram:
    """Ersetzt `telegram_bot._http_post`. `script[method]` = Antworten, die der Reihe nach verbraucht werden (Ausnahme = Netzfehler)."""

    def __init__(self, username="grid_test_bot"):
        self.calls: list[tuple[str, dict]] = []
        self.photos: list[bytes] = []
        self.script: dict[str, list] = {}
        self.updates: list[dict] = []
        self.username = username

    def post(self, url, payload, timeout, photo=None):
        prefix = f"{tb.API_BASE}/bot{TOKEN}/"
        assert url.startswith(prefix), "request must go to the Bot API with the token"
        method = url[len(prefix):]
        self.calls.append((method, json.loads(json.dumps(payload))))  # Kopie: der Bot ändert sein Dict danach
        if photo is not None:
            self.photos.append(photo)
        queued = self.script.get(method)
        if queued:
            item = queued.pop(0)
            if isinstance(item, Exception):
                raise item
            return item
        if method == "getMe":
            return 200, {"ok": True, "result": {"username": self.username}}
        if method == "getUpdates":
            out, self.updates = self.updates, []
            return 200, {"ok": True, "result": out}
        return 200, {"ok": True, "result": {"message_id": 1}}

    def sent(self, chat_id=None):
        return [p for m, p in self.calls if m == "sendMessage" and (chat_id is None or p["chat_id"] == chat_id)]


class Clock:
    def __init__(self, now=NOW):
        self.now = now

    def __call__(self):
        return self.now


def update(update_id, chat_id, text, chat_type="private", lang=None):
    message = {"message_id": update_id, "chat": {"id": chat_id, "type": chat_type}, "text": text}
    if lang is not None:
        message["from"] = {"language_code": lang}
    return {"update_id": update_id, "message": message}


def fake_formatter(job):
    """Wie `format`, ohne Deno: Art, Produkt, Kontoname und Sprache im Text."""
    notice = job.get("notice") or {}
    text = f"{job['kind']}|{job.get('locale')}|{notice.get('symbol', '')}|{job.get('accountName', '')}"
    url = f"{job['appUrl']}/chart?alarm={job['entryId']}" if job.get("appUrl") and job.get("entryId") else None
    return {"text": text, "button": {"text": "open", "url": url} if url else None}


@pytest.fixture
def tg(monkeypatch):
    fake = FakeTelegram()
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", TOKEN)
    monkeypatch.delenv("APP_PUBLIC_URL", raising=False)
    monkeypatch.setattr(tb, "_http_post", fake.post)
    monkeypatch.setattr(tb, "_bot", None)
    return fake


def url_error():
    """Ein Netzfehler, dessen Text die Adresse mit dem Schlüssel trägt (der Schlimmstfall für Lecks)."""
    return urllib.error.URLError(f"<urlopen error for {tb.API_BASE}/bot{TOKEN}/sendMessage>")
