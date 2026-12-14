---
date: 2026-12-14
author: Claude
type: defect
status: done
features: [BKT-39]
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
| Records | Not ended, selected product, entry before the range end, state older than one hour plus one candle. |
| Candles | From the entry candle minus `LOAD_DAYS` to now. |
| Holes | No verdict after a missing candle range. A stop in a hole must not become a target result. |
| Write | One packet per formation at the recorded start of its cursor. The cursor does not move. No worker change. |
| Repeat | A record that stays open is not computed again for one hour in the same page session. |

## Open

The date filter counts a trade by the close of its end candle (BKT-35). A trade that ends after the range end stays outside that range. Halil decides this (1213-A1.4.4.1).

## Evidence

Three new tests in `e2e/mocked/backtest-apply.spec.ts` were red before the change. The mock worker got `ratesSeriesWindowed`: fixed candle series then obey the requested window.
