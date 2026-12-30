"""FRM-92, FRM-93: Sunucudaki tarayıcı `/shot` sayfasından formasyon resmini çeker (DevTools kapısı açan sahte tarayıcıyla)."""
import base64
import json
import os
import stat
import sys
import threading
import time

import pytest

from src.utils import shot_browser as sb

pytestmark = [pytest.mark.feature("FRM-92"), pytest.mark.skipif(os.name == "nt", reason="sahte tarayıcı bir POSIX betiğidir")]

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 100


PAYLOAD = {"symbol": "EURUSD", "at": 1, "hit": {"tf": "H4"}, "pages": []}
CLIP = {"x": 52, "y": 0, "width": 738, "height": 503}
# DevTools konuşan küçük tarayıcı: kapıyı profil klasörüne yazar, gelen komutları `LOG`a ekler, `REPLY[komut]` ile yanıt verir
SERVE = """
import base64, json, os
from websockets.sync.server import serve
def chrome(shot={ok!r}, picture={png!r}, ready_after=0, refuse=None):
    profile = [a.split('=', 1)[1] for a in sys.argv if a.startswith('--user-data-dir=')][0]
    asked = [0]
    def talk(ws):
        for raw in ws:
            job = json.loads(raw)
            open(LOG, 'a').write(raw + chr(10))
            method, params = job['method'], job['params']
            out = {{}}
            if method == 'Target.createTarget': out = {{'targetId': 't'}}
            elif method == 'Target.attachToTarget': out = {{'sessionId': 's'}}
            elif method == 'Runtime.evaluate':
                asked[0] += 1
                probe = params['expression'].startswith('typeof')
                out = {{'result': {{'value': ('function' if asked[0] > ready_after else 'undefined') if probe else shot}}}}
            elif method == 'Page.captureScreenshot': out = {{'data': base64.b64encode(picture).decode()}}
            ws.send(json.dumps({{'method': 'Page.someEvent', 'params': {{}}}}))
            ws.send(json.dumps({{'id': job['id'], 'error': {{'message': 'x'}}}} if method == refuse else {{'id': job['id'], 'result': out}}))
    with serve(talk, '127.0.0.1', 0) as server:
        os.makedirs(profile, exist_ok=True)
        port = server.socket.getsockname()[1]
        open(os.path.join(profile, 'DevToolsActivePort'), 'w').write(str(port) + chr(10) + '/devtools/browser/abc')
        server.serve_forever()
""".format(ok={"ok": True, "clip": CLIP}, png=PNG)


def fake_browser(tmp_path, body: str) -> str:
    script = tmp_path / "browser.py"
    script.write_text(f"import sys, time, subprocess\nLOG = {str(tmp_path / 'log')!r}\n{SERVE}\n{body}\n")
    path = tmp_path / "browser"
    path.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{script}" "$@"\n')  # çalışma klasörünün yolunda boşluk olabilir: doğrudan shebang olmaz
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return str(path)


def jobs(tmp_path) -> list[dict]:
    return [json.loads(line) for line in (tmp_path / "log").read_text().splitlines()]


@pytest.fixture
def ready(tmp_path, monkeypatch):
    monkeypatch.setattr(sb.tempfile, "tempdir", str(tmp_path))
    monkeypatch.setenv("APP_PUBLIC_URL", "https://app.example.com/")
    monkeypatch.setattr(sb, "free_memory_mb", lambda: 8000)
    monkeypatch.setattr(sb, "_check_page", lambda url: None)

    def use(body: str) -> str:
        path = fake_browser(tmp_path, body)
        monkeypatch.setattr(sb, "find_browser", lambda: path)
        return path

    return use


def test_render_returns_the_picture_of_the_shot_page_and_leaves_no_profile(ready, tmp_path):
    ready(f"open({str(tmp_path / 'args')!r}, 'w').write('\\n'.join(sys.argv[1:]))\nchrome(ready_after=3)")
    picture, info = sb.render(PAYLOAD)
    assert picture == PNG
    assert info["ms"] > 0 and info["bytes"] == len(PNG) and info["peak_mb"] > 0 and info["processes"] >= 1
    args = (tmp_path / "args").read_text().splitlines()
    assert args[-1] == "about:blank" and not any("no-sandbox" in a for a in args)
    assert "--remote-debugging-address=127.0.0.1" in args and "--remote-debugging-port=0" in args
    log = jobs(tmp_path)
    assert [j["params"]["url"] for j in log if j["method"] == "Page.navigate"] == ["https://app.example.com/shot"]  # yalnız uygulamanın kendi adresi
    assert log[-2]["params"]["expression"] == f"window.chartfoShot({json.dumps(PAYLOAD)})"
    assert log[-1]["method"] == "Page.captureScreenshot" and log[-1]["params"]["clip"] == {**CLIP, "scale": 1}
    assert not [p for p in tmp_path.iterdir() if p.name.startswith("chartfo-shot-")]


