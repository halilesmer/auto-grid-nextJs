"""1227-A3.1 + 1227-A3.6: yalnız kullanıcının /start'ı (bot dururken) durdurmaları sıfırlar."""
import json
import os

import pytest

import src.api.bot_control as bot_control
import src.api.settings as settings_api
import src.utils.bot_watchdog as wd
from src.utils import paths
from src.utils.bot_stops import adopt_stop_of_old_bot, load_stops, no_stops

ACC = "1001"


@pytest.fixture
def worker(client, seed_accounts, monkeypatch):
    """/start, bakım ve bekçi gerçek; süreç, MT5 ve sembol okuma sahte."""
    seed_accounts({"id": ACC, "login": ACC, "server": "Demo"})

    class Env:
        running = False
        orphan = False
        outdated = False
        connects = True
        started: list = []

        def start(self):
            return client.post(f"/api/start?account_id={ACC}")

    env = Env()
    env.started = []

    def start_process(account_id, engine_name="Auto Grid"):
        env.started.append(stops())
        env.running = True
        return True

    def stop_process(_acc):
        env.running = False
        return True

    for module in (bot_control, wd):
        monkeypatch.setattr(module, "is_bot_running", lambda _acc: env.running)
        monkeypatch.setattr(module, "start_bot_process", start_process)
        monkeypatch.setattr(module, "stop_bot_process", stop_process)
    monkeypatch.setattr(settings_api, "is_bot_running", lambda _acc: env.running)
    monkeypatch.setattr(bot_control, "find_bot_processes", lambda _acc: ["p"] if env.running or env.orphan else [])
    monkeypatch.setattr(bot_control, "is_bot_outdated", lambda _acc: env.outdated)
    monkeypatch.setattr(bot_control, "_running_bot_is_healthy", lambda _acc: True)
    monkeypatch.setattr(bot_control, "_is_elevated", lambda: False)
    monkeypatch.setattr(
        bot_control, "connect_to_mt5_with_timeout", lambda *_a: (env.connects, False, None if env.connects else "x")
    )
    monkeypatch.setattr(bot_control, "get_mt5_symbols", lambda: [])
    monkeypatch.setattr(bot_control, "shutdown_mt5", lambda: None)
    wd._watched.clear()
    yield env
    wd._watched.clear()


def write_stops():
    with open(paths.get_ui_state_path(ACC), "w", encoding="utf-8") as f:
        json.dump({"0": "PAUSE", "1": "AUTO_CLEAR"}, f)
    with open(paths.get_stops_path(ACC), "w", encoding="utf-8") as f:
        json.dump({"remote_stop": True, "exit_close": {"200002": "Farketmez (Hepsi)"}}, f)


def stops():
    """Yeni sürecin açılışta bulacağı durdurmalar (bölgeler, telefon STOP'u + bekleyen kapatmalar).
    bot_runner.main ile aynı sıra: önce eski sürümün STOP'u devralınır."""
    adopt_stop_of_old_bot(ACC)
    return os.path.exists(paths.get_ui_state_path(ACC)), load_stops(ACC)[0] != no_stops()


KEPT, RESET = (True, True), (False, False)


@pytest.mark.feature("ENG-10")
@pytest.mark.feature("ENG-11")
@pytest.mark.feature("ENG-13")
def test_manual_start_of_a_stopped_bot_resets_the_stops(worker):
    write_stops()
    assert worker.start().status_code == 200
    assert worker.started == [RESET]


def write_metrics_of_old_bot():
    """Eski sürüm telefon STOP'unu yalnız metrik dosyasında bıraktı."""
    with open(paths.get_metrics_path(ACC), "w", encoding="utf-8") as f:
        json.dump({"remote_paused": True}, f)


@pytest.mark.feature("ENG-13")
def test_manual_start_does_not_take_over_the_stop_of_an_old_bot(worker, monkeypatch):
    """Metrik dosyası kilitliyse /start onu silemez; elle başlatma yine de temiz başlangıçtır."""
    write_metrics_of_old_bot()
    real = os.remove

    def locked(path, *a, **k):
        if path == paths.get_metrics_path(ACC):
            raise PermissionError("in use")
        return real(path, *a, **k)

    monkeypatch.setattr(os, "remove", locked)
    assert worker.start().status_code == 200
    assert os.path.exists(paths.get_metrics_path(ACC)) and worker.started == [RESET]


