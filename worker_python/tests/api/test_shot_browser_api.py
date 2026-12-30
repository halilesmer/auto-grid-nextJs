"""FRM-92: Ölçüm uçları yalnız yöneticiye açıktır; hata 503 döner ve dosya yolu ya da adres taşımaz."""
import pytest

from src.utils import shot_browser as sb

pytestmark = pytest.mark.feature("FRM-92")
URLS = (("get", "/api/system/shot-browser"), ("post", "/api/system/shot-browser/measure"))


def test_endpoints_need_admin(client, monkeypatch):
    from src.api import auth, users_store

    monkeypatch.setattr(auth, "WORKER_API_KEY", "admin-" + "key-for-tests")
    monkeypatch.setattr(sb, "measure", lambda *a, **k: pytest.fail("yetkisiz ölçüm"))
    _, user_key = users_store.create_user("Anna")
    for method, url in URLS:
        assert getattr(client, method)(url).status_code == 401
        assert getattr(client, method)(url, headers={"X-API-Key": user_key}).status_code == 403


BODY = {"account_id": "acc-1", "symbol": "EURUSD", "theme": "dark"}


@pytest.fixture
def account(monkeypatch):
    from src.api import market

    monkeypatch.setattr(market, "_account_or_404", lambda account_id: {"server": "Demo"})
    monkeypatch.setattr(market, "_clock_now", lambda account_id, server: (1000.0, 0))


def test_status_and_measure(client, account, monkeypatch):
    monkeypatch.setattr(sb, "find_browser", lambda: "/home/someone/msedge")
    res = client.get(URLS[0][1])
    assert res.status_code == 200 and res.json()["browser"] == "msedge"
    monkeypatch.setattr(sb, "measure", lambda service, rates, account, symbol, now, offset, theme: {"symbol": symbol, "theme": theme, "peak_mb": 300})
    assert client.post(URLS[1][1], json=BODY).json() == {"symbol": "EURUSD", "theme": "dark", "peak_mb": 300}
    assert client.post(URLS[1][1], json={**BODY, "theme": "pink"}).status_code == 422


def test_measure_failure_is_503(client, account, monkeypatch):
    def fail(*_args, **_kw):
        raise sb.ShotError("no browser found")

    monkeypatch.setattr(sb, "measure", fail)
    res = client.post(URLS[1][1], json=BODY)
    assert res.status_code == 503 and "no browser" in res.json()["detail"]
