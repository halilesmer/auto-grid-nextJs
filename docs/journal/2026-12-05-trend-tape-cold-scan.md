---
date: 2026-12-05
author: Claude
type: fix
status: open
pr: [761]
features: [FRM-58, FRM-56, FRM-18, FRM-08]
areas: [frontend, tests]
---

# Formation scan: one trend run per series

## Request
Plan 1203-P1 connects five formations to the shared trade core. OBO, LIB, CDT and 2618 are merged. The TDF branch is ready, but its cold scan on the M15 mock page took about 28 times the cost before OBO. The coordinator ordered a separate PR (1205-A2). It must decrease the cold cost structurally. Conditions: no result changes, and a browser M15 cold scan of less than 2 s for the branch with TDF.

## Cause
- Symptom: one cold scan of the M15 mock page made 196 390 trend steps on main and 7 599 240 on the TDF branch.
- How it was found: a V8 sample profile, then a stack sample of each `TrendRun` constructor.
- The first estimate was wrong. The context does not compute the indicators again for each close. `FormationContext` computes RSI, wave, ATR and the range flags once for each series. `view(tf, t)` cuts the front part.
- Root cause: trend runs started again at candle 0.
  - Rule B (1122-A3.2) builds an environment at the close of each earlier entry. It asks these closes backwards.
  - `formationTrendDir(view, upTo)` built the full trend for each call. Its memo is for each view object, and each environment has new view objects. Each build also computed the EWO waves again (the `sma` cost in the profile).
  - TDF calls `formationTrendDir` from `measureBase` through `trendDirUpTo` (`f2618.ts`). Count: 10 806 full builds in one cold scan.
  - `prefixTrend` kept at most four paused runs for each series. A candle count before all of them opened a new run at candle 0. Count: about 130 new runs on main, 225 with TDF.

## Solution
| File | Change |
|---|---|
| `trd.ts` | New `TrendTape`: one `TrendRun` over the full series. It keeps a frame of the model after each candle. `snapshot(n)` and `dirAt(n)` answer each candle count in each order. A frame copies a list only when the step changed it. |
| `trdFormation.ts` | `seriesTape(full)` keeps one tape for each full series (`WeakMap`). `notePrefix(view, full)` records that a view is the front part of a series. `formationTrendDir` reads the direction from the tape for such a view. Other views use the old path. |
| `reasons.ts` | `prefixTrend` takes the snapshot from the tape, also for the full length. The four paused runs are removed. |
| `context.ts` | `view()` and the constructor call `notePrefix`. |
| `formation-trend-tape-lib.spec.ts` | New test FRM-58: work counters and equality with a new build. |
| `formation-trend-run-lib.spec.ts` | New test: each frame equals `buildTrend`, for each fixture, each trend rule and each candle count, asked in mixed order. |

A step changes the model lists only in these ways (read from `TrendRun.step`):
- Candidates, pivots and spans change when a fractal finishes. Then `cands` grows.
- Pivots and spans also change at a trend change. Then `changes` grows.
- `impulseBars` changes only by append.

## Why
The result does not change, for these reasons:
- At candle k the run reads only candles up to k (ATR, fractals that finish with k, EWO of the rule). Thus the state after n candles is the state of `buildTrend` over n candles. `prefixTrend` and `trendDirAt` already used this invariant.
- A step does not change an entry of an earlier candle. `setDrawn` and the trend change put a copy. Thus the entries that frames share stay correct.
- A snapshot gives new arrays, as `TrendRun.snapshot` did.
- Label, candles, wave and settings are the same as in `formationTrend`. W1 uses the label D1.

Rejected alternatives:
- Fewer rule B searches. On TDF almost each candle of the window has an entry. The searches are really necessary; fewer searches need a rule change.
- Shared view objects for the same candle count. This gives fewer allocations. But about 50 caches use view or candle-array objects as keys. Each one must be checked first.
- No ledger notes in page contexts. Only `history.ts` reads the ledger (about 8 % of the TDF cost). But tests read the ledger of contexts that are not isolated, so this changes an API.

## Verification
- Red test first: `formation-trend-tape-lib.spec.ts` failed on main.
  - Cold scan: 196 390 steps (limit 8 × 5063 loaded candles = 40 504).
  - Backward direction requests on H1: 71 484 steps (limit 2 × 1381).
  - Backward environment trends on M15: 45 646 steps (limit 2 × 1394).
  - On this branch all three pass. The cold scan makes 15 846 steps.
- Golden (`--workers=1`, `KEY_MAX=75000`, `EVALUATED_MAX=6000`, no `GOLDEN_UPDATE`): 118 passed before and after the rebase on `359fece6`. All hashes of all formations are the same.
- All `formation-*-lib` tests with the oracle in `formation-history-lib.spec.ts`, `trend-long-leg-lib`, `analysis-trend-lib`, `chart-trend-hit-lib`: 2878 passed.
- `formation-trend-run-lib.spec.ts` with the new tape test: 333 passed (with `formation-trend-tape-lib.spec.ts`).
- `RULE_VERSION` does not change. The commit has `Rule-Version: unchanged <FORM>` for 11 formations. Their `RULE_FILES` contain `trd.ts`, `trdFormation.ts` and `reasons.ts`. `context.ts` is in no list.

