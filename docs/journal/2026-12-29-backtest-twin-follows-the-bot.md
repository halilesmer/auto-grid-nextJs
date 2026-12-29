---
date: 2026-12-29
author: Claude
type: fix
status: open
pr: [961]
features: [BKT-01, BKT-02, BKT-04, BKT-11, BKT-21, BKT-22, BKT-28]
areas: [frontend, worker, tests]
---

# The backtest twin follows the bot in five cases

## Request
Repair findings 16, 28, 29, 64 and 65 of the software audit (`2026-12-27-software-audit-two-passes.md`). The bot engine is the reference and does not change.

## Cause
| Finding | Cause |
|---|---|
| 16: a preset with the default settings gets HTTP 422 | The worker model had its own list of choices. The list did not know `spreadMode: "tick"` (default since BKT-19) and had no field `conversionRate` (BKT-28) |
| 28: a zone exit while the trade session is closed leaves the positions open, and the log says "closed" | PR 486 added the retry of refused closes only to the bot. The twin ignored the result of the close order and counted each try as a success |
| 29: the exit at a zone border comes at the end of the candle | The run calculated the wake prices with its own formula (border minus half the spread). The bot compares the rounded mid price, and the border is a part of the zone. With an even spread, the lower wake price gave a mid price that is equal to the border: the bot ran, saw "in the zone", and slept until the next waypoint. The formula also did not know the real Ask limits of the minute (BKT-22) |
| 64: the equity jumps when a position closes | The open profit used the tick value of today. The closed profit used the rate at the close (BKT-28) |
| 65: a bot turn sees a price between two points | A pause after retcode 10018 ends in the middle of a path segment. The run interpolated the price and did not round it |

## Solution
| Finding | Change |
|---|---|
| 16 | The frontend type is the source: `RUN_SETTING_CHOICES` in `runSettings.ts`, and `tsc` compares it with the type. The worker accepts these values. An API test compares the two lists, the field names and the default values |
| 28 | `engine/orderManager.ts` has `closeZonePositions` and `retryExitCloses` as in `grid_order_manager.py`: 60 s after 10018, 10 s after a different refusal, independent of the price, until all is closed or the zone is not `AUTO_CLEAR`. `runner.ts` wakes the bot at the end of the pause. Two new log lines: `zone.exitCloseFailed` and `zone.exitClosedLater` |
| 29 | `wakeLevels` finds the last bid before the change and the first bid after it with a binary search. The test for "in the zone" is the function of the bot twin, with the Ask price of the broker (`PathBroker.askAt`) |
| 64 | `PathBroker.floating` uses the same rate as the close. A missing rate counts as a fallback only for bookings |
| 65 | The price is rounded to a full point, in the direction of the segment start. Thus no mark that the price did not reach counts as reached |

New parity scenario `exit_close_retry_closed`: the Python bot leaves a zone while the session is closed. `runner.py` has a new key `closed` with the time windows.

## Why
- 29: a corrected formula would repair only this example. The rules for the border, the rounding, the price grid and the Ask limits are in the bot and in the broker. The run now asks them.
- 64: the bot reads `position.profit` (loss limit of the next fractal order). Thus the twin now decides with the rate of that moment, as MT5 does.

## Changed results
- Golden files: no existing file changed. One new pair was added (`exit_close_retry_closed`).
- Runs in the app change in these cases: an exit at a border where the old wake price missed the change (the close is at the border, not at the end of the candle), an exit while the session is closed (the positions close after the opening), and the equity curve, the drawdown and the loss limit for symbols with a different profit currency.

## Verification
| Finding | Before the fix | After the fix |
|---|---|---|
| 16 | 3 API tests failed (422, missing field) | 34 passed |
| 28 | `openPositions` 2, expected 0; no second try | Exit after 60 s, log lines correct; the new parity scenario is equal in Python and TypeScript |
| 29 | Lower border 2600, spread 20 points: close at 2560, expected 2599.89. The same for spreads 0, 2 and 22, for a 5-digit symbol and with Ask limits. Odd spreads and the upper border were correct | All border tests pass |
| 64 | EURUSD buy, account currency EUR: the equity jumped by 2 at the close | Difference less than 0.005 |
| 65 | Close at 2554.6959 and 2565.1278 (visible only after 28 and 29 were repaired) | 2554.70 and 2565.12 |

Full check: worker tests 2167 passed, 2 skipped. End-to-end tests 7233 of 7234 passed. The one failure is `chart-phone-touch.spec.ts:759` (UI-39). It also fails on `origin/main` without this change on the same Mac, and it passes in CI.

## Open points
- `chart-phone-touch.spec.ts:759` fails on the Mac each time (4 runs). The cause is not known.
- The Python bot counts an order as deleted also when MT5 refuses the deletion (`handle_zone_exit`, `silinen_emir_sayisi`). The twin counts only successful deletions. The number in the log can thus be different.
- `GridState.reset()` does not clear `cancel_closed_until`. Only tests call `reset()`. The parity runner clears it.
- MFE and MAE in money use the tick value of today, not the rate of that moment.
- The wake prices and the price at the end of a pause are on the point grid, not on the bid grid of the minute (BKT-22).
