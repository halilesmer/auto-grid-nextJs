---
date: 2026-12-29
author: Claude
type: fix
status: done
pr: [975]
features: [ENG-36, ENG-37, MET-03, ANA-05, ZON-11, SET-08]
areas: [worker, frontend, tests]
---

# Five small leftovers of the software audit

## Request
Repair finding 48 of `2026-12-27-software-audit-two-passes.md` and four open points of the later fixes.

## Cause
| Item | Cause | Result before the fix |
|---|---|---|
| Finding 48 | The worker, the backtest twin and the page changed each symbol name to capital letters | A broker name with a small suffix (`EURUSDm`) was not found. The bot did not start |
| RSI | `pandas_ta` calculates 0 / 0 when there is no movement | The metric showed RSI 0 |
| Step preview | `levels.ts` had its own step rule | The preview drew levels for a step that the bot refuses |
| Save of one card | The worker added each unknown zone id to the list | A card on an old page put back a zone that an other device deleted |
| Log lines | The twin logged `min_price >= max_price` in each turn. Text in a number field raised a general error in the bot | The same line in each turn. In the bot, the turn of the other zones was not complete |

## Solution
| File | Change |
|---|---|
| `worker_python/src/utils/symbol_name.py` | `match_symbol`: exact name first, then a match without case, only if there is one. `SymbolResolver` keeps the found names. It asks at most once in 60 s for a name that is not in the list |
| `core/wrappers.py`, `core/startup.py` | The bot puts the broker name into its copy of the zones when it reads the settings. The other modules compare names exactly |
| `core/grid_orchestrator.py`, `core/grid_order_manager.py`, `core/spread_guard.py`, `core/loop.py` | Skip a zone whose name is not resolved. If the user stops the zone, its orders are deleted as usual |
| `api/ws_server.py`, `utils/mt5_market.py` | The stream and the broker clock use the same rule. The stream message keeps the name of the settings |
| `lib/symbolName.ts` | The same rule for the page and the twin. All details, prices and comparisons of the grid pages go through it |
| `core/indicator_calc.py` | RSI: no loss → 100, no gain and no loss → 50 |
| `engine/config.ts` `gridSteps` | One step rule for the twin and the preview |
| `api/models.py`, `api/settings.py` | `ZonePayload.existing`. True and the zone is not in the file → 409 `ZONE_MISSING`, nothing is written |
| `services/zoneApi.ts`, `store/useSettingsStore.ts` | The page sends `existing` for each zone that it loaded or saved. The refusal shows the conflict alert of SET-08 |
| `grid_execution/config.py`, `core/grid_orchestrator.py`, `engine/handler.ts` | A field that is not a number is an invalid configuration: one log line, only this zone places no orders |

## Why
| Decision | Reason |
|---|---|
| The settings file keeps its spelling | Old files with capital letters stay valid, also after a rollback |
| Order comments, magic numbers and file names do not change | They do not contain the symbol, or (keys in the fractal and spread files) they change only for names that did not work before |
| Two setups of one symbol with different spelling: a new setup and a rename take the spelling of the card | The worker groups setups by the saved name. Two cards for one symbol would result |
| RSI 50 and 100 | This is the rule of the RSI example that MT5 ships (`MQL5/Indicators/Examples/RSI.mq5`). We read it in public copies of the file. The branch for 50 was visible, the value 100 was not visible in the search result. An older version in the MQL5 code base has no such branch |
| A name that the broker list does not resolve stops only its zone | Before, the capital letters gave one spelling without the list. Now the list can be missing (no connection). A raw name would then look like an other symbol: orders deleted, fractals traded again, learned spread lost. The zone waits: no new orders, its orders and records stay, one log line. Only the symbol comparison waits. If the user switches the zone off or stops it (or it is stopped after an exit), its orders are deleted as usual, also when it is the only zone. The next turn asks for the list again. A name that is not in a list that was read: the start of the bot fails as before |
| The backtest twin has no waiting zone | The run always has the symbol data of the broker |

## Contract change
Three tests held the old rule (capital letters). The coordinator session approved the change of one line in each test, with the authority that Halil gave to it.

| Test | Before | Now |
|---|---|---|
| `test_eng_config_levels.py` `test_ohne_sync_gelten_eigene_sell_werte_und_magic_je_zone` | `extract_zone_config` gives `USOUSD` for `usousd` | gives `usousd` |
| `test_metrics_logs_safety.py` `test_stream_symbol_auch_aus_settings_ohne_motorname` | `first_zone_symbol` gives `USOUSD` for `usousd` | gives `usousd` |
| `formation-page.spec.ts` FRM-25 `Fokus und Verlassen starten bei Brokernamen in Kleinschreibung keine neue Suche` | the product field shows `EURUSDM` for the broker name `EURUSDm` | shows `EURUSDm` |

The two worker functions do not ask MT5. The bot and the stream resolve the name before they use it.

## Precheck
The correction for a waiting zone that the user stopped was committed while the precheck was in the lock queue. That run tested the corrected code and was red for two defects of this PR: the main loop used a set operation on `active_symbols` (three tests of `test_bot_turns_api.py` give a list), and `BacktestView.tsx` declared `zoneSymbol` two times (tsc and build). Both are corrected in the code, not in the tests. The second run was green for the catalog, worker, lint and tsc. In e2e, 7278 tests passed and 1 failed: the FRM-25 line in the table above. The third run, with that line changed, was green: 2433 worker tests and 7292 e2e tests passed. After it, `main` was merged again and only one log text, one docstring and this file changed.

## Rules
- A zone with `symbol_pending(zone)` must not write a record with its symbol. It must not lose a record or an order because of a symbol comparison. The checks of `is_active` and of the zone state (PAUSE, AUTO_CLEAR, CLEAR) always apply.
- Compare symbol names with `sameSymbol` or `symbolDetailOf` (page) and exactly (bot, after the resolver). Do not use `toUpperCase()` or `upper()` on a symbol name in the grid code.
- The RSI of the worker is only a dashboard metric. No entry rule, filter or backtest uses it. The RSI of the chart (`lib/analysis/candles.ts`) already gave 50 and 100.

## Open points
- The test uses a simulated MT5. The behaviour of a real terminal with a small suffix is not verified.
- Without the symbol list (deal archive, statistics), the comparison ignores the case. Two symbols that differ only by case are not separated there.
- The formation pages compare names without case. Their names come from the broker list. No change.
