"""LOG-01 … LOG-03 Logs · LOG-06 MT5-Log-Tab · UPD-01 Update-Prüfung · SYS-03 Plattform · SYS-04 MT5-Scanner."""
import asyncio
import io
import json
import sys
import threading
import zipfile

import httpx
import pytest

from tests.conftest import TEST_ACCOUNT_ID

LOGS_URL = f"/api/logs/{TEST_ACCOUNT_ID}"


@pytest.fixture
def account_logs(worker_dir):
    """Log-Ordner des Testkontos mit Robot-Log, MT5-Kopien (UTF-16) und Bot-Metriken."""
    d = worker_dir / "logs" / TEST_ACCOUNT_ID
    (d / "mt5_terminal").mkdir(parents=True, exist_ok=True)
    (d / f"err_{TEST_ACCOUNT_ID}.log").write_text(
        "".join(f"[2026-09-24 08:00:{i:02d}] [INFO] Zeile {i}\n" for i in range(30)), encoding="utf-8"
    )
    (d / "mt5_terminal" / "MT5_Terminal_20260923.log").write_bytes("﻿alt 1\r\nalt 2\r\n".encode("utf-16-le"))
    (d / "mt5_terminal" / "MT5_Terminal_20260924.log").write_bytes(
        "﻿NQ\t0\tTrades\tbuy limit 0.01 USOUSD\r\nKR\t0\tTrades\tdone\r\n".encode("utf-16-le")
    )
    (d / f"met_{TEST_ACCOUNT_ID}.json").write_text(json.dumps({"mt5_connected": True, "open_positions": 3}))
    (worker_dir / "data" / f"state_{TEST_ACCOUNT_ID}.json").write_text("{}")
    (worker_dir / "configs" / f"settings_{TEST_ACCOUNT_ID}_Auto_Grid.json").write_text("{}")
    return d


@pytest.fixture
def bot_running(monkeypatch):
    import src.api.logs as logs_api

    state = {"running": False}
    monkeypatch.setattr(logs_api, "is_bot_running", lambda acc: state["running"])
    return state


# --------------------------------------------------------------------------- LOG-01
@pytest.mark.feature("LOG-01")
def test_logs_liefern_robot_mt5_und_metriken(client, account_logs, bot_running):
    bot_running["running"] = True
    body = client.get(LOGS_URL, params={"log_type": "all", "lines": 5}).json()
    assert body["robot_log"] == [f"[2026-09-24 08:00:{i:02d}] [INFO] Zeile {i}" for i in range(25, 30)]
    assert body["metrics"] == {"mt5_connected": True, "open_positions": 3}
    assert body["bot_running"] is True


@pytest.mark.feature("LOG-01")
def test_gestoppter_bot_meldet_nicht_verbunden(client, account_logs, bot_running):
    body = client.get(LOGS_URL, params={"log_type": "metrics"}).json()
    assert body["bot_running"] is False and body["metrics"]["mt5_connected"] is False
    assert "robot_log" not in body


# --------------------------------------------------------------------------- LOG-07
@pytest.mark.feature("LOG-07")
def test_zonen_filter_liefert_nur_eigene_zeilen(client, account_logs, bot_running):
    log = account_logs / f"err_{TEST_ACCOUNT_ID}.log"
    with log.open("a", encoding="utf-8") as fh:
        fh.write("[2026-09-24 08:01:00] [INFO] [Z:z1] Bölge 1 eins\n")
        fh.write("[2026-09-24 08:01:01] [INFO] [Z:z2] Bölge 2 zwei\n")
        fh.write("[2026-09-24 08:01:02] [INFO] [Z:z10] Bölge 3 zehn\n")
    body = client.get(LOGS_URL, params={"log_type": "robot", "zone_id": "z1"}).json()
    assert body["robot_log"] == ["[2026-09-24 08:01:00] [INFO] [Z:z1] Bölge 1 eins"]
    assert client.get(LOGS_URL, params={"log_type": "robot", "zone_id": "yok"}).json()["robot_log"] == []