### Cost (Node)
Tool as in `2026-12-04-trade-core-speed.md`: four pages (three real page times and the M15 mock page), `DEFAULT_TREND_SETTINGS`, 2 warm-up runs, best of 3. The four trees ran one after the other in 3 rounds. The table shows the sum of the per-page minimum.
- Cold: memo of earlier closes cleared.
- Next candle: the candle before was scanned.
- Same data: second scan of the same data.
- Branch + TDF: TDF work in progress (`4c2b5f8c` of `claude/tdf-trade-status-9003d6`) applied on this branch in a temporary worktree. Not pushed.

| Tree | Cold | Next candle | Same data | Cold M15 page |
|---|---|---|---|---|
| Before OBO (`e5c8ef9d`) | 900 ms | 858 ms | 719 ms | 228 ms |
| main (`cf6dac23`) | 2548 ms | 1013 ms | 939 ms | 701 ms |
| This branch | 2213 ms | 902 ms | 869 ms | 585 ms |
| This branch + TDF | 9858 ms | 1889 ms | 1821 ms | 2468 ms |

Before this change the TDF branch took 25 220 to 28 396 ms cold (same tool).

### Cost (browser)
M15 mock page (`/chart?…&tf=M15`, fixed clock 2026-12-04 12:21 UTC). Production build of each tree. `data-scan-ms` of the first scan (a new page has an empty memo). 2 Playwright workers, 6 runs.

| Tree | `data-scan-ms` |
|---|---|
| main | 1146–1230 ms |
| This branch | 1026–1186 ms |
| This branch + TDF | 3546–3861 ms |

The TDF condition (browser M15 cold scan less than 2 s) is not met with this PR alone.

### Memory (Node, heap after `gc()`)
Heap growth after a cold scan. Three runs each, same result ±1 MB.

| Tree | M15 page, context alive | 4 pages, contexts alive | After release |
|---|---|---|---|
| main | 104–105 MB | 457–463 MB | 0 ± 4 MB |
| This branch | 108–109 MB | 477–479 MB | 0 ± 2 MB |
| This branch + TDF | 239–243 MB | 1021 MB | 0 ± 3 MB |

- The tape adds about 4 MB per page (4 %).
- Lifetime: the tape and the view → series link are in `WeakMap`s. No module-level object holds them strongly. A tape is freed with its context.
- Limit: a view keeps its full series and tape alive while the view is reachable. A hit in the UI can keep its environment (and thus the series) through the candidate caches of the formations. This was not measured in the browser.
- Limit: the candidate list is copied at each candle where a fractal finishes. Memory grows with about the square of the candle count. This is acceptable for `LOAD_DAYS` (at most about 1400 candles per time frame), not for much longer series.

### What remains of the TDF cold cost
V8 sample profile of one cold scan of the M15 page, branch + TDF, self time (about 2.5 s with the profiler):
- TDF code (`tdfChecks.ts`, `tdfForms.ts`, `tdf.ts`): about 1.04 s (42 %). The largest function is `lightOf` (187 443 calls), then `measure`, `judge`, `baseKey`, `measureBase`.
- Shared selection and ledger (`tradeSelect.ts`, `shownTrade.ts`, `tradeStatus.ts`): about 0.65 s. This cost grows with the number of earlier candidates that the formation returns. TDF: 561 219 in one scan. OBO, LIB, CDT and 2618 together on main: 184 842.
- Garbage collection: about 0.25 s.

## Open points
- [ ] TDF branch: decrease the earlier candidates or their cost (`lightOf`). Then rebase on this PR and measure again (tools in the shared notes, `1205-A2-olcum/`).
- [ ] `trendDirAt.ts` (LIB, CDT, 2618) and its copy in `oboChecks.ts` keep their own run per series. The tape gives the same direction. They can be removed in P1.16. The OBO copy needs a new OBO rule version or an unchanged line.
- [ ] `formationTrend(view, upTo)` (used by `enc.ts`) still builds from candle 0. It can also read the tape.
- `cdtBase.ts` copies three helpers from `cdt.ts` to keep eight rule versions. They are not trend runs. The tape does not make them unnecessary.

## Lessons
- Profile first, then estimate. The estimate "indicators for each close" pointed at the wrong code. A stack sample of the constructor found the real caller in one run.
- A memo keyed by an object that each environment makes again does not work. Key a cache by the series and the candle count.
- In browser measurement specs, ask for the `worker` fixture. Without it the mock worker does not answer and `data-scan-ms` stays empty.
