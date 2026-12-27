---
date: 2026-12-27
author: Claude
type: diagnosis
status: open
pr: []
features: [ENG-01, ENG-05, ENG-10, ENG-11, ENG-15, ENG-25, BOT-03]
areas: [worker, tests]
---

# Engine audit, first pass: five logic findings

## Request
The owner asked for a check of the full software for critical errors and logic errors, also with methods that he did not name. This entry holds the first pass (1227-A3): the automatic checks and a line-by-line read of the order path of the worker. The second pass examines the rest of the worker and the frontend.

## Cause

Scope of the first pass:

| Item | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx eslint` | 0 errors, 11 warnings |
| `pytest tests/unit tests/api` | `1638 passed, 2 skipped` |
| Last 8 `tests.yml` runs on `main` | all `success` |
| Markers of known defects (`xfail`, `TODO`, `FIXME`) | none |
| Lines read | approx. 5,500 of 21,000 in `worker_python/` |
| Files read | `src/core/`: `grid_orders.py`, `grid_order_manager.py`, `grid_orchestrator.py`, `loop.py`, `bot_runner.py`, `wrappers.py`, `grid_zone_selector.py`, `grid_zone_state.py`, `startup.py`, `reconnection.py`, `grid_helpers.py`, `state.py`, `clock.py`; `src/core/grid_execution/`: `handler.py`, `config.py`, `levels.py`, `instant_entry.py`, `placement.py`, `validation.py`, `vanished.py`; `src/utils/`: `bot_manager.py`, `bot_watchdog.py`, `trade_utils.py`, `auto_updater.py`, `config.py`; `src/api/`: `bot_control.py`, `settings.py`, `ui_state.py`, `helpers.py`, `auth.py`, `access.py`; `main.py` |
| Not read | The rest of the worker, the frontend (109,000 lines), `ops/` |

No finding loses money directly, and no finding opens an account to a person without a key.

### Finding 1 (1227-A3.1): a bot restart removes the safety pause of a zone

| Fact | Detail |
|---|---|
| Trigger | A zone is in `PAUSE` after 3 rejects (ENG-11) or after the order flood brake (ENG-25). Then the bot process starts again |
| Code | `run_startup_checks` in `src/core/startup.py` deletes the ui_state file (log: `Güvenlik Koruması: Arayüzden kalan eski temizlik komutları (ui_states) silindi.`). After that, `process_zone_commands` uses `is_active` of the zone |
| Result | The zone places orders again, without a command of the user |
| How often | `startup_maintenance` restarts each bot that runs an older `VERSION` (BOT-03). CI raises `VERSION` on each push to `main`, and `check_for_updates` compares commit hashes. Thus each merge restarts each running bot when the automatic update is on |
| Count | 41 merges in the 7 days before 2026-12-27. 27 of them changed no file in `worker_python/` |
| Not affected | A pause from the zone switch of the frontend: `toggleZoneActive` also saves `is_active: false` |
| Catalog | ENG-10 says that `AUTO_CLEAR` ends at a bot restart. The catalog says nothing about the safety pause |
| Not verified | The value of `AUTO_UPDATE_MINUTES` on the VPS |

### Finding 2 (1227-A3.2): take profit 0 does not give an order without a take profit

| Fact | Detail |
|---|---|
| Trigger | A grid zone has `take_profit` 0. The field in `ZoneGridFields.tsx` permits 0 (`min={0}`). `SymbolSettings` in `src/api/models.py` examines only the structure |
| Code | `place_missing_orders` in `grid_execution/placement.py` sends `level_price + config.take_profit` as the TP. `validate_and_cleanup` and `process_partial_fills_and_tpsl` use the same sum. `open_instant_positions` sends TP 0 when `tp` is 0 |
| Result | The pending order gets a TP at its entry price. With a `trade_stops_level` of 20 points, `enforce_stops_level` moves the TP to entry + 0.020 |
| Contradiction | Instant entry reads 0 as "no TP". The pending grid order does not |
| Not verified | The answer of a real terminal to a TP that is equal to the entry price. `FakeMT5` accepts it |

### Finding 3 (1227-A3.3): the target side of the zone exit has no effect on pending orders

| Fact | Detail |
|---|---|
| Trigger | `clear_on_exit` is on, `clear_target_side` is `Sadece BUY İşlemleri`, and the price leaves the zone |
| Code | `handle_zone_exit` cancels only the BUY orders and returns `True`. The zone gets `AUTO_CLEAR`. In the next turn, `clean_zombie_orders` cancels each order of a zone in `PAUSE`, `AUTO_CLEAR` or `CLEAR` |
| Result | The SELL orders disappear one turn later (6 to 0 in the test) |
| Same cause | When `clear_exit_side` does not agree with the exit direction, the log says `işlemler pas geçildi`. The next turn cancels all pending orders of the zone |
| Effect that remains | The setting selects the positions to close (`clear_scope` `Tüm İşlemler`) |

### Finding 4 (1227-A3.4): `is_market_open` compares UTC with broker time

| Fact | Detail |
|---|---|
| Code | `is_market_open` in `src/core/grid_helpers.py`: `(clock.wall() * 1000 - tick.time_msc) <= 180000`. `clock.wall()` is UTC. `tick.time_msc` is broker time; `broker_offset` in `src/utils/mt5_market.py` measures the difference |
| Measured offset | `docs/analyse-regeln.md`: UTC+3 in summer |
| Result | With an offset of +3 h, a tick that is 10 minutes old is fresh for the check. The rule "no tick for 180 s" becomes "no tick for 3 h and 3 min". The bot does not see a daily break, and it sees the weekend late |
| Opposite direction | With a negative offset, the market is always closed for the check |
| Limit of the damage | A send to a closed market gets `10018`. ENG-32 and ENG-33 handle this code |
| Why the tests are green | `FakeMT5` writes tick times in UTC (`set_price`, `set_tick_age`) |

### Finding 5 (1227-A3.5): a zone that the price did not enter gets `AUTO_CLEAR` in turn 2

This is not a defect. ENG-01 describes the sequence. The owner must decide if it stays.

| Fact | Detail |
|---|---|
| Trigger | `clear_on_exit` is on. The price is outside the zone when the bot starts |
| Code | `_manage_zone` in `grid_orchestrator.py` returns `(True, True)` after `handle_sliding_grid`. Thus the zone is in `active_zones` after turn 1, and turn 2 runs `is_zone_exited` |
| Result | Turn 1 places 3 orders. Turn 2 cancels them and sets `AUTO_CLEAR`. A zone that is ahead of the price cannot wait for the price |

### Smaller observations

| Observation | Evidence | Status |
|---|---|---|
| `/docs`, `/redoc` and `/openapi.json` answer 200 without a key. `/api/accounts` answers 401 | `TestClient` with `WORKER_API_KEY` set; the middleware in `main.py` guards only `/api` | measured |
| `_cleanup` in `src/core/loop.py` cancels all pending orders of the bot when the loop ends with an exception. A stop from the API stops the process and cancels nothing | code | not run |
| A zone with `min_price` not less than `max_price` writes an error line in each turn: `_handle_sliding_grid` does not catch `InvalidZoneConfigError` by name | code | not run |
| `pause_zone_for_safety` and the `AUTO_CLEAR` write try `os.replace` one time and ignore an error. In the next turn, `process_zone_commands` sets the state from the old file | code | not run |
| 4 of 90 routes have no access dependency: `/system/scan-mt5`, `/system/platform`, `/news/events`, and `/ws/stream`, which examines the key itself. `/system/scan-mt5` gives the terminal paths to each holder of a key | search of the route decorators | approximate |
| 122 broad `except` blocks in `worker_python/src`; 38 of them only `pass` or `continue` | search | count only |

## Verification

Seven temporary tests ran against `FakeMT5`. They are not in the repository. Each test asserts the expected behavior, so a red test confirms the finding. Result: `7 failed in 0.10s`.

| Finding | Test setup | Output |
|---|---|---|
| 2 | `make_zone(order_type="BUY", take_profit=0)`, one tick | order at 96.7 has TP 96.7 |
| 2 | the same, `trade_stops_level = 20` | order at 96.7 has TP 96.72 |
| 4 | `tick.time_msc` = now − 10 min + 3 h | `is_market_open` is `True` |
| 4 | `tick.time_msc` = now − 5 h | `is_market_open` is `False` |
| 5 | zone 90.0 to 96.95, price 97.0, `clear_on_exit=True`, two ticks | 3 orders, then 0 orders and `{0: 'AUTO_CLEAR'}` |
| 3 | `order_type="BOTH"`, `clear_target_side="Sadece BUY İşlemleri"`, price to 98.5, two ticks | SELL orders: 6, 6, 0 |
| 1 | `pause_zone_for_safety(0, …)`, then `run_startup_checks`, one tick | 6 new orders |

```bash
cd worker_python && .venv/bin/python -m pytest -p tests.conftest <file with the tests> -q
```

Not verified: each point that needs a real terminal or the VPS (see the tables).

## Open points
- [ ] The owner decides the expected behavior for findings 1, 2, 3 and 5.
- [ ] After each decision: add `bekannter_fehler` and an `xfail(strict=True)` test, or the fix (`hooks/RULES.md` §7.5). Finding 4 needs no decision.
- [ ] Second pass: the rest of the worker and the frontend.
- [ ] Read `AUTO_UPDATE_MINUTES` on the VPS.
- [ ] Send a pending order with a TP at its entry price on the DEMO account, and record the answer of the terminal.

## Lessons
A test double hides a defect when it copies an assumption of the code. `FakeMT5` gives tick times in UTC and accepts a TP at the entry price; the code makes the same two assumptions.

Compare each finding with the catalog before you report it. Finding 5 looked like a defect, but ENG-01 describes it.
