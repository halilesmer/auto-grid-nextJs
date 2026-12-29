"""1227-A3.45: telefondan START yalnız telefondan STOP'un durdurduğu bölgeleri açar.

Güvenlik duraklaması (PAUSE), çıkış temizliği (AUTO_CLEAR) ve kullanıcının durdurduğu bölge "Yeniden Başlat"ı bekler.
Yol gerçektir (Bot: ayar dosyası → başlangıç denetimi → tur); yalnız ilk test işlevi doğrudan çağırır (denetimin testi).
"""
import json

import pytest

import src.core.wrappers as wrappers
from src.core.grid_orders import pause_zone_for_safety
from src.core.grid_remote import check_remote_commands
from src.core.state import state
from src.utils import bot_stops, paths
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import MAGIC_ZONE_1, make_zone
from tests.unit.test_eng_restart_keeps_stops import A, B, C, MAGIC_ZONE_2, Bot, states, write_settings

STOP, START = 1.0, 2.0
MAGIC_ZONE_3 = 200003


@pytest.fixture
def bot(fake_mt5, monkeypatch):
    monkeypatch.setattr(wrappers, "mt5", fake_mt5)
    return Bot(fake_mt5)


def phone(bot, price):
    bot.signal(price)
    bot.tick()


@pytest.mark.feature("ENG-13")
def test_remote_start_keeps_safety_pause(fake_mt5, ui_state_file):
    zones = [make_zone(), make_zone(id="z2")]
    pause_zone_for_safety(1, {})
    for price, paused in ((STOP, False), (START, True)):
        fake_mt5.add_order("USOUSD", fake_mt5.ORDER_TYPE_BUY_LIMIT, price, volume=0.01, magic=0)
        check_remote_commands(fake_mt5, paused, zones)
    assert json.loads(ui_state_file.read_text()) == {"0": "START", "1": "PAUSE"}


@pytest.mark.feature("ENG-13")
def test_remote_start_restarts_what_the_remote_stop_stopped(bot, fake_mt5):
    """Kontrol: STOP bütün çalışan bölgeleri durdurur, START onları yeniden çalıştırır."""
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    bot.tick()
    phone(bot, STOP)
    assert state.active_zones_state == {0: "PAUSE", 1: "PAUSE"} and fake_mt5.robot_orders() == []
    phone(bot, START)
    assert state.active_zones_state == {0: "START", 1: "START"}
    assert fake_mt5.robot_orders(MAGIC_ZONE_1) and fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-11")
@pytest.mark.feature("ENG-13")
@pytest.mark.parametrize("restart", [False, True], ids=["same process", "restart in between"])
def test_safety_pause_needs_the_restart_button(bot, fake_mt5, ui_state_file, robot_log, restart):
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    bot.tick()
    pause_zone_for_safety(1, state.active_zones_state)
    phone(bot, STOP)
    if restart:
        bot.start()
        bot.tick()
    phone(bot, START)
    bot.tick()
    assert state.active_zones_state == {0: "START", 1: "PAUSE"}
    assert fake_mt5.robot_orders(MAGIC_ZONE_1) and not fake_mt5.robot_orders(MAGIC_ZONE_2)
    # Kullanıcı telefonda: hangi bölgenin neden durduğu logda bir kez yazar
    assert sum("Yeniden Başlat" in line and "2" in line for line in robot_log()) == 1

    ui_state_file.write_text(json.dumps({**states(ui_state_file), "1": "START"}))  # "Yeniden Başlat"
    bot.tick()
    assert fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-10")
@pytest.mark.feature("ENG-13")
def test_auto_clear_stays_and_its_refused_close_is_retried(bot, fake_mt5):
    """STOP, AUTO_CLEAR'ı PAUSE yapıyordu: START bölgeyi açıyor, reddedilen kapatma da unutuluyordu."""
    m = fake_mt5
    write_settings([make_zone(**A, clear_on_exit=True, clear_scope="Tüm İşlemler"), make_zone(**B, max_price=200.0)])
    bot.start()
    bot.tick()
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.5, tp=200.0, magic=MAGIC_ZONE_1)
    m.set_price("USOUSD", 111.0, fill=False)
    m.reject(10004, 1)
    bot.tick()
    assert state.active_zones_state[0] == "AUTO_CLEAR" and position in m.positions
    phone(bot, STOP)
    assert state.active_zones_state == {0: "AUTO_CLEAR", 1: "PAUSE"}
    state.exit_close_pending[MAGIC_ZONE_1] = (state.exit_close_pending[MAGIC_ZONE_1][0], 0.0)  # bekleme doldu
    phone(bot, START)
    assert state.active_zones_state == {0: "AUTO_CLEAR", 1: "START"}
    assert position not in m.positions and not m.robot_orders(MAGIC_ZONE_1) and m.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-10")
