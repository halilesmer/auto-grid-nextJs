# src/utils/scan_service.py
"""Tarama servisi (FRM-80, plan 1219-A1): formasyon taramasını çalıştıran Deno alt süreci.

Servis, tarayıcının çalıştırdığı aynı TypeScript dosyalarını (frontend_nextjs/src/lib/formation) çalıştırır:
`frontend_nextjs/scan-service/main.ts`. Protokol: stdin'den satır başına bir JSON iş, stdout'a satır başına bir
JSON yanıt (`{id, ok, ...}`); yığın izi yalnız stderr'e gider (burada son satırlar tutulur).

Model:
- Servis tembel başlar (ilk işte). `deno` ikilisi pip paketinden gelir (`deno` paketi); yeri `find_deno()` ile bulunur.
- Deno'ya yalnız `--allow-read=<frontend_nextjs>` verilir: ağ, yazma, ortam izni yok. `DENO_DIR` = data/deno.
- Tek seferde tek iş (kilit). İş başına süre sınırı: aşan iş servisi öldürür, bir sonraki iş yeniden başlatır.
- Çöken servis bir sonraki işte yeniden başlar; 30 dk'da en çok 5 yeniden başlatma, sonra "error" durumu
  (pencere dolunca kendiliğinden düzelir). Deno bulunamazsa "unavailable": worker'ın geri kalanı etkilenmez.
- Worker ölünce stdin kapanır, servis EOF ile çıkar (yetim süreç kalmaz).
Arayüz yok, zamanlayıcı yok, alarm yok: Faz 0 yalnız altyapı ve ölçüm.
"""
from __future__ import annotations

import atexit
import json
import os
import queue
import shutil
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path

from src.utils.paths import DATA_DIR, PROJECT_ROOT
from src.utils.worker_obs import obs_log

EXPECTED_VERSION = 1  # scan-service/main.ts SERVICE_VERSION
MAX_RESTARTS = 5
RESTART_WINDOW_SEC = 1800
START_TIMEOUT_SEC = 60  # ilk başlatma: Deno TypeScript'i derler (soğuk önbellek)
JOB_TIMEOUT_SEC = {"ping": 20.0, "plan": 20.0, "scan": 120.0, "prepare": 20.0, "evaluate": 60.0, "format": 20.0}
MAX_BARS_PER_READ = 100_000  # tarayıcıdaki MAX_CHART_BARS
RECENT_JOBS = 20

FRONTEND_DIR = Path(PROJECT_ROOT).parent / "frontend_nextjs"


class ScanServiceError(Exception):
    """Servis işi yapamadı (kullanılamıyor, hata durumunda, süre aştı, hata yanıtı)."""


def find_deno() -> str | None:
    """`deno` ikilisinin yolu. Sıra: pip paketinin API'si (`deno.find_deno_bin()`), `sys.executable` klasörü
    (Windows `Scripts\\deno.exe`, POSIX `bin/deno`), en son PATH."""
    try:
        from deno import find_deno_bin  # type: ignore

        found = find_deno_bin()
        if found and os.path.isfile(found):
            return found
    except Exception:  # paket yok ya da ikili yerinde değil
        pass
    exe = "deno.exe" if os.name == "nt" else "deno"
    beside = Path(sys.executable).resolve().parent / exe
    if beside.is_file():
        return str(beside)
    return shutil.which("deno")


