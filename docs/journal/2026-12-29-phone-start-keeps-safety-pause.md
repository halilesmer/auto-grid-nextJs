---
date: 2026-12-29
author: Claude
type: fix
status: open
pr: [958]
features: [ENG-13, ENG-10, ENG-11, ENG-25, ENG-27, ENG-36]
areas: [worker, frontend, tests]
---

# START from the phone keeps a safety pause

## Request
Repair finding 45 (1227-A3.45) of the software audit (`2026-12-27-software-audit-two-passes.md`) and close two small observations of the same audit (the log of a reversed price range, the lost `PAUSE` / `AUTO_CLEAR` write).

Decision 1227-A3.45 (coordinator, with the authority of the project owner, 2026-12-29): START from the phone restarts only what STOP from the phone stopped. A zone in a safety `PAUSE` or in `AUTO_CLEAR` stays stopped after START. Only "Yeniden Başlat" in the frontend opens it.

## Cause
| Item | Cause |
|---|---|
| Finding 45 | STOP wrote `PAUSE` for all zones to the ui_state file, also over `AUTO_CLEAR`. START wrote `START` for all zones. No record said which zones STOP stopped |
| Reversed price range | `_handle_sliding_grid` caught `InvalidGridStepError`, but not its parent `InvalidZoneConfigError`. The general handler wrote "Unexpected error" in each turn |
| Lost stop | `pause_zone_for_safety` and `_mark_auto_clear` tried `os.replace` one time and ignored the error. In the next turn, `process_zone_commands` set the zone back to the `START` of the old file. PR 945 did not close this: 4 red tests |

## Solution
| File | Change |
|---|---|
| `src/core/grid_remote.py` | STOP records the running zones. START opens the recorded zones and names the other stopped zones in the log |
| `src/utils/bot_stops.py`, `src/core/saved_stops.py` | Optional field `remote_zones` (zone magics) in `data/stops_<id>.json` |
| `src/core/grid_zone_state.py` | `resolve_zone_states` keeps a stop that is not on the disk before the old file. `process_zone_commands` writes it again in each turn. `write_zone_states` is the common writer with retries |
| `src/core/grid_orchestrator.py` | `_mark_auto_clear` uses the common writer. The entry record stays until `AUTO_CLEAR` is on the disk |
| `src/core/wrappers.py` | START resets the exit tracking only for zones that it opens |
| `src/core/grid_execution/handler.py`, `config.py` | Each invalid zone configuration is logged one time. The message of the price range contains the two values |
| `frontend_nextjs/src/i18n/messages/zone.ts` | The hint "stopped remotely" says that the signal does not start zones that stopped before (tr, en, de) |

## Changed behavior on the live bots
| Situation | Before | Now |
|---|---|---|
| Safety pause, then STOP and START from the phone | The zone trades again | The zone stays in `PAUSE` |
| `AUTO_CLEAR`, then STOP and START | The zone trades again. A position close that MT5 refused is forgotten | The zone stays in `AUTO_CLEAR`. The bot continues to try the close |
| The user paused the zone, then STOP and START | The zone trades again | The zone stays in `PAUSE` |
| The user restarts a zone in the frontend during the STOP and pauses it again, then START | The zone trades again | The zone stays in `PAUSE` |
| A paused zone with `clear_on_exit`, the price leaves the zone during the STOP, then START | The exit is lost | The exit runs after START |
| START, but the ui_state file is locked | The bot runs, the zones can stay in `PAUSE` | The START order stays in MT5. The bot tries again in the next turn |
| The ui_state file is locked when the engine stops a zone | The zone trades again in the next turn | The zone stays stopped. One ERROR line. The bot writes the file again in each turn |
| `min_price` not less than `max_price` | One ERROR line in each turn | One ERROR line until the reason or the price limits change. No change to orders |

## Why
- The record has the zone magic as the key. The zone list can change during a STOP.
- STOP saves the record before it writes `PAUSE`. If the process dies between the two writes, the new process does not take the pauses of STOP for safety pauses.
- A STOP of an older version has no record. START then opens no paused zone (the safe direction). The log names these zones.
- The unwritten stop is found by comparison: the engine changed the state after the last read of the file, and the file does not have it. Thus `grid_orders.py` did not change (it was outside the scope of this task).
- A new command of the user wins over an unwritten stop. The bot sees it from the content and the identity (time, inode, size) of the file. A command for a different zone does not remove the stop.

## Verification
| Check | Result |
|---|---|
| New tests before the fix | 16 failed. Green: the control test (START restarts what STOP stopped) and the test of a disabled zone |
| New tests and the related test files after the fix | 142 passed |
| Full worker tests, first run | 2 failed, 2104 passed. One test expected the old log line (see below). `test_sehr_alter_lock_blockiert_nicht` passed alone and in the precheck; the cause is not known (the machine load was high) |
| `scripts/features/precheck.sh` | OK. Worker 2108 passed, 2 skipped. e2e 7202 tests, 0 failed, 1 flaky (`chart-dock-s5.spec.ts:274`, a known flaky file) |

Changed tests: `test_bolgen_handler_etikettiert_seine_loglari` expects the new log line (`Zone 1: min_price …`). `test_older_version_can_read_the_file_with_the_entry_field` contains the new field. `test_exit_is_repeated_when_the_zone_state_could_not_be_written` patches `os.replace` directly, because `grid_orchestrator.py` does not import `os` now.

Not verified: a real terminal, the MT5 app on a phone, and a real file lock on Windows.

## Open points
- [ ] First update to this version during a STOP from the phone: the old version did not write the record. After START, the user restarts each paused zone in the frontend.
- [ ] If the file is locked and the process dies before the next successful write, the stop is lost. For `AUTO_CLEAR`, the entry record is on the disk and the exit runs again.
- [ ] The backtest engine (`frontend_nextjs/src/lib/backtest/engine/handler.ts`) logs a reversed price range in each turn. Only the grid step is logged one time.
