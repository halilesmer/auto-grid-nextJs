# Target arrow for an open head-and-shoulders (OBO) trade, and zone text over point names (FRM-71, FRM-10, 1214-A2.7.1, 1214-A2.6)

## Decision

- 1214-A2.7.1 = B (Halil, 2026-12-15): while an OBO trade is open, the same target arrow as for the trend continuation (see `2026-12-14-tdf-open-target-arrow.md`) is drawn. It starts at the breakout point B (third anchor of `Z-OBO-04`, the neckline at the break candle), not at the entry price. It goes slanted and dashed to the target (`Z-OBO-05`) at the last candle. A ring and the badge "hedefe n pip" mark the target.
- While the arrow shows, the last piece of `Z-OBO-04` (vertical, B to target) is not drawn. K to neckline to B stays (the head height h).
- Settings are the same as for TDF: `arrowColor`, kind, width and visibility come from the distance arrow. If the pips text is off, there is no badge. If the distance arrow is hidden, there is no arrow, ring or badge, and the vertical piece does not come back.
- Only an open trade shows the arrow: verdict `valid`, entry present, status `open`. Forming, ended, invalid, and "no trade" candidates (`headShort` 1214-A14.2.1, `targetBehind` 1214-A2.3.1) have no arrow; their drawing is unchanged.
- New text: `formation.dArrow.tip.goalBreak.body` ("from the breakout point") in `entryLine.ts` (tr, en, de). The TDF text says "from the end of the last pullback" and stays.

## Facts for later work

- `openTargetOf` (`drawingLayout.ts`) is the only source for TDF and OBO. It returns `{ from, target, breakout }`; `from` was `low` before.
- The test "other formations with an open trade get no target arrow" in `formation-tdf-goal-lib.spec.ts` was made for OBO. It now uses `LIB`, because OBO has the arrow now. The OBO behaviour moved to `formation-obo-goal-lib.spec.ts`.
- No new rule version: `drawingLayout.ts` and `dArrow.ts` are not in `RULE_FILES`. The golden files did not change.

## Zone text over a point name (1214-A2.6, defect)

- Cause: `zoneLabelSpot` looked only at the point centres (`covers`). Point names are written 9 px above a high point or 17 px below a low point (bold). On an inverse head-and-shoulders the shoulder names are above, so the zone text "Bölge D1 / W1" could land on "RS".
- Fix: `covers` also tests the name boxes (same position rule as the zigzag). If all five old places are busy, the next places are the other zone corners, then places farther above and below the zone, step by step (16 px). No new visible item.
- Why not a final pass over all text boxes: the other texts (target, stop, entry) have their own placement (`separateLabels`, `labelFit.ts`), and a general pass would move them too. The defect is only in the zone text, so only its place search changed.
- Test: `formation-obo-goal-lib.spec.ts` checks, for 14 real candidates at 4 vertical scales, 4 bar widths and 4 positions of the last candle, that the box of the zone text meets no point name. It was red before the fix (8 of the combinations).

## Screenshots (mock worker, 1440 px wide)

![Open buy trade, dark](images/2026-12-16-obo-goal-buy-dark.png)
![Open sell trade, light](images/2026-12-16-obo-goal-sell-light.png)
