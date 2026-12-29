"""SET-08: ayarların sürüm denetimi (denetim 1227-A3 bulgu 46).

`"revision": None` açıkça yazılır: sürüm göndermeyen (eski) sayfayı canlandırır ve conftest'teki
istemcinin güncel sürümü kendisi eklemesini kapatır.
"""
import json

import pytest

from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import make_zone

pytestmark = pytest.mark.feature("SET-08")

ACC = TEST_ACCOUNT_ID
URL = f"/api/settings/{ACC}"


def _zone(zid, **overrides):
    return make_zone(id=zid, **overrides)


def _path(worker_dir):
    return worker_dir / "configs" / f"settings_{ACC}.json"


def _revision(client):
    return client.get(URL).json()["revision"]


def _save_all(client, zones, revision):
    return client.post(URL, json={"settings": {"ZONES": zones}, "revision": revision})


def _ids(client):
    data = client.get(URL).json()["settings"]
    return [setup["id"] for group in data.get("SYMBOLS", []) for setup in group["setups"]]


@pytest.fixture
def two_zones(client):
    assert _save_all(client, [_zone("a"), _zone("b", symbol="XAUUSD")], _revision(client)).status_code == 200
    return client


def test_get_liefert_revision_auch_ohne_datei(client):
    assert isinstance(_revision(client), str) and _revision(client)


def test_alte_revision_wird_abgelehnt_und_datei_bleibt(two_zones, worker_dir):
    """Bulgu 46: ikinci cihaz bir bölgeyi siler, birinci cihazın eski listesi onu geri koyamaz."""
    client = two_zones
    stale = _revision(client)
    assert _save_all(client, [_zone("b", symbol="XAUUSD")], stale).status_code == 200
    before = _path(worker_dir).read_bytes()

    response = _save_all(client, [_zone("a"), _zone("b", symbol="XAUUSD")], stale)

    assert response.status_code == 409
    assert response.json()["detail"].startswith("SETTINGS_CHANGED")
    assert _path(worker_dir).read_bytes() == before
    assert _ids(client) == ["b"]


def test_richtige_revision_speichert_und_revision_rueckt_vor(two_zones):
    client = two_zones
    old = _revision(client)

    response = _save_all(client, [_zone("a", lot_size=0.05)], old)

    assert response.status_code == 200
    body = response.json()
    assert body["previous_revision"] == old
    assert body["revision"] != old
    assert body["revision"] == _revision(client)


def test_zonenspeichern_rueckt_die_revision_vor(two_zones, worker_dir):
    client = two_zones
    stale = _revision(client)

    response = client.post(f"{URL}/zone", json={"id": "a", "is_active": False})

    assert response.status_code == 200
    assert response.json()["previous_revision"] == stale
    assert response.json()["revision"] == _revision(client) != stale
    before = _path(worker_dir).read_bytes()
    assert _save_all(client, [_zone("a"), _zone("b", symbol="XAUUSD")], stale).status_code == 409
    assert _path(worker_dir).read_bytes() == before


@pytest.mark.parametrize(
    "settings",
    [
        {"ZONES": []},
        {"SYMBOLS": []},
        {"settings": {"ZONES": []}},
    ],
)
def test_volle_liste_ohne_revision_wird_abgelehnt(two_zones, worker_dir, settings):
    client = two_zones
    before = _path(worker_dir).read_bytes()

    response = client.post(URL, json={"settings": settings, "revision": None})

    assert response.status_code == 428
    assert response.json()["detail"].startswith("UI_OUTDATED")
    assert _path(worker_dir).read_bytes() == before


def test_ohne_liste_und_ohne_zonenliste_braucht_es_keine_revision(two_zones):
    client = two_zones
    old = _revision(client)

    response = client.post(URL, json={"settings": {"LOOP_INTERVAL_SECONDS": 5}, "revision": None})

    assert response.status_code == 200
    assert response.json()["previous_revision"] == old
    assert response.json()["revision"] == _revision(client) != old


def test_gleicher_inhalt_gleiche_revision(two_zones):
    client = two_zones
    old = _revision(client)
    client.post(URL, json={"settings": {"LOOP_INTERVAL_SECONDS": 5}})
    assert _revision(client) != old
    again = _revision(client)
    client.post(URL, json={"settings": {"LOOP_INTERVAL_SECONDS": 5}})
    assert _revision(client) == again


def test_vom_bot_angelegte_leere_datei_aendert_die_revision_nicht(client, worker_dir):
    """Yeni hesapta botu başlatmak varsayılan dosyayı yazar: kullanıcının ilk kaydı 409 almasın."""
    from src.utils.config import DEFAULT_SETTINGS_AUTO_GRID

    empty = _revision(client)
    path = worker_dir / "configs" / f"settings_{ACC}_Auto_Grid.json"
    path.write_text(json.dumps(DEFAULT_SETTINGS_AUTO_GRID, indent=4), encoding="utf-8")

    assert _revision(client) == empty
    assert _save_all(client, [_zone("a")], empty).status_code == 200


def test_datei_bekommt_kein_neues_feld(two_zones, worker_dir):
    """Motor bu dosyayı okur: sürüm içerikten hesaplanır, dosyaya yazılmaz."""
    stored = json.loads(_path(worker_dir).read_text(encoding="utf-8"))
    assert not [key for key in stored if "revision" in key.lower()]
