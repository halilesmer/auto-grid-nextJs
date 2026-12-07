---
date: 2026-12-07
author: Claude
type: fix
status: closed
pr: []
features: [FRM-31]
areas: [frontend, tests]
---

# The running candle does not crash the chart when a gap slot comes after it

## Request
1207-C1: Halil sent a runtime error of `/chart`: "Cannot update oldest data, last time=[object Object], new time=[object Object]" in `writeLastBar` (`ChartCore.tsx`), called from the effect of the running candle. The page showed "This page couldn't load".

## Diagnosis
- lightweight-charts 5.2.1 (`DataLayer.updateSeriesData`) compares the time of `update()` with the last row of the series. Whitespace rows (the gap slots of a missing range) are included in this row (`_setRowsToSeries` stores the time of the last row of all rows).
- The effect of the running candle of the formation search compared the candle only with the last closed candle (`data.bars.at(-1)`), not with the last point of the series. The effect of the live price has a guard against the last point; the effect of the running candle did not have it.
- On a formation timeframe, `OneChart` removes the candle of the request (`live_from`) from the series but keeps all missing ranges. `buildChartData` cuts a missing range at "now" and puts its slots at equal distances. When the range does not start on a candle boundary, a slot can come after the opening time of the running candle. Example on H1: range from `latest - 3000` to now (`latest + 3480`), two slots at `latest - 3000` and `latest + 240`. Then `update(latest)` throws.
- A second possible cause with the same error: the stream writes a live candle of the next period, then the stream stops (`live` = null) while the running candle of the search is still in the previous period. Not reproduced.

## Change
- `frontend_nextjs/src/components/analysis/chart/ChartCore.tsx`: a ref `seriesEnd` holds the time of the last row of the candle series (gap slots included). `setData` and `writeLastBar` update it. Before `update()`, `writeLastBar` compares the candle with this time. If the last row is later, it sets the series again with the points before the candle, then writes the candle. Both causes above use this path. The guard of the live price effect did not change.

## Evidence
- New test `e2e/mocked/chart-running-candle-gap.spec.ts` (@FRM-31, H1, fixed clock 12:58 UTC, missing range from `latest - 3000`). Before the change: failed; the page showed "This page couldn't load", and the trace has "Cannot update oldest data". After the change: passed.
- `tsc --noEmit` and `eslint` on the changed files: no errors.
- The new spec waits for the end of the formation search, so it is in `SCAN_LIGHT_SPECS` (`e2e/fixtures/scan-heavy.ts`, SYS-22). Measurement: `data-scan-ms` 868, 793 and 737 ms (Mac, one worker, 3 repeats). The heavy list has 2.3–5.8 s.
- Precheck: catalog, worker, lint and tsc passed. e2e: 5718 passed, 2 flaky, 5 failed. One failure was the missing SYS-22 entry above (fixed). The other four (`chart-card-scan.spec.ts:24` 2×, `account-media.spec.ts:94` and `:131`) passed alone: 24 of 24 with `--repeat-each=3`, together with the new spec. They failed under the load of the full run (1.2 h).

## Open
- When the stream has a live price and a gap slot comes after the live candle, the live price effect does not draw the live candle (its guard returns). This is older behavior and was not changed here. Cutting the missing ranges at `live_from` in `OneChart` would remove these slots.
- The second cause (live candle of the next period, then the stream stops) has no test.
