"""FRM-80: Protokoll, Neustart, Zeitgrenze, Waisen und fehlendes Deno des Scan-Dienstes."""
import json
import os
import subprocess
import sys
import textwrap
import time

import psutil
import pytest

from src.utils import scan_service as ss
from src.utils.scan_service import FRONTEND_DIR, ScanService, ScanServiceError, read_pages
from tests.scan_service_helpers import TF_SEC, fake_get_rates, mock_page, need_deno, service, shared_deno_dir  # noqa: F401

pytestmark = pytest.mark.feature("FRM-80")

NOW = 1_765_000_000  # Brokerzeit, Wochentag Samstag/egal: der Test prüft nur die Rechnung
OFFSET = 7200


def test_ping_and_plan(service):
    status = service.status()
    assert status["state"] == "idle" and status["deno_found"]
    out = service.call("ping")
    assert out["version"] == ss.EXPECTED_VERSION and out["deno"]
    plan = service.call("plan", symbol="EURUSD", serverNow=NOW, offsetSec=OFFSET)
    # Ende des laufenden Brokertags, wie FormationScanRunner
    assert plan["to"] == (NOW // 86400) * 86400 + 86400
    assert [r["tf"] for r in plan["requests"]] == ["D1", "H4", "H1", "M15", "M5"]
    assert all(r["to"] == plan["to"] and r["from"] < r["to"] for r in plan["requests"])
    st = service.status()
    assert st["state"] == "ready" and st["deno_version"] and st["service_version"] == 1
    assert [j["cmd"] for j in st["recent_jobs"]][-1] == "plan"


def test_scan_runs_the_formation_code(service):
    plan = service.call("plan", symbol="EURUSD", serverNow=NOW, offsetSec=OFFSET)
    pages = {r["tf"]: [mock_page(TF_SEC[r["tf"]], r["from"], r["to"])] for r in plan["requests"]}
    out = service.call("scan", symbol="EURUSD", to=plan["to"], pages=pages)
    assert isinstance(out["hits"], list) and out["ms"] >= 0 and out["gap"] in (None, "missing")
    assert out["at"] is not None
    # eine Seite in zwei Teilen gibt dasselbe wie eine Seite (Seiten werden zusammengefügt)
    r = next(x for x in plan["requests"] if x["tf"] == "H4")
    mid = r["from"] + (r["to"] - r["from"]) // 2
    split = {**pages, "H4": [mock_page(TF_SEC["H4"], r["from"], mid), mock_page(TF_SEC["H4"], mid, r["to"])]}
    again = service.call("scan", symbol="EURUSD", to=plan["to"], pages=split)
    assert json.dumps(again["hits"], sort_keys=True) == json.dumps(out["hits"], sort_keys=True)


def test_bad_jobs_answer_with_json_errors(service):
    service.call("ping")
    with pytest.raises(ScanServiceError, match="unknown command"):
        service.call("nope")
    with pytest.raises(ScanServiceError, match="bad job"):
        service.call("plan", symbol="EURUSD")
    with pytest.raises(ScanServiceError, match="bad job"):
        service.call("scan", symbol="EURUSD", to=1, pages={})
    assert service.call("ping")["version"] == 1  # der Dienst lebt weiter


def test_garbage_line_gets_json_error_and_service_survives(tmp_path):
    deno = need_deno()
    cmd = [deno, "run", "--quiet", "--no-prompt", "--no-lock", "--config", str(FRONTEND_DIR / "scan-service" / "deno.json"), f"--allow-read={FRONTEND_DIR}", str(FRONTEND_DIR / "scan-service" / "main.ts")]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env={**os.environ, "DENO_DIR": str(tmp_path / "d")})
    try:
        p.stdin.write(b"not json\n[1,2]\n" + json.dumps({"id": 7, "cmd": "ping"}).encode() + b"\n")
        p.stdin.flush()
        lines = [json.loads(p.stdout.readline()) for _ in range(3)]
        assert lines[0]["ok"] is False and lines[0]["id"] is None
        assert lines[1]["ok"] is False
        assert lines[2] == {"id": 7, "ok": True, "version": 1, "deno": lines[2]["deno"]}
        # stdin zu: der Dienst beendet sich selbst
        p.stdin.close()
        assert p.wait(timeout=15) == 0
        assert b"SyntaxError" in p.stderr.read()  # Stapelspur nur auf stderr
    finally:
        if p.poll() is None:
            p.kill()


