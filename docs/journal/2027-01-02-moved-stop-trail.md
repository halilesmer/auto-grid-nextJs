---
date: 2027-01-02
author: Claude
type: fix
status: open
pr: [995]
features: [FRM-87]
areas: [frontend, tests]
---

# A moved stop moves on the chart, and the old stop stays as a faded trail (0102-A4)

## Request

Open point of `2027-01-02-trade-lines-non-d-formations.md`: after target 1, the trade card says that the stop is at the entry, but the chart showed the first stop. Halil approved look B of the design draft on 2027-01-02: a moved stop with a faded trail.

## Cause

Reproduced with a failing test first (`formation-moved-stop-lib.spec.ts`). Gartley, Bat, Butterfly, Crab and Cypher make their stop drawing with the first stop, and only AB=CD (and Bat after an Engulf move) rewrote it. `tradeAxisLevels` took the price of a stop drawing before `status.stopNow`. The red fill used `trade.stop` for all six formations.

## Solution

| Code | Change |
|---|---|
| 0102-A4.1 | `tradeStatus.ts`: each move of the stop (open time of the candle, new price) is kept beside the status (`stopStepsOf`), as the run inputs are. `scanRun.ts` writes it into the field `stopSteps` for the screen. |
| 0102-A4.1 | `drawingLayout.ts` (`movedStop`, `tradeExtras`): if the stop moved, the layout draws one segment for each step. The current stop is dashed. Each earlier stop is faded and ends where the next one starts. The red area follows the same segments. There is no red area at the entry price, because there is no risk. The moved stop is painted after the entry line, because the two have the same price. |
| 0102-A4.1 | `axisLevels.ts`: for the D formations the axis label follows `status.stopNow`. |
| 0102-A4.2 | The same look for AB=CD and for the Engulf stop of the Bat. |
| Review | A blocked trade (`trade.blocked`, „İşlem yok“) keeps the first stop: the trade card does not read its status, so the drawing must not read it too. |
| Review | The moved stop at the entry price has no own click area. Without this, its 14 px hit line took the context menu of the entry line. |

## Why

| Decision | Reason |
|---|---|
| The look is made in the layout from the status, not in the six detection files. | One place for all D formations. The candidates and the golden files do not change. |
| The steps are not part of the status object that the search returns. | A new field in the status changed the hash of 60 golden files and would force new rule versions, although no rule changed. |
| The moved stop has at least the width of the entry line. | With 1 px on a 2 px entry line, the red dashes were hard to see (screenshot check). |
| Trend continuation and 2618 are not changed. | Out of scope of this task. |
| The test "the axis stays at the price of the drawn stop line" (`formation-lines-lib.spec.ts`) now expects the moved stop. | The line is now at the moved stop. The reason of the test (label and line have the same price) stays. |

## Open points

- [ ] AB=CD that the spread of the entry candle blocks: `drawingsOf` (`abcdChecks.ts`) has already used the status that is removed afterwards. If that status had moved the stop, the stop drawing and the axis stay at the moved stop, and the card shows the first stop. Seen in the code, not reproduced. This behaviour is older than this change.
- [ ] Visual check by Halil with live data.
