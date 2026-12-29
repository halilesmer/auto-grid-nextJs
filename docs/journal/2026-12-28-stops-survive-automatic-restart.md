---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [945]
features: [ENG-10, ENG-11, ENG-13, ENG-14, ENG-25, ENG-27, BOT-03]
areas: [worker, tests]
---

# Stops survive an automatic bot restart

## Request
Repair findings 1 (1227-A3.1) and 6 (1227-A3.6) of the software audit (`2026-12-27-software-audit-two-passes.md`).

Decision 1227-A3.1 + 1227-A3.6 = A (coordinator, with the authority of the project owner, 2026-12-28): "A restart that you did not start does not start what you or the bot stopped."

## Cause
| Stop | Where it was | What a restart did |
|---|---|---|
| Safety pause `PAUSE` (ENG-11, ENG-25) and zone exit `AUTO_CLEAR` (ENG-10) | File `ui_<id>.json` | `run_startup_checks` deleted the file. Before that, `bot_runner` changed each entry to `PAUSE` |
| STOP from the phone (ENG-13) | Memory (`remote_paused`) | The stop was gone |
| Position closes that MT5 refused at a zone exit (ENG-10) | Memory (`exit_close_pending`) | The close was gone. The zone started again, thus the exit usually ran again |

Each merge to `main` restarts each running bot.

## Solution
The bot process keeps the stops at each start. Only `/start` for a stopped bot deletes them, immediately before the new process starts.

| Start path | Type | Stops |
|---|---|---|
| `/start`, no bot process runs (Stop, then Start; also after a crash) | manual | reset |
| `/start`, a healthy bot runs | no restart | kept |
| `/start`, the bot is outdated or hangs ("Restart bot"), or a process without a PID file runs | replaces a running bot | kept |
| `/start` for a stopped bot, the MT5 connection of the worker fails | no start | kept |
| `/start` for a stopped bot, the connection is good, but the process does not start | manual, failed | reset. A later start by the watchdog completes the start of the user |
| `startup_maintenance`: bot with an old `VERSION` | automatic | kept |
| `_resume_persisted_bots`: worker or VPS start | automatic | kept |
| `bot_watchdog._restart`: crash or hang | automatic | kept |
| `bot_runner.py` or `auto_grid_engine.py` from a console | not from the UI | kept |

| File | Change |
|---|---|
| `src/utils/bot_stops.py` (new) | `data/stops_<id>.json`: STOP from the phone and pending exit closes. Reset for a manual start. An unreadable file counts as a stop |
| `src/core/saved_stops.py` (new) | Writes that file when the state changes. Reads it at the bot start |
| `src/core/grid_zone_state.py` | `restore_zone_states`: keeps `PAUSE` and `AUTO_CLEAR`, drops all other entries |
| `src/utils/zone_magic.py` | `ui_<id>_order.json` holds the zone order (magic numbers) of the ui_state file. `remap_ui_states` uses it before the list of the caller |
| `src/core/grid_remote.py` | The signal order stays in MT5 until the stop or the start is on the disk. START also removes a STOP signal that was not saved |
| `src/core/bot_runner.py` | Does not change zone states. Writes the real `remote_paused` to the metrics while it connects |
| `src/api/bot_control.py` | Reset in `/start` |

Behavior that looks new:

| Situation | Behavior |
|---|---|
| MT5 refused a position close at a zone exit, then an automatic restart | The new process continues to try the close, as a bot without a restart does. A manual start removes the pending close |
| The ui_state file is unreadable at the bot start (decision 1228-A6.3; 0.5 s of retries for a file lock) | All zones get `PAUSE`, one ERROR line. A zone with a pending exit close gets `AUTO_CLEAR`; without it, the position would stay open. The next turn cancels all pending orders of the zones. Positions stay |
| The ui_state file is unreadable in a turn | No change: the state in memory stays, no order is cancelled |
| The first zone that the user restarts after an unreadable file | At the bot start the file is written again with all zones, so the other zones stay in `PAUSE`. If the file breaks later, `api/ui_state.py` writes only the one zone, and the others go back to `is_active` (open point of PR 939) |
| The start checks fail, or MT5 does not connect | No trade, as before. The ui_state file stays as it is. Before, `bot_runner` left all entries at `PAUSE` after failed start checks |

`bot_runner` set all entries to `PAUSE` since the first commit. The old Streamlit UI needed it: the bot waited until the UI sent a start. That UI does not exist now, and `run_startup_checks` deleted the file some seconds later.

## Why
- The process does not get a "reason" argument. A new start path that forgets the argument would start stopped zones. With the reset in `/start`, a new path keeps the stops.
- The zone states have the list position as the key. A bot reads the settings each turn, but it sleeps for 60 s when the market is closed. When the list changes in this time and the process is killed, the file has the old order. Before, the file was deleted, so this had no effect. Now it would stop the wrong zone. The order file closes this gap.
- `AUTO_CLEAR` now stays. Thus the zone exit does not run a second time, and a refused position close must be on the disk too. If not, that position stays open.
- A manual start writes an empty `stops_<id>.json` and does not delete it. With the file present, the new process does not take the old `remote_paused` from the metrics.
- An unreadable ui_state file sets all zones to `PAUSE`. The bot cannot know which zone was stopped.

## Verification
| Check | Result |
|---|---|
| New tests before the fix | 38 failed, 4 passed |
| New tests after the fix, with 6 more cases from the review of the design | 48 passed |
| 4 tests for the findings of the code review, before the fix | 4 failed |
| The same files after the fix | 52 passed |
| `precheck.sh` | worker 1815 passed, 2 skipped; e2e 7129 passed |
| Worker tests after the merge of `main` (PR 944) | 1853 passed, 2 skipped |

Not verified: a real terminal, the VPS, and a real update of a running bot.

## Open points
- [ ] First update to this version: the old bot process did not write the phone STOP to the disk. The new process takes it from the metrics file (`remote_paused: true`). If that file is missing or unreadable, this one STOP is lost. Pending exit closes of the old process are lost in this one update. If the last start of the old version failed in the start checks, its file has `PAUSE` for zones that nobody stopped. The new version keeps this `PAUSE`; the user restarts the zone.
- [ ] After the update is on the disk and before the worker starts again, a manual `/start` still runs the old API code. That start keeps the stops.
- [ ] A process kill between the two file operations of a zone move (delete the order file, replace the ui_state file) leaves the state in the old order without a record. The time is less than a few milliseconds, and only when the zone list changed. By code reading, no test.
- [x] START from the phone also starts zones in a safety pause (1227-A3.45). Done: `2026-12-29-phone-start-keeps-safety-pause.md`.
