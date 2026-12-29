# src/utils/shot_browser.py
"""FRM-92 (1229-A2.2): sunucudaki tarayıcıyla sayfa resmi çekmenin ölçümü (süre, bellek).

Telegram mesajına eklenecek formasyon grafiği, görünmeyen bir tarayıcıda açılan grafiğin ekran resmi olacak. Bu modül yalnız ölçer:
Telegram'a, taramaya ve ayarlara dokunmaz, yalnız yönetici ucu çağırır.

- Tarayıcı kurulmaz: Windows'un Edge'i, yoksa Chrome aranır. Açılan adres yalnız uygulamanın kendi adresidir (`APP_PUBLIC_URL`),
  anahtar ya da hesap bilgisi verilmez; profil geçici klasördedir ve silinir.
- Canlı botların yanında koşar: boş bellek `MIN_FREE_MB` altındaysa hiç başlamaz, tek seferde tek ölçüm, süre sınırı aşılırsa bütün
  süreç ağacı kapatılır, öncelik düşüktür.
- Hata metni ve dönen değerler dosya yolu ve adres taşımaz.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import psutil

MIN_FREE_MB = 1500
TIMEOUT_SEC = 40.0
SAMPLE_SEC = 0.1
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


def _memory_mb(procs: list[psutil.Process]) -> int:
    total = 0
    for p in procs:
        try:
            total += p.memory_info().rss
        except psutil.Error:
            continue
    return total // 2**20


def _kill(procs: list[psutil.Process]) -> None:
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
        with tempfile.TemporaryDirectory(prefix="chartfo-shot-", ignore_cleanup_errors=True) as folder:
            return _run(browser, url, Path(folder), timeout, free_before)
    finally:
        _lock.release()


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
    procs: list[psutil.Process] = []
    peak = count = 0
    free_low = free_before
    try:
        root = psutil.Process(child.pid)
        while child.poll() is None:
            procs = _tree(root) or procs
            peak, count = max(peak, _memory_mb(procs)), max(count, len(procs))
            free_low = min(free_low, free_memory_mb())
            if time.monotonic() - started > timeout:
                raise ShotError(f"time limit of {timeout:g} s exceeded")
            time.sleep(SAMPLE_SEC)
        ms = round((time.monotonic() - started) * 1000)
    except psutil.NoSuchProcess:
        ms = round((time.monotonic() - started) * 1000)
    finally:
        _kill(procs)
        if child.poll() is None:
            child.kill()
        child.wait(timeout=5)
    data = picture.read_bytes() if picture.is_file() else b""
    if not data.startswith(PNG_HEAD):
        raise ShotError("the browser made no picture")
    return {"ms": ms, "peak_mb": peak, "processes": count, "bytes": len(data), "free_mb_before": free_before, "free_mb_low": free_low}
