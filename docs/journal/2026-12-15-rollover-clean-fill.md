# 1214-A2.1: rollover wicks no longer count in the formation structure; trade result follows the order type

Features: FRM-73 (new), FRM-54, FRM-11. Plan 1214-A2.

## Symptom

On 2026-12-14 Halil asked to examine a head-and-shoulders on EURGBP that showed on three timeframes. The H4 head was 03.12 00:00 at 0.83184. The H1 head was the week opening of 14.12. A trend continuation sell (entry 02.12 19:00 at 0.83288, stop 0.83342, target 0.83229) ended at the target in the candle 03.12 00:00.

## Diagnosis and measurement

- At the day change (broker time 00:00) the bid jumps 9 to 25 pips down, the spread rises from 10 to about 190 points, and both are back after about 15 minutes.
- These wicks became the fractal, the trend zigzag, the zone and the formation point. The trade result counted the bid wick as a false target or stop.
- Measurement over 56 days: on EURGBP 24 days had their low in this hour, on GBPCHF 27, on EURCHF 17 (jump at 00:05). Gold and oil are not affected (their day opens at 01:00). Only lows are affected.
- The spread column of an H4 candle does not show the rollover. M5 or M1 is needed. The worker serves M5 and M1 with the spread at least to the end of 2024.
- Real data of this case: the M5 candles 03.12 00:00 to 00:30 have the spreads 190, 129, 35 (median of the day about 10).

## Decisions

- 1214-A2.1.1 = A (Halil): a rollover wick does not count in the structure. The chart candle stays as in MT5. The formation point moves to the real low.
- 1214-A2.1.2 = 1 (Halil): the trade result follows the order type, as in MT5. An order that fills at the bid uses the raw bid. An order that fills at the ask uses the ask estimate (bid + spread). This is valid at every hour.
- 1214-A2.1.3 (threshold): spread ≥ 3 × the median M5 spread of the same broker day, with at least 30 M5 candles in that day (else no mark).
- 1214-A2.1.4 (window): only candles in [day start − 15 min, day start + 60 min). The window keeps real news wicks.
- 1214-A2.1.5 (consistency): the worker computes the clean columns. A candle whose M5 data is not loaded yet (syncing, busy, budget) is listed in `clean_missing`. The frontend treats it as missing, so a scan does not flip between raw and clean. A candle that the broker never had in M5 stays raw for good (reason `unavailable`).
- 1214-A2.1.6 (touch entry): the limit entry of double top/bottom, 2618 and Libra fills at the ask for a buy (`askLow ?? bidLow ?? low`) and at the bid for a sell (`bidHigh ?? high`). The structure that the touch also defines (H2, depth) stays on the clean candle. The touch needs both.

## Change

- Worker: `GET /market/{id}/rates?clean=1` (M5 to D1, MT5 source only; M1, CSV and `tick_spread` give 400). New columns `co`/`ch`/`cl` (clean open, high, low; null when equal to raw), `al`/`ah` (min of low + s·point and max of high + s·point over all M5 of the candle; a lower bound), and `clean_missing`. The cache key contains `clean`. The M5 data comes from the same `get_rates` path (plan, parts, 8 s budget, database). No new table. M5 pages are read for whole broker days, with a total budget of 12 s; the rest is `clean_missing` (syncing).
- Clean candle: marked M5 are dropped. Open = first M5 open (the raw open if the candle starts with an unmarked M5), high and low from the rest, then widened so that high ≥ max(open, close) and low ≤ min(open, close). The close never changes. A candle of only marked M5: open = previous close, high and low = max and min of close and previous close.
- Frontend: formation requests ask `clean` (`formationRequests`, `loadAll`, the three scan hooks). `barsOf` puts the clean values in `open/high/low` and the raw bid and the ask estimate in `bidLow`, `bidHigh`, `askLow`, `askHigh`. `splitDaily`/`weeklyFromDaily` merge them with min and max. The chart does not ask `clean`.
- `statusOf` uses two views: the structure (`against`, `newExtreme`, `ext`) stays on the clean candle. The fill uses buy: emergency stop `bidLow ?? low`, target `bidHigh ?? high`; sell: emergency stop `askHigh ?? bidHigh ?? high`, target `askLow ?? bidLow ?? low`. The main stop still looks at the close.
- Touch entry: new `fillEnd` in `frz.ts`; used by `cdtChecks.ts` (`tradeGeometry`), `f2618.ts` (`measureTouch`) and `lib.ts` (`measureTouch`, and `targetReachedAt` for the target fill of Libra).
- Harmonic patterns (ABCD, Gartley, Bat, Butterfly, Crab, Cypher): the entry comes from the structure (the D level and the reversal close). It is not changed.
- Compatibility (§2): without the new fields (old worker, test fixtures) every result is as before. The golden tests did not change.

## Result with real data (EURGBP, 03.12 00:00)

- H4: raw low 0.83184, clean low 0.83271, clean open 0.83287. The head is no longer at 0.83184.
- H1: clean low 0.83259, ask low 0.83254, ask high 0.83376. The sell target 0.83229 is not reached (before: target). A buy with an emergency stop at 0.8320 is still stopped by the real bid drop.

## Geçmiş (formation history)

The history keeps a record per trade with `checked_to`. Closed records (target, stopped, breakeven, TP2) stay as they were: a trade that ended on a rollover wick before this change keeps that result. Open records are checked again from the entry with the clean candles (`recheck`), so an open record can change. We did not rewrite closed records, because this would change shown results in the past without a trace.

## Open findings

- A2.2: trades with CRV below 1 enter the history (HDL-02 only notes it).
- A2.3: on D1 SIG-29 shows ✓ but the card says "işlem değeri yok".
- A2.4: the veto text says "trend yönünde" for a reversal formation. This is wrong.
- A2.5: an invalid formation shows the status "Açık".
- A2.6: the label "Bölge D1/W1" collides with RS.
- A2.7: no arrow at the target measure of the head-and-shoulders (Z-OBO-04).
- Not changed here: the harmonic D touch (structure), the head-and-shoulders and the trend continuation entries at the close (close entries have no wick fill).

## Shared requests (UI-22) and the trend line

1107-A21.19 says: chart, formation search and trend line share one request and one 60-second refresh (`lib/sharedRates.ts`). The formation search now asks `clean=true`. To keep the sharing, without a clean chart:

- `RatesRequest.clean` is `true` (formation search and trend line: candles are clean) or `'tail'` (chart on D1, H4, H1, M15, M5: candles stay raw).
- The chart sends `clean=true` only for the refresh of the end piece, so this query is the same as the one of the search and they share it. The first load and the older pages of the chart ask no `clean`, so the whole chart view puts no M5 load on the worker. The chart ignores the clean columns (`barsOf(..., useClean=false)`) and draws the raw candles as MT5 does.
- The trend line (`useTrendPath`) asks `clean: true` and builds the zigzag from the clean candles (decision 1214-A2.1.1 covers the trend zigzag). The chart zigzag and the zigzag of the formation use the same candles now.
- The UI-22 test is as before: one H4 query per refresh. If the chart shows a range with another end than the search (a past moment, a custom range), the end piece query differs anyway (no sharing, as before) and it costs one small clean query of the last days.
