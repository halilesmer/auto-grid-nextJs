"""1227-A3.5: çıkış girişten sonra sayılır. 1227-A3.3: çıkış ayarlarının bugünkü davranışı sabitlenir.

Fiyatın hiç girmediği ve açık pozisyonu olmayan bölge "çıkmış" sayılmaz: emirleri kalır, fiyatı bekler.
Yeniden başlatma testleri gerçek yolu izler (Bot: ayar dosyası → başlangıç denetimi → tur).
"""
import json
import os

import pytest

import src.core.wrappers as wrappers
from src.core.grid_orders import pause_zone_for_safety
from src.core.state import state
from src.utils import bot_stops, paths
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import MAGIC_ZONE_1, EngineHarness, make_zone, prices
from tests.unit.test_eng_restart_keeps_stops import Bot, write_settings

MAGIC_ZONE_2 = 200002
# Kurs başta 97,000 / 97,010 (orta 97,005)
BELOW = dict(order_type="BUY", min_price=90.0, max_price=96.95)  # bölge fiyatın altında
ABOVE = dict(order_type="SELL", min_price=97.1, max_price=99.0)  # bölge fiyatın üstünde
AROUND = dict(order_type="BUY", min_price=90.0, max_price=97.2)  # fiyat bölgenin içinde


@pytest.fixture
def bot(fake_mt5, monkeypatch):
    monkeypatch.setattr(wrappers, "mt5", fake_mt5)
    return Bot(fake_mt5)


def saved():
    path = paths.get_stops_path(TEST_ACCOUNT_ID)
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# --------------------------------------------------------------------------- Bölge fiyatın önünde
@pytest.mark.feature("ENG-01")
@pytest.mark.feature("ENG-10")
@pytest.mark.parametrize("side", ["Farketmez", "BUY (Yukarı)", "SELL (Aşağı)"])
@pytest.mark.parametrize("area", [BELOW, ABOVE], ids=["below", "above"])
def test_zone_ahead_of_the_price_waits(fake_mt5, ui_state_file, area, side):
    engine = EngineHarness(fake_mt5, [make_zone(**area, clear_on_exit=True, clear_exit_side=side)])
    engine.tick()
    placed = prices(fake_mt5.robot_orders())
    assert len(placed) > 0
    for _ in range(4):
        engine.tick()
    assert prices(fake_mt5.robot_orders()) == placed
    assert engine.active_zones_state[0] == "START" and not ui_state_file.exists()


@pytest.mark.feature("ENG-10")
def test_exit_after_the_entry_clears_the_zone(fake_mt5, ui_state_file):
    m = fake_mt5
    engine = EngineHarness(m, [make_zone(**BELOW, clear_on_exit=True)])
    engine.tick()
    m.set_price("USOUSD", 96.5, fill=False)  # fiyat bölgeye girdi
    engine.tick()
    assert engine.active_zones_state[0] == "START" and m.robot_orders()
    m.set_price("USOUSD", 97.5, fill=False)  # çıktı
    engine.tick()
    assert m.robot_orders() == []
    assert json.loads(ui_state_file.read_text()) == {"0": "AUTO_CLEAR"}


@pytest.mark.feature("ENG-10")
def test_open_position_counts_as_entered(fake_mt5):
    m = fake_mt5
    engine = EngineHarness(m, [make_zone(**BELOW, clear_on_exit=True, clear_scope="Tüm İşlemler")])
    engine.tick()
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, tp=99.0, magic=MAGIC_ZONE_1)
    engine.tick()
    assert engine.active_zones_state[0] == "AUTO_CLEAR"
    assert position not in m.positions and m.robot_orders() == []


@pytest.mark.feature("ENG-10")
@pytest.mark.parametrize("magic", [0, MAGIC_ZONE_2])
def test_position_of_someone_else_is_not_an_entry(fake_mt5, magic):
    m = fake_mt5
    engine = EngineHarness(m, [make_zone(**BELOW, clear_on_exit=True), make_zone(**AROUND, magic=MAGIC_ZONE_2)])
    engine.tick()
    m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, tp=99.0, magic=magic)
    engine.tick()
    engine.tick()
    assert engine.active_zones_state[0] == "START" and m.robot_orders(MAGIC_ZONE_1)