class ScanService:
    def __init__(self, deno_path: str | None = None, frontend_dir: Path | None = None, deno_dir: str | None = None,
                 timeouts: dict[str, float] | None = None):
        self._deno_arg = deno_path
        self._frontend = Path(frontend_dir or FRONTEND_DIR).resolve()
        self._deno_dir = deno_dir or os.path.join(DATA_DIR, "deno")
        self._timeouts = {**JOB_TIMEOUT_SEC, **(timeouts or {})}
        self._lock = threading.Lock()  # tek seferde tek iş
        self._proc: subprocess.Popen | None = None
        self._out: queue.Queue = queue.Queue()
        self._stderr: deque[str] = deque(maxlen=30)
        self._next_id = 0
        self._restart_times: deque[float] = deque()
        self._restart_total = 0
        self._started_once = False
        self._deno_path: str | None = None
        self._deno_version: str | None = None
        self._jobs: deque[dict] = deque(maxlen=RECENT_JOBS)
        self._last_error: str | None = None

    # ------------------------------------------------------------------ durum
    def _find(self) -> str | None:
        return self._deno_arg or find_deno()

    def status(self) -> dict:
        deno = self._deno_path or self._find()
        proc = self._proc
        running = proc is not None and proc.poll() is None
        recent = self._recent_restarts()
        if deno is None:
            state = "unavailable"
        elif recent >= MAX_RESTARTS and not running:
            state = "error"
        elif running:
            state = "ready"
        else:
            state = "idle"  # tembel: ilk işte başlar
        return {
            "state": state,
            "deno_found": deno is not None,
            "deno_version": self._deno_version,
            "service_version": EXPECTED_VERSION if self._deno_version else None,
            "restarts": self._restart_total,
            "restarts_in_window": recent,
            "last_error": self._last_error,
            "recent_jobs": list(self._jobs),
        }

    def _recent_restarts(self) -> int:
        cutoff = time.monotonic() - RESTART_WINDOW_SEC
        while self._restart_times and self._restart_times[0] < cutoff:
            self._restart_times.popleft()
        return len(self._restart_times)

    # ------------------------------------------------------------------ süreç
    def _drain(self, pipe, sink):
        for raw in iter(pipe.readline, b""):
            sink(raw.decode("utf-8", errors="replace").rstrip("\r\n"))

    def _spawn(self) -> None:
        deno = self._find()
        if deno is None:
            self._last_error = "deno binary not found (pip install deno)"
            raise ScanServiceError("unavailable: deno binary not found")
        self._deno_path = deno
        main_ts = self._frontend / "scan-service" / "main.ts"
        config = self._frontend / "scan-service" / "deno.json"
        if not main_ts.is_file():
            self._last_error = "scan-service/main.ts missing"
            raise ScanServiceError("unavailable: scan-service/main.ts missing")
        os.makedirs(self._deno_dir, exist_ok=True)
        env = dict(os.environ)
        env["DENO_DIR"] = self._deno_dir
        env["DENO_NO_UPDATE_CHECK"] = "1"
        cmd = [deno, "run", "--quiet", "--no-prompt", "--no-lock", "--config", str(config), f"--allow-read={self._frontend}", str(main_ts)]
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        self._out = queue.Queue()
        self._stderr.clear()
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, creationflags=flags, cwd=str(self._frontend))
        self._proc = proc
        q = self._out
        threading.Thread(target=self._drain, args=(proc.stdout, q.put), daemon=True).start()
        threading.Thread(target=self._drain, args=(proc.stderr, self._stderr.append), daemon=True).start()
        threading.Thread(target=lambda: (proc.wait(), q.put(None)), daemon=True).start()  # süreç bitti işareti

    def _kill(self) -> None:
        proc, self._proc = self._proc, None
        if proc is None:
            return
        try:
            if proc.stdin:
                proc.stdin.close()
        except Exception:
            pass
        if proc.poll() is None:
            proc.kill()
        try:
            proc.wait(timeout=5)
        except Exception:
            pass

    def _ensure(self) -> None:
        if self._proc is not None and self._proc.poll() is None:
            return
        if self._recent_restarts() >= MAX_RESTARTS:
            self._last_error = f"{MAX_RESTARTS} restarts in {RESTART_WINDOW_SEC // 60} min"
            raise ScanServiceError(f"error: {self._last_error}")
        if self._started_once:
            self._restart_times.append(time.monotonic())
            self._restart_total += 1
        self._started_once = True
        self._spawn()
        # ilk iş: sürüm denetimi
        answer = self._exchange({"cmd": "ping"}, START_TIMEOUT_SEC)
        if answer.get("version") != EXPECTED_VERSION:
            self._kill()
            self._last_error = f"service version {answer.get('version')} != {EXPECTED_VERSION}"
            raise ScanServiceError(f"error: {self._last_error}")
        self._deno_version = str(answer.get("deno"))
        obs_log.info("[scan-service] started, deno %s", self._deno_version)

    def _exchange(self, job: dict, timeout: float) -> dict:
        proc = self._proc
        assert proc is not None and proc.stdin is not None
        self._next_id += 1
        job = {**job, "id": self._next_id}
        deadline = time.monotonic() + timeout
        try:
            proc.stdin.write((json.dumps(job) + "\n").encode("utf-8"))
            proc.stdin.flush()
        except OSError as exc:
            self._kill()
            self._last_error = f"write failed: {exc}"
            raise ScanServiceError(self._last_error)
        while True:
            left = deadline - time.monotonic()
            try:
                line = self._out.get(timeout=max(left, 0.001))
            except queue.Empty:
                self._kill()
                self._last_error = f"timeout after {timeout:.0f}s ({job['cmd']})"
                raise ScanServiceError(self._last_error)
            if line is None:  # süreç çıktı
                tail = " | ".join(list(self._stderr)[-3:])
                self._proc = None
                self._last_error = f"service exited ({tail})"
                raise ScanServiceError(self._last_error)
            try:
                answer = json.loads(line)
            except ValueError:
                continue  # JSON olmayan satır: yok say
            if answer.get("id") != job["id"] and not (answer.get("id") is None and not answer.get("ok")):
                continue  # eski yanıt
            if not answer.get("ok"):
                raise ScanServiceError(str(answer.get("error") or "job failed"))
            return answer

    # ------------------------------------------------------------------ iş
    def call(self, cmd: str, **fields) -> dict:
        """Bir işi çalıştırır (engelleyici; async uçlarda `asyncio.to_thread` ile). Hata: ScanServiceError."""
        job = {"cmd": cmd, **fields}
        with self._lock:
            started = time.monotonic()
            ok = False
            try:
                self._ensure()
                answer = self._exchange(job, self._timeouts.get(cmd, 60.0))
                ok = True
                return answer
            except ScanServiceError as exc:
                self._last_error = self._last_error or str(exc)
                raise
            finally:
                self._jobs.append({"cmd": cmd, "ms": round((time.monotonic() - started) * 1000), "ok": ok, "at": int(time.time())})

    def close(self) -> None:
        with self._lock:
            self._kill()


