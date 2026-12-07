---
date: 2026-12-07
author: Claude
type: fix
status: open
pr: [774]
features: [FRM-61, FRM-62, FRM-58]
areas: [frontend, tests]
---

# Formations: one source for the copied parts, and the reversal search reads each candle once

## Request
Plan 1203-P1, step P1.16, and decision 1204-A1.2 (Halil, 2026-12-04): after TDF, one speed PR for the five formations (OBO, LIB, CDT, 2618, TDF), together with the clean-up of the copies. Target: the total page time again below 2 × the tree before OBO (`e5c8ef9d`). No result changes: the golden of all formations stays equal. If the target is not met but the gain is real, open the PR and give the numbers.

## Copies (why they existed)
A change of a file in `RULE_FILES` (`ruleVersion.ts`) raised the rule version of each formation that lists the file. To keep versions, the five formation PRs copied functions instead of changing shared files. Since PR 764 the hook compares the golden of each formation (`formation-form-golden.json`). A change without other output needs no version. The copies were:
- `trendDirAt.ts` (LIB, CDT, 2618) and a second copy in `oboChecks.ts`: one `TrendRun` for each series. Since PR 761, `formationTrendDir` reads the same direction from `TrendTape` (one run for each series of the context).
- `f2618Base.ts` `startAt`: a copy of `startOf` in `f2618.ts` with the pivots as argument.
- `cdtBase.ts` `extremeAfter`, `correctionLow`, `impulseStart`: copies of the private functions in `cdt.ts`.
- `f2618Base.ts` `cdtFormStates`: a copy of CDT-01 to CDT-06 in `evaluate` of `cdtChecks.ts`.
- `f2618Base.ts` `pivotsAt` and the filter in `cdtBase.ts` `pairsAt`: the same filter on the spans.
- `cdt.ts` `selectBases`: the original of `pairsOf` + `firstBaseOf`. No caller was left.

## Solution
| File | Change |
|---|---|
| `trendDirAt.ts` | Removed. LIB, CDT, 2618 and OBO call `formationTrendDir`. Removed from the four `RULE_FILES` lists. |
| `oboChecks.ts` | The copy of `trendDirAt` is removed; OBO-01 reads `formationTrendDir`. |
| `f2618.ts` | `startAt(pivots, …)` is the one source; `startOf` calls it with the pivots of the environment. |
| `f2618Base.ts` | `startAt`, `pivotsAt` and `cdtFormStates` removed; it imports `startAt` from `f2618.ts`. |
| `cdt.ts` | `extremeAfter`, `correctionLow`, `impulseStart` are exported; the unused `selectBases` is removed. |
| `cdtBase.ts` | Imports the three functions from `cdt.ts`. `pivotsAt` lives here; `pairsAt = pairsOf(pivotsAt(…))`. New `cdtFormStates` (CDT-01 to CDT-06, depth of CDT-04, `cdtCore`) for CDT and 2618. |
| `cdtChecks.ts` | `evaluate` reads CDT-01 to CDT-06, CDT-12 and CDT-15 from `cdtFormStates`. |
| `f2618Checks.ts` | `cdtFormStates(…).states`; 2618-06 reads `formationTrendDir`; the loop over earlier bases builds the key of a pair once (before: a new string for each I). |
| `libChecks.ts` | LIB reads `formationTrendDir` (one import and one line; see "For P1.15"). |
| `reversal.ts` | The engulf candles are kept for each series of the context and side (FRM-62, see below). |
| `trdFormation.ts` | New `seriesOf(view)`: the whole series of a view (`notePrefix`). |
| `formation-copies-lib.spec.ts` | New test FRM-61: the old copies (frozen in the test) and the one source give the same result for each input. |
| `formation-reversal-memo-lib.spec.ts` | New test FRM-62: work counter and equivalence. |
| `formation-trend-tape-lib.spec.ts` | FRM-58 limit 8 × → 2 × loaded candles. |

## Speed: cause
- How it was found: a V8 sample profile of one cold scan of the M15 mock page (`DEFAULT_TREND_SETTINGS`, `ZZ_COLD=1`), with line ticks mapped through the source maps of the Playwright transform, and temporary counters.
- CDT: the confirmation candle (CDT-13, `confirmGeometry`) calls `reversalCandlesAt` for each H2 of each base and each earlier close of rule B. Each call walked the candles from candle 0 (`time < from: continue`) and checked each candle after the point with `engulfAt`. In one cold scan: 2 514 873 checked candles (≈ 497 × the loaded candles), about 110 ms in the profile (`confirmGeometry`).
- An engulf does not depend on the point. It depends only on its own candles (`engulfAt` reads k − 2 to k) and on the volume flag up to there (`wideRange` is causal). Only the place (band around the point, zones) and the volume strength depend on the call.
- Trend: the copies of `trendDirAt` ran their own `TrendRun` next to the `TrendTape` of the context: 15 846 trend steps in the cold scan (≈ 3.1 × the loaded candles), now 5 398 (≈ 1.07 ×).
- 2618: in the loop over earlier bases (`collect`), two template strings for each I (`covered`, `got`) took about 30 ms in the profile (466 791 H2 steps, 41 591 lookups in one cold scan).

## Speed: solution
- `reversal.ts`: `engulfsOf(view, side)` keeps the engulf list of the whole series (`seriesOf`). A view that is a front part of the series (its last candle is the same object) reads the entries before its length; a longer view checks only the new candles. `scanReversals` (with and without zones, first or all) walks the engulfs from the first one at or after the point (binary search) and checks place and volume strength as before. A view that is not a reported front part checks each candle as before. Switch `reversalMemo.on` for the equivalence test.
- 2618: the key of a pair once for each pair; `covered` and `got` are maps of numbers for each pair.

