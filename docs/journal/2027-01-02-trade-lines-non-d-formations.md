---
date: 2027-01-02
author: Claude
type: fix
status: open
pr: [992]
features: [FRM-99, FRM-97, FRM-98]
areas: [frontend, tests]
---

# Entry, stop and target lines for the formations that do not end at D (0102-A3.1)

## Request

Halil asked why an open Trend continuation trade showed the names Giriş and Stop at the price axis but no line. He approved look A of the design draft on 2027-01-02: each line starts at the entry candle.

## Cause

`layoutDrawings` drew the lines of a trade only for formations that end at D (D arrow design, 1201-A1). The other five formations (CDT, Libra, head and shoulders, Trend continuation, 2618) had a text or nothing. The axis label is a price line with `lineVisible: false` (1230-A1.1). So the chips "Stop çizgisi" and "Hedef çizgileri" of the line picker had nothing to switch.

## Solution

| Code | Change |
|---|---|
| 0102-A3.1 | `tradeLines` in `drawingLayout.ts`: entry, stop and targets from `trade.status.entryTime` to the left edge of the own name label (`axisEnds`, set in `FormationLayer.tsx`, because the names have different widths). The prices come from `tradeAxisLevels`, as for the axis labels. |
| 0102-A3.1 | For a formation without a stop drawing (Trend continuation), a moved stop (after TP1) is now the price of the axis label and of the line (`status.stopNow`). Before, the axis kept the first stop. A formation with a stop drawing keeps the label at the price of its line. |
| 0102-A3.1 | `fibLevelPrice` moved to `axisLevels.ts`, so that the two files do not import each other. |

## Why

| Decision | Reason |
|---|---|
| The lines are made in the layout, not in the detection files. | The candidates, the golden files and the rule versions do not change. |
| A line needs an opened trade (`trade.status`). | A blocked or a waiting formation has no entry candle. While it waits, the D arrow draws the entry line. |

## Open points

- [ ] 0102-A3.2: the fill between entry, stop and target is still only for the formations that end at D. Halil decides.
- [ ] "Beklenen kırılmaya giden yol": no example of a Trend continuation draws it. Not examined.
- [ ] CDT: the target of the drawing `Z-CDT-05` follows the current fractal N, the target of the trade is fixed at the touch. If N moves after the target, the axis can show two targets. Seen in the code by the review, not reproduced. This behaviour is older than this change.
- [ ] Gartley, Butterfly, Crab, Cypher (and Bat, if the stop moved at TP1 and not by Engulf): the stop drawing and the axis label stay at the first stop after TP1. `status.stopNow` is then the entry. Seen in the code, not reproduced. This behaviour is older than this change.
- [ ] Visual check by Halil with live data.
