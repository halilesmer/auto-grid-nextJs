---
date: 2026-12-25
author: Claude
type: fix
status: open
pr: []
features: [FRM-77, FRM-78, FRM-76, UI-39, FRM-84, ANA-25]
areas: [frontend, tests]
---

# Open points of the phone chart plan (1224-A46.5, 1224-A46.6, 1224-A17.1)

## Request
Close the open points that stayed after the plan 1224-A18.

## Findings and corrections
| Finding | Cause | Correction |
|---|---|---|
| After "Temizle" the card asked again for a trade that the user left. "Evet, girdim" then had no effect. | The store read `scope=list`. The worker does not return cleared rows there. | `load()` reads `scope=all`. The list shows the rows that are not cleared. The card and the chart use all rows. |
| The card said "işlemdesiniz" after a stop or a target in the running candle. | `pillOf` read `exit` but not `ended`. | New pill state `done`: "bitti" with the result, no exit button. |
| On the phone, help texts of `/chart` said "click". | One text for mouse and finger. | `messages/phoneText.ts` holds the finger text in tr, en and de. `useT()` and `t()` use it while the phone layout is on the screen. The web texts did not change. |
| `formation-alarm-feed.spec.ts` failed one time in CI on `main`. | The first `/chart` page of a cold server took more than 7 s. | The tests wait up to 20 s for the page (`openChart`). |
| `chart-trend-menu.spec.ts` failed at times on a busy Mac. | The test measured pixels before the chart scale was at rest. | `chartReady` before the measurement. |
| Two tests of `formation-d-arrow.spec.ts` passed only at the second try in the full precheck. | The first search did not end in 7 s on a busy Mac. | The test waits up to 20 s for the first search. |

## Findings in Safari (iPhone Air simulator, iOS 27.2)
Chromium with touch emulation does not show these defects, but for the last one.

| Finding | Cause | Correction |
|---|---|---|
| A tap into a text field made the whole page larger. The page stayed large after the keyboard closed. | Safari zooms to a field with a font below 16 px. | `useFixedPageScale` adds `maximum-scale=1` to the viewport in its own `meta`, while the phone layout is on the screen. This `meta` stays the last one: the browser uses the last one, and Next.js adds its own a second time after the load. The font sizes of the design did not change. |
| Two fingers on the buttons made the whole page larger. The page then moved to the left and right, and the orange button was off the screen (seen by Halil). | iOS ignores `maximum-scale` for two fingers. | `useFixedPageScale` also sets `touch-action: pan-x pan-y` on `<html>`. Two fingers on the chart still zoom the chart. |
| A long press on a button selected its text. | Safari selects text by default. | `user-select: none` for the buttons of `/chart` and its sheets in the phone layout (`globals.css`). |
| The lower parts of g, j, y and ç were cut off in the button texts. | Line height 10 px and `overflow: hidden`. | 3 px padding below the text, with an equal negative margin. The buttons did not move. |
| In the sheet "Arama zamanı" the date field went below the time field. | Safari gives a date field its own width and ignores `w-full`. | `appearance: none` for this field in the phone layout. |
| In the table "Formasyon tablosu" the totals were not below their timeframes. On the web the offset was 61 px. This defect is in all browsers. | The rows and the totals were two grids, each with its own `max-content` column. | The totals are a row of the same grid (`StripRows`). |

## Rule for new texts
A new text that says "tıkla", "click" or "Klick" needs a line in `phoneText.ts`. If the text is not on `/chart`, add its key to `NOT_ON_PHONE_CHART` in `chart-phone-text-lib.spec.ts`. The test fails if both are missing.

## Verification
- With the old behavior put back, the three new or changed `@FRM-77` tests failed: `ask` instead of `out`, `in` instead of `done` (pure test and page test).
- 255 tests ran for the phone page, the trend menu, the alarm feed and the trade marks: 254 passed. One failed: the new text test found `cw.tbHandle.hint`. The phone does not show this handle, so the key is now in `NOT_ON_PHONE_CHART`, and the test passes.
- Full precheck before the Safari corrections: worker 1620 passed, 7059 e2e tests ran, 0 failed, 2 passed at the second try (`formation-d-arrow.spec.ts`, see the table).
- The three new `@UI-39` tests failed on the build without the Safari corrections: letters cut off, button text selectable, no `maximum-scale`.
- In the simulator, with the corrections added to the page of the old build: the page scale stays 1.000 after a tap into the field "Nesne adı" and with two fingers on the buttons. The page does not move to the side.

- Full precheck with the Safari corrections: `PRECHECK OK`, 7063 e2e tests ran, 0 failed, 1 passed at the second try (`formation-history-ui.spec.ts:291`, the history did not load in 7 s on a busy Mac).
- The same build in the simulator, without additions: page scale 1.000 at the load, after a tap into the symbol field (10 px font) and after two fingers on the buttons. "Grafik" hides the buttons and "Butonlar" shows them again.

## Known limit
In the state `done` the trade block below can show the trade as open until the scan candle closes. The block comes from the scan, not from the mark.

## Open
- [ ] Run the manual test list of UI-39 on a real iPhone and a real Android phone. The simulator shows Safari, but not a real finger. The simulator check did not include the picture download.
