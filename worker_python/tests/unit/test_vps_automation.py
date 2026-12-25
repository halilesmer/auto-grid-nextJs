"""UPD-06 pip nach Update · UPD-07 Auto-Update · BOT-07 Bots nach Neustart fortsetzen ·
VPS-05 Konsolen-Log + Windows-Skripte (Worker-Watchdog, ASCII-PowerShell) ·
VPS-07 Prozesse mit Adminrechten erkennen, melden und beenden ·
VPS-08 Bootstrap-Skript (frisches VPS, Verbindungs-Link) ·
VPS-10 Tunnel-Watchdog (Selbstheilung: Cloudflare-Tunnel prüfen, Dienst neu starten, Reboot)."""
import asyncio
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

import src.api.bot_control as bot_control
import src.utils.auto_updater as auto_updater
import src.utils.bot_watchdog as wd
import src.utils.elevation as elevation
import src.utils.self_updater as updater
from src.utils import paths
from tests.conftest import TEST_ACCOUNT_ID, WORKER_ROOT


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout


# --------------------------------------------------------------------------- UPD-06
@pytest.fixture
def repo_pair(tmp_path, monkeypatch):
    """origin (bare) + VPS-Klon. push(files) committet auf origin/main."""
    if shutil.which("git") is None:
        pytest.skip("git nicht installiert")
    origin, dev, vps = tmp_path / "origin.git", tmp_path / "dev", tmp_path / "vps"
    git(tmp_path, "init", "-q", "--bare", "-b", "main", str(origin))
    git(tmp_path, "clone", "-q", str(origin), str(dev))
    for repo in (dev,):
        git(repo, "config", "user.email", "t@example.com")
        git(repo, "config", "user.name", "Test")
    (dev / "worker_python").mkdir()
    (dev / "worker_python" / "requirements.txt").write_text("fastapi\n")
    (dev / "VERSION").write_text("v1\n")
    git(dev, "add", "-A")
    git(dev, "commit", "-q", "-m", "v1")
    git(dev, "push", "-q", "origin", "main")
    git(tmp_path, "clone", "-q", str(origin), str(vps))

    def push(files: dict):
        for name, content in files.items():
            (dev / name).write_text(content)
        git(dev, "commit", "-qam", "next")
        git(dev, "push", "-q", "origin", "main")

    monkeypatch.setattr(updater, "get_project_root", lambda: str(vps))
    pip_calls = []
    monkeypatch.setattr(
        updater, "_pip_install",
        lambda path: pip_calls.append(path) or SimpleNamespace(returncode=0, stdout="ok", stderr=""),
    )
    return SimpleNamespace(vps=vps, push=push, pip_calls=pip_calls)


@pytest.mark.feature("UPD-06")
def test_pip_nur_wenn_requirements_geaendert(repo_pair):
    repo_pair.push({"VERSION": "v2\n"})
    ok, message = updater.execute_git_pull("main")
    assert ok and repo_pair.pip_calls == []
    assert "pip" not in message

    repo_pair.push({"worker_python/requirements.txt": "fastapi\nhttpx\n", "VERSION": "v3\n"})
    ok, message = updater.execute_git_pull("main")
    assert ok and len(repo_pair.pip_calls) == 1
    assert repo_pair.pip_calls[0].endswith("requirements.txt")
    assert "pip install" in message


@pytest.mark.feature("UPD-06")
def test_pip_fehler_meldet_misserfolg(repo_pair, monkeypatch):
    monkeypatch.setattr(
        updater, "_pip_install",
        lambda path: SimpleNamespace(returncode=1, stdout="", stderr="No matching distribution for foo"),
    )
    repo_pair.push({"worker_python/requirements.txt": "foo\n"})
    ok, message = updater.execute_git_pull("main")
    # Code ist gezogen, aber ohne Paket kein Neustart (system.py/auto_updater starten nur bei ok)
    assert not ok and "No matching distribution" in message
    assert (repo_pair.vps / "worker_python" / "requirements.txt").read_text() == "foo\n"


# --------------------------------------------------------------------------- UPD-07
@pytest.fixture
def auto(monkeypatch):
    state = SimpleNamespace(
        branch="main", check=(True, (True, "v1", "v2")), behind=True, pull=(True, "ok"), pulled=0, restarts=0,
    )

    def fake_pull(branch):
        state.pulled += 1
        return state.pull

    def fake_restart():
        state.restarts += 1
        return True

    monkeypatch.setattr(auto_updater, "current_branch", lambda: state.branch)
    monkeypatch.setattr(auto_updater, "check_for_updates", lambda branch: state.check)
    monkeypatch.setattr(auto_updater, "_is_behind_origin", lambda: state.behind)
    monkeypatch.setattr(auto_updater, "execute_git_pull", fake_pull)
    monkeypatch.setattr(auto_updater, "schedule_restart", fake_restart)
    monkeypatch.setattr(auto_updater, "_last_run", {"result": None, "detail": "", "checked_at": None})
    monkeypatch.setenv(updater.SUPERVISED_ENV, "1")
    monkeypatch.delenv("AUTO_UPDATE_MINUTES", raising=False)
    return state


@pytest.mark.feature("UPD-07")
def test_auto_update_zieht_und_startet_neu(auto):
    assert asyncio.run(auto_updater.tick()) is True
    assert (auto.pulled, auto.restarts) == (1, 1)


@pytest.mark.feature("UPD-07")
@pytest.mark.parametrize(
    "change",
    [
        {"branch": "feat/test"},                    # VPS testet gerade einen anderen Branch
        {"check": (True, (False, "v2", "v2"))},     # schon aktuell
        {"check": (False, "Bağlantı Hatası")},      # fetch fehlgeschlagen
        {"behind": False},                          # lokale Commits → sonst Neustart-Schleife
        {"pull": (False, "Git Çekme Hatası")},      # Pull gescheitert → kein Neustart
    ],
)
def test_auto_update_macht_nichts(auto, change):
    for key, value in change.items():
        setattr(auto, key, value)
    assert asyncio.run(auto_updater.tick()) is False
    assert auto.restarts == 0


@pytest.mark.feature("UPD-07")
def test_auto_update_nur_unter_watchdog(monkeypatch):
    monkeypatch.delenv(updater.SUPERVISED_ENV, raising=False)
    monkeypatch.delenv("AUTO_UPDATE_MINUTES", raising=False)
    assert auto_updater.is_enabled() is False
    monkeypatch.setenv(updater.SUPERVISED_ENV, "1")
    assert auto_updater.is_enabled() is True
    assert auto_updater.interval_minutes() == 5
    monkeypatch.setenv("AUTO_UPDATE_MINUTES", "0")
    assert auto_updater.is_enabled() is False


