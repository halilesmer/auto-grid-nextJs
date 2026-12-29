"""Motorun durum dosyaları okunamıyorsa boş sayılmaz (1227-A3; ENG-24, ENG-31).

Fraktal "işlenmiş" kaydı (fractal_state_<hesap>.json) ve spread korumasının öğrenme kaydı.
- Geçici okunamama (Windows'ta başka süreç dosyayı açık tutar: open() ve os.replace PermissionError verir): dosyaya
  yazılmaz, her turda yeniden denenir, o sırada yeni giriş yoktur.
- Kalıcı bozukluk (geçersiz JSON, beklenmeyen yapı): dosyanın kopyası <ad>.corrupt olur. Spread yeniden öğrenilir;
  fraktal kaydı yeniden üretilemez, bu yüzden o anda görünen fraktallar işlenmiş sayılır.
"""
import builtins
import json
import os
from pathlib import Path

import pytest

from src.core import clock
from src.core.spread_guard import SpreadGuard
from src.core.state import state
from src.utils import atomic_json
from src.utils.paths import get_fractal_state_path, get_spread_state_path
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import MAGIC_ZONE_1, EngineHarness, make_zone
from tests.unit.test_eng_fractal_entry import (
    FLAT,
    SHAPE,
    STEP,
    T0,
    UP_IDX,
    _broker_clock,  # noqa: F401  (autouse: tik zamanı oluşan mumun içinde)
    bars,
    fractal_zone,
)

MAGIC_ZONE_2 = MAGIC_ZONE_1 + 1
UP_KEY = "zone-test:USOUSD:H4:U"
UP_TIME = T0 + UP_IDX * STEP


@pytest.fixture(autouse=True)
def _no_sleep(monkeypatch):
    monkeypatch.setattr(atomic_json.time, "sleep", lambda _s: None)


@pytest.fixture
def logs(monkeypatch):
    """log_message her modülde ayrı bağlı: hepsi yazmadan önce bu listeye düşer."""
    lines = []
    import src.core.grid_execution.fractal_entry as fractal_entry
    import src.core.grid_helpers as grid_helpers

    def record(msg, level="INFO", *_a, **_k):
        lines.append((level, msg))

    monkeypatch.setattr(grid_helpers, "log_message", record)
    monkeypatch.setattr(fractal_entry, "default_log_message", record)
    return lines


@pytest.fixture
def lock(monkeypatch):
    """lock(path): o dosya okunamaz ve değiştirilemez; unlock() açar."""
    held = set()
    real_open, real_replace = builtins.open, os.replace

    def is_held(path):
        return isinstance(path, (str, os.PathLike)) and os.fspath(path) in held

    def locked_open(path, *args, **kwargs):
        if is_held(path):
            raise PermissionError("in use")
        return real_open(path, *args, **kwargs)

    def locked_replace(src, dst, *args, **kwargs):
        if is_held(dst):
            raise PermissionError("in use")
        return real_replace(src, dst, *args, **kwargs)

    monkeypatch.setattr(builtins, "open", locked_open)
    monkeypatch.setattr(os, "replace", locked_replace)

    class Lock:
        def __call__(self, path):
            held.add(os.fspath(path))

        def unlock(self):
            held.clear()

    return Lock()


def fractal_file() -> Path:
    return Path(get_fractal_state_path(TEST_ACCOUNT_ID))


def stored_done() -> dict:
    return json.loads(fractal_file().read_text(encoding="utf-8"))["done"]


def write_done(done: dict):
    fractal_file().write_text(json.dumps({"done": done}), encoding="utf-8")


def fractal_bot(fake_mt5, *more_zones, **overrides):
    fake_mt5.set_rates("USOUSD", fake_mt5.TIMEFRAME_H4, bars(FLAT + SHAPE))
    return EngineHarness(fake_mt5, [fractal_zone(**overrides), *more_zones])


