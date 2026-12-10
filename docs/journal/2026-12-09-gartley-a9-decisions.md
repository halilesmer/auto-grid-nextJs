---
date: 2026-12-09
author: Claude
type: feature
status: open
pr: []
features: [FRM-07]
areas: [frontend, tests, docs]
---

# Gartley decisions 1209-A9

## Request
- Part of the formation review 1208-A4. Requirement: each formation works the same on all timeframes.
- Decisions of Halil (2026-12-08/09): A9.1 B, A9.2 B, A9.3 B, A9.4 B, A9.5 A. Also GAR E-6 (a) (SIG-38) was in the rule book but not in the code.

## Solution
| Decision | Change |
|---|---|
| A9.1 | GAR-20 (M15 exclusion) is deleted. The ID is not used again. All Gartley rules apply in M15. `HARMONIC_PARAMS.excludedTimeframes` stays: BAT-16 and CYP-14 use it. |
| A9.2 | GAR-08 does not use the AB=CD limit (0.728) for C. The lower limit stays. The upper limit is the GAR-16 exclusion (0.886), so GAR-06 (C does not touch 0.786) has a meaning again. GAR-09 stays required. This is the default. A later setting can offer 72.8 %. It is not built. |
| A9.3 | `closedBeyondX` (GAR-18, BAT-17) measures the closes of the timeframe of the formation. `HARMONIC_PARAMS.closeTimeframe` is deleted. The decision covers Bat. |
| A9.4 | GAR-19 measures all parts in timeframes above the formation: the RSI run (6 closes in the extreme) in the next higher timeframe, the divergence in the second and third higher timeframe up to W1. M15: H1 / H4, D1. H1: H4 / D1, W1. H4: D1 / W1. D1: W1 / none, so GAR-19 cannot be measured in D1. |
| A9.5 | GAR-22: trend of the next higher timeframe (`higherTrendTf`, W1 for D1) runs with the trade. GAR-23: reversal candle after D in the next lower timeframe (`lowerReversal`, M5 for M15). Both are `bonus` and `secondary`. |
| E-6 (SIG-38) | A high-volume candle against the trade, as the last closed candle before the touch of the D level, blocks the entry. Exception: GAR-08 and GAR-10 both hold. |

### How the blocked entry shows (E-6)
- The formation keeps its verdict (no invalid state). Only the trade block changes.
- `trade.entry`, `trade.stop` and `trade.tp1` are `null`. `trade.reason` has `SIG-38` for the three values. The trade block shows the text "no entry: the last closed candle is a high-volume candle against the trade" (`formation.trade.reason.wideAgainst`, tr/en/de).
- No frozen entry and stop lines are drawn. There is no trade status.
- The decision is made on the touch candle. Later candles do not change it.

## Tests
- New: `e2e/mocked/formation-gar-a9-lib.spec.ts` (hand-calculated rows, M15, H1, H4 and D1 edges).
- Changed expectations in `e2e/mocked/formation-gar-bat-lib.spec.ts`: GAR-20 is gone; GAR-08 is `met` for C at 0.8; `GAR_C_DEEP` is now valid (GAR-16 excludes at 0.886); the `invalidBy` example uses C at 0.3 (see "Test change" below); GAR-19 is `unmeasurable` in D1 and in H4 without D1/W1.

## Open
- Rule book lines (read only, outside the repository): GAR-20 removed; GAR-22 and GAR-23 added; GAR-08 changed (upper limit = GAR-16); GAR-18 and GAR-19 text; E-6 (a) is in the code.
- The exception of E-6 (GAR-08 and GAR-10 hold) has a unit test of the decision function. A full row with a GAR-10 zone is not built.

## Golden dump (before and after, base `origin/main` v0.7.835, final code)

- Only Gartley output changed (golden hash: 722 keys; Bat and all other hashes equal). Other formations show index shifts only. Bat still has a higher `RULE_VERSION` because A9.3 changes BAT-17 and no fixture covers a case where it differs (`hooks/RULES.md` §4.20).
- GAR-19 met (☑) in all fixtures: 0 before, 0 after. GAR-19 changed from unmet to unmeasurable in 1098 candidates: 1084 in H4, 14 in D1. H1 and M15: no change.
- GAR-08 unmet to met: 173. GAR-20 removed: 1159 (3 met, 1156 unmet). GAR-22 and GAR-23 added: 1159 each. GAR-18: no change in common candidates.
- 32 verdicts changed, all invalid to forming (GAR-08 now met, GAR-20 gone).
- Candidate set: 164 removed, 165 added (the C pivot choice changed with the C limit).
- SIG-38 changes no entry in the golden fixtures (it decides at the entry close only); it is covered by `formation-gar-a9-lib.spec.ts`.

## Test change: `invalidBy` example (FRM-19)

The old example used C at 0.8 of the leg. After A9.2 that C is valid, so the example no longer shows an invalid Gartley. The new example uses a shallow C (0.3) and expects `GAR-04`, `GAR-08` and `GAR-09`. GAR-17 is not a side effect: it depends on C reaching the A-zone edge (about 0.886 and deeper). Its code and the zone geometry did not change.

## SIG-38 decision time (E-6)

First try (option B): measure the exception (GAR-08 and GAR-10) with the data at the touch candle. It did not work, because GAR-10 cannot be measured causally: the zones that it reads (fractal zones, reversed zones and the `holds` flag of engulf zones) change when later candles arrive. In `tdf-flag-h4-01` the entry at candle 124 was removed at candle 128, although the touch candle stayed 124.

Decision (coordinator, same model as ABCD-27): SIG-38 decides only at the close of the touch candle (`touch.idx === last`) and is not measured again. An entered trade stays. A trade that SIG-38 blocked at its entry close stays hidden at later closes by rule B (1122-A3.2: a trade that was not shown at its entry close is never shown). The raw `checkGarCandidate` can show a late entry; the search does not. The "wide candle" measure (`wide[k]`) uses only the 20 candles before candle k, so it is causal up to the touch candle.

Tests: `formation-gar-a9-lib.spec.ts` (an entered trade does not change; `tdf-flag-h4-01` sell, entry 124, shown at closes 124 to 129; a blocked trade has no entry at later closes). The synthetic test in `formation-same-candle-entry-lib.spec.ts` now rises over 10 candles instead of 4, so that SIG-38 does not block the second entry (the test measures the change in the same candle, not SIG-38). The two real-fixture tests of that file did not change.

## Open finding: harmonic verdict does not freeze at entry

Series `abcd-breakc-h4-01`, Gartley. With rule C (valid first) the search shows a buy (X 1.32721, entry candle 705, valid at 705). At candle 709 the first H4 close below X (1.32608) makes GAR-18 met, so the verdict becomes invalid with an entered trade. Without C the search shows an invalid sell. A9.2 caused the new candidate: its C is at 0.72801 of AB, which was above the old 0.728 limit (GAR-08 unmet on `main`, met now). On `main` both modes show the same sell, so the test did not see it.

This is a separate defect class that exists on `main`: a harmonic verdict is not frozen at entry (GAR-18 with a close after the entry, GAR-10 with zones that change later). AB=CD freezes its verdict at the entry candle (1130-A1.1). Fix in a separate plan. `valid-first` pins the output of this one case (candles 709 to 718); the test breaks when the output changes, also after a fix. `features.yaml` FRM-07 has `bekannter_fehler`.