class _FakeKey:
    def __init__(self, values):
        self.values = values

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def registry(monkeypatch):
    """Windows-Registry im Speicher. setx schreibt dorthin, das offene Watchdog-Fenster behält
    aber seine alte Umgebung: AUTO_UPDATE_MINUTES=0 vom 2026-10-19 steckte so im Prozess, obwohl
    der Wert später auf 5 stand (/system/update und /system/restart bleiben im selben Fenster)."""
    hives = {"HKCU": {}, "HKLM": {}}
    subkeys = {"HKCU": "Environment", "HKLM": r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"}

    def open_key(hive, subkey):
        if subkey != subkeys[hive]:
            raise FileNotFoundError(subkey)
        return _FakeKey(hives[hive])

    def query(key, name):
        if name not in key.values:
            raise FileNotFoundError(name)
        return key.values[name], 1

    fake = SimpleNamespace(
        HKEY_CURRENT_USER="HKCU", HKEY_LOCAL_MACHINE="HKLM", OpenKey=open_key, QueryValueEx=query,
    )
    monkeypatch.setitem(sys.modules, "winreg", fake)
    monkeypatch.setenv(updater.SUPERVISED_ENV, "1")
    monkeypatch.setenv("AUTO_UPDATE_MINUTES", "0")  # Umgebung des alten Fensters
    return hives


@pytest.mark.feature("UPD-07")
def test_setx_gilt_auch_im_alten_watchdog_fenster(registry):
    registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "5"
    assert auto_updater.is_enabled() is True
    assert auto_updater.interval_minutes() == 5


@pytest.mark.feature("UPD-07")
def test_geloeschte_variable_bedeutet_standardwert(registry):
    assert auto_updater.is_enabled() is True
    assert auto_updater.interval_minutes() == 5


@pytest.mark.feature("UPD-07")
@pytest.mark.parametrize(
    "user, machine, enabled",
    [
        ("0", None, False),   # setx AUTO_UPDATE_MINUTES 0
        (None, "0", False),   # setx /M AUTO_UPDATE_MINUTES 0
        ("5", "0", True),     # wie Windows: Benutzerwert schlägt Maschinenwert
    ],
)
def test_registry_entscheidet_wie_windows(registry, user, machine, enabled):
    if user is not None:
        registry["HKCU"]["AUTO_UPDATE_MINUTES"] = user
    if machine is not None:
        registry["HKLM"]["AUTO_UPDATE_MINUTES"] = machine
    assert auto_updater.is_enabled() is enabled


@pytest.mark.feature("UPD-07")
@pytest.mark.parametrize("value", ["nan", "inf", "kaputt", ""])
def test_unsinniger_wert_bedeutet_standardwert(registry, value):
    """nan im JSON ließe GET /system/worker/status scheitern, inf schliefe für immer."""
    registry["HKCU"]["AUTO_UPDATE_MINUTES"] = value
    assert auto_updater.interval_minutes() == 5


class _StopLoop(Exception):
    pass


def _run_loop(monkeypatch, on_sleep):
    """run_auto_updater ohne Wartezeit; on_sleep(n) läuft bei der n-ten Pause, _StopLoop beendet."""
    calls = []

    async def fake_sleep(seconds):
        calls.append(seconds)
        on_sleep(len(calls))

    monkeypatch.setattr(auto_updater.asyncio, "sleep", fake_sleep)
    monkeypatch.setattr(auto_updater, "_last_run", {"result": None, "detail": "", "checked_at": None})
    try:
        asyncio.run(auto_updater.run_auto_updater())
    except _StopLoop:
        pass
    return calls


@pytest.mark.feature("UPD-07")
def test_abgeschaltetes_update_steht_im_log_und_im_status(registry, monkeypatch, capsys):
    registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "0"

    def stop(call):
        if call == 2:
            raise _StopLoop

    _run_loop(monkeypatch, stop)
    assert "[AUTO-UPDATE] Kapalı: AUTO_UPDATE_MINUTES=0" in capsys.readouterr().out
    assert auto_updater.status()["enabled"] is False
    assert auto_updater.status()["result"] == "off"


@pytest.mark.feature("UPD-07")
def test_setx_wirkt_ohne_worker_neustart(registry, auto, monkeypatch, capsys):
    registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "0"

    def enable_after_first_pause(call):
        if call == 2:
            registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "5"

    _run_loop(monkeypatch, enable_after_first_pause)  # tick() plant den Neustart, die Schleife endet
    assert (auto.pulled, auto.restarts) == (1, 1)
    assert "[AUTO-UPDATE] Açık: origin/main her 5 dakikada" in capsys.readouterr().out


@pytest.mark.feature("UPD-07")
def test_aktive_schleife_meldet_ihren_start_einmal(registry, auto, monkeypatch, capsys):
    registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "5"
    auto.check = (True, (False, "v2", "v2"))

    def stop(call):
        if call == 3:
            raise _StopLoop

    _run_loop(monkeypatch, stop)
    assert capsys.readouterr().out.count("[AUTO-UPDATE] Açık") == 1


@pytest.mark.feature("UPD-07")
def test_ausgeschaltet_laeuft_kein_git(registry, auto, monkeypatch):
    registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "0"

    def stop(call):
        if call == 3:
            raise _StopLoop

    calls = _run_loop(monkeypatch, stop)
    assert auto.pulled == 0
    assert calls == [60, 300, 300]  # keine Schleife ohne Pause bei Intervall 0


@pytest.mark.feature("UPD-07")
@pytest.mark.parametrize(
    "change, result, text",
    [
        ({"branch": "feat/test"}, "other_branch", "feat/test"),
        ({"check": (True, (False, "v2", "v2"))}, "up_to_date", "v2"),
        ({"check": (False, "Bağlantı Hatası")}, "check_failed", "Bağlantı Hatası"),
        ({"behind": False}, "local_commits", "v1 → v2"),
        ({"pull": (False, "Git Çekme Hatası")}, "pull_failed", "Git Çekme Hatası"),
    ],
)
def test_lauf_ohne_update_nennt_grund_einmal(auto, capsys, change, result, text):
    for key, value in change.items():
        setattr(auto, key, value)
    asyncio.run(auto_updater.tick())
    asyncio.run(auto_updater.tick())
    assert auto_updater.status()["result"] == result
    assert auto_updater.status()["checked_at"] is not None
    assert capsys.readouterr().out.count(text) == 1  # alle 5 Minuten eine Zeile fräße das Log


@pytest.mark.feature("UPD-07")
def test_abschalten_waehrend_der_pruefung_verhindert_den_pull(registry, auto, monkeypatch):
    """git fetch dauert Sekunden; ein setx 0 für die Testwoche muss vor dem Pull noch greifen."""
    registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "5"

    def check_while_switching_off(branch):
        registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "0"
        return auto.check

    monkeypatch.setattr(auto_updater, "check_for_updates", check_while_switching_off)
    assert asyncio.run(auto_updater.tick()) is False
    assert (auto.pulled, auto.restarts) == (0, 0)
    assert auto_updater.status()["result"] == "off"


@pytest.mark.feature("UPD-07")
def test_unerwarteter_fehler_ersetzt_den_alten_erfolg(registry, auto, monkeypatch):
    registry["HKCU"]["AUTO_UPDATE_MINUTES"] = "5"
    auto.check = (True, (False, "v2", "v2"))

    def git_missing():
        raise FileNotFoundError("git")

    def break_git_after_first_run(call):
        if call == 2:
            monkeypatch.setattr(auto_updater, "current_branch", git_missing)
        if call == 3:
            raise _StopLoop

    _run_loop(monkeypatch, break_git_after_first_run)
    assert auto_updater.status()["result"] == "check_failed"
    assert "FileNotFoundError" in auto_updater.status()["detail"]


@pytest.mark.feature("UPD-07")
def test_vps_status_meldet_denselben_wert_wie_der_worker():
    """Die Kachel auf /vps las nur den Benutzerwert; setx /M blieb dort unsichtbar."""
    vps = Path(WORKER_ROOT, "ops/windows/vps.ps1").read_text(encoding="ascii")
    body = vps[vps.index("function Get-AutoUpdateMinutes"):vps.index("function Get-Status")]
    assert body.index("'User'") < body.index("'Machine'")
    assert "auto_update_minutes = Get-AutoUpdateMinutes" in vps


# --------------------------------------------------------------------------- BOT-07
@pytest.fixture
def clean_watch():
    wd._watched.clear()
    yield
    wd._watched.clear()


@pytest.mark.feature("BOT-07")
def test_watch_liste_wird_gespeichert(clean_watch):
    wd.watch(TEST_ACCOUNT_ID)
    wd.watch("2002", "Auto Grid")
    assert wd.load_persisted() == {TEST_ACCOUNT_ID: "Auto Grid", "2002": "Auto Grid"}
    wd.unwatch("2002")  # Stop
    assert wd.load_persisted() == {TEST_ACCOUNT_ID: "Auto Grid"}
    assert json.loads(Path(paths.get_watched_bots_path()).read_text()) == {TEST_ACCOUNT_ID: "Auto Grid"}


@pytest.mark.feature("BOT-07")
def test_kaputte_datei_ergibt_leere_liste():
    Path(paths.get_watched_bots_path()).write_text("{kaputt")
    assert wd.load_persisted() == {}


@pytest.fixture
def maintenance(monkeypatch, clean_watch):
    """startup_maintenance ohne echte Prozesse: laufende Bots + Startversuche steuerbar."""
    env = SimpleNamespace(running=set(), started=[], start_ok=True, accounts=[{"id": TEST_ACCOUNT_ID, "login": TEST_ACCOUNT_ID}])

    def fake_start(account_id, engine_name="Auto Grid"):
        env.started.append((account_id, engine_name))
        return env.start_ok

    monkeypatch.setattr(bot_control, "_is_elevated", lambda: False)
    monkeypatch.setattr(bot_control, "_load_accounts", lambda: env.accounts)
    monkeypatch.setattr(bot_control, "is_bot_running", lambda acc: str(acc) in env.running)
    monkeypatch.setattr(bot_control, "is_bot_outdated", lambda acc: False)
    monkeypatch.setattr(bot_control, "find_bot_processes", lambda acc: [])
    monkeypatch.setattr(bot_control, "start_bot_process", fake_start)
    monkeypatch.setattr(bot_control, "_log_step", lambda *a, **k: None)
    monkeypatch.setattr(wd, "_account_exists", lambda acc: any(str(a["login"]) == str(acc) for a in env.accounts))
    return env


@pytest.mark.feature("BOT-07")
def test_nach_neustart_wird_nicht_gestoppter_bot_fortgesetzt(maintenance):
    bot_control.startup_maintenance({TEST_ACCOUNT_ID: "Auto Grid"})
    assert maintenance.started == [(TEST_ACCOUNT_ID, "Auto Grid")]
    assert wd.is_watched(TEST_ACCOUNT_ID)
    assert wd.load_persisted() == {TEST_ACCOUNT_ID: "Auto Grid"}


@pytest.mark.feature("BOT-07")
def test_laufender_bot_wird_nur_uebernommen(maintenance):
    maintenance.running.add(TEST_ACCOUNT_ID)
    bot_control.startup_maintenance({TEST_ACCOUNT_ID: "Auto Grid"})
    assert maintenance.started == []
    assert wd.is_watched(TEST_ACCOUNT_ID)


@pytest.mark.feature("BOT-07")
def test_gestoppter_oder_geloeschter_bot_bleibt_aus(maintenance):
    bot_control.startup_maintenance({})  # vor dem Neustart gestoppt → nicht in der Liste
    assert maintenance.started == [] and not wd.is_watched(TEST_ACCOUNT_ID)

    bot_control.startup_maintenance({"9999": "Auto Grid"})  # Konto gibt es nicht mehr
    assert maintenance.started == [] and not wd.is_watched("9999")


@pytest.mark.feature("BOT-07")
def test_fehlgeschlagener_start_bleibt_unter_watchdog(maintenance):
    maintenance.start_ok = False  # z. B. MT5 nach Reboot noch nicht bereit
    bot_control.startup_maintenance({TEST_ACCOUNT_ID: "Auto Grid"})
    assert wd.is_watched(TEST_ACCOUNT_ID)  # Watchdog versucht es weiter (BOT-05/06)


# --------------------------------------------------------------------------- VPS-05
@pytest.mark.feature("VPS-05")
def test_konsolen_log_wird_kopiert_und_rotiert(tmp_path):
    from src.utils.console_tee import _RotatingSink, _Tee

    class Console:
        def __init__(self):
            self.text = ""

        def write(self, s):
            self.text += s
            return len(s)

        def flush(self):
            pass

        def isatty(self):
            return True

    log = tmp_path / "worker_console.log"
    console = Console()
    tee = _Tee(console, _RotatingSink(str(log), max_bytes=50))
    tee.write("Uvicorn running on http://0.0.0.0:8000\n")
    assert console.text == "Uvicorn running on http://0.0.0.0:8000\n"
    assert tee.isatty() is True
    tee.write("x" * 40 + "\n")  # > 50 Bytes → rotiert
    assert (tmp_path / "worker_console.log.1").exists()
    tee.write("neu\n")
    assert log.read_text() == "neu\n"


@pytest.mark.feature("VPS-05")
def test_windows_skripte():
    # ngrok ist seit dem Cloudflare-Tunnel (1202-A12.1) weg: kein Skript, kein Start in start.bat
    assert not Path(WORKER_ROOT, "run_ngrok_watchdog.bat").exists()
    start = Path(WORKER_ROOT, "start.bat").read_text(encoding="utf-8")
    assert "run_uvicorn_watchdog.bat" in start and "start \"ngrok\"" not in start
    assert "run_ngrok_watchdog.bat\"" not in start
    # Altlasten auf dem VPS (Fenster/Prozess des frueheren ngrok) raeumt das Cleanup weiter auf
    cleanup = Path(WORKER_ROOT, "cleanup_old_instances.ps1").read_text(encoding="utf-8")
    assert "run_ngrok_watchdog.bat" in cleanup and "'*/k*ngrok http 8000*'" in cleanup


@pytest.mark.feature("VPS-05")
@pytest.mark.parametrize(
    "script",
    ["ops/windows/vps.ps1", "ops/windows/setup_vps.ps1", "ops/windows/bootstrap.ps1",
     "ops/windows/bootstrap-user.ps1", "ops/windows/connect-link.ps1", "ops/windows/tunnel_watchdog.ps1",
     "ops/windows/setup_tunnel.ps1", "cleanup_old_instances.ps1",
     "ops/windows/rename_tasks.ps1", "start.bat", "run_uvicorn_watchdog.bat"],
)
def test_windows_skripte_sind_ascii(script):
    # PowerShell 5.1 liest .ps1 ohne BOM als ANSI; Umlaute würden Strings/Parser zerstören
    Path(WORKER_ROOT, script).read_bytes().decode("ascii")


@pytest.mark.feature("VPS-05")
def test_vps_skript_ruft_im_ssh_kontext_kein_git_auf():
    """Rechte-Regel: per SSH (evtl. als Administrator) nie git – nur Worker oder Aufgabe (Limited)."""
    vps = Path(WORKER_ROOT, "ops/windows/vps.ps1").read_text(encoding="ascii")
    code = "\n".join(line for line in vps.splitlines() if not line.lstrip().startswith("#"))
    assert "& git" not in code and "git.exe" not in code and "git pull" not in code
    # update-local läuft nur in der Aufgabe und bricht mit Adminrechten ab
    assert "Test-Elevated" in code and "self_updater update" in code
    setup = Path(WORKER_ROOT, "ops/windows/setup_vps.ps1").read_text(encoding="ascii")
    assert "-RunLevel Limited" in setup and "ChartFo-Start" in setup and "ChartFo-Update" in setup


@pytest.mark.feature("VPS-05")
def test_vps_skript_zaehlt_mit_array_klammern():
    """PowerShell 5.1: ein einzelnes CimInstance hat kein .Count → ohne @(...) „0 Prozesse“,
    obwohl einer läuft (Watchdog/ngrok wurden auf dem VPS fälschlich als gestoppt gemeldet)."""
    import re

    vps = Path(WORKER_ROOT, "ops/windows/vps.ps1").read_text(encoding="ascii")
    unwrapped = re.findall(r"(?<!@)\((Get-[\w-]+[^()]*)\)\.Count", vps)
    assert unwrapped == []
    # venv-Starter + echter Python-Prozess = ein Bot
    assert "$botPids -notcontains $_.ParentProcessId" in vps


@pytest.mark.feature("VPS-02")
def test_update_local_startet_start_bat_ohne_pipe():
    """start.bat öffnet Fenster mit `start ... cmd /k`; sie erben eine Pipe des Aufrufers und halten
    sie offen. `& cmd.exe /c start.bat | Out-File` endete daher nie, die Aufgabe AutoGrid-Update
    blieb auf Running (2026-10-10). Start-Process -Wait wartet laut PowerShell-Doku auf den ganzen
    Prozessbaum, also ebenfalls auf die Fenster; nur WaitForExit wartet allein auf cmd.exe."""
    import re

    vps = Path(WORKER_ROOT, "ops/windows/vps.ps1").read_text(encoding="ascii")
    body = vps[vps.index("function Invoke-UpdateLocal"):vps.index("function Invoke-RestartTunnel")]
    code = "\n".join(line for line in body.splitlines() if not line.lstrip().startswith("#"))
    start_lines = [line for line in code.splitlines() if "$WorkerDir\\start.bat" in line]
    assert start_lines and all("|" not in line for line in start_lines)
    assert "Start-Process" in code and "-PassThru" in code and ".WaitForExit(" in code
    assert re.search(r"-Wait\b", code) is None


@pytest.mark.feature("VPS-03")
def test_vps_logs_als_reine_strings():
    """Get-Content-Zeilen tragen PSPath/PSProvider mit; ConvertTo-Json machte aus 3 Zeilen ~6,7 MB
    (SSH-Antwort über maxBuffer, Log-Tab zeigte ERR_CHILD_PROCESS_STDIO_MAXBUFFER)."""
    vps = Path(WORKER_ROOT, "ops/windows/vps.ps1").read_text(encoding="ascii")
    body = vps[vps.index("function Get-Logs"):vps.index("function Start-Task")]
    assert 'ForEach-Object { "$_" }' in body


# --------------------------------------------------------------------------- VPS-07
@pytest.mark.feature("VPS-07")
@pytest.mark.parametrize("etype, expected", [(2, True), (1, False), (3, False), (None, False)])
def test_admin_nur_bei_split_token(monkeypatch, etype, expected):
    """Nur TokenElevationTypeFull zählt: eingebautes Administrator-Konto/UAC aus (Default) ist
    kein Rechte-Gefälle, der normale Worker (Limited) ohnehin nicht."""
    monkeypatch.setattr(elevation, "_elevation_type", lambda: etype)
    assert elevation.is_elevated() is expected


@pytest.mark.feature("VPS-07")
def test_elevation_ausserhalb_windows_none():
    import os

    if os.name == "nt":
        pytest.skip("nur außerhalb von Windows")
    assert elevation._elevation_type() is None and elevation.is_elevated() is False


@pytest.mark.feature("VPS-07")
def test_update_als_admin_verweigert(monkeypatch):
    """Admin-Worker (heute nach dem Update: alte Admin-Neustart-Schleife gewann Port 8000) darf
    kein git pull machen – die Repo-Dateien gehörten sonst dem Administrator."""
    monkeypatch.setattr(updater, "is_elevated", lambda: True)

    def no_git(*args, **kwargs):
        raise AssertionError("git darf als Admin nicht laufen")

    monkeypatch.setattr(updater, "_git", no_git)
    monkeypatch.setattr(updater, "ensure_git_repo", no_git)
    ok, message = updater.execute_git_pull("main")
    assert ok is False
    assert "Güncelleme yapılmadı" in message and "Admin-Prozesse beenden" in message


@pytest.mark.feature("VPS-07")
def test_worker_warnt_beim_start_als_admin():
    main = Path(WORKER_ROOT, "main.py").read_text(encoding="utf-8")
    body = main[main.index("async def _startup_maintenance"):main.index("def force_shutdown")]
    assert "if is_elevated():" in body and "ELEVATED_HINT" in body


@pytest.mark.feature("VPS-07")
def test_cleanup_meldet_admin_reste():
    """Ohne Adminrechte bleibt die Befehlszeile erhöhter Prozesse leer: die Schritte 1-3 finden
    sie nicht. Schritt 4 erkennt sie daran und schreibt die Warnung ins Worker-Log (Seite VPS)."""
    cleanup = Path(WORKER_ROOT, "cleanup_old_instances.ps1").read_text(encoding="ascii")
    assert "-not $_.CommandLine" in cleanup
    assert "python[\\d.]*|pythonw|ngrok|terminal64|timeout" in cleanup
    assert "$hiddenParents -contains $_.ProcessId" in cleanup  # Neustart-Schleife = cmd mit verstecktem Kind
    assert "'worker_console.log'), 'Append', 'Write', 'ReadWrite'" in cleanup
    assert "Admin-Prozesse beenden" in cleanup


@pytest.mark.feature("VPS-07")
def test_vps_skript_erkennt_und_beendet_admin_reste():
    vps = Path(WORKER_ROOT, "ops/windows/vps.ps1").read_text(encoding="ascii")
    # Bezug ist die Desktop-Sitzung: eingebautes Administrator-Konto -> explorer selbst High -> nichts
    detect = vps[vps.index("function Get-ElevatedProcesses"):vps.index("function Get-ElevatedSummary")]
    assert "Get-Process explorer" in detect and "-le $baseline" in detect
    assert "elevated = @(try { Get-ElevatedSummary } catch { })" in vps
    # Erst die Neustart-Schleife beenden, sonst startet sie den Worker nach 3 s wieder
    assert "'worker-loop' = 0; 'worker' = 1" in vps
    # restart: Admin-Schleife/Worker vor start.bat beenden (start.bat selbst kann es nicht), Bots nicht
    restart = vps[vps.index("function Invoke-Restart"):vps.index("function Invoke-FixElevated")]
    assert restart.index("Stop-ElevatedProcesses") < restart.index("Start-Task $StartTask")
    assert "'bot'" not in restart and "'mt5'" not in restart
    fix = vps[vps.index("function Invoke-FixElevated"):vps.index("function Get-TaskInfo")]
    assert "'bot', 'mt5'" in fix and "Start-Task $StartTask" in fix
    assert "'fix-elevated' { Out-Json (Invoke-FixElevated $Arg) }" in vps


# --------------------------------------------------------------------------- VPS-08
@pytest.mark.feature("VPS-08")
def test_bootstrap_verlangt_adminrechte_und_git_pip_laufen_nicht_erhoeht():
    """bootstrap.ps1 braucht Adminrechte (Systeminstallationen, Registry, Aufgaben); git/pip
    laufen aber nie erhoeht (Rechte-Regel) - dafuer eine eigene Aufgabe mit RunLevel Limited."""
    bootstrap = Path(WORKER_ROOT, "ops/windows/bootstrap.ps1").read_text(encoding="ascii")
    assert bootstrap.startswith("#Requires -RunAsAdministrator")
    code = "\n".join(line for line in bootstrap.splitlines() if not line.lstrip().startswith("#"))
    assert "git clone" not in code and "pip install" not in code and "python -m venv" not in code
    assert "-RunLevel Limited" in bootstrap and "'bootstrap-user.ps1'" in bootstrap
    assert "Register-ScheduledTask -TaskName $taskName" in bootstrap
    assert "Unregister-ScheduledTask -TaskName $taskName" in bootstrap
    # setup_vps.ps1 (SSH/Auto-Login/MT5-Fix/Aufgaben) wird ohne -PublicKey aufgerufen (kein Mac geplant)
    assert "-PublicKey" not in bootstrap
    assert "$setupArgs = @('-User', $User)" in bootstrap
    assert "(Join-Path $ScriptDir 'setup_vps.ps1') @setupArgs" in bootstrap

    user_script = Path(WORKER_ROOT, "ops/windows/bootstrap-user.ps1").read_text(encoding="ascii")
    assert "git clone $RepoUrl $RepoPath" in user_script
    assert "python -m venv" in user_script
    assert "pip install -r" in user_script
    assert "Test-Elevated" in user_script and "throw " in user_script


@pytest.mark.feature("VPS-08")
def test_bootstrap_erzeugt_api_key_nur_wenn_noetig_und_kennt_kein_ngrok_mehr():
    user_script = Path(WORKER_ROOT, "ops/windows/bootstrap-user.ps1").read_text(encoding="ascii")
    body = user_script[user_script.index("# 3) API-Schluessel"):user_script.index("Write-Result $true")]
    assert "GetEnvironmentVariable('WORKER_API_KEY', 'User')" in body
    assert "if (-not $key)" in body and "setx.exe WORKER_API_KEY" in body
    bootstrap = Path(WORKER_ROOT, "ops/windows/bootstrap.ps1").read_text(encoding="ascii")
    # ngrok-Authtoken/-Domain werden nicht mehr abgefragt und nicht in eine Datei geschrieben
    for text in (user_script, bootstrap):
        assert "ngrok" not in text.lower() and "ArgsFile" not in text
    # Der Cloudflare-Tunnel: Dienst vorhanden -> setup_tunnel.ps1, sonst Anleitung (Token nie im Skript)
    assert "Get-Service -Name 'cloudflared'" in bootstrap and "setup_tunnel.ps1" in bootstrap
    assert "service install" not in bootstrap and "--token" not in bootstrap


@pytest.mark.feature("VPS-08")
def test_verbindungs_link_format_passt_zu_connectioncode_ts():
    """Muss zu frontend_nextjs/src/lib/connectionCode.ts passen: base64url(JSON {v,u,k})."""
    link_script = Path(WORKER_ROOT, "ops/windows/connect-link.ps1").read_text(encoding="ascii")
    assert "v = 1; u = $address; k = $apiKey" in link_script
    assert "ConvertTo-Json -Compress" in link_script
    # base64url ohne Padding: +/- , //_ , kein '='
    assert ".Replace('+', '-').Replace('/', '_').TrimEnd('=')" in link_script
    assert "/#connect=$code" in link_script
    assert "Set-Clipboard" in link_script

    bootstrap = Path(WORKER_ROOT, "ops/windows/bootstrap.ps1").read_text(encoding="ascii")
    assert "connect-link.ps1" in bootstrap


@pytest.mark.feature("VPS-08")
def test_setup_vps_publickey_ist_optional():
    """setup_vps.ps1 laeuft auch ohne Mac/SSH (bootstrap.ps1 ruft es ohne -PublicKey auf)."""
    setup = Path(WORKER_ROOT, "ops/windows/setup_vps.ps1").read_text(encoding="ascii")
    assert "[Parameter(Mandatory = $true)] [string]$PublicKey" not in setup
    assert "[string]$PublicKey = ''" in setup
    assert "if ($PublicKey) {" in setup
    # Rechte-relevante Schritte laufen unabhaengig vom SSH-Schluessel weiter
    assert "-RunLevel Limited" in setup and "ChartFo-Start" in setup and "ChartFo-Update" in setup


# --------------------------------------------------------------------------- VPS-10
def _ps_code(path):
    text = Path(WORKER_ROOT, path).read_text(encoding="ascii")
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))


