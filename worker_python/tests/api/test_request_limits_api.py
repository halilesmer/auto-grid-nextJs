"""1227-A3.57: Obergrenzen für Notizen, Anfrage-Body und WebSocket-Nachrichten."""
import json
import secrets
import time

import pytest
from starlette.websockets import WebSocketDisconnect

from tests.api.conftest import TEST_PASSWORD, account
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import make_zone

MB = 1024 * 1024
SETTINGS_URL = f"/api/settings/{TEST_ACCOUNT_ID}"
SYNC_URL = f"/api/formation-history/{TEST_ACCOUNT_ID}/sync"


def _account_body(notes: str) -> dict:
    return {"id": "3003", "account_name": "Neu", "login": 3003, "password": TEST_PASSWORD, "server": "Fake-Demo",
            "mt5_path": "C:/MT5/terminal64.exe", "notes": notes}


def _chunks(size: int, step: int = 64 * 1024):
    """Ohne Content-Length (Transfer-Encoding: chunked)."""
    for start in range(0, size, step):
        yield b" " * min(step, size - start)


# --------------------------------------------------------------------------- Notiz
@pytest.mark.feature("ACC-02")
def test_notiz_hoechstens_1000_zeichen(client, seed_accounts):
    seed_accounts()
    assert client.post("/api/accounts", json=_account_body("ü" * 1001)).status_code == 422
    assert client.post("/api/accounts", json=_account_body("ü" * 1000)).status_code == 201
    assert client.put("/api/accounts/3003", json=_account_body("ü" * 1001)).status_code == 422


# --------------------------------------------------------------------------- Body
@pytest.mark.feature("SYS-23")
@pytest.mark.parametrize("path", ["/api/accounts", "/api/action", f"/api/ui-state/{TEST_ACCOUNT_ID}", "/api/me/entered-trades"])
def test_zu_grosser_body_wird_mit_413_abgelehnt(client, seed_accounts, path):
    seed_accounts(account())
    headers = {"Content-Type": "application/json", "Origin": "https://example.com"}
    declared = client.post(path, content=b" " * (MB + 1), headers=headers)
    chunked = client.post(path, content=_chunks(MB + 1), headers=headers)
    assert "content-length" not in chunked.request.headers
    for answer in (declared, chunked):
        assert answer.status_code == 413, answer.text
        assert answer.json() == {"detail": "Request body is too large"}
        assert answer.headers["access-control-allow-origin"] == "*"  # sonst meldet der Browser „nicht erreichbar“


@pytest.mark.feature("SYS-23")
def test_body_genau_an_der_grenze_geht_durch(client):
    raw = json.dumps({"account_id": TEST_ACCOUNT_ID, "action": "x"}).encode()
    headers = {"Content-Type": "application/json"}
    assert client.post("/api/action", content=raw + b" " * (MB - len(raw)), headers=headers).status_code == 200


@pytest.mark.feature("SYS-23")
def test_ohne_schluessel_kommt_401_vor_der_groessenpruefung(client, monkeypatch):
    import src.api.auth as auth

    monkeypatch.setattr(auth, "WORKER_API_KEY", secrets.token_urlsafe(24))
    assert client.post("/api/action", content=b" " * (MB + 1)).status_code == 401


def _full_zone(i: int) -> dict:
    """Setup mit allen Feldern, die ein Preset kennt, und langen Werten."""
    from src.api.backtest_presets import SPREAD_GUARD_KEYS, ZONE_BOOLS, ZONE_NUMBERS, ZONE_STRINGS

    zone = make_zone(id=f"123e4567-e89b-12d3-a456-{i:012d}", symbol="XAUUSD.raw", min_price=12345.678, max_price=23456.789)
    for key in ZONE_NUMBERS:
        zone.setdefault(key, 1234.5678)
    for key in ZONE_BOOLS:
        zone.setdefault(key, False)
    for key in ZONE_STRINGS:
        zone.setdefault(key, "Sadece Bekleyen Emirler")
    zone["spread_guard"] = {"enabled": False, "mode": "fixed", "max_spread": 12.5, "multiplier": 2.5, "grid_percent": 12.5,
                            "bootstrap": "learn", "initial_spread": 12.5}
    assert set(zone["spread_guard"]) == SPREAD_GUARD_KEYS
    return zone


@pytest.mark.feature("SYS-23")
def test_einstellungen_mit_allen_999_setups_gehen_durch(client, seed_accounts):
    """999 ist die Obergrenze des Bots (Magic 200001..200999). Mehr als 1 MB, daher eine eigene Grenze."""
    seed_accounts(account())
    body = {"settings": {"ZONES": [_full_zone(i) for i in range(999)]}}
    assert len(json.dumps(body)) > MB
    answer = client.post(SETTINGS_URL, json=body)
    assert answer.status_code == 200, answer.text[:300]


@pytest.mark.feature("SYS-23")
def test_einstellungen_haben_trotzdem_eine_grenze(client, seed_accounts):
    seed_accounts(account())
    for content in (b" " * (2 * MB + 1), _chunks(2 * MB + 1)):
        assert client.post(SETTINGS_URL, content=content, headers={"Content-Type": "application/json"}).status_code == 413


