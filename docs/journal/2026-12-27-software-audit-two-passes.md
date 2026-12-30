---
date: 2026-12-27
author: Claude
type: diagnosis
status: open
pr: [938]
features: [ENG-01, ENG-05, ENG-10, ENG-11, ENG-15, ENG-25, BOT-03, ENG-13, ENG-14, ENG-31, ACC-11, USR-03, ZON-11, BKT-21, BKT-37, FRM-13, FRM-14, FRM-54, FRM-81, FRM-82]
areas: [worker, frontend, tests]
---

# Software audit in two passes: 65 items

## Request
The owner asked for a check of the full software for critical errors and logic errors, also with methods that he did not name. This entry holds two passes (1227-A3). The first pass is the automatic checks and a line-by-line read of the order path of the worker ("Cause", findings 1 to 5). The second pass examines the rest of the worker and the frontend ("Second pass", items 6 to 65). The two passes repair nothing.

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

## Second pass

This pass (2026-12-27) reads the rest of the worker and the frontend. It repairs nothing. The status column uses these values:

| Status | Meaning |
|---|---|
| red test | A temporary test asserts the correct behavior and fails |
| measured | A temporary test prints the behavior; there is no assertion |
| read, not run | The code shows it; no test ran |

### Scope of the second pass

| Heading | Result | Files that were not read, or only in part |
|---|---|---|
| Money path: `fractal_entry.py`, `fractal_signals.py`, `spread_guard.py`, `grid_remote.py`, `grid_metrics.py`, `legacy_setup_orders.py`, `trading_hours.py`, `indicator_calc.py`, `state_manager.py`, `zone_magic.py`, `symbol_setups.py`, `manual_positions.py` | Findings 6, 7, 14, 15, 41 to 45, 48. No finding in `fractal_signals.py`, `grid_metrics.py`, `legacy_setup_orders.py`, `trading_hours.py`, `state_manager.py`, `zone_magic.py`, `symbol_setups.py`, `manual_positions.py` | None |
| Worker: MT5 connection and process | Findings 11, 25, 26, 31, 32, 54 to 56 | Not read: `cleanup_old_instances.ps1`, the other scripts in `ops/windows/`. In part: `mt5_market.py`, `vps.ps1`, `auto_grid_engine.py` |
| Worker: API | Findings 10, 18, 19, 33, 57, 58 | None in `src/api/` |
| Worker: data layer | Findings 20 to 24, 35, 36, 59, 60 | `clean_days.py`, `backtest_presets.py`, `backtest_reports.py` (the preset model was read for finding 16) |
| Worker: alarm and scan service | Findings 13, 30, 37, 38, 61 | `alarmScope.ts`, `alarmRows.ts`, `deno.json`, `scan-service/test/` |
| Frontend: contract with the worker | Findings 12, 16, 27, 34, 62, 63 | `useWorkerSystem`, `TransferDialog`, `AccountsSection`, `downloadLogs`, `NewsAlertRunner`, the fixtures `entered-trades-mock.ts` and `formation-history-mock.ts` |
| Frontend: state and side effects | Findings 8, 9, 39, 46, 49 to 53 | `connectionCode.ts`, the small stores, `useSetupLayers`, `useChartContext`, `useChartParams`, `useAnalysisParams`, `useFormationSidebar`, `useCsvImports`, `useEnteredCard`, `useTrendPath`, `useFavoriteQuotes`, `useSignalBars`, `useUrlUpdate`, `useAlarmAccount`. In part: `useChartWorkspaceStore`, `useAnalysisPrefsStore`, `useFormationAlarm`, `useAccounts`, `app/page.tsx`, `LogViewer`, `ConnectionDialog`, `ZoneHeader` |
| Frontend: twin of the engine | Findings 28, 29, 64, 65 | `exceptions.py`, `candles/pathModel.ts`, `loadRates.ts`, `loadReplay.ts`, `botDelay.ts`, `botTurns.ts`, `calibration.ts`, `runSummary.ts`, `symbolDistance.ts`. In part: `fractals.ts`, `runJob.ts` |
| Frontend: formations | Findings 17, 40, 47 | See the list below |
| Frontend: `src/app/api/vps/` and `src/lib/server/` | No finding. Read: `peerAddress.ts`, `vpsGuard.ts`, `vpsSsh.ts`, `api/vps/[action]/route.ts` | `lib/vps.ts` in part |
| Mechanical checks | Translations: no defect. Dependencies: see "Other results" | `pip-audit` is not installed |
| Random inputs and mutations | See "Tests with random inputs" and "Mutations" | None |

