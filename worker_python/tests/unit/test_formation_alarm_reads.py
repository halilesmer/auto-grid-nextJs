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
