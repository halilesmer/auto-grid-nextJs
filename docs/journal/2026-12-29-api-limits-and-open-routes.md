---
date: 2026-12-29
author: Claude
type: fix
status: open
pr: [963]
features: [SYS-04, SYS-05, SYS-23, USR-03, USR-06, NWS-01, ACC-02, ANA-10]
areas: [worker, tests, docs]
---

# Size limits and access rules of the API

## Request
Findings 57 and 58 of `2026-12-27-software-audit-two-passes.md`, and two rows of its table "Smaller observations": the API documents without a key, and the routes without an access dependency.

## Cause
| Item | Root cause |
|---|---|
| API documents | The key check in `main.py` had a list of protected paths (`/api`). FastAPI adds `/docs`, `/redoc` and `/openapi.json` next to it |
| Routes without a dependency | Count with the router objects: 90 routes, 4 without one: `/system/scan-mt5`, `/system/platform`, `/news/events` and `/action`. `/action` has the account in the body and calls `assert_account_access`. `/ws/stream` is not one of the 90. It examines the key itself |
| 57 | No layer limited the body. Only media, CSV and reports had a limit. Uvicorn accepts a WebSocket message of 16 MB by default |
| 58 | The memory of `/clock` had only the account ID as its key. Still valid after PR 950: that PR changed the clock of the bot process, not the clock of the API process |

## Solution
| File | Change |
|---|---|
| `main.py` | The key check applies to each HTTP request except `OPTIONS`. Without a configured key and without users, all stays open as before |
| `src/api/body_limit.py` | New. 1 MB for each body, answer 413. It counts while it reads, thus also without `Content-Length` |
| `src/api/ws_server.py`, `main.py` | 64 KB for a message from the client, then close with 1009. Uvicorn gets the same value. The log shows only the size of a message |
| `src/api/models.py` | A note has a maximum of 1,000 characters, else 422 |
| `src/api/system.py`, `accounts.py` | A user gets the name of a terminal, not its path. The administrator gets the path |
| `src/api/news.py`, `system.py` | `get_principal` as a visible dependency. No change of behavior |
| `src/api/market.py` | The clock memory has the key (account, server) |
| `e2e/fixtures/mock-worker.ts` | The same rules for terminal names |

## Largest correct requests
| Request | Measured | Limit |
|---|---|---|
| Settings: 999 setups (the magic range of the bot) with all fields | 1.56 MB | 2 MB |
| Formation history: 500 records at the maximum of `HistoryTradeModel` | 4.31 MB | 5 MB |
| Preference value, report, CSV piece, media | 8 KB, 4 MB, 4 MB, 10 MB | Own limits, not changed |

## Why
- `/system/scan-mt5` stays open to users: a user can add an account (ACC-15) and must select an installed terminal. A rule "administrator only" would stop this.
- The name of the terminal is also its ID. It comes only from the path, so it does not change when a different terminal is installed. `(x86)` and `(C:)` keep equal folder names apart. A path outside the scanned folders (only the administrator can set it) gets a short hash, because its folder can be a Windows user name.
- The worker finds the path for the name again on each save. It still accepts a full path of an installed terminal, because an open form from before the update sends it.
- The account list, the duplicate answer and the save answer also hide the path. Otherwise a user could read it there after the first save.
- The key check has no list of protected paths now. A new address is protected without more work. A path that does not exist gives 401 without a key (before: 404).
- The API documents need a key and are not switched off. A browser cannot send the header, so use `curl` or the local mode without a key.
- Settings and formation history have their own limits, because 1 MB is less than a correct request can have.
- A new test counts the routes: each one must name `account_access`, `require_admin` or `get_principal`.

## Verification
| Check | Result |
|---|---|
| New tests before the fix | 35 failed |
| `pytest tests/unit tests/api` after the fix | 2311 passed, 2 skipped |
| `scripts/features/precheck.sh` | OK: worker 2311 passed; e2e 7234 of 7235 passed, 1 flaky (`backtest-exact-range.spec.ts:30`, not in the area of this change) |
| CI of the PR, first run | `formation-entered-mt5.spec.ts:53` failed, not because of this change: `main` had version `v0.7.1001`, and the test account in the fixtures is `1001`. The test looks for this ID in the full page text and found the version label. It now removes the version label first. Red, then green with version 1001 (`run.sh e2e FRM-79`, 15 passed) |
| `/security-review` (independent reader, static) | No bypass of the key check, no way for a user to store an unknown terminal. Two low points in `src/utils/`, see "Open points" |

Not verified: the worker on the VPS (Uvicorn limit for WebSocket messages, real terminal folders).

## Open points
- [ ] The error texts of `src/utils/mt5_terminal_guard.py` do not use the terminal names yet. `src/utils/` was out of scope.
- [ ] A stored note of more than 1,000 characters must be shorter before the account can be saved again. The form never permitted such a note.
- [ ] Other text fields of an account (name, server) have only the limit of the body.
- [ ] Live check after the update: save settings, open the history window, edit an account as a user.
