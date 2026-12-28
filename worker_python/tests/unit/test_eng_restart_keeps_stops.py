"""1227-A3.1 + 1227-A3.6: Otomatik yeniden başlatma, kullanıcının ya da botun durdurduğunu başlatmaz.

Her test gerçek yolu izler: ayar dosyası → wrappers.load_dynamic_settings → run_startup_checks → tur.
"Yeniden başlatma" = süreç belleği boşalır, dosyalar ve MT5 kalır. Elle /start: tests/api/test_start_resets_stops_api.py.
"""
import json
import os
import time

import pytest

import src.core.wrappers as wrappers
from src.core.grid_orders import pause_zone_for_safety
from src.core.startup import run_startup_checks
from src.core.state import state
from src.utils import paths
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import MAGIC_ZONE_1, make_zone

MAGIC_ZONE_2 = 200002
A = dict(id="a", magic=MAGIC_ZONE_1, order_type="BUY")
B = dict(id="b", magic=MAGIC_ZONE_2, order_type="BUY")
C = dict(id="c", magic=200003, order_type="BUY")


def write_settings(zones):
    with open(os.path.join(paths.CONFIGS_DIR, f"settings_{TEST_ACCOUNT_ID}.json"), "w", encoding="utf-8") as f:
        json.dump({"LOOP_INTERVAL_SECONDS": 1.0, "ZONES": zones}, f)


class Bot:
    """Bot süreci: start() yeni süreç (boş bellek), tick() döngünün bir turu (loop.main_loop sırası)."""

    def __init__(self, mt5):
        self.mt5 = mt5

    def start(self):
        state.reset()
        state.zones = []
        state.active_symbols.clear()
        state.symbol_infos.clear()
        state.remote_paused = False  # GridState() varsayılanı
        wrappers.load_dynamic_settings()
        assert run_startup_checks(self.mt5) is True

    def tick(self, times=1):
        for _ in range(times):
            wrappers.load_dynamic_settings()
            wrappers.check_remote_commands_wrapper()
            wrappers.manage_dynamic_grid()

    def signal(self, price):
        return self.mt5.add_order("USOUSD", self.mt5.ORDER_TYPE_BUY_LIMIT, price, volume=0.01, magic=0)


@pytest.fixture
def bot(fake_mt5, monkeypatch):
    monkeypatch.setattr(wrappers, "mt5", fake_mt5)
    return Bot(fake_mt5)


def states(ui_state_file):
    return json.loads(ui_state_file.read_text()) if ui_state_file.exists() else {}


# --------------------------------------------------------------------------- Güvenlik duraklaması
@pytest.mark.feature("ENG-11")
@pytest.mark.feature("ENG-25")
def test_safety_pause_survives_restart(bot, fake_mt5):
    write_settings([make_zone(**A)])
    bot.start()
    pause_zone_for_safety(0, state.active_zones_state)

    bot.start()
    bot.tick(3)
    assert state.active_zones_state[0] == "PAUSE"
    assert fake_mt5.robot_orders() == []


@pytest.mark.feature("ENG-11")
@pytest.mark.feature("ENG-14")
def test_kept_pause_wins_over_recovered_memory(bot, fake_mt5):
    """"Hafıza Kurtarıldı" emri/pozisyonu olan bölgeyi START yapar; korunan PAUSE bunun üstünde kalır.
    Emir ve pozisyon bugünkü duraklama kuralına göre: emir silinir, pozisyon kalır."""
    m = fake_mt5
    write_settings([make_zone(**A)])
    bot.start()
    pause_zone_for_safety(0, state.active_zones_state)
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.5, magic=MAGIC_ZONE_1)
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, tp=97.0, magic=MAGIC_ZONE_1)

    bot.start()
    assert state.active_zones_state[0] == "PAUSE"
    bot.tick(2)
    assert m.robot_orders() == [] and position in m.positions


