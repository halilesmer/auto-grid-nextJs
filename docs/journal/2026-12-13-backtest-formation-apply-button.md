---
date: 2026-12-13
author: Claude
type: decision
status: done
features: [BKT-39, BKT-37, BKT-35]
areas: [frontend]
---

# Formation backtest filters apply with a button

## Request

Decisions 1213-A1.2 to A1.4. The filters of the Formasyon tab apply with "Uygula". A live progress shows the scan. The filters stay saved for the user.

## Changes

| Item | Change |
|---|---|
| 1213-A1.2 | Trend rule, symbol, formation, time frame and date are a draft. "Uygula" applies them. The account applies at once. |
| 1213-A1.2.2 | The page shows the saved results and starts no scan. |
| 1213-A1.3 | The progress bar has a spinner. The strip "not scanned yet" is removed. |
| 1213-A1.4.1/2 | Applied filters are stored per account in the user preference `bt_formation_filters`. |
| 1213-A1.4.3 | "Uygula" scans only the missing part. |

## Why

`backwardPlan` counts a symbol as done when its history reaches the range start (proved by a test). The forward part was not in the plan: a forward sync ran on page load. `applyPlan` adds it.

## Decisions

| Decision | Reason |
|---|---|
| The forward part is stale when the cursor is more than 1 hour behind the end of the range. | New candles are a missing part. A shorter limit would scan again after each click. |
| A module memory keeps the symbols of the last run for 1 hour. | When the market is closed, the cursor does not move. Without it, each click would start a run. A reload can run one time more. |
| A new "Uygula" with the same scan selection keeps the running scan. | Only formation or time frame changed. The result filters at once. |
| A range that ends in the past is not scanned forward again. | Open trades of that range can stay open until a range that reaches today is applied. |
