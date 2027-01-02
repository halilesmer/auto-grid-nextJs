---
date: 2027-01-02
author: Claude
type: feature
status: done
features: [UI-45, UI-40, UI-22]
areas: [frontend, tests]
---

# The alarm bell moves into the right rail of /chart

## Request

The project owner: put the notification bell on the right, above "Favourites". The settings open as a big window, as today. A clicked notification opens as a thin card, and the chart moves left. Closing notifications or favourites also closes the formation card. One click on a formation line opens the card, a second click closes it. A trend line does not open it. He completed the design on an Artifact before the code (0102-A1).

## Decisions

| Decision | Reason |
|---|---|
| Below 1024 px, on the account choice and on all other pages, the bell stays in the app bar. | These views have no right rail. |
| Notifications and favourites share one place. | With both and the card, a 13 inch screen leaves about 330 px for the chart. |
| Closing notifications or favourites closes the card. This replaces 1201-A1.5 and 1215-A1.1. | Request of the project owner. |
| In a past view the rail bell is disabled and the panel is hidden. | The bell was disabled there before. |
| When a double click opens the line menu, a single click waits 0.3 s. | The card moves the line. Without the wait, the second click misses it. |

## Solution

| File | Change |
|---|---|
| `frontend_nextjs/src/components/formation/AlarmRail.tsx` | Rail bell, panel "Bildirimler", settings window without tabs. |
| `frontend_nextjs/src/components/formation/FormationAlarmMenu.tsx` | State, history and settings are parts that the menu and the rail use. |
| `frontend_nextjs/src/hooks/useFormationSidebar.ts` | `notifications` state; `closeSide` also closes the card. |
| `frontend_nextjs/src/components/formation/useLineClick.ts` | Single click on a hit line. A drag of more than 4 px is not a click. |
| `frontend_nextjs/src/components/ui/dropdown-menu.tsx` | `panelLabel`: the window can have a name that differs from its button. |

## Traps

| Trap | Handling |
|---|---|
| The chart layer in `ChartPage` is at `z-70`, the rail panels at `z-60`. A window that opens from a rail panel is behind the chart. | The panel goes to `z-75` only while its window is open (`has-[[role=dialog]]`). |
| A worktree that stayed open over a dependency update fails the e2e build with `Failed to type check` on `next.config.ts`. | `npm ci` in `frontend_nextjs`. |
| The rail panel and its settings window both show the switch. Two switches with one `id` give one label both names. | `AlarmSwitch` takes an `id`; the window has its own. |
| `ChartPage` cuts what goes above its top edge. A window dragged there loses its header. | `clampOffset` has `minTop`; the rail window also stores its place under its own key (`formation-alarm-rail`). |
| A new text on `/chart` that says "click" fails `chart-phone-text-lib` (`@UI-39`), also when only the desktop rail shows it. | Add the touch wording to `i18n/messages/phoneText.ts`. A filtered `@UI-45` run does not find this. |
| Many e2e tests opened the bell on `/chart` and then a tab. | `openAlarm(page, tab)` in `e2e/fixtures/alarm.ts` works for the rail and for the app bar. |

## Verification

| Check | Result |
|---|---|
| `e2e/mocked/formation-alarm-rail.spec.ts` (`@UI-45`) before the code | 7 failed. |
| The same file after the code | 7 passed. |
| Review: duplicate switch `id`, window dragged under the app bar | One test each: failed before the fix, passed after it. |
| First `precheck.sh` | e2e 7367 of 7368 passed. The failed test was `chart-phone-text-lib` (the rail card hint had no touch wording). |