def test_a_picture_that_ends_before_the_first_sample_is_still_measured(ready, monkeypatch):
    ready("chrome()")
    monkeypatch.setattr(sb._Browser, "_watch", lambda self: None)  # yüklü makinede izleyiciye sıra gelmeden biten resim
    _, info = sb.render(PAYLOAD)
    assert info["peak_mb"] > 0 and info["processes"] >= 1


@pytest.mark.parametrize(("body", "text"), [
    ("chrome(shot={'ok': False, 'error': 'bad input'})", "made no picture"),
    ("chrome(shot=None)", "made no picture"),
    ("chrome(picture=b'not a picture')", "made no picture"),
    ("chrome(refuse='Page.captureScreenshot')", "refused"),
    ("pass", "stopped"),
])
def test_without_a_picture_there_is_an_error(ready, body, text):
    ready(body)
    with pytest.raises(sb.ShotError, match=text):
        sb.render(PAYLOAD, timeout=15)


def test_not_enough_free_memory_does_not_start_the_browser(ready, tmp_path, monkeypatch):
    ready(f"open({str(tmp_path / 'started')!r}, 'w').write('x')")
    monkeypatch.setattr(sb, "free_memory_mb", lambda: sb.MIN_FREE_MB - 1)
    with pytest.raises(sb.ShotError, match="memory"):
        sb.render(PAYLOAD)
    assert not (tmp_path / "started").exists()


def alive(pid: int) -> bool:
    return sb.psutil.pid_exists(pid) and sb.psutil.Process(pid).status() != sb.psutil.STATUS_ZOMBIE


def ends(pid: int) -> bool:
    deadline = time.monotonic() + 5
    while alive(pid) and time.monotonic() < deadline:
        time.sleep(0.05)
    return not alive(pid)


def limit_when(monkeypatch, pid_file):
    """Süre, süreç numarası yazılınca dolar: dolu bir makinede sahte tarayıcının açılışı sınırdan uzun sürebilir."""
    def left(self):
        if pid_file.exists() and pid_file.read_text():
            raise sb.ShotError("time limit exceeded")
        return 10.0

    monkeypatch.setattr(sb._Browser, "left", left)


def test_a_child_that_starts_after_the_last_sample_ends_too(ready, tmp_path, monkeypatch):
    pid_file = tmp_path / "child"
    limit_when(monkeypatch, pid_file)
    monkeypatch.setattr(sb._Browser, "_watch", lambda self: None)  # izleyici hiçbir şey görmedi
    ready(f"p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\nopen({str(pid_file)!r}, 'w').write(str(p.pid))\ntime.sleep(60)")
    with pytest.raises(sb.ShotError, match="time limit"):
        sb.render(PAYLOAD)
    assert ends(int(pid_file.read_text()))


def test_the_time_limit_is_kept(ready):
    ready("time.sleep(60)")
    started = time.monotonic()
    with pytest.raises(sb.ShotError, match="time limit"):
        sb.render(PAYLOAD, timeout=1.0)
    assert time.monotonic() - started < 20


@pytest.mark.parametrize("then", ["time.sleep(60)", "chrome(ready_after=10**9)"])
def test_timeout_ends_the_whole_process_tree(ready, tmp_path, monkeypatch, then):
    pid_file = tmp_path / "child"
    limit_when(monkeypatch, pid_file)
    ready(f"p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\nopen({str(pid_file)!r}, 'w').write(str(p.pid))\n{then}")
    with pytest.raises(sb.ShotError, match="time limit"):
        sb.render(PAYLOAD)
    assert ends(int(pid_file.read_text()))


def test_only_one_picture_at_a_time_and_waiting_is_possible(ready):
    ready("time.sleep(1.5)\nchrome()")
    first = threading.Thread(target=sb.render, args=(PAYLOAD,))
    first.start()
    time.sleep(0.4)
    with pytest.raises(sb.ShotError, match="running"):
        sb.render(PAYLOAD)
    assert sb.render(PAYLOAD, wait=30)[0] == PNG
    first.join()


