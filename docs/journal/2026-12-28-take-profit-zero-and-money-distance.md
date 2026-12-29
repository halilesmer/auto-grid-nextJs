---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [956]
features: [ENG-05, ENG-08, ENG-17, ENG-22, ZON-04, ZON-13]
areas: [worker, frontend, tests]
---

# Take profit 0 means "no take profit", and money distances do not use the contract size

## Request
Repair finding 2 (1227-A3.2) and item 43 (1227-A3.43) of the software audit (`2026-12-27-software-audit-two-passes.md`). The coordinator made the two decisions with the authority of the project owner (2026-12-28).

| Code | Decision |
|---|---|
| 1227-A3.2 | A take profit of 0 or less means "no take profit" everywhere: pending grid orders, validation, partial fills, TP/SL sync, the SELL side and the TypeScript twin |
| 1227-A3.43 | No fallback to the contract size. Order: (1) `trade_tick_value` > 0, (2) the profit calculation of the terminal (`order_calc_profit`), (3) the zone places no money-dependent order and logs the reason once |

## Cause
| Item | Cause |
|---|---|
| Take profit | `level + take_profit` was sent as the TP, so 0 gave a TP at the entry price. `enforce_stops_level` moved it to the minimum distance. Instant entry already read 0 as "no TP". The sync of filled positions used the same sum |
| Money distance | With `trade_tick_value` 0, the code used `trade_contract_size`. This is a value in the profit currency, not in the account currency (USDJPY: 0.01 and not 1.55). This fallback came in with the feature commit of 2026-09-29, without a recorded reason |

The stop loss had no such defect: each place already tests `stop_loss > 0`.

## Fix
| Area | Change |
|---|---|
| Worker | `take_profit_price` in `grid_execution/config.py` is used by placement, validation and the sync in `grid_order_manager.py`. `money_per_price_unit` asks the terminal (100 points, 1 lot) when the tick value is 0. A new `MoneyDistanceUnknownError` follows the pattern of the invalid grid step (ENG-36): one log line, no orders |
| Point value from the terminal | It is computed one time for each symbol and kept for the life of the bot process, as the tick value is. A value for each turn moved with the exchange rate: the bot then replaced orders and TP/SL again and again. The calculation uses the largest lot of the symbol, so that a small contract does not round to 0 |
| Switch "by loss" (decision 1228-A8.4 = A) | When the symbol is known and has no tick value, the switch is disabled and its hint says why |
| Fractal money TP | When the distance cannot be computed, no new order is placed and an existing order stays unchanged |
| Twin and UI | `takeProfitPrice` in the engine. The twin and the preview use only the tick value and show nothing (or the existing "unknown" state) without it. The twin has no terminal, so it cannot use step 2 |
| Hints | The take profit fields say that 0 means no take profit (tr, en, de) |

## Behaviour that changes on the live worker
- A grid zone with take profit 0 puts pending orders without a TP. Before, the TP was at the entry price.
- Existing pending orders of such a zone have the old TP. In the first turn after the update, validation cancels them one time and places orders without a TP.
- Open positions of such a zone lose their TP in the first turn (the sync sets it to 0). A take profit that somebody set by hand on such a position is also removed. The sync already overwrote hand-set values before this change.
- **The existing take profit of open positions is also removed**, not only that of new orders. A position that closed near its entry until now then stays open, and positions can add up.
- The bot logs one WARN line for each grid zone with take profit 0 ("kâr al 0"). If the stop loss is 0 too, the same line says so. The backtest twin does not log it.
- A level with an open position without a TP stays occupied: no second order at that level. The positions add up to the maximum of the zone and close only by SL, zone exit or by hand.
- A zone with a money distance and a symbol with `trade_tick_value` 0 now computes the distance with `order_calc_profit`. The distance can change much (for example JPY pairs). Pending orders that exist can then be replaced.
- A zone with a money distance and without any point value places no orders. Pending orders that exist stay. The limit of positions of such a zone does not cancel them, as for an invalid grid step (ENG-36).
- For a symbol without a tick value, the switch "by loss" cannot be changed in the UI, in both directions.

## Tests
| Test | Proof |
|---|---|
| `tests/unit/test_eng_take_profit_zero.py` (new), 4 new tests in `test_eng_step_by_loss.py`, 1 in `test_eng_fractal_entry.py` | 13 failed before the fix |
| 2 more tests in `test_eng_step_by_loss.py` (price moves, small contract), found by the review | 2 failed before the change |
| Parity scenario `grid_take_profit_zero` (new), one test in `zones.spec.ts` (ZON-13, disabled switch) | The twin and the bot put the same orders |
| Changed: `test_ohne_tick_wert_gilt_kontraktgroesse_und_rundung_auf_point` is now `test_ohne_tick_wert_gilt_die_gewinnrechnung_und_rundung_auf_point` | It asserted the old fallback |
| Changed setup only: `_cfg` in `test_eng_step_by_loss.py`, `test_tp_und_sl_werden_bei_verlust_abstand_umgerechnet`, `test_grid_grenze_nimmt_kleineren_effektiven_abstand` | Pass the fake terminal or a tick value |
| Parity scenarios `grid_step_by_loss`, `fractal_sar_money_tp`, `fractal_stops_level` | The symbol now has a tick value (1.0 for each 0.001). The golden results are unchanged. Without it, the twin places no order, because it has no terminal |
| `backtest-grid-parity-lib.spec.ts` | The count of grid scenarios is 27: 25 before, one here, one from ENG-10 (PR 952) on `main` |

`FakeMT5` got `order_calc_profit`.

## Open points
- [ ] On the VPS: look for symbols with `trade_tick_value` 0 and the answer of `order_calc_profit` of the real terminal.
- [ ] On the VPS: look for zones with take profit 0 before or after the update.
- [ ] `spread_guard.py` calls `extract_zone_config` without the terminal module. It imports `MetaTrader5` itself when it is necessary.
