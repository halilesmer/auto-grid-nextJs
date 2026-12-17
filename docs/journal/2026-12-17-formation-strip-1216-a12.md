# 1216-A12: formation strip per product (chart card and favorites row)

Feature: FRM-76. Design approved by Halil on 2026-12-17 as an Artifact: direction "Favorites row opens" plus a button in the timeframe row (1216-A12), strip view instead of pills (1216-A12.5).

## Problem

Halil wanted to see at a glance which formation stands in which timeframe for one product. The timeframe row shows only the count per timeframe, and the favorites table shows only the product.

## Change

- `lib/formation/stripRows.ts`: pure rows (`stripRows`: one row per formation with a hit, one state per timeframe: valid, forming, watch) and `stripTotals` (watch does not count, same as the badges).
- `FormationStrip.tsx`: the four-cell rounded strip (M15 H1 H4 D1) on a CSS grid with `subgrid` (name column `max-content`, cells 54 px, height 28 px), the card with total row and legend. Line colors come from the theme variables `--success`, `--warning`, `--info` (watch is dashed), so the light theme has darker tones without extra code.
- Chart: `TimeframeSelect` got a `trailing` slot; `StripButton` (table icon + sum of the badges, orange underline when open) stands after MN. The card lives in the chart surface and stays open on a product change; the content follows the product. Data: `formedHits(scan.hits)` of the chart's own scan.
- A click on a cell closes the card and calls the same path as the formation name (1215-A1.3) with a timeframe: `setAdded([])`, `setView({ form, tf })`. No new "passive" drawing: the single-formation view already leaves the others off the chart.
- Favorites: each row has an arrow that opens the strip below the product (one row at a time). Timeframes use the favorites' own names (15m 1h 4h D). A click on a cell goes through `showFavorite` with a scope of that timeframe; a watch-only cell uses the `watch` scope. The row click (open product, toggle card, 1201-A1.2) is unchanged.

## Tests

`e2e/mocked/chart-formation-strip.spec.ts` (@FRM-76): row logic and totals, button sum = sum of the badges, cell states, close and reopen, click on a cell shows only that formation in its timeframe.

## Open

- 1216-A12.3: wording of the timeframe names in the favorites strip (15m/1h/4h/D as the favorites use, or M15/H1/H4/D1 as the chart).
- Halil's visual check, dark and light theme.
- The hover hint of a cell is only the state name, as the design says; the full sentence is the `aria-label`.

![card, dark](images/2026-12-17-formation-strip-card-dark.png)
![card, light](images/2026-12-17-formation-strip-card-light.png)