@pytest.mark.feature("LOG-07")
def test_symbol_filtresi_birden_fazla_setup_satirlarini_dosya_sirasiyla_verir(client, account_logs, bot_running):
    # Sembol logları: zone_id tekrarlanır (?zone_id=z1&zone_id=z10); `lines` ortak listeye uygulanır
    log = account_logs / f"err_{TEST_ACCOUNT_ID}.log"
    with log.open("a", encoding="utf-8") as fh:
        fh.write("[2026-09-24 08:01:00] [INFO] [Z:z10] eins\n")
        fh.write("[2026-09-24 08:01:01] [INFO] [Z:z2] fremd\n")
        fh.write("[2026-09-24 08:01:02] [INFO] [Z:z1] zwei\n")
        fh.write("[2026-09-24 08:01:03] [INFO] [Z:z10] drei\n")
    params = [("log_type", "robot"), ("zone_id", "z1"), ("zone_id", "z10")]
    assert client.get(LOGS_URL, params=params).json()["robot_log"] == [
        "[2026-09-24 08:01:00] [INFO] [Z:z10] eins",
        "[2026-09-24 08:01:02] [INFO] [Z:z1] zwei",
        "[2026-09-24 08:01:03] [INFO] [Z:z10] drei",
    ]
    assert client.get(LOGS_URL, params=[*params, ("lines", "2")]).json()["robot_log"] == [
        "[2026-09-24 08:01:02] [INFO] [Z:z1] zwei",
        "[2026-09-24 08:01:03] [INFO] [Z:z10] drei",
    ]


# --------------------------------------------------------------------------- LOG-06
@pytest.mark.feature("LOG-06")
def test_mt5_tab_liest_neueste_kopie_utf16(client, account_logs, bot_running):
    body = client.get(LOGS_URL, params={"log_type": "mt5"}).json()
    assert body["mt5_log"] == ["NQ\t0\tTrades\tbuy limit 0.01 USOUSD", "KR\t0\tTrades\tdone"]


# --------------------------------------------------------------------------- LOG-02
@pytest.mark.feature("LOG-02")
def test_logs_leeren_kuerzt_nur_log_dateien(client, account_logs):
    assert client.delete(LOGS_URL).json()["status"] == "success"
    assert (account_logs / f"err_{TEST_ACCOUNT_ID}.log").read_text() == ""
    assert json.loads((account_logs / f"met_{TEST_ACCOUNT_ID}.json").read_text())["open_positions"] == 3


def _runs_in_event_loop() -> bool:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return False
    return True


# --------------------------------------------------------------------------- LOG-01 / LOG-02: Event-Loop frei
@pytest.mark.feature("LOG-01")
def test_logs_lesen_blockiert_die_event_loop_nicht(client, account_logs, bot_running, monkeypatch):
    import src.api.logs as logs_api

    in_loop: list[str] = []
    calls: list[str] = []
    real_decode = logs_api._decode_log_bytes
    real_glob = logs_api.glob.glob

    def spy_decode(raw):
        calls.append("decode")
        if _runs_in_event_loop():
            in_loop.append("decode")
        return real_decode(raw)

    def spy_glob(pattern, *args, **kwargs):
        if TEST_ACCOUNT_ID not in str(pattern):
            return real_glob(pattern, *args, **kwargs)
        calls.append("glob")
        if _runs_in_event_loop():
            in_loop.append("glob")
        return real_glob(pattern, *args, **kwargs)

    monkeypatch.setattr(logs_api, "_decode_log_bytes", spy_decode)
    monkeypatch.setattr(logs_api.glob, "glob", spy_glob)
    assert client.get(LOGS_URL, params={"log_type": "all"}).status_code == 200
    assert {"decode", "glob"} <= set(calls)  # Spy hat wirklich gegriffen
    assert in_loop == []


@pytest.mark.feature("LOG-02")
def test_logs_leeren_blockiert_die_event_loop_nicht(client, account_logs, monkeypatch):
    import src.api.logs as logs_api

    in_loop: list[str] = []
    calls: list[str] = []
    real_listdir = logs_api.os.listdir

    def spy_listdir(path="."):
        if str(path).endswith(TEST_ACCOUNT_ID):
            calls.append("listdir")
            if _runs_in_event_loop():
                in_loop.append("listdir")
        return real_listdir(path)

    monkeypatch.setattr(logs_api.os, "listdir", spy_listdir)
    assert client.delete(LOGS_URL).status_code == 200
    assert calls == ["listdir"]  # Spy hat wirklich gegriffen
    assert in_loop == []


