---
date: 2026-12-27
author: Claude
type: fix
status: open
pr: []
features: [NWS-01]
areas: [worker, ops]
---

# Calendar timeout replaced the file with an empty list

## Request
Keep the last good calendar file when the MT5 calendar request fails. Do not show an empty calendar as current.

## Cause
| Fact | Detail |
|---|---|
| Symptom | The service replaced a 467 KB file with a 364 byte file: `total:0`, `events:[]` |
| Error | `CalendarValueHistory` returned `5401` (`ERR_CALENDAR_TIMEOUT`) after a terminal start |
| Defect 1 | `ChartFoCalendar.mq5` set `total` to 0 and wrote the file anyway |
| Defect 2 | The worker saw a new file and reported a current calendar with no news |

Cause of the timeout: not known.

| Observation | Time (2026-12-26/27) |
|---|---|
| Error from the first measurement to the last | at least 23:52 to 00:22 |
| Terminal start, then a full file (1443 events), then `5401` again | 01:16:18, 01:16:42 to 01:17:00, 01:18:51 |
| A service that dumps the calendar history ran at this time | 01:16:23 to 01:37:17 |
| Full file again (1454 events, `err_history` 0), no restart of the calendar service | 09:32 to 09:38 |

The dump service is a suspect, not a proven cause. On 2026-12-26 the error continued after the dump service ended at 23:44.

The MQL5 reference gives only the meaning of `5401`: the request exceeded the time limit. A forum user reports timeouts for ranges of more than 31 days. MetaQuotes does not confirm this. The range of our service was approximately 34 days. The same range gave a full file at 01:16:42.

## Solution
| File | Change |
|---|---|
| `worker_python/ops/mt5/ChartFoCalendar.mq5` | Write no file when the request fails. Print the error the first time, on a new code, each hour, and print the recovery |
| `worker_python/src/utils/econ_calendar.py` | Ignore a file with `err_history` not 0 and no events |

The format and the name of the file do not change. The interface does not change.

## Why
| Option | Decision |
|---|---|
| Keep the old file | Selected. After 300 s the worker reports `stale`, and the card says that the data is old |
| Split the date range | Rejected. No evidence that the range causes the timeout |
| Add retries in one cycle | Rejected. The service already tries again each 60 s |
| Worker reports the empty file as `stale` | Rejected. The card would say "older than 5 minutes", which is false. With no other file, the card says that there is no news source |

## Verification
- Three new tests in `worker_python/tests/unit/test_econ_calendar.py`. Two failed before the fix.
- MQL5: not verified. The Mac has no MetaEditor.

## Open points
- [ ] Compile the new service on the VPS and start it again (MetaEditor, F7).
- [ ] If `5401` comes again, note which other programs read the calendar at that time.