Files in `lib/formation/` that were not read, or only in part:

| State | Files |
|---|---|
| In part | `abcdChecks.ts` (approx. 80 of 1,706 lines), `butChecks.ts`, `batChecks.ts`, `tradeSelect.ts`, `frz.ts` |
| Not read, detection | `abcd`, `tdf`, `tdfChecks` (1,233 lines), `tdfForms`, `cLeg`, `sigChecks`, `trdChecks`, `trdFormation`, `trdPath`, `trdSplit`, `trdZug`, `trendTemplates`, `frzChecks`, `fibChecks`, `f2618`, `f2618Checks`, `libChecks`, `oboChecks`, `cdt`, `cdtChecks`, `cdtStopException`, `enc`, `encChecks`, `keiChecks`, `t618`, `t618Checks`, `but`, `crb`, `crbChecks`, `cyp` |
| Not read, rules and records | `shownTrade`, `params`, `rules`, `ruleTexts`, `ruleVersion`, `rulesHelp`, `types`, `score`, `diag`, `entryOptions`, `entryRuleSwitch`, `entrySettings`, `btSaved`, `backwardStrip`, `historyScan.worker`, `scan.worker`, `scanOffThread` |
| Not read, alarm | `alarmAccount`, `alarmHistory`, `alarmNotify`, `alarmPersonal`, `alarmScope`, `alarmStore`, `alarmTelegram` |
| Not read, drawing | `dArrow`, `drawingLayout`, `labelFit`, `lineChannel`, `lineHit`, `lineStyle`, `axisLevels`, `chartData`, `fixture`, `tradeChart`, `tradeView`, `tradeBlockText`, `stripRows`, `scatterLabels`, `shotData`, `shotImage` |

The largest gap is `abcdChecks.ts` and `tdfChecks.ts`. `abcdChecks.ts` is the file with the most fixes in the last 90 days.

### Findings with high severity

| Finding | Place | Trigger | Result | Status |
|---|---|---|---|---|
| 6 (1227-A3.6) | `grid_remote.py`, `startup.py` | The owner stops the bot from the phone. Then the bot process starts again | The stop is only in the memory of the process (`remote_paused`). The new process places 6 orders without a START. Each automatic update can cause this (see finding 1). ENG-13 does not describe it | red test |
| 7 (1227-A3.7) | `grid_execution/config.py:172`, `useZoneFieldHandlers.ts` | The user makes the field "grid step" empty and saves. The frontend saves 0, and the worker accepts it | `max(0.00001, …)` gives a distance that is less than one point. Up to 10 orders go to one price. With the distance by loss, the grid has a distance of one point. The TS twin does the same | red test |
| 8 (1227-A3.8) | `useSettingsStore.ts:125-150`, `app/page.tsx` | `GET /settings` fails one time. The user adds a symbol and saves all | The store is empty and does not know that nothing was loaded. The save replaces all stored zones of the account | red test |
| 9 (1227-A3.9) | `zoneApi.ts` (`toggleZoneActive`, card save) | The user pauses two zones, or saves two cards, one directly after the other | Each call reads the full list, changes one zone and writes the full list. The second call writes the old state of the first zone. A zone that the user paused trades again. ZON-11 promises that a card save changes only its zone | red test |
| 10 (1227-A3.10) | account routes | An access check in the account routes has a defect | The details stay private until the fix (USR-03) | red test |
| 11 (1227-A3.11) | `loop.py`, `mt5_terminal_guard.py` | Two accounts of one owner use the same terminal. The terminal changes the account during a turn | The bot examines the login only at the start of a turn. The remaining orders of the turn go to the other account. ACC-11 describes the check for each turn, not this gap | red test |
| 12 (1227-A3.12) | `settings.py:131-137` | The settings file is locked or damaged at the moment of a partial save | The worker reads the file as empty and answers 200. The file then has only the new value. Zones and magic numbers are gone | red test |
| 13 (1227-A3.13) | `formation_alarm.py:309` | The history of a product at the broker is shorter than the window of the scan (D1: 1,100 days or more) | The worker reads "no candles before the first candle" as a gap that it cannot read. It never scans the product and sends no alarm. The browser ignores this reason. The number of such products on the VPS is not known | red test, with a control |

