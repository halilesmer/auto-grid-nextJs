---
date: 2026-12-24
author: Claude
type: decision
status: open
pr: [915]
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
| Finger on a selected drawing | It drags the drawing, also after a rest. No crosshair. After 500 ms the menu. |
| Tool active | The touch goes to the tool. No menu, no crosshair. |

## Solution
| File | Change |
|---|---|
| `lib/chart-workspace/phoneTouch.ts` | The rules as a state machine without DOM. |
| `chart-workspace/usePhoneTouch.ts` | One controller on the chart. It finds the element below the finger and sends the events of the mouse (`contextmenu`, `dblclick`, mouse moves). The menus stay the same components. |
| `chart-page/phone/PhoneTouchLayer.tsx` | Price row and the price label on the axis. |
| `lib/formation/lineHit.ts` | Nearest formation line. Moved from `FormationLayer.tsx`. |
| `hooks/useLongPress.ts` | Long press on a row of a list: product list and favorites in the card. |
| `chart-page/phone/PhoneParts.tsx` | The notices button and list move below the price row. |

## Why
- The drawing library acts on `pointerdown`. A long press beside a selected drawing cleared the selection. The controller holds `pointerdown` and sends it again only for a tap, or for a drag of a selected drawing.
- The hit areas of the formation lines (14 px) took the touch away from the chart. With a coarse pointer in the phone layout they let it through, and the controller measures the distance itself. A mouse keeps the old behaviour.
- The chart library follows the finger only in the pane where the touch started. After the crosshair opens, the controller moves it with mouse events, so it can go into the RSI pane.
- iPhones send no `contextmenu`. Android sends one of its own. The controller ignores the one of the browser during a touch and 700 ms after it, thus there is one menu only.
- A hidden press must still reach the document: cards that close on a press beside them (`FormationStrip`, `FormationAsOf`) listen there. The controller sends the hidden `pointerdown` again on the frame of the chart.

## Findings of the review
| Finding | Correction | Test |
|---|---|---|
| `touches` counts all fingers on the screen. A thumb on a button beside the chart blocked long press, double tap and crosshair. After an early lift a menu opened without a finger. | Only fingers on the chart count. | yes |
| The hidden `pointerdown` did not close the open card "Tablo". | See above. | yes |
| Lines of formations that the eye adds are not clickable with the mouse, but a long press opened their menu. | They do not count. | yes |
| Lines that the edge of the price pane cuts off counted below it. | They do not count there. | no |
| `watchPointerPressed` did not see the finger, thus the scale could change during a touch. | It reads the press at the window. | desktop only |
| Two fingers on the product list opened the alarm menu. | A second finger stops the long press. | yes |
| No test did a zoom with two fingers while the crosshair was open. | The code was correct. The test does it now. | yes |
| One tap on the D ring and one on the D card counted as a double tap. | The two taps must have the same element. | no |
| A finger that rested on a selected drawing and then moved dragged the crosshair, not the drawing. | No crosshair opens on a selected drawing (in the area of a Fibonacci it does). | yes |
| A pen on an Android phone had neither the menus of the browser nor those of the controller. | On Android a pen counts as a finger. | no |
| A swipe on the sheet immediately after a tap on the D card opened the line menu. | More than 10 px or 500 ms is not a second tap. | yes |
| A long press on the description of a product did nothing. | On the phone the full entry counts. | yes |
| A cancelled second tap on a sheet above the D card stayed stored. | `touchcancel` clears it. | no |

## With the bottom sheets (PR 914) and the slanted arrows (PR 913)
| Measured with touch events | Result |
|---|---|
| Long press where the new sheet lies below the finger, four screen sizes, also with the `contextmenu` of the browser | One menu, it opens once. The lift presses no row and does not close it. |
| Long press on the chart while a menu, the card, the app menu or the notices are open | The touch closes the panel. After 500 ms the menu opens once. |
| Double tap on the D card, the sheet of the first tap covers the card | The second tap counts for the card: the line menu opens, no trade is marked. |
| Arrow head at the target (head and shoulders), way to "D?", distance arrow | The menu of the line opens. |

- The old D card test skipped its first half: the card of a waiting formation is not clickable. It now uses a Gartley with an open trade.
- Mutation check: without the block of the browser's own `contextmenu`, and without the rule for the covered D card, a test fails.

## Lessons
- Chromium on macOS sends its own `contextmenu` on a long press, Chromium on Linux (CI) does not. A test that needs this event must send it itself (first CI run of PR 915 was red).
- A condition `if (clickable)` in a test hides that the test measures nothing. Assert the condition.
- `Input.dispatchTouchEvent` of type `touchEnd`: the points in the list are the ones that go up. An empty list lifts all.
- Chromium sends no `touchmove` for the first 15 px. Tests move 20 px or more.
- On a busy computer a hold of 330 ms in a test becomes more than 500 ms. Tests wait for the row or the menu, and the browser measures the times (`recordTimes`). Send a touch and its first move together.
- Do not put a copy of a build into the worktree root: Tailwind reads all files that git does not ignore, and the CSS breaks.
- `chart-trend-menu.spec.ts`, "Bei aktivem Zeichenwerkzeug öffnet kein Menü", also fails on the code before this change when the computer is busy (3 of 8; 12 of 12 pass on a quiet computer, before and after this change). This change does not correct it.

## Open
- A pen on an Android phone: not tested, the browser of the tests cannot send it.
- Real iPhone and Android: not tested. WebKit was not measured. The manual checks are in the catalog (UI-39).
