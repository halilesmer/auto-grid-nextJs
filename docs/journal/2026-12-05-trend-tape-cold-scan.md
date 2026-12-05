---
date: 2026-12-05
author: Claude
type: fix
status: open
pr: []
features: [FRM-58, FRM-56, FRM-08]
areas: [frontend, tests]
---

# Formation scan: one trend run for each series (1205-A2)

## Request
Plan 1203-P1 connects five formations to the shared trade core. OBO, LIB, CDT and 2618 are merged. The TDF branch is ready, but on the M15 mock page its cold scan took about 28 times the cost before OBO. The coordinator ordered a separate PR that decreases the cold cost structurally (1205-A2). Conditions: no result changes (golden hashes of all formations stay the same, oracle tests stay green), and the browser M15 cold scan of the branch with TDF is less than 2 s.

## Root cause
The first estimate was "the environment computes the indicators again for each close". That is not correct: `FormationContext` computes RSI, wave, ATR and the range flags once for each series, and `view(tf, t)` cuts the front part. The costs `sma`, `step`, `fractalsByDone` and `wilderAtr` in the profile came from trend runs that started again at candle 0:

- Rule B (1122-A3.2) builds an environment at the close of each earlier entry, and asks these closes backwards (newest first, then the entries before it).
- `formationTrendDir(view, upTo)` (`trdFormation.ts`) built the full trend of the first `upTo + 1` candles for each call. Its memo is for each view object, and each environment has new view objects. Each build also computes the EWO waves of the long-leg rule again (the `sma` cost). TDF calls it from `measureBase` through `trendDirUpTo` (`f2618.ts`): 10 806 full builds in one cold scan of the M15 page (counted with a stack sample of each `TrendRun` constructor).
- `prefixTrend` (`reasons.ts`) kept at most four paused runs for each series. A candle count before all of them opened a new run at candle 0. With backward requests this occurred about 130 times on main (225 times with TDF) in one cold scan.
- Trend steps in one cold scan of the M15 page: main 196 390, TDF branch 7 599 240.

## Approach
`TrendTape` (`trd.ts`): one `TrendRun` over the full series that keeps the state after each candle (a frame). `snapshot(n)` and `dirAt(n)` answer each candle count in each order. A frame copies a list only when the step changed it; otherwise it shares the list of the frame before. A step changes the lists only in these ways (read from `TrendRun.step`):
- candidates, pivots and spans only when a fractal finishes (then `cands` grows);
- pivots and spans also at a trend change (then `changes` grows);
- `impulseBars` only by append.

`seriesTape(full)` (`trdFormation.ts`) keeps one tape for each full series of a context. `FormationContext.view` reports each view as the front part of its series (`notePrefix`). The full series reports itself. `formationTrendDir` reads the direction from the tape when the view is such a front part; other views (tests, views built by hand) use the old path. `prefixTrend` takes the snapshot from the tape and also serves the full length.

## Why the result does not change
- The run reads at candle k only candles up to k (ATR, fractals that finish with k, EWO of the rule). Thus the state after n candles is the state of `buildTrend` over the first n candles. `prefixTrend` and `trendDirAt` already use this invariant, and `formation-trend-run-lib.spec.ts` tests it for each fixture and each trend rule.
- A step does not change an entry of an earlier candle (`setDrawn` and the trend change put a copy). Thus shared entries in a frame stay correct after later steps.
- A snapshot gives new arrays (copies of the frame lists), as `TrendRun.snapshot` did.
- Label, candles, wave and trend settings are the same as in `formationTrend`: W1 uses the label D1, the view uses the same `trend` object as its series.

## Evidence
- Red test first: `formation-trend-tape-lib.spec.ts` (FRM-58) failed on main with 196 390 trend steps in the cold scan (limit 8 × 5063 loaded candles = 40 504), 71 484 steps for backward direction requests on H1 (limit 2 × 1381) and 45 646 steps for backward environment trends on M15 (limit 2 × 1394). On this branch all three pass; the cold scan makes 15 846 steps.
- Golden: `formation-scan-golden-lib.spec.ts` with `--workers=1`, `KEY_MAX=75000`, `EVALUATED_MAX=6000`, without `GOLDEN_UPDATE`: 118 passed. All hashes of all formations are the same.
- All `formation-*-lib` tests (with the oracle in `formation-history-lib.spec.ts`), `trend-long-leg-lib`, `analysis-trend-lib`, `chart-trend-hit-lib`: 2878 passed.
- `RULE_VERSION` does not change. The commit has `Rule-Version: unchanged <FORM>` for the 11 formations whose `RULE_FILES` contain `trd.ts`, `trdFormation.ts` and `reasons.ts`. `context.ts` is in no list.

