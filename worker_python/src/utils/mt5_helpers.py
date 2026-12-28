from src.utils.atomic_json import atomic_write_json
from src.utils.symbol_distance import distance_unit_of
import os
import time
import shutil
import datetime
import platform
import asyncio
import threading
import json

# Module-level state for in-flight request deduplication
_IN_FLIGHT: dict[str, asyncio.Task] = {}
_IN_FLIGHT_LOCK = threading.Lock()
_CACHE_TTL_SECONDS = 3600  # 1 hour
# Hesap başına son başarısız sembol çekiminin hata metni (GET /symbols bunu arayüze iletir)
_LAST_FETCH_ERROR: dict[str, str] = {}

# Local BASE_DIR to avoid circular import from src.api.helpers
BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CACHE_FILE = os.path.join(BASE_DIR, "broker_symbols.json")

from src.utils.paths import get_mt5_backup_dir
from src.utils.mt5_errors import (
    parse_init_error,
    parse_login_error,
    python_integration_error,
    python_pipe_state,
    verify_account_environment,
)
from src.utils.mt5_terminal_guard import (
    foreign_terminal_error,
    missing_path_error,
    running_bot_session_error,
)

def get_mt5_symbols_helper(mt5_available, safe_log_fn):
    if not mt5_available or platform.system() != "Windows":
        return []
    try:
        import MetaTrader5 as mt5  # type: ignore

        symbols = mt5.symbols_get()
        if symbols is None:
            safe_log_fn(
                "MT5'ten sembol listesi alınamadı (Market Watch boş olabilir).",
                type="warning",
            )
            return []
        # Detaylı bilgi (digits, volume_min, ...) için nesnelerin kendisi döner
        return list(symbols)
    except Exception as e:
        safe_log_fn(f"Sembol çekme hatası: {e}", type="error")
        return []


def backup_mt5_logs_helper(account_id, mt5_available, safe_log_fn):
    if not mt5_available or platform.system() != "Windows" or not account_id:
        return
    import MetaTrader5 as mt5  # type: ignore

    custom_log_dir = get_mt5_backup_dir(str(account_id))
    term_info = mt5.terminal_info()
    if term_info is None:
        return
    mt5_logs_dir = os.path.join(term_info.data_path, "Logs")
    today_str = datetime.datetime.now().strftime("%Y%m%d")
    today_log_file = f"{today_str}.log"
    source_log_path = os.path.join(mt5_logs_dir, today_log_file)
    if os.path.exists(source_log_path):
        target_log_path = os.path.join(custom_log_dir, f"MT5_Terminal_{today_log_file}")
        try:
            shutil.copy2(source_log_path, target_log_path)
        except Exception as e:
            safe_log_fn(f"MT5 Log kopyalama hatası: {e}", type="warning")


# MT5 IPC hataları: -10001 gönderme, -10002 alma, -10003 başlatma,
# -10004 IPC bağlantısı yok (terminal açılıyor), -10005 zaman aşımı
_IPC_ERROR_CODES = (-10001, -10002, -10003, -10004, -10005)

# Süre bütçesinde bundan az kaldıysa yeni initialize denemesi yapılmaz
_MIN_ATTEMPT_SEC = 5
# Python kanalı yoksa initialize, `timeout` ne olursa olsun sabit 60 sn bekler
# ("Pipe server didn't answer in 60 sec"; SYS-06 testi 2026-10-16: 120 sn bütçe 205 sn sürdü)
_INIT_NO_PIPE_BLOCK_SEC = 60
# Terminal öldürüldükten sonra yeniden initialize'dan önce beklenen süre
_KILL_SETTLE_SEC = 3
# Asılı terminal ancak yeniden açılmasına bu kadar süre kaldıysa öldürülür (bekleme + kanalsız
# initialize'ın sabit beklemesi + 1 sn pay); yoksa terminal öldürülüp açılmadan bırakılırdı
_RESTART_MIN_SEC = _KILL_SETTLE_SEC + _INIT_NO_PIPE_BLOCK_SEC + 1
# İlk denemenin bitişi ile yeniden başlatma kararı arasındaki gerçek süre (initialize dönüşü,
# kanal kontrolü) için ilk denemeden ayrıca bırakılan pay
_RESTART_BUFFER_SEC = 5
# Açılan terminalin Python kanalı bu aralıkla yoklanır
_PIPE_POLL_SEC = 0.5


