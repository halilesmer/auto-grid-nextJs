---
date: 2026-12-01
author: Claude
type: feature
status: open
pr: []
features: [ANA-17]
areas: [frontend, tests]
---

# Magnet: crosshair snaps to candle prices before the click

## Request
Halil, 2026-12-01: with the magnet on and a drawing tool selected, the pointer must snap to the candle prices (open, high, low, close) as in TradingView. The design went through an Artifact (two boards: a live trial and the three modes side by side). Two changes from his comments: no round marker at the snap point, and no "Yüksek" / "Düşük" label at the pointer. What remains is the crosshair that jumps to the candle, with the snapped price on the price axis.

## Cause
The magnet already existed: the toolbar button and the menu (Kapalı, Zayıf, Güçlü), and the snap in the drawing library (`lightweight-charts-drawing` 0.6.2). The library snaps at the click, and in the preview line after the first point. Before the first point `previewScene` returns nothing, and the library draws no marker at the pointer. So nothing showed where the point would land. Not checked on the live chart: the in-app browser had no account and no worker connection, so this reading comes from the library source.

## Solution
The crosshair of the chart moves to the snapped price with `chart.setCrosshairPosition` in the `crosshairMoved` event. That call sends no event, so there is no loop. The rule is the one of the library: the bar under the pointer, the nearest of its four prices in pixels; Güçlü always, Zayıf only below 50 px (`pa` in the library).

| File | Change |
|---|---|
| `frontend_nextjs/src/lib/chart-workspace/magnetCrosshair.ts` | Pure rule: `magnetPrice` (nearest of open, high, low, close; Zayıf reach 50 px), `effectiveMagnet` (Ctrl/⌘ flips the setting, Shift switches the display off), `magnetAppliesTo` (not for freehand tools and the image). |
| `frontend_nextjs/src/components/chart-workspace/useMagnetCrosshair.ts` | The hook: only with a drawing tool armed (`manager.tool()`), only in the pane of the candles. It sets the synthetic crosshair position and the attribute `data-magnet-snap` on the chart host (tests read it). It keeps the last real pointer (y and keys) and re-evaluates it at a key press (Ctrl/⌘, Shift, Esc) without a mouse move. |
| `frontend_nextjs/src/components/chart-workspace/ChartWorkspace.tsx` | Calls the hook. |
| `frontend_nextjs/e2e/mocked/chart-magnet-lib.spec.ts` | The rule, and a check that the reach equals the library constant. |
| `frontend_nextjs/e2e/mocked/chart-magnet.spec.ts` | Tool + magnet: the crosshair snaps and the click puts the drawing at the same price; magnet off or no tool: the crosshair stays free; Ctrl turns the display off without a mouse move; the brush does not snap. |

## Why
- `setCrosshairPosition` instead of the native crosshair mode `MagnetOHLC`: the native mode has no reach, so it cannot do Zayıf, and it does not know the Ctrl and Shift keys. Switching the mode at each reach crossing was rejected: one frame of delay and a full chart update at each crossing.
- A copy of the rule instead of a call into the library: the library does not export it, and it draws no pointer marker. The e2e test `chart-magnet-lib.spec.ts` reads the library constant and fails when it differs, so an upgrade of the library asks for a new comparison.
- No colour change of the price axis label: the Artifact showed a grey label for a free crosshair and an orange one for a snap. In the app the label of the free crosshair is already the primary colour (`crosshairLabel` equals `primary` in `chartTheme.ts`), so a colour change would do nothing. I first wrote it, saw it in a screenshot, and removed it. Snapping shows by the jump of the crosshair line and the price on the axis.
- The pointer position (y) and the held keys come only from events with a mouse event (`param.sourceEvent`). The chart also sends `crosshairMoved` without a mouse event (a new tick, zoom, resize: `updateCrosshair`), and then the position is the snapped pixel from our own call, not the pointer. Reading it would keep a snap after the price scale changed, and would lose a held Ctrl. Found by the `reviewer` agent, checked in the chart source (`_internal_updateCrosshair`).
- The library listens to Shift, Ctrl and Esc on `window`. The hook does the same and re-evaluates the last pointer, because the library applies a key at once, also when the mouse is still.
- Freehand tools (brush, highlighter) and the image get no display: the library never snaps them (`startFreehand`, `placementClick`), so a snapping crosshair would show a point that the stroke does not use.
- Shift switches the display off at once. The library switches the magnet off only after the first point (Shift is then the angle snap). So with Shift held before the first point, the click still snaps but the crosshair does not show it. This is a known small difference.
- Known differences that stay: (1) in the empty margin right of the last candle, the library snaps the price of the last candle at the click, and the crosshair stays free there (the chart sends no bar for that place); (2) with the cursor "dot" or "arrow" the crosshair is hidden, so the snap is not visible; (3) touch tracking mode starts from the snapped position (phone is not a target, 2026-11-23).

## Verification
- `tsc --noEmit` and `eslint` on the changed files: no errors.
- `scripts/features/run.sh e2e ANA-17`: 36 passed, among them the 10 new tests (7 on the rule, 3 on the chart).
- `scripts/features/precheck.sh` on the final code: PRECHECK OK (catalog, worker, lint, tsc, e2e: 4972 passed, 0 failed, 0 flaky).
- `reviewer` agent: no critical finding. Four findings fixed (events without a mouse event, keys at a standing pointer, freehand tools, Esc); one written down as a known difference (right margin).
- Screenshots of the chart (mocked worker, 1440 px, dark theme, a trend line tool armed, Güçlü): with the pointer far below the candles, the crosshair line and the price axis label stand at the price of a candle level (`data-magnet-snap` 96.433). With the selection tool at the same pixel the crosshair follows the pointer (84.285). Over the RSI pane below, nothing snaps (`data-magnet-snap` absent), as designed. Zayıf was checked by the unit tests only, not on the chart.

## Open points
- [ ] Halil's check by eye on the live chart (13 to 26 inch screen, light and dark theme, Zayıf and Güçlü).
- [ ] Not designed: an anchor drag of an existing drawing. The library snaps it, but the crosshair does not show it.
