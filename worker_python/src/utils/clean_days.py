# src/utils/clean_days.py
"""FRM-73 (1219-A1.4.1): M5-Anteil der sauberen Kerzen, je Brokertag gemerkt.

Ob eine M5-Kerze eine Rollover-Spitze ist, hängt nur von ihrem Brokertag ab (Median des Tages), eine Kerze M5…D1 liegt
in genau einem Tag. Der Anteil eines Tages ändert sich also nur, wenn M5-Kerzen dieses Tages geschrieben werden.

- Gemerkt wird nur ein Tag, dessen M5 vollständig in der Datenbank liegen (der Aufrufer prüft das): nie der laufende.
- `market_db.store_rates` ruft `forget` für jeden Tag, den es berührt. Kam das Schreiben erst nach dem Lesen des
  Aufrufers (`stamp`), nimmt `put` den alten Stand nicht mehr an.
- Nur im Speicher des API-Prozesses (dem einzigen Schreiber der Kerzen); nach einem Neustart wird einmal neu gerechnet.
"""
import threading
from collections import OrderedDict

DAY_SEC = 86400
MAX_CANDLES = 600_000  # ~200 Byte je Kerze (höchstens ~120 MB); 50 Alarm-Produkte brauchen ~500.000. Älteste Tage fallen zuerst heraus

_lock = threading.Lock()
_days: OrderedDict[tuple, dict[int, tuple]] = OrderedDict()  # (scope, tf_sec, point, Tag) → {Kerzenzeit: Anteil}
_written: dict[tuple, int] = {}  # (scope, Tag) → Zähler des letzten Schreibens
_clock = 0
_floor = 0  # Zähler beim letzten `clear`
_candles = 0


def stamp() -> int:
    """Vor dem Lesen der M5 nehmen und an `put` geben."""
    with _lock:
        return _clock


def get(scope: tuple, tf_sec: int, point, day: int) -> dict[int, tuple] | None:
    with _lock:
        key = (scope, tf_sec, point, day)
        parts = _days.get(key)
        if parts is not None:
            _days.move_to_end(key)
        return parts


def put(scope: tuple, tf_sec: int, point, day: int, parts: dict[int, tuple], since: int) -> None:
    global _candles
    with _lock:
        if since < max(_floor, _written.get((scope, day), 0)):
            return
        key = (scope, tf_sec, point, day)
        _drop(key)
        _days[key] = parts
        _candles += len(parts) + 1  # +1: auch ein leerer Tag (Wochenende) kostet Platz
        while _candles > MAX_CANDLES:
            _drop(next(iter(_days)))


def forget(scope: tuple, ranges: list[tuple[int, int]]) -> None:
    """M5 in diesen Bereichen [a, b) wurden geschrieben."""
    global _clock
    days = {d for a, b in ranges if b > a for d in range(a - a % DAY_SEC, b, DAY_SEC)}
    if not days:
        return
    with _lock:
        _clock += 1
        for d in days:
            _written[(scope, d)] = _clock
        for key in [k for k in _days if k[0] == scope and k[3] in days]:
            _drop(key)


def clear() -> None:
    """Datenbank ersetzt: nichts Gemerktes gilt mehr, auch keine laufende Rechnung."""
    global _clock, _floor, _candles
    with _lock:
        _clock += 1
        _floor = _clock
        _days.clear()
        _candles = 0


def size() -> int:
    with _lock:
        return len(_days)


def _drop(key: tuple) -> None:
    global _candles
    parts = _days.pop(key, None)
    if parts is not None:
        _candles -= len(parts) + 1