@pytest.mark.feature("ENG-10")
def test_candle_that_closed_before_the_entry_is_not_an_exit(fake_mt5):
    """Mum Kapanışı: fiyat mum ortasında girdi ve emir doldu. Son kapanan mum girişten önce dışarıda kapanmıştı;
    yeni pozisyon onunla kapatılmaz. Girişten sonra dışarıda kapanan ilk mum çıkıştır."""
    m = fake_mt5
    zone = make_zone(**BELOW, clear_on_exit=True, clear_scope="Tüm İşlemler",
                     exit_condition="Mum Kapanışı", exit_timeframe="M15")

    def candle(start):
        return {"time": start, "open": 97.0, "high": 97.1, "low": 96.9, "close": 97.0}

    m.set_rates("USOUSD", m.TIMEFRAME_M15, [candle(9000)])  # 9900'de kapandı
    engine = EngineHarness(m, [zone])
    engine.tick()
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, tp=99.0, magic=MAGIC_ZONE_1)
    position.time = 10000
    engine.tick()
    engine.tick()
    assert position in m.positions and engine.active_zones_state[0] == "START"

    m.set_rates("USOUSD", m.TIMEFRAME_M15, [candle(9000), candle(9900)])  # 10800'de dışarıda kapandı
    engine.tick()
    assert position not in m.positions and engine.active_zones_state[0] == "AUTO_CLEAR"


# --------------------------------------------------------------------------- Bugünkü davranış (1227-A3.3)
def counts_at_exit(m, **zone):
    engine = EngineHarness(m, [make_zone(order_type="BOTH", min_price=96.0, max_price=98.0, clear_on_exit=True, **zone)])
    engine.tick()
    before = len(m.robot_orders())
    m.set_price("USOUSD", 98.5, fill=False)
    engine.tick()
    at_exit = len(m.robot_orders())
    assert engine.active_zones_state[0] == "AUTO_CLEAR"
    engine.tick()
    return before, at_exit, len(m.robot_orders())


@pytest.mark.feature("ENG-10")
def test_target_side_goes_first_and_the_next_turn_removes_the_rest(fake_mt5):
    assert counts_at_exit(fake_mt5, clear_target_side="Sadece BUY İşlemleri") == (12, 6, 0)


@pytest.mark.feature("ENG-10")
def test_exit_on_the_other_side_stops_the_zone_and_the_next_turn_removes_its_orders(fake_mt5, robot_log):
    m = fake_mt5
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 90.0, tp=200.0, magic=MAGIC_ZONE_1)
    assert counts_at_exit(m, clear_exit_side="SELL (Aşağı)", clear_scope="Tüm İşlemler") == (12, 12, 0)
    assert position in m.positions
    line = next(text for text in robot_log() if "SELL (Aşağı)" in text)
    assert "pas geçildi" not in line and "sonraki turda silin" in line


# --------------------------------------------------------------------------- Kullanıcı bölgeyi yeniden başlatır
@pytest.mark.feature("ENG-10")
@pytest.mark.parametrize("stop", ["AUTO_CLEAR", "PAUSE"])
def test_zone_restarted_outside_waits_for_the_price(fake_mt5, ui_state_file, stop):
    m = fake_mt5
    engine = EngineHarness(m, [make_zone(**AROUND, clear_on_exit=stop == "AUTO_CLEAR")])
    engine.tick()
    if stop == "PAUSE":
        pause_zone_for_safety(0, engine.active_zones_state)
        engine.zones[0]["clear_on_exit"] = True
        engine.active_zones.clear()  # yeni süreç: bölge duraklamışken fiyat çıktı
    m.set_price("USOUSD", 97.5, fill=False)
    engine.tick()
    engine.tick()
    assert engine.active_zones_state[0] == stop and m.robot_orders() == []

    ui_state_file.write_text(json.dumps({"0": "START"}))
    for _ in range(4):
        engine.tick()
    assert engine.active_zones_state[0] == "START" and m.robot_orders()


# --------------------------------------------------------------------------- Otomatik yeniden başlatma
@pytest.mark.feature("ENG-10")
def test_waiting_zone_still_waits_after_a_restart(bot, fake_mt5):
    write_settings([make_zone(**BELOW, magic=MAGIC_ZONE_1, clear_on_exit=True)])
    bot.start()
    bot.tick(3)
    bot.start()
    bot.tick(3)
    assert state.active_zones_state[0] == "START" and fake_mt5.robot_orders()


