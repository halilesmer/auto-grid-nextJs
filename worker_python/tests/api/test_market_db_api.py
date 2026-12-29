"""ANA-04 Kursdatenbank (GET /market/{id}/rates, /coverage) und ANA-07 Deal-Archiv + Zonen-Register
(GET /history/{id}/deals, Register beim Speichern der Einstellungen) – docs/analyse-regeln.md §2/§3.

MT5 ist FakeMT5, die Verbindung ist ersetzt (test_mt5_connect.py). Zeiten sind MT5-Zeit.
Kerzen: Freitag 25.09.2026 20:00–24:00 und Montag 28.09. 00:00–02:00 (M1), dazwischen Wochenende;
die laufende Kerze ist Montag 02:00.
"""
import calendar
import os
import sqlite3
import time

import pytest

import src.utils.mt5_connection as mc
from src.utils import market_db, market_sync, mt5_market, mt5_reader
from tests.api.conftest import account
from tests.conftest import TEST_ACCOUNT_ID
from tests.fakes.fake_mt5 import FakeMT5
from tests.helpers import make_zone

SYMBOL = "XAUUSD"
MON = calendar.timegm((2026, 9, 28, 0, 0, 0))
FRI_20 = MON - 2 * 86400 - 4 * 3600
SAT = MON - 2 * 86400
LIVE = MON + 2 * 3600
URL = f"/api/market/{TEST_ACCOUNT_ID}/rates"
DEALS_URL = f"/api/history/{TEST_ACCOUNT_ID}/deals"


@pytest.fixture(autouse=True)
def fresh_entry_lookups(monkeypatch):
    monkeypatch.setattr(market_sync, "_entry_lookups_done", {})
    monkeypatch.setattr(market_sync, "_empty_deal_answers", {})
    monkeypatch.setattr(market_sync, "_tail_cache", {})


def _bars(start, end, step=60):
    return [{"time": t, "open": 1.0, "high": 2.0, "low": 0.5, "close": 1.5, "tick_volume": 5, "spread": 3}
            for t in range(start, end, step)]


@pytest.fixture
def broker(client, seed_accounts, monkeypatch):
    seed_accounts(account())
    fake = FakeMT5()
    fake.account.login = int(TEST_ACCOUNT_ID)
    fake.add_symbol(SYMBOL, 2650.0, digits=2, point=0.01)
    fake.set_rates(SYMBOL, fake.TIMEFRAME_M1, _bars(FRI_20, SAT) + _bars(MON, LIVE))

    connects = []
    range_calls = []
    original = fake.copy_rates_range

    def copy_rates_range(symbol, timeframe, date_from, date_to):
        range_calls.append((int(date_from), int(date_to)))
        return original(symbol, timeframe, date_from, date_to)

    def fake_connect(account_config, timeout=60, allow_restart=True, data_query=False):
        connects.append({"allow_restart": allow_restart, "data_query": data_query})
        return True, False, None

    fake.copy_rates_range = copy_rates_range
    monkeypatch.setattr(mc, "mt5", fake, raising=False)
    monkeypatch.setattr(mc, "connect_to_mt5_with_timeout", fake_connect)
    monkeypatch.setattr(market_sync, "CHUNK_PAUSE_SEC", 0)
    monkeypatch.setattr(market_sync, "EMPTY_RETRY_PAUSE_SEC", 0, raising=False)
    fake.connects = connects
    fake.range_calls = range_calls
    return fake


def get_rates(client, a, b, tf="M1", **headers):
    res = client.get(URL, params={"symbol": SYMBOL, "timeframe": tf, "from": a, "to": b}, headers=headers)
    assert res.status_code == 200, res.text
    return res.json()


def coverage_rows():
    with market_db.reading() as conn:
        return [tuple(r) for r in conn.execute(
            "SELECT from_t, to_t, state FROM rate_coverage ORDER BY from_t")]


# --------------------------------------------------------------------------- Kerzen (ANA-04)
@pytest.mark.feature("ANA-04")
def test_kerzen_werden_gespeichert_und_nicht_erneut_geholt(client, broker):
    body = get_rates(client, MON, MON + 3600)
    assert body["t"] == list(range(MON, MON + 3600, 60))
    assert body["digits"] == 2 and body["point"] == 0.01
    assert body["missing"] == []
    assert broker.connects == [{"allow_restart": False, "data_query": True}]
    assert coverage_rows() == [(MON, MON + 3600, "complete")]

    again = get_rates(client, MON, MON + 3600)
    assert again["t"] == body["t"]
    assert len(broker.connects) == 1  # alles aus der Datenbank


@pytest.mark.feature("ANA-04")
def test_wochenende_ist_bestaetigte_pause(client, broker):
    body = get_rates(client, SAT, MON)
    assert body["t"] == [] and body["missing"] == []
    assert coverage_rows() == [(SAT, MON, "gap_confirmed")]
    get_rates(client, SAT, MON)
    assert len(broker.connects) == 1


@pytest.mark.feature("ANA-04")
def test_aelterer_zeitraum_wird_spaeter_nur_ergaenzt(client, broker):
    get_rates(client, MON, MON + 3600)
    body = get_rates(client, FRI_20, MON + 3600)
    # Nur das fehlende ältere Stück wurde bei MT5 angefragt
    assert broker.range_calls[-1] == (FRI_20, MON - 1)
    assert len(body["t"]) == 240 + 60
    assert body["t"] == sorted(body["t"])
    # Das Wochenende zwischen den beiden Abfragen ist eine bestätigte Pause
    assert coverage_rows() == [(FRI_20, SAT, "complete"), (SAT, MON, "gap_confirmed"),
                               (MON, MON + 3600, "complete")]


@pytest.mark.feature("ANA-04")
def test_luecke_zwischen_kerzen_ist_pause_vor_der_ersten_nicht_verfuegbar(client, broker):
    # Freitag 23:00 bis Montag 01:00: Kerzen vorn und hinten, das Wochenende dazwischen ist
    # Teil der vollständigen Strecke (Lücke zwischen zwei gelieferten Kerzen = Pause)
    body = get_rates(client, SAT - 3600, MON + 3600)
    assert len(body["t"]) == 120 and SAT not in body["t"]
    assert coverage_rows() == [(SAT - 3600, MON + 3600, "complete")]

    # Vor der ersten Kerze, die MT5 überhaupt hat: nicht verfügbar, keine Pause
    early = FRI_20 - 86400
    body = get_rates(client, early, FRI_20 + 600)
    assert body["missing"] == [{"from": early, "to": FRI_20, "reason": "unavailable",
                                "checked_at": body["missing"][0]["checked_at"]}]
    assert (early, FRI_20, "unavailable") in coverage_rows()


DAY = 86400


def _hide_range(fake, tf, a, b, calls_until_visible=None):
    """copy_rates_range liefert für [a, b) nichts (Terminal hat die Historie dieses Zeitrahmens noch nicht geladen).
    `calls_until_visible`: nach so vielen leeren Antworten ist die Historie da; None = bleibt leer, bis `fake.synced`."""
    inner = fake.copy_rates_range
    fake.synced = False
    fake.hidden_calls = 0

    def copy_rates_range(symbol, timeframe, date_from, date_to):
        rows = inner(symbol, timeframe, date_from, date_to)
        if timeframe != tf or fake.synced or rows is None:
            return rows
        hidden = [r for r in rows if not a <= r["time"] < b]
        if len(hidden) == len(rows) or not any(a <= r["time"] < b for r in rows):
            return rows
        fake.hidden_calls += 1
        if calls_until_visible is not None and fake.hidden_calls > calls_until_visible:
            return rows
        return hidden or None

    fake.copy_rates_range = copy_rates_range


@pytest.mark.feature("ANA-04")
def test_leere_antwort_wird_sofort_wiederholt_statt_als_pause_gespeichert(client, broker):
    # Das Terminal hat die Historie beim ersten Abruf noch nicht geladen (leer ohne Fehler), beim zweiten ist sie da.
    # Früher: leer + Kerze davor + kurzer Bereich = "bestätigte Pause", die nie wieder gefragt wird.
    _hide_range(broker, broker.TIMEFRAME_M1, MON, MON + 3600, calls_until_visible=1)
    body = get_rates(client, MON, MON + 3600)
    assert body["t"] == list(range(MON, MON + 3600, 60))
    assert body["missing"] == []
    assert coverage_rows() == [(MON, MON + 3600, "complete")]


