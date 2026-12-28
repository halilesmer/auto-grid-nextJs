---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [943]
features: [FRM-81]
areas: [worker, tests]
---

# The alarm scan reads a short history and keeps its memory

## Request
Repair findings 13 and 38 of the software audit (`2026-12-27-software-audit-two-passes.md`).

## Cause
| Finding | Cause | Result before the fix |
|---|---|---|
| 13 | `_read_symbol` refused each answer with an entry in `missing`. The history of the broker can start inside the window of the scan. The range before the first candle is then `unavailable` | The worker never scanned the product and sent no alarm |
| 38 | `favorites._read` answered an empty list for a damaged or locked file | The product set was empty. `_prune` deleted the alarm memory |

The audit gave the correct place for finding 13 but a wrong cause. The coverage state is correct (ANA-04: "not available, before the first candle of MT5"). The defect was how the alarm scan read that state. Thus the audit test that expects an empty `missing` list from `get_rates` was not copied.

## Solution
Decision 1228-A6.2 (coordinator, 2026-12-28): `market_sync` and `market_db` do not change.

**Rule that separates the start of the history from a real hole** (`_drop_history_start` in `formation_alarm.py`):

| Entry in `missing` | Result |
|---|---|
| `unavailable`, and it ends at or before the first candle in the window | Start of the history. The entry is removed. The scan uses the candles that exist |
| `unavailable` after the first candle (in the middle or at the end) | Unreadable, as before |
| `syncing`, `busy`, `error` | Unreadable, as before |
| The window has no candle | Unreadable, as before |

The browser uses the same windows and has no minimum number of candles. The worker adds none.

For finding 38, `favorites._read` now raises `UnreadableFile` (`read_json_for_write`) for a file that it cannot read or that has a wrong shape. A missing file is an empty list. The scan then skips the whole user for this turn: no scan, no check of the entered trades, no pruning, one log line. The next turn reads the file again. The route `GET /api/favorites/{id}` still answers an empty list, so that a `PUT` can repair the file.

The skip is for the whole user and not only for one account, because the check of the entered trades would delete its memory for an account with an empty favorites list.

## Verification
| Check | Result |
|---|---|
| Favorites tests before the fix | 5 failed, 2 passed |
| History-start tests before the fix | 4 failed, 16 passed |
| `pytest tests/unit tests/api` | 1763 passed, 2 skipped after the merge of origin/main; precheck green (e2e 7129 passed) |

No Telegram message and no live worker were used.

## Open points
- [ ] An old hole that reaches over the start of the window also counts as the start of the history. The candles in the window are still without a break (accepted by the coordinator).
- [ ] The terminal can have only a part of the older history, and no lower timeframe shows the rest. Then the first scan of a product builds its silent memory on the short data. When the older candles arrive (retry after 24 h), a formation that exists only with them is new for the memory and can give a notice. A formation that was already reported gives no second notice (test). This was not seen on a real terminal.
- [ ] `market_sync.classify` marks a hole inside one MT5 answer as `complete`. Only a hole at the edge of a fetch piece is reported. The browser has the same data. This change does not alter it.
- [ ] A favorites file that stays damaged stops the alarm of its user until the next save of the favorites. The app shows an empty list and no error.
- [ ] The number of affected products on the VPS is not known.

## Lessons
A range with no candles needs its position to have a meaning: before the first candle it is the start of the data, after it it is a hole.
