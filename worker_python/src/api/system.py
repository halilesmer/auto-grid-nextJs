from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from src.api.auth import Principal, get_principal, redact_api_key, require_admin
import hashlib
import sys
import os
import asyncio
import time
from collections import deque
from typing import Literal
import psutil
from src.api.helpers import _load_accounts
from src.utils import auto_updater
from src.utils.bot_manager import _current_version, is_bot_running
from src.utils.paths import get_worker_console_log_path
from src.utils.self_updater import (
    RESTART_DELAY_SEC,
    SUPERVISED_ENV,
    check_for_updates,
    execute_git_pull,
    lock_updates_for_restart,
    schedule_restart,
    unlock_updates_after,
)

router = APIRouter(tags=["System"])


def find_mt5_terminals() -> list[str]:
    """Kurulu MT5 terminalleri (terminal64.exe yolları, "/" ayraçlı); Windows dışında boş."""
    if sys.platform != "win32":
        return []

    base_dirs = [
        os.environ.get("ProgramFiles", "C:\\Program Files"),
        os.environ.get("ProgramFiles(x86)", "C:\\Program Files (x86)"),
        "C:\\",
    ]
    found_paths: list[str] = []
    for base in base_dirs:
        if not os.path.exists(base):
            continue
        try:
            for folder_name in os.listdir(base):
                if "metatrader" in folder_name.lower() or "mt5" in folder_name.lower():
                    exe_path = os.path.join(base, folder_name, "terminal64.exe")
                    normalized = exe_path.replace("\\", "/")
                    if os.path.exists(exe_path) and normalized not in found_paths:
                        found_paths.append(normalized)
        except PermissionError:
            pass
    return found_paths


# Taranan klasörler (find_mt5_terminals) → ada eklenen ek: aynı klasör adı iki yerde varsa adlar ayrı kalır
_TERMINAL_PARENTS = {"c:/program files": "", "c:/program files (x86)": " (x86)", "c:": " (C:)"}


def terminal_name(path: str) -> str:
    """Yönetici olmayanlara yol yerine gösterilen ve hesap formundan geri gelen ad (SYS-04).

    Yalnız yoldan türer: kurulum listesi değişse de aynı kalır. Taranan yerlerin dışındaki yolun (yalnız yönetici
    girebilir) klasör adı Windows kullanıcı adı olabilir: onun yerine kısa özet gösterilir.
    """
    path = path.strip().replace("\\", "/")
    if not path:
        return ""
    parent, _, folder = path.rpartition("/")[0].rpartition("/")
    suffix = _TERMINAL_PARENTS.get(parent.lower())
    if folder and suffix is not None:
        return folder + suffix
    return f"MT5 #{hashlib.sha256(path.lower().encode('utf-8')).hexdigest()[:8]}"


@router.get("/system/scan-mt5")
async def scan_mt5_paths(principal: Principal = Depends(get_principal)):
    """Hesap formunun seçenekleri. Kullanıcı da hesap ekler (ACC-15), ama tam yolu yalnız yönetici görür."""
    paths = await asyncio.to_thread(find_mt5_terminals)
    if not principal.is_admin:
        paths = [terminal_name(p) for p in paths]
    return {"paths": paths, "platform": sys.platform}


@router.get("/system/platform", dependencies=[Depends(get_principal)])
async def get_platform_info():
    return {
        "platform": sys.platform,
        "is_windows": sys.platform == "win32",
    }


