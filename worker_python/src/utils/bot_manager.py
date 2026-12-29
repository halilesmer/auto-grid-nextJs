# src/utils/bot_manager.py
import subprocess
import sys
import os
import time  # Bekleme (sleep) için eklendi
import datetime
from pathlib import Path

# Proje dizinini al ki utils klasöründeki dosyalara ulaşabilelim
project_root = Path(__file__).parent.parent.parent
sys.path.append(str(project_root))

# Gerekli bağlantı ve temizlik fonksiyonlarını içeri aktar
# Gereksiz importlar güvenlik temizliği kapsamında kaldırıldı

import psutil  # 🌟 YENİ: İşletim sistemi süreçlerini okumak için

# 🌟 YENİ: Merkezi yol yöneticisini içeri aktarıyoruz
from src.utils.paths import get_err_log_path, get_pid_path, get_metrics_path
import json


_LOG_PREFIX = {"error": "🔴 ERROR:", "warning": "⚠️ WARNING:", "info": "ℹ️ INFO:"}


def log_step(account_id: str, msg: str, type: str = "info"):
    """Start/Stop/Watchdog adımlarını hesabın robot loguna yazar; arayüz LogViewer'da canlı görür.
    (Aksi halde bu adımlar sadece VPS'teki uvicorn konsolunda kalıyordu.)
    safe_log ile aynı biçim; ama loglama hiçbir zaman isteği bozmasın diye
    önce dosyaya yazılır ve konsol çıktısı (Windows kod sayfası) korunur."""
    line = f"{_LOG_PREFIX.get(type, _LOG_PREFIX['info'])} {msg}"
    try:
        with open(get_err_log_path(account_id), "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {line}\n")
    except Exception:
        pass
    try:
        print(line)
    except Exception:
        pass


def _current_version() -> str:
    """Kodun sürümü (VERSION dosyası). Bot süreci hangi kodla başladı, PID dosyasına yazılır."""
    try:
        # VERSION repo kökünde (worker_python'un bir üstü); güncelleme kontrolüyle aynı kaynak
        from src.utils.self_updater import get_project_root

        with open(os.path.join(get_project_root(), "VERSION"), "r", encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return ""


def _read_pid_file(account_id: str):
    """PID dosyası: 1. satır PID, 2. satır (varsa) botun başladığı kod sürümü."""
    pid_file = get_pid_path(account_id)
    if not os.path.exists(pid_file):
        return None, None
    try:
        with open(pid_file, "r", encoding="utf-8") as f:
            lines = f.read().split()
        pid = int(lines[0])
        version = lines[1] if len(lines) > 1 else None
        return pid, version
    except Exception:
        return None, None


def _read_pid(account_id: str):
    """PID dosyasını okur. Yoksa veya bozuksa None döner."""
    return _read_pid_file(account_id)[0]


def is_bot_outdated(account_id: str) -> bool:
    """Çalışan bot, şu anki koddan (VERSION) farklı bir sürümle mi başlatıldı?
    Eski PID dosyalarında sürüm yoktur → eski kod sayılır."""
    _pid, version = _read_pid_file(account_id)
    current = _current_version()
    return bool(current) and version != current


def _is_our_runner(pid: int, account_id: str) -> bool:
    """Verilen PID gerçekten BU hesaba ait canlı bir bot_runner mı?

    🔍 Kimlik doğrulama: PID + komut satırı (bot_runner.py + hesap ID).
    Port değiştiğinde veya dosyalar başka bilgisayara taşındığında PID yeni bir
    sürece verilmiş olsa bile, gerçekten bizim bot'umuz değilse 'çalışıyor' denmez
    ve öldürülmez. (is_bot_running ve stop_bot_process ortak kullanır.)
    """
    try:
        if not psutil.pid_exists(pid):
            return False

        p = psutil.Process(pid)
        if p.status() == psutil.STATUS_ZOMBIE:
            return False

        try:
            cmdline = " ".join(p.cmdline() or [])
        except psutil.AccessDenied:
            # Yönetici haklarıyla çalışan süreç: komut satırı okunamaz. PID dosyası onu
            # gösteriyor ve bir Python süreci ise bizimki say; aksi halde görünmez kalıp
            # MT5 bağlantısını işgal ediyordu.
            try:
                return "python" in (p.name() or "").lower()
            except Exception:
                return False
        except Exception:
            cmdline = ""

        if "bot_runner.py" not in cmdline:
            return False
        if account_id not in cmdline:
            return False
        return True
    except Exception:
        return False


def is_bot_running(account_id: str) -> bool:
    """Robotun gerçekten (İşletim Sistemi seviyesinde) çalışıp çalışmadığını kontrol eder.

    🔍 GÜNCELLEME: PID + komut satırı doğrulaması. Port değiştiğinde veya dosyalar
    başka bilgisayara taşındığında PID yeniden kullanılsa bile, gerçekten bizim
    bot_runner.py'imiz değilse 'çalışıyor' denmez.
    """
    pid = _read_pid(account_id)
    if pid is None:
        return False

    if not _is_our_runner(pid, account_id):
        # Başka bir süreç bu PID'yi kapmış olabilir → çöp dosyayı temizle
        self_cleanup(account_id)
        return False

    return True


def get_bot_process_age(account_id: str):
    """Çalışan bot sürecinin yaşı (saniye). Süreç yoksa None."""
    pid = _read_pid(account_id)
    if pid is None or not _is_our_runner(pid, account_id):
        return None
    try:
        return time.time() - psutil.Process(pid).create_time()
    except Exception:
        return None


def self_cleanup(account_id: str):
    """Çalışmayan bir bota ait PID dosyasını temizler. (Sadece dosya, MT5'e dokunmaz)"""
    try:
        os.remove(get_pid_path(account_id))
    except OSError:
        pass


def _detached_popen(cmd, stdout, stderr, env):
    """Streamlit'ten BAĞIMSIZ bir süreç başlatır.

    WinError 232 (0x800700E8) KORUMASI: Streamlit arayüzü kendi standart girdilerini (stdin)
    sarmaladığı için, alt süreçler bunu devralmaya (inherit) çalıştığında pipe (boru hattı)
    çöker. stdin=subprocess.DEVNULL eklenerek bu kopma engellenmiştir.
    """
    if os.name == "nt":
        cwd = str(project_root)
        creation_flags_attempts = [
            subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW,
            subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS,
        ]
        last_err = None
        for flags in creation_flags_attempts:
            try:
                return subprocess.Popen(
                    cmd,
                    stdin=subprocess.DEVNULL,
                    stdout=stdout,
                    stderr=stderr,
                    text=True,
                    env=env,
                    cwd=cwd,
                    creationflags=flags,
                )
            except OSError as e:
                last_err = e
        raise last_err
    return subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=stdout,
        stderr=stderr,
        text=True,
        env=env,
        start_new_session=True,  # Yeni oturum: ana arayüzden gelen sinyallerden izole
    )