@pytest.mark.parametrize("url", ["", "file:///etc/passwd", "app.example.com"])
def test_without_a_web_address_nothing_starts(ready, monkeypatch, url):
    ready("raise SystemExit(1)")
    monkeypatch.setenv("APP_PUBLIC_URL", url)
    with pytest.raises(sb.ShotError, match="APP_PUBLIC_URL"):
        sb.render(PAYLOAD)


def test_status_without_browser(monkeypatch):
    monkeypatch.setattr(sb, "find_browser", lambda: None)
    out = sb.status()
    assert out["browser"] is None and out["total_mb"] > 0 and out["free_mb"] > 0 and out["cpus"] >= 1
    with pytest.raises(sb.ShotError, match="no browser"):
        sb.render(PAYLOAD)


# Edge başlatıcısı işi başka bir sürece devredip çıkabilir: o süreç yalnız komut satırındaki profil klasöründen tanınır
HANDOVER = "if 'inner' not in sys.argv:\n    subprocess.Popen([sys.executable, *sys.argv, 'inner'], start_new_session=True)\n    time.sleep(0.7)\n    raise SystemExit\n"


def test_browser_that_hands_over_and_exits_still_makes_the_picture(ready):
    ready(HANDOVER + "time.sleep(1)\nchrome()")
    assert sb.render(PAYLOAD)[0] == PNG


def test_browser_that_hands_over_and_hangs_is_ended(ready, tmp_path, monkeypatch):
    pid_file = tmp_path / "pid"
    limit_when(monkeypatch, pid_file)
    ready(HANDOVER + f"import os\nopen({str(pid_file)!r}, 'w').write(str(os.getpid()))\ntime.sleep(60)")
    with pytest.raises(sb.ShotError, match="time limit"):
        sb.render(PAYLOAD)
    assert ends(int(pid_file.read_text()))


def test_unexpected_error_carries_no_path(ready, monkeypatch):
    ready("chrome()")

    def broken(*_args):
        raise PermissionError(13, "denied", "C:/Users/someone/shot.png")

    monkeypatch.setattr(sb, "_take", broken)
    with pytest.raises(sb.ShotError) as err:
        sb.render(PAYLOAD)
    assert str(err.value) == "picture failed: PermissionError"


def test_a_page_that_does_not_answer_starts_no_browser(tmp_path, monkeypatch):
    path = fake_browser(tmp_path, f"open({str(tmp_path / 'started')!r}, 'w').write('x')")
    monkeypatch.setattr(sb, "find_browser", lambda: path)
    monkeypatch.setattr(sb, "free_memory_mb", lambda: 8000)
    monkeypatch.setenv("APP_PUBLIC_URL", "http://127.0.0.1:1")
    with pytest.raises(sb.ShotError, match="did not answer") as err:
        sb.render(PAYLOAD)
    assert "127.0.0.1" not in str(err.value) and not (tmp_path / "started").exists()


def test_a_process_that_only_mentions_the_folder_name_stays_alive(ready):
    # Yalnız tarayıcının profil parametresi sayılır: adı başka yerde geçen bir kabuk ya da düzenleyici kapatılmaz
    other = sb.subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", f"notes about {sb.PROFILE_PREFIX}x"])
    try:
        ready("chrome()")
        sb.render(PAYLOAD)
        assert other.poll() is None
    finally:
        other.kill()
        other.wait()


def test_a_process_that_cannot_be_read_does_not_stop_the_search(ready, monkeypatch):
    # psutil (macOS): kapanmakta olan sürecin komut satırı `SystemError` verebilir; izleyici ölürse takılan tarayıcıyı kesen kalmaz
    class Closing:
        pid = -1

        def cmdline(self):
            raise SystemError("returned a result with an exception set")

    every = sb.psutil.process_iter
    monkeypatch.setattr(sb.psutil, "process_iter", lambda: iter([Closing(), *every()]))
    ready("chrome()")
    picture, info = sb.render(PAYLOAD)
    assert picture == PNG and info["processes"] >= 1


def test_a_browser_left_by_an_interrupted_picture_is_ended(ready, tmp_path):
    left = sb.subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", f"--user-data-dir={tmp_path}/{sb.PROFILE_PREFIX}old/profile"])
    try:
        ready("chrome()")
        sb.render(PAYLOAD)
        left.wait(timeout=5)  # hâlâ açıksa TimeoutExpired; dönüş kodu sayılmaz, süreci psutil toplar
    finally:
        left.kill()
        left.wait()


