"""FRM-80: Verwaltungs-Endpunkte des Scan-Dienstes (nur Administrator); measure liest Kerzen und scannt, ohne Alarm."""
import pytest

from src.utils import market_sync, scan_service
from src.utils.scan_service import ScanService
from tests.api.conftest import account
from tests.conftest import TEST_ACCOUNT_ID
from tests.scan_service_helpers import fake_get_rates, need_deno, shared_deno_dir  # noqa: F401

pytestmark = pytest.mark.feature("FRM-80")


def test_endpoints_need_admin(client, seed_accounts, monkeypatch):
    from src.api import auth, users_store

    monkeypatch.setattr(auth, "WORKER_API_KEY", "admin-" + "key-for-tests")
    _, user_key = users_store.create_user("Anna")
    seed_accounts(account())
    for method, url in (("get", "/api/system/scan-service"), ("post", "/api/system/scan-service/measure")):
        call = getattr(client, method)
        kwargs = {"json": {"account_id": TEST_ACCOUNT_ID, "symbol": "EURUSD"}} if method == "post" else {}
        assert call(url, **kwargs).status_code == 401
        assert call(url, headers={"X-API-Key": user_key}, **kwargs).status_code == 403


def test_status_without_deno_is_unavailable_not_an_error(client, monkeypatch):
    monkeypatch.setattr(scan_service, "find_deno", lambda: None)
    monkeypatch.setattr(scan_service, "_service", ScanService())
    res = client.get("/api/system/scan-service")
    assert res.status_code == 200 and res.json()["state"] == "unavailable"
    measure = client.post("/api/system/scan-service/measure", json={"account_id": TEST_ACCOUNT_ID, "symbol": "EURUSD"})
    assert measure.status_code in (404, 503)  # kein Konto angelegt: 404; sonst 503 (nicht verfügbar)


def test_measure_reads_candles_and_scans(client, seed_accounts, monkeypatch, shared_deno_dir):
    need_deno()
    seed_accounts(account())
    svc = ScanService(deno_dir=shared_deno_dir)
    monkeypatch.setattr(scan_service, "_service", svc)
    monkeypatch.setattr(market_sync, "get_rates", fake_get_rates)
    try:
        res = client.post("/api/system/scan-service/measure", json={"account_id": TEST_ACCOUNT_ID, "symbol": "EURUSD"})
        assert res.status_code == 200, res.text
        body = res.json()
        assert set(body) == {"read_ms", "scan_ms", "round_trip_ms", "hits", "gap", "bars"}
        assert all(n > 0 for n in body["bars"].values()) and set(body["bars"]) == {"D1", "H4", "H1", "M15", "M5"}
        status = client.get("/api/system/scan-service").json()
        assert status["state"] == "ready" and status["deno_version"]
        assert [j["cmd"] for j in status["recent_jobs"]][-2:] == ["plan", "scan"]
        assert client.post("/api/system/scan-service/measure", json={"account_id": TEST_ACCOUNT_ID, "symbol": " "}).status_code == 400
        assert client.post("/api/system/scan-service/measure", json={"account_id": "999", "symbol": "EURUSD"}).status_code == 404
    finally:
        svc.close()


@pytest.mark.feature("FRM-81")
def test_formation_alarm_status_is_admin_only_and_off_by_default(client, monkeypatch):
    from src.api import auth, users_store

    monkeypatch.delenv("FORMATION_ALARM_WORKER", raising=False)
    monkeypatch.setattr(auth, "WORKER_API_KEY", "admin-" + "key-for-tests")
    _, user_key = users_store.create_user("Anna")
    assert client.get("/api/system/formation-alarm").status_code == 401
    assert client.get("/api/system/formation-alarm", headers={"X-API-Key": user_key}).status_code == 403
    res = client.get("/api/system/formation-alarm", headers={"X-API-Key": auth.WORKER_API_KEY})
    assert res.status_code == 200 and res.json()["enabled"] is False and res.json()["max_products"] == 50
