---
date: 2026-12-29
author: Claude
type: fix
status: open
pr: [962]
features: [ENG-24, ENG-31]
areas: [worker, tests]
---

# Engine state files: unreadable is not empty

## Request
Close the two open points of `2026-12-29-unreadable-files-leftovers.md` in `src/core/`: the record of handled fractals and the state file of the spread guard.

## Cause
Both modules caught each read error, continued with an empty record and marked it as loaded. The next save replaced the file.

| File | Lost after one locked or damaged read at the start of the bot |
|---|---|
| `fractal_state_<id>.json` | All handled fractals. The bot could place an order again on a fractal that was filled or that the user deleted. The write also ignored each `OSError` without a log line |
| `spread_state_<id>.json` | The samples of 24 h and the median for each symbol, and the lock of each zone with its limit and the normal spread from before the violation. A locked zone could open without the 30 s recovery |

The bot reads both files at each start, and it starts again after each merge.

## Rule
| State of the file | Data that the market gives again (learned spread) | Data that nothing gives again (handled fractals) |
|---|---|---|
| Missing | Empty record | Empty record |
| Not readable now (lock, rights: `OSError` after the retries) | Do not write. Try again in each turn. No new entry | The same |
| Damaged (not JSON, unexpected structure) | Repairs itself: keeps a copy, learns again | Starts again on the safe side: keeps a copy, counts all that is visible now as handled |

## Solution
| File | Change |
|---|---|
| `worker_python/src/core/state_files.py` | New. `read_state_file` separates missing, not readable now, and damaged. For a damaged file it writes the copy `<file>.corrupt` (one copy). Without a copy, the file counts as not readable now |
| `worker_python/src/core/grid_execution/fractal_entry.py` | While the record is not known: no new fractal order. Changes and cancellations of orders, and the SAR trail, continue. Fractals that were handled in the meantime join the stored list. A failed write stays in memory and is repeated in each turn, also while the phone STOP is active or the market is closed. Atomic write |
| `worker_python/src/core/spread_guard.py` | While the record is not known: the zones with the guard are blocked and their pending orders are cancelled, as for "no new quote". No lock starts and nothing is written |
| `worker_python/src/core/grid_orchestrator.py`, `loop.py` | Call `refresh_fractal_record` at the start of each turn, next to `refresh_spread_guard` |

Each state gives one `ERROR` line with the file name. A successful read after an error gives one `INFO` line.

A damaged fractal record, in detail:

- The first turn that processes a zone counts all confirmed fractals of the zone, for each side, as handled. Only fractals that appear later get a new order.
- A fractal whose order is still pending in MT5 is not handled. Its order stays.
- A paused zone or a different timeframe can come days later. Thus the file keeps `rebuild`: `until` (time of the damage) and `keys` (zones, symbols, timeframes and sides that are done). A zone that comes later skips only fractals up to `until`.
- `until` is the VPS time plus 14 h, the largest broker offset, because the candle times are broker times.
- The damaged file stays in its place until the new record is written. If the process stops before that, the next start finds the damage again, not a missing file.

The rules of the guard (lock, 80 %, 30 s) did not change. The twin reads no files and did not change. No golden file changed.

## Why
- The coordinator of the audit work made these decisions (2026-12-29). The first version kept the zones closed also for a damaged file. That stops the trading until someone deletes the file on the VPS, and for the learned spread this costs more than the loss of the data. The test `test_defekte_lerndatei_startet_sicher_neu` stays as it was.
- The guard blocks while the file is locked because its state "not known" already blocks. It writes no lock, because "not known yet" is not a violation (`2026-12-28-broker-clock-and-spread-guard.md`).
- The price of the safe restart: fractals that were visible and not handled at that time get no order.

## Other places in `src/core/`
| Place | Result |
|---|---|
| `grid_orders.pause_zone_for_safety` | Writes nothing after a failed read. The pause stays in memory and is written later (ENG-27) |
| `startup._write_startup_error` | Writes nothing after a failed read |
| `grid_zone_state.py`, `saved_stops.py` | Closed before (PR 945, 958) |
| `bot_runner.py`, symbol list in `startup.py` | Write only, no read before |

## Verification
| Check | Result |
|---|---|
| `test_eng_state_files_unreadable.py`, first version, before the fix | `27 failed, 1 passed` (the passed test is a control: management of existing orders) |
| The tests for damaged files, before the split between "locked" and "damaged" (with `test_eng_spread_guard.py`) | `24 failed, 55 passed` |
| Both files and `test_eng_fractal_entry.py` after the fix | `168 passed` |
| `scripts/features/precheck.sh` | `PRECHECK OK`; worker `2295 passed, 2 skipped`; e2e `ran=7234 passed=7234 failed=0 flaky=0` |

Not verified: a real file lock on Windows. The tests raise `PermissionError` from `open()` and `os.replace()`.

## Open points
- [ ] The web app does not show the real cause. While the spread file is locked, the zone card shows "Normal spread is being learned". A closed fractal zone shows nothing. Only the log gives the cause.
- [ ] A lock that never ends (for example wrong file rights) keeps these zones without new orders until someone repairs the rights.
- [ ] `utils/mt5_helpers.py` (symbol cache): an unreadable cache counts as empty. MT5 gives the data again.
