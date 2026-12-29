"""FRM-92: Ölçüm: sunucudaki tarayıcı bir sayfanın resmini ne kadar sürede ve ne kadar bellekle çeker (sahte tarayıcıyla)."""
import os
import stat
import sys
import threading
import time

import pytest

from src.utils import shot_browser as sb

pytestmark = [pytest.mark.feature("FRM-92"), pytest.mark.skipif(os.name == "nt", reason="sahte tarayıcı bir POSIX betiğidir")]

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 100


def fake_browser(tmp_path, body: str) -> str:
    script = tmp_path / "browser.py"
    script.write_text(f"import sys, time, subprocess\nout = [a.split('=', 1)[1] for a in sys.argv if a.startswith('--screenshot=')][0]\n{body}\n")
    path = tmp_path / "browser"
    path.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{script}" "$@"\n')  # çalışma klasörünün yolunda boşluk olabilir: doğrudan shebang olmaz
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return str(path)


@pytest.fixture
def ready(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_PUBLIC_URL", "https://app.example.com/")
    monkeypatch.setattr(sb, "free_memory_mb", lambda: 8000)
    monkeypatch.setattr(sb, "_check_page", lambda url: None)

    def use(body: str) -> str:
        path = fake_browser(tmp_path, body)
        monkeypatch.setattr(sb, "find_browser", lambda: path)
        return path

    return use


def test_measure_reports_time_memory_and_size_and_leaves_no_profile(ready, tmp_path, monkeypatch):
    monkeypatch.setattr(sb.tempfile, "tempdir", str(tmp_path))
    ready(f"time.sleep(0.4)\nopen(out, 'wb').write({PNG!r})\nopen({str(tmp_path / 'args')!r}, 'w').write('\\n'.join(sys.argv[1:]))")
    out = sb.measure()
    assert out["ms"] >= 400 and out["bytes"] == len(PNG) and out["peak_mb"] > 0 and out["processes"] >= 1
    args = (tmp_path / "args").read_text().splitlines()
    assert args[-1] == "https://app.example.com"  # yalnız uygulamanın kendi adresi, anahtarsız
    assert not any("no-sandbox" in a for a in args)
    assert not [p for p in tmp_path.iterdir() if p.name.startswith("chartfo-shot-")]


def test_not_enough_free_memory_does_not_start_the_browser(ready, tmp_path, monkeypatch):
    ready(f"open({str(tmp_path / 'started')!r}, 'w').write('x')")
    monkeypatch.setattr(sb, "free_memory_mb", lambda: sb.MIN_FREE_MB - 1)
    with pytest.raises(sb.ShotError, match="memory"):
        sb.measure()
    assert not (tmp_path / "started").exists()


def test_timeout_ends_the_whole_process_tree(ready, tmp_path):
    pid_file = tmp_path / "child"
    ready(f"p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\nopen({str(pid_file)!r}, 'w').write(str(p.pid))\ntime.sleep(60)")
    started = time.monotonic()
    with pytest.raises(sb.ShotError, match="time limit"):
        sb.measure(timeout=2.0)
    assert time.monotonic() - started < 15
    child = int(pid_file.read_text())
    deadline = time.monotonic() + 5
    while sb.psutil.pid_exists(child) and sb.psutil.Process(child).status() != sb.psutil.STATUS_ZOMBIE and time.monotonic() < deadline:
        time.sleep(0.05)
    assert not sb.psutil.pid_exists(child) or sb.psutil.Process(child).status() == sb.psutil.STATUS_ZOMBIE


def test_only_one_measurement_at_a_time(ready):
    ready(f"time.sleep(1.5)\nopen(out, 'wb').write({PNG!r})")
    first = threading.Thread(target=sb.measure)
    first.start()
    time.sleep(0.4)
    with pytest.raises(sb.ShotError, match="running"):
        sb.measure()
    first.join()
    assert sb.measure()["bytes"] == len(PNG)  # kilit serbest


@pytest.mark.parametrize("body", ["pass", "open(out, 'wb').write(b'not a picture')"])
def test_no_picture_is_an_error(ready, body):
    ready(body)
    with pytest.raises(sb.ShotError, match="no picture"):
        sb.measure()


@pytest.mark.parametrize("url", ["", "file:///etc/passwd", "app.example.com"])
def test_without_a_web_address_nothing_starts(ready, monkeypatch, url):
    ready("raise SystemExit(1)")
    monkeypatch.setenv("APP_PUBLIC_URL", url)
    with pytest.raises(sb.ShotError, match="APP_PUBLIC_URL"):
        sb.measure()


def test_status_without_browser(monkeypatch):
    monkeypatch.setattr(sb, "find_browser", lambda: None)
    out = sb.status()
    assert out["browser"] is None and out["total_mb"] > 0 and out["free_mb"] > 0 and out["cpus"] >= 1
    with pytest.raises(sb.ShotError, match="no browser"):
        sb.measure()


def alive(pid: int) -> bool:
    return sb.psutil.pid_exists(pid) and sb.psutil.Process(pid).status() != sb.psutil.STATUS_ZOMBIE


# Edge başlatıcısı işi başka bir sürece devredip çıkabilir: o süreç yalnız komut satırındaki profil klasöründen tanınır
HANDOVER = "subprocess.Popen([sys.executable, '-c', {code!r}, *sys.argv[1:]], start_new_session=True)"


def test_browser_that_hands_over_and_exits_is_still_measured(ready):
    ready(HANDOVER.format(code=f"import sys, time; time.sleep(0.8); out = [a.split('=', 1)[1] for a in sys.argv if a.startswith('--screenshot=')][0]; open(out, 'wb').write({PNG!r})"))
    out = sb.measure()
    assert out["ms"] >= 800 and out["bytes"] == len(PNG)


def test_browser_that_hands_over_and_hangs_is_ended(ready, tmp_path):
    pid_file = tmp_path / "pid"
    ready(HANDOVER.format(code=f"import os, time; open({str(pid_file)!r}, 'w').write(str(os.getpid())); time.sleep(60)"))
    with pytest.raises(sb.ShotError, match="time limit"):
        sb.measure(timeout=2.0)
    pid = int(pid_file.read_text())
    deadline = time.monotonic() + 5
    while alive(pid) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert not alive(pid)


def test_unexpected_error_carries_no_path(ready, monkeypatch):
    ready(f"open(out, 'wb').write({PNG!r})")

    def broken(*_args):
        raise PermissionError(13, "denied", "C:/Users/someone/shot.png")

    monkeypatch.setattr(sb, "_run", broken)
    with pytest.raises(sb.ShotError) as err:
        sb.measure()
    assert str(err.value) == "measurement failed: PermissionError"


def test_a_page_that_does_not_answer_is_not_measured(tmp_path, monkeypatch):
    path = fake_browser(tmp_path, f"open({str(tmp_path / 'started')!r}, 'w').write('x')")
    monkeypatch.setattr(sb, "find_browser", lambda: path)
    monkeypatch.setattr(sb, "free_memory_mb", lambda: 8000)
    monkeypatch.setenv("APP_PUBLIC_URL", "http://127.0.0.1:1")
    with pytest.raises(sb.ShotError, match="did not answer") as err:
        sb.measure()
    assert "127.0.0.1" not in str(err.value) and not (tmp_path / "started").exists()


def test_a_process_that_only_mentions_the_folder_name_stays_alive(ready):
    # Yalnız tarayıcının profil parametresi sayılır: adı başka yerde geçen bir kabuk ya da düzenleyici kapatılmaz
    other = sb.subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)", f"notes about {sb.PROFILE_PREFIX}x"])
    try:
        ready(f"open(out, 'wb').write({PNG!r})")
        sb.measure()
        assert other.poll() is None
    finally:
        other.kill()
        other.wait()


def test_a_browser_left_by_an_interrupted_measurement_is_ended(ready, tmp_path):
    left = sb.subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)", f"--user-data-dir={tmp_path}/{sb.PROFILE_PREFIX}old/profile"])
    try:
        ready(f"open(out, 'wb').write({PNG!r})")
        sb.measure()
        left.wait(timeout=5)  # hâlâ açıksa TimeoutExpired; dönüş kodu sayılmaz, süreci psutil toplar
    finally:
        left.kill()
        left.wait()
