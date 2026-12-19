"""Hilfen für die Tests des Scan-Dienstes (FRM-80)."""
import math
import os

import pytest

from src.utils.scan_service import ScanService, find_deno


def need_deno() -> str:
    """Deno-Pfad. In CI (CI=true) ist ein fehlendes Deno ein Fehler, lokal wird übersprungen."""
    found = find_deno()
    if found is None:
        if os.environ.get("CI"):
            pytest.fail("deno binary missing in CI (pip install -r requirements-dev.txt)")
        pytest.skip("deno binary not found (pip install deno)")
    return found


def mid(t: float) -> float:
    return 97 + 2 * math.sin(t / 43200) + 0.3 * math.sin(t / 2700)


def mock_page(tf_sec: int, a: int, b: int, point: float = 0.001, live_from=None) -> dict:
    """Eine Antwortseite wie `market_sync.get_rates(clean=True)` (Sinuskurve, Wochenende nur bei D1)."""
    t, o, h, l, c, s = [], [], [], [], [], []
    x = -(-a // tf_sec) * tf_sec
    while x < b:
        wd = (x // 86400 + 4) % 7  # 0 = Sonntag (1970-01-01 war ein Donnerstag)
        if tf_sec >= 86400 or wd not in (0, 6):
            op, cl = mid(x), mid(x + tf_sec)
            t.append(x)
            o.append(round(op, 3))
            h.append(round(max(op, cl) + 0.05, 3))
            l.append(round(min(op, cl) - 0.05, 3))
            c.append(round(cl, 3))
            s.append(10)
        x += tf_sec
    return {"t": t, "o": o, "h": h, "l": l, "c": c, "s": s, "live_from": live_from, "digits": 3, "point": point,
            "next_from": None, "missing": [], "db_full": False}


TF_SEC = {"D1": 86400, "H4": 14400, "H1": 3600, "M15": 900, "M5": 300}


def fake_get_rates(account, symbol, timeframe, a, b, busy=False, tick_spread=False, tick_replay=False, clean=False):
    assert clean is True
    return mock_page(TF_SEC[timeframe], a, b)


@pytest.fixture(scope="session")
def shared_deno_dir(tmp_path_factory):
    return str(tmp_path_factory.mktemp("deno-dir"))


@pytest.fixture
def service(shared_deno_dir):
    need_deno()
    svc = ScanService(deno_dir=shared_deno_dir)
    yield svc
    svc.close()