@pytest.mark.feature("VPS-10")
def test_tunnel_watchdog_prueft_oeffentliche_url_und_heilt():
    code = _ps_code("ops/windows/tunnel_watchdog.ps1")
    # öffentliche Adresse (Benutzer-Variable TUNNEL_HOSTNAME) und lokal zur Unterscheidung
    assert 'Test-Platform "https://$hostname"' in code and "'http://127.0.0.1:8000'" in code
    assert "/api/system/platform" in code and "X-API-Key" in code
    assert "Get-UserEnv 'TUNNEL_HOSTNAME'" in code and "ngrok" not in code.lower()
    # Nur eine echte Worker-Antwort zählt; 401/403 = Worker erreichbar (kein Reboot wegen Schlüssel)
    assert "is_windows" in code and "($code -eq 401 -or $code -eq 403) -and $body -like '*\"detail\"*'" in code
    # Heilung: Dienst cloudflared neu starten bzw. Worker über AutoGrid-Start, dann Reboot
    assert "Restart-Service -Name $TunnelService" in code and "Start-ScheduledTask -TaskName $StartTask" in code
    assert "Stop-Process" not in code
    assert "shutdown.exe /r" in code and "$state.failures -ge $FailuresBeforeReboot" in code


@pytest.mark.feature("VPS-10")
def test_tunnel_watchdog_bremst_reboots_und_bleibt_ohne_adminprozesse():
    code = _ps_code("ops/windows/tunnel_watchdog.ps1")
    # Bremse gegen Reboot-Schleifen + Schonfrist nach dem Start
    for param in ("$FailuresBeforeReboot = 3", "$BootGraceMinutes = 10",
                  "$MinMinutesBetweenReboots = 60", "$MaxRebootsPerDay = 3"):
        assert param in code
    assert "Get-RebootBlocker" in code and "$uptime -lt $BootGraceMinutes" in code
    # kein Reboot, wenn er nicht helfen kann (kein Internet) oder ein Update läuft
    assert "Test-Internet" in code and "Test-UpdateRunning" in code
    # Fehlschlag wird vor der Aktion gesichert, Zustand atomar geschrieben
    save = code.index("Write-Log (\"FEHLER $($state.failures)")
    assert code.index("Save-State $state", save) < code.index("Invoke-Heal $state $localError $now", save)
    assert "Move-Item -Force $tmp $StateFile" in code
    # Läuft mit höchsten Rechten: nie git, nie selbst Prozesse starten (sonst Admin-Prozesse, VPS-07)
    import re

    assert not re.search(r"&\s*git|git\s+(pull|fetch|reset|checkout|clone)", code, re.IGNORECASE)
    assert "Start-Process" not in code
    # -DryRun ändert nichts
    assert "if ($DryRun) { return }" in code and "if (-not $DryRun) { Start-WorkerTask }" in code


