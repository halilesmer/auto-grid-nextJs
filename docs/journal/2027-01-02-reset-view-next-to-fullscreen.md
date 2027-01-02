---
date: 2027-01-02
author: Claude
type: feature
status: done
pr: [989]
features: [UI-16, FRM-45]
areas: [frontend, tests]
---

# Reset view button moves next to full screen

## Request

The project owner: remove "reset view" from its place in the `/chart` toolbar and put it directly left of the full screen button. He approved a design before the code (0102-A1).

## Solution

| File | Change |
|---|---|
| `frontend_nextjs/src/components/chart-workspace/ChartWorkspace.tsx` | The button moved from the group "Görünüm" (view) to the group "Pencere" (window), between chart settings and full screen. |
| `frontend_nextjs/src/components/chart-workspace/dock/DockSurface.tsx`, `frontend_nextjs/src/components/analysis/chart/ChartCore.tsx` | Comments only. |
| `frontend_nextjs/e2e/mocked/chart-toolbar-groups.spec.ts` | Order of the buttons on H1 and M5. |
| `frontend_nextjs/e2e/mocked/backtest-replay.spec.ts` | The backtest chart has one reset view button. |

## Verification

| Check | Result |
|---|---|
| New tests before the change (`@UI-16`, H1 and M5) | Failed: the window group had no reset view button. |
| `precheck.sh` (2027-01-02) | Catalog, lint, tsc and all mocked e2e tests passed (7357 of 7357). One worker test failed on the old base; it depended on the time and `main` already had its fix. |
| Screenshots of a test build (H4, M5) | The order is chart settings, reset view, full screen. |
| Live app | Not verified. |

## Facts that are not visible in the code alone

- The window group is also drawn in the plain toolbar of the backtest chart. That chart already has the button below the chart, so the moved button needs `overlayLayout`.
- The view group now holds only the formation drawings toggle. On a timeframe without formations (for example M5) the group does not appear.
- In a narrow row the button can now go into the arrow menu of the window group, after full screen. As the first item of the view group it always stayed in the row.
- The phone layout did not change: there the order is reset view, settings, full screen.
