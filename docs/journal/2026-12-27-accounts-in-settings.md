---
date: 2026-12-27
author: Claude
type: feature
status: open
pr: [937]
features: [ACC-16, ACC-04, ACC-05, UI-09]
areas: [frontend, worker]
---

# MT5 accounts in the settings window (1227-A2)

## Request
The owner wanted to manage all MT5 accounts from the general settings, to edit and delete all or some of them, and to remove the three-dot button next to the account selector. A comment on the design added: stop the bot from the same list, and offer to stop it when the owner edits or deletes an account whose bot runs. The design (Artifact) was approved on 2026-12-27.

## Decisions
| Code | Decision |
|---|---|
| 1227-A2.1 | Bulk action is delete only. Accounts are edited one by one. |
| 1227-A2.3 | Below 640 px the three-dot menu stays with "add symbol", the refresh interval and the pin. The account items are gone. |
| 1227-A2.4 | `GET /accounts` returns `bot_running` for each account. |

## What changed
- New section Settings → MT5 accounts (`AccountsSection.tsx`, ACC-16). The account dropdown has a last line "manage accounts".
- `AccountActions.tsx` is removed. The account form takes a target account, so it can edit an account that is not selected. It changes the selection only when the edited account was selected or new.
- Edit and delete of an account with a running bot: confirm, `POST /stop`, then continue. When the stop fails, the account stays. The worker still answers 409 for a running bot; this is the guard when the list is stale.
- `POST /stop` stops only the bot process. Positions and pending orders stay at the broker.
- The account form `<dialog>` now claims Escape. Without this, one Escape closed the form and the settings window.

## A stale UI-15 test failed in CI
`chart-topbar-loading.spec.ts`, case "the account list fails to load", still expected the chart top bar. Since PR 933 the page shows only the account picker then. The test passed only when its assertion ran before the error response arrived. It now waits for the error view and expects no top bar.

## Open points
- The worker part works only after the VPS pulled it. Until then the list has no `bot_running`; only the selected account shows "bot running", and a delete of another running account ends with the 409 message.
- The stop of a real MT5 bot from the new list is not verified. The tests use the mock worker.