@pytest.mark.feature("VPS-10")
def test_tunnel_watchdog_rebootet_nicht_wenn_worker_lokal_laeuft():
    """1117-A1.2: Nur der Tunnel weg, Worker lokal ok -> kein Reboot (stoppt sonst die Bots und haengt
    am Auto-Login; 2026-11-17 wurden daraus 4,5 h Ausfall)."""
    code = _ps_code("ops/windows/tunnel_watchdog.ps1")
    body = code[code.index("function Get-RebootBlocker"):code.index("function Invoke-Heal")]
    assert "function Get-RebootBlocker($state, $now, $localError)" in body
    # Der Worker-Check steht vor allen anderen Bremsen
    assert body.index("if (-not $localError)") < body.index("$MaxRebootsPerDay")
    assert "Get-RebootBlocker $state $now $localError" in code


@pytest.mark.feature("VPS-10")
def test_tunnel_watchdog_meldet_fehlende_sitzung_ohne_reboot():
    """1117-A1.3: Auto-Login gescheitert -> zaehlen, loggen, Alarm; kein AutoGrid-Start, kein Reboot."""
    code = _ps_code("ops/windows/tunnel_watchdog.ps1")
    assert "function Test-UserSession" in code and "Name='explorer.exe'" in code and "GetOwner" in code
    main = code[code.index("$localError = Test-Platform 'http://127.0.0.1:8000'"):]
    branch = main[main.index("if ($localError -and -not (Test-UserSession))"):main.index("if (Test-UpdateRunning)")]
    assert "$state.last_result = 'no-session'" in branch and "$state.failures = $state.failures + 1" in branch
    assert "Save-State $state" in branch and "exit 0" in branch
    assert "Invoke-Heal" not in branch and "Start-WorkerTask" not in branch and "shutdown" not in branch
    # Log hoechstens stuendlich (alle 12 Pruefungen)
    assert "$state.failures -eq 1 -or $state.failures % 12 -eq 0" in branch


