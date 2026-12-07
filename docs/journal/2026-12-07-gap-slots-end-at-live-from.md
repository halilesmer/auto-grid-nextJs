---
date: 2026-12-07
author: Claude
type: fix
status: closed
pr: []
features: [FRM-31]
areas: [frontend, tests]
---

# Gap slots end at the opening time of the running candle

## Request
1207-C1.3, the open item of `2026-12-07-running-candle-before-gap-slot` (PR 776): when the stream has a live price and a gap slot comes after the opening time of the current candle, the chart does not draw the live candle. Halil: "Evet, düzelt".

## Diagnosis
- `OneChart` builds the chart data with `buildChartData(..., clipAt = now())`. A missing range that reaches into the current candle gets slots up to "now". When the range does not start on a candle boundary, a slot can come after the opening time of the current candle (H1 example: range from `latest - 3000`, slots at `latest - 3000` and `latest + 240`).
- The live price effect of `ChartCore` does not write a candle before the last point of the series (`bar.time < lastPoint.time` → return). The live candle at `latest` is before the slot at `latest + 240`, so the effect did not draw it. No error, but no live candle.
- The current candle has prices. A gap slot after its opening time is wrong in all cases.

## Change
- `frontend_nextjs/src/components/chart-page/OneChart.tsx`: `gapEnd(liveFrom, now)` = `min(now, live_from)` (or `now` without `live_from`). Both calls of `buildChartData` for the live chart (all timeframes, and the formation timeframes without the candle of the request) use it as `clipAt`. A missing range then has no slot at or after the opening time of the running candle. With `at=` (past) and in the backtest `live_from` is null: no change.

## Evidence
- New test in `e2e/mocked/chart-running-candle-gap.spec.ts` (@FRM-31): same series as the first test, the running candle of the search held back, a live price from the stream. Before the change: failed (`data-last-bar` stayed at the last closed candle). After the change: passed, together with `analysis-chart.spec.ts` (missing ranges): 10 of 10.
- The first test of the file (running candle of the search, PR 776) passes in both states.

## Open
- None from this change.