### Findings with medium severity

| Finding | Place | Trigger | Result | Status |
|---|---|---|---|---|
| 14 (1227-A3.14) | `spread_guard.py:268-271` | The bot starts when the last tick is exactly as old as the broker offset, for example 3 h after the market closes at UTC+3 | The guard learns the offset 0. Zones with the guard stay blocked until the next restart of the bot | red test |
| 15 (1227-A3.15) | `spread_guard.py` | The mode is a multiple of the normal spread, and the normal spread is 0 | The limit is 0. The zone never opens | red test |
| 16 (1227-A3.16) | `backtest_presets.py` (`RunForm`) | The user saves a backtest preset with the default values of the frontend (`spreadMode: 'tick'`, `conversionRate: 'close'`) | The worker answers 422. The preset is not saved | red test |
| 17 (1227-A3.17) | `harmonicEntry.ts:57, 63, 103` | Butterfly or Crab on H4 waits for the reversal candle. The last closed H4 candle has a strong engulfing pattern outside the band at D. An H1 engulfing pattern then closes in the band, in the H4 candle that is still open | The zone check of the last closed H4 candle uses the newer H1 candles. The entry goes to the close of the earlier candle. In the test it appears 2 h later and moves to the next candle after 4 h. The price changes from 104.6 to 102.8 (Butterfly) and from 94.2 to 92.4 (Crab). Gartley and Bat use the same function when SIG-38 or the spread blocks the touch entry | red test (Butterfly, Crab) |
| 18 (1227-A3.18) | account routes | A second access defect in the account routes | The details stay private until the fix (USR-03) | red test (one part); the rest read, not run |
| 19 (1227-A3.19) | `users_store.py` | `users.json` is damaged, and the admin adds a user | The worker answers 201 and writes a file that has only the new user. All other keys stop | red test |
| 20 (1227-A3.20) | `market_sync.py:221, 232` | A candle closes while the worker reads the range | The worker reads the newest time after the range. It stores the half-finished candle as complete, permanently (close 1.1, correct 1.9) | red test |
| 21 (1227-A3.21) | `formation_history_db.py:179-180` | A backward scan has a gap. Then a forward scan runs | The forward scan deletes the marker `partial_from`. The gap is not scanned again | red test |
| 22 (1227-A3.22) | `market_db.py:846-877` | An account has more than 32,766 positions in the archive | SQLite gives "too many SQL variables", and the route answers 503. 32,000 positions are correct | red test, with a control |
| 23 (1227-A3.23) | `market_sync.py:1068-1072, 1220` | The terminal gives an empty deal list while it still loads the history | The worker marks the range as complete and does not ask again. The answer of a real terminal is not verified | red test |
| 24 (1227-A3.24) | `market_db.py:380-411` | The daily backup fails, for example when the disk is full | Each access starts the backup again (5 of 5), and the `.tmp` file stays | red test |
| 25 (1227-A3.25) | `mt5_helpers.py:566-581` | Two accounts read the symbol list at the same time | The symbols of account B go into the cache of account A | red test |
| 26 (1227-A3.26) | `self_updater.py:486` | `git stash pop` has a conflict after a pull | The code ignores the return code and reports success. The file has conflict markers | red test |
| 27 (1227-A3.27) | `ws_server.py:301` | The Python on the VPS uses a code page that is not UTF-8, and an account name has a Turkish letter | The account list is empty, and the WebSocket sends no metrics. The code page of the VPS is not verified | red test |
| 28 (1227-A3.28) | `engine/orderManager.ts:205-227` | The price leaves the zone while the trade session of the broker is closed (`10018`) | The backtest does not close the position and does not try again. The log says that it closed. The bot tries again since PR 486. BKT-21 says that the backtest behaves like the bot | measured |
| 29 (1227-A3.29) | `runner.ts:197-210` (`wakeLevels`) | The price passes the lower border of the zone, and the spread is an even number of points | The backtest closes at the end of the candle (2560), not at the border (2599.89). With a spread of 21 points it is correct | red test, with a control |
| 30 (1227-A3.30) | `telegram_bot.py` | The network is down for 2 minutes | The worker drops the message after 6 attempts (approx. 62 s). FRM-82 has two rules: 6 attempts, and an age of 6 hours. The first rule makes the second one useless | red test |
| 40 (1227-A3.40) | `backwardScan.ts:108-112, 261`, `useFormationHistorySync.ts:79-93` | An open formation trade has a gap in its candles. The stop is in the gap. The target is after the gap | The backward scan writes "target" (+2 R). An ended record is not computed again. The path "Uygula" stops at the gap (decision 1213-A1.4.4); the two scan paths do not | red test, with a control (backward scan); forward scan read, not run |
| 48 (1227-A3.48) | symbol names in the worker | The broker uses small letters in a symbol name (for example a suffix) | The worker writes the name in capital letters and does not find the symbol. The behavior of a real terminal is not verified | red test |

