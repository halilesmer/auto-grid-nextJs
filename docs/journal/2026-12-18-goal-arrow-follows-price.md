# Goal arrow follows the price (1218-A6)

Halil, 2026-12-18. Design: option E, "the arrow that follows the price".

## Problem

- On 2618, line `Z-2618-05` ran from K (the 0.618 touch) to the target at the last candle. It looked like the path the price took.
- The TDF and OBO goal arrows started at a structure point (LOW, B). The badge measured from the last price.

## Decisions

- 1218-A6.1 = E. While a trade is open, the arrow starts at the last candle at the price height (live price or last close, same as the badge). It ends in a ring at the target.
- 1218-A6.5: the ring stands 5 candles to the right of the last candle (`GOAL_AHEAD_BARS`). It is clamped to 8 px inside the drawing width. The badge stays inside the width.
- 1218-A6.2: the same arrow on 2618, TDF and OBO. Trade open means the old `openTargetOf` conditions (verdict `valid`, state `open`, TDF also `tp1`). On 2618 the target is `trade.tp1`.
- 1218-A6.1.1: `Z-2618-05` is removed. The vertical line before the entry and the line that grew after the trade ended go with it. The "target behind" state (1214-A2.3.2) is unchanged.
- 1218-A6.3: on 2618 the point K gets a ring and a name (`K-POINT` group) and a tooltip with title, text and "date · price". If rule 2618-10 held the entry, the text says the entry waited for the reversal candle.
- Legend: for 2618, TDF and OBO the item "Target point / last leg" is replaced by "Target arrow: from the last price to the target" (`formation.legend.goalArrow`).

## What changed

- `openTargetOf` returns only `{ target }` (no `from`, no `breakout`). `goalSpot` (`drawingLayout.ts`) gives the geometry for the arrow and for the label avoidance in `layoutDrawings`.
- `formation.dArrow.tip.goalBreak.body` is removed. `tip.goal.body` has the new text in tr/en/de. New keys `tip.k.*` and `legend.goalArrow`.
- Tests: `formation-tdf-goal-lib`, `formation-obo-goal-lib`, `formation-2618-lib` (geometry, clamp, live price, K), `formation-2618-goal` (page, tooltip with mouse and keyboard).

## Follow-up from the coordinator (1218-A6.3, 1218-A6.6)

- Coordinator confirmed the K look: the existing structure-point look, no new colour or size. K stays after the trade ended, only the goal arrow goes. The hit area is `pointer-events: none` while a tool is active or the pointer is on a drawing.
- 1218-A6.6: the label is not fixed. Key `formation.point2618.touch` gives the point name and the first word of the tooltip title (`{label} · ...`). Halil chose "Tetik" (en "Trigger", de "Auslöser"). The title is "{label} · fiyatın formasyonu tetiklediği yer" (en "where the price triggered the formation", de "wo der Kurs die Formation ausgelöst hat").
- New on 2618: the point K is drawn for the first time. Halil checks it by eye.

- 1218-A6.7: the tooltip of the point K opens after 2 s, with the mouse and with keyboard focus. If the pointer leaves earlier, it never opens. `Tooltip` has a new prop `openDelayMs` (fixed delay instead of the user preference; the timer is cleared on leave and blur). The e2e test checks: nothing at 1.5 s, nothing after an early leave, open after 2 s.
- 1218-A6.8: the pointer does not change over the point K. The hit area has `cursor: inherit`, so it takes the chart pointer (the chart host sets it from the cursor preference: crosshair, dot or arrow). The e2e test checks that the computed cursor equals the host cursor and is not `help` or `pointer`.

## Assumptions and open points

- K was never drawn on 2618 (no zigzag). Assumption: ring (r 4) and bold "K", like the zigzag points, above the point for a sell and below for a buy. Asked the coordinator.
- Keyboard focus shows the K tooltip only after a key press (`:focus-visible`, `tooltip.tsx`).
- The only real fixture with an open 2618 trade and a CRV of 1 or more is `f2618-sell-h4-03` (a sell). A buy is tested only on synthetic candles (`formation-2618-lib`).
- The ring can fall near the right price axis on a narrow chart. Not measured by eye: open for Halil.
