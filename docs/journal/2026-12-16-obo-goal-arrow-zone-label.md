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
- Fix: `covers` also tests the name boxes (same position rule as the zigzag). If all five old places are busy, the next places are the other zone corners, then places farther above and below the zone (16 px steps, at most 5 steps, about 80 px). No new visible item.
- Why not a final pass over all text boxes: the other texts (target, stop, entry) have their own placement (`separateLabels`, `labelFit.ts`), and a general pass would move them too. The defect is only in the zone text, so only its place search changed.

## Review fix: zone text clipped at the price axis and two zone texts over each other

Found on the first screenshots (coordinator review, 2026-12-16).

- Cause: the place search had no limit at the plot edge. A start-anchored text at `x1 + 6` of the zone at the break candle (`Z-OBO-07`, at the last candle) ran past the plot width, so the price axis cut it ("Bölge H4 /"). The two zones (`Z-OBO-03`, `Z-OBO-07`) did not see each other's text, so the texts could sit on each other.
- Was it there before this PR? Yes. A script with the `main` version of `drawingLayout.ts` on the same geometries gave texts past the plot width (all eight cases printed were out of the plot, for example right edge 944 and 974 of 900). This PR did not cause it, but the first screenshots showed it.
- Fix: a place is free only if its box is inside 0 … plot width, meets no earlier zone text (at least `LABEL_GAP` = 12 px apart, because `separateLabels` pushes right-aligned texts at least that far apart), and is not on the target arrow, the ring or the badge "hedefe n pip" (the badge area is an estimate: 40 px on the badge side of the target, 160 px left of the last candle). If no place is free, the first place is pushed into the plot.
- Limit of the far places: 5 steps of 16 px (about 80 px). Far places can separate the text from its zone; the text stays readable and inside the plot. Seen on the sell screenshot: the second zone text sits about 45 px under its zone.
- Tests (`formation-obo-goal-lib.spec.ts`): 14 real candidates, 3 vertical scales (0.5, 1 and 2 px per pip), 4 bar widths (6 to 24 px) and 5 positions of the last candle. The text box is inside the plot, meets no point name and no other zone text. With the usual right margin (last candle at most 840 of 900 px) it also meets no arrow, ring or badge. It was red before the fix (11 of 14 candidates).
- Not covered: more than 6 px per bar and 0.5 px per pip is a dense chart (3 px per bar, 0.2 px per pip): there the text stays in the plot but can touch a name or the other zone text. Near the right edge (margin under 60 px) `separateLabels` can still push a text onto the arrow after the choice.

## Test candidates and the risk/reward ratio

- The first screenshots used candidates with a ratio below 1 (0.78 and 0.95). Decision 1214-A2.2.1 (parallel session) opens no trade with a ratio below 1, so such cases would have no arrow after that PR. The open-trade tests and the screenshots now use `obo-gone-h4-01` 2026-01-05T04:00 (sell, ratio 2.91) and `obo-buy-h4-01` 2025-11-18T00:00 (buy, ratio 1.21). The test checks that the ratio is at least 1.
- The test for the ended trade (`obo-sell-h4-01` 2025-11-27T08:00, ratio 0.78) only needs "no arrow", so it stays.

## Screenshots (mock worker, 1440 px wide)

![Open buy trade, dark](images/2026-12-16-obo-goal-buy-dark.png)
![Open buy trade, light](images/2026-12-16-obo-goal-buy-light.png)
![Open sell trade, dark](images/2026-12-16-obo-goal-sell-dark.png)
![Open sell trade, light](images/2026-12-16-obo-goal-sell-light.png)

- The symbol names come from the fixtures. No account number is visible.
