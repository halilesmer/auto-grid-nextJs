"""ACC-11 · Terminal tur ortasında başka hesaba geçerse yazan hiçbir çağrı gönderilmez (1227-A3.11).

Denetim her yazmadan hemen önce (`safe_send_order`) yapılır; tur orada biter, sonraki turda
ACC-11 bağlantı denetimi (`check_connection_health`) hesabı geri alır.
"""
import json

import pytest

import src.core.loop as loop
import src.core.reconnection as reconnection
from src.core.grid_remote import check_remote_commands
from src.core.state import state
from tests.conftest import TEST_ACCOUNT_ID
from tests.helpers import MAGIC_ZONE_1, EngineHarness, make_zone

pytestmark = pytest.mark.feature("ACC-11")

OWN = int(TEST_ACCOUNT_ID)
FOREIGN = 999


def _switch_after_first_send(m):
    """Her order_send'in hangi hesaba gittiğini kaydeder; ilkinden sonra terminal hesap değiştirir."""
    real, logins = m.order_send, []

    def send(request):
        logins.append(m.account.login)
        result = real(request)
        if len(logins) == 1:
            m.account.login = FOREIGN
        return result

    m.order_send = send
    return logins


def _run_turns(monkeypatch, m, turns, reconnect=None):
    """Gerçek ana döngü (bağlantı denetimi, uzaktan komut, tur, kapanış) `turns` tur kadar."""
    done = []

    def sleep(seconds):
        if seconds != state.loop_interval_seconds:
            return  # safe_send_order'ın 0,1 sn'lik beklemesi tur sayılmaz
        done.append(1)
        if len(done) >= turns:
            state.is_running = False

    zones = state.zones
    monkeypatch.setattr(loop, "load_dynamic_settings", lambda: None)
    monkeypatch.setattr(loop, "run_startup_checks", lambda _m: True)
    monkeypatch.setattr(loop.time, "sleep", sleep)
    monkeypatch.setattr(loop, "check_remote_commands_wrapper", lambda: None)
    monkeypatch.setattr(loop, "is_market_open", lambda *_: True)
    h = EngineHarness(m, zones)
    monkeypatch.setattr(loop, "manage_dynamic_grid", h.tick)
    monkeypatch.setattr(reconnection, "_reconnect_mt5", reconnect or (lambda *a, **k: False))
    loop.main_loop(m, OWN, "pw", "srv")


def test_hesap_tur_ortasinda_degisirse_kalan_emirler_gitmez(fake_mt5, monkeypatch, robot_log):
    m = fake_mt5
    state.zones = [make_zone()]
    logins = _switch_after_first_send(m)

    _run_turns(monkeypatch, m, turns=1)

    assert logins == [OWN]
    assert any(f"{FOREIGN} hesabında" in line for line in robot_log())


def test_sonraki_tur_kendi_hesabina_doner_ve_devam_eder(fake_mt5, monkeypatch):
    m = fake_mt5
    state.zones = [make_zone()]
    logins = _switch_after_first_send(m)
    relogins = []

    def reconnect(mt5, account_id, *a, **k):
        relogins.append(account_id)
        mt5.account.login = account_id
        return True

    _run_turns(monkeypatch, m, turns=2, reconnect=reconnect)

    assert relogins == [OWN]
    assert len(logins) > 1 and set(logins) == {OWN}


@pytest.mark.parametrize("action", ["pending", "deal", "close", "sltp", "modify", "remove"])
@pytest.mark.parametrize("account", ["fremd", "unlesbar"])
def test_keine_schreibende_anfrage_ohne_eigenes_konto(fake_mt5, action, account):
    from src.utils.trade_utils import AccountMismatch, safe_send_order

    m = fake_mt5
    order = m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.0, magic=MAGIC_ZONE_1)
    pos = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, magic=MAGIC_ZONE_1)
    base = {"symbol": "USOUSD"}
    request = {
        "pending": dict(base, action=m.TRADE_ACTION_PENDING, type=m.ORDER_TYPE_BUY_LIMIT, price=95.0, volume=0.01),
        "deal": dict(base, action=m.TRADE_ACTION_DEAL, type=m.ORDER_TYPE_BUY, price=97.0, volume=0.01),
        "close": dict(base, action=m.TRADE_ACTION_DEAL, type=m.ORDER_TYPE_SELL, price=97.0, volume=0.01,
                      position=pos.ticket),
        "sltp": dict(base, action=m.TRADE_ACTION_SLTP, position=pos.ticket, tp=98.0, sl=0.0),
        "modify": dict(base, action=m.TRADE_ACTION_MODIFY, order=order.ticket, price=96.0, tp=98.0, sl=0.0),
        "remove": dict(base, action=m.TRADE_ACTION_REMOVE, order=order.ticket),
    }[action]
    if account == "fremd":
        m.account.login = FOREIGN
    else:
        m.account_info = lambda: None

    with pytest.raises(AccountMismatch):
        safe_send_order(m, request)
    assert m.sent == []