def test_timeout_kills_service_and_next_job_restarts(shared_deno_dir):
    need_deno()
    # a scan of five timeframes takes about one second: a 0.2 s limit cuts it off every time
    svc = ScanService(deno_dir=shared_deno_dir, timeouts={"scan": 0.2})
    try:
        plan = svc.call("plan", symbol="EURUSD", serverNow=NOW, offsetSec=OFFSET)
        pages = {r["tf"]: [mock_page(TF_SEC[r["tf"]], r["from"], r["to"])] for r in plan["requests"]}
        pid = svc._proc.pid
        with pytest.raises(ScanServiceError, match="timeout"):
            svc.call("scan", symbol="EURUSD", to=plan["to"], pages=pages)
        try:
            assert psutil.Process(pid).status() == psutil.STATUS_ZOMBIE
        except psutil.NoSuchProcess:
            pass
        assert svc.call("plan", symbol="EURUSD", serverNow=NOW, offsetSec=OFFSET)["requests"]
        assert svc.status()["restarts"] == 1 and svc._proc.pid != pid
    finally:
        svc.close()


def test_crashed_service_restarts_and_gives_up_after_five_restarts(shared_deno_dir, monkeypatch):
    need_deno()
    svc = ScanService(deno_dir=shared_deno_dir)
    try:
        svc.call("ping")
        for i in range(ss.MAX_RESTARTS):
            svc._proc.kill()
            svc._proc.wait()
            assert svc.call("ping")["version"] == 1  # Absturz: nächster Job startet neu
            assert svc.status()["restarts"] == i + 1
        svc._proc.kill()
        svc._proc.wait()
        with pytest.raises(ScanServiceError, match="restarts"):
            svc.call("ping")
        assert svc.status()["state"] == "error"
        # das 30-Minuten-Fenster läuft ab: der Dienst darf wieder starten
        svc._restart_times.clear()
        assert svc.call("ping")["version"] == 1
    finally:
        svc.close()


def test_missing_deno_means_unavailable(monkeypatch):
    monkeypatch.setattr(ss, "find_deno", lambda: None)
    svc = ScanService()
    assert svc.status()["state"] == "unavailable" and not svc.status()["deno_found"]
    with pytest.raises(ScanServiceError, match="unavailable"):
        svc.call("ping")
    assert svc.status()["state"] == "unavailable"


def test_find_deno_prefers_pip_package_then_executable_dir_then_path(monkeypatch, tmp_path):
    try:
        import deno
    except ImportError:
        # In CI ist das Paket installiert (requirements-dev.txt): dort ist sein Fehlen ein Fehler; lokal ohne Paket übersprungen
        if os.environ.get("CI"):
            pytest.fail("pip package 'deno' missing in CI (pip install -r requirements-dev.txt)")
        pytest.skip("pip package 'deno' not installed in this venv")

    exe = "deno.exe" if os.name == "nt" else "deno"
    fake = tmp_path / exe
    fake.write_text("x")
    monkeypatch.setattr(deno, "find_deno_bin", lambda: str(fake))
    assert ss.find_deno() == str(fake)

    def boom():
        raise FileNotFoundError("x")

    monkeypatch.setattr(deno, "find_deno_bin", boom)
    monkeypatch.setattr(sys, "executable", str(tmp_path / "python"))
    assert ss.find_deno() == str(fake)
    fake.unlink()
    monkeypatch.setattr(ss.shutil, "which", lambda name: "/somewhere/deno")
    assert ss.find_deno() == "/somewhere/deno"


def test_no_orphan_when_worker_dies(shared_deno_dir, tmp_path):
    need_deno()
    script = tmp_path / "parent.py"
    script.write_text(textwrap.dedent(f"""
        import sys, time
        sys.path.insert(0, {str(ss.PROJECT_ROOT)!r})
        from src.utils.scan_service import ScanService
        svc = ScanService(deno_dir={shared_deno_dir!r})
        svc.call("ping")
        print("PID", svc._proc.pid, flush=True)
        time.sleep(600)
    """))
    parent = subprocess.Popen([sys.executable, "-I", str(script)], stdout=subprocess.PIPE, text=True)
    try:
        line = ""
        while not line.startswith("PID "):
            line = parent.stdout.readline()
            assert line, "parent ended before it printed the pid"
        child = int(line.split()[1])
        assert psutil.pid_exists(child)
        parent.kill()  # hart, ohne atexit
        parent.wait()
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            try:
                if psutil.Process(child).status() == psutil.STATUS_ZOMBIE:
                    break
            except psutil.NoSuchProcess:
                break
            time.sleep(0.2)
        else:
            pytest.fail("deno child survived its parent")
    finally:
        if parent.poll() is None:
            parent.kill()


def test_read_pages_follows_next_from_and_stops():
    calls = []

    def fake(account, symbol, tf, a, b, busy, clean):
        calls.append(a)
        page = mock_page(3600, a, min(b, a + 10 * 3600))
        page["next_from"] = a + 10 * 3600 if a + 10 * 3600 < b else None
        return {**page, "v": [1]}

    pages = read_pages(fake, {}, "X", "H1", 0, 35 * 3600)
    assert calls == [0, 36000, 72000, 108000] and all("v" not in p for p in pages)

    def stuck(account, symbol, tf, a, b, busy, clean):
        return {**mock_page(3600, a, a + 3600), "next_from": a}  # kein Fortschritt: Schleife endet

    assert len(read_pages(stuck, {}, "X", "H1", 0, 10**6)) == 1
