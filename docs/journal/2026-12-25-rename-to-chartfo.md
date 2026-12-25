---
date: 2026-12-25
author: Claude
type: plan
status: open
pr: [921, 922]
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
| A1.3 | Browser storage: the `grid-robot-…` keys of `localStorage` | open |
| A1.4 | VPS: tasks `AutoGrid-Start`, `AutoGrid-Update`, `AutoGrid-Tunnel`; MQL5 services and their files | open, together with the owner |
| A1.5 | External addresses: GitHub repository and Vercel project | open, last step |

The owner approved the new name in the rule files (`CLAUDE.md`, `hooks/RULES.md`, agents and skills in `.claude/`) on 2026-12-25; it is part of A1.2. The content of the rules did not change. Old journal entries keep the old name.

## Solution of A1.1
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/appName.ts` | `APP_NAME` (from PR 920) has the new name. The header, the bar on the phone, the page metadata and the formation picture use it. |
| `frontend_nextjs/public/manifest.json` | `name` and `short_name` |
| `frontend_nextjs/src/i18n/messages/connection.ts`, `hints.ts` | Name in the three languages |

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

## Lessons
- The new name contains the word "Chart". A test that searches the link "Chart" without `exact: true` also finds the logo (UI-05, `language.spec.ts`).
- The journal entry of PR 920 (`2026-12-25-account-picker-page`) says that the app name does not change at this time. The owner asked for the rename after that decision. The code 1225-A1 occurs in the two entries with different meanings.

## Verification
- The new test for the product name (UI-01) failed before the change and passed after it.
- `precheck.sh` before the merge of PR 919 and PR 920: 7045 of 7045 e2e tests passed. After the merge only the affected tests ran locally; CI runs all tests.

## Open points
- [ ] A1.3 to A1.5.
- [ ] A phone with the installed app can show the old name until the user installs the app again.
