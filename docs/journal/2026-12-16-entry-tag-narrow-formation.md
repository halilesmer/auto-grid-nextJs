---
date: 2026-12-16
author: Claude
type: fix
status: open
pr: [855]
features: [FRM-49]
areas: [frontend, tests]
---

# 1216-A2.1: status tag keeps 10 px on a narrow formation

## Request

Halil looked at the status tag (PR 847, 1215-A6) on the live chart: on a narrow formation the pill was too far from the line. The cause was known from PR 847 (open point "narrow formation"): when X is near the last candle, the level label "Giriş · D = XA 1,272" at the start of the line is at the 10 px place of the pill. The pill then moved away in 12 px steps, to 22 or 34 px. Halil chose option A of three design options (Artifact "Giriş etiketi · dar formasyon", 2026-12-16): the pill moves left, the level label moves right of the link.

## Solution

- **When.** `separateLabels` first places the level label and the pill as before. If the pill is not at 10 px and the level label is at the 10 px place of the pill (narrow formation), it tries option A.
- **Option A.** The pill moves left until its link is at the start of the line (the link is at the right end of the straight part of the pill). The level label starts 4 px right of the pill, on its line (also on a sloped line: `lineYAt`). If another text is there, the label moves in 14 px steps, as before. The default place of the pill (`tag.x2`) is this place, so a drag starts from it; the left drag limit is the same place.
- **Fall back.** If the level label does not fit between the pill and the end of the line, or it touches another fixed text or badge, or the pill is not free at 10 px there, the rule of PR 847 stays: 10 + 12k px.
- **Measured width.** When the status tag is drawn, the widths of the level label (weight 600) and of the pips label of the distance arrow (weight 700) come from the browser (`measureText`, 11 px, font of the overlay) through a new optional argument of `separateLabels`. The estimate `CHAR_PX` (6.4 px per character) is intentionally large: "Giriş · D = XA 1,272" is 95 px on the page, the estimate is 128 px. With the estimate, the label did not fit right of the pill in the 1280 px e2e view, and option A would almost never apply. The lib tests keep the estimate. The label may end up to 4 px after the end of the line (the drawing area ends 6 px after it).
- **Round ends.** `placeTag` tests obstacles against a pill with round ends (`pillOverlaps`, radius h/2), not against its rectangle. A text diagonally at a corner of the pill is not an obstacle.
- **Other changes.** `placeTag` returns `steps` (12 px steps from the line; null when no place is free). The model `level` has `labelDx` (horizontal shift of the label). The label text has the test id `formation-d-level-label`.

| File | Change |
|---|---|
| `src/lib/formation/labelFit.ts` | Option A in `separateLabels`, `textW` argument, `steps` and round ends (`pillOverlaps`) in `placeTag` |
| `src/lib/formation/dArrow.ts` | `labelDx` in the model `level` |
| `src/components/formation/FormationLayer.tsx` | Label at `x1 + 6 + labelDx`; `textWidthOf` measures the level and pips labels |

## Why

- Only when the level label is in the way: other obstacles (a badge, the distance arrow label) also block the 10 px place. If option A applied to them, the pill would jump to X, which on a wide formation is far from the last candle.
- The level label moves, not the pill alone: the link must stay on the line, so the right 16 px of the pill are above the start of the line. The label starts at the same place, 6 px after the start of the line.
- The test for "the level label is in the way" uses the pill without obstacles: in the e2e fixture the distance arrow label "12,3 pip" also blocks the 10 px place at the last candle. A test "only the level label blocks" did not apply there.
- Round ends: in the e2e view the pips label "12,3 pip" is on the line, 2 px right of the pill at the left place and 1 px above its bottom edge. As a rectangle, the pill touched it; the real round corner is 4 px away. With the rectangle, option A did not apply.

## Verification

- `formation-entry-tag-lib.spec.ts`: the old narrow test is now two tests: option A (pill at 10 px, link at the start of the line, label 4 px right of the pill on its line, left limit, 12 px step when the pill is dragged over the label) and the fall back (no room right of the pill: 10 + 12k). With the D arrow and entry level lib tests: 27 passed.
- `formation-entry-ui.spec.ts` (9 passed, `--workers=1`): narrow formation in the 1280 px view: pill exactly 10 px from the line, link at the right end of the straight part above the start of the line, level label right of the pill and at most one 14 px step from its line, no other text under the pill; ← at the default place does not move the pill; → over the label: one or more 12 px steps; Shift+→, drag with the pointer 40 px down (horizontal only), drag back to the default place: 10 px again.
- CI of PR 855 (Linux) failed in this test: the pill was 34 px from the line (fall back). Cause: on Linux the level label is wider. In the CI screenshot it is about 104 px, on the Mac 95 px. In the 1280 px view the entry line is only 118 px long, so on the Mac the label fit right of the pill with 5 px to spare, and on Linux it did not fit. The code did what it must do (fall back); the fixture was too tight. Fix: the test now zooms in with the mouse wheel at the right end of the line (lightweight-charts keeps the bar under the pointer in place, X moves left) until the line is at least 150 px long. The formation stays narrow (the level label stays at the 10 px place of the pill), and the label fits on both systems with about 28 px to spare. The expected 10 px did not change.

## Open points

- [ ] Halil checks the narrow formation on the live chart.
- [ ] Long languages and other systems: when the label does not fit right of the pill, the pill stays at 22 or 34 px. On Windows and Linux the label can be wider than on the Mac (CI Linux: about 104 px instead of 95 px), so option A applies there less often.

## Lessons

- An estimate that is safe for overlaps (large) is not safe for a fit test: for "does it fit", measure.
- A page test that checks "it fits" must not depend on a few pixels: text width is different on the Mac and on Linux (CI). Give the fixture a clear margin (here: zoom), or the test is green on the Mac and red in CI.