### Findings with low severity

| Finding | Place | Trigger and result | Status |
|---|---|---|---|
| 31 (1227-A3.31) | `mt5_reader.py` | A reader that answers late gives a result that is 2 h old | red test |
| 32 (1227-A3.32) | `mt5_connection.py:71-75` | The early exit compares only the login. It does not examine the password or LIVE/DEMO | red test |
| 33 (1227-A3.33) | `ws_server.py:53-62` | One read error stops the repeated key check. The open connection stays valid after the key is deleted | red test |
| 34 (1227-A3.34) | `logs.py:102-114` | "Clear logs" leaves the files in `mt5_terminal/`. The catalog says that they are deleted | red test |
| 35 (1227-A3.35) | `market_db.py` (coverage) | The check time of an `unavailable` range goes to the neighbor range | red test |
| 36 (1227-A3.36) | `market_db.py` | `PRAGMA incremental_vacuum` runs one step and frees 1 page (727 to 726) | red test |
| 37 (1227-A3.37) | `telegram_db.py:209` | 50 help answers for one chat block the alarms of the other users | red test |
| 38 (1227-A3.38) | `formation_alarm.py` (favorites) | A damaged favorites file counts as an empty list. The alarm memory is deleted | red test |
| 39 (1227-A3.39) | `useSettingsStore.ts` (`setGlobalSettings`) | A change of the interval before the load makes a settings object with no zones (same cause as finding 8) | red test |

### Findings that were read and not run

