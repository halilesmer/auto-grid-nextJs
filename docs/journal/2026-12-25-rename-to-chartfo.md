---
date: 2026-12-25
author: Claude
type: plan
status: open
pr: [921, 922, 926, 927, 928, 929, 932, 935]
features: [UI-01]
areas: [frontend, worker, ops, docs]
---

# Rename the product to ChartFo (1225-A1)

## Request
The project owner gave the product the new name ChartFo. The old names are "Grid Robot" and "Auto Grid". The rename occurs in small steps.

## Plan
| Step | Content | State |
|---|---|---|
| A1.1 | Visible name: header, tab title, manifest, UI texts (tr/en/de), footer of the formation picture | done, first PR |
| A1.2 | Documents: README, guides, title of the feature catalog, API title and start line in the log of the worker | done, second PR |
| A1.3 | Browser storage: the `grid-robot-…` keys of `localStorage` and `sessionStorage` | done, third PR |
| A1.4 | VPS: tasks `AutoGrid-Start`, `AutoGrid-Update`, `AutoGrid-Tunnel`; MQL5 services and their files | done: code (PR 927), tasks and MQL5 programs on the VPS 2026-12-26, then the support for the old names removed (1225-A3.4) |
| A1.5 | External addresses: GitHub repository and Vercel project | done 2026-12-27 (1227-A1) |

The owner approved the new name in the rule files (`CLAUDE.md`, `hooks/RULES.md`, agents and skills in `.claude/`) on 2026-12-25; it is part of A1.2. The content of the rules did not change. Old journal entries keep the old name.

## Solution of A1.1
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/appName.ts` | `APP_NAME` (from PR 920) has the new name. The header, the bar on the phone, the page metadata and the formation picture use it. |
| `frontend_nextjs/public/manifest.json` | `name` and `short_name` |
| `frontend_nextjs/src/i18n/messages/connection.ts`, `hints.ts` | Name in the three languages |

## Solution of A1.3
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/storageMigration.ts` | New inline script. It moves each `grid-robot-…` entry of the two storages to `chartfo-…`. |
| `frontend_nextjs/src/app/layout.tsx` | The script runs first in `<head>`, before the theme and language scripts read the storage. |
| Stores, hooks, `lib`, tests, catalog | New key and event names. |

- The script moves and does not copy. A copy brings back an entry that the user removed later (connection, alarm rows), keeps the API key two times and can exceed the storage quota.
- If the new key exists, it wins and the old key is deleted. A page with the old code that stays open writes the old keys again. The next load deletes these values.
- If the two values do not fit together, the script deletes the old key first. If the write fails again, it puts the old value back.
- The new prefix is shorter than the old one. Thus a value that fit under the old key also fits under the new key.
- The rule files `frontend.md` and `public-address.md` have the new key name (PR 928, approved by the owner).

## Solution of A1.4
| File | Change |
|---|---|
| `worker_python/ops/windows/vps.ps1`, `tunnel_watchdog.ps1` | They find the task name at run time: `ChartFo-*` if it is registered and not disabled, else `AutoGrid-*`. |
| `setup_vps.ps1`, `bootstrap.ps1` | They register the new names. `setup_vps.ps1` disables the old task of the same job. |
| `rename_tasks.ps1` (new) | It registers each new task from the XML of the old task, compares account, triggers and action, and then disables the old task. `-DryRun`, `-Rollback`. It deletes nothing. |
| `ops/mt5/ChartFo*.mq5` | New names of the four MQL5 files and of their data files. |
| `src/utils/econ_calendar.py`, `trade_sessions.py` | They read the new and the old file names and environment variables. |
| UI texts (tr/en/de) | They name the job and not the task, so the text is correct before and after the change. |

- The pull step of the VPS makes merged code live at once, but git does not rename a Windows task. Thus the code must accept the two names first.
- The order is: this code, `rename_tasks.ps1` on the VPS, new MQL5 files in the terminals, then a change that removes the old names.
- The exit code of `rename_tasks.ps1` is 0 only if each job has exactly one active task. Two disabled tasks mean that the worker does not start at logon.

## Removal of the old names (1225-A3.4)
The table above shows the transition code. The owner asked to remove it immediately after the VPS had the new names.

| File | Change |
|---|---|
| `vps.ps1`, `tunnel_watchdog.ps1` | The task names are constants: `ChartFo-*`. |
| `setup_vps.ps1` | It does not disable tasks with the old names. |
| `rename_tasks.ps1` | Deleted. |
| `econ_calendar.py`, `trade_sessions.py` | They read only the new file names and environment variables. If two calendar files have the same language, only the newest one counts, as before. |

