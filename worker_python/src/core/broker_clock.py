# src/core/broker_clock.py
"""Broker saatinin UTC'ye farkı: motorun tek kaynağı (1228-A8.1).

`tick.time_msc` broker saatindedir, `clock.wall()` UTC. Bir tick'in yaşını ölçen her yer (`is_market_open`,
spread koruması) farkı buradan alır.

- Farkı yalnız ilerleyen tick'ler kanıtlar: aynı sembolde iki ayrı tick, ikisi de aynı yarım saatlik farkla en çok
  2 sn eski. Tek tick kanıt değildir: 3 saatlik bir tick, UTC+3'te fark 0 gibi görünür.
- Ölçüm bitmez. Başka bir fark en az SWITCH_SEC boyunca kanıtlanırsa ve arada eski farka uyan taze tick gelmezse
  yeni farka geçilir (yaz/kış saati, yanlış öğrenilmiş fark). Yeniden başlatma gerekmez.
- Farktan bağımsız sınır: aynı tick ne zamandır görülüyorsa en az o kadar eskidir.
- Tick'in değiştiği görüldüyse piyasa canlıdır. Fark bilinmiyorken ilk okunan tick, ancak hiçbir yarım saatlik
  farkla taze olamıyorsa eski sayılır.

Fark diske yazılmaz; her bot süreci yeniden ölçer.
"""
import math
import threading
from typing import NamedTuple

STEP_SEC = 1800
OFFSET_RANGE = (-12 * 3600, 14 * 3600)
PROOF_LAG_SEC = 2  # kanıt sayılan tick'in en büyük yaşı
PROOF_WINDOW_SEC = 600  # iki kanıt arasındaki en uzun süre
SWITCH_SEC = 30  # bilinen farkı değiştirmek için gereken kanıt süresi
QUOTE_AGE_SEC = 60  # spread korumasının tick yaşı sınırı (ENG-31)
SKEW_SEC = 60  # VPS saati geri kalmışsa tick biraz "gelecekte" görünür
UNKNOWN_LOG_SEC = 300


def tick_stamp(tick):
    """Tick zamanı (broker saati, saniye); okunamıyorsa None."""
    stamp = (getattr(tick, "time_msc", 0) or 0) / 1000 or getattr(tick, "time", 0)
    if not isinstance(stamp, (int, float)) or not math.isfinite(stamp) or stamp <= 0:
        return None
    return stamp


class Reading(NamedTuple):
    """Bir tick okumasının zamanı. `wall` UTC, `stamp` broker saati."""

    stamp: float
    wall: float
    offset: int | None  # kanıtlanmış fark
    broker_wall: float | None  # yaş hesabı için broker saati; None: bilinmiyor
    unchanged: float  # bu tick kaç saniyedir aynı
    change: int  # görülen son değişim: +1 daha yeni tick, -1 tick zamanı geri gitti, 0 değişim görülmedi

    @property
    def residual(self) -> float:
        """Tick'in herhangi bir yarım saatlik farkla olabilecek en küçük yaşı."""
        return (self.wall - self.stamp + SKEW_SEC) % STEP_SEC - SKEW_SEC

    def is_live(self, limit: float) -> bool:
        """Tick en çok `limit` saniyelik mi? Belirsizlik bot'u durdurmaz: kesin eski değilse True."""
        if self.unchanged > limit:
            return False
        if self.offset is not None and self.wall + self.offset - self.stamp <= limit:
            return True
        # Yeni gelen tick canlı piyasadır; yaşı eski görünüyorsa saat yanlıştır (yaz/kış saati, kayan VPS saati)
        if self.change > 0:
            return True
        return (self.offset is None or self.change < 0) and self.residual <= limit

    @property
    def ahead(self) -> bool:
        """Tick biraz "gelecekte": VPS saati geri kalmış. Piyasa durgun değil, saat hatalı."""
        base = self.wall if self.broker_wall is None else self.broker_wall
        return self.unchanged <= QUOTE_AGE_SEC and -SKEW_SEC <= base - self.stamp < 0


