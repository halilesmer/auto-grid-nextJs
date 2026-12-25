---
date: 2026-12-25
author: Claude
type: fix
status: open
pr: []
features: [FRM-77, FRM-78, UI-39, FRM-84, ANA-25]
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

## Rule for new texts
A new text that says "tıkla", "click" or "Klick" needs a line in `phoneText.ts`. If the text is not on `/chart`, add its key to `NOT_ON_PHONE_CHART` in `chart-phone-text-lib.spec.ts`. The test fails if both are missing.

## Verification
- With the old behavior put back, the three new or changed `@FRM-77` tests failed: `ask` instead of `out`, `in` instead of `done` (pure test and page test).
- 255 tests ran for the phone page, the trend menu, the alarm feed and the trade marks: 254 passed. One failed: the new text test found `cw.tbHandle.hint`. The phone does not show this handle, so the key is now in `NOT_ON_PHONE_CHART`, and the test passes.

## Known limit
In the state `done` the trade block below can show the trade as open until the scan candle closes. The block comes from the scan, not from the mark.

## Open
- [ ] Run the manual test list of UI-39 on a real iPhone and a real Android phone. The iPhone Simulator was not available: the access request on the Mac had no answer. WebKit for Playwright is not installed.