@pytest.mark.feature("ENG-11")
def test_other_zones_run_on_and_report_their_state(bot, fake_mt5):
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    pause_zone_for_safety(0, state.active_zones_state)

    bot.start()
    bot.tick()
    # Arayüz bölge durumunu metrikten okur: durumu bilinmeyen bölge kalmaz
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    assert fake_mt5.robot_orders(MAGIC_ZONE_1) == [] and fake_mt5.robot_orders(MAGIC_ZONE_2)


# --------------------------------------------------------------------------- Çıkış temizliği
@pytest.mark.feature("ENG-10")
def test_auto_clear_survives_restart_until_the_user_restarts_the_zone(bot, fake_mt5, ui_state_file):
    m = fake_mt5
    write_settings([make_zone(**A, clear_on_exit=True, min_price=90, max_price=97.2)])
    bot.start()
    bot.tick()
    m.set_price("USOUSD", 99.0, fill=False)
    bot.tick()
    assert state.active_zones_state[0] == "AUTO_CLEAR"
    m.set_price("USOUSD", 96.5, fill=False)

    bot.start()
    bot.tick(3)
    assert state.active_zones_state[0] == "AUTO_CLEAR" and m.robot_orders() == []

    ui_state_file.write_text(json.dumps({"0": "START"}))  # "Yeniden Başlat" → POST /ui-state
    bot.tick()
    assert m.robot_orders()


@pytest.mark.feature("ENG-10")
def test_refused_exit_close_is_retried_after_restart(bot, fake_mt5):
    """AUTO_CLEAR korunduğu için çıkış yeniden çalışmaz: kapatılamayan pozisyon unutulsaydı açık kalırdı."""
    m = fake_mt5
    write_settings([make_zone(**A, clear_on_exit=True, clear_scope="Tüm İşlemler")])
    bot.start()
    bot.tick()
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.5, tp=96.6, magic=MAGIC_ZONE_1)
    m.set_price("USOUSD", 111.0, fill=False)
    m.reject(10004, 1)
    bot.tick()
    assert position in m.positions and state.active_zones_state[0] == "AUTO_CLEAR"

    bot.start()
    bot.tick()
    assert position not in m.positions

    later = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.5, tp=200.0, magic=MAGIC_ZONE_1)
    bot.start()
    bot.tick(2)
    assert later in m.positions  # tamamlanan kapatma kayıtta kalmaz


@pytest.mark.feature("ENG-10")
def test_positions_kept_by_the_exit_scope_stay_open_after_restart(bot, fake_mt5):
    m = fake_mt5
    write_settings([make_zone(**A, clear_on_exit=True, clear_scope="Sadece Bekleyen Emirler")])
    bot.start()
    bot.tick()
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.5, tp=200.0, magic=MAGIC_ZONE_1)
    m.set_price("USOUSD", 111.0, fill=False)
    bot.tick()
    bot.start()
    bot.tick(2)
    assert state.active_zones_state[0] == "AUTO_CLEAR" and position in m.positions


# --------------------------------------------------------------------------- Diğer kayıtlar düşer
@pytest.mark.feature("ENG-14")
@pytest.mark.parametrize("value", ["CLEAR", "START", "", "XYZ", None, 1, ["PAUSE"]])
def test_other_entries_are_dropped_at_every_start(bot, fake_mt5, ui_state_file, value):
    write_settings([make_zone(**A), make_zone(**B)])
    ui_state_file.write_text(json.dumps({"0": value, "1": "PAUSE", "x": "PAUSE"}))
    bot.start()
    assert states(ui_state_file) == {"1": "PAUSE"}
    bot.tick()
    assert fake_mt5.robot_orders(MAGIC_ZONE_1) and not fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-14")
@pytest.mark.parametrize("content", ['{"0": "PAU', "[]", '"PAUSE"'])
def test_unreadable_zone_states_pause_every_zone(bot, fake_mt5, ui_state_file, robot_log, content):
    write_settings([make_zone(**A), make_zone(**B)])
    ui_state_file.write_text(content)
    bot.start()
    bot.tick(2)
    assert states(ui_state_file) == {"0": "PAUSE", "1": "PAUSE"}
    assert fake_mt5.robot_orders() == []
    bot.start()  # ikinci başlangıçta dosya sağlamdır
    assert sum("[ERROR]" in line and "ui_1001.json" in line for line in robot_log()) == 1