_service: ScanService | None = None
_service_lock = threading.Lock()


def get_service() -> ScanService:
    global _service
    with _service_lock:
        if _service is None:
            _service = ScanService()
            atexit.register(_service.close)
        return _service


# ---------------------------------------------------------------------- ölçüm
def read_pages(get_rates, account: dict, symbol: str, timeframe: str, a: int, b: int) -> list[dict]:
    """`market_sync.get_rates` sayfalarını `next_from` ile toplar (tarayıcıdaki `loadAll` ile aynı döngü)."""
    pages: list[dict] = []
    start = a
    while start < b:
        page = get_rates(account, symbol, timeframe, start, b, False, clean=True)
        pages.append({k: v for k, v in page.items() if k != "v"})  # hacim taramada yok
        count = sum(len(p["t"]) for p in pages)
        nxt = page.get("next_from")
        if nxt is None or nxt <= start or count >= MAX_BARS_PER_READ:
            break
        start = nxt
    return pages


def measure(service: ScanService, get_rates, account: dict, symbol: str, server_now: float, offset_sec: int, trend: dict | None = None, rules: dict | None = None) -> dict:
    """Okuma + `plan` + `scan` süreleri (alarm ve yazma yok)."""
    plan = service.call("plan", symbol=symbol, serverNow=server_now, offsetSec=offset_sec)
    t0 = time.monotonic()
    pages = {r["tf"]: read_pages(get_rates, account, symbol, r["tf"], r["from"], r["to"]) for r in plan["requests"]}
    read_ms = round((time.monotonic() - t0) * 1000)
    t1 = time.monotonic()
    fields = {"symbol": symbol, "to": plan["to"], "pages": pages}  # trend yoksa servis grafiğin varsayılanını kullanır
    if trend is not None:
        fields["trend"] = trend
    if rules is not None:
        fields["rules"] = rules
    out = service.call("scan", **fields)
    return {
        "read_ms": read_ms,
        "scan_ms": out["ms"],
        "round_trip_ms": round((time.monotonic() - t1) * 1000),
        "hits": len(out["hits"]),
        "gap": out["gap"],
        "bars": {tf: sum(len(p["t"]) for p in ps) for tf, ps in pages.items()},
    }
