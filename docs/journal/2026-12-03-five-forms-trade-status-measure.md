---
date: 2026-12-03
author: Claude
type: diagnosis
status: open
pr: []
features: [FRM-54]
areas: [frontend]
---

# Five formations: record and selection measured (1203-P1)

## Request
Plan 1203-P1 adds a trade status (`entryIdx`, `status`, `endIdx`) to OBO, TDF, CDT, LIB and 2618, so that the formation record (FRM-54) can keep their ended trades. Halil accepted all proposals of the plan on 2026-12-03. Two decisions depend on a measurement:
- 1203-P1.4: how much of the selection of `analyzeXabcd` the five formations copy (a: only `finishedBefore`; b: also rule B and the same-candle rule; c: b, plus priority for a running trade, plus a search of earlier bases).
- 1203-P1.5: does the record scan see all trades of the five formations? Today it scans one time for each `HISTORY_DAYS` slice. The five formations evaluate only their last bases.

This step measures four items. No analysis code changed.

## Method
- Data: 114 series. 110 golden fixtures (`e2e/fixtures/formation/*.json`, each with its trend setting) and 4 real series: EURUSD H1, EURUSD H4, XAUUSD M15 and XAUUSD H4+H1+M15 in one context (the same series as `formation-history-lib.spec.ts`). Window: from 40 % (real series: 35 %) of the candles to the end; the multi-timeframe series: the last 3 days. 16 177 closes in total.
- Oracle: at each close in the window, the five analyzers ran (the same calls as `scanFormations`). A "shown entered trade" is the selected candidate of a formation and timeframe, when its entry candle is the last closed candle. The five formations have no `entryIdx`. The script derived the entry candle as the plan describes: OBO and TDF from point `B` (the break candle), else from `heldPoint`, else from the first candle after the last point whose close is the entry (924 TDF evaluations used this last rule); LIB and 2618 from point `K` (`s.touch.idx`); CDT from the first candle after N that reaches the entry edge. A CDT candidate with an entry price but without such a candle is not entered (4 233 evaluations: CDT gives the entry edge before H2 touches the zone).
- Trade identity: side, entry candle, entry (`tradeKey`) and the base points without the entry point (`B`; `K`, `E`; CDT `H2`, because H2 moves after the entry).
- A temporary hook in the candidate loop of the five analyzers reported each evaluated candidate. A second temporary switch made `buildEnv` return `buildEnvWithoutZones`. Both were local only and were removed. LIB got empty Gartley, Bat and Cypher lists: they feed only the bonus rules LIB-09 and LIB-10, which are not in the selection (`misses`) and not in the verdict.
- Trade end (only for the counts in item 3 and the "ended" counts): a simple rule with one target. Stop: a close beyond the stop or a wick beyond the emergency stop. Target: a wick at TP1. Stop and target in one candle: stop. This is not `tradeStatusOf`; it is an approximation.
- Machine load: load average 17 to 52 on 8 cores (other sessions). Time values are noisy. The ratios come from the same process and the same moment.

## Results

### 0. Valid entered trades in the data (plan §8)
- Shown entered trades at their entry close: 2 209 (OBO 414, TDF 623, CDT 98, LIB 827, 2618 247). Valid: 493 (OBO 128, TDF 78, CDT 46, LIB 186, 2618 55).
- Series with at least one valid entered trade: OBO 74, TDF 58, CDT 43, LIB 85, 2618 42 of 114.
- Of the 493 valid trades, 462 end inside the data (238 stop, 224 target).
- Gap in real data: the 4 real series have only 11 valid entered trades (EURUSD H1: OBO 2, TDF 1, LIB 2; EURUSD H4: LIB 1; XAUUSD M15: CDT 2; XAUUSD H4+H1+M15: TDF 1, CDT 1, LIB 1). 2618 has no valid entered trade on real candles. OBO has one only on EURUSD H1. The fixtures cover all five formations; the real-data test of each formation PR must choose its series with care.

### 1. Oracle against record (1203-P1.5)
Shown entered trades that the record scan does not see (the trade with its base points is not among the evaluated candidates of any scan), all 114 series:

| Scan step | Scans | Missed (all) | Missed (valid) |
|---|---|---|---|
| `HISTORY_DAYS` slice (today) | 228 | 1 961 of 2 209 | 455 of 493 (92 %) |
| 10 days (the slice when M15 is loaded) | 648 | 1 426 | 357 (72 %) |
| 5 days | 1 121 | 1 068 | 277 (56 %) |
| 2 days | 2 581 | 674 | 161 (33 %) |
| 1 day | 4 974 | 470 | 108 (22 %) |
| 12 hours | 9 806 | 327 | 63 (13 %) |
| 4 hours (H4: each close) | 29 115 | 46 | 2 (0.4 %) |
| each close (check, 3 series) | — | 0 | 0 |

- Real series with today's slice: 9 of 11 valid trades missed.
- Cause (34 series, the 4 real series and the OBO, LIB, TDF, CDT and 2618 fixtures; 108 valid misses with today's slice): 99 have a base that no scan evaluates any more (the base left the last bases: `maxPeaks`, `lookbackPivots`, `maxImpulses`). 6 have the base, but the later evaluation of the same base has no entry and the verdict "forming" (examples: LIB, OBO, 2618). 3 have the same trade with other base points (mostly TDF: `S`, `H2` or `LOW` moved). With a 12-hour step, 15 valid misses remain: 1, 7 and 7. Thus at short steps the remaining causes are an entry that a later evaluation loses and points that move after the entry, not the window. The analyzers of the five formations do not freeze a base and its entry at the entry candle (the harmonics do, 1121-A2.1, 1122-A28.1).

### 2. Verdict without zones against verdict with zones (`tradeAt`)
At the entry close of each of the 2 209 shown entered trades, the same formation ran without zones. The shown trade, its base points and its verdict were the same in 2 209 of 2 209 cases. CDT-13 (`reversalAt`) and TDF-09 read zones, but no verdict or selection changed. Limit: CDT trades from the CDT-13 path have no entry today (1203-P1.8), so they are not in the sample.

### 3. Replacement of a running shown trade (1203-P1.4)
A trade that the search showed at its entry close, followed at each later close while it runs (to the end candle by the simple rule):
- Valid trades with at least one running close: 489. The search showed something else at least one time for 277 (57 %): another entered trade for 185, a candidate without entry for 217 (both can occur). Only 10 came back later.
- By formation (valid, replaced / running): OBO 113 / 127, TDF 35 / 78, CDT 8 / 45, LIB 87 / 184, 2618 34 / 55.
- 34-series sub-set: of 117 valid running trades, 60 were replaced by a different trade or candidate. 15 showed the same trade with other base points at some close (8 had only this point drift, TDF 8 of them).
- Is the replaced trade still among the evaluated candidates (same trade key, any base) at the replaced close? (34-series sub-set, the 60 valid replaced trades, 479 replaced closes): yes at 39 closes, no at 440 closes (92 %). For 22 trades the trade was evaluated at each replaced close, for 32 at none, for 6 at some. By formation (valid trades, evaluated / not evaluated closes): OBO 17 / 239, LIB 6 / 153, TDF 7 / 33, 2618 9 / 8, CDT 0 / 7. Thus a priority for the running trade alone keeps few of them: the search no longer has the base, or the later evaluation of the base has no entry.

Rule B and ended trades in today's search (all entered shown closes, all verdicts):
- 30 197 closes show an entered trade. 14 604 of them (48 %; 3 357 trades) show a trade that the search did not show at the close of its entry candle (rule B, 1122-A3.2, would hide it). With the trade key only (without base points, 34-series sub-set): 3 650 of 9 458 closes (39 %), 862 trades, 268 closes with a valid verdict.
- 15 689 closes (3 005 trades, 321 of them valid) show a trade that ended before the last candle. This is the size of the 1202-A3.1 gap in the five formations.

### 4. Scan time and the cost of rule B (`tradeAt`)
Base: one cold `scanFormations` (all 11 formations, new context, as each page scan) at the window end: 40.2 s for 114 series (mean 353 ms, median 134 ms). The five formations: 3.1 s of it (7.7 %). Base analyzer calls: 1 276 (11 × timeframes).
Rule B needs, for each entered candidate, the shown trade at its entry close, computed without zones and recursively (`tradeAtOf`). Two bounds, measured in the same process:
- Upper bound (every evaluated entered candidate in the history window is checked, eager): 18 552 extra analyzer calls, 171.9 s, 4.28 × the full scan (median 3.34 ×).
- Lower bound (only the selected candidate is checked, as `xabcd.ts` does with `hidden(top)`; one formation per call): 276 extra calls, 2.5 s, 6 % of the full scan (median 6 %).
- A lazy check, as in `xabcd.ts` (the next candidate only when the top one is hidden), is between the bounds. With 48 % hidden shown closes (item 3), it is often above the lower bound. The page creates a new context for each scan (`scanRun.ts`), so the memo of `tradeAt` starts empty each time.
- Option c of 1203-P1.5 (scan the five formations at each close in the record worker): 21 ms per close on average with one shared context; real series: H1 or H4 25 ms, M15 86 ms, H4+H1+M15 98 ms. For a 10-day slice with H4+H1+M15 (about 690 closes) this is about 68 s for each product, against below 1 s for the two scans of today's slice.

## Recommendation

### 1203-P1.5: option b (a search of earlier bases that freezes base and entry, as `xabcd.ts`), not option a
- Option a (a shorter slice) does not close the gap at a usable cost: 12 hours still miss 13 % of the valid trades, and only a scan at each close of the formation timeframe goes below 1 %. At short steps the remaining misses come from an entry that a later evaluation loses and from points that move after the entry; a shorter step does not repair these.
- Option c (the five formations at each close in the record worker) is exact, but costs about 68 s for each product and 10-day slice with H4+H1+M15 (today's slice: two scans, 0.4 s on the same series). It also does not help the card (1203-P1.4).
- Option b repairs both causes in one place: the analyzer keeps the base of an entered trade from the candle of its entry (frozen points and entry), so the slice scan sees it, and the card can give it priority. This is the mechanism that the harmonics already use (`historicBases`, `frozenOf`); with it the harmonic record was equal to the oracle (PR 3, 1202-A3).
- Confidence: medium. Evidence that changes it: if the counters of step 2 show that the search of earlier bases breaks the 10 % limit, option c for the record only (the card then stays at option b of 1203-P1.4).

### 1203-P1.4: option c (full parity: rule B, same-candle rule, priority for the running trade, earlier bases), rule B lazy
- The running trade is often replaced: 57 % of the valid running trades at least one time (OBO 89 %, 2618 62 %, LIB 47 %, TDF 45 %, CDT 18 %). Only 10 of 277 came back. The plan said: frequent replacement → c.
- Priority alone is not enough: at 92 % of the replaced closes the search does not evaluate the trade any more. The priority needs the frozen earlier base, which is the same work as 1203-P1.5 b.
- Cost of rule B: between 6 % (lower bound, only the selected candidate) and 428 % (every candidate) of a full page scan. Only a lazy check as in `xabcd.ts` (`hidden(top)`, then the next candidate) can stay below 10 %.
- Rule B is not cosmetic here: 39 % of the closes with an entered shown trade (trade key only) show a trade that was not shown at its entry close.
- `tradeAt` without zones is safe for the five formations: 2 209 of 2 209 equal (item 2).
- Confidence: medium. Evidence that changes it: if the counters of step 2 show the lazy rule B above 10 %, the plan's fallback is option a (only `finishedBefore`); the earlier bases stay, because 1203-P1.5 b needs them.

## Open
- The entry candle of the five formations is derived here; the formation PRs set `trade.entryIdx`. The trade key of the record must not include points that move after the entry (CDT `H2`), or the points must freeze at the entry (as `frozenOf` for the harmonics).
- CDT gives an entry price before H2 touches the H1 zone (4 233 evaluations without a touch). The CDT PR should set the entry only with the touch.
- 2618 has no valid entered trade on real candles in the test data.