def entries(fake_mt5):
    return sorted(round(o.price_open, 3) for o in fake_mt5.robot_orders(MAGIC_ZONE_1))


def add_fractal_position(fake_mt5):
    """Üst fraktalın dolmuş emri: pozisyonun açıklaması fraktalı işlenmiş yapar."""
    position = fake_mt5.add_position("USOUSD", fake_mt5.POSITION_TYPE_BUY, 97.6, magic=MAGIC_ZONE_1)
    position.comment = f"AutoGrid_Z1_FU{UP_TIME}"


def about(logs, word):
    return [(level, msg) for level, msg in logs if word in msg]


# --------------------------------------------------------------------------- fraktal kaydı: kalıcı bozukluk
BROKEN_FRACTAL_FILES = [
    "",
    '{"done": {"zone-test:USOUSD:H4:U": [17000',
    "[]",
    "null",
    "{}",
    '{"done": []}',
    '{"done": null}',
    '{"done": {"zone-test:USOUSD:H4:U": "x"}}',
    '{"done": {"zone-test:USOUSD:H4:U": [null]}}',
    '{"done": {"zone-test:USOUSD:H4:U": {"a": 1}}}',
    '{"done": {}, "rebuild": 5}',
    '{"done": {}, "rebuild": {"until": "x", "keys": []}}',
]
# Yeni üst fraktal 97,45; alt fraktal 96,5 aynı kalır
NEWER = FLAT + SHAPE + [(97.2, 96.8), (97.45, 96.9), (97.3, 96.85), (97.25, 96.9)]


def corrupt_copy(path: Path) -> Path:
    return Path(f"{path}.corrupt")


def set_bars(fake_mt5, hl, timeframe=None):
    fake_mt5.set_rates("USOUSD", timeframe or fake_mt5.TIMEFRAME_H4, bars(hl))


@pytest.mark.feature("ENG-24")
@pytest.mark.parametrize("content", BROKEN_FRACTAL_FILES)
def test_damaged_record_skips_the_visible_fractals_and_goes_on_with_new_ones(fake_mt5, logs, content):
    fractal_file().write_text(content, encoding="utf-8")
    bot = fractal_bot(fake_mt5)
    for _ in range(3):
        bot.tick()
    assert fake_mt5.orders == []
    assert corrupt_copy(fractal_file()).read_text(encoding="utf-8") == content
    assert [level for level, _ in about(logs, fractal_file().name)] == ["ERROR"]

    set_bars(fake_mt5, NEWER)
    bot.tick()
    assert entries(fake_mt5) == [97.45]

    state.reset()  # yeniden başlatma: onarılan kayıt geçerli
    bot = fractal_bot(fake_mt5)
    bot.tick()
    assert 97.6 not in entries(fake_mt5) and 96.5 not in entries(fake_mt5)


@pytest.mark.feature("ENG-24")
def test_damaged_record_keeps_the_order_that_is_still_pending(fake_mt5):
    """MT5'te bekleyen emri olan fraktal işlenmemiştir: emri silinmez, sonradan elle silinirse işlenmiş sayılır."""
    fractal_bot(fake_mt5).tick()
    fake_mt5.orders[:] = [o for o in fake_mt5.orders if o.type == fake_mt5.ORDER_TYPE_BUY_STOP]
    ticket = fake_mt5.orders[0].ticket
    state.reset()
    fractal_file().write_text("{", encoding="utf-8")
    bot = fractal_bot(fake_mt5)
    bot.tick()
    bot.tick()
    assert [o.ticket for o in fake_mt5.orders] == [ticket]  # alt fraktal (96,5) atlandı
    fake_mt5.orders.clear()
    bot.tick()
    bot.tick()
    assert fake_mt5.orders == []