def test_abgelehnte_vorpruefung_im_fremden_konto_zaehlt_nicht_als_auftragsfehler(fake_mt5):
    from src.utils.trade_utils import AccountMismatch, safe_send_order

    m = fake_mt5
    m.account.login = FOREIGN
    m.reject(10019)  # yabancı hesapta teminat yok
    with pytest.raises(AccountMismatch):
        safe_send_order(m, {"action": m.TRADE_ACTION_PENDING, "symbol": "USOUSD", "volume": 0.01,
                            "type": m.ORDER_TYPE_BUY_LIMIT, "price": 95.0})


def test_fernbefehl_loescht_keine_orders_des_fremden_kontos(fake_mt5):
    from src.utils.trade_utils import AccountMismatch

    m = fake_mt5
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.0, magic=MAGIC_ZONE_1)
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 80.0, comment="GRID:STOP")
    m.account.login = FOREIGN

    with pytest.raises(AccountMismatch):
        check_remote_commands(m, False, [make_zone()])
    assert m.sent == [] and len(m.orders) == 2


def test_fernbefehl_im_fremden_konto_beendet_nur_die_runde(fake_mt5, monkeypatch, robot_log):
    import src.core.wrappers as wrappers

    m = fake_mt5
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 80.0, comment="GRID:STOP")
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.0, magic=MAGIC_ZONE_1)
    turns, ticks = [], []
    monkeypatch.setattr(wrappers, "mt5", m)
    monkeypatch.setattr(loop, "load_dynamic_settings", lambda: None)
    monkeypatch.setattr(loop, "run_startup_checks", lambda _m: True)
    monkeypatch.setattr(loop, "manage_dynamic_grid", lambda: ticks.append(1))
    monkeypatch.setattr(loop, "_cleanup", lambda _m: None)

    def healthy(*a, **k):
        m.account.login = FOREIGN  # denetimden hemen sonra değişir
        return True, 0

    def sleep(_s):
        turns.append(1)
        state.is_running = False

    monkeypatch.setattr(loop, "check_connection_health", healthy)
    monkeypatch.setattr(loop.time, "sleep", sleep)

    loop.main_loop(m, OWN, "pw", "srv")

    assert turns == [1] and ticks == []
    assert m.sent == [] and len(m.orders) == 2 and state.remote_paused is False


def test_kapanis_temizligi_fremdes_konto_in_ruhe_lassen(fake_mt5, robot_log):
    m = fake_mt5
    m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.0, magic=MAGIC_ZONE_1)
    m.account.login = FOREIGN

    loop._cleanup(m)

    assert m.sent == [] and len(m.orders) == 1
    assert m.shutdown_called and state.is_running is False
    assert any("silinmedi" in line for line in robot_log())


def test_unlesbares_konto_sendet_nichts_und_stoert_die_wiederverbindung_nicht(fake_mt5, monkeypatch, robot_log):
    """account_info() None, terminal bağlı: bağlantı denetimi bugünkü gibi "sağlam" der (ENG-32/33
    yolu değişmez), emir gitmez, log her turda tekrarlanmaz; bilgi geri gelince emirler gider."""
    m = fake_mt5
    state.zones = [make_zone()]
    real_info = m.account_info
    m.account_info = lambda: None
    relogins = []

    _run_turns(monkeypatch, m, turns=3, reconnect=lambda *a, **k: relogins.append(1))

    assert m.sent == [] and relogins == []
    assert sum("okunamadı" in line for line in robot_log()) == 1

    m.account_info = real_info
    state.is_running = True
    _run_turns(monkeypatch, m, turns=1)
    assert m.sent