@pytest.mark.feature("ENG-10")
def test_exit_during_a_restart_is_not_missed(bot, fake_mt5):
    """Yalnız bekleyen emir var; fiyat eski süreçte girdi, yeniden başlatma sırasında çıktı."""
    write_settings([make_zone(**AROUND, magic=MAGIC_ZONE_1, clear_on_exit=True)])
    bot.start()
    bot.tick()
    assert fake_mt5.robot_orders()
    fake_mt5.set_price("USOUSD", 97.5, fill=False)
    bot.start()
    bot.tick(2)
    assert state.active_zones_state[0] == "AUTO_CLEAR" and fake_mt5.robot_orders() == []


@pytest.mark.feature("ENG-10")
@pytest.mark.parametrize("stops", [None, {"remote_stop": False, "exit_close": {}}])
def test_position_clears_the_zone_after_a_restart_without_a_record(bot, fake_mt5, stops):
    """İlk güncelleme: eski sürümün dosyasında giriş kaydı yok; açık pozisyon girişi kanıtlar."""
    m = fake_mt5
    if stops:
        bot_stops.atomic_write_json(paths.get_stops_path(TEST_ACCOUNT_ID), stops)
    write_settings([make_zone(**BELOW, magic=MAGIC_ZONE_1, clear_on_exit=True, clear_scope="Tüm İşlemler")])
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, tp=99.0, magic=MAGIC_ZONE_1)
    bot.start()
    assert state.remote_paused is False
    bot.tick(2)
    assert position not in m.positions and state.active_zones_state[0] == "AUTO_CLEAR"


@pytest.mark.feature("ENG-10")
def test_entry_record_is_dropped_with_the_zone_and_after_the_exit(bot, fake_mt5):
    a = make_zone(**AROUND, id="a", magic=MAGIC_ZONE_1, clear_on_exit=True)
    b = make_zone(**AROUND, id="b", magic=MAGIC_ZONE_2, clear_on_exit=True)
    write_settings([a, b])
    bot.start()
    bot.tick()
    assert saved()["entered"] == {str(MAGIC_ZONE_1): "USOUSD", str(MAGIC_ZONE_2): "USOUSD"}
    write_settings([b])  # a silindi
    bot.tick()
    assert saved()["entered"] == {str(MAGIC_ZONE_2): "USOUSD"}
    fake_mt5.set_price("USOUSD", 97.5, fill=False)
    bot.tick(2)
    assert state.active_zones_state[0] == "AUTO_CLEAR" and saved().get("entered", {}) == {}


@pytest.mark.feature("ENG-10")
@pytest.mark.parametrize("change", [{"is_active": False}, {"symbol": "OTHER"}])
def test_disabled_zone_or_other_symbol_forgets_the_entry(fake_mt5, change):
    m = fake_mt5
    m.add_symbol("OTHER", 50.0)
    zone = make_zone(**AROUND, clear_on_exit=True)
    engine = EngineHarness(m, [zone])
    engine.tick()
    original = {key: zone[key] for key in change}
    zone.update(change)
    engine.tick()
    zone.update(original)
    m.set_price("USOUSD", 97.5, fill=False)
    for _ in range(3):
        engine.tick()
    assert engine.active_zones_state[0] == "START" and m.robot_orders()


@pytest.mark.feature("ENG-10")
def test_exit_is_repeated_when_the_zone_state_could_not_be_written(fake_mt5, ui_state_file, monkeypatch):
    """AUTO_CLEAR yazılamadıysa eski dosya bölgeyi START'a döndürür: giriş kaydı kalmalı ki çıkış yeniden çalışsın."""
    import src.core.grid_orchestrator as orchestrator

    m = fake_mt5
    ui_state_file.write_text(json.dumps({"0": "START"}))
    engine = EngineHarness(m, [make_zone(**AROUND, clear_on_exit=True)])
    engine.tick()
    m.set_price("USOUSD", 97.5, fill=False)

    def locked(*_a, **_k):
        raise PermissionError("in use")

    with monkeypatch.context() as patch:
        patch.setattr(orchestrator.os, "replace", locked)
        engine.tick()
    assert json.loads(ui_state_file.read_text()) == {"0": "START"}
    for _ in range(3):
        engine.tick()
    assert json.loads(ui_state_file.read_text()) == {"0": "AUTO_CLEAR"} and m.robot_orders() == []


