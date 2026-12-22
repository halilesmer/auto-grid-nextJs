---
date: 2026-12-22
author: Claude
type: fix
status: done
pr: [897]
features: [FRM-81]
areas: [worker, tests]
---

# Formation alarm: wrong broker clock after the weekend (plan 1219-A1, phase 6)

## Problem
The live check of phase 6 (VPS, account `acc-1e48c4`) found two defects:

1. The outage state became `stopped` on Sunday night. The key of the Telegram message had a slot from Saturday noon (broker time), but the message was written 36.5 h later.
2. In the open market, from Sunday night to Tuesday morning (about 34 h), the alarm had no success and sent no notice. The outage counter increased to 137 slots (34.25 h). Every turn read 14 products with `get_rates <symbol> M15 bars=0`. The first turn after a `/api/market/{id}/clock` request of the coordinator worked at once (20 notices, `resumed`).

## Root cause (measured on the VPS, read-only)
The alarm calculates the M15 slot from the broker clock (`_clock_now`). `_clock_now` uses the offset in the memory of `/clock` first, then the last row of `broker_offset_log`.

An offset is "reliable" when the raw difference (tick time − UTC) is within 120 s of a half-hour step (`mt5_market.broker_offset`). This test does not find a stale tick. When the market is closed, the last tick of Friday passes the test for about 4 minutes in each 30 minutes. Evidence:

- `broker_offset_log` has rows from Friday close to Monday open with offsets from −37800 to −169200 (each value about 40–330 rows in one short burst). The real offset is 7200. From the log history (157 565 rows), the same burst occurs on each weekend and in daily breaks (5400, 3600).
- The offset −124200 was logged last at 1797762659 (Sunday about 10:30 UTC). The slot in the `stopped` key (1797682500) and the time of the message (1797806740) give an alarm offset between −124240 and −123340. Thus the alarm used −124200. This value came from the memory of `/clock` (a request on Sunday). The memory has no age limit and has priority over the log, so it stayed until the next `/clock` measurement on Tuesday.
- With this offset the alarm slot was 34.5 h behind. In the open market the alarm read the weekend range: the fast reader timed out (`failed`, one count for each slot) or the tail read was empty (`closed`, no count). The `stopped` message had `failures: 3`: the count started at the real market open. The last counted slot (1797803100, "Sunday 21:45") is Tuesday 08:15 UTC in real time, directly before the coordinator's `/clock` request.

Defect 1 and defect 2 have the same cause. A weekend with a correct clock does not count: nothing was counted from Friday close until the real market open.

## Solution
| File | Change |
|---|---|
| `worker_python/src/utils/market_db.py` | `consensus_broker_offset(server)`: the most frequent offset of the last 7 days in the range −12 h…+14 h. If a value that differs by exactly 1 h is the most frequent in the last 24 h, that value applies (daylight saving time). |
| `worker_python/src/utils/formation_alarm.py` | `_clock` uses the consensus first. Only without log rows it uses `_clock_now` (memory, last row), and without both it uses UTC. |
| `worker_python/tests/unit/test_formation_alarm_clock.py` | Stale memory, short stale burst in the log, impossible offset, daylight saving time, fallbacks. |

Check of the rule against the real log (15-minute steps, 7720 points in time): the old rule (last row) gave a wrong offset in 11 periods of 30–48 h. The new rule was wrong only at the daylight saving change, while the market was closed (until about 2 h after the open). The 3 tests for the defect failed before the change and pass after it.

## Not changed (open)
- `/rates`, `/coverage` and `/clock` still use `_clock_now` and the `/clock` memory. The test `test_veralteter_abstand_wird_nicht_geliefert` keeps the 24 h limit of the log for `/rates`. The chart can show the same wrong broker time on a weekend.
- `broker_offset` still accepts a stale tick as reliable. A freshness test needs a signal that does not come from the tick.
- The fast reader waits 2 s (`FAST_WAIT_SEC`), but an empty range costs 2 retries of 1 s (`EMPTY_RETRIES`). An empty end piece in the fast lane always times out (`syncing`).
- Other account: `[READER] UnicodeEncodeError: 'charmap'` when the Windows console writes an emoji (reported by the coordinator, not examined here).
