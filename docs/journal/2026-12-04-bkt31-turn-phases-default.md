---
date: 2026-12-04
author: Claude
type: decision
status: open
pr: [755]
features: [BKT-31, BKT-30]
areas: [frontend, backtest]
---

# Backtest: two phases per bot turn are the default (BKT-31, 1117-K21)

## Request

PR 593 merged `turnPhases` with the default off. The decision was moved to the first news window with turn telemetry, because the 11-06 NFP window had no telemetry (source `liveOrders`, turn phase noisy at ±0.1 s). The criterion was written before the run and was not changed:

- In the NFP window, `ph` (turnPhases on) is not worse than `def` (main) in Σ|ΔNet|, unmatched trades and K4 failures.
- No setup regression: Σ > +0.02, a new unmatched trade or a new K4 failure.
- P6+, P7 and P8 are not worse than `def`.
- At least one window improves.

## Window

US non-farm payrolls on 2026-12-04 13:30 UTC (worker news data, GET). Window 2026-12-03 21:00 UTC to 2026-12-04 21:00 UTC, 24 setups (magic 200041–200064), M1, DEMO account, GET only. Telemetry covers the window (41 327 turns, all `kind=t`, `snap` and `z0` filled for all turns, three gaps of 11–12 s). Both arms use source `telemetry` (clock shift −0.042 s, 281/281 clusters aligned).

## Result

| Window | Source | def Σ / unmatched / K4f | ph Σ / unmatched / K4f |
|---|---|---|---|
| NFP 12-04 | telemetry | 55.19 / 3 / 2 | 51.17 / 2 / 1 |
| P8 | telemetry | 0.37 / 0 / 0 | 0.37 / 0 / 0 |
| P7 | liveOrders | 1.10 / 0 / 0 | 1.03 / 0 / 0 |
| P6+ | liveOrders | 0.01 / 0 / 0 | 0.01 / 0 / 0 |

- NFP 12-04, per setup: only 200048 changes (Σ 4.02 → 0.00, unmatched 1 → 0, its K4 failure goes away). No setup regresses. 200063 keeps its K4 failure in both arms.
- P7: only 200043 changes (Σ 0.08 → 0.01). P8 and P6+: identical per setup.
- The P6+, P7 and P8 values of `ph` are the same as in the earlier measurement (`ph` reproduces them on current main).
- Information, not part of the criterion: the old 11-06 NFP window (`liveOrders`) gives again 57.72/4/2 → 44.62/5/2 with 200041 at 0 → 2 unmatched. That result depends on the estimated turn phase; the telemetry window does not show this effect (200041 is identical in both arms).

The criterion holds.

## Change

- `TURN_PHASES_DEFAULT` is `true` (`botTurns.ts`).
- The runner reads `model.turnPhases ?? TURN_PHASES_DEFAULT`, the same pattern as `botReact`. It applies only with a turn schedule. `turnPhases: false` gives the single-time path, byte-identical to before.
- Tests (`backtest-tick-order-lib.spec.ts`): BKT-31 (i) asserts the default on, "no value" equal to `turnPhases: true` with the log line, and `turnPhases: false` without the log line and different from the default. The BKT-30 test "bot runs at the turn start" now sets `turnPhases: false` for the single-time path and asserts exactly one zone run at the zone start (13.4 s) for the default.

## Open

- Eye check of a live comparison in the browser with the new default.