@pytest.mark.feature("ENG-13")
def test_exit_of_a_paused_zone_counts_after_the_start(bot, fake_mt5):
    """START yalnız açtığı bölgenin çıkış takibini sıfırlar; duran bölgenin çıkışı kaçmaz."""
    m = fake_mt5
    write_settings([make_zone(**A, clear_on_exit=True, clear_scope="Tüm İşlemler"), make_zone(**B, max_price=200.0)])
    bot.start()
    bot.tick()
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.5, tp=200.0, magic=MAGIC_ZONE_1)
    pause_zone_for_safety(0, state.active_zones_state)
    bot.tick()
    phone(bot, STOP)
    m.set_price("USOUSD", 111.0, fill=False)
    phone(bot, START)
    assert state.active_zones_state[0] == "AUTO_CLEAR" and position not in m.positions


@pytest.mark.feature("ENG-13")
def test_zone_that_the_user_stopped_stays_stopped(bot, fake_mt5, ui_state_file):
    write_settings([make_zone(**A), make_zone(**B, is_active=False), make_zone(**C)])
    ui_state_file.write_text(json.dumps({"1": "PAUSE"}))
    bot.start()
    phone(bot, STOP)
    # STOP sürerken arayüzden: 3. bölge yeniden başlatıldı, sonra yine durduruldu
    for command in ("START", "PAUSE"):
        ui_state_file.write_text(json.dumps({**states(ui_state_file), "2": command}))
        bot.tick()
    phone(bot, START)
    assert state.active_zones_state == {0: "START", 1: "PAUSE", 2: "PAUSE"}
    assert {o.magic for o in fake_mt5.robot_orders()} == {MAGIC_ZONE_1}


@pytest.mark.feature("ENG-13")
@pytest.mark.feature("ENG-27")
def test_record_follows_the_zone_when_the_list_changes(bot, fake_mt5):
    write_settings([make_zone(**A), make_zone(**B), make_zone(**C)])
    bot.start()
    pause_zone_for_safety(1, state.active_zones_state)
    phone(bot, STOP)
    write_settings([make_zone(**B), make_zone(**C)])  # a silindi
    bot.tick()
    bot.start()
    phone(bot, START)
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    assert {o.magic for o in fake_mt5.robot_orders()} == {MAGIC_ZONE_3}


@pytest.mark.feature("ENG-13")
def test_stop_without_a_record_opens_no_stopped_zone(bot, fake_mt5, ui_state_file):
    """Önceki sürümün STOP'u hangi bölgeleri durdurduğunu yazmadı: duran bölge güvenli yönde durmaya devam eder."""
    write_settings([make_zone(**A), make_zone(**B)])
    ui_state_file.write_text(json.dumps({"0": "PAUSE"}))
    bot_stops.atomic_write_json(paths.get_stops_path(TEST_ACCOUNT_ID), {"remote_stop": True, "exit_close": {}})
    bot.start()
    phone(bot, START)
    assert state.remote_paused is False and state.active_zones_state == {0: "PAUSE", 1: "START"}


@pytest.mark.feature("ENG-13")
def test_process_that_dies_before_the_stop_is_saved_keeps_the_record(bot, fake_mt5, monkeypatch):
    """Sinyal MT5'te kalır, yeni süreç STOP'u baştan işler: duraklattığı bölgeleri kendisinin saymalı."""
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    bot.tick()
    pause_zone_for_safety(1, state.active_zones_state)

    def refuse(*_a, **_k):
        raise PermissionError("in use")

    with monkeypatch.context() as patch:
        patch.setattr(bot_stops, "atomic_write_json", refuse)
        phone(bot, STOP)
    bot.start()
    bot.tick()
    assert state.remote_paused is True
    phone(bot, START)
    assert state.active_zones_state == {0: "START", 1: "PAUSE"}


@pytest.mark.feature("ENG-13")
def test_start_waits_until_the_zone_states_are_written(bot, fake_mt5, monkeypatch):
    """Dosyada PAUSE kalırsa bölge açılmaz: START sinyali yazım başarılı olana kadar MT5'te bekler."""
    import src.core.grid_zone_state as zs

    write_settings([make_zone(**A)])
    bot.start()
    phone(bot, STOP)

    def refuse(*_a, **_k):
        raise PermissionError("in use")

    signal = bot.signal(START)
    with monkeypatch.context() as patch:
        patch.setattr(zs, "atomic_write_json", refuse)
        patch.setattr(zs.os, "replace", refuse)
        bot.tick()
    assert signal in fake_mt5.orders and fake_mt5.robot_orders() == []
    bot.tick()
    assert signal not in fake_mt5.orders and state.active_zones_state == {0: "START"} and fake_mt5.robot_orders()