## Why the result does not change
- Trend direction: `formationTrendDir` for a view of a context reads `seriesTape(full).dirAt(upTo + 1)`; FRM-58 already shows that this equals `buildTrend` over the same candles. `formation-copies-lib.spec.ts` compares the old `trendDirAt` with `formationTrendDir` at each candle of about 60 views for each fixture (and at the length: the fallback of the old copy).
- The other copies: the same test compares the frozen old functions with the one source for each fixture, two trend settings and about 60 closes backwards (rule B order): extreme, correction low, impulse start, pairs at earlier candles, CDT-01 to CDT-06 with depth, start of the impulse with the pivots of the environment and of earlier candles.
- Reversal: a front part of the series has the same candle objects and the same volume flags at each index (`FormationContext.view` slices the series and its indicators), so `engulfAt` gives the same engulf. The order of the hits (time frames in the order of `scans`, then time) stays. The list of a view stops at its length.

Rejected or not done:
- Cypher reads the Libra a second time for CYP-10 (`librasOf`, about 70 ms). A shared result must keep the recorded verdict of the shown trade for each call; that needs its own equivalence test and changes `libChecks.ts`, which P1.15 changes next.
- 2618 `evaluate` of today's pairs in each rule B search: the drawings feed `settle` (verdict), so they cannot be skipped.
- TDF: the remaining cost is spread (index build, light candidates of running trades); no single part with a safe short cut.
- The large remaining cost is rule B itself (one full search at each earlier entry close: 1727 searches in one cold scan of the M15 page). A forward pass over the series is a design change, not part of this step.

## Verification
- Red tests first (counter in the main tree `2bf8ba93`, same definition): FRM-62 cold scan read 2 514 873 candles (limit 3 × 5063 loaded); FRM-58 15 846 trend steps (limit 2 × 5063). On this branch: 9 802 and 5 398, both passed.
- `formation-copies-lib.spec.ts`: 110 fixtures passed (10 s). Mutation check: a changed `extremeAfter` (≥ instead of >), a changed old trend direction and a changed `startAt` fail the test; changes that give the same value for all inputs (side check of `startAt` when a candle has only one pivot) do not.
- `formation-reversal-memo-lib.spec.ts`: 23 passed (cold scan of the M15 page and each fourth close of the CDT, 2618, ABCD and Libra fixtures, ascending and descending: equal to the path without memo).
- Full golden: `GOLDEN_FULL_DIR=<dir> npx playwright test formation-scan-golden-lib --workers=1` in main and this branch: 118 passed each, 826 result files each, `diff -r`: no difference. Then `GOLDEN_UPDATE=1 KEY_MAX=75000 EVALUATED_MAX=6000` on this branch: 118 passed, `formation-scan-golden.json` and `formation-form-golden.json` did not change. Done twice: on `2bf8ba93`, and after the rebase on `e8dd489e` (with PR 772).
- `rule-version-check.mjs --base origin/main`: exit 0 (the golden of each formation is equal, no new rule version).
- `scripts/features/precheck.sh`: catalog, worker, lint, tsc ok; e2e 5712 passed, 0 failed, 1 flaky (UI-21 `modal-backdrop.spec.ts`, not related). The first run found the deleted `trendDirAt.ts` in the code list of FRM-54; fixed.
- All `formation-*-lib` tests with the history oracle: 3129 passed (19.3 min, 3 workers).

### Cost (Node)
Tool: `zz-cost.spec.ts` (notes of 1205), four pages (three real page times and the M15 mock page), `DEFAULT_TREND_SETTINGS`, 2 warm-up runs, best of 3. Three trees one after the other, 3 rounds, under the heavy lock. Sum of the per-page minimum (M15 page in brackets).

Load average 1.8–3.6 during the run. Main = `e8dd489e`, before OBO = `e5c8ef9d`.

| Tree | Cold | Next candle | Same data |
|---|---|---|---|
| Before OBO (`e5c8ef9d`) | 902 (233) ms | 845 (217) ms | 727 (182) ms |
| main | 3799 (970) ms = 4.21 × | 1625 (408) ms = 1.92 × | 1592 (402) ms = 2.19 × |
| This branch | 3411 (862) ms = 3.78 × | 1377 (342) ms = 1.63 × | 1348 (337) ms = 1.85 × |

Gain against main: cold −10 %, next candle −15 %, same data −15 %. A fresh process with one cold scan of the M15 page (4 rounds): before OBO 421–434 ms, main 1318–1373 ms, this branch 1163–1218 ms.

### Cost (browser)
M15 mock page, fixed clock 2026-12-04 12:21 UTC, production build of each tree, `data-scan-ms` of the first scan (fresh worker), 2 Playwright workers, 6 runs, two series (the second in reverse order).

| Tree | Series 1 | Series 2 |
|---|---|---|
| main (`e8dd489e`) | 1697–1831 ms (load 2.0) | 1819–1889 ms (load 5.8) |
| This branch | 1530–1673 ms (load 3.6) | 1503–1707 ms (load 4.4) |

The gain is about 10 %. The target (total below 2 × the tree before OBO) is met for the next candle (1.63 ×) and the same data (1.85 ×), not for the cold scan (3.78 ×). The rest of the cold cost is rule B itself (see "Rejected or not done").

## For P1.15 (Libra)
`libChecks.ts` changes in two lines only: the import `trendDirAt` → `formationTrendDir` (from `trdFormation.ts`), and `trendAtOf` calls `formationTrendDir(env.views.get(tf)!, idx)`.

## Open points
- `cdtChecks.ts` and `cdtStopException.ts` stay in the `RULE_FILES` list of 2618 although 2618 does not import them (no effect, only a hint).
- Cypher `librasOf` (see above).