@pytest.mark.feature("ENG-14")
def test_unreadable_zone_states_during_a_turn_change_nothing(bot, fake_mt5, ui_state_file, robot_log):
    """Yalnız açılışta PAUSE: kısa bir Windows kilidi çalışan botun emirlerini sildirmemeli."""
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    pause_zone_for_safety(1, state.active_zones_state)
    bot.tick()
    before = len(fake_mt5.robot_orders(MAGIC_ZONE_1))
    ui_state_file.write_text('{"0": "PAU')
    bot.tick(3)
    assert state.active_zones_state == {0: "START", 1: "PAUSE"}
    assert before and len(fake_mt5.robot_orders(MAGIC_ZONE_1)) == before
    assert not any("[ERROR]" in line for line in robot_log())


# --------------------------------------------------------------------------- Bölge listesi değişti
@pytest.mark.feature("ENG-27")
def test_pause_follows_its_zone_when_the_list_changed_before_the_restart(bot, fake_mt5, ui_state_file):
    """Ayar bot çalışırken kaydedildi, bot onu okumadan öldürüldü (piyasa kapalıyken 60 sn uyur):
    ne API ne eski süreç dosyayı taşıdı. Yeni süreç bölgeyi magic'ten bulur."""
    write_settings([make_zone(**A), make_zone(**B), make_zone(**C)])
    bot.start()
    pause_zone_for_safety(1, state.active_zones_state)

    write_settings([make_zone(**B), make_zone(**C)])  # a silindi
    bot.start()
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    assert states(ui_state_file)["0"] == "PAUSE"
    assert not fake_mt5.robot_orders(MAGIC_ZONE_2) and fake_mt5.robot_orders(200003)

    bot.start()  # ikinci yeniden başlatma bir kez daha taşımaz
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}


@pytest.mark.feature("ENG-27")
def test_pause_of_a_deleted_zone_is_not_inherited(bot, fake_mt5):
    write_settings([make_zone(**A), make_zone(**B)])
    bot.start()
    pause_zone_for_safety(0, state.active_zones_state)
    write_settings([make_zone(**B)])
    bot.start()
    bot.tick()
    assert state.active_zones_state == {0: "START"} and fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-27")
def test_pause_of_a_zone_added_while_running_survives(bot, fake_mt5):
    write_settings([make_zone(**A)])
    bot.start()
    write_settings([make_zone(**A), make_zone(**B)])  # sona eklendi: taşınacak bir şey yok
    bot.tick()
    pause_zone_for_safety(1, state.active_zones_state)
    bot.start()
    bot.tick()
    assert state.active_zones_state == {0: "START", 1: "PAUSE"}
    assert not fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-27")
def test_running_bot_moves_the_kept_state_only_once(bot, fake_mt5):
    write_settings([make_zone(**A), make_zone(**B), make_zone(**C)])
    bot.start()
    pause_zone_for_safety(1, state.active_zones_state)
    write_settings([make_zone(**B), make_zone(**C)])
    bot.tick()  # çalışan bot taşır (rekey_zone_state)
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    bot.start()
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}


@pytest.mark.feature("ENG-27")
def test_settings_unreadable_at_start_do_not_lose_the_pause(bot, fake_mt5):
    write_settings([make_zone(**A), make_zone(**B), make_zone(**C)])
    bot.start()
    pause_zone_for_safety(1, state.active_zones_state)
    settings = os.path.join(paths.CONFIGS_DIR, f"settings_{TEST_ACCOUNT_ID}.json")
    with open(settings, "w", encoding="utf-8") as f:
        f.write('{"ZONES": [')
    bot.start()
    bot.tick()
    write_settings([make_zone(**B), make_zone(**C)])
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    assert not fake_mt5.robot_orders(MAGIC_ZONE_2) and fake_mt5.robot_orders(200003)


