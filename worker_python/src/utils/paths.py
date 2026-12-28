# src/utils/paths.py
import os
import re
from pathlib import Path

# Projenin kök dizinini dinamik olarak bul (proje taşınsa da çalışır)
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent

CONFIGS_DIR = os.path.join(PROJECT_ROOT, "configs")
DATA_DIR = os.path.join(PROJECT_ROOT, "data")
LOGS_DIR = os.path.join(PROJECT_ROOT, "logs")


def _ensure_dir(path):
    """Verilen klasörün var olduğundan emin olur."""
    os.makedirs(path, exist_ok=True)
    return path


def _ensure_logs_dir():
    return _ensure_dir(LOGS_DIR)


def _ensure_configs_dir():
    return _ensure_dir(CONFIGS_DIR)


def _ensure_data_dir():
    return _ensure_dir(DATA_DIR)


def safe_account_id(account_id) -> str:
    """Güvenlik: Hesap ID dosya adı olarak kullanılacağı için
    sadece rakamları kabul eder. (MT5 login numaraları tamamen sayısaldır)"""
    cleaned = re.sub(r"\D", "", str(account_id))
    return cleaned or "unknown"


def account_matches(account: dict, account_id) -> bool:
    """accounts.json kaydı bu numaranın mı? /start gibi id VEYA login ile (id "001002" iken login 1002 saklanır)."""
    return str(account_id) in (str(account.get("id")), str(account.get("login")))


# ══════════════════════════════════════════════════════════
# 1. HESAP AYARLARI (configs/) — Sadece MT5 Login ID'ye bağlı
# ══════════════════════════════════════════════════════════
def get_settings_path(account_id: str, engine_name: str = "Auto Grid") -> str:
    """Örn: configs/settings_<account_id>_Auto_Grid.json
    Dosya adında port veya makine adı YOK."""
    safe_engine = engine_name.replace(" ", "_")
    safe = safe_account_id(account_id)
    return os.path.join(_ensure_configs_dir(), f"settings_{safe}_{safe_engine}.json")


def get_favorites_path(account_id: str) -> str:
    """Örn: configs/favorites_<account_id>.json (/formasyon favori ürünleri)"""
    return os.path.join(_ensure_configs_dir(), f"favorites_{safe_account_id(account_id)}.json")


def get_formation_history_db_path() -> str:
    """data/formation_history.sqlite: formasyon geçmiş kaydı (FRM-54). Hesaplar aynı dosyada, hesap numarası sütunda."""
    return os.path.join(_ensure_data_dir(), "formation_history.sqlite")


def get_formation_alarm_db_path() -> str:
    """data/formation_alarm.sqlite: Formasyon alarmı worker taraması (FRM-81): hafıza, bildirim geçmişi, kesinti durumu. Satırlar kullanıcıya bağlıdır."""
    return os.path.join(_ensure_data_dir(), "formation_alarm.sqlite")


def get_entered_trades_db_path() -> str:
    """data/entered_trades.sqlite: "İşleme girdim" işaretleri (FRM-77). Satırlar kullanıcıya bağlıdır (`user_id` sütunu), hesaba değil."""
    return os.path.join(_ensure_data_dir(), "entered_trades.sqlite")


# ══════════════════════════════════════════════════════════
# 2. SİSTEM DURUMU / HAFIZA (data/) — Kaynağı MT5, adı Account ID
# ══════════════════════════════════════════════════════════
def get_state_path(account_id: str) -> str:
    """Örn: data/state_<account_id>.json
    Açık pozisyonlar, bekleyen emirler, aktif bölgeler, PID, zaman damgası."""
    safe = safe_account_id(account_id)
    return os.path.join(_ensure_data_dir(), f"state_{safe}.json")


def get_fractal_state_path(account_id: str) -> str:
    """Örn: data/fractal_state_<account_id>.json — fraktal modunda işlenmiş (dolmuş veya elle
    silinmiş) son fraktal, bölge ve taraf başına. Yeniden başlatmada aynı fraktala tekrar emir
    konmasın diye kalıcı."""
    safe = safe_account_id(account_id)
    return os.path.join(_ensure_data_dir(), f"fractal_state_{safe}.json")


def get_spread_state_path(account_id: str) -> str:
    safe = safe_account_id(account_id)
    return os.path.join(_ensure_data_dir(), f"spread_state_{safe}.json")


def get_stops_path(account_id: str) -> str:
    """Örn: data/stops_<account_id>.json — botun otomatik yeniden başlatmada koruduğu durdurmalar
    (telefondan STOP, reddedilen çıkış kapatmaları; bkz. bot_stops)."""
    safe = safe_account_id(account_id)
    return os.path.join(_ensure_data_dir(), f"stops_{safe}.json")


def get_watched_bots_path() -> str:
    """data/watched_bots.json — Start ile başlatılıp Stop edilmemiş botlar.
    Worker/VPS yeniden başlayınca bu botlar otomatik devam ettirilir (bot_watchdog)."""
    return os.path.join(_ensure_data_dir(), "watched_bots.json")


def get_update_lock_path() -> str:
    """data/update.lock — aynı anda tek git pull: /system/update, auto-updater ve güncelleme görevi
    ayrı süreçlerdir, ortak kilit bu dosyadır (self_updater)."""
    return os.path.join(_ensure_data_dir(), "update.lock")


