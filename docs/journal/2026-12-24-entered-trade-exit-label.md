---
date: 2026-12-24
author: Claude
type: fix
status: done
pr: [910]
features: [FRM-77, FRM-78]
areas: [frontend]
---

# The card still said "in the trade" after exit

## Request
After "İşlemden çıktım" the card, the chart tag and the menu must not say that the user is in the trade.

## Cause
`pillOf` (`lib/formation/enteredTrade.ts`) returned `in` for each trade mark with `state: entered`. It did not read `ended`. An exit writes only `exit_*` and `ended`; `state` does not change. A closed MT5 position ends a mark with the same exit write.

## Solution
| File | Change |
|---|---|
| `lib/formation/enteredTrade.ts` | New pill state `out` for a trade mark with `exit` |
| `components/formation/CandidateList.tsx` | Muted pill "çıktınız" |
| `components/formation/FormationLayer.tsx` | Muted chart tag "çıktınız", normal entry line |
| `components/formation/EnteredTradeAsk.tsx` | Menu with result; no "İşlemden çıktım"; "Koşulları göster" in the chart menu |
| `components/formation/EnteredMarkLines.tsx` | Line with exit time, price and result; no "open position found" strip after the position closed |

The worker did not change.

## Why
The project owner approved the design on 2026-12-24. An exited candidate does not ask again while the mark is in the list. "Yanlış işaretledim" deletes the mark and the exit record, and then the card asks again.

## Verification
- A new test in `e2e/mocked/formation-entered.spec.ts` (`@FRM-77`) failed before the fix on the pill, the chart tag, the menu title and the exit button.
- A closed MT5 position: not tested separately. It uses the same `ended` field.
- No test on a live account.

## Open points
- [x] (see `2026-12-25-mobile-chart-leftovers.md`) After "Temizle" an exited candidate asks again, and "Evet, girdim" then has no effect (old behavior: the list does not return cleared rows).
- [x] (see `2026-12-25-mobile-chart-leftovers.md`) A mark that the recheck ended (stop or target on the running candle) without `exit` still shows "in the trade" until the scan ends the formation, and "İşlemden çıktım" has no effect (old behavior).