# Son başlatma hatası (hesap başına). Hata log dosyasının kendisinden de gelebilir
# (ör. dosya yetkisi); o zaman log'a yazılamaz, bu yüzden API bunu yanıtta döndürür.
_last_start_error: dict = {}


def get_last_start_error(account_id: str):
    return _last_start_error.get(str(account_id))


def start_bot_process(account_id: str, engine_name: str = "Auto Grid") -> bool:
    """Belirli bir hesap için izole bir Subprocess (alt süreç) başlatır."""
    _last_start_error.pop(str(account_id), None)
    if is_bot_running(account_id):
        return True  # Zaten çalışıyor

    # PID dosyası olmayan artık/kopya bot süreçleri (ör. eski bir çalışmadan) aynı MT5
    # terminalini işgal eder; yenisini başlatmadan önce hepsini kapat.
    if find_bot_processes(account_id) and not stop_bot_process(account_id):
        _last_start_error[str(account_id)] = get_last_stop_error(account_id)
        return False

    log_file = None
    try:
        # Her hesaba özel log dosyası oluştur (Klasör kontrolü paths.py içinde yapılır)
        log_file_path = get_err_log_path(account_id)

        # Log dosyasını 'append' (ekleme) modunda aç
        log_file = open(log_file_path, "a", encoding="utf-8")

        # Ortam değişkenini arayüzden bağımsız şekilde alt sürece ilet
        env = dict(os.environ)
        env["ACTIVE_ACCOUNT_ID"] = account_id

        # Ayrı bir Python programı olarak botu tetikle. (Detach edilmiş süreç)
        process = _detached_popen(
            [sys.executable, "-u", "src/core/bot_runner.py", account_id, engine_name],
            stdout=log_file,
            stderr=subprocess.STDOUT,
            env=env,
        )

        # 🌟 YENİ: Sürecin ID'sini (PID) kalıcı olarak diske yaz! (RAM sıfırlansa da ölmez)
        pid_file = get_pid_path(account_id)
        with open(pid_file, "w", encoding="utf-8") as f:
            f.write(f"{process.pid}\n{_current_version()}")

        return True

    except Exception as e:
        # Profesyonel hata yakalama: Çökme durumunda arayüze net bilgi ver
        detail = str(e)
        if isinstance(e, OSError):
            winerr = getattr(e, "winerror", None)
            errno_ = getattr(e, "errno", None)
            filename = getattr(e, "filename", None)
            # open() gibi CRT hatalarında winerror None olur; biçimlendirme çökmemeli
            win_part = f"WinError {winerr} (0x{winerr & 0xFFFFFFFF:08X})" if winerr is not None else "WinError -"
            detail = (
                f"{type(e).__name__} | {win_part} | errno={errno_} | "
                f"{str(e)} | dosya/kısım: {filename if filename else 'yok'}"
            )
        if isinstance(e, PermissionError):
            detail += (
                " | İpucu: Dosya yönetici (admin) haklarıyla çalışan eski bir süreç tarafından "
                "oluşturulmuş olabilir. Yönetici PowerShell'de worker_python klasöründe: "
                'icacls logs /grant "${env:USERNAME}:(OI)(CI)M" /T /C /Q'
            )
        _last_start_error[str(account_id)] = detail
        # Subprocess içinde streamlit yok; sadece log'a yaz
        print(f"🚨 Sistem Hatası: {account_id} için robot başlatılamadı!\nDetay: {detail}")
        try:
            err_path = get_err_log_path(account_id)

            with open(err_path, "a", encoding="utf-8") as f:
                f.write(
                    f"[{datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] "
                    f"[START_ERROR] {detail}\n"
                )
        except Exception:
            pass
        return False
    finally:
        # GÜVENLİK DÜZELTMESİ: Açılan dosya akışı (file descriptor) hafızada kilitli kalmasın diye kapatılıyor
        if log_file is not None:
            try:
                log_file.close()
            except Exception:
                pass