A VPS that still has only the `AutoGrid-*` tasks or the old files does not work with this code. Run `setup_vps.ps1` on it and install the new MQL5 files. Disable the old tasks by hand, or the worker starts two times.

## Why
Some old names are identifiers and not text. A global replacement is dangerous:

| Identifier | Effect of a replacement |
|---|---|
| Order comment `AutoGrid_Z{n}…` | `grid_orders.py` and the backtest find fractal orders with this text. The bot does not recognize open orders and old deals. Keep it. |
| Engine name `Auto Grid` | It makes the file name `settings_<id>_Auto_Grid.json`. If no settings file exists, `load_settings` writes the defaults without zones. Keep it. |
| `localStorage` keys | The browser loses the connection, chart layouts and alarms. A migration must copy the old values first. |
| Names of tasks and services on the VPS | Automatic start, update and news stop until the VPS has the same names. |
| Vercel address | `localStorage` belongs to one address. A new address starts empty. |

"Auto Grid" stays the name of the grid strategy, for example in the chart settings.

## Solution of A1.5
| Item | Change | Measurement |
|---|---|---|
| GitHub repository | New name `chartfo`. GitHub redirects the old name | `git ls-remote` with the old address works on the Mac and on the VPS; the old web address answers 301 |
| Vercel project | New name `chartfo`, new address `chartfo.vercel.app` | The new and the old address give the same build. Vercel shows the repository `halilesmer/chartfo` |
| Old Vercel address | Temporary redirect (307) to the production domain, after the owner moved the devices. The old domain stays in the project, so nobody else can take the name | The start page and `/chart` answer 307 and open ChartFo. The browser storage belongs to one address: enter the connection again; drawings, indicators on a symbol, window positions, theme and language do not move |
| Default addresses in `bootstrap.ps1`, `connect-link.ps1` and the guides | New names | |

Do not create a new repository with the old name: it stops the redirect. The remote addresses of the existing clones and the folder names on the Mac and the VPS keep the old name. The start tasks and the worktrees use these folders.

## Lessons
- The new name contains the word "Chart". A test that searches the link "Chart" without `exact: true` also finds the logo (UI-05, `language.spec.ts`).
- The journal entry of PR 920 (`2026-12-25-account-picker-page`) says that the app name does not change at this time. The owner asked for the rename after that decision. The code 1225-A1 occurs in the two entries with different meanings.

## Verification
- UI-41 (`storage-migration.spec.ts`): 6 of 6 failed before the change and pass after it.
- The new test for the product name (UI-01) failed before the change and passed after it.
- `precheck.sh` before the merge of PR 919 and PR 920: 7045 of 7045 e2e tests passed. After the merge only the affected tests ran locally; CI runs all tests.

## Open points
- [x] A1.4, VPS (2026-12-26): `rename_tasks.ps1` ran without an error. The three `ChartFo-*` tasks are active, the old tasks are disabled, and `ChartFo-Tunnel` ran with result 0. `ChartFoCalendar` writes `chartfo_calendar_de.json` each minute with the same number of events as the old service, and the old service is stopped. `ChartFoTradeSessions` wrote its file. `.claude/rules/worker.md` has the new names.
- [x] A1.4 (2026-12-26): `ChartFo-Start` ran at two starts of the VPS with result 0.
- [x] A1.4 (2026-12-27): `ChartFo-Update` never ran, and this is correct. The task has no trigger. `vps.ps1` starts it only when the worker does not run. The worker itself does the normal updates. The action is the same as the action of the old task, which ran with result 0. The new task was not started for a test, because it restarts the worker and the MT5 terminals.
- [x] A1.4 (2026-12-27): `chartfo_trade_sessions.json` had no BTCUSD, because the script writes only the symbols of the Market Watch. The entry from the old file (2026-11-06, same server, same script) is now in the new file. The 50 symbols that occur in the two files have the same sessions, so the old entry is still valid. `sessions_for` reads all 53 symbols. If the script runs again without BTCUSD in the Market Watch, the entry is lost again.
- [x] A1.4: remove the support for the old names.
- [x] A1.5 (2026-12-27): see "Solution of A1.5".
- [x] A1.5 (2026-12-27): the VPS pulled `147ea9e2` (v0.7.971) through the new repository name at 14:33. The worker and the terminals started again, and the calendar stayed full.
- [x] A1.4 (2026-12-27): the three disabled `AutoGrid-*` tasks are deleted after the approval of the owner. A backup of their XML files is on the VPS.
- [x] A1.5: `.claude/rules/frontend.md` has the new name of the Vercel project. The owner approved this change on 2026-12-27.
- [x] A1.3 (2026-12-26): the owner used a browser that had a saved connection before the rename. The app did not ask for the connection again (UI-41, manual).
- [ ] A phone with the installed app can show the old name until the user installs the app again.
