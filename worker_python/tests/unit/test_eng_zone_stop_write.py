"""Denetim gözlemi (1227-A3): yazılamayan PAUSE / AUTO_CLEAR sonraki turda eski dosyadan silinmez.

Windows'ta başka süreç dosyayı açık tutarken os.replace PermissionError verir. Durak, dosyaya yazılana ya da
kullanıcı bölgeye yeni komut verene kadar bellekte eski dosyanın önünde kalır.
"""
import json
import os

import pytest

import src.core.wrappers as wrappers
from src.core.grid_orders import pause_zone_for_safety
from src.core.state import state
from tests.helpers import MAGIC_ZONE_1, make_zone
from tests.unit.test_eng_restart_keeps_stops import A, B, C, MAGIC_ZONE_2, Bot, states, write_settings


@pytest.fixture
def bot(fake_mt5, monkeypatch):
    monkeypatch.setattr(wrappers, "mt5", fake_mt5)
    return Bot(fake_mt5)


@pytest.fixture
def locked(monkeypatch):
    """locked(): bundan sonra ui_state dosyası değiştirilemez; locked.end(): kilit açıldı."""
    real = os.replace
    held = {"on": False}

    def replace(src, dst, *args, **kwargs):
        if held["on"] and os.path.basename(dst) == "ui_1001.json":
            raise PermissionError("in use")
        return real(src, dst, *args, **kwargs)

    monkeypatch.setattr(os, "replace", replace)
    monkeypatch.setattr("src.utils.atomic_json.REPLACE_DELAY_SECONDS", 0)

    def lock():
        held["on"] = True

    lock.end = lambda: held.update(on=False)
    return lock


def command(path, **changes):
    """Arayüzün komutu (POST /ui-state): dosya yeni bir dosyayla değiştirilir."""
    tmp = path.with_suffix(".test")
    tmp.write_text(json.dumps({**states(path), **{key.lstrip("z"): value for key, value in changes.items()}}))
    tmp.rename(path)


@pytest.mark.feature("ENG-11")
@pytest.mark.feature("ENG-25")
def test_unwritten_safety_pause_stays_before_the_old_file(bot, fake_mt5, ui_state_file, robot_log, locked):
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    command(ui_state_file, z0="START", z1="START")
    bot.tick()
    locked()
    pause_zone_for_safety(0, state.active_zones_state)
    bot.tick(3)
    assert states(ui_state_file)["0"] == "START"  # dosya hâlâ eski
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    assert not fake_mt5.robot_orders(MAGIC_ZONE_1) and fake_mt5.robot_orders(MAGIC_ZONE_2)
    assert sum("[ERROR]" in line and "ui_1001.json" in line for line in robot_log()) == 1

    locked.end()
    bot.tick()
    assert states(ui_state_file) == {"0": "PAUSE", "1": "START"}
    bot.start()
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}


@pytest.mark.feature("ENG-10")
def test_unwritten_auto_clear_stays_and_the_exit_runs_once(bot, fake_mt5, ui_state_file, robot_log, locked):
    m = fake_mt5
    write_settings([make_zone(**A, clear_on_exit=True, max_price=97.2)])
    bot.start()
    command(ui_state_file, z0="START")
    bot.tick()
    locked()
    m.set_price("USOUSD", 97.5, fill=False)
    bot.tick()
    exits = len([line for line in robot_log() if "97.5" in line])
    m.set_price("USOUSD", 97.0, fill=False)  # fiyat geri geldi: durmuş bölge emir koymaz
    bot.tick(3)
    assert state.active_zones_state[0] == "AUTO_CLEAR" and m.robot_orders() == []
    assert len([line for line in robot_log() if "97.5" in line]) == exits
    # Süreç şimdi ölürse dosya START der: çıkışın kanıtı (giriş kaydı) yazıma kadar diskte kalır
    assert state.saved_stops["entered"] == {str(MAGIC_ZONE_1): "USOUSD"}

    locked.end()
    bot.tick(2)
    assert states(ui_state_file) == {"0": "AUTO_CLEAR"} and state.saved_stops["entered"] == {}


@pytest.mark.feature("ENG-11")
def test_new_command_of_the_user_wins_over_the_unwritten_stop(bot, fake_mt5, ui_state_file, locked):
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    command(ui_state_file, z0="START", z1="START")
    bot.tick()
    locked()
    pause_zone_for_safety(0, state.active_zones_state)
    bot.tick()

    command(ui_state_file, z1="PAUSE")  # başka bölgenin komutu durağı kaldırmaz
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "PAUSE"}

    command(ui_state_file, z0="START")  # "Yeniden Başlat": dosyada zaten START yazıyordu
    bot.tick()
    assert state.active_zones_state == {0: "START", 1: "PAUSE"} and fake_mt5.robot_orders(MAGIC_ZONE_1)
    locked.end()
    bot.tick()
    assert states(ui_state_file) == {"0": "START", "1": "PAUSE"}


@pytest.mark.feature("ENG-11")
@pytest.mark.feature("ENG-27")
def test_unwritten_stop_follows_its_zone(bot, fake_mt5, ui_state_file, locked):
    write_settings([make_zone(**A), make_zone(**B), make_zone(**C)])
    bot.start()
    command(ui_state_file, z0="START", z1="START", z2="START")
    bot.tick()
    locked()
    pause_zone_for_safety(1, state.active_zones_state)
    bot.tick()
    write_settings([make_zone(**B), make_zone(**C)])  # a silindi
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    locked.end()
    bot.tick(2)
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    assert states(ui_state_file) == {"0": "PAUSE", "1": "START"}


@pytest.mark.feature("ENG-11")
def test_disabled_zone_is_not_an_unwritten_stop(bot, fake_mt5, ui_state_file):
    """is_active kapalı bölge bellekte PAUSE'dur ama komutu yoktur: açılınca çalışır, dosyaya PAUSE yazılmaz."""
    write_settings([make_zone(**A), make_zone(**B, is_active=False)])
    ui_state_file.write_text(json.dumps({"0": "PAUSE"}))
    bot.start()
    bot.tick(2)
    assert states(ui_state_file) == {"0": "PAUSE"}
    write_settings([make_zone(**A), make_zone(**B)])
    bot.tick()
    assert state.active_zones_state[1] == "START" and fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-11")
@pytest.mark.feature("ENG-13")
def test_remote_stop_and_start_keep_the_unwritten_stop(bot, fake_mt5, ui_state_file, locked):
    """Dosya henüz hiç yok; STOP ve START başka bölgeyi yazar, yazılamamış güvenlik duraklaması kaybolmaz."""
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    bot.tick()
    locked()
    pause_zone_for_safety(0, state.active_zones_state)
    bot.tick()
    assert not ui_state_file.exists() and state.active_zones_state == {0: "PAUSE", 1: "START"}
    locked.end()
    for price in (1.0, 2.0):
        bot.signal(price)
        bot.tick()
    assert states(ui_state_file) == {"0": "PAUSE", "1": "START"}
    assert not fake_mt5.robot_orders(MAGIC_ZONE_1) and fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-11")
def test_entry_that_vanished_from_the_file_is_not_a_command(bot, fake_mt5, ui_state_file, locked):
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    command(ui_state_file, z0="START", z1="START")
    bot.tick()
    locked()
    pause_zone_for_safety(0, state.active_zones_state)
    tmp = ui_state_file.with_suffix(".test")
    tmp.write_text(json.dumps({"1": "PAUSE"}))
    tmp.rename(ui_state_file)
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "PAUSE"}
