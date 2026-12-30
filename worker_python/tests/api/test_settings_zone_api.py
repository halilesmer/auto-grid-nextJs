"""ZON-11: tek bölge kaydı ve duraklatma (POST /api/settings/{id}/zone, denetim 1227-A3 bulgu 9)."""

import asyncio
import json
import secrets
import time

import pytest

from tests.api.conftest import account
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import make_zone

pytestmark = pytest.mark.feature("ZON-11")

ACC = TEST_ACCOUNT_ID
URL = f"/api/settings/{ACC}/zone"


def _zone(zid, **overrides):
    return make_zone(id=zid, **overrides)


def _save_all(client, zones):
    assert client.post(f"/api/settings/{ACC}", json={"settings": {"ZONES": zones}}).status_code == 200


def _stored(client):
    data = client.get(f"/api/settings/{ACC}").json()["settings"]
    return {zone["id"]: {**zone, "symbol": group["symbol"]} for group in data.get("SYMBOLS", []) for zone in group["setups"]}


def _path(worker_dir):
    return worker_dir / "configs" / f"settings_{ACC}.json"


def _slow_read(monkeypatch):
    """Okuma yavaşlatılır: kilit olmasa iki istek aynı eski hâli okur."""
    from src.api import settings as settings_api

    real_read = settings_api.read_json_for_write

    def slow(target):
        data = real_read(target)
        time.sleep(0.1)
        return data

    monkeypatch.setattr(settings_api, "read_json_for_write", slow)


def test_is_active_aendert_nur_diese_zone(client):
    _save_all(client, [_zone("a"), _zone("b", symbol="XAUUSD", lot_size=0.02)])
    before = _stored(client)

    response = client.post(URL, json={"id": "a", "is_active": False})

    assert response.status_code == 200
    after = _stored(client)
    assert after["a"] == {**before["a"], "is_active": False}
    assert after["b"] == before["b"]
    assert response.json()["zone_ids"] == ["a", "b"]


def test_zone_speichern_ersetzt_und_haengt_neue_an(client):
    _save_all(client, [_zone("a"), _zone("b", symbol="XAUUSD")])
    magics = {zid: zone["magic"] for zid, zone in _stored(client).items()}

    assert client.post(URL, json={"id": "a", "zone": _zone("a", lot_size=0.05, magic=999999)}).status_code == 200
    added = client.post(URL, json={"id": "c", "zone": _zone("c")})

    assert added.status_code == 200
    # Gruplama aynen: yeni bölge kendi sembolünün sonuna girer
    assert added.json()["zone_ids"] == ["a", "c", "b"]
    stored = _stored(client)
    assert stored["a"]["lot_size"] == 0.05
    assert (stored["a"]["magic"], stored["b"]["magic"]) == (magics["a"], magics["b"])
    assert stored["c"]["magic"] not in magics.values()


def test_andere_einstellungen_bleiben(client):
    _save_all(client, [_zone("a")])
    client.post(f"/api/settings/{ACC}", json={"settings": {"LOOP_INTERVAL_SECONDS": 7}})

    assert client.post(URL, json={"id": "a", "is_active": False}).status_code == 200

    assert client.get(f"/api/settings/{ACC}").json()["settings"]["LOOP_INTERVAL_SECONDS"] == 7


@pytest.mark.parametrize("second", ["zone", "all"])
def test_gleichzeitige_anfragen_verlieren_nichts(client, monkeypatch, second):
    """İki eşzamanlı tek-bölge isteği; ve tek-bölge isteği ile „hepsini kaydet“."""
    from src.api import settings as settings_api
    from src.api.models import SettingsPayload, ZonePayload

    _save_all(client, [_zone("a"), _zone("b")])
    _slow_read(monkeypatch)
    # asyncio.Lock ilk beklemede olay döngüsüne bağlanır; canlıda tek döngü, testlerde her asyncio.run yeni döngü
    monkeypatch.setattr(settings_api, "_save_locks", {})

    async def both():
        other = (
            settings_api.update_zone(ACC, ZonePayload(id="b", is_active=False))
            if second == "zone"
            else settings_api.update_settings(ACC, SettingsPayload(settings={"LOOP_INTERVAL_SECONDS": 9}))
        )
        await asyncio.gather(settings_api.update_zone(ACC, ZonePayload(id="a", is_active=False)), other)

    asyncio.run(both())

    stored = _stored(client)
    assert stored["a"]["is_active"] is False
    if second == "zone":
        assert stored["b"]["is_active"] is False
    else:
        assert client.get(f"/api/settings/{ACC}").json()["settings"]["LOOP_INTERVAL_SECONDS"] == 9


def test_unlesbare_datei_wird_nicht_geschrieben(client, worker_dir):
    _path(worker_dir).write_bytes(b"{kaputt")

    response = client.post(URL, json={"id": "a", "zone": _zone("a")})

    assert response.status_code == 500
    assert _path(worker_dir).read_bytes() == b"{kaputt"


def test_alter_ungueltiger_schritt_einer_anderen_zone_blockiert_nicht(client, worker_dir):
    _path(worker_dir).write_text(json.dumps({"ZONES": [_zone("a"), _zone("b", grid_step=0)]}), encoding="utf-8")

    assert client.post(URL, json={"id": "a", "is_active": False}).status_code == 200
    # Kendi geçersiz adımı olan bölge de duraklatılabilir (değer değişmedi)
    assert client.post(URL, json={"id": "b", "is_active": False}).status_code == 200
    assert _stored(client)["b"]["grid_step"] == 0


