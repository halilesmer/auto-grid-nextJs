# src/utils/shot_browser.py
"""FRM-92 (1229-A2.2): sunucudaki tarayıcıyla sayfa resmi çekmenin ölçümü (süre, bellek).

Telegram mesajına eklenecek formasyon grafiği, görünmeyen bir tarayıcıda açılan grafiğin ekran resmi olacak. Bu modül yalnız ölçer:
Telegram'a, taramaya ve ayarlara dokunmaz, yalnız yönetici ucu çağırır.

- Tarayıcı kurulmaz: Windows'un Edge'i, yoksa Chrome aranır. Açılan adres yalnız uygulamanın kendi adresidir (`APP_PUBLIC_URL`),
  anahtar ya da hesap bilgisi verilmez; profil geçici klasördedir ve silinir.
- Canlı botların yanında koşar: boş bellek `MIN_FREE_MB` altındaysa hiç başlamaz, tek seferde tek ölçüm, süre sınırı aşılırsa bütün
  süreçler kapatılır, öncelik düşüktür. Başlatıcı işi başka bir sürece devredip çıkabilir: tarayıcı süreçleri ağaçtan ve komut
  satırındaki geçici profil klasöründen tanınır. Yarıda kalan bir ölçümün (worker yeniden başladı) artığı sonraki ölçümde kapatılır.
- Hata metni ve dönen değerler dosya yolu ve adres taşımaz.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Iterable
from pathlib import Path

import psutil

MIN_FREE_MB = 1500
TIMEOUT_SEC = 40.0
SAMPLE_SEC = 0.1
MARK_SCAN_SEC = 0.5  # bütün süreçlerin komut satırına bakmak pahalıdır
PROFILE_PREFIX = "chartfo-shot-"
WINDOW = "790,1150"  # tasarımdaki grafik genişliği
PNG_HEAD = b"\x89PNG\r\n\x1a\n"

_lock = threading.Lock()


class ShotError(Exception):
    """Ölçüm yapılamadı (tarayıcı, adres ya da bellek yok, süre aştı, resim çıkmadı)."""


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
        except (psutil.Error, OSError):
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


def measure(timeout: float = TIMEOUT_SEC) -> dict:
    """Uygulamanın açılış sayfasını görünmeyen tarayıcıda açar, resmini çeker ve atar. Dönen: süre, en yüksek bellek, resim boyu."""
    browser = find_browser()
    if browser is None:
        raise ShotError("no browser found")
    url = os.environ.get("APP_PUBLIC_URL", "").strip().rstrip("/")
    if not url.startswith(("https://", "http://")):
        raise ShotError("APP_PUBLIC_URL is not set")
    if not _lock.acquire(blocking=False):
        raise ShotError("a measurement is running")
    try:
        free_before = free_memory_mb()
        if free_before < MIN_FREE_MB:
            raise ShotError(f"not enough free memory: {free_before} MB, {MIN_FREE_MB} MB needed")
        _check_page(url)
        _kill(_marked(PROFILE_PREFIX))
        with tempfile.TemporaryDirectory(prefix=PROFILE_PREFIX, ignore_cleanup_errors=True) as folder:
            return _run(browser, url, Path(folder), timeout, free_before)
    except (OSError, subprocess.SubprocessError, psutil.Error) as exc:
        raise ShotError(f"measurement failed: {type(exc).__name__}") from None  # metinleri yol ve adres taşıyabilir
    finally:
        _lock.release()


def _is_picture(path: Path) -> bool:
    if not path.is_file():
        return False
    with path.open("rb") as f:
        return f.read(len(PNG_HEAD)) == PNG_HEAD


def _run(browser: str, url: str, folder: Path, timeout: float, free_before: int) -> dict:
    picture = folder / "shot.png"
    cmd = [browser, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--mute-audio",
           "--hide-scrollbars", "--force-device-scale-factor=2", f"--window-size={WINDOW}", f"--user-data-dir={folder / 'profile'}",
           f"--screenshot={picture}", url]
    flags = subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else 0  # type: ignore[attr-defined]
    started = time.monotonic()
    try:
        child = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
    except OSError as exc:
        raise ShotError(f"browser did not start: {type(exc).__name__}") from None
    seen: set[psutil.Process] = set()
    peak = count = 0
    free_low = free_before
    next_scan = 0.0
    marked: list[psutil.Process] = []
    try:
        root = psutil.Process(child.pid)
        while True:
            now = time.monotonic()
            running = child.poll() is None
            if not running or now >= next_scan:
                marked = _marked(folder.name)
                next_scan = now + MARK_SCAN_SEC
            current = {*_tree(root), *marked}
            seen |= current
            peak, count = max(peak, _memory_mb(current)), max(count, len(current))
            free_low = min(free_low, free_memory_mb())
            if not running and (not marked or _is_picture(picture)):
                break
            if now - started > timeout:
                raise ShotError(f"time limit of {timeout:g} s exceeded")
            time.sleep(SAMPLE_SEC)
    finally:
        _kill({*seen, *_marked(folder.name)})
        if child.poll() is None:
            child.kill()
        child.wait(timeout=5)
    ms = round((now - started) * 1000)
    if not _is_picture(picture):
        raise ShotError("the browser made no picture")
    return {"ms": ms, "peak_mb": peak, "processes": count, "bytes": picture.stat().st_size, "free_mb_before": free_before, "free_mb_low": free_low}