@pytest.mark.feature("VPS-10")
def test_tunnel_watchdog_sendet_alarm_ping_ohne_url_im_log():
    """1117-A1.4: HEALTHCHECK_URL optional; ok -> GET, keine Sitzung / ab Reboot-Grenze -> POST /fail."""
    code = _ps_code("ops/windows/tunnel_watchdog.ps1")
    body = code[code.index("function Send-Heartbeat"):code.index("function Test-UserSession")]
    assert "Get-UserEnv 'HEALTHCHECK_URL'" in body and "if (-not $url) { return }" in body
    assert "if ($DryRun) { return }" in body and '"$url/fail"' in body
    # Die URL ist ein Geheimnis: nie ins Log
    for line in body.splitlines():
        if "Write-Log" in line:
            assert "$url" not in line
    assert "Send-Heartbeat $true ''" in code
    assert code.count("Send-Heartbeat $false") == 2


@pytest.mark.feature("VPS-10")
def test_setup_legt_tunnel_aufgabe_an_und_vps_status_meldet_sie():
    setup = _ps_code("ops/windows/setup_vps.ps1")
    assert "'ChartFo-Tunnel'" in setup and "tunnel_watchdog.ps1" in setup
    assert "-RepetitionInterval (New-TimeSpan -Minutes 5)" in setup
    assert "-RunLevel Highest" in setup and "SkipTunnelWatchdog" in setup
    # 1117-A1.3: Watchdog auch ohne Sitzung (S4U); AutoGrid-Start braucht die Sitzung (Interactive)
    assert "-LogonType S4U -RunLevel Highest" in setup
    assert "-LogonType Interactive -RunLevel Limited" in setup
    # 1117-A1.1: ablaufendes Passwort bricht das Auto-Login still
    assert "Set-LocalUser -Name $User -PasswordNeverExpires $true" in setup
    # AutoGrid-Start/-Update bleiben ohne höchste Rechte
    assert "-RunLevel Limited" in setup
    vps = _ps_code("ops/windows/vps.ps1")
    assert "tunnel = 'tunnel_watchdog.log'" in vps
    assert "tunnel = Get-TaskInfo $TunnelTask" in vps and "tunnel_watchdog = Get-TunnelWatchdogState" in vps


