---
date: 2026-12-06
author: Claude
type: change
status: closed
pr: []
features: [ANA-17, FRM-20, SYS-22]
areas: [frontend, tests]
---

# The price axis no longer widens when the formation search ends

## Request
Plan 1203-P1, decision 1206-A16 (B), then option C of the design page (owner, 2026-12-06): the chart tests must not wait for the formation search, and the chart must not jump when the search ends. Reason: on the CI runner the search of the TDF branch takes up to 6.6 s, and the 7 s wait for `data-scan-ms` failed.

## Diagnosis
- The tests waited for a product behavior. When the search finds a formation, `OneChart` computes `priceRange` (`drawingPriceRange`), and `ChartCore` adds it to the autoscale (`autoscaleInfoProvider`). The price axis then widens to the levels of the formation (1116-A7.1). The drawings switch ("Formasyon çizimleri") does not stop it. `chartReady` was made for this jump (journal `2026-11-16-chart-drawing-tests-scan-race`).
- Measurement (mocked build, EURUSD H1, fixed clock, the answer of the search worker delayed by 6 s, one worker, every animation frame sampled):

| Case | Axis before the end of the search | Axis 8–31 ms after the end | Visible range, chart box |
|---|---|---|---|
| H1 `last7`, drawings shown | 101.75 – 93.71 | 117.36 – 91.53 (×3.2) | unchanged |
| H1 `last7`, drawings hidden | 101.75 – 93.71 | 117.36 – 91.53 | unchanged |
| H1 `7d`, drawings shown or hidden | 101.77 – 93.67 | 117.38 – 91.48 | unchanged |
| H4 default view, shown or hidden | 101.69 – 93.68 | unchanged (the formation lies inside the candles at this clock) | unchanged |

  The chart settles by 0.6 s after the page opens (panes, then the running candle that comes with the rates, not with the search). The end of the search changes nothing else.

## Change
- `OneChart.tsx`: the axis reaches the levels of the formation only after the user chose the formation in this view (a form button, a candidate row in the card, a hit on the chart, or "show" again after "hide") and while its drawings are visible. `scaleFocus` holds the view key of that choice; a change of symbol, timeframe or range clears it. The end of the search alone does not move the axis. The widening still waits while a drawing tool is active or the main button is pressed (1116-B1).
- Opening a favorite or a history row (another symbol) does not widen the axis; the form button does. Accepted: the symbol changes in the same step, and the view key of the new product is not known before it loads.
- `useFormationScan.ts`, `OneChart.tsx`: new page attribute `data-rates-ready` (the candles of all four timeframes are loaded, also the running candle). Only tests read it.
- `e2e/fixtures/chart-ready.ts`: `chartReady` waits for `data-bars`, `data-rates-ready` and a view that holds still (visible range and pane heights equal in three samples 100 ms apart). It does not wait for `data-scan-ms` any more.
- Tests that look at the formation itself now wait for the search on their own: `chart-tool-over-formation-line.spec.ts` (two tests) and the FRM-20 test "Zug an der Preisachse" in `formation-page.spec.ts`.
- Removed waits for the end of the search, each in a test that does not look at the formation:
  - `chart-latest-bar.spec.ts` (UI-26): the drag needs the candles and a free pixel; the formation lines are hidden.
  - `chart-toolbar.spec.ts` (ANA-17 measure and zoom): the drag starts 90 px below the bar, clear of the strip "running search" and the data chip (the test checks it with `elementFromPoint`).
  - `chart-layers-menu.spec.ts` and `chart-page.spec.ts` (two waits): the card does not depend on the search (PR 767, UI-22).
  - All `chartReady` callers (fib, floating bar, magnet, drawing menu, price scale, workspace): their scale no longer changes at the end of the search.
- `chart-scan-scale-tool.spec.ts` (ANA-17): the two old tests asked for the automatic widening after the tool ended. They now assert that the axis does not move when the search ends in the middle of a gesture, and that "show the formation" widens it. New third test, red before the change (the same pixel row held 98.32 before and 106.35 after the end of the search), green after.
- `scan-heavy.ts`, `scan-heavy-lib.spec.ts`: 14 files no longer wait for the search and move from `mocked-scan` to `mocked-late` (their page still runs the heavy search). The guard spec counts only `data-scan-ms` waits now.

- CI of PR 770 failed on `chart-floating-bar.spec.ts:128` (UI-29, 375 px) in both tries: the test selects the drawing at a fixed pixel, and the strip "running search" (y 274–306 at 375 px) stays until the search ends, so it covered the click point. Reproduced locally with the search 6 s late; the drawing now sits at y 320–385 (below the strip, inside the price pane). Green with and without the delay. Before this PR `chartReady` waited for the end of the search, so the strip was gone.

## Not changed
- The wait of the formation tests (`chart-tool-over-formation-line`, `chart-dock-formation`, `chart-trend-menu`, `chart-topbar`, `chart-view-like-tradingview`, `tooltips`, `formation-*`) stays. Proposal for later, needs the owner: run them on a short fixed series (the GAR series of `chart-trend-menu.spec.ts`), so the search takes less than a second.
- `.claude/rules/tests.md` and `hooks/RULES.md` §4.17 name `chartReady` as "candles loaded, formation search finished". The text is out of date; rule files change only on the owner's request.

## Open point: a flaky test that this change did not cause
- `chart-toolbar.spec.ts:140`, "Verknüpfte Ansichten und Tabs teilen Zeichnungen; Trennen stellt privaten Bestand wieder her" (@ANA-17). It fails after the last `page.reload()`: `expect(link button).toHaveAttribute('aria-pressed', 'false')` gets `"true"` (7 s limit). The link of the drawings is still on after the reload that follows the unlink click.
- Count: 4 of 8 on the `HEAD` source of `OneChart.tsx` and `useFormationScan.ts` (project `mocked-scan`, one worker, `--repeat-each=8`); 1 of 3 on this branch (`--repeat-each=3`), and 1 of 1 in the first group run. The test does not use `chartReady`, the formation drawings or the axis. Cause not examined; not fixed here.
