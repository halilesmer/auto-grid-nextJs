---
date: 2026-12-24
author: Claude
type: fix
status: done
pr: [912]
features: [ANA-17, BKT-07]
areas: [frontend]
---

# A drawing with a point right of the latest candle disappeared

## Problem
On each chart and at each width, a drawing with a point in the empty space right of the latest candle disappeared at once. It was saved, but the chart and the list of the drawings did not show it. It came back only when the candles reached its last point.

## Root cause
`ReplayDrawingVisibility` hides drawings with a point after `until`, so that a replay does not show the future. `ChartWorkspace` gave it the same `until` as the indicators. This value always exists: without a past moment it is the end of the latest candle (or the clock). Thus the mask was also active on the live chart, where there is no future to hide. The defect exists since the mask was added.

## Solution
| Part | Change |
|---|---|
| `ChartWorkspace`, `ChartCore` | New prop `pastUntil`: the moment that the chart shows when it shows the past, or `null` (live). The mask and the list of the drawings use only this value. `until` stays for the indicators. |
| `/chart` | `pastUntil` = the moment of "Stand" (`at=`). |
| Backtest | `pastUntil` = the replay cursor. Without a replay it is `null`. |
| `replayDrawings.ts` | A drawing that the user makes or moves in the past view stays visible there (`keep`, `movedIds`). Before, it disappeared, too. |

## Rule
- Live: a drawing is never hidden because of its time.
- Past view and replay: saved drawings that end after the shown moment stay hidden.
- A drawing that the user makes in the past view stays visible until the page loads again. After that, it is a saved drawing and the mask hides it in the past view. The live chart always shows it.

## Verification
- Failing test first: the three tests of `chart-drawing-future.spec.ts` failed before the fix for the described reason. The backtest test failed when the backtest used the end of the last candle again.
- After the fix: `chart-drawing-future`, `backtest-replay` and `chart-indicators` pass.
- Screenshot of `/chart` H1 and M15: the line goes into the empty space and stays after the change of the timeframe.

## For the next tests
- The magnet is on (weak) by default and moves the points to candle prices. Turn it off when a test clicks on the line again.
- The backtest chart has no empty space right of the last candle. Pull the candles to the left first.