@pytest.mark.feature("VPS-10")
def test_tunnel_watchdog_prueft_den_cloudflared_dienst_lokal():
    """1202-A12.1: Dienst cloudflared + /ready lokal; fehlt der Dienst, wird nur geloggt."""
    code = _ps_code("ops/windows/tunnel_watchdog.ps1")
    assert "$TunnelService = 'cloudflared'" in code
    ready = code[code.index("function Test-TunnelReady"):code.index("function Test-Platform")]
    # /ready auf dem Metrics-Port (20241, sonst bis 20245), nur lokal; Dienst muss laufen
    assert "20241..20245" in ready and "127.0.0.1:$port/ready" in ready
    assert "-ne 'Running'" in ready and "StatusCode -eq 200" in ready
    main = code[code.index("    $uptime ="):]
    assert main.index("Get-Service -Name $TunnelService") < main.index("Test-TunnelReady")
    assert "$state.last_result = 'no-service'" in main
    # ngrok ist ganz weg
    assert "ngrok" not in code.lower() and "$script:Mode" not in code


@pytest.mark.feature("VPS-10")
def test_tunnel_watchdog_prueft_oeffentliche_adresse_selten_und_heilt_per_dienstneustart():
    """1202-A12.1.5: oeffentliche Adresse stuendlich (Parameter, 0 = nie); Heilung = Restart-Service."""
    code = _ps_code("ops/windows/tunnel_watchdog.ps1")
    assert "[int]$PublicCheckMinutes = 60" in code
    main = code[code.index("    $target = 'Cloudflare-Tunnel'"):]
    cf = main[:main.index("    if (-not $publicError) {")]
    assert "$PublicCheckMinutes -gt 0" in cf and "$state.last_public_check" in cf
    assert "Get-UserEnv 'TUNNEL_HOSTNAME'" in code and "Test-Platform \"https://$hostname\"" in cf
    # Erfolg merkt sich die Zeit; ein Fehlschlag nicht (naechster Lauf versucht es wieder)
    assert "if ($publicChecked) { $state.last_public_check = ConvertTo-UtcText $now }" in main
    # Heilung: Dienst neu starten, kein Prozess starten
    assert "Restart-Service -Name $TunnelService -Force" in code and "'restart-tunnel'" in code
    assert "Start-Process" not in code