# --------------------------------------------------------------------------- LOG-03
@pytest.mark.feature("LOG-03")
def test_zip_download_enthaelt_logs_state_und_settings(client, account_logs):
    res = client.get(f"/api/logs/download/{TEST_ACCOUNT_ID}")
    assert res.status_code == 200 and res.headers["content-type"] == "application/zip"
    assert f"MT5_Logs_and_Configs_{TEST_ACCOUNT_ID}.zip" in res.headers["content-disposition"]
    names = set(zipfile.ZipFile(io.BytesIO(res.content)).namelist())
    assert {
        f"logs/err_{TEST_ACCOUNT_ID}.log",
        f"logs/met_{TEST_ACCOUNT_ID}.json",
        "logs/mt5_terminal/MT5_Terminal_20260924.log",
        f"state_{TEST_ACCOUNT_ID}.json",
        f"settings_{TEST_ACCOUNT_ID}_Auto_Grid.json",
    } <= names


# --------------------------------------------------------------------------- UPD-01
@pytest.mark.feature("UPD-01")
@pytest.mark.feature("SYS-03")
def test_plattform_antwortet_waehrend_update_pruefung_auf_git_wartet(client, monkeypatch):
    from main import app
    import src.api.system as system

    started, release, finished = threading.Event(), threading.Event(), threading.Event()

    def waiting_for_git(branch):
        assert branch == "main"
        started.set()
        release.wait(5)
        finished.set()
        return True, (False, "v0.7.199", "v0.7.199")

    monkeypatch.setattr(system, "check_for_updates", waiting_for_git)

    async def scenario():
        # Kein Lifespan: keine MT5-, Watchdog- oder Update-Aufgaben auf dem Mac.
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as requests:
            update = asyncio.create_task(requests.get("/api/system/update/check?branch=main"))
            try:
                assert await asyncio.to_thread(started.wait, 2)
                platform = await requests.get("/api/system/platform")
                assert platform.status_code == 200
                assert platform.json() == {"platform": sys.platform, "is_windows": sys.platform == "win32"}
                assert not finished.is_set(), "Plattform antwortet erst nach dem blockierenden Git-Aufruf"
            finally:
                release.set()
                response = await update
            assert response.status_code == 200
            assert response.json() == {"has_update": False, "local_ver": "v0.7.199", "remote_ver": "v0.7.199"}

    asyncio.run(scenario())


@pytest.mark.feature("UPD-01")
def test_update_pruefung(client, monkeypatch):
    import src.api.system as system

    monkeypatch.setattr(system, "check_for_updates", lambda branch: (True, (True, "v0.7.61", "v0.7.62")))
    assert client.get("/api/system/update/check").json() == {
        "has_update": True, "local_ver": "v0.7.61", "remote_ver": "v0.7.62"}

    monkeypatch.setattr(system, "check_for_updates", lambda branch: (False, "kein git"))
    # 1227-A3.62: hata "güncel" gibi görünmesin diye ayrı bir durum (200 değil)
    res = client.get("/api/system/update/check")
    assert res.status_code == 503 and res.json()["detail"] == "kein git"


# --------------------------------------------------------------------------- UPD-05
@pytest.mark.feature("UPD-05")
@pytest.mark.parametrize("supervised", [True, False])
def test_update_startet_worker_neu_wenn_ueberwacht(client, monkeypatch, supervised):
    import src.api.system as system

    monkeypatch.setattr(system, "execute_git_pull", lambda branch: (True, "Already up to date."))
    calls = []
    monkeypatch.setattr(system, "schedule_restart", lambda: calls.append(1) or supervised)
    body = client.post("/api/system/update").json()
    assert body == {"status": "success", "message": "Already up to date.", "restarting": supervised}
    assert calls == [1]


@pytest.mark.feature("UPD-05")
def test_fehlgeschlagenes_update_startet_nicht_neu(client, monkeypatch):
    import src.api.system as system

    monkeypatch.setattr(system, "execute_git_pull", lambda branch: (False, "Permission denied"))
    monkeypatch.setattr(system, "schedule_restart", lambda: pytest.fail("kein Neustart bei Fehler"))
    res = client.post("/api/system/update")
    assert res.status_code == 500 and res.json()["detail"] == "Permission denied"


