"""SYS-21: CORS-Preflight-Antworten tragen max-age 7200 (1202-A12.8)."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from main import add_cors_middleware


def _preflight(origins, origin):
    app = FastAPI()
    add_cors_middleware(app, origins)
    return TestClient(app).options(
        "/x", headers={"Origin": origin, "Access-Control-Request-Method": "GET"}
    )


@pytest.mark.feature("SYS-21")
def test_preflight_max_age_joker_origin():
    res = _preflight(["*"], "http://localhost:3000")
    assert res.status_code == 200
    assert res.headers["access-control-max-age"] == "7200"


@pytest.mark.feature("SYS-21")
def test_preflight_max_age_erlaubte_origins():
    res = _preflight(["http://localhost:3000"], "http://localhost:3000")
    assert res.status_code == 200
    assert res.headers["access-control-max-age"] == "7200"