@pytest.mark.feature("VPS-10")
def test_tunnel_watchdog_schreibt_die_tunnel_adresse_nie_ins_log():
    """public-address.md: Host steht nur in der Benutzer-Variable, nicht im Log, nicht im Alarm-Ping."""
    code = _ps_code("ops/windows/tunnel_watchdog.ps1")
    assert "$target = 'Cloudflare-Tunnel'" in code
    # Fehlertexte (z. B. DNS-Fehler) nennen den Host: er wird vor dem Log ersetzt
    assert ".Replace($hostname, '<host>')" in code
    for line in code.splitlines():
        if "Write-Log" in line or "Send-Heartbeat" in line:
            assert "$hostname" not in line and "TUNNEL_HOSTNAME'" not in line.replace("TUNNEL_HOSTNAME fehlt", "")


@pytest.mark.feature("VPS-10")
def test_setup_tunnel_aendert_nur_die_dienstumgebung_und_nie_das_token():
    """1202-A12.1.3: ImagePath (enthaelt das Token) bleibt unberuehrt; Dienst wird nicht neu installiert."""
    code = _ps_code("ops/windows/setup_tunnel.ps1")
    assert "ImagePath" not in code and "service install" not in code and "--token" not in code
    assert "-Name 'Environment'" in code and "-Type MultiString" in code
    for name in ("TUNNEL_METRICS", "TUNNEL_LOGFILE", "TUNNEL_LOGLEVEL"):
        assert name in code
    # Metrics nur lokal, Neustart bei Absturz, Start/Stop-Recht ohne die bestehenden Rechte zu ersetzen
    assert '"127.0.0.1:$MetricsPort"' in code and "failure $ServiceName reset= 86400" in code
    assert "sc.exe sdset" in code and "$sddl.Contains" in code
    # TUNNEL_HOSTNAME: unsichtbare Eingabe, Wert wird nie ausgegeben, nur als Benutzer-Variable gespeichert
    assert "-AsSecureString" in code and "SetEnvironmentVariable('TUNNEL_HOSTNAME', $value, 'User')" in code
    for line in code.splitlines():
        if "Write-Host" in line or line.strip().startswith(("Ok ", "Warn ")):
            assert "$value" not in line and "$hostname" not in line


@pytest.mark.feature("VPS-10")
def test_setup_vps_ruft_setup_tunnel_nur_mit_vorhandenem_dienst():
    setup = _ps_code("ops/windows/setup_vps.ps1")
    assert "SkipCloudflared" in setup
    assert "Get-Service -Name 'cloudflared'" in setup and "setup_tunnel.ps1" in setup
    # Reihenfolge: nach dem Anlegen der Aufgabe AutoGrid-Tunnel
    assert setup.index("'ChartFo-Tunnel'") < setup.index("setup_tunnel.ps1")


@pytest.mark.feature("VPS-10")
def test_vps_skript_meldet_cloudflared_ohne_adresse_und_startet_ihn_neu():
    vps = _ps_code("ops/windows/vps.ps1")
    info = vps[vps.index("function Get-CloudflaredInfo"):vps.index("function Get-Status")]
    # Status nennt nur, ob die Adresse gesetzt ist, nie den Wert
    assert "hostname_set = [bool]" in info and "-Name $TunnelService" in info and "/ready" in info
    assert "cloudflared = Get-CloudflaredInfo" in vps
    assert "ngrok" not in vps.lower()
    # Log: die Adresse wird vor der Ausgabe ersetzt
    assert "cloudflared = 'cloudflared.log'" in vps and ".Replace($hostname.Trim(), '<host>')" in vps
    # Aktion restart-tunnel startet nur den Dienst neu, nie git, nie Prozesse
    assert "'restart-tunnel' { Out-Json (Invoke-RestartTunnel) }" in vps
    body = vps[vps.index("function Invoke-RestartTunnel"):vps.index("try {\n    switch ($Action)")]
    assert "Restart-Service -Name $TunnelService" in body and "Start-Process" not in body


@pytest.mark.feature("VPS-05")
def test_connect_link_nimmt_zuerst_tunnel_hostname():
    code = _ps_code("ops/windows/connect-link.ps1")
    body = code[code.index("function Get-PublicHost"):code.index("function ConvertTo-Base64Url")]
    assert body.index("$Domain") < body.index("TUNNEL_HOSTNAME")
    assert "ngrok" not in code.lower() and "NGROK_DOMAIN" not in code


@pytest.mark.feature("VPS-07")
def test_fix_elevated_stoppt_bots_und_mt5_nur_mit_stop_bots():
    """1104-K6: ohne Argument stop-bots beendet fix-elevated nichts, wenn Bot/MT5 erhoeht laufen."""
    vps = Path(WORKER_ROOT, "ops/windows/vps.ps1").read_text(encoding="ascii")
    body = vps[vps.index("function Invoke-FixElevated"):vps.index("function Get-TaskInfo")]
    # Die Pruefung liegt vor dem ersten Stop-ElevatedProcesses
    assert body.index("botsElevated") < body.index("Stop-ElevatedProcesses")
    assert "$Mode -eq 'stop-bots'" in body
    # bot/mt5 werden nur mit stop-bots in die Rollenliste aufgenommen
    assert "if ($withBots) { $roles += @('bot', 'mt5') }" in body
    assert "'fix-elevated' { Out-Json (Invoke-FixElevated $Arg) }" in vps


@pytest.mark.feature("VPS-07")
def test_elevated_liste_versteckt_nur_gleiche_rolle_oder_schleife():
    """1104-K6: Bots und MT5 (Kinder des Workers/Bots) duerfen nicht mehr aus der Liste fallen."""
    vps = Path(WORKER_ROOT, "ops/windows/vps.ps1").read_text(encoding="ascii")
    body = vps[vps.index("function Get-ElevatedSummary"):vps.index("function Stop-ElevatedProcesses")]
    assert "$parent.role -eq $_.role" in body
    assert "'worker' = 'worker-loop'" in body and "ngrok" not in body
    # Der alte Filter (jeder Prozess mit erhoehtem Elternprozess) ist weg
    assert "$ids -notcontains" not in body


@pytest.mark.feature("VPS-07")
def test_gestoppte_bots_kommen_ueber_watched_bots_zurueck():
    """1104-K6, Kontrollschritt: die Warnung verspricht, der Worker setze die Bots fort. Der Beweis:
    ein per /start begonnener Bot bleibt in watched_bots.json, auch wenn sein Prozess beendet wird;
    nur /stop (unwatch) entfernt ihn. Der neue Worker liest die Liste beim Start."""
    wd._watched.clear()
    try:
        wd.watch(TEST_ACCOUNT_ID)
        assert wd.load_persisted() == {TEST_ACCOUNT_ID: "Auto Grid"}  # Prozess beenden aendert nichts
    finally:
        wd._watched.clear()


