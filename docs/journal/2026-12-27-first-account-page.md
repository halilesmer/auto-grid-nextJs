---
date: 2026-12-27
author: Claude
type: feature
status: open
pr: [933]
features: [ACC-15, ACC-02, UI-39]
areas: [frontend]
---

# Page for a user without accounts (1227-A1)

## Request
The owner saw the old empty dashboard ("no account selected") and asked for the design of the account picker there. The design (Artifact) was approved on 2026-12-27.

## Cause
The account picker (1225-A1) opened only when the list had at least one account. A new user has no account and thus got the old bars with the text "select an account above". The four pages had this defect. The same text came when the worker did not send the list, thus a user with accounts could think that the accounts were deleted.

## Decision
| Code | Decision |
|---|---|
| 1227-A1.1 | Without accounts the picker page shows one row, "add new account". The first saved account opens the page. |
| 1227-A1.2 | Dashboard, Chart, Statistics and Backtest use the same page. |
| 1227-A1.3 | If the list did not arrive, the page says so and shows "try again". It does not show "add new account", because the user possibly has accounts. |

## Lessons
- An empty list has two meanings. `useAccountStore.accountsLoaded` tells them apart: it is true only after an answer of the worker.
- Each page kept its own "first try done" state. With an empty list each menu click thus showed "loading" again. The pages now also use `accountsLoaded`.
- The chart and the statistics write `?account=` into the address, thus a reload has an account but possibly no list. The page must look at the list and not only at the selection (found in the review). If the worker has no accounts, the old account leaves the address. Otherwise the page says "account not found" after the first account is saved.
- `fetchAccounts` clears the selection when the list is empty: the last account can be deleted on a different device.
- `UI-01` ("Navigation und Version") opened the dashboard without an account list and expected a marked menu item. The picker page only outlines the target (ACC-15), thus the test now selects an account first.
- Each user needs an own MT5 terminal on the VPS (`docs/mehrbenutzer.md` §3). Without a free terminal the user cannot save the first account.

## Verification
The new tests of ACC-15 failed before the change and pass after it. Type check and lint have no errors.

## Open points
- [ ] The owner opens the pages with the key of a user without accounts.
