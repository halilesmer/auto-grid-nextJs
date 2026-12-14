---
date: 2026-12-14
author: Claude
type: defect
status: done
features: [BKT-35, BKT-39]
areas: [frontend]
---

# Formation backtest: trades without a known result stayed out of the list

## Symptom

A trade that was open at the last scan did not get its result later. The Formasyon tab shows only ended trades, thus the trade was missing from the numbers.

## Root cause

| Cause | Detail |
|---|---|
| Past date range | `applyPlan` compares the cursor with the range end only. A range that ends before the cursor started no scan. |
| Old entry candle | The forward scan loads candles from the cursor minus `LOAD_DAYS`. `rerun` needs the entry candle. For M15 the limit is 20 days. |

## Change

Decision 1213-A1.4.4, Halil: repair it. "Uygula" now runs `runOutcomeCheck` (`lib/formation/openOutcomes.ts`) after the product scan.

| Rule | Detail |
|---|---|
| Records | Not ended, selected product, entry inside the date range, state older than one hour plus one candle. |
| Candles | From the entry candle minus `LOAD_DAYS` to now. |
| Holes | No verdict after a missing candle range. A stop in a hole must not become a target result. |
| Write | One packet per formation at the recorded start of its cursor. The cursor does not move. No worker change. |
| Repeat | A record that stays open is not computed again for one hour in the same page session. |

## Date filter

Decision 1213-A1.4.4.1 = C, Halil, 2026-12-14: a trade counts in the range in which it was opened. The result can come after the range end. A trade without a result does not count. Before this change the filter used the close of the end candle (BKT-35). All views and option counts read `filterBacktestRows`.

## Open

The month columns, the equity curves and "last winner" still order by the close time. A trade that was opened in the range and ended after it shows in the later month.

## Evidence

The new tests were red before the change: five tests for the missing results in `e2e/mocked/backtest-apply.spec.ts` (two of them from the review), one for the date filter in the same file and one in `backtest-formation-filter-lib.spec.ts`. The mock worker got `ratesSeriesWindowed`: fixed candle series then obey the requested window.