@pytest.mark.feature("VPS-10")
def test_worker_lauscht_standardmaessig_nur_lokal(monkeypatch):
    """1202-A12.1.8: Tunnel, Watchdog und vps.ps1 nutzen 127.0.0.1:8000; WORKER_HOST oeffnet den Port wieder."""
    import main

    monkeypatch.delenv("WORKER_HOST", raising=False)
    assert main.resolve_worker_host() == "127.0.0.1"
    monkeypatch.setenv("WORKER_HOST", "  ")
    assert main.resolve_worker_host() == "127.0.0.1"
    monkeypatch.setenv("WORKER_HOST", "0.0.0.0")
    assert main.resolve_worker_host() == "0.0.0.0"
    assert 'host=resolve_worker_host()' in Path(WORKER_ROOT, "main.py").read_text(encoding="utf-8")


# --------------------------------------------------------------------------- 1225-A1.4: Aufgabennamen
JOBS = ("Start", "Update", "Tunnel")


def _function(code, name):
    start = code.index(f"function {name}")
    return code[start:code.index("\n}", start)]


@pytest.mark.feature("VPS-10")
@pytest.mark.parametrize("script, jobs", [("vps.ps1", JOBS), ("tunnel_watchdog.ps1", ("Start",))])
def test_skripte_loesen_neuen_und_alten_aufgabennamen_auf(script, jobs):
    """Nach dem Merge laeuft der Code sofort auf dem VPS, die Aufgaben heissen dort noch AutoGrid-*."""
    code = _ps_code(f"ops/windows/{script}")
    for job in jobs:
        assert f"Resolve-TaskName '{job}'" in code
    body = _function(code, "Resolve-TaskName")
    assert '"ChartFo-$job"' in body and '"AutoGrid-$job"' in body
    # neu nur, wenn angelegt und nicht deaktiviert; sonst alt; fehlt beides, nennt der Fehler den neuen Namen
    assert "'Disabled'" in body
    assert body.rstrip().endswith("return $new")


@pytest.mark.feature("VPS-10")
def test_watchdog_erkennt_update_unter_beiden_namen():
    body = _function(_ps_code("ops/windows/tunnel_watchdog.ps1"), "Test-UpdateRunning")
    assert "'ChartFo-Update'" in body and "'AutoGrid-Update'" in body


@pytest.mark.feature("VPS-08")
def test_setup_deaktiviert_alte_aufgabe_erst_nach_dem_anlegen():
    """Sonst liefen bei der Anmeldung zwei Worker und zwei Watchdogs."""
    setup = _ps_code("ops/windows/setup_vps.ps1")
    for job in JOBS:
        register = setup.index(f"Register-ScheduledTask -TaskName 'ChartFo-{job}'")
        assert register < setup.index(f"Disable-OldTask 'AutoGrid-{job}'")
    assert "Disable-ScheduledTask" in _function(setup, "Disable-OldTask")
    assert "Unregister-ScheduledTask" not in setup
    bootstrap = _ps_code("ops/windows/bootstrap.ps1")
    assert "'ChartFo-Bootstrap'" in bootstrap and "Start-ScheduledTask -TaskName 'ChartFo-Start'" in bootstrap
    assert "AutoGrid-" not in bootstrap


@pytest.mark.feature("VPS-08")
def test_rename_tasks_prueft_erst_und_loescht_nichts():
    code = _ps_code("ops/windows/rename_tasks.ps1")
    assert Path(WORKER_ROOT, "ops/windows/rename_tasks.ps1").read_text(encoding="ascii").startswith(
        "#Requires -RunAsAdministrator")
    assert "[switch]$DryRun" in code and "[switch]$Rollback" in code
    for forbidden in ("Unregister-ScheduledTask", "Start-ScheduledTask", "Stop-ScheduledTask", "Stop-Process",
                      "Restart-Service", "shutdown", "schtasks"):
        assert forbidden not in code
    body = _function(code, "Rename-Job")
    export = body.index("Export-ScheduledTask -TaskName $old")
    register = body.index("Register-ScheduledTask -TaskName $new -Xml")
    compare = body.index("Get-TaskDefinition $new")
    disable_old = body.index("Disable-ScheduledTask -TaskName $old")
    assert export < register < compare < disable_old
    # ungleich: neue Aufgabe deaktivieren, alte bleibt, Abbruch
    mismatch = body[compare:disable_old]
    assert "Disable-ScheduledTask -TaskName $new" in mismatch and "throw " in mismatch
    definition = _function(code, "Get-TaskDefinition")
    for node in ("Principals", "Triggers", "Actions"):
        assert node in definition
    rollback = _function(code, "Undo-Job")
    assert rollback.index("Enable-ScheduledTask -TaskName $old") < rollback.index("Disable-ScheduledTask -TaskName $new")
    # laufendes Update: vor jeder Aenderung abbrechen
    main = code[code.index("\ntry {"):]
    assert main.index("Test-UpdateRunning") < main.index("Undo-Job $job") and main.index("Test-UpdateRunning") < main.index("Rename-Job $job")


@pytest.mark.feature("VPS-08")
def test_powershell_skripte_sind_syntaktisch_gueltig():
    """Ein Syntaxfehler in tunnel_watchdog.ps1 stoppte auf dem VPS die Selbstheilung. Laeuft in CI (pwsh)."""
    shell = shutil.which("pwsh") or shutil.which("powershell")
    if shell is None:
        pytest.skip("pwsh nicht installiert")
    scripts = sorted(Path(WORKER_ROOT, "ops/windows").glob("*.ps1")) + [Path(WORKER_ROOT, "cleanup_old_instances.ps1")]
    command = (
        "$bad = @(); foreach ($f in ($env:PS_FILES -split [IO.Path]::PathSeparator)) { "
        "$tokens = $null; $errors = $null; "
        "[void][System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$tokens, [ref]$errors); "
        "foreach ($e in $errors) { $bad += \"$($f):$($e.Extent.StartLineNumber) $($e.Message)\" } }; "
        "$bad; if ($bad.Count) { exit 1 }"
    )
    env = {**os.environ, "PS_FILES": os.pathsep.join(str(s) for s in scripts)}
    res = subprocess.run([shell, "-NoProfile", "-NonInteractive", "-Command", command],
                         capture_output=True, text=True, env=env, timeout=120)
    assert res.returncode == 0, res.stdout + res.stderr


@pytest.mark.feature("VPS-08")
def test_rename_tasks_meldet_erfolg_nur_mit_genau_einem_aktiven_namen_je_aufgabe():
    """Beide Namen deaktiviert = kein Worker beim Anmelden, kein Watchdog: nie als Erfolg melden."""
    code = _ps_code("ops/windows/rename_tasks.ps1")
    body = _function(code, "Rename-Job")
    disabled = body[body.index("if (-not (Test-Enabled $oldTask))"):body.index("Export-ScheduledTask -TaskName $old")]
    # "bereits umgestellt" nur, wenn die neue aktiv ist; sonst Abbruch mit Hinweis auf -Rollback
    assert disabled.index("if (Test-Enabled $newTask)") < disabled.index("bereits umgestellt")
    assert "throw " in disabled and "-Rollback" in disabled
    check = _function(code, "Test-ExactlyOneActive")
    assert "Test-Enabled" in check and "-ne 1" in check
    main = code[code.index("\ntry {"):]
    assert main.index("Rename-Job $job") < main.index("Test-ExactlyOneActive") < main.index("$code = 0")
    assert "-not $DryRun" in main[:main.index("$code = 0")]
