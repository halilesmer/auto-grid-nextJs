# 1214-A2.8.2: the FRZ-16 zone reaches the wick tip of the neighbour candles

Features: FRM-02. Plan 1214-A2.

## Decision

Halil chose option A on 2026-12-16: the outer edge (wick side) of a manipulation-wick zone is the outermost wick tip of the two direct neighbour candles. It never goes past the wick tip of the fractal candle. The inner edge stays as before: the inner one of the body edge of the fractal candle and the outermost body edge of the neighbours. Option B (apply FRZ-13/14 widening to the manipulation zone) was not chosen. FRZ-11, FRZ-13, FRZ-14, FRZ-15 and the FRZ-16 threshold (wick at least 2 × body) did not change.

## Why

- The only picture of the rulebook for this rule (lesson 07, EURUSD H4, 17.09.2025): the wick reaches 1.1920 and the drawn zone is 1.1858 to 1.1878. The top edge lies at the tops of the neighbour candles. The bottom edge lies at the body level.
- The trend model puts the point on the same candle at the wick tip of the neighbours (`trd.ts`, `anchorOf`). With option A the zone and the trend point come from the same price.
- The old rule used the body edge of the neighbours for both edges. Forex candles often open at the close of the previous candle, so both edges were the same price and the zone had no height (see `2026-12-15-entry-gate-no-risk.md`).

## Code

`zoneGeometry` in `frz.ts`, branch `manipulation`: `uFar = min(uExtreme, max(own, nbWick))`, `uNear = min(own, nbBody)`. The returned fields (`rule`, `manipulation`, `extreme`, `baseHeight`) and the FRZ-16 check row did not change. The worker has no zone code, so there is no UI-to-backend mapping.

## Measurement

110 fixtures (`e2e/fixtures/formation`), 23 699 fractal zones, 5 067 with FRZ-16:

| | Height 0 | Below the FRZ-13 limit (25 % of the right candle) | Median height / right candle |
|---|---|---|---|
| Before | 806 (15.9 %) | 3 505 (69.2 %) | 9 % |
| After | 15 (0.3 %) | 1 363 (26.9 %) | 40 % |

Normal zones have a median of 50 %. The 15 zones with height 0 stay: the entry gate (`entryGate`, PR 848) and the spread gate stop a trade from them.

## Effect on the scan golden

Before and after run of `formation-scan-golden-lib.spec.ts` (only `frz.ts` differs), 821 golden keys:

- 497 trade records changed: 472 in the stop, 31 in target 1, 1 in the entry. By formation: Double top/bottom 162, trend continuation 188, 2618 145, AB=CD 2.
- 9 trades are now held by the ratio gate (`blocked: crv`): 5 without a block before, 4 blocked as invalid before. 1 trade left the no-risk block (`noRisk`) and has an entry now.
- 5 verdicts changed (OBO). 93 candidates have other points (mostly TDF): the trend point sits at the zone edge.
- Form golden hashes changed for 2618, CDT, TDF, ABCD, CYP, OBO, CRB, GAR, BAT, BUT. LIB did not change.

## Rule versions

`RULE_VERSION` +1 for the ten formations with a changed golden (2618 15, ABCD 16, GAR 12, BAT 13, BUT 12, CRB 13, CYP 15, CDT 11, OBO 16, TDF 16). LIB stays at 15.

Correction 2026-12-17: the first version of this entry gave BUT 11, CRB 12, OBO 15, TDF 15. These were the values before the rebase onto PR 858 and PR 862.

The history window scans these formations again for the last 10 days of each product. The worker replaces a record with the same key only when the new record has a higher rule version. An old record whose entry time (`valid_at`) is in the range that the new version scanned, and that the new rule did not write again, is stale (`isStaleRow` in `historyView.ts`, 1214-A2.2.2, PR 864): the window shows it dimmed with the label that the new rule does not open it, and the backtest and history counts do not include it. Old records outside that range keep only the old-rule mark.

## Hidden defect found by the history test (FRM-54)

The wider zones made the equivalence test of the trade ledger fail (`formation-history-lib.spec.ts`, case `cdt-top-h4-01`). The cause is a hidden defect in the Trend continuation (TDF) light path. It was not caused by the zone rule.

- Root cause: the early branch of `lightOf` (`tdfChecks.ts`) computed `memo.parts` and `memo.imp` once, at the first measurement, and treated them as fixed at the break. The impulse (turning points of the trend) can change later, and with it the mast height and the target.
- The wider zone made the risk of one bowl positive and so made the defect visible. With the old zone the entry equalled the stop (`noRisk`), and both paths gave no trade.
- Evidence (`cdt-top-h4-01`, bowl H1 = candle 104, LOW = candle 106, break = candle 108):
  - `IMP len 109 mast 2.377` and `IMP len 111..168 mast 1.268`. The impulse start moved from candle 84 to candle 100.
  - Search at the entry close (full path): `[entryIdx 108, entry 150.704, stop 151.732, tp1 149.355]`, ratio 1.31, trade opens.
  - Early memo (first measured at length 168): `parts {e 150.704, s 151.732, t1 150.464}`, ratio 0.23, `entryGate` gives `crv`, `memo.never = true`. The base left the early index, `tradeAt` was never asked for it, and the ledger never saw the trade.
  - Ruled out with tests: TDF-09, `zoneAt` memo, shared cores. `mayTrade` and the early index held the base in both paths.
- Fix (decision of the coordinator, 1214-A2.8.2): the early branch measures the base again in the zone-free environment of the entry close (`buildEnvWithoutZones(ctx, close of the entry candle, tf)`, length `enter + 1`) and takes `parts` and `imp` from there. The ledger trade is the trade that the search showed at that close. The live display (current base) did not change. A rule that freezes the target at entry was not opened (a decision for Halil; entry and base freeze since 1121-A2.1 and 1122-A28.1, the target does not).
- Result: `formation-history-lib` equivalence red before, green after. Scan time over 40 TDF, CDT, OBO and LIB fixtures (`shownTrades`): 8.2 s before, 8.9 to 10.1 s after (about +8 to +20 %). The golden did not change with the fix.
- Other forms (code reading only, not changed): OBO takes the trade from `breakTradeOf` with base points and the break, not from the trend impulse (`oboChecks.ts:419`); its sticky `memo.behind` (`oboChecks.ts:426`) depends on base points only. CDT (`cdtChecks.ts:418`), LIB and 2618 (`f2618Checks.ts:268`) were not found with the same pattern. Not verified in depth.

## Two other tests that follow the new zones

- `formation-tdf-lib.spec.ts`, `tdf-bad-h4-02` (triangle, own points): TDF-09 went from met to unmet. The resistance zone between break and target had height 0 (0.654) and now is 0.653 to 0.654, so it lies in the path. Expectation updated.
- `formation-tdf-goal.spec.ts`: `tdf-bowl-h4-01` at 2026-01-23T16:00 (sell bowl) lost its open trade: the stop moved from 1.37918 to 1.37958 and the ratio fell from 1.0+ to 0.96, so the ratio gate holds the trade. Replaced by the only open valid bowl with a ratio of at least 1 (`tdf-bowl-h4-02` buy, 2025-12-04T16:00).
- Three more expectations follow the wider zone: BAT-11 (flat candles), FIB-30 in `fib-counter` (the H4 fractal now lies in the zone), AB=CD target 1 (24 318.06, the next zone, candle 116).
