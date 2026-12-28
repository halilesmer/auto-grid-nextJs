"""FRM-81: taramanın okudukları — favoriler dosyası (bulgu 1227-A3.38) ve kısa geçmiş (bulgu 1227-A3.13)."""
import json

import pytest

from src.api import favorites
from src.utils import formation_alarm_db as db
from tests.unit.test_formation_alarm_worker import ACC, h, hit, shared_deno_dir  # noqa: F401

pytestmark = pytest.mark.feature("FRM-81")

KEY = f"{ACC}|EURUSD"


@pytest.fixture
def fav_file(h, monkeypatch, tmp_path):
    """Gerçek favoriler okuyucusu, sahte yol."""
    path = tmp_path / "fav.json"
    path.write_text(json.dumps({"symbols": ["EURUSD"]}), encoding="utf-8")
    monkeypatch.setattr(favorites, "get_favorites_path", lambda account_id: str(path))
    h.worker._favorites_fn = None
    return path


def remember(h):
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    assert db.get_memory("admin", KEY, h.fingerprint()) is not None


@pytest.mark.parametrize("content", ["{", "[1]", '{"symbols": "EURUSD"}', "\udcff"])
def test_broken_favorites_keep_memory_and_are_read_again(h, fav_file, content, caplog):
    remember(h)
    fav_file.write_bytes(content.encode("utf-8", "surrogateescape"))
    h.next_slot()
    scans = h.scan_calls
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.run()
    assert db.get_memory("admin", KEY, h.fingerprint()) is not None
    assert h.scan_calls == scans and h.notices() == []
    assert "favorites unreadable" in caplog.text and ACC not in caplog.text
    assert h.worker.status()["users"]["admin"]["readable"] is False

    fav_file.write_text(json.dumps({"symbols": ["EURUSD"]}), encoding="utf-8")  # onarıldı: aynı dilimde yeniden okunur
    h.run()
    assert len(h.notices()) == 1


def test_locked_favorites_keep_memory(h, fav_file, monkeypatch):
    remember(h)

    def locked(*args, **kwargs):
        raise PermissionError("locked")

    monkeypatch.setattr("src.utils.atomic_json.open", locked, raising=False)
    monkeypatch.setattr("src.api.favorites.open", locked, raising=False)
    monkeypatch.setattr("src.utils.atomic_json.REPLACE_DELAY_SECONDS", 0)
    h.next_slot()
    h.run()
    assert db.get_memory("admin", KEY, h.fingerprint()) is not None


def test_missing_favorites_file_is_an_empty_list(h, fav_file):
    remember(h)
    fav_file.unlink()
    h.next_slot()
    h.run()
    assert db.get_memory("admin", KEY, h.fingerprint()) is None  # ürün artık favori değil
    assert h.worker.status()["users"]["admin"]["readable"] is True


def test_the_favorites_route_still_answers_a_broken_file_with_an_empty_list(tmp_path, monkeypatch):
    path = tmp_path / "fav.json"
    path.write_text("{", encoding="utf-8")
    monkeypatch.setattr(favorites, "get_favorites_path", lambda account_id: str(path))
    import asyncio

    assert asyncio.run(favorites.get_favorites(ACC))["symbols"] == []


# ------------------------------------------------------------ bulgu 13: kısa geçmiş

DAY = 86400
CUT = 300 * DAY  # D1 geçmişi pencerenin başından bu kadar sonra başlar


def short_d1(h, gap=None):
    """D1 cevabını değiştirir: `gap(page, a, b)`. Öteki zaman dilimleri tam."""
    real = h.get_rates

    def rates(account, symbol, tf, a, b, *args, **kwargs):
        page = real(account, symbol, tf, a, b, *args, **kwargs)
        if tf == "D1" and gap:
            gap(page, a, b)
        return page

    h.worker._get_rates = rates


def cut(page, lo, hi):
    """[lo, hi) içindeki mumları atar."""
    keep = [i for i, t in enumerate(page["t"]) if not lo <= t < hi]
    for k in ("t", "o", "h", "l", "c", "s"):
        page[k] = [page[k][i] for i in keep]


def missing(lo, hi, reason):
    return {"from": lo, "to": hi, "reason": reason, "checked_at": None}


def starts_late(reason="unavailable"):
    def gap(page, a, b):
        cut(page, a, a + CUT)
        page["missing"] = [missing(a, a + CUT, reason)]

    return gap


def form_then_validate(h):
    h.hits = [hit("ABCD", "H1", "forming", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.run()


@pytest.mark.parametrize("reason", [None, "unavailable"])
def test_short_history_is_scanned_and_notified_once(h, reason):
    short_d1(h, starts_late(reason) if reason else None)
    remember(h)
    assert h.notices() == []  # ilk görülen sessiz
    h.next_slot()
    h.hits = [hit("ABCD", "H1", "valid", ["A", "B", "C"])]
    h.run()
    h.next_slot()
    h.run()
    assert h.scan_calls == 3 and len(h.notices()) == 1


def test_history_start_split_into_several_ranges_is_scanned(h):
    def gap(page, a, b):  # market_sync büyük aralığı parça parça sınıflandırır
        cut(page, a, a + CUT)
        page["missing"] = [missing(a, a + 250 * DAY, "unavailable"), missing(a + 250 * DAY, a + CUT, "unavailable")]

    short_d1(h, gap)
    form_then_validate(h)
    assert h.scan_calls == 2 and len(h.notices()) == 1


@pytest.mark.parametrize("reason", ["syncing", "busy", "error"])
def test_other_reasons_at_the_start_still_stop_the_scan(h, reason):
    short_d1(h, starts_late(reason))
    form_then_validate(h)
    assert h.scan_calls == 0 and h.notices() == []


@pytest.mark.parametrize("where", ["middle", "end", "everything"])
def test_unavailable_elsewhere_still_stops_the_scan(h, where):
    def gap(page, a, b):
        lo, hi = {"middle": (a + 500 * DAY, a + 520 * DAY), "end": (page["t"][-1] - 10 * DAY, b), "everything": (a, b)}[where]
        cut(page, lo, hi)
        page["missing"] = [missing(lo, hi, "unavailable")]

    short_d1(h, gap)
    form_then_validate(h)
    assert h.scan_calls == 0 and h.notices() == []


def test_late_loaded_history_does_not_notify_again(h):
    short_d1(h, starts_late())
    form_then_validate(h)
    assert len(h.notices()) == 1
    short_d1(h)  # terminal eski geçmişi sonradan indirdi
    scans = h.scan_calls
    h.now += DAY  # D1 yeni mumla yeniden okunur
    h.run()
    assert h.scan_calls == scans + 1 and len(h.notices()) == 1