@pytest.mark.feature("ENG-24")
def test_damaged_record_also_counts_for_a_zone_that_was_paused(fake_mt5):
    """Duraklamış bölge o anda işlenmez: ilk işlendiğinde, yeniden başlatmadan sonra da, eski fraktalları atlar."""
    fractal_file().write_text("{", encoding="utf-8")
    second = fractal_zone(id="second", magic=MAGIC_ZONE_2, is_active=False)
    bot = fractal_bot(fake_mt5, second, magic=MAGIC_ZONE_1)
    bot.tick()
    state.reset()
    bot = fractal_bot(fake_mt5, {**second, "is_active": True}, magic=MAGIC_ZONE_1)
    bot.tick()
    assert fake_mt5.orders == []
    set_bars(fake_mt5, NEWER)
    bot.tick()
    assert [round(o.price_open, 3) for o in fake_mt5.robot_orders(MAGIC_ZONE_2)] == [97.45]


@pytest.mark.feature("ENG-24")
def test_zone_created_long_after_the_damage_uses_its_visible_fractals(fake_mt5):
    """Kural yalnız bozukluk anına kadarki fraktalları atlar; sonradan oluşanlar yeni bölgede aday olur."""
    wall = [T0 + (UP_IDX + 1) * STEP - 14 * 3600]  # sınır (en büyük broker farkı +14 sa): 97,6'nın mumundan 1 mum sonra
    clock.set_clock(lambda: wall[0])
    try:
        fractal_file().write_text("{", encoding="utf-8")
        bot = fractal_bot(fake_mt5)
        bot.tick()
        wall[0] = T0 + 60 * STEP
        bot.zones[0]["id"] = "later"
        bot.tick()
        assert entries(fake_mt5) == [96.5]  # 97,6 bozukluktan önce, 96,5 sonra
    finally:
        clock.set_clock(None)


@pytest.mark.feature("ENG-24")
def test_damaged_record_is_not_replaced_without_a_copy(fake_mt5, lock, logs):
    fractal_file().write_text("{", encoding="utf-8")
    lock(corrupt_copy(fractal_file()))
    bot = fractal_bot(fake_mt5)
    bot.tick()
    bot.tick()
    set_bars(fake_mt5, NEWER)
    bot.tick()
    assert fake_mt5.orders == []
    assert fractal_file().read_text(encoding="utf-8") == "{"
    lock.unlock()
    bot.tick()
    assert fake_mt5.orders == []
    assert corrupt_copy(fractal_file()).read_text(encoding="utf-8") == "{"
    assert stored_done()


@pytest.mark.feature("ENG-24")
def test_restart_before_the_repaired_record_is_written_skips_again(fake_mt5, monkeypatch):
    """Bozuk dosya yeni kayıt yazılana kadar yerinde durur: süreç arada ölürse kayıt "yok" sayılmaz."""
    import src.core.grid_execution.fractal_entry as fractal_entry

    def full_disk(*_a, **_k):
        raise OSError("disk full")

    fractal_file().write_text("{", encoding="utf-8")
    with monkeypatch.context() as patch:
        patch.setattr(fractal_entry, "atomic_write_json", full_disk)
        fractal_bot(fake_mt5).tick()
        assert fake_mt5.orders == []
    assert fractal_file().read_text(encoding="utf-8") == "{"
    state.reset()
    fractal_bot(fake_mt5).tick()
    assert fake_mt5.orders == []


# --------------------------------------------------------------------------- fraktal kaydı: geçici okunamama
@pytest.mark.feature("ENG-24")
def test_locked_record_is_read_later_and_the_handled_fractal_stays_skipped(fake_mt5, lock):
    write_done({UP_KEY: [UP_TIME]})
    before = fractal_file().read_text(encoding="utf-8")
    bot = fractal_bot(fake_mt5)
    lock(fractal_file())
    bot.tick()
    assert fake_mt5.orders == []
    lock.unlock()
    assert fractal_file().read_text(encoding="utf-8") == before
    bot.tick()
    assert entries(fake_mt5) == [96.5]  # yalnız alt fraktal; üst fraktal işlenmişti