def _last_error_code(mt5):
    last_err = mt5.last_error()
    return last_err[0] if last_err else 0


def _remaining(deadline):
    return deadline - time.monotonic()


def _wait_for_python_pipe(path, deadline):
    """Açılmakta olan terminalin Python kanalını bekler; son durumu döner (python_pipe_state).

    initialize() kanal yoksa her denemede 60 sn bekler ve bu sürede tüm worker'ı kilitler;
    burada ise kısa aralıklarla yoklanır ve kanal hiç gelmeyecekse (terminal
    MT5_PIPE_STARTUP_SEC'ten eski) hemen "missing" döner.
    """
    state = python_pipe_state(path)
    while state == "starting" and _remaining(deadline) > _MIN_ATTEMPT_SEC:
        time.sleep(_PIPE_POLL_SEC)
        state = python_pipe_state(path)
    return state


def _python_integration_missing(mt5, init_kwargs):
    """initialize IPC hatasıyla bitti ve terminal açık ama Python kanalı yok mu?"""
    return (
        "path" in init_kwargs
        and _last_error_code(mt5) in _IPC_ERROR_CODES
        and python_pipe_state(init_kwargs["path"]) == "missing"
    )


def _attempt_fits(init_kwargs, deadline):
    """Yeni bir initialize denemesi bütçeye sığar mı?

    Kanal açıksa initialize `timeout`'a uyar; değilse sabit _INIT_NO_PIPE_BLOCK_SEC bekleyebilir.
    """
    remaining = _remaining(deadline)
    if remaining < _MIN_ATTEMPT_SEC:
        return False
    if remaining >= _INIT_NO_PIPE_BLOCK_SEC:
        return True
    return "path" in init_kwargs and python_pipe_state(init_kwargs["path"]) == "ready"


def _retry_initialize(mt5, init_kwargs, max_retries=3, base_delay=2, deadline=None):
    """Exponential backoff retry for mt5.initialize() on IPC timeout/connection loss.

    `deadline` (time.monotonic) verilirse süre bütçesi aşılmaz: her denemenin MT5
    zaman aşımı kalan süreyle sınırlanır, kalan süre bitince tekrar denenmez.
    İlk deneme her zaman yapılır; yeterli süre kaldığından çağıran emin olur.
    """
    for attempt in range(max_retries):
        kwargs = init_kwargs
        if deadline is not None:
            remaining = _remaining(deadline)
            if attempt > 0 and not _attempt_fits(init_kwargs, deadline):
                break
            if "timeout" in init_kwargs:
                capped_ms = int(max(remaining, _MIN_ATTEMPT_SEC) * 1000)
                kwargs = {**init_kwargs, "timeout": min(init_kwargs["timeout"], capped_ms)}
        if mt5.initialize(**kwargs):
            return True
        # Sadece geçici IPC hatalarında tekrar dene; son denemeden sonra da boşuna bekleme.
        if _last_error_code(mt5) in _IPC_ERROR_CODES and attempt < max_retries - 1:
            delay = base_delay * (2 ** attempt)
            if deadline is not None and _remaining(deadline) - delay < _MIN_ATTEMPT_SEC:
                break
            time.sleep(delay)
            continue
        break
    return False


_ACCOUNT_INFO_WAIT_SEC = 3


def _wait_for_account_info(mt5, deadline=None):
    """account_info() dolu olana kadar en fazla _ACCOUNT_INFO_WAIT_SEC (ve `deadline`) bekler."""
    stop = time.monotonic() + _ACCOUNT_INFO_WAIT_SEC
    if deadline is not None:
        stop = min(stop, deadline)
    while True:
        try:
            if mt5.account_info() is not None:
                return
        except Exception:
            pass
        if time.monotonic() >= stop:
            return
        time.sleep(0.5)


def _logged_in_as(mt5, login_id, server=None):
    """Bağlı terminal şu an bu hesapta (ve `server` verilmişse bu sunucuda) mı oturum açmış?"""
    try:
        acc = mt5.account_info()
    except Exception:
        return False
    if acc is None or acc.login != login_id:
        return False
    # Sunucu değiştiyse (accounts.json güncellendi) yeni sunucuya login gerekir
    return not server or str(getattr(acc, "server", "")).strip().lower() == str(server).strip().lower()


