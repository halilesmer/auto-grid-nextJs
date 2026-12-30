---
date: 2026-12-30
author: Claude
type: fix
status: open
pr: [980]
features: [ANA-24, FRM-47, FRM-49, FRM-27, FRM-52, FRM-53, FRM-85, FRM-86]
areas: [frontend, tests]
---

# Right-click tests wait until the chart takes clicks

## Request
Find the cause of a new flaky e2e test and repair it without more retries or longer time limits. The test is `chart-indicator-menu.spec.ts` "Auf leerer Chart-Fläche …" (ANA-24). It failed one time in the CI run of PR 973 and passed on the retry: the menu `symbol-alarm-menu` did not open in 7 s. This entry follows `2026-12-29-flaky-e2e-tests`.

## Cause
The chart workspace is `inert` until the first view is in place (`interactionReady` in `ChartWorkspace.tsx`). A click in this time goes to the box behind the chart, and no menu opens. The test waited only for the RSI value, and this value comes earlier.

This is a defect of the test. The page blocks the pointer on purpose while it places the chart.

| Claim | State | Evidence |
|---|---|---|
| A click can go to a chart that is not ready, and then no menu opens | Proved | CPU 6 times slower, code of PR 973: in 1 of 12 complete attempts the right click went to `free-chart-panel`. The canvas took clicks 0.5 s later. No menu opened |
| The time between the RSI value and the ready chart also exists on `main` before PR 973 | Proved | Commit `0f8793b6`, 36 page loads: 213 to 330 ms at normal speed, 306 to 688 ms with a CPU that is 4 or 6 times slower |
| The test also fails on `main` before PR 973 | Expected, not proved | No click was lost there (see Verification). PR 973 did not change the test, the menu or the chart components |
| This cause made the CI run fail | Expected, not proved | The CI run kept no trace and no screenshot |

## Solution
| File | Change |
|---|---|
| `e2e/fixtures/chart-ready.ts` | New `chartInteractive(page)`: waits until the workspace is not `inert`. `chartReady` calls it before it measures the view |
| `chart-indicator-menu.spec.ts` | `chartReady` after each page load |
| `formation-line-menu.spec.ts`, `formation-entry-ui.spec.ts` | `chartInteractive` after each page load. `data-scan-ms` can be there before the chart takes clicks |
| `e2e/fixtures/chart-alarm.ts` | `chartInteractive` before the search for a free point |

The checks, the time limits and the number of retries did not change. The product code did not change.

## Verification
| Run | Result |
|---|---|
| `chart-indicator-menu`, `formation-line-menu`, `formation-entry-ui` and the FRM-27 tests, 10 repeats, `scripts/features/run.sh e2e` | 600 passed, 0 failed |
| `formation-alarm-matrix` (it uses `chart-alarm.ts`), 10 repeats | 220 passed, 0 failed |
| `scripts/features/precheck.sh` | worker 2482 passed; e2e 7316 passed, 0 flaky, 0 failed |
| First measurement on `0f8793b6`, CPU 6 times slower | 24 of 24 menus opened. This does not answer the question: the probe asked the page two more questions before the click, and the chart was ready in each attempt |
| The same probe with the repair | 24 of 24 menus opened. For the same reason, this does not prove the repair |
| Second measurement on `0f8793b6`: right click directly after the RSI value | 18 of 18 menus opened. The time gap was there in each load, but each click arrived after its end |
| The same measurement, but the click waits for the ready chart | 18 of 18 menus opened |

Thus the repair follows from the code and from the one lost click. No measurement shows a failure rate before and after the repair.

## Open points
- [ ] If `symbol-alarm-menu` does not open again in CI, there is a second cause. Then start with the element that got the click.

## Lessons
- Before a click on the chart, wait for `chartInteractive` or `chartReady`. A value in the legend does not show that the chart takes clicks.
- A probe must first show the failure on the old code. If it does not, its green result with the repair proves nothing.
