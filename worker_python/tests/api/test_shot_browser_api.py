"""FRM-92: Ölçüm uçları yalnız yöneticiye açıktır; hata 503 döner ve dosya yolu ya da adres taşımaz."""
import pytest

from src.utils import shot_browser as sb

pytestmark = pytest.mark.feature("FRM-92")
URLS = (("get", "/api/system/shot-browser"), ("post", "/api/system/shot-browser/measure"))


def test_endpoints_need_admin(client, monkeypatch):
    from src.api import auth, users_store

    monkeypatch.setattr(auth, "WORKER_API_KEY", "admin-" + "key-for-tests")
    monkeypatch.setattr(sb, "measure", lambda: pytest.fail("yetkisiz ölçüm"))
    _, user_key = users_store.create_user("Anna")
    for method, url in URLS:
        assert getattr(client, method)(url).status_code == 401
        assert getattr(client, method)(url, headers={"X-API-Key": user_key}).status_code == 403


def test_status_and_measure(client, monkeypatch):
    monkeypatch.setattr(sb, "find_browser", lambda: "/home/someone/msedge")
    res = client.get(URLS[0][1])
    assert res.status_code == 200 and res.json()["browser"] == "msedge"
    monkeypatch.setattr(sb, "measure", lambda: {"ms": 900, "bytes": 5, "peak_mb": 300, "processes": 4, "free_mb_before": 1, "free_mb_low": 1})
    assert client.post(URLS[1][1]).json()["peak_mb"] == 300


def test_measure_failure_is_503(client, monkeypatch):
    monkeypatch.setattr(sb, "find_browser", lambda: None)
    res = client.post(URLS[1][1])
    assert res.status_code == 503 and "no browser" in res.json()["detail"]
