---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [953]
features: [ANA-04, ANA-07, FRM-54]
areas: [worker, tests]
---

# Data layer: audit findings 20 to 24, 35, 36 and 60

## Request
Repair findings 20, 21, 22, 23, 24, 35 and 36 of the software audit (`2026-12-27-software-audit-two-passes.md`, 1227-A3). Finding 60 is closed too, if a red test confirms it.

## Cause
| Finding | Cause | Result before the fix |
|---|---|---|
| 20 | The newest candle was read after the range. A candle that closed between the two reads was stored half-finished | A wrong candle stayed forever |
| 21 | A forward write with no holes removed `partial_from` | The gap of a backward scan was marked as scanned |
| 22 | One `IN (...)` query with one variable for each position | More than 32,766 positions gave `too many SQL variables` (route 503) |
| 23 | An empty deal list with no error marked the range as synced | A terminal that still loads its history lost deals |
| 24 | A failed daily backup left no target file | Each access started the backup again, and the `.tmp` file stayed |
| 35 | Neighbor ranges with the same state were merged and took the new check time | An `unavailable` range lost its own check time |
| 36 | `conn.execute` runs `PRAGMA incremental_vacuum` for one step only | One page was freed (727 to 726) |
| 60 | An error in the position search looked like "no entry deal" | The position was not asked again until the worker restarted |

## Decisions
- 1228-A10.1 (coordinator): one empty answer does not mark a range as synced. A second empty answer at least 10 minutes later does.
- The memory of empty answers is in the process memory, not in the database. A new table needs a new schema version, and an older worker refuses a newer schema (route 503). After a restart, two answers are necessary again. The cost is one more query.
- No schema change. No migration rewrites or deletes data.
- `partial_from` has no end. The worker removes it only when one write is complete from the start of the gap to the recorded end of the cursor. A smaller rescan keeps the mark.

## Behavior that changes on the live worker
- The newest candle is read before and after the range. When a newer candle appears in between, the worker reads the range a second time (one more MT5 call for that piece).
- The API gives an `unavailable` entry for each check time. More adjacent entries are possible.
- The first request for an empty deal range does not mark it. The terminal is asked again until 10 minutes pass and a second empty answer comes.
- A failed daily backup is tried again after 1 hour. The log shows the error one time until a backup succeeds.
- Free pages go back to the file in steps of 1,000 pages. The write lock is free between the steps. The WAL file is truncated at the end.
- The "partial data" mark of a product stays after a backward scan with a gap. It goes away only when the rule version of the formation increases or one write covers the gap. While it stays, the browser uses it as the upper limit for old-rule records (`historyView.ts`): old-rule records after the gap count again in History and Backtest. To drop the mark earlier, the cursor needs the end of the gap (schema change) or the browser must scan the gap again.

## Verification
| Check | Result |
|---|---|
| New tests before the fix | 12 failed, 92 passed (the 32,000 control was green) |
| Test from the review (stale newest candle before the range) | red before its correction |
| `pytest tests/unit tests/api` | 1891 passed, 2 skipped (inside `precheck.sh`, before the merge of `main`); after the merge: 131 passed in the data, history and shared alarm test files |
| `scripts/features/precheck.sh` | `PRECHECK OK` · e2e ran=7148 passed=7148 failed=0 flaky=0 (before the merge of `main`; CI runs the merged state) |

Measurement of the space return on the Mac (test database, 41,399 free pages, 162 MB to 0 MB): 1.0 s in 42 steps, longest hold of the write lock 77 ms.

## Open points
- [ ] Candles that finding 20 already stored are not repaired. Their number is not known: the database keeps no record of the fetch. To find them, read the range again from MT5 and compare open, high, low, close and tick volume. A cheap first filter without MT5 is a candle of a higher timeframe whose high or low differs from the M1 candles of the same period. A repair needs its own decision.
- [ ] Deal ranges that are already marked as synced after one empty answer stay marked. The request parameter `resync` reads them again.
- [ ] The answer of a real terminal while it loads the history is not verified (empty list, part of a list).
- [ ] `_fetch_live_orders` has the same pattern as finding 23 for pending orders (read, not run).
- [ ] The browser does not scan the gap of a backward scan again. It starts from `scanned_from` and goes back.
- [x] The fake workers of the frontend tests (`e2e/fixtures/formation-history-mock.ts`, `backtest-backward-scan-lib.spec.ts`) still use the old `partial_from` rule. This PR does not change frontend files. Done on 2026-12-29 (`2026-12-29-formation-entry-close-and-history-gap.md`); the browser now also scans a marked gap again.
- [ ] Finding 59 (ticks of the last second of a piece) needs a real terminal and is not changed.
- [ ] The duration of the space return on the VPS disk is not known.

## Lessons
Read the boundary before the data, not after it. A value that is read after the data can describe a later state.
