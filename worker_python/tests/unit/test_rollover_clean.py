"""FRM-73 (1214-A2.1): Rollover-Spitzen aus M5 ausfiltern, saubere Kerzen und Ask-Schätzung (market_sync)."""
import calendar

import pytest

from src.utils import market_sync as ms

pytestmark = pytest.mark.feature("FRM-73")

D0 = calendar.timegm((2026, 12, 2, 0, 0, 0))
D1 = D0 + 86400


def day(start, spread=10, n=288, spikes=None):
    """M5-Tag: Spread 10, `spikes` = {Zeit: Spread}."""
    spikes = spikes or {}
    t = [start + 300 * i for i in range(n)]
    return t, [spikes.get(x, spread) for x in t]


def test_flags_nur_im_fenster_und_ab_dreifachem_median():
    t, s = day(D1, spikes={D1: 190, D1 + 3300: 40, D1 + 3600: 190, D1 + 7200: 190})
    t0, s0 = day(D0, spikes={D1 - 600: 100, D1 - 1200: 100})
    flags = ms.rollover_flags(t0 + t, s0 + s)
    assert D1 in flags and D1 + 3300 in flags
    assert D1 + 3600 not in flags      # Fenster endet bei +60 min (Nachrichtendocht bleibt)
    assert D1 + 7200 not in flags
    assert D1 - 600 in flags           # 23:50: im Vorlauf von 15 min
    assert D1 - 1200 not in flags      # 23:40: davor


def test_weniger_als_30_kerzen_am_tag_keine_markierung():
    t, s = day(D1, n=29, spikes={D1: 190})
    assert ms.rollover_flags(t, s) == set()


def test_schwelle_genau_dreifach():
    t, s = day(D1, spikes={D1: 30, D1 + 300: 29})
    f = ms.rollover_flags(t, s)
    assert D1 in f and D1 + 300 not in f


def bars(spec):
    return {x: {"time": x, "open": o, "high": h, "low": l, "close": c, "spread": s} for x, (o, h, l, c, s) in spec.items()}


def cc(t, o, h, l, c, tf, m5, flags, point=0.01):
    return ms.clean_columns(t, o, h, l, c, tf, m5, flags, point, 2)


def test_saubere_kerze_ohne_spitze_und_ask_grenzen():
    t0 = D1
    m5 = bars({t0: (1.0, 1.1, 0.5, 0.6, 190), t0 + 300: (0.6, 0.8, 0.55, 0.7, 10), t0 + 600: (0.7, 0.9, 0.65, 0.8, 12)})
    cols = cc([t0], [1.0], [1.1], [0.5], [0.8], 900, m5, {t0})
    assert cols["co"] == [0.6]          # erste saubere M5 öffnet (Kerze begann mit Spitze)
    assert cols["cl"] == [0.55]
    assert cols["ch"] == [None]         # das Hoch bleibt immer roh
    # Ask-Grenzen laufen über ALLE M5 (auch die markierte): min(low + s·point), max(high + s·point)
    assert cols["al"] == [pytest.approx(0.65)]          # 0.55 + 10·0.01 (0.5 + 1.9 = 2.4 ist größer)
    assert cols["ah"] == [pytest.approx(3.0)]           # 1.1 + 190·0.01


def test_kerze_ohne_markierte_m5_bleibt_roh():
    t0 = D1
    m5 = bars({t0: (1.0, 1.0, 0.9, 1.0, 10), t0 + 300: (1.0, 1.1, 1.0, 1.1, 10), t0 + 600: (1.1, 1.2, 1.0, 1.2, 10)})
    # M5-Summe (Tief 0.9) und rohe Kerze (Tief 0.95) stimmen nicht überein: trotzdem null, kein cl < l
    cols = cc([t0], [1.0], [1.2], [0.95], [1.2], 900, m5, set())
    assert cols["co"] == [None] and cols["cl"] == [None] and cols["ch"] == [None]


def test_dip_nicht_ueber_min_open_close_und_nicht_unter_l():
    t0 = D1
    m5 = bars({t0: (1.0, 1.0, 0.2, 1.0, 190), t0 + 300: (1.0, 1.1, 1.0, 1.1, 10), t0 + 600: (1.1, 1.2, 1.1, 1.2, 10)})
    cols = cc([t0], [0.7], [1.2], [0.5], [1.2], 900, m5, {t0})
    assert 0.5 <= cols["cl"][0] <= min(cols["co"][0], 1.2)


def test_alle_m5_markiert_oeffnung_nie_ueber_hoch():
    t0 = D1
    m5 = bars({t0 - 900: (1.0, 1.0, 1.0, 1.0, 10), t0: (0.9, 0.9, 0.5, 0.6, 190), t0 + 300: (0.6, 0.6, 0.4, 0.5, 190),
               t0 + 600: (0.5, 0.7, 0.5, 0.7, 190)})
    flags = {t0, t0 + 300, t0 + 600}
    cols = cc([t0 - 900, t0], [1.0, 0.9], [1.0, 0.9], [1.0, 0.5], [1.0, 0.7], 900, m5, flags)
    assert cols["co"][1] == 0.9                     # min(Vorschluss 1.0, h 0.9): nie über dem rohen Hoch
    assert 0.5 <= cols["cl"][1] <= min(cols["co"][1], 0.7)
    assert cols["ch"] == [None, None]