@pytest.mark.feature("ENG-24")
def test_fractal_handled_while_locked_joins_the_stored_list(fake_mt5, lock):
    older = UP_TIME - 10 * STEP
    write_done({UP_KEY: [older]})
    bot = fractal_bot(fake_mt5)
    lock(fractal_file())
    add_fractal_position(fake_mt5)
    bot.tick()
    fake_mt5.positions.clear()
    lock.unlock()
    bot.tick()
    bot.tick()
    assert stored_done() == {UP_KEY: [older, UP_TIME]}
    assert entries(fake_mt5) == [96.5]


@pytest.mark.feature("ENG-24")
def test_existing_orders_and_stops_are_managed_while_locked(fake_mt5, lock):
    bot = fractal_bot(fake_mt5)
    bot.tick()
    assert entries(fake_mt5) == [96.5, 97.6]
    write_done({})
    state.reset()  # bot yeniden başladı
    bot = fractal_bot(fake_mt5, fractal_sl_buffer=0.1)
    lock(fractal_file())
    bot.tick()
    assert entries(fake_mt5) == [96.5, 97.6]  # emirler durur
    buy = next(o for o in fake_mt5.orders if o.type == fake_mt5.ORDER_TYPE_BUY_STOP)
    assert buy.sl == pytest.approx(96.7)  # yeni tampon uygulandı
    bot.zones[0]["order_type"] = "SELL"
    bot.tick()
    assert entries(fake_mt5) == [96.5]  # iptal de sürer


@pytest.mark.feature("ENG-24")
def test_grid_zone_is_not_affected_by_the_fractal_record(fake_mt5, lock):
    write_done({})
    lock(fractal_file())
    fractal_bot(fake_mt5, make_zone(id="grid", magic=MAGIC_ZONE_2), magic=MAGIC_ZONE_1).tick()
    assert not fake_mt5.robot_orders(MAGIC_ZONE_1)
    assert fake_mt5.robot_orders(MAGIC_ZONE_2)


@pytest.mark.feature("ENG-24")
def test_missing_record_is_valid(fake_mt5):
    fractal_bot(fake_mt5).tick()
    assert entries(fake_mt5) == [96.5, 97.6]
    assert not corrupt_copy(fractal_file()).exists()


@pytest.mark.feature("ENG-24")
def test_unreadable_record_is_read_once_per_turn_and_logged_once(fake_mt5, lock, logs, monkeypatch):
    from src.core import state_files

    write_done({})
    reads = []
    real = state_files.read_json_for_write
    monkeypatch.setattr(state_files, "read_json_for_write", lambda path: reads.append(path) or real(path))
    bot = fractal_bot(fake_mt5, fractal_zone(id="second", magic=MAGIC_ZONE_2), magic=MAGIC_ZONE_1)
    lock(fractal_file())
    for turn in range(1, 4):
        bot.tick()
        assert len(reads) == turn  # iki fraktal bölge, tur başına tek okuma
    name = fractal_file().name
    assert [level for level, _ in about(logs, name)] == ["ERROR"]
    lock.unlock()
    bot.tick()
    bot.tick()
    assert [level for level, _ in about(logs, name)] == ["ERROR", "INFO"]


# --------------------------------------------------------------------------- fraktal kaydı: yazma
@pytest.mark.feature("ENG-24")
def test_failed_write_is_repeated_in_the_next_turn(fake_mt5, lock, logs):
    bot = fractal_bot(fake_mt5, order_type="BUY")
    bot.tick()
    fake_mt5.orders.clear()  # MT5'te elle silindi
    lock(fractal_file())
    bot.tick()
    bot.tick()
    assert fake_mt5.orders == []  # bellekteki kayıt geçerli
    assert not fractal_file().exists()
    assert [level for level, _ in about(logs, fractal_file().name)] == ["ERROR"]
    lock.unlock()
    bot.tick()
    assert stored_done() == {UP_KEY: [UP_TIME]}

    state.reset()  # yeniden başlatma: fraktal işlenmiş kalır
    fractal_bot(fake_mt5, order_type="BUY").tick()
    assert fake_mt5.orders == []


