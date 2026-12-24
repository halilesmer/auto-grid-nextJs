---
date: 2026-12-24
author: Claude
type: decision
status: open
pr: []
features: [UI-39]
areas: [frontend]
---

# Phone chart: touch, crosshair, price row (1224-A18.3)

## Request
Third step of the plan 1224-A18 (see `2026-12-24-mobile-chart-frame.md`). A finger must have the functions of the mouse: right click, double click and crosshair.

## Decisions
| Code | Topic | Decision |
|---|---|---|
| 1224-A1.1 | Date in the price row | No. The date stays on the time axis. The row has only the four values. |
| 1224-A1.2 | Indicator names | They move down by the height of the row while the crosshair is open. |
| 1224-A1.3 | One tap on a formation line | It highlights the drawing, as on the web page. No card opens. |
| 1224-A1.4 | Long press on a row of the product list | It opens the alarm menu of the product. |

## Rules
| Touch | Result |
|---|---|
| Press 240 ms | Crosshair opens. It stays when the finger goes up. |
| Press 500 ms | Menu of the right click. The crosshair closes. No menu (setting): the crosshair stays. |
| Second tap in 350 ms on the same element | Double click. |
| Path of more than 10 px, second finger, cancel | No menu, no crosshair, no tap. |
| Drag while the crosshair is open | Moves the crosshair by the same path. The chart does not move. |
| Short tap while the crosshair is open | Closes only the crosshair. |
| Tool active | The touch goes to the tool. No menu, no crosshair. |

## Solution
| File | Change |
|---|---|
| `lib/chart-workspace/phoneTouch.ts` | The rules as a state machine without DOM. |
| `chart-workspace/usePhoneTouch.ts` | One controller on the chart. It finds the element below the finger and sends the events of the mouse (`contextmenu`, `dblclick`, mouse moves). The menus stay the same components. |
| `chart-page/phone/PhoneTouchLayer.tsx` | Price row and the price label on the axis. |
| `lib/formation/lineHit.ts` | Nearest formation line. Moved from `FormationLayer.tsx`. |
| `hooks/useLongPress.ts` | Long press on a row of a list. |

## Why
- The drawing library acts on `pointerdown`. A long press beside a selected drawing cleared the selection. The controller holds `pointerdown` and sends it again only for a tap, or for a drag of a selected drawing.
- The hit areas of the formation lines (14 px) took the touch away from the chart. With a coarse pointer in the phone layout they let it through, and the controller measures the distance itself. A mouse keeps the old behaviour.
- The chart library follows the finger only in the pane where the touch started. After the crosshair opens, the controller moves it with mouse events, so it can go into the RSI pane.
- iPhones send no `contextmenu`. Android sends one of its own. The controller ignores the one of the browser during a touch and 700 ms after it, thus there is one menu only.