| Finding | Severity | Place | Trigger and result |
|---|---|---|---|
| 49 (1227-A3.49) | medium | `useDashboard.ts:153-168` | The user saves on account A and changes to B before the answer. The values of A become the reference for B |
| 50 (1227-A3.50) | medium | `useAccountSettings.ts`, `useDashboard.ts:58-63` | The reference for "changed" comes from the old store value before the load ends |
| 51 (1227-A3.51) | low | `BotControls` | The component has no account key. A start of A locks the button of B |
| 52 (1227-A3.52) | low | `useEnteredTradesSync.ts:50` | A run that was stopped blocks the next run until the next M15 candle |
| 53 (1227-A3.53) | low | `useNewsStore.ts:91` | An early return does not cancel the older request. The older answer can replace the newer state |
| 54 (1227-A3.54) | medium | `bot_control.py:237` | `/start` for a bot that runs connects to the terminal again with a login |
| 55 (1227-A3.55) | low | `/system/restart` | A restart during a pull is possible. `update_pending` is written after the pull |
| 56 (1227-A3.56) | low | symbol cache | The age of the cache is the age of the shared file, not of the entry of the account |
| 57 (1227-A3.57) | low | `src/api/` | The worker does not limit the size of notes, settings and WebSocket texts. ACC-02 says 1,000 characters for a note; only the frontend applies it |
| 58 (1227-A3.58) | low | `market.py` (`_last_clock`) | The clock offset stays when the server of an account changes |
| 59 (1227-A3.59) | low | `market_sync.py:436, 956` | A piece of ticks can lose ticks of its last second. A real terminal is necessary for the test |
| 60 (1227-A3.60) | low | position archive | An error in the search marks a position as "no entry" until the worker starts again |
| 61 (1227-A3.61) | low | `entered_alarm.py:110, 130` | A stop message can go out two times after an error in the next step |
| 62 (1227-A3.62) | low | `system.py:63-73` | The UI shows an error of the update check as "up to date" |
| 63 (1227-A3.63) | medium | `accounts.py` | Two writes of `accounts.json` at the same time have no common lock. One change can be lost |
| 64 (1227-A3.64) | low | `pathBroker.ts:646` | The open profit uses the tick value of today. The closed profit uses the rate at the close. BKT-28 names only MFE and MAE |
| 65 (1227-A3.65) | low | `runner.ts:553` | A price can stay without rounding after a `10018` pause in the middle of a segment |

### Questions for the owner

The catalog or the journal describes these behaviors, or they are a choice. They are not defects until the owner decides.

| Item | Behavior | Evidence |
|---|---|---|
| 41 (1227-A3.41) | A change to or from summer time blocks the zones with a spread guard until the next restart. `2026-10-11-selectable-spread-guard.md` describes it | red test |
| 42 (1227-A3.42) | A fixed spread limit that is less than 25 % above the normal spread never opens on a broker with a time offset, because the guard opens only below 80 % of the limit (ENG-31) | red test |
| 43 (1227-A3.43) | When `trade_tick_value` is 0, the distance by money uses the contract size in the wrong currency. USDJPY gives 0.01, correct is 1.55. ENG-14 describes the fallback | red test |
| 44 (1227-A3.44) | The STOP signal from the phone is the same as a normal order of 0.01 lot at 1 $. A manual buy limit at exactly 1.00000 on a product with a price near 1 gives the signal by accident (ENG-13) | red test |
| 45 (1227-A3.45) | START from the phone also starts the zones that are in a safety pause | red test |
| 46 (1227-A3.46) | "Save all" on an old browser page puts back the zones that an other device deleted or paused. There is no version check | red test |
| 47 (1227-A3.47) | The window for a second entry (`entryOpen.ts:96, 181`) starts with the candle of the first entry. A target that the price touched before the entry, in the same candle, closes the window | read, not run |

### Tests with random inputs

| Function | Inputs | Result |
|---|---|---|
| `generate_levels` | 40,000 zones | No level of 0 or less. 28 levels are outside the zone, at most by half a point (rounding). Equal levels occur only when the distance is less than one point (309); this is finding 7 |
| `snap_volume` | 60,000 | No lot of 0 or less, and none outside the limits |
| `normalize_price` | random prices and digits | No finding |
| `money_to_price_distance` | random amounts | An amount of 0 or less gives a distance of 1 point (finding 7) |

### Mutations

24 changes of one comparison or one sign in the core. They ran in a copy of the worker, not in the repository. First, only the test files of the module ran. Then the survivors ran against all unit and API tests.

| Step | Baseline without a mutation | Result |
|---|---|---|
| Test files of the module | `299 passed` | 9 of 24 found, 15 survived |
| All unit and API tests (without 4 test files that need git, the hooks or the scan service) | `1625 passed, 2 skipped` | 3 of the 15 found, 12 survived |