def session_mismatch(account_config, account_info, mt5) -> str | None:
    """Açık oturum (login'i aynı) hesabın sunucusuna ve LIVE/DEMO türüne uyuyor mu? Uymuyorsa hata metni.

    Parola denetlenmez: yeniden giriş yapmadan doğrulanamaz, giriş ise çalışan botun oturumunu bozar (1228-A10.3).
    """
    server = str(account_config.get("server") or "").strip()
    if server and str(getattr(account_info, "server", "")).strip().lower() != server.lower():
        return "[ACCOUNT] Açık MT5 oturumu hesabın kayıtlı sunucusunda değil."
    is_valid, err_msg = verify_account_environment(account_config, account_info, mt5)
    return None if is_valid else err_msg


def _only_server_name_differs(account_config, account_info, mt5) -> bool:
    """Botu çalışan hesapta sunucu adı farkı: hesap bot çalışırken düzenlenemez, fark yalnız yazımdır.
    Yeniden giriş her veri sorgusunda botun oturumunu kurardı. LIVE/DEMO uymuyorsa False."""
    from src.utils.bot_manager import is_bot_running

    account_id = account_config.get("id")
    return bool(account_id) and is_bot_running(str(account_id)) and verify_account_environment(
        account_config, account_info, mt5
    )[0]


def _retry_login(mt5, login_id, password, server, max_retries=3, base_delay=2, deadline=None):
    """Exponential backoff retry for mt5.login() on transient failures.

    Terminal açıldıysa en az bir giriş denemesi yapılır; `deadline` geçtiyse tekrar denenmez.
    """
    for attempt in range(max_retries):
        authorized = mt5.login(login=login_id, password=str(password), server=str(server))
        if authorized:
            return True
        # 1002/2/-10004 = hatalı şifre/sunucu -> tekrar deneme anlamsız
        if _last_error_code(mt5) == -10005 and attempt < max_retries - 1:
            delay = base_delay * (2 ** attempt)
            if deadline is not None and _remaining(deadline) - delay <= 0:
                break
            time.sleep(delay)
            continue
        break
    return False