@pytest.mark.feature("ANA-04")
def test_kleinerer_zeitrahmen_hat_kerzen_dann_nicht_als_nicht_verfuegbar_speichern(client, broker):
    # D1: 8 Tage leer, obwohl H1 für dieselben Tage Kerzen hat (Terminal baut D1 noch). Früher: 24 h "nicht verfügbar".
    start = MON - 8 * DAY
    broker.set_rates(SYMBOL, broker.TIMEFRAME_D1, [
        {"time": t, "open": 1.0, "high": 2.0, "low": 0.5, "close": 1.5, "tick_volume": 5, "spread": 3}
        for t in range(MON - 20 * DAY, MON + 3 * DAY, DAY)])
    broker.set_rates(SYMBOL, broker.TIMEFRAME_H1, _bars(start, MON, 3600))
    _hide_range(broker, broker.TIMEFRAME_D1, start, MON)

    body = get_rates(client, start, MON, tf="D1")
    assert body["t"] == []
    assert [m["reason"] for m in body["missing"]] == ["syncing"]
    assert not any(state in ("unavailable", "gap_confirmed") for _, _, state in coverage_rows())

    broker.synced = True  # das Terminal hat D1 inzwischen geladen: gleich die nächste Anfrage holt es, ohne 24 h
    body = get_rates(client, start, MON, tf="D1")
    assert body["t"] == list(range(start, MON, DAY))
    assert body["missing"] == []
    assert coverage_rows() == [(start, MON, "complete")]


@pytest.mark.feature("ANA-04")
def test_ohne_kerzen_im_kleineren_zeitrahmen_bleibt_es_nicht_verfuegbar(client, broker):
    start = MON - 8 * DAY
    broker.set_rates(SYMBOL, broker.TIMEFRAME_D1, [
        {"time": t, "open": 1.0, "high": 2.0, "low": 0.5, "close": 1.5, "tick_volume": 5, "spread": 3}
        for t in range(MON - 20 * DAY, MON + 3 * DAY, DAY)])
    _hide_range(broker, broker.TIMEFRAME_D1, start, MON)  # H1 hat nichts im Bereich

    body = get_rates(client, start, MON, tf="D1")
    assert [m["reason"] for m in body["missing"]] == ["unavailable"]
    assert (start, MON, "unavailable") in coverage_rows()


@pytest.mark.feature("ANA-04")
def test_nicht_verfuegbar_wird_erst_nach_24_stunden_erneut_versucht(client, broker, monkeypatch):
    early = FRI_20 - 86400
    get_rates(client, early, FRI_20)
    calls = len(broker.connects)
    body = get_rates(client, early, FRI_20)
    assert len(broker.connects) == calls
    assert body["missing"][0]["reason"] == "unavailable"

    later = time.time() + market_db.UNAVAILABLE_RETRY_SEC + 1
    monkeypatch.setattr(market_db.time, "time", lambda: later)
    monkeypatch.setattr(market_sync.time, "time", lambda: later)
    get_rates(client, early, FRI_20)
    assert len(broker.connects) == calls + 1


@pytest.mark.feature("ANA-04")
def test_laufende_kerze_wird_geliefert_aber_nie_gespeichert(client, broker):
    body = get_rates(client, MON + 3600, LIVE + 3600)
    assert body["t"][-1] == LIVE and body["live_from"] == LIVE
    assert coverage_rows() == [(MON + 3600, LIVE, "complete")]
    with market_db.reading() as conn:
        assert conn.execute("SELECT COUNT(*) FROM rates WHERE t_mt5 >= ?", (LIVE,)).fetchone()[0] == 0
    # Der offene Rand wird beim nächsten Mal wieder gefragt (nach dem 30-s-Cache)
    market_sync._tail_cache.clear()
    get_rates(client, MON + 3600, LIVE + 3600)
    assert broker.range_calls[-1] == (LIVE, LIVE + 3600 - 1)


