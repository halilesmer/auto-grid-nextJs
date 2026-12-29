---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [955]
features: [SYM-01, BOT-01, LOG-02, UPD-01, UPD-02, VPS-09, ANA-13, ANA-04, ACC-02, MET-03]
areas: [worker]
---

# Process and connection defects of the worker (1227-A3.25–27, .31, .32, .34, .54–56, .62, .63)

The audit `2026-12-27-software-audit-two-passes.md` found these defects.

| No. | Cause | Fix |
|---|---|---|
| 25 | The connect and the symbol read were two separate threads with no common lock | `read_account_symbols` holds the MT5 lock for both. `/start` and the background fetch use it |
| 26 | The return code of the stash restore after the pull was ignored | A failed restore gives a failed update. Then the worker does a hard reset to the pulled commit and installs changed packages (decision 1228-A10.2) |
| 27 | Text files were read without an encoding | `utf-8` in `ws_server`, `bot_manager`, `bot_control`. A test examines all `open()` calls of `src/` |
| 31 | A late reader result had no age limit | It is used only if the job started at most 120 s before |
| 32 | The early exit compared only the login | It also compares the server and LIVE/DEMO (decision 1228-A10.3, corrected). A different server gives a new login, as before (ANA-13). A different account type gives an error to a data query, without a change of the account. If the bot of the account runs, a data query does not log in again for a different server name |
| 34 | "Clear logs" read only the account folder | It also empties `mt5_terminal/*.log` |
| 54 | `/start` for a healthy bot connected with a login | It returns before the connect |
| 55 | A restart was possible during a pull | `/system/restart` takes the update lock. If the lock is busy, it answers 409 |
| 56 | The age of each cache entry was the age of the file | Each account has its own time in the key `__fetched_at__`. Old entries keep the file time |
| 62 | A failed update check answered 200 | It answers 503 with the reason. The existing error message of the UI shows it |
| 63 | Two writes of `accounts.json` had no common lock | All writers use `accounts_write_lock()`. An unreadable file is not written |

## Behavior that changes on the live worker
- An update whose local change conflicts is reported as failed. The change stays in the stash `auto-stash-before-pull`. The worker does not apply it again. The next update turn completes pip and the restart.
- `/start` for a healthy bot does not touch MT5 and does not refresh the symbol list.
- The restart button gets 409 while an update runs.
- `GET /system/update/check` can answer 503. The test that expected 200 with an `error` field was wrong and changed.
- "Clear logs" also empties the copies of the MT5 terminal logs.

## Limits
- With the same login, server and account type, the password is not examined. Only a new login can examine it, and a login can disconnect a running bot.
- The restart lock is only in `/system/restart`. The restart after an update can still overlap a pull that starts in the 1.5 s before the exit.
- If the hard reset fails (for example a locked file), the conflict markers stay. A person must repair the tree on the VPS.
- `ops/windows/vps.ps1` restarts the worker also after a failed update. Its message says "old version", which is not correct after a failed stash restore.
- A reader job that runs more than 120 s is always run again.
- Not examined on the VPS: the code page, and the session of a running bot with a real terminal.
