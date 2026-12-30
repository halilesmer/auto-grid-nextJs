---
date: 2026-12-28
author: Claude
type: fix
status: done
pr: [939]
features: [SET-05, USR-02]
areas: [worker, tests]
---

# The worker does not overwrite an unreadable file

## Request
Repair findings 12 and 19 of the software audit (`2026-12-27-software-audit-two-passes.md`). A file that exists but cannot be read must stay unchanged, and the route must report an error.

## Cause
| Finding | Cause | Result before the fix |
|---|---|---|
| 12 | `update_settings` used `{}` when the read of the settings file failed | A partial save answered 200. The file then had only the new value |
| 19 | `users_store` used `[]` when the read of `users.json` failed, also before a write | "Add user" answered 201. The file then had only the new user |

The same cause made "rotate key" and "delete user" answer 404, and the name check for a new user pass.

## Solution
| File | Change |
|---|---|
| `src/utils/atomic_json.py` | New `read_json_for_write()` and `UnreadableFile`. A missing file raises `FileNotFoundError`. A locked file gets 5 attempts in 0.5 s in total |
| `src/api/settings.py` | Read with the new function. Refuse an unexpected structure (not an object, `ZONES` or `SYMBOLS` with a wrong shape). Answer 500 and write a log line |
| `src/api/users_store.py` | All writes read the file fresh. One incomplete entry refuses the write, because the write would drop it. `create_user()` checks the name under the same lock (`name_taken()` is gone) |
| `src/api/users.py` | Answer 500 and write a log line. The calls run in a thread |

The read in a thread lets other requests run. Thus a lock per account now covers read, merge and write of a settings save. Without it, two saves at the same time lost one change (found in review).

A missing file is still an empty file. The first save creates it.

The web app already shows the `detail` text of the error for each of these actions. No new UI text was necessary.

## Why
The read at sign-in (`load_users()`) keeps its old behavior: an unreadable file gives no users and keeps the worker closed. Only the reads before a write are strict.

## Verification
| Check | Result |
|---|---|
| `tests/api/test_unreadable_files_api.py` before the fix | 31 failed, 2 passed |
| The duplicate-name test before its fix | 1 failed |
| Two concurrency tests and one outer-level test before their fix | 3 failed, 34 passed |
| Same file after the fix | 37 passed |
| `pytest tests/unit tests/api` | 1675 passed, 2 skipped |

Not verified: a real file lock on Windows. The tests raise `PermissionError` from `open()`.

## Open points
The same pattern exists at these places. This change does not repair them.

- [x] (closed by `2026-12-29-unreadable-files-leftovers.md`) `api/ui_state.py` (`update_ui_state`): an unreadable state file counts as empty. The write keeps only the new zone state.
- [x] (closed by `2026-12-29-unreadable-files-leftovers.md`) `api/user_prefs.py` and `api/ui_prefs.py`: damaged JSON counts as empty on purpose. The next `PUT` drops all other keys.
- [x] (closed by `2026-12-29-unreadable-files-leftovers.md`) `utils/account_media.py` (`_read_index`): an unreadable index counts as empty. The next upload writes an index without the old items. `claim_account` deletes the media folder when it cannot read the index, also on a short lock.
- [x] (closed by `2026-12-29-unreadable-files-leftovers.md`) `utils/bot_watchdog.py` (`load_persisted`): a damaged `watched_bots.json` counts as empty. The next `watch()` writes only one account.
- [x] (closed by `2026-12-29-unreadable-files-leftovers.md`) `api/users.py` (`list_users`): a damaged `users.json` gives an empty list with status 200. It writes nothing.
- [x] (closed by `2026-12-29-unreadable-files-leftovers.md`) `api/settings.py`: `POST` does not unwrap an old nested `{"settings": {...}}` file, but `GET` does. By code reading, a later `GET` does not show the new values. No test.
- [x] Findings 38 (PR 943) and 63 (PR 955) of the audit are closed.

## Lessons
A function that reads for a decision and a function that reads before a write need different results for an unreadable file.
