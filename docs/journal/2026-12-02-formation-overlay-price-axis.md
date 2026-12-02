---
date: 2026-12-02
author: Claude
type: fix
status: done
pr: [718]
features: [FRM-20]
areas: [frontend]
---

# Formation drawings follow the price axis (1202-A2)

## Request
Halil (2026-12-02, screenshot): "yüksekliği ayarlayınca formasyon çizgileri yer değiştirmiyor". After a drag on the price axis, the candles and the trend path got the new scale, but the formation points X–D, the ratio lines, the D level and the zone stayed at the old pixels.

## Cause
`FormationLayer.tsx` draws the formation as an SVG overlay. It drew again only when the time axis moved (`subscribeVisibleLogicalRangeChange`), when the size changed (`subscribeSizeChange`, `ResizeObserver`), and when the running candle or the appearance changed. lightweight-charts 5.2.1 has no event for a change of the price axis (`IPriceScaleApi` has only get and set). A drag on the axis or a vertical drag of the candles changed none of these, so the overlay kept the old coordinates until something else drew it again. The trend path is a series primitive, so the library drew it again by itself.

## Solution
`FormationLayer.tsx` attaches an empty series primitive (`scaleWatch`) to the candle series. Before a repaint, the library calls `updateAllViews` of each series primitive. The price axis drag (`_internal_scalePriceTo`) and the vertical drag (`_internal_scrollPriceTo`) both call `updateAllSources`, which reaches the series primitives (checked in `lightweight-charts.development.mjs`). `updateAllViews` reads the pixel of two fixed prices (last close and last close × 1.01). When one changed (range, mode or height), it runs `redraw` in the next frame. When nothing changed, React does not render. The primitive is detached on dispose.

## Test
`formation-page.spec.ts` (@FRM-20): "Zug an der Preisachse: die Punkte der Formation folgen sofort den Kerzen". It drags the right price axis by 120 px, waits two frames and measures `cy` of the formation points. Then it forces a redraw (cursor option) and compares. Red before the fix: the points moved 0 px (expected > 10). Green after the fix.

The existing UI-30 tests did not find the defect: their `refresh` step changes the cursor option, and that change draws the overlay again.
