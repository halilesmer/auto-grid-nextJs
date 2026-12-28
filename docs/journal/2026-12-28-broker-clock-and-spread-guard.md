---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [950]
features: [ENG-15, ENG-31]
areas: [worker, frontend, tests]
---

# One broker clock for market check and spread guard

The audit `2026-12-27-software-audit-two-passes.md` found these defects (findings 4, 14, 15, 41, 42).

## Cause

| Finding | Root cause |
|---|---|
| 4 | `is_market_open` compared UTC with `tick.time_msc`, which is broker time. At UTC+3 the limit of 180 s became 3 h 3 min. With a negative offset the market was always closed |
| 14 | The guard accepted the offset 0 from one tick and kept it. A tick that is 3 h old looks new at UTC+3 |
| 41 | The guard measured the offset one time for each bot process. A change to or from summer time blocked the zones until a restart |
| 42 | The guard cannot measure an offset other than 0 from one tick. The first turn after a start stored a lock. A lock opens only below 80 % of the limit, so a limit less than 25 % above the normal spread never opened |
| 15 | The limit is a multiple of the normal spread. A normal spread of 0 gave the limit 0 |

`FakeMT5` wrote tick times in UTC. Thus the tests copied the assumption of the code and stayed green.

## Solution

| File | Change |
|---|---|
| `worker_python/src/core/broker_clock.py` | New. The only source of the offset in the bot process |
| `worker_python/src/core/grid_helpers.py` | `is_market_open` asks the broker clock for the tick age |
| `worker_python/src/core/spread_guard.py` | Uses the broker clock. No lock while the clock is not proven. The normal spread counts as one point or more |
| `frontend_nextjs/src/lib/backtest/engine/spreadGuard.ts` | The same rules for the lower limit of one point and for the lock |
| `frontend_nextjs/src/i18n/messages/spread.ts` | The text below the guard fields gives the new opening rule (tr, en, de) |
| `worker_python/tests/fakes/fake_mt5.py` | `broker_offset`: tick times in broker time. The default is 0 |
| `worker_python/tests/parity/` | New scenarios `spread_relative_zero` and `spread_near_normal` for the bot and the twin. No other golden file changed |

## Rules of the broker clock (decision 1228-A8.1)

| Situation | Rule |
|---|---|
| Proof | Two different ticks of one symbol, each not older than 2 s for the same half-hour offset |
| First measurement | The two ticks are 1 s to 10 min apart |
| Change of a known offset | The two ticks are 30 s to 10 min apart, and no new tick agrees with the old offset between them |
| UTC tick before the proof | The guard uses it, but does not keep the offset 0 |
| Tick that does not change | It is at least as old as the time since the bot saw it first. This rule does not need the offset |
| A new tick arrived in the last 180 s, as the bot saw it | The market is open, also when the tick looks old. The offset or the VPS clock is wrong then |
| Offset not known, first tick after a start | The market is closed only if the tick is too old for each half-hour offset. If there is a doubt, the market is open. The broker answers `10018` if it is closed (ENG-32, ENG-33) |
| Offset not known for 5 min | One log line |
| Restart, change of account | The clock measures again. Nothing goes to the disk |

## Rules of the lock (decisions 1228-A8.2 and 1228-A8.3)

| Situation | Rule |
|---|---|
| No new quote: old, missing or damaged tick, or the clock is not proven | Entries are blocked and the pending orders are cancelled, as before. There is no lock. The first new tick decides |
| New tick with a spread above the limit | Lock, as before. Only this case writes the limit and the normal spread into the lock |
| The limit is not known yet (learning), or the settings are not valid | Lock without a limit. It opens after 30 s at or below the limit, because there was no violation |
| A lock after a violation opens | For 30 s, the spread is below 80 % of the limit, or it is not above the normal spread and the normal spread is below the limit |
| Normal spread | The learned median. Each method learns it now, not only "multiple". The lock also keeps the value from before the violation, because a weekend deletes the samples |
| Limit not above the normal spread | After a violation, only a spread below 80 % of the limit opens the zone. At the normal spread it stays locked. The log gives the reason one time |
| Tick a little in the future (the VPS clock is behind the broker) | Lock without a limit: 30 s. Without it, the bot cancelled and placed the orders again in alternate turns (red test in the review) |
| Learned normal spread of 0 | It counts as one point |
| Lock from an older version | The new rule applies. A lock with the limit 0 gets a new limit |

## Why