# --------------------------------------------------------------------------- SYS-03
@pytest.mark.feature("SYS-03")
def test_plattform(client, monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")
    assert client.get("/api/system/platform").json() == {"platform": "win32", "is_windows": True}
    monkeypatch.setattr(sys, "platform", "darwin")
    assert client.get("/api/system/platform").json()["is_windows"] is False


# --------------------------------------------------------------------------- SYS-04
@pytest.mark.feature("SYS-04")
def test_mt5_scanner_findet_terminals(client, monkeypatch, tmp_path):
    program_files = tmp_path / "ProgramFiles"
    for folder in ("MetaTrader 5", "MT5_EC_Demo", "Andere App"):
        (program_files / folder).mkdir(parents=True)
        (program_files / folder / "terminal64.exe").write_text("")
    (program_files / "MT5_ohne_exe").mkdir()
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setenv("ProgramFiles", str(program_files))
    monkeypatch.setenv("ProgramFiles(x86)", str(tmp_path / "gibt-es-nicht"))

    paths = client.get("/api/system/scan-mt5").json()["paths"]
    assert sorted(p.split("/")[-2] for p in paths) == ["MT5_EC_Demo", "MetaTrader 5"]


@pytest.mark.feature("SYS-04")
def test_mt5_scanner_ausserhalb_windows_leer(client, monkeypatch):
    monkeypatch.setattr(sys, "platform", "darwin")
    assert client.get("/api/system/scan-mt5").json() == {"paths": [], "platform": "darwin"}


# --------------------------------------------------------------------------- VPS-09
@pytest.mark.feature("VPS-09")
def test_worker_status_liefert_version_und_bots(client, monkeypatch):
    from src.api import system

    monkeypatch.setattr(system, "_current_version", lambda: "v9.9.9")
    monkeypatch.setattr(system, "_load_accounts", lambda: [{"id": "a"}, {"id": "b"}])
    monkeypatch.setattr(system, "is_bot_running", lambda acc: acc == "a")
    monkeypatch.setenv("WORKER_SUPERVISED", "1")
    body = client.get("/api/system/worker/status").json()
    assert body["version"] == "v9.9.9" and body["supervised"] is True
    assert body["bots_running"] == 1 and body["bots_total"] == 2
    assert body["uptime_sec"] >= 0


@pytest.mark.feature("UPD-07")
def test_worker_status_nennt_auto_update_und_letzten_lauf(client, monkeypatch):
    from src.utils import auto_updater

    monkeypatch.setenv("WORKER_SUPERVISED", "1")
    monkeypatch.setenv("AUTO_UPDATE_MINUTES", "0")
    last_run = {"result": "off", "detail": "AUTO_UPDATE_MINUTES=0", "checked_at": 1793491200}
    monkeypatch.setattr(auto_updater, "_last_run", last_run)
    body = client.get("/api/system/worker/status").json()
    assert body["auto_update"] == {
        "enabled": False,
        "interval_minutes": 0,
        "result": "off",
        "detail": "AUTO_UPDATE_MINUTES=0",
        "checked_at": 1793491200,
    }


@pytest.mark.feature("VPS-09")
@pytest.mark.parametrize("supervised", [True, False])
def test_worker_neustart_nur_unter_watchdog(client, monkeypatch, supervised):
    from src.api import system

    monkeypatch.setattr(system, "schedule_restart", lambda: supervised)
    res = client.post("/api/system/restart")
    if supervised:
        assert res.json() == {"status": "success", "restarting": True}
    else:
        assert res.status_code == 409


@pytest.mark.feature("VPS-09")
def test_worker_log_liefert_letzte_zeilen(client, worker_dir, monkeypatch):
    from src.api import system

    path = worker_dir / "logs" / "worker_console.log"
    path.parent.mkdir(exist_ok=True)
    path.write_text("".join(f"zeile {i}\n" for i in range(50)), encoding="utf-8")
    monkeypatch.setattr(system, "get_worker_console_log_path", lambda: str(path))
    body = client.get("/api/system/worker/log", params={"lines": 10}).json()
    assert body["lines"] == [f"zeile {i}" for i in range(40, 50)]
    # uvicorn-Zugriffslog der WebSocket-Verbindung enthält den Schlüssel
    path.write_text("".join(f"zeile {i}\n" for i in range(9)) + 'GET /ws/stream?api_key=geheim123 HTTP/1.1\n', encoding="utf-8")
    assert "geheim123" not in "".join(client.get("/api/system/worker/log", params={"lines": 10}).json()["lines"])
    path.unlink()
    assert client.get("/api/system/worker/log").json()["lines"] == []


@pytest.mark.feature("LOG-02")
def test_logs_loeschen_leert_auch_die_mt5_kopien(client, account_logs, bot_running):
    (account_logs / "notiz.txt").write_text("bleibt")

    assert client.delete(LOGS_URL).status_code == 200

    copies = sorted((account_logs / "mt5_terminal").glob("*.log"))
    assert [c.read_bytes() for c in copies] == [b"", b""]
    assert (account_logs / "notiz.txt").read_text() == "bleibt"
    assert json.loads((account_logs / f"met_{TEST_ACCOUNT_ID}.json").read_text())["open_positions"] == 3
