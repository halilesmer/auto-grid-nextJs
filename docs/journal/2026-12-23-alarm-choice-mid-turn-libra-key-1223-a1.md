---
date: 2026-12-23
author: Claude
type: fix
status: open
pr: [906]
features: [FRM-81, FRM-52]
areas: [worker, frontend, tests, docs]
---

# Alarm choice during a turn, repeated Libra notices

## Request
The owner cleared "Takip" in the alarm table. "Takip" notices still came 1 to 2 minutes later (1223-A1). The owner approved both repairs below.

## Cause
| Code | Symptom | Cause |
|---|---|---|
| 1223-A1.1 | A notice of a cleared stage | `run_once` read the preferences of each user one time, at the start of the turn. The turn at 00:00 wrote its first notice at 00:00:38 and its last at 00:01:55. A product that came later in the turn was compared with the old choice. The time of the owner's click is not recorded, so the match with this case is probable, not proved. |
| 1223-A1.2 | The same Libra was reported again after one hour | `hitKey` used all points except the final point K. Before the touch, `libChecks.ts` puts the entry point E on the last candle. Thus each new candle gave a new key and the hit was "new". The live history had 4 such pairs (H1: USDCAD, GBPNZD, EURNZD, CADJPY). The same key is used for "valid" and "stop", so these stages could repeat too; the history had no such case. |

## Solution
| File | Change |
|---|---|
| `worker_python/src/utils/formation_alarm.py` | `_current_prefs` reads the choice again immediately before `evaluate`. If the alarm is off or the file is not readable, the product is not compared, the memory stays, and the next check (30 s) tries again. |
| `frontend_nextjs/src/lib/formation/alarm.ts` | `MOVING_POINTS`: E of the Libra is not a part of the key. Old keys (`<key>-<time of E>`) are merged into the new key at the first scan, thus the update sends no old notices. |

## Why
- The point E itself did not change: the chart, the Cypher check CYP-10 and the goldens use it.
- A change of the trend or formation rules during a turn still waits for the next turn, because the scan result belongs to the old rules.

## Verification
- Before the repair: 5 new worker tests and 2 new Libra tests failed. After it, all passed.
- `scripts/features/precheck.sh` on base 782b0835: OK, worker 1583 passed and 1 skipped, e2e 6815 passed, 0 failed, 2 flaky (UI-07 `tooltips.spec.ts:323`, NWS-02 `news-card.spec.ts:248`; no alarm code).
- After the rebase onto a09400f7: 110 worker alarm tests, 42 alarm lib tests, catalog check and tsc passed. The full e2e run was not repeated locally.

## Open points
- [ ] Not verified on the VPS: after the update, clear a stage during a turn, and look for a repeated H1 Libra after a new candle.
- [ ] Telegram messages of one turn wait until the end of the turn (`release_held`). A message from a product before the click still goes out then.
- [ ] The same moving point E is in the key of an order mark (`markPointsKey` in `enteredTrade.ts`). By the code, a mark on a Libra order before the touch does not find its hit after the next candle. Not reproduced, not repaired here: the keys are stored and need a migration.
- [ ] While P3 of a Libra has no complete fractal (LIB-04 not met), P3 is the running extreme and also moves (`endsAt` in `libChecks.ts`). By the code, "Takip" can then be reported again for each new extreme. The live history of 69 notices had no such pair. A repair changes when "Takip" is reported, thus the owner decides.
