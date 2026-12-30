# src/utils/shot_browser.py
"""FRM-92, FRM-93 (1229-A2.2): formasyon grafiğinin resmi. Sunucudaki tarayıcı uygulamanın `/shot` sayfasını görünmeden açar, mumları ve
formasyonu sayfaya verir ve grafiğin ekran resmini alır (`render`).

- Tarayıcı kurulmaz: Windows'un Edge'i, yoksa Chrome aranır. Açılan adres yalnız uygulamanın kendi adresidir (`APP_PUBLIC_URL` + `/shot`),
  anahtar ya da hesap bilgisi verilmez; profil geçici klasördedir ve silinir. Tarayıcı, yalnız bu makinede dinleyen rastgele bir kapıdan
  (DevTools) sürülür; kapıyı tarayıcı seçer ve profil klasörüne yazar.
- Canlı botların yanında koşar: boş bellek `MIN_FREE_MB` altındaysa hiç başlamaz, tek seferde tek tarayıcı, süre sınırı aşılırsa bütün
  süreçler kapatılır, öncelik düşüktür. Başlatıcı işi başka bir sürece devredip çıkabilir: tarayıcı süreçleri ağaçtan ve komut
  satırındaki geçici profil klasöründen tanınır. Yarıda kalan bir resmin (worker yeniden başladı) artığı sonrakinde kapatılır.
- Hata metni ve dönen değerler dosya yolu ve adres taşımaz.
"""
from __future__ import annotations

import base64
import binascii
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Iterable
from pathlib import Path

import psutil
from websockets.exceptions import WebSocketException
from websockets.sync.client import ClientConnection, connect

MIN_FREE_MB = 1500
TIMEOUT_SEC = 40.0
SAMPLE_SEC = 0.1
MARK_SCAN_SEC = 0.5  # bütün süreçlerin komut satırına bakmak pahalıdır
PROFILE_PREFIX = "chartfo-shot-"
PAGE = "/shot"
VIEW = {"width": 800, "height": 520, "deviceScaleFactor": 2, "mobile": False}  # sayfadaki resim 738 × 503 (shotPage.ts, SHOT_SIZE)
MAX_ANSWER = 32 * 2**20
POLL_SEC = 0.05
GRACE_SEC = 2.0  # süre dolunca önce olağan yol kapatır
PNG_HEAD = b"\x89PNG\r\n\x1a\n"

_lock = threading.Lock()


class ShotError(Exception):
    """Resim yapılamadı (tarayıcı, adres ya da bellek yok, süre aştı, sayfa resim vermedi)."""


class ShotBusy(ShotError):
    """Başka bir resim sürüyor: tarayıcıda sorun yok."""


def find_browser() -> str | None:
    if os.name == "nt":
        roots = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
        for rel in (("Microsoft", "Edge", "Application", "msedge.exe"), ("Google", "Chrome", "Application", "chrome.exe")):
            for root in roots:
                if root and (path := Path(root, *rel)).is_file():
                    return str(path)
        return None
    return next((p for n in ("microsoft-edge", "google-chrome", "chromium") if (p := shutil.which(n))), None)


def free_memory_mb() -> int:
    return psutil.virtual_memory().available // 2**20


def status() -> dict:
    browser = find_browser()
    return {
        "browser": Path(browser).name if browser else None,
        "total_mb": psutil.virtual_memory().total // 2**20,
        "free_mb": free_memory_mb(),
        "min_free_mb": MIN_FREE_MB,
        "cpus": psutil.cpu_count() or 1,
    }


def _tree(proc: psutil.Process) -> list[psutil.Process]:
    try:
        return [proc, *proc.children(recursive=True)]
    except psutil.Error:
        return []


