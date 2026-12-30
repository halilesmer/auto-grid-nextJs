---
date: 2026-12-30
author: Claude
type: feature
status: open
pr: [986]
features: [FRM-97, FRM-98, UI-43, FRM-87, ANA-28]
areas: [frontend, tests]
---

# Formation lines: choose each line, names on the price axis, movable menu (1230-A1)

## Request

Halil asked for three things on 2026-12-30. The names Stop, Giriş and Hedef must be at the same height as their price on the axis. The user must be able to remove each other line of a formation. The menu of a line must be movable. He approved the design draft on the same day.

## Solution

| Code | Change |
|---|---|
| 1230-A1.1 | The name is the `title` of the price line of the chart library. The library draws the name and the price with one coordinate, so they move together when labels push each other. |
| 1230-A1.2 | New list `lib/formation/lineList.ts`: each drawn line of the eleven formations, its group and its keys. `layoutDrawings` removes hidden keys before it merges and separates texts. |
| 1230-A1.3 | `ContextMenu` has the prop `handle`: a title row that stays at the top and moves the menu. |
| 1230-A1.4 | The countdown box asks for a place just below the price label and has no fixed coordinate. The library then moves the other labels past it. |

## Why

| Decision | Reason |
|---|---|
| The names are coloured tags at the axis (look B of the draft). | Halil accepted the draft that showed them. |
| The hidden lines are in the user preference `formation_style`, field `hidden`, for each formation. | The worker stores this preference as one object. No worker change is necessary. The Telegram picture gets the same object. |
| The entry label stays on the axis when the entry line is off. | Stop and target already did this (1223-A1). The draft shows the same behavior for the three names. |
| When a hidden role gets one line back, the other lines of this role stay off, in each formation. | The user asked for one line only. |
| Targets that the chart draws before the entry (reversal candle) and target 3 of an AB=CD with divergence are on the axis too. | A name leaves its line only when the axis has its price. Without them these lines had no name. |
| The count of visible lines (for example 1/2) shows only when a part of the lines is off (1230-A2.1, Halil 2026-12-30). | When all lines are on or all are off, the count adds nothing to the check mark. |

## Cause of a related defect

When a role was hidden, its texts stayed on the chart without a line. The texts now have the role of their line and go with it.

## Lessons

- A price axis view with `fixedCoordinate` is not part of the label alignment of lightweight-charts. Other labels can then be below it.
- lightweight-charts keeps the aligned place of a primitive label only while `priceAxisViews()` returns the same array. Return a new array only in `updateAllViews()`.
- A new drawing in a `*Checks.ts` file needs a row in `lineList.ts`. `formation-lines-lib.spec.ts` fails without it.

## Open points

- [ ] Visual check by Halil with live data.