def test_alle_markiert_erste_kerze_ohne_vorkerze():
    t0 = D1
    m5 = bars({t0: (1.0, 1.0, 0.5, 0.6, 190)})
    cols = cc([t0], [1.0], [1.0], [0.5], [0.6], 300, m5, {t0})
    assert cols["co"] == [1.0] and cols["cl"] == [0.6]


def test_kerze_ohne_m5_liefert_null():
    cols = cc([D1], [1.0], [1.0], [1.0], [1.0], 900, {}, set())
    assert cols["cl"] == [None] and cols["al"] == [None]


class Fake:
    """get_rates-Ersatz für add_clean_columns."""

    def __init__(self, page):
        self.page = page

    def __call__(self, account, symbol, tf, a, b, busy=False, **kw):
        return self.page


def test_add_clean_null_und_clean_missing(monkeypatch):
    t = [D1 + 300 * i for i in range(288)]
    page = {"t": t, "o": [1.0] * 288, "h": [1.0] * 288, "l": [1.0] * 288, "c": [1.0] * 288, "s": [10] * 288,
            "missing": [{"from": D1 + 3600, "to": D1 + 7200, "reason": "syncing", "checked_at": None},
                        {"from": D1 + 7200, "to": D1 + 10800, "reason": "unavailable", "checked_at": 1}],
            "next_from": None}
    page["s"][0] = 190
    page["l"][0] = 0.8
    monkeypatch.setattr(ms, "get_rates", Fake(page))
    res = {"symbol": "X", "t": [D1, D1 + 3600, D1 + 7200], "o": [1.0] * 3, "h": [1.0] * 3, "l": [0.8, 1.0, 1.0],
           "c": [1.0] * 3, "next_from": None, "point": 0.00001, "digits": 5}
    ms.add_clean_columns({}, res, "H1", False)
    assert res["cl"][0] == 1.0          # Spitze 0.8 entfernt
    assert res["ch"] == [None, None, None]
    assert {(m["from"], m["reason"]) for m in res["clean_missing"]} == {(D1 + 3600, "syncing"), (D1 + 7200, "unavailable")}


def _real_day():
    """Zwei Brokertage M5 eines echten Kreuzes (Spread-Spitze 190 Punkte um 00:00 des zweiten Tages, ~15 min)."""
    import json
    from pathlib import Path

    d = json.loads((Path(__file__).parent.parent / "fixtures" / "rollover_m5_day.json").read_text())
    m5 = {r[0]: {"time": r[0], "open": r[1], "high": r[2], "low": r[3], "close": r[4], "spread": r[5]} for r in d["m5"]}
    return d, m5


def test_echte_daten_h4_kopf_nicht_mehr_am_rollover_tief():
    d, m5 = _real_day()
    flags = ms.rollover_flags(sorted(m5), [m5[x]["spread"] for x in sorted(m5)])
    h4 = calendar.timegm((2026, 12, 3, 0, 0, 0))
    cols = ms.clean_columns([h4], [0.83184], [0.83335], [0.83184], [0.83327], 14400, m5, flags, d["point"], d["digits"])
    assert cols["cl"][0] > 0.83184       # Rollover-Dip 0.83184 zählt nicht mehr
    assert cols["co"][0] != 0.83184
    assert cols["ch"][0] is None
    assert cols["al"][0] > 0.83229       # Ask-Grenze: Verkaufsziel 0.83229 wird nicht erreicht
    assert cols["cl"][0] <= min(cols["co"][0], 0.83327)


def test_echte_daten_ganze_stunde_markiert_kein_hoch_ueber_roh():
    """Stunde mit Spread 32–48 (Median 10): alle 12 M5 markiert. Früher: Hoch 2,5 Pips über dem rohen Hoch."""
    import json
    from pathlib import Path

    d = json.loads((Path(__file__).parent.parent / "fixtures" / "rollover_wide_spread_hour.json").read_text())
    m5 = {r[0]: {"time": r[0], "open": r[1], "high": r[2], "low": r[3], "close": r[4], "spread": r[5]} for r in d["m5"]}
    flags = ms.rollover_flags(sorted(m5), [m5[x]["spread"] for x in sorted(m5)])
    h1 = d["h1"][:2]  # 28.09. 23:00 und 29.09. 00:00
    cols = ms.clean_columns([r[0] for r in h1], [r[1] for r in h1], [r[2] for r in h1], [r[3] for r in h1], [r[4] for r in h1],
                            3600, m5, flags, 0.00001, 5)
    t = h1[1]
    day0 = t[0]
    assert all(day0 + 300 * k in flags for k in range(12))   # alle 12 M5 der Stunde markiert
    assert cols["ch"][1] is None
    co, cl = cols["co"][1], cols["cl"][1]
    assert co is not None and cl is not None
    assert cl <= co <= t[2]                                  # Öffnung nie über dem rohen Hoch (Beispiel: 0,8576)
    assert t[3] <= cl <= min(co, t[4])                       # Dip nie unter dem rohen Tief