Logic that no test examines:

| Place | Mutation that survived | Meaning |
|---|---|---|
| `fractal_entry.py`, trailing stop, SELL | `new_sl < cur - tol` to `>` | The direction of the trailing stop of a SELL position can be wrong |
| `fractal_entry.py`, trailing stop, BUY | `> stops` to `> -stops` | The minimum distance of the broker has no test |
| `fractal_entry.py`, stop at the opposite fractal, SELL | `+ buf` to `- buf` | The buffer can be on the wrong side |
| `fractal_entry.py`, gap to the entry | `bid` to `ask` | The price side of the gap has no test |
| `fractal_signals.py`, short parabolic SAR | `min(af + step, maximum)` to `af + step` | The maximum of the acceleration has no test |
| `fractal_signals.py`, left neighbor of a fractal | `>=` to `>` | Equal highs have no test |
| `levels.py`, last position | `max` to `min` | "Last position" can be the oldest position |
| `grid_orders.py`, partial fill | `max(initial)` to `min(initial)` | Partial fills with different volumes have no test |
| `spread_guard.py`, learning | condition `latch is not None` removed | Nothing examines that the guard stops learning while it blocks (ENG-31) |
| `levels.py`, `spread_guard.py`, `grid_zone_selector.py` | `<` to `<=` (3 mutations) | The value exactly at the limit has no test. Low importance |

A mutation that survives is a gap in the tests, not a defect in the code.

### Other results

| Item | Result |
|---|---|
| Translations | 3 languages (tr, en, de), 5,390 keys in each. No missing key, no empty text, no different placeholder. Approx. 90 keys are possibly not used |
| `npm audit --omit=dev` | 6 packages: 1 critical (`next` 16.3.3, corrected in 16.4.1), 4 high (`axios`, `follow-redirects`, `sharp`, `source-map-js`), 1 moderate (`semver`). The code does not use the affected Next.js functions (`use cache`, `next/og`, server actions, `remotePatterns`), so no attack path was found. An upgrade is recommended |
| `fix` commits in 90 days | 256. The 20 files with the most fixes are mainly formation files (`abcdChecks.ts` 24, `ruleVersion.ts` 20, `hints.ts` 19, `xabcd.ts` 18). No worker file is in the list |
| RSI in a flat market | `indicator_calc.py` gives 0.0, not 50 (measured). A flat market is thus "oversold" |
| `fractal_entry.py` | With more than 20 open fractal positions, `_save_done` writes its file in each turn (measured) |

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

Second pass. The temporary tests are not in the repository. They are in `research/audit-1227/` on the Mac of the owner; its `README.md` gives the finding of each test. All of them ran again at the end of the pass:

| Tests | Result | Findings |
|---|---|---|
| Money path (`FakeMT5`) | 10 red, 1 control green | 6, 7, 14, 15, 41 to 45, 48 |
| MT5 connection, and contract with the worker | 9 red | 11, 12, 16, 25, 26, 27, 31, 32, 34 |
| API (`TestClient`) | 8 red (finding 10: 5 tests) | 10, 18, 19, 33 |
| Data layer (temporary SQLite files) | 7 red, 1 control green | 20 to 24, 35, 36 |
| Alarm and Telegram | 5 red, 1 control green | 13 (2 tests), 30, 37, 38 |
| Random inputs and measurements | 7 green | 7 and "Other results" |
| Worker, total | `39 failed, 10 passed` | |
| Frontend (Playwright logic tests, no browser, no server) | `9 failed, 4 passed` | red: 8, 9 (2 tests), 17 (2 tests), 29, 39, 40, 46; measured: 28 |

```bash
cd worker_python && .venv/bin/python -m pytest -p tests.conftest -p no:cacheprovider --rootdir <folder> <folder>/test_x.py -q
```

## Status of the findings (2026-12-30)

The repairs are in separate PRs. Each PR has its own journal entry with the cause, the decision and the tests.