def _marked(mark: str) -> list[psutil.Process]:
    """Profil parametresi (`--user-data-dir`) geçici klasörü gösteren süreçler; adın başka yerde geçmesi sayılmaz (kabuk, düzenleyici)."""
    found = []
    for p in psutil.process_iter():
        try:
            if p.pid != os.getpid() and any(arg.startswith("--user-data-dir=") and mark in arg for arg in p.cmdline()) and p.status() != psutil.STATUS_ZOMBIE:
                found.append(p)
        except (psutil.Error, OSError, SystemError):  # psutil (macOS): kapanmakta olan süreç
            continue
    return found


def _check_page(url: str) -> None:
    """Hata sayfasının resmi de geçerli bir PNG'dir: sayfa yanıt vermiyorsa ölçüm yanıltır."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=10):  # noqa: S310 (adres ortam değişkeninden)
            return
    except urllib.error.HTTPError as exc:
        raise ShotError(f"the app page did not answer: status {exc.code}") from None
    except (OSError, ValueError) as exc:
        raise ShotError(f"the app page did not answer: {type(exc).__name__}") from None


def _memory_mb(procs: Iterable[psutil.Process]) -> int:
    total = 0
    for p in procs:
        try:
            total += p.memory_info().rss
        except psutil.Error:
            continue
    return total // 2**20


def _kill(procs: Iterable[psutil.Process]) -> None:
    procs = list(procs)
    for p in procs:
        try:
            p.kill()
        except psutil.Error:
            continue
    psutil.wait_procs(procs, timeout=5)


def _clear_leftovers() -> None:
    """Yarıda kalan resmin (worker yeniden başladı) tarayıcısı ve klasörü. Yalnız `_lock` tutulurken: o sırada çalışan resim yoktur."""
    root = Path(tempfile.gettempdir())
    _kill(_marked(str(root / PROFILE_PREFIX)))
    for folder in root.glob(f"{PROFILE_PREFIX}*"):
        shutil.rmtree(folder, ignore_errors=True)


def clean_up() -> None:
    """Worker açılışı: önceki çalışmanın artığı kalmasın. Bir resim sürüyorsa iş onundur."""
    if not _lock.acquire(blocking=False):
        return
    try:
        _clear_leftovers()
    except (OSError, psutil.Error):
        pass
    finally:
        _lock.release()


class _Browser:
    """Çalışan tarayıcı: süreçlerini ve belleği izler, kapanışta hepsini kapatır."""

    def __init__(self, browser: str, folder: Path, deadline: float) -> None:
        self.folder, self.deadline = folder, deadline
        self.free_before = self.free_low = free_memory_mb()
        self.peak = self.count = 0
        self._seen: set[psutil.Process] = set()
        self._stop = threading.Event()
        cmd = [browser, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--mute-audio",
               "--hide-scrollbars", "--disable-background-networking", "--disable-sync", f"--user-data-dir={folder / 'profile'}",
               "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "about:blank"]
        flags = subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else 0  # type: ignore[attr-defined]
        try:
            self._child = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
        except OSError as exc:
            raise ShotError(f"browser did not start: {type(exc).__name__}") from None
        self._watcher = threading.Thread(target=self._watch, name="shot-browser-watch", daemon=True)
        self._watcher.start()

    def _watch(self) -> None:
        marked: list[psutil.Process] = []
        next_scan = 0.0
        while not self._stop.is_set():
            now = time.monotonic()
            if now >= next_scan:
                marked = _marked(self.folder.name)
                next_scan = now + MARK_SCAN_SEC
            try:
                current = {*_tree(psutil.Process(self._child.pid)), *marked}
            except psutil.Error:
                current = set(marked)
            self._sample(current)
            if now > self.deadline + GRACE_SEC:
                _kill(current)  # takılan tarayıcı soketi okumazsa gönderme `left()`e hiç dönmez: bağlantı böyle kopar
            self._stop.wait(SAMPLE_SEC)

    def _sample(self, current: set[psutil.Process]) -> None:
        self._seen |= current
        self.peak, self.count = max(self.peak, _memory_mb(current)), max(self.count, len(current))
        self.free_low = min(self.free_low, free_memory_mb())

    def left(self) -> float:
        rest = self.deadline - time.monotonic()
        if rest <= 0:
            raise ShotError("time limit exceeded")
        return rest

    def gone(self) -> bool:
        return self._child.poll() is not None and not _marked(self.folder.name)

    def endpoint(self) -> tuple[int, str]:
        """Kapı ve yol: tarayıcı ikisini `DevToolsActivePort` dosyasına yazar."""
        file = self.folder / "profile" / "DevToolsActivePort"
        while True:
            try:
                lines = file.read_text(encoding="utf-8").splitlines()
            except OSError:
                lines = []
            if len(lines) >= 2 and lines[0].isdigit() and lines[1].startswith("/devtools/"):
                return int(lines[0]), lines[1]
            if self.gone():
                raise ShotError("the browser stopped")
            self.left()
            time.sleep(POLL_SEC)

    def close(self) -> None:
        self._stop.set()
        self._watcher.join(timeout=5)
        try:
            last = _tree(psutil.Process(self._child.pid))  # son örnekten sonra açılan alt süreçler
        except psutil.Error:
            last = []
        self._sample({*last, *_marked(self.folder.name)})  # kısa resimde izleyicinin tek örneği açılış anına denk gelebilir
        _kill(self._seen)
        if self._child.poll() is None:
            self._child.kill()
        self._child.wait(timeout=5)


class _DevTools:
    """Bir sekmeye gönderilen DevTools komutları (sırayla; olaylar okunup atılır)."""

    def __init__(self, ws: ClientConnection, browser: _Browser) -> None:
        self._ws, self._browser, self._id, self._session = ws, browser, 0, None

    def call(self, method: str, **params) -> dict:
        self._id += 1
        job = {"id": self._id, "method": method, "params": params}
        if self._session:
            job["sessionId"] = self._session
        self._ws.send(json.dumps(job))
        while True:
            try:
                answer = json.loads(self._ws.recv(timeout=self._browser.left()))
            except TimeoutError:
                raise ShotError("time limit exceeded") from None
            if answer.get("id") == self._id:
                if "error" in answer:
                    raise ShotError(f"browser refused {method}")
                return answer.get("result") or {}

    def attach(self) -> None:
        target = self.call("Target.createTarget", url="about:blank")["targetId"]
        self._session = self.call("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]

    def evaluate(self, expression: str) -> object:
        out = self.call("Runtime.evaluate", expression=expression, awaitPromise=True, returnByValue=True)
        if out.get("exceptionDetails"):
            raise ShotError("the page reported an error")
        return (out.get("result") or {}).get("value")


def _take(browser: _Browser, url: str, payload: dict) -> bytes:
    port, path = browser.endpoint()
    sock = socket.create_connection(("127.0.0.1", port), timeout=min(10.0, browser.left()))
    sock.settimeout(None)
    with connect(f"ws://127.0.0.1:{port}{path}", sock=sock, compression=None, max_size=MAX_ANSWER, open_timeout=min(10.0, browser.left()), close_timeout=1) as ws:
        tab = _DevTools(ws, browser)
        tab.attach()
        tab.call("Emulation.setDeviceMetricsOverride", **VIEW)
        if tab.call("Page.navigate", url=url).get("errorText"):
            raise ShotError("the app page did not load")
        while tab.evaluate("typeof window.chartfoShot") != "function":
            browser.left()
            time.sleep(POLL_SEC)
        result = tab.evaluate(f"window.chartfoShot({json.dumps(payload)})")
        clip = result.get("clip") if isinstance(result, dict) and result.get("ok") is True else None
        if not isinstance(clip, dict):
            raise ShotError("the page made no picture")
        data = tab.call("Page.captureScreenshot", format="png", clip={**{k: clip[k] for k in ("x", "y", "width", "height")}, "scale": 1})
        picture = base64.b64decode(data.get("data") or "", validate=True)
        if not picture.startswith(PNG_HEAD):
            raise ShotError("the page made no picture")
        return picture


def render(payload: dict, timeout: float = TIMEOUT_SEC, wait: float = 0.0) -> tuple[bytes, dict]:
    """Formasyonun resmi (PNG) ve ölçüsü. `payload`: `ShotInput` (frontend_nextjs/src/lib/formation/shotPage.ts). `wait`: başka bir resim
    sürüyorsa en çok bu kadar beklenir. Her sorun `ShotError`dur."""
    browser = find_browser()
    if browser is None:
        raise ShotError("no browser found")
    base = os.environ.get("APP_PUBLIC_URL", "").strip().rstrip("/")
    if not base.startswith(("https://", "http://")):
        raise ShotError("APP_PUBLIC_URL is not set")
    if not (_lock.acquire(timeout=wait) if wait > 0 else _lock.acquire(blocking=False)):
        raise ShotBusy("another picture is running")
    try:
        _clear_leftovers()  # bellek ölçümünden önce: kalan tarayıcı belleği sınırın altında tutabilir
        free = free_memory_mb()
        if free < MIN_FREE_MB:
            raise ShotError(f"not enough free memory: {free} MB, {MIN_FREE_MB} MB needed")
        started = time.monotonic()
        _check_page(base + PAGE)
        with tempfile.TemporaryDirectory(prefix=PROFILE_PREFIX, ignore_cleanup_errors=True) as folder:
            running = _Browser(browser, Path(folder), started + timeout)
            try:
                picture = _take(running, base + PAGE, payload)
                ms = round((time.monotonic() - started) * 1000)
            finally:
                running.close()
        return picture, {"ms": ms, "peak_mb": running.peak, "processes": running.count, "bytes": len(picture),
                         "free_mb_before": running.free_before, "free_mb_low": running.free_low}
    except (OSError, ValueError, KeyError, binascii.Error, WebSocketException, subprocess.SubprocessError, psutil.Error) as exc:
        raise ShotError(f"picture failed: {type(exc).__name__}") from None  # metinleri yol ve adres taşıyabilir
    finally:
        _lock.release()


def payload_of(symbol: str, at: int, hit: dict, pages: list[dict], prefs: dict | None = None) -> dict:
    """`ShotInput`: taramanın verdiği formasyon ve aynı mumlar; kullanıcının ayarlarından yalnız görünüm (hesap ve kullanıcı yok)."""
    looks = {k: v for k, v in (prefs or {}).items() if k in ("theme", "locale", "formation_style") and isinstance(v, dict)}
    looks.update({k: looks[k].get(k) for k in ("theme", "locale") if k in looks})  # `{"theme": "dark"}` diye saklanır
    return {**looks, "symbol": symbol, "at": at, "hit": hit, "pages": pages}


def measure(service, get_rates, account: dict, symbol: str, server_now: float, offset_sec: int, theme: str = "light") -> dict:
    """FRM-92: bir ürünün mumlarını okur, tarar ve ilk formasyonunun resmini çeker; süreler, bellek ve resmin kendisi döner. Telegram'a ve
    alarma dokunmaz."""
    from src.utils.scan_service import read_pages

    plan = service.call("plan", symbol=symbol, serverNow=server_now, offsetSec=offset_sec)
    pages = {r["tf"]: read_pages(get_rates, account, symbol, r["tf"], r["from"], r["to"]) for r in plan["requests"]}
    out = service.call("scan", symbol=symbol, to=plan["to"], pages=pages)
    if not out["hits"]:
        raise ShotError("no formation for this product now")
    hit = next((h for h in out["hits"] if h["candidate"].get("verdict") == "valid"), out["hits"][0])
    picture, info = render(payload_of(symbol, out["at"], hit, pages[hit["tf"]], {"theme": {"theme": theme}}))
    return {**info, "form": hit["form"], "tf": hit["tf"], "hits": len(out["hits"]), "image": base64.b64encode(picture).decode("ascii")}