@pytest.mark.feature("ENG-27")
def test_locked_file_at_start_does_not_lose_the_zone_order(bot, fake_mt5, monkeypatch, ui_state_file):
    """Açılışta dosya taşınamadı ve süreç yeniden denemeden öldü: sonraki süreç eski sırayı hâlâ bilir."""
    import src.core.grid_zone_state as zs

    write_settings([make_zone(**A), make_zone(**B), make_zone(**C)])
    bot.start()
    pause_zone_for_safety(1, state.active_zones_state)
    write_settings([make_zone(**B), make_zone(**C)])

    def locked(*_a, **_k):
        raise PermissionError("in use")

    with monkeypatch.context() as patch:
        patch.setattr(zs, "atomic_write_json", locked)
        bot.start()
        assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    assert states(ui_state_file) == {"1": "PAUSE"}  # eski sıra

    bot.start()
    bot.tick()
    assert state.active_zones_state == {0: "PAUSE", 1: "START"}
    assert not fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-27")
def test_pause_of_an_appended_zone_the_bot_never_read_survives(bot, fake_mt5, ui_state_file):
    write_settings([make_zone(**A)])
    bot.start()
    write_settings([make_zone(**A), make_zone(**B)])
    ui_state_file.write_text(json.dumps({"1": "PAUSE"}))  # arayüz yeni bölgeyi durdurdu, bot okumadan öldü
    bot.start()
    bot.tick()
    assert state.active_zones_state == {0: "START", 1: "PAUSE"}


@pytest.mark.feature("ENG-10")
def test_unreadable_zone_states_do_not_drop_a_pending_close(bot, fake_mt5, ui_state_file):
    m = fake_mt5
    write_settings([make_zone(**A, clear_on_exit=True, clear_scope="Tüm İşlemler"), make_zone(**B)])
    bot.start()
    bot.tick()
    position = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.5, tp=96.6, magic=MAGIC_ZONE_1)
    m.set_price("USOUSD", 111.0, fill=False)
    m.reject(10004, 1)
    bot.tick()
    assert position in m.positions
    ui_state_file.write_text("{")
    bot.start()
    assert state.active_zones_state == {0: "AUTO_CLEAR", 1: "PAUSE"}
    bot.tick()
    assert position not in m.positions


# --------------------------------------------------------------------------- Telefon STOP'u
@pytest.mark.feature("ENG-13")
def test_remote_stop_survives_restart(bot, fake_mt5):
    m = fake_mt5
    write_settings([make_zone(**A)])
    bot.start()
    bot.tick()
    assert m.robot_orders()
    signal = bot.signal(1.0)
    bot.tick()
    assert state.remote_paused and not m.robot_orders() and signal not in m.orders

    bot.start()
    assert state.remote_paused is True
    bot.tick(3)
    assert m.robot_orders() == []


@pytest.mark.feature("ENG-13")
def test_remote_start_works_after_restart_and_ends_the_stop(bot, fake_mt5):
    m = fake_mt5
    write_settings([make_zone(**A)])
    bot.start()
    bot.signal(1.0)
    bot.tick()
    bot.start()

    signal = bot.signal(2.0)
    bot.tick(2)
    assert state.remote_paused is False and m.robot_orders() and signal not in m.orders

    bot.start()  # START de kalıcıdır
    bot.tick()
    assert state.remote_paused is False and m.robot_orders()


@pytest.mark.feature("ENG-13")
def test_zone_restart_does_not_end_the_remote_stop(bot, fake_mt5, ui_state_file):
    """Bugünkü davranış: arayüz bölgeyi START yazar, motor uzaktan durdurulmuşken emir koymaz."""
    write_settings([make_zone(**A)])
    bot.start()
    bot.signal(1.0)
    bot.tick()
    ui_state_file.write_text(json.dumps({"0": "START"}))
    bot.tick(2)
    assert fake_mt5.robot_orders() == []
    bot.start()
    bot.tick(2)
    assert state.remote_paused and fake_mt5.robot_orders() == []