def connect_internal_helper(
    account_config,
    timeout_sec,
    mt5_lock,
    safe_log_fn,
    mt5_available,
    mt5_import_error,
    allow_restart=True,
    deadline=None,
    data_query=False,
):
    """MT5'e bağlanır ve giriş yapar; (başarılı_mı, hata_detayı) döner.

    `timeout_sec` tüm terminal açılışının süre bütçesidir (kilit beklemesi, initialize
    denemeleri ve asılı terminalin yeniden başlatılması dahil); `deadline` verilirse
    (connect_to_mt5 kilidi beklemeden önce hesaplar) o kullanılır. Bütçe dolunca
    tekrar denenmez: aksi halde thread MT5 kilidini dakikalarca tutuyor, /start gibi
    bekleyen istekler de onunla birlikte asılı kalıyordu.
    `allow_restart=False`: IPC hatasında terminal öldürülmez (ör. kısa süreli arka plan
    sembol sorgusu, açılmakta olan terminali öldürmesin).
    `data_query=True` (veri sorguları: sembol listesi, analiz): oturum gereksiz yere değiştirilmez.
    Terminal zaten bu hesapta (ve sunucuda) ise login() çağrılmaz; login aynı hesapta da oturumu
    yeniden kurar ve o terminalde çalışan botun bağlantısını kısa süre koparabilir. Terminal başka
    bir hesaptaysa ve o hesabın botu çalışıyorsa login yerine hata döner (docs/analyse-regeln.md §8).
    """
    if deadline is None:
        deadline = time.monotonic() + timeout_sec

    if not account_config:
        safe_log_fn("Bağlanılacak hesap seçilmedi!")
        return False, "[CONFIG] Bağlanılacak hesap seçilmedi veya hesap bilgisi eksik."

    if not mt5_available or platform.system() != "Windows":
        import sys

        reason = (
            mt5_import_error
            if platform.system() == "Windows"
            else "Mac/Linux Ortamı (MT5 yalnızca Windows destekler)"
        )
        safe_log_fn(
            f"🔴 BAĞLANTI HATASI: {reason} | Python: {sys.executable}", type="error"
        )
        return (
            False,
            f"[SYSTEM] MT5 Bağlantı Hatası: MetaTrader 5 Python kütüphanesi yalnızca Windows ortamında çalışır. ({reason})",
        )

    import MetaTrader5 as mt5  # type: ignore

    raw_login, password, server = (
        account_config.get("login"),
        account_config.get("password"),
        account_config.get("server"),
    )
    login_id = 0
    if raw_login and password and server:
        try:
            login_id = int(raw_login)
        except ValueError:
            safe_log_fn(
                f"🔴 BAĞLANTI HATASI: Hesap numarası (Login) sadece rakamlardan oluşmalıdır! Girilen değer: '{raw_login}'",
                type="error",
            )
            return (
                False,
                f"[CONFIG] Hesap numarası geçersiz: '{raw_login}' (sadece rakam olmalı)",
            )

    mt5_path = (account_config.get("mt5_path") or "").strip()
    # Yol girilmiş ama yoksa yolsuz initialize herhangi bir terminale (başka hesabınkine) bağlanırdı
    path_err = missing_path_error(mt5_path)
    if path_err:
        safe_log_fn(path_err, type="error", account_id=login_id or None)
        return False, path_err
    init_kwargs = {"timeout": int(timeout_sec * 1000)}
    if mt5_path and os.path.exists(mt5_path):
        init_kwargs["path"] = os.path.normpath(mt5_path)

    with mt5_lock:
        try:
            current = mt5.account_info() if mt5.terminal_info() is not None else None
            if current is not None and current.login == login_id:
                mismatch = session_mismatch(account_config, current, mt5)
                if mismatch is None or (data_query and _only_server_name_differs(account_config, current, mt5)):
                    return True, None
                # Yalnız LIVE/DEMO farkı: veri sorgusu hata döner, oturuma dokunmaz (1228-A10.3).
                # Sunucu farkında aşağıdaki yol yeniden giriş yapar (accounts.json değişmiş olabilir).
                if data_query and _logged_in_as(mt5, login_id, server):
                    safe_log_fn(mismatch, type="error", account_id=login_id)
                    return False, mismatch
        except Exception:
            pass
        if _remaining(deadline) < _MIN_ATTEMPT_SEC:
            safe_log_fn(
                f"[TIMEOUT] MT5 bağlantısına başlanamadı: başka bir MT5 bağlantısı {timeout_sec} sn'lik süreyi doldurdu.",
                type="warning",
            )
            return (
                False,
                f"[TIMEOUT] MT5 bağlantısı {timeout_sec} sn içinde başlatılamadı (başka bir MT5 bağlantısı sürüyordu). Tekrar deneyin.",
            )
        mt5.shutdown()
        time.sleep(0.2)

        # Terminal açık ama Python kanalı yok ("Python integration" kapalı): initialize'ı
        # hiç deneme, ayarı söyleyen net hatayı hemen dön. Açılmakta olan terminal beklenir.
        if "path" in init_kwargs and _wait_for_python_pipe(init_kwargs["path"], deadline) == "missing":
            return python_integration_error(safe_log_fn)

        can_restart = allow_restart and "path" in init_kwargs
        if can_restart:
            # İlk deneme yeniden başlatmanın payını (_RESTART_MIN_SEC + _RESTART_BUFFER_SEC) bırakır:
            # terminal asılıysa öldürülüp yeniden açılması bütçeye sığsın
            now = time.monotonic()
            reserve = _RESTART_MIN_SEC + _RESTART_BUFFER_SEC
            first_deadline = now + max(deadline - now - reserve, _MIN_ATTEMPT_SEC)
            init_success = _retry_initialize(mt5, init_kwargs, max_retries=1, deadline=first_deadline)
        else:
            init_success = _retry_initialize(mt5, init_kwargs, deadline=deadline)

        # initialize terminali kendisi başlattıysa (ör. VPS yeniden başladıktan sonra) kanal
        # eksikliği ancak burada görülür: yeniden başlatmak da işe yaramaz, net hata dön.
        if not init_success and _python_integration_missing(mt5, init_kwargs):
            return python_integration_error(safe_log_fn)

        # Terminal IPC'ye cevap vermiyor (asılı/donmuş, farklı yetkiyle açık veya hâlâ açılıyor):
        # SADECE bu hesabın terminalini (mt5_path) kapat; initialize(path) onu yeniden başlatır.
        # kill_zombie_mt5 açılmakta olan (genç) terminale dokunmaz: o durumda kalan sürede
        # terminalin açılması beklenir.
        if not init_success and can_restart:
            err_code = _last_error_code(mt5)
            if err_code in _IPC_ERROR_CODES:
                from src.utils.mt5_errors import kill_zombie_mt5

                if _remaining(deadline) < _RESTART_MIN_SEC:
                    safe_log_fn(
                        f"MT5 terminali yanıt vermiyor ({err_code}) ama yeniden başlatmaya süre kalmadı; terminal kapatılmıyor.",
                        type="warning",
                    )
                    killed = False
                else:
                    killed = kill_zombie_mt5(init_kwargs["path"], safe_log_fn) > 0
                if killed:
                    safe_log_fn(
                        f"MT5 terminali IPC hatası ({err_code}) nedeniyle yeniden başlatılıyor...",
                        type="warning",
                    )
                    time.sleep(_KILL_SETTLE_SEC)
                # Öldürülen terminal ancak initialize ile yeniden açılır: o durumda yalnız asgari süre aranır
                if (killed and _remaining(deadline) >= _MIN_ATTEMPT_SEC) or (
                    not killed and _attempt_fits(init_kwargs, deadline)
                ):
                    init_success = _retry_initialize(mt5, init_kwargs, deadline=deadline)

    if not init_success:
        if _python_integration_missing(mt5, init_kwargs):
            return python_integration_error(safe_log_fn)
        return parse_init_error(mt5.last_error(), login_id, server, safe_log_fn)

    if data_query and login_id > 0:
        # Yeni bağlanınca hesap bilgisi birkaç sn gecikebilir; oturum kararı (login mi, değil mi)
        # boş bilgiyle verilirse çalışan botun oturumu boşuna yeniden kurulurdu
        _wait_for_account_info(mt5, deadline)
    already_logged_in = data_query and login_id > 0 and _logged_in_as(mt5, login_id, server)
    if login_id > 0 and not already_logged_in:
        # login bağlı terminalin oturumunu değiştirir: başka hesabın terminaliyse dokunma
        foreign_err = foreign_terminal_error(mt5, login_id)
        if not foreign_err and data_query:
            # Veri sorgusu, terminalde çalışan başka bir botun oturumunu asla değiştirmez
            foreign_err = running_bot_session_error(mt5, login_id)
        if foreign_err:
            safe_log_fn(foreign_err, type="error", account_id=login_id)
            mt5.shutdown()
            return False, foreign_err
        authorized = _retry_login(mt5, login_id, password, server, deadline=deadline)
        if not authorized:
            # Hata kodunu shutdown'dan ÖNCE al, yoksa shutdown'ın kodu okunur
            login_err = mt5.last_error()
            mt5.shutdown()
            return parse_login_error(login_err, login_id, server, safe_log_fn)
        time.sleep(1.0)
    elif login_id <= 0:
        time.sleep(2.0)

    account_info = None
    for _ in range(10):
        account_info = mt5.account_info()
        if account_info is not None:
            break
        time.sleep(1.0)

    if account_info is None:
        last_acc_err = mt5.last_error()
        safe_log_fn(
            f"Hesap bilgileri MetaTrader'dan alınamadı! (Hata: {last_acc_err})",
            type="error",
            account_id=login_id,
        )
        mt5.shutdown()
        return (
            False,
            f"[ACCOUNT] Hesap bilgisi alınamadı. MT5 terminali senkronize olamadı (10 saniye zaman aşımı, Hata: {last_acc_err})",
        )

    terminal_info = mt5.terminal_info()
    if terminal_info is not None and not terminal_info.trade_allowed:
        safe_log_fn(
            "🚨 KRİTİK HATA: MetaTrader 5'te 'Algo Trading' (Otomatik Ticaret) butonu kapalı!",
            account_id=login_id,
        )
        mt5.shutdown()
        return (
            False,
            "[TERMINAL] Algo Trading kapalı! MT5 üst menüsünden 'Algo Trading' butonunu aktif (yeşil) yapın.",
        )

    is_valid, err_msg = verify_account_environment(account_config, account_info, mt5)
    if not is_valid:
        safe_log_fn(err_msg, type="error", account_id=login_id)
        mt5.shutdown()
        return False, err_msg

    backup_mt5_logs_helper(login_id, mt5_available, safe_log_fn)
    return True, None


