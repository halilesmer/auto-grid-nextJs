# Target arrow for an open trend-continuation (TDF) trade (FRM-71, 1213-A1.3)

## Decision

- While a TDF trade is open, an arrow goes from the LOW to the target at the last candle. A badge shows the pips that remain to the target. Halil approved the design on 2026-12-14.
- The arrow replaces the dashed measure line from the LOW (the 4th anchor of `Z-TDF-03`). While the formation is forming, and after the trade ends, the measure line stays (1213-A1.3.2).
- The colour is gray by default; the existing `arrowColor` setting can change it to the trade side (1213-A1.3.1). No new setting.

## Facts for later work

- `openTargetOf` in `lib/formation/drawingLayout.ts` is the only test for "TDF trade open". The arrow (`dArrow.ts`) and the removed measure line use it.
- TDF has no point D. Do not use `c.points.D` to find an open TDF trade.
- Assumption (not in the design): if the user hides the distance arrow, the ring and the badge are hidden too, and the measure line does not come back. If the pips text setting is off, there is no badge.
- A change of `drawingLayout.ts` or `dArrow.ts` needs no new rule version: these files are not in `RULE_FILES`.

## Screenshots (mock worker)

![Open flag trade](images/2026-12-14-tdf-goal-flag.png)
![Open bowl trade](images/2026-12-14-tdf-goal-bowl.png)

- The price axis reaches the target only after the user chose the formation (1206-A16 C). Before that, a far target and the arrow head can be outside the view.

## Review fix: camera image

- The formation arrow layer is a second SVG (`formation-d-badges`). `captureChart` took only the drawing SVG. Because the arrow replaces a line of the drawing, the camera image lost the target.
- `captureChart` now also takes the group with `data-goal`. It removes `foreignObject` from the copy (a `foreignObject` can lock the canvas).
- Other formation arrows are still not in the camera image. This is the old behaviour.

## Scan list (SYS-22)

`formation-tdf-goal.spec.ts` waits for the formation search, so it is in `SCAN_LIGHT_SPECS`. Measured on the Mac with one worker: `data-scan-ms` 111 and 132.