@pytest.mark.feature("ENG-13")
@pytest.mark.parametrize("content", ['{"remote_', "[]", '{"remote_stop": "no"}'])
def test_unreadable_stop_file_counts_as_stopped(bot, fake_mt5, robot_log, content):
    write_settings([make_zone(**A)])
    path = paths.get_stops_path(TEST_ACCOUNT_ID)
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)
    bot.start()
    bot.tick(2)
    assert state.remote_paused is True and fake_mt5.robot_orders() == []
    assert any("[ERROR]" in line and "stops_1001.json" in line for line in robot_log())

    bot.signal(2.0)  # telefondan START yolu açık
    bot.tick(2)
    assert fake_mt5.robot_orders()
    bot.start()
    assert state.remote_paused is False


@pytest.mark.feature("ENG-13")
def test_signal_stays_until_the_stop_is_saved(bot, fake_mt5, monkeypatch):
    """Kayıt yazılamadıysa sinyal emri MT5'te kalır: süreç o anda ölse de STOP kaybolmaz."""
    from src.utils import bot_stops

    write_settings([make_zone(**A)])
    bot.start()
    signal = bot.signal(1.0)
    real = bot_stops.atomic_write_json

    def refuse(*_a, **_k):
        raise PermissionError("in use")

    monkeypatch.setattr(bot_stops, "atomic_write_json", refuse)
    bot.tick()
    assert state.remote_paused is True and signal in fake_mt5.orders
    monkeypatch.setattr(bot_stops, "atomic_write_json", real)
    bot.tick()
    assert signal not in fake_mt5.orders
    bot.start()
    assert state.remote_paused is True


@pytest.mark.feature("ENG-13")
def test_start_ends_a_stop_that_was_never_saved(bot, fake_mt5, monkeypatch):
    """Yazılamayan STOP'un sinyali MT5'te bekler; sonraki START onu da temizler, yoksa STOP geri gelirdi."""
    from src.utils import bot_stops

    write_settings([make_zone(**A)])
    bot.start()

    def refuse(*_a, **_k):
        raise PermissionError("in use")

    monkeypatch.setattr(bot_stops, "atomic_write_json", refuse)
    stop = bot.signal(1.0)
    bot.tick()
    assert state.remote_paused is True and stop in fake_mt5.orders
    start = bot.signal(2.0)
    bot.tick(3)
    assert state.remote_paused is False and fake_mt5.robot_orders()
    assert stop not in fake_mt5.orders and start not in fake_mt5.orders


# --------------------------------------------------------------------------- Bot süreci (bot_runner)
@pytest.fixture
def runner(bot, fake_mt5, monkeypatch, tmp_path):
    """bot_runner.main() gerçek hâliyle; yalnız MT5 bağlantısı ve sonsuz döngü sahte."""
    import src.core.auto_grid_engine as engine
    import src.core.bot_runner as bot_runner

    (tmp_path / "configs" / "accounts.json").write_text(json.dumps([{"id": TEST_ACCOUNT_ID, "login": TEST_ACCOUNT_ID}]))
    monkeypatch.setattr(bot_runner, "project_root", tmp_path)
    monkeypatch.setattr(bot_runner, "redirect_stdio_to_log", lambda _acc: None)
    monkeypatch.setattr(bot_runner, "connect_to_mt5_with_timeout", lambda *_a, **_k: (True, False, None))
    monkeypatch.setattr(bot_runner, "build_synced_state", lambda *_a, **_k: {})
    monkeypatch.setattr(bot_runner.sys, "argv", ["bot_runner.py", TEST_ACCOUNT_ID, "Auto Grid"])
    monkeypatch.setattr(time, "sleep", lambda *_: None)  # main() time.sleep'i sarar; test sonunda geri gelir
    seen = {}

    def main_loop():
        with open(paths.get_metrics_path(TEST_ACCOUNT_ID), encoding="utf-8") as f:
            seen["metrics"] = json.load(f)
        bot.start()
        bot.tick()

    monkeypatch.setattr(engine, "main_loop", main_loop)

    def run():
        bot_runner.main()
        return seen["metrics"]

    return run


