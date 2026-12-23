"""FRM-73 (1219-A1.4.1): saubere Kerzen je Brokertag gemerkt. Das Ergebnis ist immer gleich der vollen Rechnung."""
import calendar
import random

import pytest

from src.utils import clean_days
from src.utils import market_db as db
from src.utils import market_sync as ms

pytestmark = pytest.mark.feature("FRM-73")

DAY = 86400
START = calendar.timegm((2026, 10, 5, 0, 0, 0))  # Montag
DAYS = 40
ACC = {"server": "Demo"}
SYM = "EURGBP"


class Broker:
    """MT5-Ersatz: M5 aus Zufall (Rollover-Spitzen, Wochenenden), größere Kerzen daraus gebaut."""

    def __init__(self, seed=1):
        rnd = random.Random(seed)
        self.m5 = {}
        self.hidden: set[int] = set()  # Tage, die das Terminal noch nicht geladen hat
        self.m5_from = START  # erste M5-Kerze, die das Terminal hat
        self.now = START + (DAYS - 1) * DAY + 10 * 3600 + 300
        self.calls = []
        p = 0.85
        for d in range(DAYS):
            day = START + d * DAY
            if (day // DAY + 3) % 7 >= 5:
                continue
            spike = rnd.random() < 0.7
            for i in range(288):
                o = p
                p = round(p + rnd.uniform(-0.0003, 0.0003), 5)
                lo, hi, sp = min(o, p) - rnd.uniform(0, 0.0002), max(o, p) + rnd.uniform(0, 0.0002), rnd.randint(8, 14)
                if spike and (i < 3 or (i == 287 and rnd.random() < 0.5)):
                    lo, sp = lo - 0.002, 190
                self.m5[day + 300 * i] = {"time": day + 300 * i, "open": round(o, 5), "high": round(hi, 5),
                                          "low": round(lo, 5), "close": p, "tick_volume": 5, "spread": sp}

    def bars(self, tf_sec):
        out: dict[int, dict] = {}
        for t in sorted(self.m5):
            if t > self.now or (tf_sec == 300 and (t < self.m5_from or t - t % DAY in self.hidden)):
                continue
            r, k = self.m5[t], t - t % tf_sec
            if k not in out:
                out[k] = {**r, "time": k}
            else:
                out[k].update(high=max(out[k]["high"], r["high"]), low=min(out[k]["low"], r["low"]), close=r["close"])
        return [out[k] for k in sorted(out)]

    def run(self, job, args, timeout, lane="long", key=None):
        assert job == "rates_chunk"
        _, _, tf_name, a, b = args
        tf_sec = ms._TF_SEC_BY_NAME[tf_name]
        self.calls.append((tf_sec, a, b, lane))
        bars = self.bars(tf_sec)
        syncing = [(max(a, d), min(b, d + DAY)) for d in self.hidden if d < b and d + DAY > a] if tf_sec == 300 else []
        got = [r for r in bars if a <= r["time"] < b]
        # wie _syncing_holes: die Strecken kommen aus classify
        _, seg, _ = ms.classify(got, a, b, tf_sec, bars[-1], any(r["time"] < a for r in bars))
        syncing = [(x, y) for x, y, st in seg if st != db.STATE_COMPLETE and any(x < q and y > p for p, q in syncing)]
        return {"bars": got, "latest": bars[-1], "has_before": any(r["time"] < a for r in bars), "syncing": syncing,
                "old_ticked": [], "digits": 5, "point": 0.00001, "server": "Demo", "offset": None, "utc": 0}


def full_calculation(result, tf_sec, m5):
    """Die Rechnung vor 1219-A1.4.1: alle M5 des Zeitraums, jedes Mal."""
    times = sorted(m5)
    flags = ms.rollover_flags(times, [m5[x]["spread"] for x in times])
    cols = ms.clean_columns(result["t"], result["o"], result["h"], result["l"], result["c"], tf_sec, m5, flags, 0.00001, 5)
    for k, raw in (("co", "o"), ("ch", "h"), ("cl", "l")):
        cols[k] = [None if v == r else v for v, r in zip(cols[k], result[raw])]
    return cols


@pytest.fixture
def broker(monkeypatch):
    b = Broker()
    monkeypatch.setattr(ms.mt5_reader, "run", b.run)
    monkeypatch.setattr(ms.time, "sleep", lambda *_: None)
    ms._tail_cache.clear()
    return b


@pytest.fixture
def m5_rows(monkeypatch):
    """Zählt die aus der Datenbank gelesenen M5-Kerzen."""
    seen = [0]
    real = db.read_rates

    def counted(source, symbol, timeframe, *a, **kw):
        rows = real(source, symbol, timeframe, *a, **kw)
        if timeframe == 300:
            seen[0] += len(rows)
        return rows

    monkeypatch.setattr(db, "read_rates", counted)
    return seen


def ask(tf, a, b):
    ms._tail_cache.clear()  # nur der Tagesspeicher soll wirken
    return ms.get_rates(ACC, SYM, tf, a, b, clean=True)


def check(broker, tf, a, b):
    res = ask(tf, a, b)
    visible = {r["time"]: r for r in broker.bars(300)}
    want = full_calculation(res, ms.TIMEFRAMES[tf][1], visible)
    assert res["t"], "Test ohne Kerzen prüft nichts"
    assert {k: res[k] for k in want} == want
    return res


END = START + DAYS * DAY


@pytest.mark.parametrize("tf", ["M5", "M15", "M30", "H1", "H4", "D1"])
def test_zweite_anfrage_liest_die_alten_m5_nicht_noch_einmal(broker, m5_rows, tf):
    first = check(broker, tf, START, END)
    assert any(v is not None for v in first["cl"])  # die Testdaten haben wirklich Spitzen
    check(broker, tf, START, END)
    own = len(first["t"]) if tf == "M5" else 0  # M5: die Kerzen der Antwort selbst
    m5_rows[0] = 0
    check(broker, tf, START, END)
    assert m5_rows[0] - own <= 4 * 288


def test_gleich_der_vollen_rechnung_bei_wechselnden_fenstern(broker):
    rnd = random.Random(7)
    for _ in range(40):
        tf = rnd.choice(["M5", "M15", "H1", "H4", "D1"])
        a = START + rnd.randrange(0, (DAYS - 9) * 24) * 3600
        check(broker, tf, a, a + rnd.randrange(8 * DAY, 25 * DAY))
        broker.now += rnd.choice([0, 0, 300, 900])


def test_laufender_tag_wird_nie_gemerkt(broker):
    for _ in range(4):
        broker.now += 3600
        res = check(broker, "D1", START, END)
        assert res["t"][-1] == broker.now - broker.now % DAY


def test_nachgeladene_tage_ersetzen_die_luecke(broker):
    broker.hidden = {START + d * DAY for d in range(3)}
    for _ in range(3):
        res = check(broker, "H4", START, END)
        assert [(m["from"], m["to"], m["reason"]) for m in res["clean_missing"]] == [(START, START + 3 * DAY, "syncing")]
        assert res["al"][0] is None
    broker.hidden = set()
    res = check(broker, "H4", START, END)
    assert res["clean_missing"] == []
    assert res["al"][0] is not None


def test_neu_gespeicherte_m5_verwerfen_den_gemerkten_tag(broker):
    for _ in range(2):
        check(broker, "D1", START, END)
    day = START + 14 * DAY
    row = {**broker.m5[day + 7200], "low": 0.5}
    broker.m5[day + 7200] = row
    db.store_rates("Demo", SYM, 300, [row], [(day + 7200, day + 7500, db.STATE_COMPLETE)])
    res = check(broker, "D1", START, END)
    assert res["al"][res["t"].index(day)] == pytest.approx(0.5 + row["spread"] * 0.00001)


def test_schreiben_waehrend_der_rechnung_wird_nicht_ueberdeckt(broker, monkeypatch):
    """Ein anderer Thread speichert M5, nachdem diese Anfrage sie gelesen hat: der alte Stand darf nicht bleiben."""
    ms.get_rates(ACC, SYM, "M5", START, END)
    day = START + 14 * DAY
    row = {**broker.m5[day + 7200], "low": 0.5}
    real = ms.rollover_flags
    done = []

    def flags(times, spreads):
        if not done:
            done.append(1)
            broker.m5[day + 7200] = row
            db.store_rates("Demo", SYM, 300, [row], [(day + 7200, day + 7500, db.STATE_COMPLETE)])
        return real(times, spreads)

    monkeypatch.setattr(ms, "rollover_flags", flags)
    ask("D1", START, END)
    assert done
    check(broker, "D1", START, END)


def test_neuer_brokertag_nimmt_die_schnelle_spur(broker):
    for _ in range(2):
        check(broker, "D1", START, END)
    day = START + DAYS * DAY
    for i in range(3):
        broker.m5[day + 300 * i] = {**broker.m5[max(broker.m5)], "time": day + 300 * i}
    broker.now = day + 600
    broker.calls.clear()
    check(broker, "D1", START, day + DAY)
    assert [c[3] for c in broker.calls if c[0] == 300] == ["fast"]


def test_wiederherstellung_leert_den_speicher(broker):
    for _ in range(2):
        check(broker, "D1", START, END)
    assert clean_days.size() > 0
    backup = db.backup("t")
    db.restore(backup)
    assert clean_days.size() == 0


def test_alte_antwort_mit_laufender_kerze_wird_nicht_gemerkt(broker):
    """Die M5-Antwort mit laufender Kerze gilt 30 s: am Tageswechsel darf sie den fertigen Tag nicht festschreiben."""
    last = START + DAYS * DAY - 300
    broker.now = last
    final = {**broker.m5[last], "low": 0.5}
    for _ in range(3):  # ab dem dritten Mal wird nur der letzte Tag gelesen
        check(broker, "D1", START, END)
    assert any(k[2] == "M5" and k[3] == END - 2 * DAY and k[4] == END for k in ms._tail_cache)  # Antwort im 30-s-Speicher
    broker.m5[last] = final
    broker.m5[last + 300] = {**final, "time": last + 300, "low": final["close"]}
    broker.now = last + 300
    ms.get_rates(ACC, SYM, "M5", last - 3600, END + DAY)  # ein anderer Abruf speichert die fertige Kerze
    ms.get_rates(ACC, SYM, "D1", START + DAY, END, clean=True)
    check(broker, "D1", START, END)


def test_tage_ohne_mt5_geschichte_bleiben_gemeldet(broker):
    """Vor der ersten M5-Kerze ist nichts verfügbar: jede Anfrage meldet das, auch wenn andere Tage gemerkt sind."""
    first = START + 7 * DAY
    broker.m5_from = first
    for _ in range(3):
        res = check(broker, "H4", START, END)
        assert [(m["from"], m["to"], m["reason"]) for m in res["clean_missing"]] == [(START, START + 5 * DAY, "unavailable")]
    assert clean_days.size() > 0


def test_voller_speicher_wirft_den_am_laengsten_ungenutzten_tag(monkeypatch):
    clean_days.clear()
    monkeypatch.setattr(clean_days, "MAX_CANDLES", 6)
    scope, since = ("x",), clean_days.stamp()
    for d in range(3):
        clean_days.put(scope, 86400, 1, d * DAY, {d * DAY: (0, None, None, None, None)}, since)
    clean_days.put(scope, 86400, 1, 0, {0: (0, None, None, None, None)}, since)  # ersetzt, zählt nicht doppelt
    assert clean_days.size() == 3
    assert clean_days.get(scope, 86400, 1, DAY) is not None  # benutzt: Tag 2 ist jetzt der älteste
    clean_days.put(scope, 86400, 1, 3 * DAY, {}, since)
    assert [clean_days.get(scope, 86400, 1, d * DAY) is not None for d in range(4)] == [True, True, False, True]


def test_rechnung_aus_der_zeit_vor_dem_leeren_zaehlt_nicht():
    since = clean_days.stamp()
    clean_days.clear()
    clean_days.put(("x",), 86400, 1, 0, {}, since)
    assert clean_days.size() == 0
