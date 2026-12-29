"""SYS-23: Obergrenze für den Body jeder Anfrage (1227-A3.57).

Ohne sie liest FastAPI einen beliebig großen JSON-Body in den Speicher. Reines ASGI: gezählt wird beim Lesen, also auch ohne
Content-Length (chunked). Läuft innerhalb von CORS und Schlüsselprüfung (main.py): 413 trägt CORS-Header, ohne Schlüssel kommt 401.
"""
import re

from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

MAX_BODY_BYTES = 1024 * 1024
TOO_LARGE = "Request body is too large"

# (Methode, Pfad, Grenze). None: die Route liest den Body selbst in Stücken und zählt dort mit eigener Grenze.
ROUTE_LIMITS: tuple[tuple[str, re.Pattern[str], int | None], ...] = (
    ("POST", re.compile(r"/api/accounts/[^/]+/media"), None),  # account_media.MAX_BYTES (10 MB)
    ("PUT", re.compile(r"/api/market/[^/]+/imports/[^/]+/chunk"), None),  # csv_import.MAX_CHUNK_BYTES (4 MB)
    ("POST", re.compile(r"/api/backtest/reports"), None),  # backtest_reports.MAX_PAYLOAD_BYTES (4 MB)
    # 999 Setups (Magic-Bereich des Bots) mit allen Feldern sind 1,6 MB
    ("POST", re.compile(r"/api/settings/[^/]+"), 2 * 1024 * 1024),
    # 500 Einträge je Paket, je bis 2 × HISTORY_JSON_MAX + Felder (models.HistorySyncModel): 4,3 MB gemessen
    ("POST", re.compile(r"/api/formation-history/[^/]+/sync"), 5 * 1024 * 1024),
)


def limit_for(method: str, path: str) -> int | None:
    for route_method, pattern, limit in ROUTE_LIMITS:
        if method == route_method and pattern.fullmatch(path):
            return limit
    return MAX_BODY_BYTES


class BodyLimitMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        limit = limit_for(scope["method"], scope["path"]) if scope["type"] == "http" else None
        if limit is None:
            await self.app(scope, receive, send)
            return
        declared = next((v for k, v in scope["headers"] if k == b"content-length"), b"")
        if declared.isdigit() and int(declared) > limit:
            await JSONResponse(status_code=413, content={"detail": TOO_LARGE})(scope, receive, send)
            return
        read = 0

        async def counted_receive():
            nonlocal read
            message = await receive()
            if message["type"] == "http.request":
                read += len(message.get("body", b""))
                if read > limit:
                    # FastAPI reicht eine HTTPException aus dem Body-Lesen unverändert als Antwort weiter
                    raise HTTPException(status_code=413, detail=TOO_LARGE)
            return message

        await self.app(scope, counted_receive, send)