@pytest.mark.feature("ANA-04")
def test_endstueck_wird_30_sekunden_wiederverwendet(client, broker, monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(market_sync.time, "monotonic", lambda: now[0])
    first = get_rates(client, MON + 3600, LIVE + 3600)
    calls = len(broker.connects)
    now[0] += 29
    again = get_rates(client, MON + 3600, LIVE + 3600)
    # server_now/offset_sec setzt der Endpunkt bei jeder Antwort neu; die Kerzen kommen aus dem Cache
    assert {k: v for k, v in again.items() if k not in ("server_now", "offset_sec")} == {
        k: v for k, v in first.items() if k not in ("server_now", "offset_sec")}
    assert len(broker.connects) == calls  # kein neuer MT5-Kontakt
    now[0] += 2
    get_rates(client, MON + 3600, LIVE + 3600)
    assert len(broker.connects) > calls
    # Ohne laufende Kerze (abgeschlossener Zeitraum) wird nichts zwischengespeichert
    get_rates(client, MON, MON + 3600)
    assert all(k[3] != MON for k in market_sync._tail_cache)


@pytest.mark.feature("ANA-04")
def test_endstueck_mit_stoerung_wird_nicht_zwischengespeichert(client, broker, monkeypatch):
    real = market_sync._fetch_chunk
    calls = []

    def flaky(account, symbol, tf_name, a, b):
        calls.append((a, b))
        if len(calls) == 1:  # erstes Stück: MT5-Fehler, zweites liefert die laufende Kerze
            raise mt5_market.MarketDataError("[RATES] timeout")
        return real(account, symbol, tf_name, a, b)

    monkeypatch.setattr(market_sync, "CHUNK_BARS", 60)
    monkeypatch.setattr(market_sync, "_fetch_chunk", flaky)
    body = get_rates(client, LIVE - 3600, LIVE + 60)
    assert body["live_from"] == LIVE and any(m["reason"] == "error" for m in body["missing"])
    assert market_sync._tail_cache == {}


@pytest.mark.feature("ANA-04")
def test_mt5_fehler_wird_nicht_gespeichert(client, broker, monkeypatch):
    def broken(*_a, **_k):
        broker._last_error = (-10004, "No IPC connection")
        return None

    monkeypatch.setattr(broker, "copy_rates_range", broken)
    body = get_rates(client, MON, MON + 3600)
    assert body["t"] == []
    assert body["missing"][0]["reason"] == "error" and "No IPC" in body["missing"][0]["detail"]
    assert coverage_rows() == []


@pytest.mark.feature("ANA-04")
def test_belegtes_konto_liefert_vorhandenes_und_meldet_den_rest(client, broker, monkeypatch):
    import src.api.market as market

    get_rates(client, MON, MON + 1800)
    monkeypatch.setattr(market, "is_account_busy", lambda _id: True)
    body = get_rates(client, MON, MON + 3600)
    assert len(body["t"]) == 30
    assert body["missing"] == [{"from": MON + 1800, "to": MON + 3600, "reason": "busy", "checked_at": None}]
    assert len(broker.connects) == 1


@pytest.mark.feature("ANA-04")
def test_lange_zeitraeume_in_stuecken_und_mit_next_from(client, broker, monkeypatch):
    monkeypatch.setattr(market_sync, "CHUNK_BARS", 60)
    monkeypatch.setattr(market_sync, "MAX_BARS", 100)
    body = get_rates(client, MON, LIVE)
    # 100 Kerzen je Antwort, abgefragt in Stücken zu je 60 Kerzen
    assert len(body["t"]) == 100 and body["next_from"] == MON + 100 * 60
    assert broker.range_calls == [(MON, MON + 3600 - 1), (MON + 3600, MON + 6000 - 1)]
    rest = get_rates(client, body["next_from"], LIVE)
    assert rest["t"][0] == MON + 6000 and rest["next_from"] is None


class _SlotSpy:
    """Zaehlt acquire/release des Abruf-Slots (1109-R1: je Stueck einmal, nicht einmal je Anfrage)."""

    def __init__(self):
        self.acquired = 0
        self.released = 0

    def acquire(self, blocking=True, timeout=None):
        self.acquired += 1
        return True

    def release(self):
        self.released += 1


@pytest.mark.feature("ANA-04")
def test_kaltabruf_wird_nach_zeitkosten_geteilt_und_slot_je_stueck_freigegeben(client, broker, monkeypatch):
    # 1109-R1: Stueckgroesse je Zeitrahmen (D1 klein), Slot zwischen den Stuecken frei, 50 ms Pause
    assert market_sync.CHUNK_BARS_BY_TF["D1"] < market_sync.CHUNK_BARS_BY_TF["H4"] <= market_sync.CHUNK_BARS
    pauses = []
    monkeypatch.setattr(market_sync, "CHUNK_PAUSE_SEC", 0.05)
    monkeypatch.setattr(market_sync.time, "sleep", pauses.append)
    spy = _SlotSpy()
    monkeypatch.setattr(market_sync, "_FETCH_SLOT", spy)
    monkeypatch.setitem(market_sync.CHUNK_BARS_BY_TF, "M1", 60)
    get_rates(client, MON, MON + 3 * 3600)
    assert broker.range_calls[:3] == [(MON, MON + 3600 - 1), (MON + 3600, MON + 7200 - 1),
                                      (MON + 7200, MON + 10800 - 1)]
    assert spy.acquired == spy.released == 3
    assert [p for p in pauses if p == 0.05] == [0.05, 0.05]


@pytest.mark.feature("ANA-04")
def test_budget_liefert_teilergebnis_mit_next_from_und_setzt_fort(client, broker, monkeypatch):
    # 1109-R1.1: Budget leer -> nur das erste Stueck, Rest ueber next_from (kein "missing"-Eintrag, sonst Luecke im Chart)
    monkeypatch.setitem(market_sync.CHUNK_BARS_BY_TF, "M1", 60)
    monkeypatch.setattr(market_sync, "FETCH_BUDGET_SEC", 0)
    body = get_rates(client, MON, MON + 3 * 3600)
    assert body["t"] == list(range(MON, MON + 3600, 60))
    assert body["next_from"] == MON + 3600 and body["partial"] == "budget" and body["missing"] == []
    assert market_sync._tail_cache == {}
    nxt = get_rates(client, body["next_from"], MON + 3 * 3600)
    assert nxt["t"][0] == MON + 3600 and nxt["next_from"] == MON + 7200
    monkeypatch.setattr(market_sync, "FETCH_BUDGET_SEC", 8)
    last = get_rates(client, nxt["next_from"], MON + 3 * 3600)
    assert last["next_from"] is None and last.get("partial") is None
    assert [r[2] for r in coverage_rows()] == ["complete"]


@pytest.mark.feature("ANA-04")
def test_nur_neuester_bereich_wartet_nicht_auf_langen_abruf(client, broker, monkeypatch):
    # 1109-R3: Slot belegt (kalter Langabruf laeuft), warmes Diagramm braucht nur das Endstueck
    get_rates(client, MON, MON + 1800)
    monkeypatch.setattr(market_sync, "FETCH_WAIT_SEC", 0.2)
    assert market_sync._FETCH_SLOT.acquire(timeout=1)
    try:
        body = get_rates(client, MON, LIVE + 60)
    finally:
        market_sync._FETCH_SLOT.release()
    assert body["missing"] == [] and body["live_from"] == LIVE and len(body["t"]) == 121


@pytest.mark.feature("ANA-04")
def test_langer_abruf_wartet_weiter_auf_den_slot(client, broker, monkeypatch):
    monkeypatch.setattr(market_sync, "FETCH_WAIT_SEC", 0.2)
    slots = mt5_reader.READER_COUNT  # 1110-A2: so viele Langabrufe zugleich, alle belegt
    for _ in range(slots):
        assert market_sync._FETCH_SLOT.acquire(timeout=1)
    try:
        monkeypatch.setitem(market_sync.CHUNK_BARS_BY_TF, "M1", 60)
        body = get_rates(client, MON, LIVE + 60)  # mehr als ein Stueck noetig -> kein Schnellweg
    finally:
        for _ in range(slots):
            market_sync._FETCH_SLOT.release()
    assert body["t"] == [] and {m["reason"] for m in body["missing"]} == {"busy"}


def _reader_times_out_after(monkeypatch, n_ok):
    """mt5_reader.run: die ersten n_ok Stuecke kommen (im Prozess), danach Zeitlimit (Terminal laedt Historie)."""
    calls = []

    def run(job, args, timeout, lane="long"):
        calls.append((job, args[3], timeout, lane))
        if len(calls) > n_ok:
            raise mt5_reader.ReaderTimeout("laedt")
        return market_sync._fetch_chunk(*args)

    monkeypatch.setattr(mt5_reader, "run", run)
    return calls


@pytest.mark.feature("ANA-04")
def test_erstes_stueck_im_zeitlimit_meldet_syncing_ohne_next_from_auf_from(client, broker, monkeypatch):
    # 1110-A2: kalter Erstzugriff haelt den Leseprozess fest -> Antwort im Budget, nichts gespeichert, nicht gecacht
    calls = _reader_times_out_after(monkeypatch, 0)
    body = get_rates(client, MON, LIVE + 60)
    assert body["t"] == [] and body["partial"] == "budget"
    assert body["next_from"] is None  # nie == from: der Client bricht sonst ab (Backtest: badRatesResponse)
    assert {m["reason"] for m in body["missing"]} == {"syncing"}
    assert body["missing"][0]["from"] == MON and body["missing"][-1]["to"] == LIVE + 60
    assert market_sync.FIRST_CHUNK_MIN_WAIT_SEC <= calls[0][2] <= market_sync.FETCH_BUDGET_SEC
    assert coverage_rows() == [] and market_sync._tail_cache == {}
    # Danach (Terminal warm) kommt alles
    monkeypatch.setattr(mt5_reader, "run", lambda job, args, timeout, lane="long": market_sync._fetch_chunk(*args))
    assert len(get_rates(client, MON, LIVE + 60)["t"]) == 121


@pytest.mark.feature("ANA-04")
def test_zeitlimit_nach_erstem_stueck_setzt_ueber_next_from_fort(client, broker, monkeypatch):
    monkeypatch.setitem(market_sync.CHUNK_BARS_BY_TF, "M1", 60)
    calls = _reader_times_out_after(monkeypatch, 1)
    body = get_rates(client, MON, MON + 3 * 3600)
    assert body["t"] == list(range(MON, MON + 3600, 60))
    assert body["next_from"] == MON + 3600 and body["partial"] == "budget" and body["missing"] == []
    assert [c[1] for c in calls] == [MON, MON + 3600]
    # Restbudget, nicht das volle Budget je Stueck
    assert calls[1][2] <= calls[0][2]


@pytest.mark.feature("ANA-04")
def test_kalter_kurzer_erstzugriff_nimmt_nicht_den_schnellweg(client, broker, monkeypatch):
    # 1110-A2: ohne Kerzen davor in der Datenbank laeuft auch ein kleines Endstueck im Leseprozess
    calls = _reader_times_out_after(monkeypatch, 99)
    get_rates(client, LIVE - 600, LIVE + 60)
    assert [c[3] for c in calls] == ["long"]
    market_sync._tail_cache.clear()
    body = get_rates(client, LIVE - 600, LIVE + 120)  # Kerzen davor gespeichert, nur das Endstueck fehlt -> Schnellweg
    assert [c[3] for c in calls] == ["long", "fast"] and body["live_from"] == LIVE
    # 1110-A3: das Endstueck wartet kurz; laedt das Terminal gerade Historie, kommt die Datenbank sofort
    assert calls[1][2] <= market_sync.FAST_WAIT_SEC < market_sync.FETCH_BUDGET_SEC


@pytest.mark.feature("ANA-04")
def test_marken_an_stueckgrenzen_bleiben_richtig(client, broker, monkeypatch):
    monkeypatch.setitem(market_sync.CHUNK_BARS_BY_TF, "M1", 45)
    body = get_rates(client, SAT - 3600, MON + 3600)
    assert body["t"] == list(range(SAT - 3600, SAT, 60)) + list(range(MON, MON + 3600, 60))
    rows = coverage_rows()
    assert {r[2] for r in rows} <= {"complete", "gap_confirmed"}
    assert rows[0][0] == SAT - 3600 and rows[-1][1] == MON + 3600
    assert all(a[1] == b[0] for a, b in zip(rows, rows[1:]))  # lueckenlos
    assert any(r[2] == "gap_confirmed" and r[0] <= SAT and r[1] >= MON - 45 * 60 for r in rows) or len(rows) >= 2


@pytest.mark.feature("ANA-04")
def test_volle_datenbank_speichert_keine_kerzen_liefert_sie_aber(client, broker, monkeypatch):
    monkeypatch.setenv("MARKET_DB_MAX_MB", "0")
    body = get_rates(client, MON, MON + 600)
    assert len(body["t"]) == 10 and body["db_full"] is True
    assert coverage_rows() == []


@pytest.mark.feature("ANA-04")
def test_eingaben_werden_geprueft(client, broker):
    params = {"symbol": SYMBOL, "from": MON, "to": MON + 60}
    assert client.get(URL, params={**params, "timeframe": "W1"}).status_code == 400
    assert client.get(URL, params={**params, "to": MON}).status_code == 400
    assert client.get("/api/market/9999/rates", params=params).status_code == 404


@pytest.mark.feature("ANA-04")
def test_fremdes_konto_bekommt_404(client, broker, seed_accounts, monkeypatch):
    import secrets

    import src.api.auth as auth
    from src.api import users_store

    monkeypatch.setattr(auth, "WORKER_API_KEY", secrets.token_urlsafe(24))
    owner, owner_key = users_store.create_user("Anna")
    _other, other_key = users_store.create_user("Ben")
    seed_accounts(account(owner=owner["id"]))
    params = {"symbol": SYMBOL, "from": MON, "to": MON + 60}
    assert client.get(URL, params=params, headers={"X-API-Key": other_key}).status_code == 404
    assert client.get(DEALS_URL, headers={"X-API-Key": other_key}).status_code == 404
    assert client.get(URL, params=params, headers={"X-API-Key": owner_key}).status_code == 200


@pytest.mark.feature("ANA-04")
def test_abdeckung_und_abstandsmessung(client, broker):
    broker.ticks[SYMBOL].time = int(time.time()) + 3 * 3600
    get_rates(client, SAT, MON + 600)
    res = client.get(f"/api/market/{TEST_ACCOUNT_ID}/coverage", params={"symbol": SYMBOL})
    assert res.status_code == 200
    body = res.json()
    # Kerzen nur im complete-Bereich; die Pause hat keine (VPS-Test 01.10.: Pause meldete 60)
    assert {(c["state"], c["bars"]) for c in body["coverage"]} == {("gap_confirmed", 0), ("complete", 10)}
    assert body["db_bytes"] > 0
    # Ohne /clock-Aufruf (z. B. nach Worker-Neustart) kommt der Abstand aus dem Protokoll
    assert body["offset_sec"] == 10800
    assert abs(body["server_now"] - (time.time() + 10800)) < 5
    with market_db.reading() as conn:
        assert [tuple(r) for r in conn.execute("SELECT server, offset_sec FROM broker_offset_log")] == [
            ("Fake-Demo", 10800)]


@pytest.mark.feature("ANA-04")
def test_rates_liefert_abstand_aus_dem_protokoll(client, broker):
    broker.ticks[SYMBOL].time = int(time.time()) + 3 * 3600
    body = get_rates(client, SAT, MON + 600)
    assert body["offset_sec"] == 10800
    assert body["server_now"] is not None


@pytest.mark.feature("ANA-04")
def test_veralteter_abstand_wird_nicht_geliefert(client, broker):
    market_db.log_broker_offset("Fake-Demo", time.time() - 2 * 86400, 10800)
    broker.ticks[SYMBOL].time = 0  # keine verlässliche Messung jetzt
    body = get_rates(client, SAT, MON + 600)
    assert body["offset_sec"] is None and body["server_now"] is None


# --------------------------------------------------------------------------- Backup / Migration
@pytest.mark.feature("ANA-04")
def test_backup_und_wiederherstellung(client, broker, worker_dir):
    get_rates(client, MON, MON + 600)
    path = market_db.backup()
    assert os.path.basename(path) == f"market-{market_db._today()}.sqlite"

    with market_db.writing() as conn:
        conn.execute("DELETE FROM rates")
    assert market_db.read_rates("Fake-Demo", SYMBOL, 60, MON, MON + 600, 100) == []

    market_db.restore(path)
    assert len(market_db.read_rates("Fake-Demo", SYMBOL, 60, MON, MON + 600, 100)) == 10
    assert os.path.exists(market_db.db_path() + ".broken")


@pytest.mark.feature("ANA-04")
def test_backups_werden_auf_sieben_begrenzt(client, broker, worker_dir):
    get_rates(client, MON, MON + 60)
    backups = worker_dir / "data" / "backups"
    for day in range(1, 10):
        (backups / f"market-202601{day:02d}.sqlite").write_bytes(b"")
    market_db.backup()
    names = sorted(p.name for p in backups.iterdir())
    assert len(names) == 7 and names[-1] == f"market-{market_db._today()}.sqlite"


@pytest.mark.feature("ANA-04")
def test_fehlgeschlagene_migration_laesst_alte_version_und_antwortet_503(client, broker, monkeypatch):
    get_rates(client, MON, MON + 60)
    market_db.reset_cache()
    old_version = market_db.SCHEMA_VERSION
    monkeypatch.setattr(market_db, "MIGRATIONS", market_db.MIGRATIONS + [["CREATE TABLE rates (x)"]])
    monkeypatch.setattr(market_db, "SCHEMA_VERSION", old_version + 1)

    res = client.get(URL, params={"symbol": SYMBOL, "timeframe": "M1", "from": MON, "to": MON + 60})
    assert res.status_code == 503 and "göçü" in res.json()["detail"]
    conn = sqlite3.connect(market_db.db_path())
    assert conn.execute("PRAGMA user_version").fetchone()[0] == old_version
    assert conn.execute("SELECT COUNT(*) FROM rates").fetchone()[0] == 1
    conn.close()
    # Vor der Migration wurde gesichert
    assert any(f"pre-v{old_version + 1}" in name for name in os.listdir(market_db.backups_dir()))


def _legacy_csv_imports(rows):
    """Datenbank auf den Stand vor der server-Migration (Version 9) zurücksetzen und Importe ohne server einfügen."""
    with market_db.writing() as conn:
        conn.execute("DROP INDEX csv_imports_server")
        conn.execute("ALTER TABLE csv_imports DROP COLUMN server")
        conn.execute("PRAGMA user_version=9")  # feste Zahl: neue Migrationen ändern sie nicht
        for import_id, account_id in rows:
            conn.execute(
                "INSERT INTO csv_imports (import_id, account_id, symbol, timeframe, filename, status, size_bytes, "
                "created_at, bars, first_t, last_t, gaps, committed_at) "
                "VALUES (?,?, 'XAUUSD', 60, 'x.csv', 'committed', 10, 1, 1, ?, ?, 0, 1)", (import_id, account_id, MON, MON))
            conn.execute("INSERT INTO rates VALUES (?, 'XAUUSD', 60, ?, 1, 2, 0.5, 1.5, 5, NULL)",
                         (f"csv:{import_id}", MON))
    market_db.reset_cache()


def _csv_state():
    with market_db.reading() as conn:
        imports = [tuple(r) for r in conn.execute("SELECT import_id, account_id, server FROM csv_imports ORDER BY import_id")]
        rates = conn.execute("SELECT COUNT(*) FROM rates WHERE source LIKE 'csv:%'").fetchone()[0]
    return imports, rates


@pytest.mark.feature("ANA-04")
def test_migration_gives_existing_csv_imports_the_server_of_their_account(client, broker, seed_accounts):
    seed_accounts(account("1001", server="Alpha-Server"), account("1002", server=" "))
    get_rates(client, MON, MON + 60)  # legt die Datenbank im aktuellen Stand an
    a, b, c = "a" * 32, "b" * 32, "c" * 32
    _legacy_csv_imports([(a, "1001"), (b, "9999"), (c, "1002")])  # b: Konto gibt es nicht mehr, c: ohne Server

    assert _csv_state() == ([(a, "1001", "Alpha-Server"), (b, "9999", None), (c, "1002", None)], 3)
    # Vor der Migration wurde gesichert
    assert any(f"pre-v{market_db.SCHEMA_VERSION}" in name for name in os.listdir(market_db.backups_dir()))


@pytest.mark.feature("ANA-04")
def test_migration_runs_twice_without_harm_or_lost_rows(client, broker, seed_accounts):
    seed_accounts(account("1001", server="Alpha-Server"))
    get_rates(client, MON, MON + 60)
    a, b = "a" * 32, "b" * 32
    _legacy_csv_imports([(a, "1001"), (b, "9999")])
    first = _csv_state()

    # Versionsnummer zurücksetzen: dieselbe Migration läuft auf einer schon migrierten Datenbank noch einmal
    with market_db.writing() as conn:
        conn.execute("UPDATE csv_imports SET server='Von-Hand' WHERE import_id=?", (a,))
        conn.execute("PRAGMA user_version=9")
    market_db.reset_cache()
    second = _csv_state()

    assert first[1] == second[1] == 2
    assert [i[0] for i in second[0]] == [a, b]
    assert dict((i[0], i[2]) for i in second[0])[a] == "Von-Hand"  # gesetzter Wert wird nicht überschrieben
    assert dict((i[0], i[2]) for i in second[0])[b] is None


@pytest.mark.feature("ANA-04")
def test_migration_bricht_bei_unlesbarer_kontodatei_ab_statt_alle_importe_ohne_server_zu_lassen(client, broker, worker_dir):
    get_rates(client, MON, MON + 60)
    _legacy_csv_imports([("a" * 32, "1001")])
    (worker_dir / "configs" / "accounts.json").write_text("{kaputt", encoding="utf-8")

    with pytest.raises(market_db.MarketDbUnavailable, match="göçü"):
        with market_db.reading():
            pass
    conn = sqlite3.connect(market_db.db_path())
    assert conn.execute("PRAGMA user_version").fetchone()[0] == 9  # alte Version bleibt, nächster Start versucht es erneut
    assert conn.execute("SELECT COUNT(*) FROM rates WHERE source LIKE 'csv:%'").fetchone()[0] == 1
    conn.close()
    # Datei repariert: die Migration läuft jetzt und füllt den Server
    (worker_dir / "configs" / "accounts.json").write_text(
        '{"accounts": [{"id": "1001", "server": "Alpha-Server"}]}', encoding="utf-8")
    market_db.reset_cache()
    assert _csv_state()[0] == [("a" * 32, "1001", "Alpha-Server")]


@pytest.mark.feature("ANA-04")
def test_kaputte_datenbankdatei_antwortet_503(client, broker, worker_dir):
    (worker_dir / "data" / "market.sqlite").write_bytes(b"kein sqlite" * 100)
    res = client.get(URL, params={"symbol": SYMBOL, "timeframe": "M1", "from": MON, "to": MON + 60})
    assert res.status_code == 503
    assert client.get(DEALS_URL).status_code == 503
    # Einstellungen speichern geht trotzdem (das Register ist nie ein Hindernis)
    assert client.post(f"/api/settings/{TEST_ACCOUNT_ID}", json={"settings": {"ZONES": []}}).status_code == 200


@pytest.mark.feature("ANA-04")
def test_konto_ohne_server_und_leeres_symbol_400(client, broker, seed_accounts):
    params = {"symbol": " ", "timeframe": "M1", "from": MON, "to": MON + 60}
    assert client.get(URL, params=params).status_code == 400
    seed_accounts(account(server=""))
    assert client.get(URL, params={**params, "symbol": SYMBOL}).status_code == 400


@pytest.mark.feature("ANA-04")
def test_datenbank_nutzt_wal_und_inkrementelles_vacuum(client, broker):
    get_rates(client, MON, MON + 60)
    conn = sqlite3.connect(market_db.db_path())
    assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    assert conn.execute("PRAGMA auto_vacuum").fetchone()[0] == 2
    conn.close()


def test_klassifizierung_ohne_mt5():
    tf = 60
    bars = _bars(100 * tf, 103 * tf)
    stored, segs, live = market_sync.classify(bars, 98 * tf, 110 * tf, tf, latest={"time": 105 * tf}, has_before=True)
    assert [b["time"] for b in stored] == [100 * tf, 101 * tf, 102 * tf]
    assert segs == [(98 * tf, 100 * tf, "gap_confirmed"), (100 * tf, 103 * tf, "complete"),
                    (103 * tf, 105 * tf, "gap_confirmed")]
    assert live == {"time": 105 * tf}  # neueste MT5-Kerze: geliefert, nie gespeichert
    assert market_sync.classify([], 0, 600, tf, latest=None, has_before=False)[1] == [(0, 600, "unavailable")]
    # Leer, aber länger als jede Pause (Terminal lädt die Historie evtl. noch): nicht verfügbar
    day = 86400
    assert market_sync.classify([], 0, 5 * day, tf, latest={"time": 6 * day}, has_before=True)[1] == [
        (0, 5 * day, "unavailable")]
    assert market_sync.classify([], 0, 3 * day, tf, latest={"time": 6 * day}, has_before=True)[1] == [
        (0, 3 * day, "gap_confirmed")]


def test_intervalle_abziehen():
    assert market_db.subtract([(0, 10)], [(2, 4), (6, 12)]) == [(0, 2), (4, 6)]
    assert market_db.subtract([(0, 10)], []) == [(0, 10)]
    assert market_db.subtract([(0, 10)], [(-5, 20)]) == []


# --------------------------------------------------------------------------- Deals (ANA-07)
@pytest.fixture
def deals(broker):
    now = int(time.time()) + 3 * 3600
    old_in = broker.add_deal(SYMBOL, 0, 0, now - 40 * 86400, volume=0.2, price=2600.0, magic=200001,
                             commission=-1.4)
    broker.add_deal(SYMBOL, 1, 1, now - 3 * 86400, volume=0.1, price=2650.0, profit=5.0, magic=200001,
                    position_id=old_in.ticket)
    broker.add_deal("", 2, 0, now - 10 * 86400, profit=1000.0)  # Einzahlung
    broker.add_deal(SYMBOL, 1, 0, now - 3600, volume=0.1, price=2655.0, magic=0)  # manuell
    old_in.position_id = old_in.ticket
    return {"now": now, "old_in": old_in}


@pytest.mark.feature("ANA-07")
def test_alle_deals_werden_archiviert_auch_einzahlung_und_manuelle(client, deals):
    now = deals["now"]
    res = client.get(DEALS_URL, params={"from": now - 30 * 86400})
    assert res.status_code == 200, res.text
    body = res.json()
    inside = [d for d in body["deals"] if d["time"] >= now - 30 * 86400]
    assert sorted(d["type"] for d in inside) == [1, 1, 2]
    # Der Einstieg der Teilschließung lag vor dem Zeitraum und kommt zur Zuordnung mit
    assert body["deals"][0]["ticket"] == deals["old_in"].ticket
    assert body["account"]["currency"] == "USD" and body["account"]["balance"] == 10000.0
    assert body["missing"] == []


@pytest.mark.feature("ANA-07")
def test_abgeglichene_zeitraeume_und_24h_ueberlappung(client, broker, deals):
    now = deals["now"]
    calls = []
    original = broker.history_deals_get

    def history_deals_get(date_from=None, date_to=None, **kw):
        calls.append((date_from, date_to, kw.get("position")))
        return original(date_from, date_to, **kw)

    broker.history_deals_get = history_deals_get
    a = now - 30 * 86400
    client.get(DEALS_URL, params={"from": a})
    first = [c for c in calls if c[2] is None]
    assert first[0][0] == a
    calls.clear()

    client.get(DEALS_URL, params={"from": a})
    again = [c for c in calls if c[2] is None]
    # Nur der jüngste Rand (≥ 24 h + Abstandspuffer) wird neu abgeglichen
    assert len(again) == 1 and again[0][0] >= int(time.time()) - market_sync.DEAL_SETTLE_SEC - 5
    calls.clear()

    # Ein älterer Zeitraum ist nicht abgeglichen, nur weil „diese Woche“ es ist
    client.get(DEALS_URL, params={"from": now - 60 * 86400, "to": a})
    assert [c[:2] for c in calls if c[2] is None] == [(now - 60 * 86400, a - 1)]


@pytest.mark.feature("ANA-07")
def test_einstieg_vor_dem_zeitraum_wird_nachgeladen(client, broker, deals):
    now = deals["now"]
    body = client.get(DEALS_URL, params={"from": now - 5 * 86400}).json()
    tickets = [d["ticket"] for d in body["deals"]]
    assert deals["old_in"].ticket in tickets


@pytest.mark.feature("ANA-07")
def test_einstiegsdeal_traegt_sl_tp_der_eroeffnungsorder(client, broker):
    now = int(time.time()) + 3 * 3600
    pos = broker.add_position(SYMBOL, 0, 2600.0, 0.1, tp=2610.0, sl=2590.0, magic=200001)
    broker.add_deal(SYMBOL, 0, 0, now - 3600, volume=0.1, price=2600.0, magic=200001,
                    position_id=pos.identifier, order=pos.identifier)
    nolevel = broker.add_deal(SYMBOL, 0, 0, now - 1800, volume=0.1, price=2601.0, magic=200001,
                              position_id=999001, order=999001)  # Order nicht mehr in der Historie
    out = broker.add_deal(SYMBOL, 1, 1, now - 600, volume=0.1, price=2610.0, magic=200001,
                          position_id=pos.identifier)
    body = client.get(DEALS_URL, params={"from": now - 86400}).json()
    by = {d["ticket"]: d for d in body["deals"]}
    entry = next(d for d in body["deals"] if d["position_id"] == pos.identifier and d["entry"] == 0)
    assert (entry["open_sl"], entry["open_tp"]) == (2590.0, 2610.0)
    assert (by[nolevel.ticket]["open_sl"], by[nolevel.ticket]["open_tp"]) == (None, None)
    assert by[out.ticket]["open_sl"] == 2590.0  # Ausstieg derselben Position: gleiche Werte (Konsument nimmt den Einstieg)


@pytest.mark.feature("ANA-07")
def test_deals_nach_symbol_gefiltert_archiv_bleibt_vollstaendig(client, broker, deals):
    """1219-A1.3.1: der Chart lädt nur sein Symbol; die Trades der anderen Symbole kommen als Zahl."""
    now = deals["now"]
    a = now - 30 * 86400
    # Zählt: OUT, INOUT, OUT_BY. Zählt nicht: Einstieg, Basis-Magic 200000, vor dem Zeitraum
    for entry, magic, age in ((0, 200002, 7200), (1, 200002, 7000), (2, 200002, 6800), (3, 0, 6600),
                              (1, 200000, 6400), (1, 200002, 35 * 86400)):
        broker.add_deal("EURUSD", 1, entry, now - age, volume=0.1, price=1.1, magic=magic, position_id=880001)
    body = client.get(DEALS_URL, params={"from": a, "symbol": SYMBOL.lower()}).json()
    assert {d["symbol"] for d in body["deals"]} == {SYMBOL}  # auch keine Einzahlung
    # Der Einstieg vor dem Zeitraum kommt weiter mit
    assert body["deals"][0]["ticket"] == deals["old_in"].ticket
    assert body["other_symbol_trades"] == 3

    full = client.get(DEALS_URL, params={"from": a}).json()
    assert {d["symbol"] for d in full["deals"]} == {SYMBOL, "EURUSD", ""}
    assert full["other_symbol_trades"] == 0


@pytest.mark.feature("ANA-07")
def test_deals_antwort_ohne_jsonable_encoder_auf_dem_event_loop(client, deals, monkeypatch):
    """1219-A1.3.1: 48.000 Deals hielten den Event-Loop 1,2–1,4 s an; die Antwort entsteht fertig im Thread."""
    import asyncio

    import fastapi.routing
    import src.api.market as market

    def forbidden(*_a, **_k):
        raise AssertionError("jsonable_encoder läuft auf dem Event-Loop")

    on_loop = {}
    original_get, original_response = market_sync.get_deals, market.JSONResponse

    def get_deals(*a, **k):
        on_loop["get"] = asyncio._get_running_loop() is not None
        return original_get(*a, **k)

    def response(*a, **k):
        on_loop["json"] = asyncio._get_running_loop() is not None
        return original_response(*a, **k)

    monkeypatch.setattr(fastapi.routing, "jsonable_encoder", forbidden)
    monkeypatch.setattr(market_sync, "get_deals", get_deals)
    monkeypatch.setattr(market, "JSONResponse", response)
    res = client.get(DEALS_URL)
    assert res.status_code == 200 and res.headers["content-type"] == "application/json"
    assert res.json()["deals"]
    assert on_loop == {"get": False, "json": False}


@pytest.mark.feature("ANA-07")
def test_deals_bei_belegtem_konto_nur_aus_dem_archiv(client, broker, deals, monkeypatch):
    import src.api.market as market

    monkeypatch.setattr(market, "is_account_busy", lambda _id: True)
    body = client.get(DEALS_URL).json()
    assert body["deals"] == [] and body["missing"][0]["reason"] == "busy"


@pytest.mark.feature("ANA-07")
def test_zonen_register_beim_speichern(client, broker):
    url = f"/api/settings/{TEST_ACCOUNT_ID}"
    z1 = make_zone(id="z-1", symbol=SYMBOL)
    z2 = make_zone(id="z-2", symbol="EURUSD")
    assert client.post(url, json={"settings": {"ZONES": [z1, z2]}}).status_code == 200
    reg = market_db.zone_registry(TEST_ACCOUNT_ID)
    assert [(r["magic"], r["symbol"], r["deleted_at"]) for r in reg] == [(200001, SYMBOL, None), (200002, "EURUSD", None)]

    symbols = client.get(url).json()["settings"]["SYMBOLS"]
    assert [s["symbol"] for s in symbols] == [SYMBOL, "EURUSD"]
    symbols[1]["setups"][0]["take_profit"] = 123
    client.post(url, json={"settings": {"SYMBOLS": [symbols[1]]}})  # Zone 1 gelöscht, Zone 2 geändert
    reg = {r["magic"]: r for r in market_db.zone_registry(TEST_ACCOUNT_ID)}
    assert reg[200001]["deleted_at"] is not None and reg[200002]["deleted_at"] is None
    versions = market_db.zone_versions(TEST_ACCOUNT_ID, 200002)
    assert [v["version"] for v in versions] == [1, 2] and versions[-1]["config"]["take_profit"] == 123

    body = client.get(DEALS_URL, params={"from": 0, "to": 1}).json()
    assert [z["magic"] for z in body["zones"]] == [200001, 200002]


@pytest.mark.feature("ANA-07")
def test_konto_loeschen_laesst_das_deal_archiv_stehen(client, broker, deals):
    client.get(DEALS_URL)
    with market_db.reading() as conn:
        before = conn.execute("SELECT COUNT(*) FROM deals").fetchone()[0]
    assert before > 0
    assert client.delete(f"/api/accounts/{TEST_ACCOUNT_ID}").status_code == 200
    with market_db.reading() as conn:  # 1107-A6.3: nur der Kontoeintrag verschwindet
        assert conn.execute("SELECT COUNT(*) FROM deals").fetchone()[0] == before
        assert conn.execute("SELECT COUNT(*) FROM deal_coverage").fetchone()[0] > 0


@pytest.mark.feature("ANA-04")
def test_size_bytes_ueberlebt_verschwindende_wal_datei(monkeypatch, tmp_path):
    import os
    from src.utils import market_db

    db = tmp_path / "m.sqlite"
    db.write_bytes(b"x" * 10)
    monkeypatch.setattr(market_db, "db_path", lambda: str(db))
    real = os.path.getsize

    def racy(p):
        if str(p).endswith("-wal"):
            raise FileNotFoundError(p)  # exists() war True, Datei dann weg
        return real(p)

    monkeypatch.setattr(os.path, "exists", lambda p: True)
    monkeypatch.setattr(os.path, "getsize", racy)
    assert market_db.size_bytes() == 10


@pytest.mark.feature("ANA-04")
def test_standardgrenze_ist_10000_mb(monkeypatch):
    monkeypatch.delenv("MARKET_DB_MAX_MB", raising=False)
    from src.utils import market_db
    assert market_db.max_bytes() == 10000 * 1024 * 1024


@pytest.mark.feature("ANA-04")
def test_rates_timing_log_written(client, broker):
    """1109-R5: copy_rates_range-, Slot- und Gesamtdauer stehen als [rates-timing]-Zeilen im Log."""
    import logging
    from src.utils.worker_obs import obs_log

    lines = []

    class Grab(logging.Handler):
        def emit(self, record):
            lines.append(record.getMessage())

    h = Grab()
    obs_log.addHandler(h)
    try:
        get_rates(client, MON, MON + 3600)
    finally:
        obs_log.removeHandler(h)
    text = "\n".join(lines)
    assert f"[rates-timing] copy_rates_range {SYMBOL} M1 bars=" in text
    assert "took=" in text
    assert f"[rates-timing] fetch_slot {SYMBOL} M1 wait=" in text
    assert f"[rates-timing] get_rates {SYMBOL} M1 bars=" in text and "total=" in text
    assert TEST_ACCOUNT_ID not in text  # keine Kontonummer im Log


# --------------------------------------------------------------------------- Tick-Probe (1112-D1)
def _ticks(*rows):
    return [{"time_msc": t * 1000, "bid": 1.0, "ask": 1.1, "flags": flags} for t, flags in rows]


@pytest.mark.feature("ANA-04")
def test_pause_mit_bid_ticks_wird_nicht_bestaetigt_sondern_syncing(client, broker, monkeypatch):
    # Kerzen enden Freitag 24:00, Ticks gibt es aber noch (Terminal hat die M1-Kerzen noch nicht gebaut):
    # kein "gap_confirmed", das nie wieder gefragt würde
    broker.set_tick_history(SYMBOL, _ticks((SAT + 3600, broker.TICK_FLAG_BID | broker.TICK_FLAG_ASK)))
    monkeypatch.setattr(market_sync.time, "time", lambda: SAT + DAY)
    body = get_rates(client, FRI_20, MON)
    assert [(m["from"], m["to"], m["reason"]) for m in body["missing"]] == [(SAT, MON, "syncing")]
    assert not any(state in ("unavailable", "gap_confirmed") for _, _, state in coverage_rows())
    assert coverage_rows() == [(FRI_20, SAT, "complete")]


@pytest.mark.feature("ANA-04")
def test_pause_nur_mit_ask_ticks_bleibt_bestaetigte_pause(client, broker, monkeypatch):
    broker.set_tick_history(SYMBOL, _ticks((SAT + 3600, broker.TICK_FLAG_ASK)))  # M1 entsteht aus Bid
    monkeypatch.setattr(market_sync.time, "time", lambda: SAT + DAY)
    body = get_rates(client, FRI_20, MON)
    assert body["missing"] == []
    assert (SAT, MON, "gap_confirmed") in coverage_rows()


@pytest.mark.feature("ANA-04")
def test_tick_erst_nach_der_pause_aendert_nichts(client, broker, monkeypatch):
    broker.set_tick_history(SYMBOL, _ticks((MON, broker.TICK_FLAG_BID)))  # Wochenendende: gehört zur Montagskerze
    monkeypatch.setattr(market_sync.time, "time", lambda: SAT + DAY)
    body = get_rates(client, FRI_20, MON)
    assert body["missing"] == []
    assert (SAT, MON, "gap_confirmed") in coverage_rows()


@pytest.mark.feature("ANA-04")
def test_alte_strecke_mit_bid_ticks_ist_nicht_verfuegbar(client, broker, monkeypatch):
    broker.set_tick_history(SYMBOL, _ticks((SAT + 3600, broker.TICK_FLAG_BID)))
    monkeypatch.setattr(market_sync.time, "time", lambda: MON + market_sync.TICK_HOLE_RECENT_SEC + 1)
    body = get_rates(client, FRI_20, MON)
    assert [(m["from"], m["to"], m["reason"]) for m in body["missing"]] == [(SAT, MON, "unavailable")]
    assert (SAT, MON, "unavailable") in coverage_rows()


@pytest.mark.feature("ANA-04")
def test_migration_loescht_bestaetigte_pausen_ausser_csv(client, broker):
    get_rates(client, MON, MON + 60)  # legt die Datenbank im aktuellen Stand an
    with market_db.writing() as conn:
        for source, state in (("srv", "gap_confirmed"), ("srv", "complete"), ("csv:" + "a" * 32, "gap_confirmed")):
            conn.execute("INSERT INTO rate_coverage VALUES (?, 'XAUUSD', 60, ?, ?, ?, 1)", (source, SAT, MON, state))
        conn.execute("PRAGMA user_version=11")  # feste Zahl: Stand vor der Pausen-Migration
    market_db.reset_cache()
    get_rates(client, MON, MON + 60)  # löst die Migration aus
    with market_db.reading() as conn:
        rows = sorted(tuple(r) for r in conn.execute(
            "SELECT source, state FROM rate_coverage WHERE from_t = ?", (SAT,)))
        assert conn.execute("PRAGMA user_version").fetchone()[0] == market_db.SCHEMA_VERSION >= 12
    assert rows == [("csv:" + "a" * 32, "gap_confirmed"), ("srv", "complete")]


# --------------------------------------------------------------------------- Denetim 1227-A3, veri katmanı
def _fake_deals(n, t0):
    return [dict({c: None for c in market_db.DEAL_COLUMNS}, ticket=i + 1, position_id=i + 1, time=t0 + i,
                 time_msc=(t0 + i) * 1000, type=0, entry=0, magic=1, symbol="X", volume=.01, price=1.0, profit=0)
            for i in range(n)]


@pytest.mark.feature("ANA-04")
def test_unclosed_candle_not_stored(client, broker):
    # Bulgu 20: die neueste Kerze wird nach dem Bereich gelesen; dazwischen beginnt eine neue
    M1 = broker.TIMEFRAME_M1
    half = dict(_bars(LIVE, LIVE + 60)[0], close=1.1)
    broker.set_rates(SYMBOL, M1, _bars(MON, LIVE) + [half])
    orig, done = broker.copy_rates_from_pos, []

    def from_pos(*a):
        if not done:
            done.append(1)
            broker.set_rates(SYMBOL, M1, _bars(MON, LIVE) + [dict(half, close=1.9)] + _bars(LIVE + 60, LIVE + 120))
        return orig(*a)

    broker.copy_rates_from_pos = from_pos
    get_rates(client, MON, LIVE + 60)
    market_sync._tail_cache.clear()
    r = get_rates(client, MON, LIVE + 60)
    assert dict(zip(r["t"], r["c"])).get(LIVE) == 1.9


@pytest.mark.feature("ANA-04")
def test_candle_that_closes_during_the_range_read_is_not_stored_half(client, broker):
    # Wie MT5: Position 0 ist die laufende Kerze und steht auch im Bereich. Sie schließt direkt nach dem Bereichsabruf.
    half = dict(_bars(LIVE, LIVE + 60)[0], close=1.1)
    full = dict(half, close=1.9)
    closed = []

    def copy_rates_range(symbol, timeframe, date_from, date_to):
        bars = _bars(MON, LIVE) + [full if closed else half] + (_bars(LIVE + 60, LIVE + 120) if closed else [])
        found = [b for b in bars if date_from <= b["time"] <= date_to]
        closed.append(1)
        return found

    broker.copy_rates_range = copy_rates_range
    broker.copy_rates_from_pos = lambda *a: _bars(LIVE + 60, LIVE + 120) if closed else [half]
    get_rates(client, MON, LIVE + 60)
    with market_db.reading() as conn:
        row = conn.execute("SELECT c FROM rates WHERE t_mt5=?", (LIVE,)).fetchone()
    assert row is None or row[0] == 1.9  # nie halb gespeichert
    market_sync._tail_cache.clear()
    r = get_rates(client, MON, LIVE + 60)
    assert dict(zip(r["t"], r["c"])).get(LIVE) == 1.9


@pytest.mark.feature("ANA-07")
@pytest.mark.parametrize("n", [32_000, 33_000, 70_000])
def test_many_positions(client, broker, n):
    market_db.store_deals("1001", _fake_deals(n, 1000), [])
    assert len(market_db.read_deals("1001", 0, 10**6)) == n


@pytest.mark.feature("ANA-07")
def test_many_positions_keep_the_earlier_entries_in_time_order(client, broker):
    entries = _fake_deals(33_000, 1000)
    exits = [dict(d, ticket=100_000 + i, time=10**6 + i, time_msc=(10**6 + i) * 1000, entry=1)
             for i, d in enumerate(entries)]
    market_db.store_deals("1001", entries + exits, [])
    got = market_db.read_deals("1001", 10**6, 2 * 10**6)
    assert [d["ticket"] for d in got] == [d["ticket"] for d in entries + exits]


def _one_deal_later(broker, at):
    from types import SimpleNamespace
    deal = SimpleNamespace(**dict(_fake_deals(1, at)[0], order=1, commission=0, swap=0, fee=0, comment="", reason=0))
    calls = []

    def history_deals_get(*a, **k):
        calls.append(a)
        return () if len(calls) <= 1 or not a else (deal,)

    broker.history_deals_get = history_deals_get
    return calls


@pytest.mark.feature("ANA-07")
def test_empty_deals_not_synced(client, broker):
    old = int(time.time()) - 90 * 86400
    _one_deal_later(broker, old)
    p = {"from": old - 86400, "to": old + 86400}
    client.get(DEALS_URL, params=p)
    assert len(client.get(DEALS_URL, params=p).json()["deals"]) == 1


@pytest.mark.feature("ANA-07")
def test_two_empty_answers_ten_minutes_apart_mark_the_range_as_synced(client, broker, monkeypatch):
    old = int(time.time()) - 90 * 86400
    calls = []

    def history_deals_get(*a, **k):
        calls.append(a)
        return ()

    broker.history_deals_get = history_deals_get
    clock = [1000.0]
    monkeypatch.setattr(market_sync, "_empty_clock", lambda: clock[0], raising=False)
    p = {"from": old - 86400, "to": old + 86400}
    client.get(DEALS_URL, params=p)
    clock[0] += 599
    client.get(DEALS_URL, params=p)
    assert len(calls) == 2  # zu früh: weiter offen
    clock[0] += 1
    client.get(DEALS_URL, params=p)
    assert len(calls) == 3
    client.get(DEALS_URL, params=p)
    assert len(calls) == 3  # bestätigt leer: nicht mehr gefragt


@pytest.mark.feature("ANA-07")
def test_failed_entry_lookup_is_tried_again(client, broker):
    # Bulgu 60: ein Fehler beim Nachschlagen des Einstiegs ist nicht „MT5 hat keinen Einstieg“
    now = int(time.time()) + 3 * 3600
    broker.add_deal(SYMBOL, 1, 1, now - 3 * 86400, volume=0.1, price=2650.0, magic=200001, position_id=4242)
    broker.add_deal(SYMBOL, 0, 0, now - 40 * 86400, volume=0.1, price=2600.0, magic=200001, position_id=4242)
    original, lookups = broker.history_deals_get, []

    def history_deals_get(date_from=None, date_to=None, **kw):
        if "position" in kw:
            lookups.append(kw["position"])
            if len(lookups) == 1:
                broker._last_error = (-10004, "no connection")
                return None
            broker._last_error = (1, "Success")
        return original(date_from, date_to, **kw)

    broker.history_deals_get = history_deals_get
    a = now - 5 * 86400
    client.get(DEALS_URL, params={"from": a})
    body = client.get(DEALS_URL, params={"from": a}).json()
    assert [d["entry"] for d in body["deals"]] == [0, 1]


@pytest.mark.feature("ANA-04")
def test_failed_backup_no_retry_storm(client, broker, monkeypatch, capsys):
    attempts, real = [0], os.replace

    def replace(a, b):
        if "market-" in str(b):
            attempts[0] += 1
            raise OSError(28, "disk full")
        return real(a, b)

    market_db.store_deals("1001", _fake_deals(1, 1000), [])
    for f in os.listdir(market_db.backups_dir()):
        os.remove(os.path.join(market_db.backups_dir(), f))
    monkeypatch.setattr(market_db.os, "replace", replace)
    clock = [1000.0]
    monkeypatch.setattr(market_db, "_backup_clock", lambda: clock[0], raising=False)
    capsys.readouterr()
    for _ in range(5):
        with market_db.reading():
            pass
    assert attempts[0] == 1
    assert not [f for f in os.listdir(market_db.backups_dir()) if ".tmp" in f]
    clock[0] += 3600
    for _ in range(5):
        with market_db.reading():
            pass
    assert attempts[0] == 2
    assert capsys.readouterr().out.count("Günlük yedek alınamadı") == 1
    monkeypatch.setattr(market_db.os, "replace", real)
    clock[0] += 3600
    with market_db.reading():
        pass
    assert [f for f in os.listdir(market_db.backups_dir()) if f.endswith(".sqlite")]


@pytest.mark.feature("ANA-04")
def test_unavailable_checked_at(client, broker):
    U = market_db.STATE_UNAVAILABLE
    market_db.store_rates("s", "X", 1, [], [(0, 6000, U)], checked_at=1000)
    market_db.store_rates("s", "X", 1, [], [(5400, 6000, U)], checked_at=100_000)
    got = [(c["from_t"], c["to_t"], c["checked_at"]) for c in market_db.rate_coverage("s", "X", 1, 0, 6000)]
    assert got == [(0, 5400, 1000), (5400, 6000, 100_000)]


@pytest.mark.feature("ANA-04")
def test_complete_neighbours_still_merge(client, broker):
    C = market_db.STATE_COMPLETE
    market_db.store_rates("s", "X", 1, [], [(0, 60, C)], checked_at=1000)
    market_db.store_rates("s", "X", 1, [], [(60, 120, C)], checked_at=2000)
    assert [(c["from_t"], c["to_t"]) for c in market_db.rate_coverage("s", "X", 1, 0, 200)] == [(0, 120)]


def _freelist():
    conn = sqlite3.connect(market_db.db_path())
    try:
        return conn.execute("PRAGMA freelist_count").fetchone()[0]
    finally:
        conn.close()


@pytest.mark.feature("ANA-04")
def test_reclaim(client, broker):
    market_db.store_deals("1001", _fake_deals(30_000, 1000), [])
    with market_db.writing() as c:
        c.execute("DELETE FROM deals")
    before, size = _freelist(), market_db.size_bytes()
    market_db.reclaim_space()
    assert _freelist() == 0 and before > 100 and market_db.size_bytes() < size / 2


@pytest.mark.feature("ANA-04")
def test_stale_newest_candle_before_the_read_does_not_drop_the_loaded_history(client, broker):
    # Terminal lädt beim ersten Zugriff: vor dem Bereichsabruf ist die „neueste“ Kerze alt, danach ist alles da
    calls = []
    orig = broker.copy_rates_from_pos

    def from_pos(*a):
        calls.append(1)
        return _bars(FRI_20, FRI_20 + 60) if len(calls) == 1 else orig(*a)

    broker.copy_rates_from_pos = from_pos
    body = get_rates(client, MON, MON + 3600)
    assert body["t"] == list(range(MON, MON + 3600, 60)) and body["missing"] == []
