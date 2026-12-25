---
date: 2026-12-25
author: Claude
type: decision
status: open
pr: [919]
features: [UI-40, FRM-27, FRM-37]
areas: [frontend]
---

# The alarm bell is in the app bar (1225-A1)

## Request
Move the alarm bell out of the chart top bar and remove the button "Koşullar" next to it.

## Decision
The project owner selected option A on 2026-12-25: the bell is in the app bar, to the left of "Haberler".

| Option | Reason for or against |
|---|---|
| **A: app bar** | The alarm runs on each page, so the bell is on each page. The bell is not visible in chart full screen. |
| B: right rail, below "Kart" | Visible in full screen, but only on the chart page. |
| C: bottom of the right rail | The status dot is easy to miss. |
| D: next to the product | Reads as an alarm for this product only. |
| E: header of the favorites panel | The bell goes away when the panel closes. |

## Solution
- `AlarmBell.tsx`: `NavAlarmBell` (app bar, from 640 px) and `PhoneAlarmBell` (phone layout of `/chart`, unchanged place).
- `useChartBellStore`: the chart page gives the bell its account, the past view and the load state. The bell stays disabled in the past view and while the account list loads, as before.
- `FormationStatusChip` is now a phone component. On the desktop, the tab "Koşullar" of the card shows the same data.
- `AlarmMatrix` (`AddPicker`): the product list in the store can belong to the previous account, because the bell is now also on pages that do not load the list. The picker uses the list only if `symbolsAccount` is the account of the alarm. If not, it loads the list again.

## Effect
On the desktop, the direction, verdict and rule counts are not visible while the card is closed.

## Verification
`e2e/mocked/alarm-bell-nav.spec.ts` (`@UI-40`): three tests failed before the change and pass after it. The phone test passed before and after. The test for the account change on `/stats` failed before the change in `AddPicker`.

Row 1 of the chart is now shorter by two controls. At 640 px and 656 px the default packages fit, so two dock tests (`chart-dock-s4` (c), `chart-dock-s5` 656 px) did not reach the overflow that they examine. Each test now has one more package in row 1. The checks for the arrow menu and the product box did not become weaker.

CI: `chart-older-heavy` (`@ANA-27`) failed two times in the first run of PR 919. The candles arrived after 1.5 s, but the chart with 100,000 candles was not ready after 7 s. The CI machine was 1.05 to 1.6 times slower than in three earlier runs. A comparison on the Mac (4x CPU throttle, 18 runs for each version) showed no slower start: 4.0 s before the change and 3.85 s after it when the machine was calm. The load of the machine changed the values more (up to 8.4 s). `openNearLeftEdge` now waits up to 30 s for the first candles. This is a wait time only.

## Open points
- [ ] Visual check by the project owner on the live page.