def get_update_pending_path() -> str:
    """data/update_pending.json — pull tamam ama pip/yeniden başlatma eksik kaldıysa pull öncesi HEAD."""
    return os.path.join(_ensure_data_dir(), "update_pending.json")


def get_worker_console_log_path() -> str:
    """logs/worker_console.log — worker konsol çıktısının kopyası (SSH/VPS sayfasından okunur)."""
    return os.path.join(_ensure_logs_dir(), "worker_console.log")


# ══════════════════════════════════════════════════════════
# 3. LOGLAR VE CANLI KÖPRÜLER (logs/) — Her Hesap İçin İzole Klasör
# ══════════════════════════════════════════════════════════
def get_account_log_dir(account_id: str) -> str:
    """Her hesabın kendine ait log klasörünü oluşturur (Örn: logs/<account_id>)"""
    safe = safe_account_id(account_id)
    path = os.path.join(LOGS_DIR, safe)
    _ensure_dir(path)
    return path


def root_log_files(account_id: str) -> list[str]:
    """Ana logs/ klasöründe serbest duran, bu hesaba ait dosyalar (örnek: err_234234.log, err_234234.log.1).

    Numara adın kendi parçası olmalı (`_<numara>.` ya da `_<numara>_`): "1" numaralı hesap parça eşleşmesiyle
    başkasının met_1001.json, dönüşüm ekiyle de err_1001.log.1 dosyasını alırdı (USR-03)."""
    own_id = re.compile(rf"(?:^|_){safe_account_id(account_id)}[._]")
    if not os.path.isdir(LOGS_DIR):
        return []
    files = [os.path.join(LOGS_DIR, name) for name in sorted(os.listdir(LOGS_DIR)) if own_id.search(name)]
    return [path for path in files if os.path.isfile(path)]


def migrate_orphan_logs(account_id: str):
    """
    Sadece sistem ilk açıldığında (startup) bir kez çalışır.
    Ana logs/ klasöründe serbest duran ve bu hesaba ait olan eski log/json
    dosyalarını ilgili hesap klasörünün içine güvenle taşır.
    """
    safe = safe_account_id(account_id)
    target_dir = get_account_log_dir(safe)
    try:
        for file_path in root_log_files(safe):
            dest_path = os.path.join(target_dir, os.path.basename(file_path))
            if not os.path.exists(dest_path):
                os.replace(file_path, dest_path)
    except Exception:
        pass


def get_err_log_path(account_id: str) -> str:
    safe = safe_account_id(account_id)
    return os.path.join(get_account_log_dir(account_id), f"err_{safe}.log")


def get_ui_prefs_path(account_id: str) -> str:
    """Örn: data/ui_prefs_<account_id>.json (arayüz tercihleri, anahtar başına bir nesne; NWS-02)"""
    return os.path.join(_ensure_data_dir(), f"ui_prefs_{safe_account_id(account_id)}.json")


def safe_user_id(user_id) -> str:
    """Kullanıcı kimliği dosya adında kullanılır (`admin` veya `u_<hex>`). Güvenli olmayan kimlik ortak bir dosyaya
    düşmesin diye sessizce temizlenmez, reddedilir."""
    text = str(user_id)
    if not re.fullmatch(r"[a-z0-9_-]{1,40}", text):
        raise ValueError("invalid user id")
    return text


def get_user_prefs_path(user_id: str) -> str:
    """Örn: data/user_prefs_<user_id>.json (kullanıcıya ait kişisel tercihler, anahtar başına bir nesne; USR-09)"""
    return os.path.join(_ensure_data_dir(), f"user_prefs_{safe_user_id(user_id)}.json")


def get_ui_state_path(account_id: str) -> str:
    safe = safe_account_id(account_id)
    return os.path.join(get_account_log_dir(account_id), f"ui_{safe}.json")


def get_metrics_path(account_id: str) -> str:
    safe = safe_account_id(account_id)
    return os.path.join(get_account_log_dir(account_id), f"met_{safe}.json")


def get_symbols_path(account_id: str) -> str:
    safe = safe_account_id(account_id)
    return os.path.join(get_account_log_dir(account_id), f"symbols_{safe}.json")


def get_pid_path(account_id: str) -> str:
    safe = safe_account_id(account_id)
    return os.path.join(get_account_log_dir(account_id), f"pid_{safe}.txt")


def get_mt5_backup_dir(account_id: str) -> str:
    """MT5 terminal loglarının kopyalanacağı hesap içi alt klasör"""
    return _ensure_dir(os.path.join(get_account_log_dir(account_id), "mt5_terminal"))


def get_media_dir(account_id: str) -> str:
    """Örn: data/media/<account_id>/ (hesap medyası, 1107-A20; index.json + <mediaId>.<uzantı>).
    Klasör burada oluşturulmaz: yalnız yükleme açar, okuma/silme açmaz."""
    return os.path.join(DATA_DIR, "media", safe_account_id(account_id))


def get_turns_dir(account_id: str) -> str:
    """Örn: data/turns/<account_id>/ (bot tur telemetrisi, ENG-35; günlük turns_YYYYMMDD.csv.gz).
    Klasör burada oluşturulmaz: yalnız yazan taraf (turn_log) açar, okuma açmaz."""
    return os.path.join(DATA_DIR, "turns", safe_account_id(account_id))
