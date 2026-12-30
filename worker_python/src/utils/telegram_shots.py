"""FRM-94 (1229-A2.3): formasyon bildiriminin resmi. Tarama anında bildirimin formasyonu ve o zaman diliminin mumları bellekte tutulur (`keep`),
Telegram gönderimi sırasında resme çevrilir (`picture`).

- Resim ektir, mesaj onu beklemekten düşmez: her sorunda `None` döner ve bugünkü metin mesajı gider. Bir hatadan sonra `PAUSE_SEC` boyunca
  resim denenmez (bozuk bir tarayıcı her mesajı `LIMIT_SEC` geciktirmesin).
- Yalnız bellekte: worker yeniden başlarsa bekleyen mesaj metin olarak gider. Kayıt sayısı ve yaşı sınırlıdır; mum listeleri tarama ile
  ortaktır, kopyalanmaz. Kapatma: `TELEGRAM_FORMATION_IMAGE=0`.
"""
from __future__ import annotations

import os
import threading
import time
from collections import OrderedDict
from collections.abc import Callable

from src.utils import shot_browser
from src.utils.telegram_db import MAX_SINGLE_NOTICES
from src.utils.worker_obs import obs_log

MAX_KEPT = 24
MAX_BATCHES = 200
MAX_AGE_SEC = 1800.0
LIMIT_SEC = 25.0
PAUSE_SEC = 900.0

_lock = threading.Lock()
_kept: OrderedDict[int, dict] = OrderedDict()
_batches: OrderedDict[str, int] = OrderedDict()
_paused_until = 0.0


def enabled() -> bool:
    return os.environ.get("TELEGRAM_FORMATION_IMAGE", "1").strip().lower() not in ("0", "false", "no", "off")


def keep(entry_id: int, symbol: str, at: int, hit: dict, pages: list[dict], batch: str = "") -> None:
    """Bildirimin (geçmiş kaydı `entry_id`) resmi için gerekenler. `batch`: kullanıcının bu turu; bir turda `MAX_SINGLE_NOTICES`'tan çok
    bildirim tek özet metin olur, o turun kayıtları bırakılır (başkasının resmini depodan atmasınlar)."""
    if not enabled():
        return
    with _lock:
        if batch:
            _batches[batch] = _batches.get(batch, 0) + 1
            _batches.move_to_end(batch)
            while len(_batches) > MAX_BATCHES:
                _batches.popitem(last=False)
            if _batches[batch] > MAX_SINGLE_NOTICES:
                for key in [k for k, v in _kept.items() if v["batch"] == batch]:
                    del _kept[key]
                return
        _kept[entry_id] = {"batch": batch, "symbol": symbol, "at": at, "hit": hit, "pages": pages, "since": time.monotonic()}
        while len(_kept) > MAX_KEPT:
            _kept.popitem(last=False)


def give_back(entry_id: int, data: bytes) -> None:
    """Telegram "bekle" dedi (429): hazır resim sonraki deneme için kalır."""
    with _lock:
        _kept[entry_id] = {"batch": "", "png": data, "since": time.monotonic()}


def pause() -> None:
    """Bir süre resim yok, yalnız metin: her mesaj aynı hatayı beklemesin."""
    global _paused_until
    _paused_until = time.monotonic() + PAUSE_SEC


def picture(entry_id: int | None, prefs: Callable[[], dict | None]) -> bytes | None:
    """Kaydın resmi (PNG) ya da `None`. Kayıt bir kez kullanılır: yeniden denenen mesaj metin olarak gider."""
    with _lock:
        item = _kept.pop(entry_id, None)  # type: ignore[arg-type]
    now = time.monotonic()
    if item is None or not enabled() or now - item["since"] > MAX_AGE_SEC or now < _paused_until:
        return None
    if "png" in item:
        return item["png"]
    try:
        data, info = shot_browser.render(shot_browser.payload_of(item["symbol"], item["at"], item["hit"], item["pages"], prefs()), timeout=LIMIT_SEC, wait=5.0)
    except shot_browser.ShotBusy:
        return None
    except Exception as exc:  # noqa: BLE001  (resim yüzünden hiçbir bildirim düşmez)
        pause()
        obs_log.warning("[telegram] formation picture failed, text only: %s", exc if isinstance(exc, shot_browser.ShotError) else type(exc).__name__)
        return None
    obs_log.info("[telegram] formation picture: %s ms, %s MB", info.get("ms"), info.get("peak_mb"))
    return data
