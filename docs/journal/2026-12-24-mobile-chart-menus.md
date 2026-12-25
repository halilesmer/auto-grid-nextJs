---
date: 2026-12-24
author: Claude
type: plan
status: open
pr: [914]
features: [UI-39]
areas: [frontend]
---

# Phone layout of /chart: menus and panels as bottom sheets (1224-A18.2)

## Request
Step A18.2 of plan 1224-A18 (see `2026-12-24-mobile-chart-frame.md`): on a phone, menus and panels open as in design B.

## Solution
| Part | Change |
|---|---|
| `ui/phone-sheet.tsx` (new) | The one sheet: classes, header with title and X, body that scrolls, `safe-area-inset-bottom`, close on a press outside, close on a width change. Active only while the phone frame is on the screen (`usePhoneFrameStore.mounted`). |
| `ui/context-menu.tsx`, `ui/dropdown-menu.tsx`, `DrawingContextMenu.tsx` | Same menu, drawn as a sheet. Portal to `body` (or the full-screen element). Rows 44 px. |
| `FloatingCard.tsx` | On the phone a sheet; the tabs scroll sideways. |
| `phone/PhoneParts.tsx` | Notices and app menu are sheets. |
| `AppNav.tsx`, `HeaderMenu.tsx`, `NewsButton.tsx`, `SettingsButton.tsx` | App menu as in `mApp`: status, pages, tools, news and settings, connection and stop. |
| `LineStyleControls.tsx`, `RowColor` | Larger colour, type and width fields in a sheet. |

## Rules of the sheets
- A menu that opens from a sheet (connection, colour) is a sheet above it. It stays in the DOM of the first sheet, so a press in it is not "outside".
- A menu in a modal window stays at its trigger, as before.
- A menu with a heading equal to its title shows the title once.
- A width change closes a menu sheet. A height change does not (address bar of the phone).

## Differences from the design
| Design | Page |
|---|---|
| Own content for each menu | The content is the content of the web menus. Only the frame, the row height and the app menu are new. |
| Warnings sheet with "Broker UTC+2" and "no open warning" | Only the notices of the page. |
| Card with fixed short content | The card is as high as its content, at most the window less 52 px. It covers the buttons behind it; close it with X or a press outside. |

## Verification
- `chart-phone-menus.spec.ts` (@UI-39) measures the sheets at 360×740, 390×844, 844×390 and 375×553.
- Phone screenshots compared with design B. Found and repaired: the side list of the chart settings ran over the footer in landscape; a tool group showed its title twice, with "▸"; "News" did not fill its column.
- `chart-phone-menus.spec.ts` is in `SCAN_LIGHT_SPECS` (SYS-22): its formation search takes 0.1 s on the Mac with one worker.
- Desktop (1440) and tablet (768) screenshots compared with the base commit: no difference from this change.
- Three older phone tests changed because of the design: the card sheet covers the right rail (close with X), a tool submenu is a full-width sheet, the range panel is found by `data-phone-sheet`.

## Lessons
- After a finger tap on the chart, no `mousedown` arrives (the chart library stops it). A sheet that closes on a press outside must listen to `pointerdown`. A test with `mouse.click` does not see this; use `hasTouch` and `touchscreen.tap`.
- A sheet title must wrap. A confirm question in the title was cut off with "…", and `toHaveText` passed.
- A test that draws on the phone must use points above the RSI pane. (A drawing to the right of the latest candle was not shown; PR 912 repaired this.)
- Hidden sheets stay in the DOM (app menu). A test must use the visible close button.

## Open points
- [x] Steps A18.3 to A18.5 (PR 915, 916, 917).
- [ ] Check on a real phone (safe area, address bar).