def test_leftovers_go_before_the_memory_check_and_at_the_start_of_the_worker(ready, tmp_path, monkeypatch):
    old = tmp_path / f"{sb.PROFILE_PREFIX}old"
    for step in ("render", "start"):
        old.mkdir()
        left = sb.subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", f"--user-data-dir={old}/profile"])
        try:
            ready("chrome()")
            if step == "render":  # kalan tarayıcı belleği tutuyor: yine de kapanır
                monkeypatch.setattr(sb, "free_memory_mb", lambda: 1)
                with pytest.raises(sb.ShotError, match="memory"):
                    sb.render(PAYLOAD)
            else:
                sb.clean_up()
            left.wait(timeout=5)
            assert not old.exists()
        finally:
            left.kill()
            left.wait()


def test_a_browser_that_does_not_read_the_socket_is_cut_off(ready, monkeypatch):
    monkeypatch.setattr(sb, "GRACE_SEC", 0.5)
    # el sıkışır, sonra hiç okumaz: büyük veri gönderilirken `send` takılır
    ready("import socket, hashlib, base64, os\n"
          "profile = [a.split('=', 1)[1] for a in sys.argv if a.startswith('--user-data-dir=')][0]\n"
          "s = socket.create_server(('127.0.0.1', 0)); os.makedirs(profile, exist_ok=True)\n"
          "open(os.path.join(profile, 'DevToolsActivePort'), 'w').write(str(s.getsockname()[1]) + chr(10) + '/devtools/browser/abc')\n"
          "c, _ = s.accept(); head = c.recv(65536).decode()\n"
          "key = [x.split(': ')[1] for x in head.split(chr(13) + chr(10)) if x.lower().startswith('sec-websocket-key')][0]\n"
          "ok = base64.b64encode(hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()\n"
          "c.sendall(chr(13).join(['HTTP/1.1 101 Switching Protocols', chr(10) + 'Upgrade: websocket', chr(10) + 'Connection: Upgrade', chr(10) + 'Sec-WebSocket-Accept: ' + ok, chr(10), chr(10)]).encode())\n"
          "time.sleep(60)")
    monkeypatch.setattr(sb._DevTools, "attach", lambda self: self._ws.send("x" * 50_000_000))
    started = time.monotonic()
    with pytest.raises(sb.ShotError):
        sb.render(PAYLOAD, timeout=8.0)
    assert time.monotonic() - started < 40
    assert sb._lock.acquire(blocking=False)
    sb._lock.release()


def test_payload_carries_only_the_looks_of_the_user():
    prefs = {"theme": {"theme": "dark"}, "locale": {"locale": "de"}, "formation_style": {"style": {}, "entry": {}}, "formation_alarm": {"x": 1}, "entered_match": {"ratio": 1}}
    out = sb.payload_of("EURUSD", 5, {"tf": "H4"}, [{"t": []}], prefs)
    assert out == {"theme": "dark", "locale": "de", "formation_style": {"style": {}, "entry": {}}, "symbol": "EURUSD", "at": 5, "hit": {"tf": "H4"}, "pages": [{"t": []}]}
    assert sb.payload_of("X", 1, {}, [], None) == {"symbol": "X", "at": 1, "hit": {}, "pages": []}
    assert "theme" not in sb.payload_of("X", 1, {}, [], {"theme": "dark"})  # beklenmeyen biçim: sayfanın varsayılanı


def test_measure_draws_the_valid_formation_of_a_product(monkeypatch):
    hits = [{"form": "GAR", "tf": "H1", "candidate": {"verdict": "forming"}}, {"form": "BAT", "tf": "H4", "candidate": {"verdict": "valid"}}]

    class Service:
        def call(self, cmd, **fields):
            return {"requests": [{"tf": "H1", "from": 0, "to": 9}, {"tf": "H4", "from": 0, "to": 9}], "to": 9} if cmd == "plan" else {"hits": hits, "at": 8}

    seen = []
    monkeypatch.setattr(sb, "render", lambda payload: seen.append(payload) or (PNG, {"ms": 1}))
    rates = lambda account, symbol, tf, a, b, live, clean: {"t": [1], "tf": tf}  # noqa: E731
    out = sb.measure(Service(), rates, {"password": "x"}, "EURUSD", 9, 0, theme="dark")
    assert (out["form"], out["tf"], out["hits"], out["ms"]) == ("BAT", "H4", 2, 1) and base64.b64decode(out["image"]) == PNG
    assert seen == [{"theme": "dark", "symbol": "EURUSD", "at": 8, "hit": hits[1], "pages": [{"t": [1], "tf": "H4"}]}]
    hits.clear()
    with pytest.raises(sb.ShotError, match="no formation"):
        sb.measure(Service(), rates, {}, "EURUSD", 9, 0)