- The owner gave the decisions of this work to the coordinator until its end (2026-12-28). 1228-A8.1 and 1228-A8.2 are decisions of the coordinator.
- `2026-10-11-selectable-spread-guard.md` says that the offset stays for the bot session, and that the first clock check can start the lock. Both are notes of the author in "Solution" and "Limits". They are not in the request of the owner. 1228-A8.1 replaces them.
- The offset log of the market database is not used. Its rows can come from an old tick, and the bot process does not need the database for an order.
- Finding 42 has no new limit rule (decision 1227-A3.42). The same symptom also occurred with the offset 0, after one tick older than 60 s or after a real violation. Decision 1228-A8.3 closes this part. It uses "not above" the normal spread, because a constant spread is never below its median.
- The twin has one clock in the simulation. It needs no measurement. The bot telemetry already marks the turns with a closed market (`m`), and the turn schedule skips them.

## Live behavior that changes

| Situation | Before (UTC+3) | Now |
|---|---|---|
| Daily break, or no tick for 3 min | Full turns every 1 to 3 s for 3 h 3 min | One check each 60 s. The first full turn after the opening comes up to 60 s later |
| `market_open` and `zone_market_open` in the bot metrics | Open in the break | Closed after 180 s |
| Symbol with few ticks (more than 3 min between two ticks) | The bot reacted in each turn | The bot sleeps 60 s when all its symbols are quiet. Its reaction to a new tick can come up to 60 s later: orders, TP and SL changes, zone exit |
| First learning completed, mode "multiple" | 30 s recovery below 80 % of the limit | 30 s at or below the limit |
| Start of the bot, guard on, spread below the limit | 30 s recovery below 80 % of the limit | Entries as soon as the clock is proven, usually after two turns |
| Guard on, quiet market for more than 60 s, then a new tick | 30 s recovery below 80 % of the limit | Entries at the first new tick |
| Limit less than 25 % above the normal spread, after a violation | Never opens | Opens after 30 s at the normal spread |
| Summer time, guard on | Blocked until a restart | The clock changes after approx. 30 s. If a lock started, the 30 s recovery follows |
| Normal spread 0, mode "multiple" | Never opens | Limit = multiple × one point. A stored lock with the limit 0 opens again |

## Verification

| Command | Result |
|---|---|
| The tests of the audit for findings 4, 14, 15, 41 and 42, before the fix | `6 failed, 1 passed` (the control with the offset 0 was green) |
| `test_eng_broker_clock.py`, before the change for 1228-A8.3 | `21 failed, 56 passed` |
| `test_eng_broker_clock.py`, before the lock without a limit (second review) | `3 failed, 85 passed` |
| `pytest test_eng_broker_clock.py test_eng_startup_loop.py test_eng_spread_guard.py` | `143 passed` |
| `pytest test_parity_golden.py` | `146 passed`; no old golden file changed |
| `npx playwright test` for `spread-guard-lib`, `backtest-grid-parity-lib`, `backtest-sessions-lib` | `74 passed` |
| `npm run lint`, `npx tsc --noEmit` | 0 errors |
| `pytest tests/unit tests/parity`, `pytest tests/api` | `1186 passed, 2 skipped`; `761 passed` |
| `scripts/features/precheck.sh`, before the merge with `main` | `PRECHECK OK`, e2e `ran=7155 passed=7155 failed=0 flaky=0` |

Not verified: the real offset and the log lines on the VPS. No live trading test ran.

## Open points

- [ ] After the merge, find `Broker saat farkı ölçüldü` in the bot log and compare the value with `GET /api/market/{id}/clock`.
- A lock from an older version has no normal spread. For the methods "fixed" and "grid" it opens after 60 samples (approx. 1 h), or at once below 80 % of the limit.
- After a violation, a spread that moves between normal and the limit starts the 30 s again. The lock does not flap (test), but with a spread that is above its median in many turns it can stay for a long time.
- Mode "multiple" with the start method "wait": after a weekend the samples are too old, and the zone learns again for 60 min or more. This is the purpose of "wait" and it is not new. Decision 1228-A8.3 does not change it.
- A damaged quote (for example ask below bid) between good quotes cancels the orders, and the next good quote places them again. Before, the lock kept them away for 30 s. This follows from 1228-A8.3 (a).
- For a symbol with 1 to 3 min between two ticks, the guard still cancels and places the orders again for each tick. This is not new: only the 30 s wait is gone.
- The proof needs a VPS clock that is 0 to 2 s ahead of the tick. With a larger error the guard stays blocked for offsets other than 0, as before. The market check continues to work.

## Lessons

- A test double must be able to give the real unit or time base. If it copies the assumption of the code, the defect is not visible.
- One observation cannot show the difference between a time offset and an old value. Only a sequence can.
- A state "not known yet" must not write the same lasting lock as a state "bad".