@pytest.mark.feature("ENG-24")
def test_failed_write_is_repeated_while_the_phone_stop_is_active(fake_mt5, lock):
    bot = fractal_bot(fake_mt5, order_type="BUY")
    bot.tick()
    fake_mt5.orders.clear()
    lock(fractal_file())
    bot.tick()
    lock.unlock()
    bot.remote_paused = True
    bot.tick()
    assert stored_done() == {UP_KEY: [UP_TIME]}


@pytest.mark.feature("ENG-24")
def test_failed_write_is_repeated_while_the_market_is_closed(fake_mt5, monkeypatch):
    """Gerçek döngünün "piyasa kapalı" dalı: hafta sonu yeniden başlatma kaydı kaybettirmesin."""
    from src.core import loop

    state.fractal_done = {UP_KEY: {UP_TIME}}
    state.fractal_done_loaded = state.fractal_done_dirty = True
    monkeypatch.setattr(state, "active_symbols", {"USOUSD"})
    monkeypatch.setattr(loop, "load_dynamic_settings", lambda: None)
    monkeypatch.setattr(loop, "run_startup_checks", lambda _m: True)
    monkeypatch.setattr(loop, "check_connection_health", lambda *_a: (True, 0))
    monkeypatch.setattr(loop, "check_remote_commands_wrapper", lambda: None)
    monkeypatch.setattr(loop, "is_market_open", lambda *_a: False)
    monkeypatch.setattr(loop, "_cleanup", lambda _m: None)

    def stop(_seconds):
        state.is_running = False

    monkeypatch.setattr(loop.time, "sleep", stop)
    loop.main_loop(fake_mt5, TEST_ACCOUNT_ID, "pw", "srv")
    assert stored_done() == {UP_KEY: [UP_TIME]}


# --------------------------------------------------------------------------- spread koruması
LIMIT = 0.02  # fake spread 0.01


def spread_file() -> Path:
    return Path(get_spread_state_path(TEST_ACCOUNT_ID))


def guarded(**fields):
    return make_zone(magic=MAGIC_ZONE_1, spread_guard={"enabled": True, "mode": "fixed", "max_spread": LIMIT, **fields})


@pytest.fixture
def now(fake_mt5):
    """Sanal saat; now[0] ilerleyince taze fiyat set_price ile gelir."""
    value = [1_700_000_000.0]
    fake_mt5.clock = lambda: value[0]
    clock.set_clock(lambda: value[0])
    fake_mt5.set_price("USOUSD", 97, 97.01, fill=False)
    yield value
    clock.set_clock(None)


BROKEN_SPREAD_FILES = ["", '{"histories": {"USOUSD": {"sam', "[]", "{}", '{"histories": {"USOUSD": {"samples": [[1, "bad"]]}}}',
                       '{"histories": {}, "latches": {"200001": {"signature": 1}}}']


@pytest.mark.feature("ENG-31")
@pytest.mark.parametrize("content", BROKEN_SPREAD_FILES)
def test_damaged_spread_record_is_kept_as_a_copy_and_learned_again(fake_mt5, now, logs, content):
    spread_file().write_text(content, encoding="utf-8")
    bot = EngineHarness(fake_mt5, [guarded()])
    bot.tick()
    bot.tick()
    assert fake_mt5.orders  # veri piyasadan yeniden gelir: bölge kalıcı kapanmaz
    assert len(json.loads(spread_file().read_text(encoding="utf-8"))["histories"]["USOUSD"]["samples"]) == 1
    assert corrupt_copy(spread_file()).read_text(encoding="utf-8") == content
    assert [level for level, _ in about(logs, spread_file().name)] == ["ERROR"]


