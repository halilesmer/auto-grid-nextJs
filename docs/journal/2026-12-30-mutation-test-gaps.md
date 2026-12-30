---
date: 2026-12-30
author: Claude
type: test
status: open
pr: [977]
features: [ENG-03, ENG-08, ENG-10, ENG-18, ENG-19, ENG-20, ENG-22, ENG-23, ENG-31, BKT-01, BKT-02, BKT-03]
areas: [worker]
---

# Tests for the 12 surviving mutations

## Request
Close the test gaps of the software audit 1227-A3: 12 of 24 mutations in the core survived all worker tests (`2026-12-27-software-audit-two-passes.md`, "Mutations").

## Solution
New tests only. No source file changed.

| File | Content |
|---|---|
| `worker_python/tests/unit/test_eng_mutation_gaps_fractal.py` | ENG-19, ENG-20, ENG-22, ENG-23 |
| `worker_python/tests/unit/test_eng_mutation_gaps_grid.py` | ENG-03, ENG-08, ENG-10, ENG-18 |
| `worker_python/tests/unit/test_eng_mutation_gaps_spread.py` | ENG-31 |
| `docs/features/features.yaml` | BKT-01, BKT-02, BKT-03: the scenario numbers are not in the text now |

The catalog had hand-written scenario numbers. One was old: BKT-03 said 14 fractal scenarios, and there are 16. The e2e parity tests already examine the numbers 28 and 16.

## Verification
Each mutation ran in a copy of the worker, against the new test file of its area only. All new tests pass on the unchanged code (22 tests).

| No. | Place | Mutation | Test that fails |
|---|---|---|---|
| 2 | `levels.py`, last position | `max` to `min` | `test_raster_haengt_an_der_zuletzt_eroeffneten_position` |
| 4 | `levels.py`, SELL pullback | `<` to `<=` | `test_ausbruch_stufe_genau_im_pullback_abstand_wird_gesetzt` |
| 7 | `fractal_entry.py`, SAR trail SELL | `new_sl < cur - tol` to `>` | `test_sar_zieht_den_sl_einer_sell_position_nur_nach_unten` |
| 8 | `fractal_entry.py`, SAR trail BUY | `> stops` to `> -stops` | `test_sar_zieht_nicht_naeher_als_stops_level[BUY]` |
| 10 | `fractal_entry.py`, opposite fractal SELL | `+ buf` to `- buf` | `test_sl_gegenfraktal_einer_sell_order_liegt_ueber_dem_oberen_fraktal` |
| 11 | `fractal_entry.py`, gap to the entry SELL | `bid` to `ask` | `test_sell_stop_wartet_…`, `test_sell_limit_kommt_…` |
| 12 | `fractal_signals.py`, second left neighbor | `>=` to `>` | `test_gleich_hoch_und_tief_beim_zweiten_linken_nachbarn_ist_ein_fraktal` |
| 13 | `fractal_signals.py`, short SAR | `min(af + step, maximum)` to `af + step` | `test_parabolic_sar_beschleunigung_bleibt_beim_maximum[short]` |
| 14 | `spread_guard.py`, release | `< limit * 0.8` to `<=` | `test_genau_80_prozent_der_grenze_loest_die_sperre_nicht` |
| 17 | `spread_guard.py`, learning | condition `latch is not None` removed | `test_gesperrt_wird_nicht_gelernt_auch_unter_der_grenze` |
| 20 | `grid_orders.py`, partial fill | `max(initial)` to `min(initial)` | `test_zweite_teilfuellung_wird_bis_zum_urspruenglichen_lot_ergaenzt` |
| 23 | `grid_zone_selector.py`, zone border | `<` to `<=` | `test_zonengrenze_selbst_ist_kein_ausstieg` |

Mutation 14 moved since the audit: the comparison is now in `SpreadGuard._recovered`. The other 11 matched the code without a change.

## Known and accepted difference (decision 1230-A16.1)

For some limits (0.025, 0.035, 0.05, 0.055, 0.065, 0.07, 0.095, 0.1) the floating-point product `limit * 0.8` is a little larger than 80 %. A spread of exactly 80 % then releases the guard, but ENG-31 says "below 80 %". The worker (`spread_guard.py`) and its twin (`frontend_nextjs/src/lib/backtest/engine/spreadGuard.ts`) use the same expression.

Decision: the code stays. A spread of 80 % is below the limit, so no order goes out above the limit, and the 30 s wait stays. A correction of one point must change both files. The new test uses the limit 0.5, which has no rounding rest. No test fixes the rounding rest as behavior.

## The test of the old update lock

`test_self_updater_hardening.py::test_sehr_alter_lock_blockiert_nicht` failed one time under load. The failure did not occur again, so the test did not change.

| Runs of the single test | Load average (8 cores) | Result | Slowest git call (limit 3 s) |
|---|---|---|---|
| 40 | 15 to 22, other sessions | 40 passed | 1.26 s |
| 40 | up to 76, 48 more CPU processes | 40 passed | 0.68 s |

The runs used a copy of the worker that recorded the time and the exit code of each git call. Not proven: the fixture `vps` sets a limit of 3 s for each git call, also in tests that have no hanging git. A git call that needs more than 3 s gives `ok is False`. CPU load alone did not make git that slow. Disk or memory pressure was not tested.

## Open points
- [ ] If the test fails again, keep the assertion message of `execute_git_pull`. It names the git step that stopped.
