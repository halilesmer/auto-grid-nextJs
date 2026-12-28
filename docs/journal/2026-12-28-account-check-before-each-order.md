---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [942]
features: [ACC-11]
areas: [worker, tests]
---

# The bot checks the account before each order

## Request
Repair finding 11 of the software audit (`2026-12-27-software-audit-two-passes.md`). Two accounts use one terminal. The terminal changes the account during a turn. The remaining orders must not go to the other account.

## Cause
The bot compared the login only at the start of a turn (`check_connection_health`). No check existed between that point and `order_send`.

## Solution
| File | Change |
|---|---|
| `src/utils/trade_utils.py` | `require_bot_account()` compares `account_info().login` with `ACTIVE_ACCOUNT_ID`. `safe_send_order()` calls it immediately before `order_send`. A mismatch raises `AccountMismatch` |
| `src/core/loop.py` | A mismatch ends the turn and writes one log line. `_cleanup()` stops the cancel loop and still calls `shutdown()` |
| `src/core/grid_orchestrator.py`, `grid_order_manager.py` | A zone exit that stops halfway still sets `AUTO_CLEAR`. A pending position close runs in a later turn |
| `src/core/grid_execution/instant_entry.py` | An order that was not sent starts no retry delay |
| `src/core/state.py` | `account_abort_logged` stops a repeated log line |

`safe_send_order()` holds the only `order_send` call of the worker. All new orders, changes, cancels, position closes and TP/SL changes use it. `auto_grid_engine.py` uses the same loop, so it needs no change.

`symbol_select()` (Market Watch) and `login()` (session) are not writes to the account. They have no new check.

The next turn starts with the check of ACC-11. It finds the other login and connects to the own account again.

## Why
- `AccountMismatch` is a `BaseException`. The engine has `except Exception` blocks. With a normal return of `False`, the zone would count an order error. Three errors pause the zone.
- A failed `order_check` also checks the account. A refusal from the other account must not count as an order error of the zone.
- The bot does not keep the result of the check. A kept result would open the gap again.
- When `account_info()` returns `None`, the bot sends nothing. The connection check still treats a connected terminal as healthy, as before. The bot does not log in again in this state.

## Cost
One `account_info()` call for each `order_send`. A turn without an order has no extra call. A failed `order_check` adds one call. The first grid of the test zone has 6 orders and 6 calls.

## Verification
| Check | Result |
|---|---|
| `tests/unit/test_eng_account_guard.py` before the fix | 20 failed, 1 passed |
| The same file after the fix | 21 passed |
| Three tests for the review findings, before the fix | 3 failed |

Not verified: a real terminal that changes the account.

## Open points
- [ ] A short gap remains between the check and `order_send`. One terminal for each account closes it.
- [ ] Reads are not checked. After a change during a turn, the bot can read the data of the other account. It can then write its own state from these data (`check_vanished_orders`, fractal "done" file). By code reading, no test.
- [ ] The silent-refusal check reads `orders_get` after `order_send`. A change at this moment counts as one order error. By code reading, no test.
- [ ] Remote commands: the bot can read a `GRID:STOP` or `GRID:START` order of the other account. It cancels nothing there. Without robot orders on that account, it still writes its own zone states. A `GRID:STOP` then pauses the zones, and the next turn cancels the own pending orders. By code reading, no test.