@pytest.mark.feature("ENG-13")
def test_automatic_restart_takes_over_the_stop_of_an_old_bot(worker):
    write_metrics_of_old_bot()
    worker.running = worker.outdated = True
    bot_control.startup_maintenance({ACC: "Auto Grid"})
    assert worker.started == [(False, True)]


@pytest.mark.feature("BOT-03")
def test_restart_button_takes_over_the_stop_of_an_old_bot(worker):
    """/start çalışan eski sürümü değiştirir ve metrik dosyasını siler: STOP ondan önce kaydedilir."""
    write_metrics_of_old_bot()
    worker.running = worker.outdated = True
    assert worker.start().status_code == 200
    assert worker.started == [(False, True)]


@pytest.mark.feature("ENG-13")
def test_start_of_a_running_bot_resets_nothing(worker):
    write_stops()
    worker.running = True
    assert worker.start().status_code == 200
    assert worker.started == [] and stops() == KEPT


@pytest.mark.feature("BOT-03")
@pytest.mark.parametrize("attr", ["outdated", "orphan"])
def test_start_that_replaces_a_running_process_resets_nothing(worker, attr):
    write_stops()
    worker.running = attr == "outdated"
    setattr(worker, attr, True)
    assert worker.start().status_code == 200
    assert worker.started == [KEPT]


@pytest.mark.feature("ENG-13")
def test_manual_start_without_mt5_connection_resets_nothing(worker):
    """Bot süreci açılmadı: bekçi sonradan başlatırsa durdurmalar yerinde olmalı."""
    write_stops()
    worker.connects = False
    assert worker.start().status_code == 500
    assert worker.started == [] and stops() == KEPT


@pytest.mark.feature("BOT-03")
def test_restart_after_an_update_keeps_the_stops(worker):
    write_stops()
    worker.running = worker.outdated = True
    bot_control.startup_maintenance({ACC: "Auto Grid"})
    assert worker.started == [KEPT]


@pytest.mark.feature("BOT-07")
def test_resume_after_a_reboot_keeps_the_stops(worker):
    write_stops()
    bot_control.startup_maintenance({ACC: "Auto Grid"})
    assert worker.started == [KEPT]


@pytest.mark.feature("BOT-05")
@pytest.mark.parametrize("hung", [False, True])
def test_watchdog_restart_keeps_the_stops(worker, hung):
    write_stops()
    worker.running = hung
    assert wd._restart(ACC, wd._Entry(engine_name="Auto Grid"), hung) is True
    assert worker.started == [KEPT]


@pytest.mark.feature("ENG-27")
def test_settings_saved_after_a_crash_move_the_kept_pause_to_its_zone(client, worker, worker_dir):
    """Liste iki kez değişti: önce bot çalışırken (okuyamadan öldü), sonra süreç yokken. API yalnız son
    değişikliği görür; dosyanın sırasını kayıttan bilir."""
    from src.utils.zone_magic import record_zone_order

    a, b, c = ({"id": i, "symbol": "USOUSD"} for i in "abc")
    url = f"/api/settings/{ACC}"
    assert client.post(url, json={"settings": {"ZONES": [a, b, c]}}).status_code == 200
    ui = paths.get_ui_state_path(ACC)
    with open(ui, "w", encoding="utf-8") as f:
        json.dump({"2": "PAUSE"}, f)  # c duruyor
    record_zone_order(ui, [200001, 200002, 200003])  # botun son bildiği sıra

    worker.running = True
    client.post(url, json={"settings": {"ZONES": [b, c]}})
    with open(ui, encoding="utf-8") as f:
        assert json.load(f) == {"2": "PAUSE"}  # bot çalışıyor: API dokunmaz
    worker.running = False
    client.post(url, json={"settings": {"ZONES": [c]}})
    with open(ui, encoding="utf-8") as f:
        assert json.load(f) == {"0": "PAUSE"}


@pytest.mark.feature("BOT-01")
def test_calisan_botun_oturumuna_dokunulmaz(worker, monkeypatch):
    """1227-A3.54: bot çalışıyor ve sağlıklıysa /start terminale bağlanmaz (login oturumu yeniden kurar)."""
    monkeypatch.setattr(bot_control, "connect_to_mt5_with_timeout", lambda *_a, **_k: pytest.fail("MT5'e bağlandı"))
    worker.running = True

    res = worker.start()

    assert res.status_code == 200 and "already running" in res.json()["message"]
    assert worker.started == []