# Backtest maliyet alanları (BKT-04, docs/analyse-regeln.md §6): sembol listesi ve zaman kontrolü
# (mt5_market._SYMBOL_FIELDS) aynı listeyi kullanır. MT5 bir alanı vermezse değer None kalır, tahmin edilmez.
SYMBOL_COST_FIELDS = (
    "trade_calc_mode", "trade_tick_value_profit", "trade_tick_value_loss", "currency_profit",
    "currency_base", "currency_margin",
    "swap_mode", "swap_long", "swap_short", "swap_rollover3days", "spread", "trade_stops_level",
)


def build_detailed_symbols(symbols) -> list[dict]:
    """MT5 sembol nesnelerini (veya dict'leri) arayüzün beklediği detaylı listeye çevirir."""

    def _get(s, key, default):
        val = s.get(key) if isinstance(s, dict) else getattr(s, key, default)
        return default if val is None else val

    detailed = []
    for s in symbols or []:
        name = _get(s, "name", "")
        if not name or not str(name).strip():
            continue
        unit, unit_size = distance_unit_of(s)
        detailed.append(
            {
                "name": name,
                "distance_unit": unit,
                "distance_unit_size": unit_size,
                "description": _get(s, "description", "") or name,
                "digits": _get(s, "digits", 5),
                "point": _get(s, "point", 0.00001),
                "volume_min": _get(s, "volume_min", 0.01),
                "volume_max": _get(s, "volume_max", 100.0),
                "volume_step": _get(s, "volume_step", 0.01),
                # "Zarara göre aralık" tutar → fiyat mesafesi önizlemesi için (UI)
                "trade_tick_value": _get(s, "trade_tick_value", 0.0),
                "trade_tick_size": _get(s, "trade_tick_size", 0.0),
                "trade_contract_size": _get(s, "trade_contract_size", 0.0),
                **{k: _get(s, k, None) for k in SYMBOL_COST_FIELDS},
            }
        )
    return detailed


