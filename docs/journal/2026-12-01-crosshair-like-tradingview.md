---
date: 2026-12-01
author: Claude
type: decision
status: open
features: [UI-30]
areas: [frontend]
---

# Crosshair like TradingView, price label always visible

## Request
Halil: the lines that follow the mouse should look like TradingView, and the price label on the right axis must never disappear. It disappeared when the pointer was over a drawing tool or a formation.

## Cause
Formations and some drawings sit in an SVG layer over the chart. When the pointer enters that layer, lightweight-charts gets a "mouse leave" on the pane and clears the crosshair (`_internal_mouseLeaveEvent` calls `clearCurrentPosition`). The axis label goes with it.

## Solution
- `runtime.ts`: `keepCrosshairOverOverlays` (started in `createChartBinding`) listens to `pointermove` on the window. When the target is inside the chart host but is not a canvas and not a control (button, input, menu, dialog), it sets the crosshair with `setCrosshairPosition` from the pointer position. When the pointer leaves, it clears only a crosshair that it set itself. Touch and drag (buttons pressed) are skipped. No time under the pointer (right of the last bar): no change.
- Style: "dashed" now means `LineStyle.LargeDashed` for the crosshair (`crosshairLineStyle`), width 1. Default colour `#9598a1`, label background `#4c525e` (`chartTheme.ts`). User colour and style settings still win.

## Open
- Eye check by Halil on /chart (formation, drawing, light and dark theme).
- No tagged test yet: the pointer logic needs a real canvas and SVG hit test; a mocked e2e should be added.
