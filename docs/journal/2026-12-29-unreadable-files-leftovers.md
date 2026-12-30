---
date: 2026-12-29
author: Claude
type: fix
status: open
pr: [960]
features: [ZON-08, USR-09, NWS-02, USR-11, FRM-28, ACC-12, USR-02, SET-05, BOT-07]
areas: [worker, tests]
---

# Unreadable is not empty: the remaining places

## Request
Close the open points of `2026-12-28-unreadable-files-not-overwritten.md`. A file that exists but cannot be read stays unchanged, and the request gets an error. A missing file is empty.

## Result per place
| Place | Open before this change? | Result before the fix |
|---|---|---|
| `api/ui_state.py` (zone command) | Yes | 200. The file then had only the new zone state, so paused zones could trade again |
| `api/user_prefs.py` (GET, PUT, import) | Yes | PUT dropped all other keys after damaged JSON. GET showed defaults |
| `api/user_prefs.py` `read_user_prefs` (alarm scan, Telegram) | No, it gives `None` | - |
| `api/ui_prefs.py` (GET, PUT, import) | Yes | Same as `user_prefs`. The import answered 200 and the web app ended the migration |
| `utils/account_media.py` | Yes | An upload wrote an index without the old items. A new account with the same ID deleted the folder, also after a short lock |
| `utils/bot_watchdog.py` (`watched_bots.json`) | Yes | The next Start or Stop wrote only the accounts in memory |
| `api/favorites.py` | Yes, GET and PUT | GET gave `[]`. The next click wrote a list with one product |
| `GET /api/users` | Yes. It wrote nothing | 200 with an empty list |
| `POST /settings` on an old nested file | Yes (not a read error) | The new values went to the outer level, which GET does not read. New zones data got new magic numbers there |

## Solution
- All reads before a write use `atomic_json.read_json_for_write` (5 attempts in 0.5 s for a lock). The error answer is the same as in PR 939: 500, `<file> is not readable; nothing was changed...` (`api/helpers.unreadable_error`).
- `ui_state`: the read runs in a thread. Thus one lock per account covers read, merge and write.
- Favorites: atomic write. GET and PUT refuse an unreadable file.
- Account media: `check_index()` runs before the old data of an account ID is moved. Thus a refused account creation changes nothing.
- Settings: each save unwraps an old nested file, as GET does.
- Watchdog: an unreadable list is not written. Start and Stop still work. After a temporary error, the next write keeps the stored entries that had no Start or Stop since the worker started. The same applies if `accounts.json` cannot be read at start.

The web app already shows these errors (favorites toast with retry, preferences "try again", media list error, users page alert). There is no new UI text.

## Why
- `2026-12-28-alarm-scan-short-history-and-favorites.md` kept `GET /api/favorites` at an empty list for a damaged file, so that a `PUT` could repair it. This change replaces that decision: the web app writes the full list back, so an empty answer for a short lock dropped all favorites. A damaged favorites file now needs a repair on the worker. The test of the old behavior changed with it.
- Start and Stop do not fail if `watched_bots.json` is unreadable. The request is about the bot process. A failed write of this list was never an error of that request.
- A damaged media index now blocks the creation of an account with this ID until someone repairs or removes the file on the worker. Before, the worker deleted the folder.

## Verification
| Check | Result |
|---|---|
| New tests before the fix | 83 failed, 7 passed |
| New tests after the fix | 90 passed |
| Delete of an account with a not-resumed watch entry, before its fix | 1 failed |
| `pytest tests/unit tests/api` | 2153 passed, 2 skipped, 3 failed: the old favorites test (changed) and 2 lock tests of `self_updater` that pass alone |

Not verified: a real file lock on Windows. The tests raise `PermissionError` from `open()`.

## Open points
The same pattern or a similar one stays at these places.

- [x] (closed by `2026-12-29-engine-state-files-unreadable.md`) `core/grid_execution/fractal_entry.py` (`_load_done`): an unreadable `fractal_state_<id>.json` counts as empty. The next save drops the handled fractals, so they can be traded again. Not changed: `src/core/` was out of scope.
- [x] (closed by the same entry) `core/spread_guard.py`: an unreadable state file is learned again and overwritten (with a log line).
- [ ] `utils/mt5_helpers.py` (symbol cache): an unreadable cache counts as empty. MT5 gives the data again.
- [ ] `utils/bot_watchdog.py`: a worker restart while the file is still unreadable resumes no bot.
- [x] Finding 63 of the audit is closed: PR 955 gave the writes of `accounts.json` a common lock (`2026-12-28-process-and-connection-findings.md`). Finding 38 is closed (`2026-12-28-alarm-scan-short-history-and-favorites.md`).