@pytest.mark.feature("ENG-14")
def test_bot_process_keeps_only_real_stops(runner, bot, fake_mt5, ui_state_file):
    """bot_runner eskiden dosyadaki her kaydı PAUSE yapıyordu; dosya artık silinmediği için START da dururdu."""
    write_settings([make_zone(**A), make_zone(**B), make_zone(**C)])
    ui_state_file.write_text(json.dumps({"0": "START", "1": "AUTO_CLEAR", "2": "CLEAR"}))
    metrics = runner()
    assert state.active_zones_state == {0: "START", 1: "AUTO_CLEAR", 2: "START"}
    assert metrics["remote_paused"] is False


@pytest.mark.feature("ENG-14")
@pytest.mark.parametrize("failure", ["connection", "startup check"])
def test_failed_start_trades_nothing_and_keeps_the_stops(runner, bot, fake_mt5, monkeypatch, ui_state_file, failure):
    """Eskiden bot_runner dosyayı PAUSE yapıyordu ve başlangıç denetimi başarısızsa öyle kalıyordu. İşlem etkisi
    yoktu (süreç kapanır); şimdi dosya olduğu gibi kalır ve sonraki başlangıç yalnız gerçek durdurmayı korur."""
    import src.core.bot_runner as bot_runner
    from src.core import loop

    m = fake_mt5
    write_settings([make_zone(**A), make_zone(**B)])
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.5, magic=MAGIC_ZONE_1)
    content = json.dumps({"0": "START", "1": "PAUSE"})
    ui_state_file.write_text(content)
    if failure == "connection":
        monkeypatch.setattr(bot_runner, "connect_to_mt5_with_timeout", lambda *_a, **_k: (False, False, "x"))
        with pytest.raises(SystemExit):
            runner()
    else:
        import src.core.auto_grid_engine as engine

        monkeypatch.setattr(m, "terminal_info", lambda: None)
        monkeypatch.setattr(engine, "main_loop", lambda: loop.main_loop(m, 1001, "", ""))
        bot_runner.main()
        assert state.is_running is False
    assert m.sent == [] and len(m.robot_orders()) == 1
    assert ui_state_file.read_text() == content


@pytest.mark.feature("ENG-13")
def test_bot_process_reports_the_remote_stop_while_it_connects(runner, bot, fake_mt5):
    write_settings([make_zone(**A)])
    bot.start()
    bot.signal(1.0)
    bot.tick()
    assert runner()["remote_paused"] is True
    assert state.remote_paused is True and fake_mt5.robot_orders() == []


@pytest.mark.feature("ENG-13")
def test_first_update_takes_over_the_stop_of_the_old_bot(runner, fake_mt5, ui_state_file):
    """Eski bot STOP'u yalnız bellekte tuttu, ama metrik dosyasına yazdı."""
    write_settings([make_zone(**A)])
    ui_state_file.write_text(json.dumps({"0": "PAUSE"}))
    with open(paths.get_metrics_path(TEST_ACCOUNT_ID), "w", encoding="utf-8") as f:
        json.dump({"remote_paused": True}, f)
    assert runner()["remote_paused"] is True
    assert state.remote_paused is True and fake_mt5.robot_orders() == []


@pytest.mark.feature("ENG-13")
def test_stale_metrics_do_not_stop_a_bot_that_was_started_from_the_phone(runner, bot, fake_mt5):
    """Yalnız eski kodun metriği devralınır; yeni kodda dosya geçerlidir."""
    write_settings([make_zone(**A)])
    bot.start()
    with open(paths.get_metrics_path(TEST_ACCOUNT_ID), "w", encoding="utf-8") as f:
        json.dump({"remote_paused": True}, f)
    assert runner()["remote_paused"] is False
    assert state.remote_paused is False and fake_mt5.robot_orders()