def test_getrenntes_terminal_verbindet_weiter_neu(fake_mt5, monkeypatch):
    m = fake_mt5
    m.account_info = lambda: None
    m.terminal.connected = False
    calls = []
    monkeypatch.setattr(reconnection, "_reconnect_mt5", lambda *a, **k: calls.append(1) or True)

    assert reconnection.check_connection_health(m, OWN, "pw", "srv", 0) == (True, 0)
    assert calls == [1]


def test_genau_eine_kontoabfrage_je_gesendeter_anfrage(fake_mt5):
    m = fake_mt5
    zones = [make_zone()]
    real, calls = m.account_info, []
    m.account_info = lambda: calls.append(1) or real()

    EngineHarness(m, zones).tick()

    assert m.sent and len(calls) == len(m.sent)


def test_piyasa_kapaliyken_yazma_da_yalniz_turu_bitirir(fake_mt5, monkeypatch, robot_log):
    """Spread koruması kapalı piyasada da emir siler; hesap okunamazsa bot süreci ölmemeli."""
    from src.core.grid_orders import cancel_order

    m = fake_mt5
    order = m.add_order("USOUSD", m.ORDER_TYPE_BUY_LIMIT, 96.0, magic=MAGIC_ZONE_1)
    state.zones = [make_zone()]
    state.active_symbols.add("USOUSD")
    turns, cleanups = [], []
    monkeypatch.setattr(loop, "load_dynamic_settings", lambda: None)
    monkeypatch.setattr(loop, "run_startup_checks", lambda _m: True)
    monkeypatch.setattr(loop, "check_connection_health", lambda *a, **k: (True, 0))
    monkeypatch.setattr(loop, "check_remote_commands_wrapper", lambda: None)
    monkeypatch.setattr(loop, "is_market_open", lambda *_: False)
    monkeypatch.setattr(loop, "refresh_spread_guard", lambda mt5, *a: cancel_order(mt5, order))
    monkeypatch.setattr(loop, "_cleanup", lambda _m: cleanups.append(1))

    def sleep(_s):
        turns.append(1)
        if len(turns) >= 2:
            state.is_running = False

    monkeypatch.setattr(loop.time, "sleep", sleep)
    m.account_info = lambda: None

    loop.main_loop(m, OWN, "pw", "srv")

    assert len(turns) == 2 and m.sent == [] and cleanups == [1]


def test_yarida_kalan_bolge_cikisi_kendi_hesabinda_tamamlanir(fake_mt5, ui_state_file):
    """Çıkış bir kez görülür: fiyat bölgeye dönse de bölge durur ve pozisyon sonra kapanır."""
    from src.utils.trade_utils import AccountMismatch

    m = fake_mt5
    zone = make_zone(clear_on_exit=True, clear_scope="Tüm İşlemler")
    h = EngineHarness(m, [zone])
    h.tick()
    pos = m.add_position("USOUSD", m.POSITION_TYPE_BUY, 96.9, magic=MAGIC_ZONE_1)
    assert m.robot_orders() and h.active_zones

    m.set_price("USOUSD", 120.0, fill=False)
    m.account.login = FOREIGN
    sent = len(m.sent)
    with pytest.raises(AccountMismatch):
        h.tick()
    assert len(m.sent) == sent
    assert h.active_zones_state[0] == "AUTO_CLEAR"
    assert json.loads(ui_state_file.read_text())["0"] == "AUTO_CLEAR"

    m.account.login = OWN
    m.set_price("USOUSD", 97.0, fill=False)
    h.tick()
    assert pos not in m.positions and m.robot_orders() == []


def test_gonderilmeyen_aninda_giris_beklemeye_alinmaz(fake_mt5):
    from src.utils.trade_utils import AccountMismatch

    m = fake_mt5
    h = EngineHarness(m, [make_zone(instant_entry=True)])
    m.account.login = FOREIGN
    with pytest.raises(AccountMismatch):
        h.tick()
    assert state.instant_entry_sent == {}
