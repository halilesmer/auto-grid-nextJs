---
date: 2026-12-17
author: Claude
type: feature
status: done
pr: []
features: [ACC-14, ACC-15]
areas: [frontend, tests]
---

# Account cards in the page center, auto-select

## Request
The project owner asked for two changes on 2026-12-17:

- Show the account choice in the center of each page.
- When only one account exists, select it automatically. Do not ask again. Open the dashboard or the chart directly.

The owner compared five designs in an artifact and approved design C: account cards, with the owner name for the admin, and a blue hover.

## Solution

| File | Change |
|---|---|
| `frontend_nextjs/src/store/useAccountStore.ts` | `setAccounts` selects the account when the list has exactly one account and no account is selected (ACC-14). |
| `frontend_nextjs/src/components/account/AccountPicker.tsx` | New. One card for each account: LIVE/DEMO, name, number, owner (admin only, when users exist). The full card is a button. Hover and focus use the `info` color (ACC-15). |
| `frontend_nextjs/src/app/page.tsx` | The dashboard shows the cards when no account is selected and accounts exist. With no accounts, the old empty card stays. |
| `frontend_nextjs/src/app/chart/page.tsx`, `src/app/stats/page.tsx` | The cards replace the "select an account" alert. A click writes `?account=`. |
| `frontend_nextjs/src/components/backtest/BacktestView.tsx`, `formation/FormationBacktest.tsx` | The same for the grid backtest and the formation backtest. |
| `frontend_nextjs/src/i18n/messages/account.ts`, `hints.ts` | New texts in tr, en and de. |

## Why
The cards show all accounts and their LIVE/DEMO type without an extra click. The owner chose this design from five designs. The top account selector and the account menu stay, because they also hold the add, edit and delete actions.

The auto-select is in the store, because all pages read the selection from the store. The chart, stats and backtest pages copy the selected account into the address. Thus one change covers all pages. An account in the address (`?account=`) still wins.

The tools page (`/tools/grid-risk`) keeps its own alert. Its calculator also works without an account.

## Verification
See the PR: type check, lint, the changed e2e specs and the full pre-PR check.

## Lessons
A non-admin user gets only the own accounts from `GET /accounts` (`worker_python/src/api/accounts.py`). A user with one account thus gets the auto-select too.
