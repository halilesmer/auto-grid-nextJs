---
date: 2026-12-25
author: Claude
type: plan
status: open
pr: [917]
features: [UI-39]
areas: [frontend]
---

# Phone chart: comparison with the web page and end tests (1224-A18.5)

## Request
Last step of the plan 1224-A18 (see `2026-12-24-mobile-chart-frame.md`). Compare each function of the web page and each screen of design B with the phone. Repair the gaps. Test the flows with touch events.

## Plan result
| Step | Content | PR |
|---|---|---|
| A18.1 | Frame, button rows, orange button | 911 |
| A18.2 | Menus as sheets from the bottom | 914 |
| A18.3 | Touch and price row | 915 |
| A18.4 | Bar of the drawing, indicator rows, pane buttons | 916 |
| A18.5 | Comparison, repairs, end tests | 917 |

A list of the controls at 1440 px and at 390 px showed no function of the web page without a way on the phone. The dock drag handles have no function on a phone.

## Repairs
| Finding | Correction |
|---|---|
| Panels had two titles. | `NotInSheet` hides the own title inside a sheet. |
| "Stand" and the formation table were small windows. | Both are sheets from the bottom. |
| The keyboard focus stayed on the button. | `useSheetFocus`: the focus goes to the sheet and back to the button. |
| The lowest indicator row covered the TradingView logo (licence attribution). | The row of a low pane starts to the right of the logo. |
| At 844 × 390 an open pane was lower than a collapsed pane. | An open pane is 36 px or more while the price pane keeps 100 px. This is set when the chart builds the panes; a resize keeps the proportions (33 px at 667 × 375, more than a collapsed pane). |
| At 360 px the symbol was cut. | Less padding below 380 px. |
| Visible help texts spoke of the mouse. | `.phone` text keys in tr, en, de. |
| The buttons of the bottom bar had a border that the design does not have. | No border. |

## Differences from the design that stay
| Design | Page |
|---|---|
| Portrait only | In landscape two top rows and one bottom row. |
| Account "Demo" | Account name with the LIVE or DEMO mark. |
| Message "Formasyon bulundu" | The number of found formations in the formation row. |
| "2 uyarı" | A note without a warning shows only an info sign. |

A tap on a button outside the chart (for example the alarm) removes the selection of a drawing, as on the web page.

## Lessons
A part with `data-phone-tools` keeps the selection of a drawing. Then the drawing bar stays over the bottom row. Do not put the mark on a part that the web page has outside the chart.

## Desktop and tablet
Screenshots at 1440 × 900, 1024 × 768 and 768 × 1024 compared with `b779c0f3` (before A18.1): only the version number and the slanted arrow of PR 913 are different.

## Manual test list (iPhone with Safari, Android with Chrome)
The list is in the field `pruefung` of UI-39 in `docs/features/features.yaml`.

## Open
- [ ] Run the manual test list on a real iPhone and a real Android phone.
- [x] (see `2026-12-25-mobile-chart-leftovers.md`) Some visible texts still say "click" (for example the empty favorites list).
