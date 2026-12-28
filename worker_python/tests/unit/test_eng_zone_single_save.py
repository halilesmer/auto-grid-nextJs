"""ZON-11 + ENG-25: tek bölge kaydı bölge sırasını değiştirince PAUSE kendi bölgesinde kalır (bot dururken ve çalışırken)."""
import asyncio

import pytest

import src.api.helpers as api_helpers
import src.api.settings as settings_api
from src.api.models import ZonePayload
from src.core.grid_orders import pause_zone_for_safety
from src.core.state import state
from src.utils import paths
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import make_zone
from tests.unit.test_eng_restart_keeps_stops import A, B, bot, write_settings  # noqa: F401  (bot: fixture)

# "a" ile aynı sembol: gruplamada "b"nin önüne girer, "b" bir sıra geriye kayar
B_OTHER = dict(B, symbol="XAUUSD")
NEW = make_zone(id="c", order_type="BUY")


@pytest.mark.feature("ZON-11")
@pytest.mark.parametrize("running", [False, True], ids=["bot-duruyor", "bot-calisiyor"])
def test_pause_stays_on_its_zone_after_single_zone_save(bot, fake_mt5, monkeypatch, running):
    for module in (settings_api, api_helpers):
        monkeypatch.setattr(module, "CONFIGS_DIR", paths.CONFIGS_DIR)
    monkeypatch.setattr(settings_api, "_save_locks", {})
    monkeypatch.setattr(settings_api, "is_bot_running", lambda _account: running)
    fake_mt5.add_symbol("XAUUSD", bid=100.0, ask=100.02)
    write_settings([make_zone(**A), make_zone(**B_OTHER)])
    bot.start()
    pause_zone_for_safety(1, state.active_zones_state)

    response = asyncio.run(settings_api.update_zone(TEST_ACCOUNT_ID, ZonePayload(id="c", zone=NEW)))
    assert response["zone_ids"] == ["a", "c", "b"]

    if not running:
        bot.start()
    bot.tick()

    # Yeni bölge (1. sıra) durumsuz ya da START olabilir; PAUSE yalnız "b"nin yeni sırasında (2)
    assert [state.active_zones_state.get(i, "START") for i in range(3)] == ["START", "START", "PAUSE"]