def _read_cache_file():
    """Read and parse the cache file safely."""
    try:
        if os.path.exists(CACHE_FILE):
            with open(CACHE_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
    except Exception:
        pass
    return {}


def _write_cache_file(cache_data: dict, safe_log_fn=print):
    """Write cache file atomically (temp file + rename)."""
    try:
        temp_file = CACHE_FILE + ".tmp"
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(cache_data, f, indent=4, ensure_ascii=False)
        os.replace(temp_file, CACHE_FILE)
    except Exception as e:
        safe_log_fn(f"Cache yazma hatası: {e}")


# Hesap kimliği olamayacak üst düzey anahtar: {hesap: kaydın yazıldığı an} (1227-A3.56)
_FETCHED_AT_KEY = "__fetched_at__"


def store_cached_symbols(account_id: str, detailed: list[dict], safe_log_fn=print) -> None:
    """Hesabın sembol kaydını kendi zamanıyla yazar; başka hesabın kaydı tazelenmez."""
    cache_data = _read_cache_file()
    stamps = dict(cache_data.get(_FETCHED_AT_KEY) or {})
    try:
        # Damgasız eski kayıtlar bu yazımdan önceki dosya zamanını taşır
        previous = os.path.getmtime(CACHE_FILE)
        for other in cache_data:
            if other != _FETCHED_AT_KEY:
                stamps.setdefault(other, previous)
    except OSError:
        pass
    cache_data[account_id] = {s["name"]: s for s in detailed}
    stamps[account_id] = time.time()
    cache_data[_FETCHED_AT_KEY] = stamps
    _write_cache_file(cache_data, safe_log_fn)


def forget_cached_symbols(account_id: str) -> None:
    """Hesabın kaydını önbellekten siler (numarayı başka sahip aldı, USR-03); sonraki istek MT5'ten okur. Yazma hatası yükselir.

    Dosyanın zaman damgası korunur: TTL ona bakar, diğer hesapların bayat kayıtları taze sayılmasın."""
    cache_data = _read_cache_file()
    if account_id not in cache_data:
        return
    stat = os.stat(CACHE_FILE)
    del cache_data[account_id]
    (cache_data.get(_FETCHED_AT_KEY) or {}).pop(account_id, None)
    atomic_write_json(CACHE_FILE, cache_data)
    os.utime(CACHE_FILE, ns=(stat.st_atime_ns, stat.st_mtime_ns))


def _is_cache_fresh(account_id: str, cache_data: dict) -> bool:
    """Check if cache for account_id is fresh (within TTL)."""
    try:
        if os.path.exists(CACHE_FILE):
            # Kaydın kendi zamanı; damgasız eski kayıtta dosyanın zamanı
            written = (cache_data.get(_FETCHED_AT_KEY) or {}).get(account_id)
            age = time.time() - (written or os.path.getmtime(CACHE_FILE))
            if age < _CACHE_TTL_SECONDS:
                # Also verify account_id exists in cache
                return account_id in cache_data and len(cache_data[account_id]) > 0
    except Exception:
        pass
    return False


def get_cached_symbols(account_id: str, safe_log_fn) -> tuple[list[dict] | None, bool]:
    """
    Get symbols from cache if fresh.
    Returns: (symbols_list or None, is_fresh: bool)
    """
    cache_data = _read_cache_file()
    if not cache_data:
        return None, False
    
    account_cache = cache_data.get(account_id)
    if not account_cache:
        return None, False
    
    symbols = list(account_cache.values())
    # Maliyet alanları (BKT-04) eklenmeden önce yazılmış kayıt taze sayılmaz: arka planda yenilenir
    has_cost_fields = all(isinstance(sym, dict) and set(SYMBOL_COST_FIELDS) <= sym.keys() for sym in symbols)
    is_fresh = has_cost_fields and _is_cache_fresh(account_id, cache_data)
    # Yeni türetilmiş alanlar eski cache'ten de hesaplanır; MT5 oturumuna gerek yok.
    detailed = []
    for sym in symbols:
        unit, size = distance_unit_of(sym)
        detailed.append({**sym, "distance_unit": unit, "distance_unit_size": size})
    return detailed, is_fresh


def read_account_symbols(connect, read_symbols, close, account_config, timeout, **connect_kwargs):
    """Bağlanır ve sembolleri AYNI MT5 kilidi altında okur (1227-A3.25): araya giren başka bir
    hesabın girişi paylaşılan terminali değiştirip onun sembollerini bu hesaba yazdırıyordu.

    Döner: (ok, is_timeout, detail, semboller). Bağlantı tamam ama okuma düşerse semboller None, detail istisnadır.
    """
    from src.utils import mt5_connection as mc

    if not mc._MT5_LOCK.acquire(blocking=False):
        deadline = time.monotonic() + timeout
        if not mc._MT5_LOCK.acquire(timeout=timeout):
            return False, True, f"[TIMEOUT] MT5 bağlantısı {timeout} sn içinde başlatılamadı (başka bir MT5 bağlantısı sürüyordu). Tekrar deneyin.", None
        timeout = max(int(deadline - time.monotonic()), 1)
    try:
        ok, is_timeout, detail = connect(account_config, timeout, **connect_kwargs)
        if not ok:
            return False, is_timeout, detail, None
        try:
            return True, False, None, build_detailed_symbols(read_symbols())
        except Exception as exc:
            return True, False, exc, None
        finally:
            close()
    finally:
        mc._MT5_LOCK.release()


async def fetch_and_cache_symbols(account_id: str, account_config: dict, safe_log_fn) -> list[dict]:
    """
    Connect to MT5, fetch detailed symbols, update cache.
    Called in background task. Raises on failure.
    """
    # Lazy imports to avoid circular dependency
    from src.utils.mt5_connection import (
        connect_to_mt5_with_timeout,
        get_mt5_symbols,
        shutdown_mt5,
    )
    
    # allow_restart=False: 15 sn'lik kısa sorgu, soğuk açılışta IPC hatası alır; terminali
    # öldürürse /start'ın (veya bot_runner'ın) açmakta olduğu terminali de öldürür.
    # data_query: terminal zaten bu hesaptaysa (botu çalışıyor) oturuma dokunma
    ok, _is_timeout, detail, detailed_symbols = await asyncio.to_thread(
        read_account_symbols, connect_to_mt5_with_timeout, get_mt5_symbols, shutdown_mt5,
        account_config, 15, allow_restart=False, data_query=True,
    )

    if not ok:
        raise Exception(detail or "MT5 connection failed")
    if detailed_symbols is None:
        raise detail

    if detailed_symbols:
        store_cached_symbols(account_id, detailed_symbols, safe_log_fn)
    return detailed_symbols


async def get_or_fetch_symbols(account_id: str, safe_log_fn) -> list[dict]:
    """
    Main entry point: get cached symbols or fetch from MT5 with deduplication.
    Returns detailed symbols list (empty on failure).
    """
    # Lazy import to avoid circular dependency
    from src.api.helpers import _load_accounts
    
    # 1. Try cache first (immediate)
    cached, fresh = get_cached_symbols(account_id, safe_log_fn)
    if cached and fresh:
        return cached
    
    # 2. Find account config
    accounts = _load_accounts()
    account_config = next(
        (
            a
            for a in accounts
            if str(a.get("id")) == account_id or str(a.get("login")) == account_id
        ),
        None,
    )
    if not account_config:
        safe_log_fn(f"Account '{account_id}' not found for symbols fetch", type="warning")
        return cached or []  # Return stale cache if available

    # /start veya /stop bu hesapla meşgul: Start zaten MT5'e bağlanıp sembolleri
    # önbelleğe yazar. Paralel bir bağlantı MT5 kilidini tutup onun süresini yerdi.
    from src.utils.bot_watchdog import is_account_busy

    if is_account_busy(account_id):
        return cached or []

    # 3. Deduplicate in-flight requests
    with _IN_FLIGHT_LOCK:
        if account_id in _IN_FLIGHT:
            task = _IN_FLIGHT[account_id]
        else:
            task = asyncio.create_task(
                _fetch_and_cache_wrapper(account_id, account_config, safe_log_fn)
            )
            _IN_FLIGHT[account_id] = task
            # Arka planda biten görev de listeden silinmeli, yoksa cache bir daha yenilenmez
            task.add_done_callback(lambda t, aid=account_id: _forget_in_flight(aid, t))
    
    # 4. If we have stale cache, return it immediately while background fetch runs
    if cached:
        # Don't await - let background task update cache
        return cached
    
    # 5. No cache - wait for background task with timeout
    # shield: zaman aşımı ortak görevi iptal etmesin (diğer bekleyenler CancelledError almasın)
    try:
        return await asyncio.wait_for(asyncio.shield(task), timeout=20.0)
    except asyncio.TimeoutError:
        safe_log_fn(f"MT5 symbols fetch timeout for {account_id}", type="warning")
        return []
    except Exception as e:
        safe_log_fn(f"MT5 symbols fetch error for {account_id}: {e}", type="error")
        return []


def _forget_in_flight(account_id: str, task: asyncio.Task):
    with _IN_FLIGHT_LOCK:
        if _IN_FLIGHT.get(account_id) is task:
            _IN_FLIGHT.pop(account_id, None)


async def _fetch_and_cache_wrapper(account_id: str, account_config: dict, safe_log_fn) -> list[dict]:
    """Hataları loglar ve boş liste döner (arka plan görevinde yakalanmamış istisna kalmasın)."""
    try:
        symbols = await fetch_and_cache_symbols(account_id, account_config, safe_log_fn)
    except Exception as e:
        _LAST_FETCH_ERROR[account_id] = str(e)
        # account_id ile: hata hesabın robot loguna da yazılır (arayüz LogViewer'da görünür)
        safe_log_fn(
            f"Semboller MT5'ten alınamadı: {e}", type="error", account_id=account_id
        )
        return []
    _LAST_FETCH_ERROR.pop(account_id, None)
    return symbols


def get_symbols_fetch_error(account_id: str) -> str | None:
    """Bu hesabın son sembol çekimi başarısızsa hata metni, değilse None."""
    return _LAST_FETCH_ERROR.get(account_id)
