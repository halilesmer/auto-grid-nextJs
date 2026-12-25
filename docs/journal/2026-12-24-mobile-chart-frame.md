---
date: 2026-12-24
author: Claude
type: plan
status: open
pr: [911]
features: [UI-39]
areas: [frontend]
---

# Phone layout of /chart: frame and button rows (1224-A18.1)

## Request
On a phone the chart must have all functions of the web page as buttons at the top, left, right and bottom, and one button must hide them all. Halil approved design option B and the plan 1224-A18 on 2026-12-24.

## Plan 1224-A18
| Step | Content | State |
|---|---|---|
| A18.1 | Frame, button rows, orange button | this entry |
| A18.2 | Menus as sheets from the bottom | PR 914 |
| A18.3 | Touch: long press, double press, crosshair, price row | PR 915 |
| A18.4 | Bar of the selected drawing, indicator names, RSI pane | PR 916 |
| A18.5 | Comparison with the web page, tests | `2026-12-25-mobile-chart-final.md` |

## Decisions
| Topic | Decision |
|---|---|
| Hide the buttons | Only the orange button does it. A tap on the chart does not. |
| Size | The page is exactly as high as the window (`100dvh`). A side column that is too high scrolls in itself. |
| Rotation | Does not change the state of the buttons. |
| Memory | First visit: buttons shown. Then the last choice, in this browser only (`grid-robot-phone-buttons`). |
| Full screen | The button is not there when the browser has no support. The other four buttons fill the row. |
| Where | Width below 640 px, or height up to 480 px and width below 1024 px. Tablet and desktop do not change. |

## Solution
| File | Change |
|---|---|
| `hooks/usePhoneLayout.ts`, `globals.css` (`phone:`) | The one condition for the phone layout. Change the two together. |
| `chart-page/ChartPage.tsx` | Frame: top bar, left column, chart, right column, bottom bar. Gives `--stage-left`, `--stage-right`, `--stage-bottom`. |
| `chart-page/phone/PhoneFrameContext.tsx` | `useInPhoneFrame()`; `PhoneSlot` puts buttons of the workspace into a column or the bottom bar. |
| `chart-page/phone/PhoneButton.tsx` | Sizes of the design (`PHONE_BUTTON`), `PhoneButton`, `PhoneFace`. |
| `chart-page/phone/PhoneTopBar.tsx`, `PhoneParts.tsx` | Top rows, orange button, columns, notices, app menu. |
| `store/usePhoneFrameStore.ts` | Buttons shown or hidden, app menu, number of warnings. |
| Existing menus (alarm, dates, layers, trend, tools, …) | The same component draws its trigger as a phone button. The function has no second copy. |

## Why
The menus and windows are the same components as on the desktop. Only the place and the look of the trigger are different. Thus a change of a function on the desktop is also on the phone. The chart element stays mounted when the window changes between the layouts, so the view of the chart does not start again.

## Differences from the design
| Design | Page |
|---|---|
| Portrait only | In landscape two top rows and one bottom row. With the four rows of portrait the chart would be 94 px high. |
| "2 uyarı" | A note without a warning shows only an info sign. Without candles the list is open. |
| Account "Demo" | Account name with the LIVE or DEMO mark below. |
| No state of the search | The mark "new candle · old" and the number of found formations are in the formation row, which scrolls. The message at the bottom (FRM-48) would cover the buttons for 8 s, so the phone does not show it. |

## Lessons
The short form `@custom-variant x (@media A, B)` of Tailwind v4 used only `A`. The page looked correct in portrait and wrong in landscape. Use the block form with one `@media` and `@slot` for each condition.

The columns and the bottom bar are portals outside the element of the chart workspace. The workspace clears the drawing tool and the selection on each `pointerdown` outside itself. Thus each phone button cleared the selection, and "delete selected drawings" was always disabled. A part that belongs to the workspace has `data-phone-tools`. A new phone part of the workspace must have it, too.

`toBeVisible` does not see that a part is covered. The formation table opened below the top buttons, and the test was green. Measure with `elementFromPoint`.

## Verification
- Failing test first: `chart-phone-frame.spec.ts`, 15 of 16 tests failed before the code. After the code and the review: 22 passed (`scripts/features/run.sh UI-39`).
- Desktop and tablet (1440 × 900, 1024 × 768, 768 × 1024) compared with `main` by screenshot: 36 to 47 pixels are different, all in the animated goal arrow. Two shots of the same build differ by the same number.
- Phone (360 × 740, 390 × 844, 430 × 932, 844 × 390, 375 × 553) compared with the design by eye.
- Full precheck: the first run had 11 failures, all in tests that looked for the old phone layout. After the change of these tests: PRECHECK OK, 6872 e2e tests, 0 failed. One test was flaky (`backtest-exact-range.spec.ts:30`, a page that this change does not touch).

## Old tests of the phone size
The tests that measured `/chart` below 640 px or in landscape now test the same function at its new place.

| Test | Change | Reason |
|---|---|---|
| `chart-dock*.spec.ts` | Widths of 520 to 600 px are now 640 px; 812 × 375 is now 812 × 500 or 600. | There are no packages in the phone layout. |
| `chart-dock-s5`, landscape | The header limit of 66 px is now "the chart starts at 92 px or less". | The app bar of 64 px is gone. Before, the chart started at 130 px. |
| `chart-dock-s5`, limit of 30 rem | Measured with a font of 24 px. New test for the limits of 640 px and 480 px. | With 16 px the limit is below 640 px. |
| `chart-header`, account and product | The product is wider than the account. The list shows the full account name. | The approved design replaces design C of 2026-11-04. |
| `chart-topbar`, closed card | The closed card has no strip. "Kart" opens it, X closes it. | Approved design. |
| `formation-ask`, phone | Badge in the row, no message. | The message covers the bottom bar. |
| `chart-toolbar-groups`, package that does not fit | The time frame package at 1110 px with two open panels (chart 494 px), before the indicator package at 280 px. | A window of 280 px has no packages now. |
| `navigation-layout`, 375 px | The links are measured in the menu behind "Menü". | The app bar is gone on the phone. |
| `chart-toolbar`, 375 px | The column is 59 px wide, not 52 px. | The buttons have names below the icons. |
| `chart-layers`, 375 px | Limit to the bottom bar. The old measurement of the strip is now at 720 px. | The closed card has no strip. |
| `chart-fib-*`, 375 px | The test closes the open card first. | The open card lies over the bottom bar, as in the design. |
| `chart-workspace`, legend at 375 px | Measured with the buttons hidden. | With the buttons the chart is 255 px wide and the values are cut (see open points). |

## Open points
- [x] Steps A18.2 to A18.5.
- [x] A18.4: with the buttons shown, the values of the indicator names are cut (27 to 60 px at 375 px). Fixed by PR 916; `chart-phone-legend.spec.ts` at 375 × 553 passes on 2026-12-25 (no row is cut).
- [x] All widths, also before this change: a drawing with a point to the right of the latest candle disappears at once (`ReplayDrawingVisibility`, `until`). It is saved but not shown. Fixed: `2026-12-24-drawing-right-of-latest-candle.md`.
- [ ] Check on a real phone (Safari on iPhone and Chrome on Android).
