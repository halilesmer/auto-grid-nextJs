"""Silinen hesap numarasının eski verisi yeni sahibe geçmez (1227-A3.18, USR-03).

Hesap silinince verisi kalır (1107-A6.3); aynı sahip numarayı yeniden açarsa hepsini geri alır. Başka bir sahip
açarsa (ya da eski sahip bilinmiyorsa) veri silinmez, numaradan ayrılır:

- dosyalar `data/detached_accounts/<hesap>/<zaman>-<eski sahip>/` altına aynı göreli yolla taşınır (API bu klasörü okumaz)
- formasyon geçmişi (SQLite) aynı dosyada kalır, `account_id` sütunu "<hesap>~<zaman>-<eski sahip>" olur

Sembol önbelleğindeki kayıt (broker_symbols.json) silinir; MT5'ten yeniden okunur. `detached.json` ne taşındığını yazar; geri alma elle yapılır (docs/mehrbenutzer.md). Deal arşivi (`market_db.claim_account`)
ve hesap medyası (`account_media.claim_account`) kendi kurallarını uygular.
"""
import glob
import os
import re
import shutil
import time
import uuid
from datetime import datetime, timezone
from typing import Optional

from src.utils import formation_history_db, paths
from src.utils.atomic_json import atomic_write_json
from src.utils.mt5_helpers import forget_cached_symbols

DETACHED_DIRNAME = "detached_accounts"
MOVE_RETRIES = 5
MOVE_DELAY_SECONDS = 0.05


def _has_files(path: str) -> bool:
    return os.path.isfile(path) or any(files for _, _, files in os.walk(path))


def account_paths(account_id: str) -> list[str]:
    """Bu hesap numarasına bağlı var olan dosya ve klasörler. Yeni bir hesap dosyası türü buraya da eklenir.

    data/ altında adlar tek tek yazılır: `*_<hesap>.json` deseni `user_prefs_u_<rakamlar>.json` dosyasını da yakalardı.
    """
    acc = paths.safe_account_id(account_id)
    if acc != str(account_id):
        raise ValueError("invalid account id")
    patterns = [
        (paths.CONFIGS_DIR, f"settings_{acc}.json"),
        (paths.CONFIGS_DIR, f"settings_{acc}_*.json"),
        (paths.CONFIGS_DIR, f"favorites_{acc}.json"),
        (os.path.join(paths.CONFIGS_DIR, "backup"), f"settings_{acc}.*"),
        (os.path.join(paths.CONFIGS_DIR, "backup"), f"settings_{acc}_*"),
        (paths.DATA_DIR, f"state_{acc}.json"),
        (paths.DATA_DIR, f"fractal_state_{acc}.json"),
        (paths.DATA_DIR, f"spread_state_{acc}.json"),
        (paths.DATA_DIR, f"stops_{acc}.json"),
        (paths.DATA_DIR, f"ui_prefs_{acc}.json"),
        (os.path.join(paths.DATA_DIR, "turns"), acc),
        (paths.LOGS_DIR, acc),
    ]
    found: list[str] = []
    for directory, pattern in patterns:
        found += sorted(glob.glob(os.path.join(glob.escape(directory), pattern)))
    # Eski düzen ve WS yayını (err_<hesap>.log, met_<hesap>.json): kalan dosyayı ilk bot başlangıcı yeni sahibin klasörüne taşırdı
    found += paths.root_log_files(acc)
    return [p for p in found if _has_files(p)]


def _move(source: str, target: str) -> None:
    """Aynı disk içinde taşır. Windows: dosyayı o an okuyan bir süreç taşımayı kısa süre engelleyebilir."""
    os.makedirs(os.path.dirname(target), exist_ok=True)
    for attempt in range(MOVE_RETRIES):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if attempt == MOVE_RETRIES - 1:
                raise
            time.sleep(MOVE_DELAY_SECONDS * (attempt + 1))


def claim_account(account_id: str, owner: Optional[str], previous_owner: Optional[str]) -> bool:
    """Hesap bu numarayla açıldı ya da adlandırıldı. True = eski veri ayrıldı.

    `previous_owner`: silinen hesabın sahibi ("" = yönetici), None = bilinmiyor. Bilinmeyen sahipte veriyi yalnız
    yönetici alır (o zaten her hesabı görür). Taşıma hatası yükselir: çağıran hesabı oluşturmaz (fail-closed).
    """
    if (previous_owner or "") == (owner or ""):
        return False
    label = "unknown" if previous_owner is None else re.sub(r"[^A-Za-z0-9_-]", "_", previous_owner)[:40] or "admin"
    name = f"{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}-{label}-{uuid.uuid4().hex[:6]}"
    forget_cached_symbols(account_id)
    sources = account_paths(account_id)
    history_rows = formation_history_db.count_rows(account_id)
    if not sources and not history_rows:
        return False
    history_key = f"{account_id}~{name}"
    directory = os.path.join(paths.DATA_DIR, DETACHED_DIRNAME, str(account_id), name)
    os.makedirs(directory)
    # configs/, data/ ve logs/ yan yanadır; göreli yol geri almayı kolaylaştırır
    root = os.path.dirname(paths.DATA_DIR)
    moves = [(path, os.path.relpath(path, root)) for path in sources]
    # Önce kayıt, sonra taşıma: geri alınamayan yarım bir taşıma da izlenebilir
    atomic_write_json(os.path.join(directory, "detached.json"), {
        "account_id": str(account_id),
        "previous_owner": previous_owner,
        "paths": [rel.replace(os.sep, "/") for _, rel in moves],
        "formation_history_key": history_key if history_rows else None,
        "formation_history_rows": history_rows,
    })
    done: list[tuple[str, str]] = []
    try:
        for path, rel in moves:
            target = os.path.join(directory, rel)
            _move(path, target)
            done.append((path, target))
        formation_history_db.detach_account(account_id, history_key)
    except BaseException:
        # Hesap oluşmayacak: eski sahip numarayı yeniden açarsa verisi yerinde olmalı
        _move_back(done, directory)
        raise
    return True


def _move_back(done: list[tuple[str, str]], directory: str) -> None:
    """Taşınanları yerine koyar. Biri dönmezse klasör ve `detached.json` elle geri alma için kalır."""
    failed = False
    for path, target in reversed(done):
        try:
            _move(target, path)
        except OSError as exc:
            failed = True
            print(f"⚠️ [ACCOUNTS] Ayrılan dosya geri taşınamadı: {type(exc).__name__}: {exc}")
    if not failed:
        shutil.rmtree(directory, ignore_errors=True)  # yalnız detached.json ve boş klasörler
