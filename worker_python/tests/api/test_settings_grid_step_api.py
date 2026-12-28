"""ENG-36: kayıtta geçersiz ızgara adımı (karar 1228-A6.1 = B: yalnız yeni ya da değişen reddedilir)."""

import json

import pytest

from tests.helpers import make_zone

pytestmark = pytest.mark.feature("ENG-36")

ACC = "1"


def _zone(zid="a", **overrides):
    return make_zone(id=zid, **overrides)


def _save(client, zones):
    return client.post(f"/api/settings/{ACC}", json={"settings": {"ZONES": zones}})


def _stored(client):
    data = client.get(f"/api/settings/{ACC}").json()["settings"]
    return [zone for group in data.get("SYMBOLS", []) for zone in group["setups"]]


def _write_file(worker_dir, zones):
    path = worker_dir / "configs" / f"settings_{ACC}.json"
    path.write_text(json.dumps({"ZONES": zones}), encoding="utf-8")


@pytest.mark.parametrize("bad", [0, -0.1, None, "", "x", True, 4e-8])
def test_new_invalid_step_is_rejected(client, bad):
    response = _save(client, [_zone(grid_step=bad)])

    assert response.status_code == 422
    assert "USOUSD" in response.json()["detail"]
    assert "setup 1" in response.json()["detail"]
    assert "grid_step" in response.json()["detail"]
    assert _stored(client) == []


def test_valid_step_changed_to_invalid_is_rejected(client):
    assert _save(client, [_zone(grid_step=0.1)]).status_code == 200

    assert _save(client, [_zone(grid_step=0)]).status_code == 422
    assert _stored(client)[0]["grid_step"] == 0.1


def test_names_the_broken_setup_and_field(client):
    broken = _zone("b", order_type="BOTH", sync_buy_sell=False, sell_grid_step=0)

    detail = _save(client, [_zone("a"), broken]).json()["detail"]

    assert "setup 2" in detail and "sell_grid_step" in detail


@pytest.mark.parametrize("overrides", [
    {"entry_mode": "fractal", "grid_step": 0},
    {"order_type": "BUY", "sync_buy_sell": False, "sell_grid_step": 0},
    {"order_type": "SELL", "sync_buy_sell": False, "grid_step": 0},  # motor SELL'de sell_grid_step okur
])
def test_step_the_engine_does_not_read_is_accepted(client, overrides):
    assert _save(client, [_zone(**overrides)]).status_code == 200


def test_sell_only_unsynced_checks_the_step_the_engine_reads(client):
    response = _save(client, [_zone(order_type="SELL", sync_buy_sell=False, sell_grid_step=0)])

    assert response.status_code == 422
    assert "sell_grid_step" in response.json()["detail"]


def test_amount_mode_needs_an_amount(client):
    assert _save(client, [_zone(step_by_loss=True, grid_step=0)]).status_code == 422


def test_stored_invalid_step_does_not_block_pausing_another_zone(client, worker_dir):
    _write_file(worker_dir, [_zone("old", grid_step=0, magic=200001), _zone("ok", magic=200002)])

    response = _save(client, [_zone("old", grid_step=0, magic=200001), _zone("ok", magic=200002, is_active=False)])

    assert response.status_code == 200
    assert [zone["is_active"] for zone in _stored(client)] == [True, False]


def test_stored_invalid_step_allows_changing_other_fields_of_that_zone(client, worker_dir):
    _write_file(worker_dir, [_zone("old", grid_step=0)])

    assert _save(client, [_zone("old", grid_step=0, take_profit=0.5)]).status_code == 200


def test_stored_invalid_step_changed_to_another_invalid_is_rejected(client, worker_dir):
    _write_file(worker_dir, [_zone("old", grid_step=0)])

    assert _save(client, [_zone("old", grid_step=-1)]).status_code == 422


def test_identity_not_position(client, worker_dir):
    _write_file(worker_dir, [_zone("old", grid_step=0), _zone("ok")])

    # sıra değişti: eski bozuk bölge kimliğiyle eşlenir; yeni bir bozuk bölge eski sıraya gelse de reddedilir
    r = _save(client, [_zone("ok"), _zone("old", grid_step=0)])
    assert r.status_code == 200, r.json()
    assert _save(client, [_zone("new", grid_step=0), _zone("ok")]).status_code == 422


def test_stored_invalid_step_with_corrected_value_is_saved(client, worker_dir):
    _write_file(worker_dir, [_zone("old", grid_step=0)])

    assert _save(client, [_zone("old", grid_step=0.2)]).status_code == 200
    assert _stored(client)[0]["grid_step"] == 0.2
