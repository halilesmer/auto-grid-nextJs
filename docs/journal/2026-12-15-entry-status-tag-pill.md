---
date: 2026-12-15
author: Claude
type: feature
status: open
pr: [847]
features: [FRM-49]
areas: [frontend, tests]
---

# 1215-A6: status tag is a pill beside the line

## Request

The status tag of the entry line ("▲ AL girişi / açık · −59,2 pip") sat at the right edge, next to the price axis, on the text "Giriş". Halil asked for a tag that is farther from the edge, like the badge "Crab ✓", that can be moved left and right, and that keeps the entry line visible. He chose option C of five design Artifacts (1215-A5), with two changes: a thin dashed link to the line (as in option B), then half the gap (20 px → 10 px). He approved the design on 2026-12-15.

## Solution

- **Shape.** One line, 24 px high, fully rounded: direction (bold, side color) and state (muted) side by side, centred in the pill. Before: two lines, 36 px.
- **Default place.** Right edge 10 px right of the last candle, 10 px from the line, on the side the price comes from. The gap holds over the full width of the pill, also on a sloped neckline or flag line (`lineYAt`).
- **Link.** A dashed vertical line with a dot joins the pill to its line. There is no link when no line is drawn: "önce B kırılmalı" (no line at B), "Giriş çizgisi yalnız işlem açılınca" while waiting, entry line hidden.
- **Move.** The pill moves horizontally only: drag (from 4 px) or ← → (10 px, Shift 40 px). The link follows. The shift is kept per symbol, formation and time frame while the chart is open, as for the badges. The pill stays in the chart and the link stays on the line. Above the line of an open trade, the pill stops 10 px before the text "Giriş" at the right end.
- **Other labels.** `separateLabels` places the level label ("Giriş · D = XA 1,272") first, so it stays near its line. Then it gives the pill a list of obstacles: fixed texts, badges, and the level label at its drawn place. `placeTag` moves the pill away from the line in 12 px steps (gap 10 + 12k px). If that side has no room, it uses the other side. The pill never covers the line. The same function places the pill while it is dragged.
- **Texts.** New hint `formation.dArrow.tag.move.hint` (tr/en/de) in the tooltip and the aria label. The setting "Çizginin ucunda etiket" is now "Çizgiye bağlı etiket" (en "Label tied to the line", de "Schild an der Linie"). Its hint names the link and the move.

| File | Change |
|---|---|
| `src/lib/formation/dArrow.ts` | Model `EntryTag`: `line`, `maxX2`, `leader`, `avoid` replace `y` and `dy`; default place at the last candle; start of the open-trade entry line |
| `src/lib/formation/labelFit.ts` | `placeTag`, `lineYAt`, `TAG_H`, `TAG_GAP`; `separateLabels` gives the obstacles |
| `src/components/formation/FormationLayer.tsx` | Pill, link with dot, drag, arrow keys, double click and context menu on the pill |
| `src/i18n/messages/hints.ts`, `entryLine.ts` | Move hint; setting name and hint |

## Why

- The vertical place is not fixed in the redraw. `placeTag` runs in the render with the obstacles from `separateLabels`, so a dragged pill also avoids a badge. A redraw for each pointer move would recalculate all layouts.
- The link may leave the centre of the pill: it stays in the straight part of the pill and on the line. A short open-trade line (entry a few candles back) otherwise gets a dot beside the line.
- Level label before the pill: the level label has no link to its line. When it moves, the reader cannot see which line it names. The pill has a link, so a few pixels more distance do no harm. In the first version the pill was placed first. On a narrow formation (X near the last candle, the start of the line) the level label then moved 56 px away from its line. The pill also avoided the old place of the level label, not its drawn place.
- Reserve for "Giriş" only in the open state and only above the line: the text is drawn above the line at the right end; waiting states write their level label at the left end.

## Verification

- `formation-entry-tag-lib.spec.ts` (new, pure functions, 9 tests): default place on real Butterfly candles, open Gartley trade with room for "Giriş", no link at B first and without a drawn line, drag limits, sloped line, obstacles, level label before the pill, line outside the chart. With the D arrow and entry level lib tests: 26 passed.
- `formation-entry-ui.spec.ts`: on the page, pill height, distance to the price axis, gap 10 + 12k px, no other text under the pill, drag with the pointer 40 px down (the pill moves horizontally only), ← → and Shift, left limit where the link is above the start of the line, double click still opens the menu.
- First `precheck.sh` (before the rebase on v0.7.885): `PRECHECK FEHLER in 5728s · katalog ok worker ok lint ok tsc ok e2e FEHLER · e2e ran=6419 passed=6415 failed=1 flaky=3`. The failed test was the new page test (gap 22 px, not 10 px, see Lessons). The 3 flaky tests (ANA-25 trend menu, FRM-65 rule storage, ANA-27 older candles) passed on the retry; the diff does not touch them.
- tsc and eslint: no errors.

## Open points

- [ ] Halil checks the pill on the live chart (open trade, waiting, B first).
- [x] A narrow formation on the screen (X near the last candle): the pill stands 22 or 34 px from the line, because the level label at the start of the line is in the way. The 1280 px e2e view shows this case. Done in 1216-A2.1 (`2026-12-16-entry-tag-narrow-formation.md`).

## Lessons

- A page test that expects one exact gap fails when other labels are near. The e2e view is 1280 px wide, so formations are narrow and labels crowd. Test the rule (gap 10 + 12k, no text under the pill), and test exact values in the lib tests.
- Run tsc after a rebase before you start Playwright. On main, `hit` of `FormationLayer` became nullable (PR 845). The Playwright web server then showed only "Failed to type check", without the error.

- Before you start a helper server on a port, check that the port is free (`lsof -iTCP:<port> -sTCP:LISTEN`). A `python3 -m http.server` on a busy port fails without a message, and the tests then use the other process.
