---
date: 2026-12-13
author: Claude
type: fix
status: open
pr: [822]
features: [FRM-55]
areas: [frontend, tests, docs]
---

# The "Geçmiş" window was not visible with the chart in full screen (1213-A19.1)

## Defect
- With the chart in full screen, the button "Geçmiş" in Favorites opened the window, but the user could not see it.

## Cause
- `OneChart.tsx` mounted `FormationHistoryWindow` outside `ChartPage`.
- In full screen, `Modal` moves a window into the full-screen element only when the place where the window is mounted is inside that element. If not, the window goes to `document.body`, which the browser does not show in full screen.
- E1 of 1208-A7 had the same defect (`2026-12-13-formation-rules-help-window-e1.md`).

## Fix
- The window is now mounted in the `floating` slot of `ChartPage`, next to the rules window. Without full screen, it goes to `document.body` as before.

## Verification
- New test in `formation-history-ui.spec.ts` (FRM-55): in full screen, the window is inside the full-screen element, the close button and a row accept a click, and the focus returns to "Geçmiş".
- Before the fix the test failed (`Expected: true, Received: false`); after the fix all 13 tests of the file passed.
- Screenshots use the mock worker; the account selector shows "E2E Demo", so there is no account number to cover.

| Light | Dark |
|---|---|
| ![light](images/2026-12-13-formation-history-fullscreen-light.png) | ![dark](images/2026-12-13-formation-history-fullscreen-dark.png) |

## Open points
- [ ] Eye check on the real app (13 to 26 inch).
