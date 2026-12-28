"""1227-A3 süreç ve bağlantı bulguları (25, 55, 56, 63): sembol önbelleği, yeniden başlatma, accounts.json yazımı."""
import asyncio
import json
import os
import threading
import time

import httpx
import pytest

import src.utils.mt5_connection as mc
import src.utils.mt5_helpers as mh
import src.utils.self_updater as updater
from tests.api.conftest import account

A, B = "1001", "1002"


def _fake_terminal(monkeypatch, delay=0.05):
    """Paylaşılan terminal: son bağlanan hesabın sembolleri okunur. Gerçek zaman bekler (no_sleep'ten bağımsız)."""
    current = {"login": None}
    wait = threading.Event().wait

    def connect(cfg, *a, **k):
        wait(delay / 2)
        current["login"] = str(cfg["login"])
        wait(delay)
        return True, False, None

    def symbols():
        wait(delay)
        return [f"SYM{current['login']}"]

    monkeypatch.setattr(mc, "connect_to_mt5_with_timeout", connect)
    monkeypatch.setattr(mc, "get_mt5_symbols", symbols)
    monkeypatch.setattr(mc, "shutdown_mt5", lambda: None)
    monkeypatch.setattr(mh, "build_detailed_symbols", lambda s: [{"name": x} for x in s])


@pytest.mark.feature("SYM-01")
def test_iki_hesap_ayni_anda_okursa_her_biri_kendi_sembollerini_yazar(worker_dir, monkeypatch):
    _fake_terminal(monkeypatch)

    async def both():
        async def late():
            await asyncio.sleep(0.04)
            return await mh.fetch_and_cache_symbols(B, {"login": B}, print)

        return await asyncio.gather(mh.fetch_and_cache_symbols(A, {"login": A}, print), late())

    a, b = asyncio.run(both())

    assert a == [{"name": "SYM" + A}] and b == [{"name": "SYM" + B}]
    cache = mh._read_cache_file()
    assert list(cache[A]) == ["SYM" + A] and list(cache[B]) == ["SYM" + B]


@pytest.mark.feature("SYM-01")
def test_baska_hesabin_yazimi_eski_kaydi_tazelemez(worker_dir, monkeypatch):
    old = {"name": "USOUSD", **{k: None for k in mh.SYMBOL_COST_FIELDS}}
    cache = worker_dir / "broker_symbols.json"
    monkeypatch.setattr(mh, "CACHE_FILE", str(cache))
    cache.write_text(json.dumps({A: {"USOUSD": old}}), encoding="utf-8")
    two_hours_ago = time.time() - 7200
    os.utime(cache, (two_hours_ago, two_hours_ago))
    _fake_terminal(monkeypatch, delay=0)

    asyncio.run(mh.fetch_and_cache_symbols(B, {"login": B}, print))

    assert mh.get_cached_symbols(A, print)[1] is False
    assert mh._is_cache_fresh(B, mh._read_cache_file()) is True


@pytest.mark.feature("UPD-05")
def test_cekme_surerken_yeniden_baslatma_reddedilir(client, monkeypatch):
    import src.api.system as system

    monkeypatch.setenv(updater.SUPERVISED_ENV, "1")
    monkeypatch.setattr(updater, "schedule_restart", lambda *a, **k: pytest.fail("çekme sürerken yeniden başlatma"))
    monkeypatch.setattr(system, "schedule_restart", lambda *a, **k: pytest.fail("çekme sürerken yeniden başlatma"))
    assert updater._acquire_update_lock()
    try:
        res = client.post("/api/system/restart")
    finally:
        updater._release_update_lock()

    assert res.status_code == 409 and "güncelleme" in res.json()["detail"].lower()


def _create_two_at_once(monkeypatch):
    """İki POST /accounts aynı anda: eski veri ayırma adımı (to_thread) araya girmeye izin verir."""
    import src.api.accounts as accounts_api
    from main import app

    async def slow_claim(account_id, owner):
        await asyncio.sleep(0.05)

    monkeypatch.setattr(accounts_api, "_claim_id", slow_claim)

    async def both():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as requests:
            return await asyncio.gather(
                requests.post("/api/accounts", json=account(A)), requests.post("/api/accounts", json=account(B))
            )

    return asyncio.run(both())


@pytest.mark.feature("ACC-02")
def test_ayni_anda_iki_hesap_eklemek_ikisini_de_saklar(client, worker_dir, monkeypatch):
    results = _create_two_at_once(monkeypatch)

    assert [r.status_code for r in results] == [201, 201]
    stored = json.loads((worker_dir / "configs" / "accounts.json").read_text(encoding="utf-8"))
    assert sorted(a["id"] for a in stored["accounts"]) == [A, B]


@pytest.mark.feature("ACC-02")
def test_okunamayan_hesap_dosyasinin_uzerine_yazilmaz(client, worker_dir):
    path = worker_dir / "configs" / "accounts.json"
    path.write_text('{"accounts": [{"id": "9"', encoding="utf-8")

    res = client.post("/api/accounts", json=account(A))

    assert res.status_code == 500
    assert path.read_text(encoding="utf-8") == '{"accounts": [{"id": "9"'