def _largest_trade(i: int) -> dict:
    from src.api.models import HISTORY_JSON_MAX

    filler = {"p": "x" * (HISTORY_JSON_MAX - 10)}
    return {"key": f"{i:04d}" + "k" * 296, "symbol": "S" * 40, "form": "ABCD", "tf": "H1", "side": "buy", "rule_version": 1,
            "points": filler, "run": filler, "entry": 1.123456789, "stop": 1.023456789, "tp1": 1.2, "tp2": 1.3, "tp_big": 1.4,
            "entry_time": 1_700_000_000, "valid_at": 1_700_000_000, "status": "open", "checked_to": 1_700_000_000}


@pytest.mark.feature("SYS-23")
def test_groesstes_paket_des_formations_verlaufs_geht_durch(client, seed_accounts):
    """500 Einträge je Paket (SYNC_PACKET_MAX) mit der größten Form, die HistoryTradeModel erlaubt."""
    seed_accounts(account())
    body = {"set_key": "s" * 200, "settings": {}, "symbol": "S" * 40, "versions": {"ABCD": 1}, "scanned_from": 1_700_000_000,
            "scanned_to": 1_700_000_000, "complete_to": 1_700_000_000, "trades": [_largest_trade(i) for i in range(500)]}
    assert len(json.dumps(body)) > 4 * MB
    answer = client.post(SYNC_URL, json=body)
    assert answer.status_code == 200, answer.text[:300]


@pytest.mark.feature("SYS-23")
def test_uploads_behalten_ihre_eigene_grenze(client, seed_accounts):
    """Medien (10 MB), CSV-Stück (4 MB) und Bericht (4 MB) zählen selbst; ihre Antwort bleibt."""
    seed_accounts(account())
    media = f"/api/accounts/{TEST_ACCOUNT_ID}/media?name=bild.png"
    png = b"\x89PNG\r\n\x1a\n" + b"\0" * (2 * MB)
    assert client.post(media, content=png).status_code == 201
    assert client.post(media, content=b"\0" * (10 * MB + 1)).json() == {"detail": "File is too large"}
    chunk = f"/api/market/{TEST_ACCOUNT_ID}/imports/unbekannt/chunk?index=0"
    assert client.put(chunk, content=b"1" * (2 * MB)).status_code == 404  # Größe ok, nur die Kennung fehlt
    assert client.put(chunk, content=b"1" * (4 * MB + 1)).json() == {"detail": "Chunk is too large"}
    report = "/api/backtest/reports"
    assert client.post(report, content=b" " * (2 * MB)).status_code == 422
    assert client.post(report, content=b" " * 4_000_001).json() == {"detail": "Report too large"}


@pytest.mark.feature("SYS-23")
@pytest.mark.parametrize("method,path", [
    ("POST", f"/api/accounts/{TEST_ACCOUNT_ID}/media/x"),
    ("PUT", f"/api/market/{TEST_ACCOUNT_ID}/imports"),
    ("POST", "/api/action/api/backtest/reports"),
    ("PUT", "/api/backtest/reports"),
])
def test_ausnahme_gilt_nur_fuer_genau_diese_routen(client, method, path):
    assert client.request(method, path, content=b" " * (MB + 1)).status_code == 413


# --------------------------------------------------------------------------- WebSocket
@pytest.mark.feature("SYS-23")
@pytest.mark.parametrize("frame", [
    {"text": "x" * (64 * 1024 + 1)}, {"text": "ü" * (32 * 1024 + 1)}, {"bytes": b"x" * (64 * 1024 + 1)},
], ids=["text", "utf8", "bytes"])
def test_zu_grosse_ws_nachricht_schliesst_die_verbindung(client, monkeypatch, frame):
    from src.api import ws_server

    monkeypatch.setattr(ws_server.manager, "active_connections", {})
    with client.websocket_connect("/ws/stream") as conn:
        conn.send({"type": "websocket.receive", **frame})
        deadline = time.monotonic() + 3  # begrenzt warten: receive_text() hinge an einer offenen Verbindung
        while ws_server.manager.active_connections and time.monotonic() < deadline:
            time.sleep(0.02)
        assert not ws_server.manager.active_connections
        with pytest.raises(WebSocketDisconnect) as closed:
            conn.receive_text()
    assert closed.value.code == 1009


@pytest.mark.feature("SYS-23")
def test_kleine_ws_nachricht_bleibt_erlaubt_und_steht_nicht_im_log(client, capsys):
    with client.websocket_connect("/ws/stream") as conn:
        conn.send_text("geheim" + "x" * (64 * 1024 - 6))
        conn.send_bytes(b"ping")
        conn.send_text("ende")
    out = capsys.readouterr().out
    assert out.count("[WS]") == 3 and "geheim" not in out


@pytest.mark.feature("SYS-23")
def test_uvicorn_nimmt_keine_groessere_ws_nachricht_an():
    """uvicorn puffert sonst bis 16 MB, bevor der Endpunkt die Nachricht sieht."""
    import ast
    from pathlib import Path

    import main
    from src.api.ws_server import WS_MAX_MESSAGE_BYTES

    tree = ast.parse(Path(main.__file__).read_text(encoding="utf-8"))
    runs = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and ast.unparse(n.func) == "uvicorn.run"]
    assert [ast.unparse(k.value) for k in runs[0].keywords if k.arg == "ws_max_size"] == ["WS_MAX_MESSAGE_BYTES"]
    assert WS_MAX_MESSAGE_BYTES == 64 * 1024
