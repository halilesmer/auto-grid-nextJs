---
date: 2026-12-15
author: Claude
type: feature
status: open
pr: []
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
- **Other labels.** `separateLabels` gives the pill a list of obstacles (fixed texts, badges, level label). `placeTag` moves the pill away from the line in 12 px steps. If that side has no room, it uses the other side. The pill never covers the line. The same function places the pill while it is dragged.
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
- Reserve for "Giriş" only in the open state and only above the line: the text is drawn above the line at the right end; waiting states write their level label at the left end.

## Verification

- `formation-entry-tag-lib.spec.ts` (new, pure functions, 8 tests): default place on real Butterfly candles, open Gartley trade with room for "Giriş", no link at B first and without a drawn line, drag limits, sloped line, obstacles, line outside the chart. Passed.
- Related lib tests (D arrow, entry settings, entry level, point arrow, TDF goal arrow): 112 passed.
- `formation-entry-ui.spec.ts`: on the page, pill height, distance to the price axis, 10 px to the line, drag −200 px with the link, → and Shift+←, double click still opens the menu.
- tsc and eslint: no errors.

## Open points

- [ ] Halil checks the pill on the live chart (open trade, waiting, B first).

## Lessons

- Before you start a helper server on a port, check that the port is free (`lsof -iTCP:<port> -sTCP:LISTEN`). A `python3 -m http.server` on a busy port fails without a message, and the tests then use the other process.