| Findings | PR | Journal entry |
|---|---|---|
| 1, 6 | 945 | `2026-12-28-stops-survive-automatic-restart.md` |
| 2, 43 | 956 | `2026-12-28-take-profit-zero-and-money-distance.md` |
| 3, 5 | 952 | `2026-12-28-zone-exit-after-entry.md` |
| 4, 14, 15, 41, 42 | 950 | `2026-12-28-broker-clock-and-spread-guard.md` |
| 7 | 944 | `2026-12-28-grid-step-zero-not-accepted.md` |
| 8, 39, 49, 50 | 941 | `2026-12-28-no-save-before-settings-load.md` |
| 9 | 947 | `2026-12-28-single-zone-save.md` |
| 10, 18, 33 | 940 | `2026-12-28-account-access-three-fixes.md` |
| 11 | 942 | `2026-12-28-account-check-before-each-order.md` |
| 12, 19 | 939 | `2026-12-28-unreadable-files-not-overwritten.md` |
| 13, 38 | 943 | `2026-12-28-alarm-scan-short-history-and-favorites.md` |
| 16, 28, 29, 64, 65 | 961 | `2026-12-29-backtest-twin-follows-the-bot.md` |
| 17, 40, 47 | 965, 969 (40, entered trades) | `2026-12-29-formation-entry-close-and-history-gap.md`, `2026-12-29-entered-trades-candle-gap.md` |
| 20 to 24, 35, 36, 60 | 953 | `2026-12-28-data-layer-audit-findings.md` |
| 25 to 27, 31, 32, 34, 54 to 56, 62, 63 | 955 | `2026-12-28-process-and-connection-findings.md` |
| 30, 37, 61 | 959 | `2026-12-29-telegram-queue-stop-once.md` |
| 44 | none | No change (decision 1227-A3.44) |
| 45 | 958 | `2026-12-29-phone-start-keeps-safety-pause.md` |
| 46, 51, 52, 53 | 964 | `2026-12-29-settings-revision-and-ui-state.md` |
| 48 | 975 | `2026-12-29-five-audit-leftovers.md` |
| 57, 58 | 963 | `2026-12-29-api-limits-and-open-routes.md` |
| 59 | none | Open: it needs a real terminal |

Work that the repairs started:

| Topic | PR | Journal entry |
|---|---|---|
| Other files that the code read as empty when it could not read them | 960, 962 | `2026-12-29-unreadable-files-leftovers.md`, `2026-12-29-engine-state-files-unreadable.md` |
| Double top and double bottom: the confirmation counts at the close of the formation candle | 971 | `2026-12-30-double-top-confirmation-open-candle.md` |
| `next`, `axios` and other packages. The target `next` 16.4.1 in "Other results" was too low: the advisory includes 16.4.4 | 972 | `2026-12-29-frontend-dependency-upgrade.md` |
| Flaky e2e tests | 973 | `2026-12-29-flaky-e2e-tests.md` |
| Tests for the 12 mutations that survived | 977 | `2026-12-30-mutation-test-gaps.md` |

## Open points
- [ ] Finding 59: examine the last second of a piece of ticks with a real terminal.
- [ ] Read `abcdChecks.ts` and `tdfChecks.ts` in a separate pass, then the other files in "Scope of the second pass".
- [ ] Read `AUTO_UPDATE_MINUTES` on the VPS.
- [ ] Count the products on the VPS with a history that is shorter than the scan window (finding 13).
- [ ] Examine on the VPS: the code page of Python (finding 27), `trade_tick_value` (item 43), symbol names with small letters (finding 48).

## Lessons
A test double hides a defect when it copies an assumption of the code. `FakeMT5` gives tick times in UTC and accepts a TP at the entry price; the code makes the same two assumptions.

Second pass: many findings have one cause. The code reads "I could not read it" as "it is empty" and then writes (findings 8, 12, 19, 38, 39), or it writes a full list for one change (findings 9, 46). A repair at these two places is better than a repair of each symptom.

Compare each finding with the catalog before you report it. Finding 5 looked like a defect, but ENG-01 describes it.
