---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [940]
features: [USR-03, USR-05, ACC-05]
areas: [worker]
---

# Three access defects in the account routes and the WebSocket (1227-A3.10, .18, .33)

The audit `2026-12-27-software-audit-two-passes.md` found these defects. It kept the details of findings 10 and 18 private until the fix. This entry holds them.

## Finding 10: the same login in a different notation
| Field | Detail |
|---|---|
| Symptom | A user could save an account with the login of an account of a different owner. The worker answered 200 and not 409 |
| Trigger | The login had a space at the start or the end, zeros at the start, or a `+` |
| Root cause | `_conflict` in `accounts.py` compared text. MT5 code uses `int()`. Thus two different texts were the same MT5 account |
| Consequence | When the API process was connected to that login, `calc-context` gave the balance of the other account. The early exit in `mt5_connection.py` compares only the login (finding 32), so the wrong password had no effect. An order was not possible |
| Fix | `canonical_login()` in `helpers.py` makes one form: a positive integer. The model stores this form and gives 422 for all other values. `_conflict` compares `id` and `login` as numbers. `_load_accounts` changes old values when it reads them |

`canonical_login` first removes spaces at the two ends and one `+`. Thus the four notations of the audit test get 409 and not 422. `int()` alone is not sufficient: it also accepts `10_02` and digits that are not ASCII.

The account form always sends a number. It did not change.

## Finding 18: data of a deleted account goes to the new owner
| Field | Detail |
|---|---|
| Symptom | Owner A deletes an account. Owner B makes an account with the same id. B sees the zones, the logs, the favorites, the preferences and the formation history of A |
| Root cause | The delete keeps all data (1107-A6.3). The files have only the account id in the name. Only the deal archive and the media examined the owner |
| Fix | `account_data.claim_account()` separates the old data before the worker stores the new account |

### Decisions
| Question | Decision | Reason |
|---|---|---|
| Move the data, or refuse the id? | Move | A refusal lets a user block the login number of a different person: make an account, then delete it |
| Previous owner is not known (account deleted before 2026-11-07) | Only the administrator gets the data | The administrator sees all accounts. All other owners get an empty account |
| The move fails | The worker does not make the account (500, no path in the answer) | Fail closed. The worker moves the files back, thus the old owner still gets all data when they make the account again |
| The administrator changes the owner of a live account | No change: the data stays with the account | This is a handover. The bot needs its zones. Halil can decide differently |

### What occurs with each type of data
`D` = `worker_python/data/detached_accounts/<id>/<time>-<old owner>/`.

| Data | New owner | Evidence |
|---|---|---|
| `configs/settings_<id>.json`, `settings_<id>_*.json` | Moved to `D` | test |
| `configs/backup/settings_<id>*` | Moved to `D` | test (file). No route reads it |
| `configs/favorites_<id>.json` | Moved to `D` | test |
| `data/state_<id>.json`, `fractal_state_`, `spread_state_`, `ui_prefs_` | Moved to `D` | test |
| `data/turns/<id>/` | Moved to `D` | test (file) |
| `logs/<id>/` (robot log, metrics, UI state, symbols, PID, MT5 terminal logs) | Moved to `D` | test |
| `logs/*_<id>.*`, `logs/*_<id>_*` (old location, WebSocket fallback) | Moved to `D` | test |
| `formation_history.sqlite` (`settings_sets`, `trades`, `cursors`) | Rows stay, `account_id` becomes `<id>~<time>-<old owner>` | test |
| `broker_symbols.json`, entry of the account (cache, 1 h) | Entry deleted. The worker reads the symbols from MT5 again | test |
| `market.sqlite`: deals, account info, zone registry, orders | Deleted since PR 434 (1107-A6.3). No change | existing tests in `test_accounts_api.py` |
| `data/media/<id>/` | Deleted since 1107-A20.4. No change | existing tests in `test_account_media_api.py` |
| `market.sqlite`: backtest reports and presets | Bound to the user, not to the account | read, not run |
| `market.sqlite`: CSV imports | Shared by all accounts of one MT5 server (1107-A6.2) | read, not run |
| `formation_alarm.sqlite`, `entered_trades.sqlite` | Bound to the user | read, not run |
| `data/user_prefs_<user>.json` | Bound to the user | read, not run |

The test `test_jede_kontodatei_aus_paths_wird_getrennt` fails when `paths.py` gets a new account path that `account_data.account_paths()` does not know.

### Found in the review
- The first version did not move the files back after a failure. The old owner then got an empty account. The history rows now get their new key last.
- `market_db.claim_account` deleted the delete note also for the same owner. If the write of `accounts.json` failed after that, the owner was not known, and a different owner got the deal archive. The note now stays until a different owner takes the id.
- The bot process and the watchdog looked for an account only by `login`. An id with zeros at the start is not equal to the login in its new form. They now use id or login, as `/start` does.

## Finding 33: one read error stopped the access check of an open WebSocket
| Field | Detail |
|---|---|
| Root cause | `_revalidate` in `ws_server.py` had no error handling. An exception ended the task, but not the connection |
| Cause of the read error | `_save_accounts` wrote `accounts.json` in place. A reader could see half of the file |
| Fix | The check continues after an error. After three errors in sequence it closes with 1011, and the browser connects again. `_save_accounts` now replaces the file (`atomic_write_json`) |

## One more path of the same type
`migrate_orphan_logs` in `paths.py` runs at each bot start. It moved each file of `logs/` that had the account id anywhere in its name. The id `1` also matched `met_1001.json`. Thus an account with a short id got the metrics or the old robot log of a different account. The id must now be a part of the name between `_` and `.` or `_`. A red test came first. It also showed that a rotation suffix (`err_100.log.1`) must not count as the id `1`.

## Verification
| Check | Result |
|---|---|
| Audit tests before the fix | `7 failed` |
| `pytest tests/api/test_account_takeover_api.py` after the fix | `44 passed` |
| `scripts/features/precheck.sh` | `PRECHECK OK`, worker 1682 passed, e2e 7118 passed, 0 flaky |
| Worker tests after the merge of `origin/main` (PR 939) | api 726 passed; unit 993 passed, 2 skipped |

## Open points
- [ ] Not verified on the VPS: the move of files on Windows while a different process has one of them open. The code tries five times, then it moves the files back and the request fails.
- [ ] Not examined: whether the live `accounts.json` already holds two accounts with the same login in different notations. The fix stops new ones; it does not remove old ones. If there is such a pair, the two owners get 409 when they edit the account.
- [ ] The deal archive and the media are still deleted when the owner changes. Halil can decide to keep them in `detached_accounts` too.
- [ ] `.claude/rules/worker.md` (persistence list) does not name `data/detached_accounts/`. Rule files change only on request.