### Cost (Node)
Same tool as in `2026-12-04-trade-core-speed.md`: four pages (three real page times and the M15 mock page), `DEFAULT_TREND_SETTINGS`, 2 warm-up runs, best of 3, four trees one after the other in 3 rounds, sum of the per-page minimum. "Cold" = memo of earlier closes cleared; "next candle" = the candle before was scanned; "same data" = the second scan of the same data. The branch with TDF is the TDF work in progress (commit `4c2b5f8c` of `claude/tdf-trade-status-9003d6`) applied on this branch in a temporary worktree; it is not pushed.

| Tree | Cold | Next candle | Same data | Cold M15 page |
|---|---|---|---|---|
| Before OBO (`e5c8ef9d`) | 900 ms | 858 ms | 719 ms | 228 ms |
| main (`cf6dac23`) | 2548 ms | 1013 ms | 939 ms | 701 ms |
| This branch | 2213 ms | 902 ms | 869 ms | 585 ms |
| This branch + TDF | 9858 ms | 1889 ms | 1821 ms | 2468 ms |

Before this change the TDF branch measured 25 220 to 28 396 ms cold (journal of the TDF branch, same tool).

### Cost (browser)
M15 mock page (`/chart?…&tf=M15`, fixed clock 2026-12-04 12:21 UTC), production build of each tree, `data-scan-ms` of the first scan (a new page has an empty memo), 2 Playwright workers, 6 runs:

| Tree | `data-scan-ms` |
|---|---|
| main | 1146–1230 ms |
| This branch | 1026–1186 ms |
| This branch + TDF | 3546–3861 ms |

The TDF condition of Halil (browser M15 cold scan less than 2 s) is not met with this PR alone.

### Memory (Node, heap after `gc()`)
Heap growth after a cold scan while the context is alive, and after the context is released (3 runs each, same result ±1 MB):

| Tree | M15 page, context alive | 4 pages, contexts alive | After release |
|---|---|---|---|
| main | 104–105 MB | 457–463 MB | 0 ± 4 MB |
| This branch | 108–109 MB | 477–479 MB | 0 ± 2 MB |
| This branch + TDF | 239–243 MB | 1021 MB | 0 ± 3 MB |

The tape adds about 4 MB per page (4 %). Lifetime: `seriesTape` keeps the tape in a `WeakMap` keyed by the full series view of the context, and `notePrefix` keeps the view → series link in a `WeakMap` keyed by the view. No module-level object holds a tape or a view strongly; a tape is freed with its context (measured: the heap goes back to the base after release).

## What remains of the TDF cold cost
V8 sample profile of one cold scan of the M15 page, branch + TDF (self time, about 2.5 s with the profiler):
- TDF code (`tdfChecks.ts`, `tdfForms.ts`, `tdf.ts`): about 1.04 s (42 %). The largest function is `lightOf` (light measurement of earlier bases, 187 443 calls), then `measure`, `judge`, `baseKey`, `measureBase`.
- Shared selection and ledger (`tradeSelect.ts`, `shownTrade.ts`, `tradeStatus.ts`): about 0.65 s. This cost grows with the number of earlier candidates that the formation returns (TDF: 561 219 in one scan; OBO, LIB, CDT and 2618 together on main: 184 842).
- Garbage collection: about 0.25 s.
- Counters: 1700 searches, 1676 of them earlier closes of rule B. On TDF almost each candle of the window has an entry, so these closes are really necessary; a lower count would need a rule change.
Thus the next large step is in the TDF branch: fewer or cheaper earlier candidates (`lightOf`).

## Rejected in this PR
- Shared view objects for the same candle count (`FormationContext.view` with a memo per time frame and candle count): fewer allocations, but about 50 caches are keyed by view or candle-array objects. All of them must be checked for data that is not a function of the candles alone. Not done here.
- No ledger notes for page contexts (only `history.ts` reads the ledger, about 8 % of the TDF cost): tests read the ledger of contexts that are not isolated, so this changes an API. Not done here.

## Open items
- `trendDirAt.ts` (LIB, CDT, 2618) and its copy in `oboChecks.ts` keep their own run for each series. The tape gives the same direction (`seriesTape(full).dirAt(idx + 1)` for a view of a context). They can be removed in P1.16; the OBO copy needs a new OBO rule version or an unchanged line.
- `cdtBase.ts` copies `correctionLow`, `extremeAfter` and `impulseStart` from `cdt.ts` (to keep the rule versions of eight formations). These are not trend runs; the tape does not make them unnecessary.
- `formationTrend(view, upTo)` (used by `enc.ts`) still builds from candle 0; it can also read the tape.
- TDF branch: rebase on this PR and measure again with the same tools (shared notes `1205-A2-olcum/`).