def _utc_label(offset: int) -> str:
    return f"UTC{offset / 3600:+g}"


class BrokerClock:
    def __init__(self):
        self._lock = threading.RLock()
        self._forget(None)

    def _forget(self, account):
        self.account = account
        self.offset = None
        self._candidates = {}  # sembol → (tick zamanı, UTC, fark): kanıtın ilk yarısı
        self._seen = {}  # sembol → (tick zamanı, ilk görüldüğü UTC, son değişim)
        self._since = None
        self._unknown_logged = False

    def observe(self, account, symbol, tick, wall) -> Reading | None:
        """Tick'i kaydeder, farkı gerekirse yeniden ölçer. Hesap okunamadıysa son bilinen hesap geçerlidir."""
        stamp = tick_stamp(tick)
        with self._lock:
            if account is not None:
                identity = (account.login, getattr(account, "server", None))
                if identity != self.account:
                    self._forget(identity)
            if stamp is None:
                self._candidates.pop(symbol, None)
                return None
            unchanged, change = self._track(symbol, stamp, wall)
            self._measure(symbol, stamp, wall, unchanged)
            self._log_if_unknown(wall)
            if self.offset is not None:
                broker_wall = wall + self.offset
            elif 0 <= wall - stamp <= QUOTE_AGE_SEC and unchanged <= QUOTE_AGE_SEC and not any(
                    offset and wall - seen <= QUOTE_AGE_SEC for _, seen, offset in self._candidates.values()):
                broker_wall = wall  # UTC'li broker: kanıt gelene kadar geçici, kilitlenmez
            else:
                broker_wall = None
            return Reading(stamp, wall, self.offset, broker_wall, unchanged, change)

    def _track(self, symbol, stamp, wall):
        previous = self._seen.get(symbol)
        if previous is None:
            self._seen[symbol] = (stamp, wall, 0)
        elif previous[0] != stamp:
            self._seen[symbol] = (stamp, wall, 1 if stamp > previous[0] else -1)
        elif wall < previous[1]:  # VPS saati geri alındı
            self._seen[symbol] = (stamp, wall, previous[2])
        _, first, change = self._seen[symbol]
        return wall - first, change

    def _measure(self, symbol, stamp, wall, unchanged):
        if self.offset is not None and unchanged <= QUOTE_AGE_SEC and 0 <= wall + self.offset - stamp <= QUOTE_AGE_SEC:
            self._candidates.clear()  # taze tick bilinen farkı doğruluyor
            return
        offset = round((stamp - wall) / STEP_SEC) * STEP_SEC
        if offset == self.offset or not OFFSET_RANGE[0] <= offset <= OFFSET_RANGE[1]:
            return
        if not 0 <= wall + offset - stamp <= PROOF_LAG_SEC:
            return
        first = self._candidates.get(symbol)
        if first is not None and first[2] == offset and first[0] <= stamp and wall - first[1] <= PROOF_WINDOW_SEC:
            needed = 1 if self.offset is None else SWITCH_SEC
            if stamp - first[0] >= 1 and wall - first[1] >= needed:
                self._set(offset)
            return
        self._candidates[symbol] = (stamp, wall, offset)

    def _set(self, offset):
        from src.core.grid_helpers import log_message

        previous, self.offset = self.offset, offset
        self._candidates.clear()
        if previous is None:
            log_message(f"Broker saat farkı ölçüldü: {_utc_label(offset)}")
        else:
            log_message(f"Broker saat farkı değişti: {_utc_label(previous)} → {_utc_label(offset)}", "WARN")

    def _log_if_unknown(self, wall):
        if self._since is None or wall < self._since:
            self._since = wall
        if self.offset is None and not self._unknown_logged and wall - self._since >= UNKNOWN_LOG_SEC:
            from src.core.grid_helpers import log_message

            self._unknown_logged = True
            log_message("Broker saat farkı henüz ölçülemedi (piyasa kapalı olabilir). Bot çalışmaya devam ediyor; "
                        "spread koruması açık kurulumlar ölçüme kadar giriş yapmayabilir.", "WARN")