def find_bot_processes(account_id: str) -> list:
    """Bu hesaba ait TÜM bot süreçlerini bulur (venv başlatıcısı + asıl python dahil).

    Kaynaklar: komut satırı taraması (bot_runner.py + hesap ID ayrı argüman olarak) ve
    PID dosyası (komut satırı yönetici hakları yüzünden okunamasa bile).
    """
    account_id = str(account_id)
    found: dict = {}
    for proc in psutil.process_iter(["pid", "name", "cmdline"]):
        try:
            name = (proc.info.get("name") or "").lower()
            if "python" not in name:
                continue
            args = proc.info.get("cmdline") or []
            if any("bot_runner.py" in a for a in args) and account_id in args:
                found[proc.pid] = proc
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue

    pid = _read_pid(account_id)
    if pid is not None and pid not in found and _is_our_runner(pid, account_id):
        try:
            found[pid] = psutil.Process(pid)
        except psutil.Error:
            pass

    # venv başlatıcısının alt süreci (asıl python) de bota aittir
    for proc in list(found.values()):
        try:
            for child in proc.children(recursive=True):
                found.setdefault(child.pid, child)
        except psutil.Error:
            pass
    return list(found.values())


_last_stop_error: dict = {}


def get_last_stop_error(account_id: str):
    return _last_stop_error.get(str(account_id))


def stop_bot_process(account_id: str) -> bool:
    """
    🟡 Botu YALNIZCA durdurur. Hiçbir pozisyon veya bekleyen emre DOKUNMAZ.

    Bu hesaba ait tüm bot süreçlerini (kopyalar, eski sürümler, yönetici haklı olanlar)
    bulur, sonlandırır ve gerçekten kapandıklarını DOĞRULAR. Kapatılamayan varsa False
    döner ve PID dosyasını silmez; böylece süreç görünmez hale gelmez.
    """
    _last_stop_error.pop(str(account_id), None)
    procs = find_bot_processes(account_id)
    denied = []
    for proc in procs:
        try:
            proc.kill()
        except psutil.NoSuchProcess:
            pass
        except psutil.AccessDenied:
            denied.append(proc.pid)
        except psutil.Error:
            pass

    if procs:
        _gone, alive = psutil.wait_procs(procs, timeout=5)
        if alive:
            pids = ",".join(str(p.pid) for p in alive)
            reason = (
                "yönetici (admin) haklarıyla çalışıyor" if denied else "sonlandırma zaman aşımı"
            )
            _last_stop_error[str(account_id)] = (
                f"Bot süreci durdurulamadı (PID {pids}: {reason}). "
                f"Yönetici PowerShell'de: Stop-Process -Id {pids} -Force"
            )
            return False

    self_cleanup(account_id)

    # Bot kapatıldığında diski bayat mt5_connected=true verisinden temizle
    try:
        metrics_path = get_metrics_path(account_id)
        if os.path.exists(metrics_path):
            with open(metrics_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            data["mt5_connected"] = False
            tmp_file = metrics_path + ".tmp"
            with open(tmp_file, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=4)
            os.replace(tmp_file, metrics_path)
    except Exception:
        pass

    return True
