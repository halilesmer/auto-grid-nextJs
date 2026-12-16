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

`RULE_VERSION` +1 for the ten formations with a changed golden (2618 15, ABCD 16, GAR 12, BAT 13, BUT 11, CRB 12, CYP 15, CDT 11, OBO 15, TDF 15). LIB stays at 15. Old history records of these formations show as old rules and are checked again.