@pytest.mark.feature("ENG-10")
def test_entry_that_could_not_be_saved_is_saved_later(bot, fake_mt5, monkeypatch):
    write_settings([make_zone(**AROUND, magic=MAGIC_ZONE_1, clear_on_exit=True)])
    bot.start()

    def locked(*_a, **_k):
        raise PermissionError("in use")

    with monkeypatch.context() as patch:
        patch.setattr(bot_stops, "atomic_write_json", locked)
        bot.tick()
    assert saved() == {}
    bot.tick()
    assert saved()["entered"] == {str(MAGIC_ZONE_1): "USOUSD"}


@pytest.mark.feature("ENG-10")
def test_older_version_can_read_the_file_with_the_entry_field():
    """Geri alma: önceki sürüm yalnız remote_stop ve exit_close alanlarına bakar; fazladan alan dosyayı bozmaz."""
    stops = {"remote_stop": False, "exit_close": {"200001": "Farketmez (Hepsi)"}, "entered": {"200001": "USOUSD"}}
    bot_stops.atomic_write_json(paths.get_stops_path(TEST_ACCOUNT_ID), {**stops, "unknown": 1})
    assert bot_stops.load_stops(TEST_ACCOUNT_ID) == (stops, None)


@pytest.mark.feature("ENG-10")
def test_manual_start_forgets_the_entry(bot, fake_mt5):
    write_settings([make_zone(**AROUND, magic=MAGIC_ZONE_1, clear_on_exit=True)])
    bot.start()
    bot.tick()
    fake_mt5.set_price("USOUSD", 97.5, fill=False)
    assert bot_stops.reset_for_manual_start(TEST_ACCOUNT_ID) == []  # /start
    bot.start()
    bot.tick(4)
    assert state.active_zones_state[0] == "START" and fake_mt5.robot_orders()


# --------------------------------------------------------------------------- Kod incelemesinin bulguları
@pytest.mark.feature("ENG-10")
def test_entry_record_ends_with_the_exit_itself(fake_mt5, ui_state_file):
    """Kullanıcı "Yeniden Başlat"a bir sonraki turdan önce basabilir."""
    m = fake_mt5
    engine = EngineHarness(m, [make_zone(**AROUND, clear_on_exit=True)])
    engine.tick()
    m.set_price("USOUSD", 97.5, fill=False)
    engine.tick()
    assert engine.active_zones_state[0] == "AUTO_CLEAR" and state.entered_zones == {}
    ui_state_file.write_text(json.dumps({"0": "START"}))
    for _ in range(3):
        engine.tick()
    assert engine.active_zones_state[0] == "START" and m.robot_orders()


@pytest.mark.feature("ENG-10")
@pytest.mark.feature("ENG-13")
def test_entry_dropped_during_a_remote_stop_stays_dropped_after_a_restart(bot, fake_mt5, ui_state_file):
    write_settings([make_zone(**AROUND, magic=MAGIC_ZONE_1, clear_on_exit=True)])
    bot.start()
    bot.tick()
    bot.signal(1.0)
    bot.tick()
    assert state.remote_paused and state.active_zones_state[0] == "PAUSE"
    ui_state_file.write_text(json.dumps({"0": "START"}))  # arayüzden bölge "Yeniden Başlat"
    bot.tick()
    assert saved()["entered"] == {} and saved()["remote_stop"] is True


@pytest.mark.feature("ENG-10")
def test_candle_that_closes_during_the_check_does_not_close_a_new_position(fake_mt5, monkeypatch):
    """Çıkış denetimi eski mumu okudu, o anda yeni mum başladı: karar son kapanan mumla verilir (içeride)."""
    m = fake_mt5
    zone = make_zone(**BELOW, clear_on_exit=True, clear_scope="Tüm İşlemler",
                     exit_condition="Mum Kapanışı", exit_timeframe="M15")
    old = {"time": 9000, "open": 97.0, "high": 97.1, "low": 96.9, "close": 97.0}
    new = {**old, "time": 9900, "close": 96.5}
    m.set_rates("USOUSD", m.TIMEFRAME_M15, [old])
    engine = EngineHarness(m, [zone])
    engine.tick()
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, tp=99.0, magic=MAGIC_ZONE_1)
    position.time = 10000
    real = m.copy_rates_from_pos

    def candle_ends_now(symbol, timeframe, start, count):
        if start == 0:
            m.set_rates("USOUSD", m.TIMEFRAME_M15, [old, new])
        return real(symbol, timeframe, start, count)

    monkeypatch.setattr(m, "copy_rates_from_pos", candle_ends_now)
    engine.tick()
    assert position in m.positions and engine.active_zones_state[0] == "START"