def test_neuer_ungueltiger_schritt_wird_abgelehnt(client):
    _save_all(client, [_zone("a")])

    response = client.post(URL, json={"id": "a", "zone": _zone("a", grid_step=0)})

    assert response.status_code == 422
    assert "grid_step" in response.json()["detail"]
    assert _stored(client)["a"]["grid_step"] == 0.1


def test_verschachtelte_alte_datei_verliert_keine_zone(client, worker_dir):
    _path(worker_dir).write_text(json.dumps({"settings": {"ZONES": [_zone("a"), _zone("b")]}}), encoding="utf-8")

    assert client.post(URL, json={"id": "a", "is_active": False}).status_code == 200

    stored = _stored(client)
    assert sorted(stored) == ["a", "b"]
    assert stored["a"]["is_active"] is False


def test_reihenfolge_der_bot_zustaende_zieht_mit(client, worker_dir):
    """Yeni bölge ortadaki gruba girince durmuş botun sıra anahtarlı durumu taşınır."""
    from src.utils.paths import get_ui_state_path

    _save_all(client, [_zone("a"), _zone("b", symbol="XAUUSD")])
    assert client.post(f"/api/ui-state/{ACC}", json={"settings": {"states": {"1": "PAUSE"}}}).status_code == 200

    assert client.post(URL, json={"id": "c", "zone": _zone("c")}).status_code == 200

    with open(get_ui_state_path(ACC), encoding="utf-8") as f:
        assert json.load(f) == {"2": "PAUSE"}


@pytest.mark.parametrize("body", [
    {"id": "fehlt", "is_active": False},
])
def test_unbekannte_zone_ist_404_und_schreibt_nichts(client, worker_dir, body):
    _save_all(client, [_zone("a")])
    before = _path(worker_dir).read_bytes() if _path(worker_dir).exists() else None

    response = client.post(URL, json=body)

    assert response.status_code == 404
    assert response.json()["detail"] == "Zone not found"
    assert before is None or _path(worker_dir).read_bytes() == before


@pytest.mark.parametrize("body", [
    {"id": "a"},
    {"id": "a", "is_active": False, "zone": {"id": "a", "symbol": "X"}},
    {"id": "", "is_active": False},
    {"id": "a", "zone": {"id": "b", "symbol": "X"}},
    {"id": "a", "zone": {"id": "a"}},
    {"id": "a", "zone": {"id": "a", "symbol": 3}},
])
def test_kaputte_anfrage_ist_422(client, body):
    _save_all(client, [_zone("a")])
    before = _stored(client)

    assert client.post(URL, json=body).status_code == 422
    assert _stored(client) == before


def test_fremdes_konto_ist_404(client, monkeypatch, seed_accounts):
    import src.api.auth as auth
    from src.api import users_store

    monkeypatch.setattr(auth, "WORKER_API_KEY", secrets.token_urlsafe(24))
    anna, _ = users_store.create_user("Anna")
    _, ben_key = users_store.create_user("Ben")
    seed_accounts(account(ACC, owner=anna["id"]))

    response = client.post(URL, json={"id": "a", "is_active": False}, headers={"X-API-Key": ben_key})

    assert response.status_code == 404
    assert "not found" in response.json()["detail"]


def test_sira_kaydiyla_duraklatma_dogru_bolgede_kalir(client):
    """Sıra kaydı (ui_<hesap>_order.json) varken tek bölge kaydı durumu yine doğru bölgeye taşır."""
    from src.utils.paths import get_ui_state_path
    from src.utils.zone_magic import record_zone_order, recorded_zone_order

    _save_all(client, [_zone("a"), _zone("b", symbol="XAUUSD")])
    assert client.post(f"/api/ui-state/{ACC}", json={"settings": {"states": {"1": "PAUSE"}}}).status_code == 200
    record_zone_order(get_ui_state_path(ACC), [_stored(client)[z]["magic"] for z in ("a", "b")])

    assert client.post(URL, json={"id": "c", "zone": _zone("c")}).status_code == 200

    with open(get_ui_state_path(ACC), encoding="utf-8") as f:
        assert json.load(f) == {"2": "PAUSE"}
    assert recorded_zone_order(get_ui_state_path(ACC)) == [_stored(client)[z]["magic"] for z in ("a", "c", "b")]


def test_geloeschte_zone_kommt_durch_kartenspeichern_nicht_zurueck(client, worker_dir):
    """Başka yerde silinen bölge: sayfa onu „kayıtlı“ diye gönderir, worker hiçbir şey yazmaz (1227-A3 kalanı)."""
    _save_all(client, [_zone("a")])
    before = _path(worker_dir).read_bytes()

    response = client.post(URL, json={"id": "b", "zone": _zone("b"), "existing": True})

    assert response.status_code == 409
    assert response.json()["detail"].startswith("ZONE_MISSING")
    assert _path(worker_dir).read_bytes() == before


@pytest.mark.parametrize("extra", [{}, {"existing": None}, {"existing": False}], ids=["alte-seite", "null", "neu"])
def test_neue_zone_und_alte_seite_haengen_an(client, extra):
    _save_all(client, [_zone("a")])

    assert client.post(URL, json={"id": "b", "zone": _zone("b"), **extra}).status_code == 200
    assert client.post(URL, json={"id": "a", "zone": _zone("a", lot_size=0.05), "existing": True}).status_code == 200

    stored = _stored(client)
    assert list(stored) == ["a", "b"] and stored["a"]["lot_size"] == 0.05