@router.get("/system/update/check", dependencies=[Depends(require_admin)])
async def check_update(branch: str = Query("main", description="Git branch")):
    try:
        success, data = await asyncio.to_thread(check_for_updates, branch=branch)
        if not success:
            # 200 dönerse arayüz hatayı "güncel" sanır (1227-A3.62)
            raise HTTPException(status_code=503, detail=str(data))
        has_update, local_ver, remote_ver = data
        return {
            "has_update": has_update,
            "local_ver": local_ver,
            "remote_ver": remote_ver,
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/system/update", dependencies=[Depends(require_admin)])
async def run_update(branch: str = Query("main", description="Git branch")):
    success, message = await asyncio.to_thread(execute_git_pull, branch=branch)
    if not success:
        raise HTTPException(status_code=500, detail=message)
    # Yeni kod ancak yeniden başlatınca yüklenir (watchdog .bat altında otomatik)
    restarting = schedule_restart()
    return {"status": "success", "message": message, "restarting": restarting}


@router.get("/system/worker/status", dependencies=[Depends(require_admin)])
async def worker_status():
    """VPS-Seite (online): Sürüm, çalışma süresi, watchdog altında mı, çalışan bot sayısı, otomatik güncelleme."""
    uptime = None
    try:
        uptime = int(time.time() - psutil.Process().create_time())
    except Exception:
        pass
    accounts = _load_accounts()
    running = sum(1 for a in accounts if is_bot_running(a.get("id", "")))
    return {
        "version": _current_version(),
        "uptime_sec": uptime,
        "supervised": os.environ.get(SUPERVISED_ENV) == "1",
        "bots_running": running,
        "bots_total": len(accounts),
        "auto_update": auto_updater.status(),
    }


@router.post("/system/restart", dependencies=[Depends(require_admin)])
async def restart_worker():
    """Worker'ı yeniden başlatır (watchdog .bat 3 sn içinde açar); botlar ayrı süreç, çalışmaya devam eder."""
    # Kilit çıkışa kadar tutulur: çekme yarıdayken süreç kapanmaz, arada yenisi de başlamaz
    if not lock_updates_for_restart():
        raise HTTPException(status_code=409, detail="Güncelleme sürüyor; bitince yeniden deneyin.")
    restarting = schedule_restart()
    unlock_updates_after(RESTART_DELAY_SEC - 0.1 if restarting else 0)
    if not restarting:
        raise HTTPException(
            status_code=409,
            detail="Worker run_uvicorn_watchdog.bat altında çalışmıyor - otomatik yeniden başlatma yok, VPS'te start.bat ile elle başlatın.",
        )
    return {"status": "success", "restarting": True}


@router.get("/system/worker/log", dependencies=[Depends(require_admin)])
async def worker_log(lines: int = Query(300, ge=10, le=2000)):
    """logs/worker_console.log'un son satırları (Mac'teki SSH yolunun online karşılığı)."""
    path = get_worker_console_log_path()
    if not os.path.exists(path):
        return {"lines": []}

    def _tail() -> list[str]:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return [redact_api_key(ln.rstrip("\r\n")) for ln in deque(f, maxlen=lines)]

    return {"lines": await asyncio.to_thread(_tail)}


@router.get("/system/scan-service", dependencies=[Depends(require_admin)])
async def scan_service_status():
    """FRM-80: Tarama servisi (Deno alt süreci): durum, Deno sürümü, yeniden başlatma sayısı, son işlerin süreleri."""
    from src.utils.scan_service import get_service

    return await asyncio.to_thread(get_service().status)


@router.get("/system/formation-alarm", dependencies=[Depends(require_admin)])
async def formation_alarm_status():
    """FRM-81: Worker'daki formasyon alarmı taraması: açık mı, kullanıcı başına ürün sayısı, son tur süresi, atlananlar,
    kesinti durumu (hesap kısaltılmış kimlikle), son bildirimler."""
    from src.utils import formation_alarm

    return await asyncio.to_thread(formation_alarm.status)


class ScanMeasureBody(BaseModel):
    account_id: str
    symbol: str


@router.post("/system/scan-service/measure", dependencies=[Depends(require_admin)])
async def scan_service_measure(body: ScanMeasureBody):
    """FRM-80: Bir ürün için mumları okur ve serviste tarar; süreleri döner. Alarm ve yazma yok (salt ölçüm)."""
    from src.utils.scan_service import measure

    return await _measure(body, measure)


async def _measure(body: ScanMeasureBody, step):
    """Hesabı ve saati çözer, `step(servis, get_rates, hesap, ürün, saat, fark)` ölçümünü koşar; hataları HTTP koduna çevirir."""
    import time as _time

    from src.api.market import _account_or_404, _clock_now
    from src.utils import market_db, market_sync, mt5_market, shot_browser
    from src.utils.scan_service import ScanServiceError, get_service

    symbol = body.symbol.strip()
    if not symbol:
        raise HTTPException(status_code=400, detail="Sembol boş")
    account = _account_or_404(body.account_id)
    server_now, offset = _clock_now(body.account_id, str(account.get("server") or ""))
    if server_now is None or offset is None:
        server_now, offset = _time.time(), 0
    try:
        return await asyncio.to_thread(step, get_service(), market_sync.get_rates, account, symbol, server_now, offset)
    except market_db.MarketDbUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except mt5_market.MarketDataError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    except (ScanServiceError, shot_browser.ShotError) as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.get("/system/shot-browser", dependencies=[Depends(require_admin)])
async def shot_browser_status():
    """FRM-92: Sunucuda ekran resmi için tarayıcı var mı, toplam ve boş bellek (yol yok, yalnız program adı)."""
    from src.utils import shot_browser

    return await asyncio.to_thread(shot_browser.status)


class ShotMeasureBody(ScanMeasureBody):
    theme: Literal["light", "dark"] = "light"


@router.post("/system/shot-browser/measure", dependencies=[Depends(require_admin)])
async def shot_browser_measure(body: ShotMeasureBody):
    """FRM-92: Bir ürünün ilk formasyonunun resmini bir kez çeker; süre, bellek ve resim döner. Telegram'a ve alarma dokunmaz."""
    from src.utils import shot_browser

    return await _measure(body, lambda *args: shot_browser.measure(*args, theme=body.theme))