@pytest.mark.feature("ENG-31")
def test_damaged_spread_record_is_not_replaced_without_a_copy(fake_mt5, now, lock):
    spread_file().write_text("{", encoding="utf-8")
    lock(corrupt_copy(spread_file()))
    bot = EngineHarness(fake_mt5, [guarded()])
    bot.tick()
    assert fake_mt5.orders == []
    assert spread_file().read_text(encoding="utf-8") == "{"
    lock.unlock()
    bot.tick()
    assert fake_mt5.orders
    assert corrupt_copy(spread_file()).exists()


@pytest.mark.feature("ENG-31")
def test_locked_spread_record_keeps_the_stored_lock_and_the_learned_spread(fake_mt5, now, lock):
    zone = guarded(mode="relative", multiplier=3, bootstrap="wait")
    bot = EngineHarness(fake_mt5, [zone])
    bot.remote_paused = True
    for _ in range(62):
        bot.tick()
        now[0] += 60
        fake_mt5.set_price("USOUSD", 97, 97.01, fill=False)
    fake_mt5.set_price("USOUSD", 97, 97.2, fill=False)  # ihlal: kilit yazılır
    bot.tick()
    stored = json.loads(spread_file().read_text(encoding="utf-8"))
    assert stored["latches"][str(MAGIC_ZONE_1)]["limit"] == 0.03

    state.spread_guard = SpreadGuard()  # yeniden başlatma, dosya bir tur kilitli
    bot.remote_paused = False
    fake_mt5.set_price("USOUSD", 97, 97.01, fill=False)
    lock(spread_file())
    bot.tick()
    assert fake_mt5.orders == []
    lock.unlock()
    assert json.loads(spread_file().read_text(encoding="utf-8")) == stored

    bot.tick()
    status = state.spread_guard.status[MAGIC_ZONE_1]
    assert (status["reason"], status["limit"], status["reference"]) == ("recovering", 0.03, 0.01)
    assert fake_mt5.orders == []
    now[0] += 30
    fake_mt5.set_price("USOUSD", 97, 97.01, fill=False)
    bot.tick()
    assert fake_mt5.orders


@pytest.mark.feature("ENG-31")
def test_unreadable_spread_record_writes_no_lock_of_its_own(fake_mt5, now, lock):
    spread_file().write_text('{"histories": {}, "latches": {}}', encoding="utf-8")
    bot = EngineHarness(fake_mt5, [guarded()])
    lock(spread_file())
    bot.tick()
    assert fake_mt5.orders == []
    lock.unlock()
    bot.tick()
    assert fake_mt5.orders  # bilinmeyen durum ihlal değildir: 30 sn beklemez


@pytest.mark.feature("ENG-31")
def test_switching_the_guard_off_opens_the_zone_while_the_record_is_unreadable(fake_mt5, now, lock):
    spread_file().write_text('{"histories": {}}', encoding="utf-8")
    lock(spread_file())
    bot = EngineHarness(fake_mt5, [guarded()])
    bot.tick()
    assert fake_mt5.orders == []
    bot.zones[0]["spread_guard"]["enabled"] = False
    bot.tick()
    assert fake_mt5.orders
    lock.unlock()
    assert spread_file().read_text(encoding="utf-8") == '{"histories": {}}'


@pytest.mark.feature("ENG-31")
def test_locked_spread_record_is_logged_once(fake_mt5, now, lock, logs):
    spread_file().write_text('{"histories": {}}', encoding="utf-8")
    bot = EngineHarness(fake_mt5, [guarded(), make_zone(id="open", magic=MAGIC_ZONE_2)])
    lock(spread_file())
    bot.tick()
    bot.tick()
    assert not fake_mt5.robot_orders(MAGIC_ZONE_1)
    assert fake_mt5.robot_orders(MAGIC_ZONE_2)  # korumasız bölge çalışır
    lock.unlock()
    bot.tick()
    bot.tick()
    assert fake_mt5.robot_orders(MAGIC_ZONE_1)
    assert [level for level, _ in about(logs, spread_file().name)] == ["ERROR", "INFO"]
