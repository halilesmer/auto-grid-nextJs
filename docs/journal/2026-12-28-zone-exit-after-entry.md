---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [952]
features: [ENG-01, ENG-10, BKT-01, BKT-02]
areas: [worker, frontend, tests]
---

# A zone exit counts only after the entry

## Request
Repair findings 3 (1227-A3.3) and 5 (1227-A3.5) of the software audit (`2026-12-27-software-audit-two-passes.md`).

Decisions (coordinator, with the authority of the project owner, 2026-12-28):

| Code | Decision |
|---|---|
| 1227-A3.5 | The exit counts after the entry. A zone that the price did not enter, and that has no open position, waits for the price. The bot does not clean it and does not set `AUTO_CLEAR` |
| 1227-A3.3 | No change of behavior. Each exit stops the zone. The settings for the direction and the target side select only what the bot cleans. The texts were wrong and are corrected |

## Cause
| Finding | Cause |
|---|---|
| 5 | `_manage_zone` returns `True` for "stays in `active_zones`" after the grid ran, also when the price is outside. The next turn read this value as "the price was in the zone" and ran the exit |
| 3 | `handle_zone_exit` returns `True` also when the direction does not agree. The zone gets `AUTO_CLEAR`, and `clean_zombie_orders` cancels all its pending orders in the next turn. The hint and the log said that the orders stay |

## Solution
| File | Change |
|---|---|
| `worker_python/src/core/grid_zone_selector.py` | New `exit_follows_entry`: the price was in the zone, or the zone has an open position |
| `worker_python/src/core/grid_orchestrator.py` | Records the entry. Runs the exit only after an entry. `_forget_entries` removes a record |
| `worker_python/src/core/state.py`, `saved_stops.py`, `src/utils/bot_stops.py` | `entered_zones` (zone magic → symbol) in memory, and the optional field `entered` in `data/stops_<id>.json` |
| `worker_python/src/core/grid_order_manager.py` | Log lines only |
| `frontend_nextjs/src/lib/backtest/engine/` (`orchestrator.ts`, `zoneSelector.ts`, `state.ts`) | Same rule in the backtest |
| `frontend_nextjs/src/i18n/messages/hints.ts` | Hints for "clear on exit", exit direction and target side (tr, en, de) |

Rules for the record:

| Event | Record |
|---|---|
| The price is in the zone (mid price, or the candle close with `Mum Kapanışı`) | set |
| The zone exit stopped the zone (`AUTO_CLEAR`) | removed when the zone state is on the disk |
| The user restarts a paused zone | removed. If the price is outside, the zone waits |
| The zone is deleted or disabled, or its symbol changes | removed |
| Automatic restart of the bot | kept |
| Manual `/start` of a stopped bot | removed |

## Changed behavior on the live bots
| Situation (`clear_on_exit` on) | Before | Now |
|---|---|---|
| The zone is ahead of the price, the price did not enter | Orders in turn 1. In turn 2 no orders and `AUTO_CLEAR` | The orders stay. The zone waits |
| The price entered and left | Clean-up, `AUTO_CLEAR` | No change |
| Open position, automatic restart, price outside | Clean-up | No change |
| Only pending orders, automatic restart, price outside, the price was in the zone | Clean-up | No change. The record is on the disk |
| Only pending orders, automatic restart, price outside, the price was not in the zone | Clean-up | The zone waits |
| The user restarts the zone, price outside, no open position | `AUTO_CLEAR` again after one turn | The zone waits |
| STOP, then START from the phone, price outside, no open position. START also starts `AUTO_CLEAR` zones (1227-A3.45, not changed) | `AUTO_CLEAR` again after one turn | The zone waits with its orders |
| `clear_on_exit` off | – | No change |

A waiting zone can get fills. Before, its orders did not stay. Zones that already have `AUTO_CLEAR` stay stopped until the user restarts them.

## Reverses the decision of 2026-10-28
`2026-10-28-all-setups-of-a-symbol-trade.md` ("Known behavior") kept the old behavior: "keep it, because the backtest is the reference". PR 222 has the same decision. The coordinator reversed it for these reasons:

1. The reason was the backtest. The backtest changes in the same PR, so the bot and the backtest still do the same.
2. The decision said "until a restart". After PR 945, an automatic restart does not start the zone again. The effect is larger than on that day.
3. A zone that cannot wait for the price does not do its task.

How to go back: revert this one PR. The older version reads `stops_<id>.json` with the new field, ignores the field and removes it at the next write. After the revert, a zone that waits gets `AUTO_CLEAR` in the second turn, as before.

## Why
- The record has the zone magic as the key, not the list position. A deleted zone does not give its entry to the next zone.
- The record is removed only after the bot wrote `AUTO_CLEAR` to the disk. If the bot cannot write the zone state, the old file sets the zone back to `START`. The record is then still there, and the exit runs again.
- An open position alone is not sufficient with `Mum Kapanışı`. The price can enter during a candle and fill an order. The last closed candle is then older than the position and outside the zone. Without a check, the bot closes the new position at once. The exit counts from the first candle that closes after the fill.
- Rejected (1227-A3.3): do not stop the zone when the direction does not agree. The default of a new zone is "SELL (Aşağı)". Such zones would continue to trade after an exit to the upper side.

## Changed tests
| Test | Reason |
|---|---|
| `test_austritt_eines_setups_raeumt_nur_seine_orders` (ENG-01) | The range was 90 to 97 with a mid price of 97.005, so the price was never in the zone. The range is now 90 to 97.2. The checks are the same |
| `backtest-grid-parity-lib.spec.ts`, number of scenarios | 25 → 26, new scenario `exit_start_outside_waits` |

No existing golden file changed. `exit_ui_default_up`, `exit_ui_default_down` and `test_falsche_austrittsrichtung_raeumt_nicht_meldet_aber_auto_clear` did not change.

## Verification
| Check | Result |
|---|---|
| `tests/unit/test_eng_zone_entry_before_exit.py` before the fix | 19 failed, 7 passed |
| 3 tests for the findings of the code review, before their fix | 3 failed |
| The same file after the fix | 29 passed |
| Backtest parity with the new rule removed from the TypeScript engine | only `exit_start_outside_waits` failed |
| `scripts/features/precheck.sh` on `70358152`, before the merge of `main` (PR 947, 948, 949) | `PRECHECK OK`: worker 1885 passed, 2 skipped; e2e ran=7148 passed=7148 failed=0 flaky=0 |
| After the merge of `main`: `pytest tests/unit tests/parity tests/api` | 1939 passed, 2 skipped |
| After the merge of `main`: `tsc --noEmit`, `npm run lint`, backtest and zone library specs | 0 errors, 0 errors, 61 passed |
| After the second merge of `main` (PR 950, 951): the same `pytest` command; `tsc`, lint; backtest library specs | 2033 passed, 2 skipped; 0 errors; 508 passed |

Not verified: a real terminal, the VPS.

## Open points
- [ ] First update to this version: the old bot did not write the entry. If the price leaves a zone during this one restart and the zone has only pending orders, the zone waits and does not clean up.
- [ ] The market is closed, and the user pauses and restarts a zone before it opens: the bot runs no turn in this time and does not see the restart. The record stays, and the exit runs, as before.
- [ ] The user changes the symbol of a zone that has an open position on the old symbol: the position counts as an entry (same magic), as before.
- [ ] The user changes the range of a zone while the bot runs, and the price is then outside: the record stays, and the exit runs, as before. After "Yeniden Başlat", the zone waits.
- [ ] `Mum Kapanışı`: if MT5 gives no candle, the entry check and the exit check use the current price, as before.
