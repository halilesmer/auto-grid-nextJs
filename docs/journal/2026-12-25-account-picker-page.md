---
date: 2026-12-25
author: Claude
type: feature
status: open
pr: [920]
features: [ACC-15, ACC-02, UI-39]
areas: [frontend]
---

# Account picker as a page of its own (1225-A1)

## Request
The owner sent a phone picture of `/chart` without an account and asked for a better design, then also for the web page. The design (Artifact, telephone and web) was approved on 2026-12-25.

## Cause
| Defect | Cause |
|---|---|
| On the phone the orange button hid the top bar and the menu. The page then had no way out. | `PhoneToggle` operated also when there was no chart. |
| The alarm, the range and the account list were shown but had no use without an account. | The page used the bars of a page with an account. |
| Cards on the phone were 220 px wide and 159 px high; the number was shown two times when the account name is the number. | Card layout for a wide screen. |
| The title had a different height on each page (104, 161, 212 and 226 px). | Each page put the picker below its own bars. |

## Why
| Code | Decision |
|---|---|
| 1225-A1.6 | The bars are absent and no menu item is active until an account is selected. The page is not open before that. |
| 1225-A2.1 | The selection opens the page that the menu selected. |
| 1225-A2.2 | A row "add new account" is below the list. |
| App name | The name in the app stays "Grid Robot". The design shows a different name. The owner decided not to change the name at this time. |

## Lessons
- `AccountSelector` loaded the accounts, the users and the settings of the dashboard. The control bar is now absent without an account, so `app/page.tsx` loads them.
- The account form is one window in the root layout (`AccountFormHost`, `useAccountFormStore`). "Edit the existing account" selects an account. The picker then goes away, and a form inside the picker would go away with it.
- The dialog stays mounted and only its content is mounted for each use. If the dialog is mounted open, React StrictMode closes it: the cleanup calls `close()`, and the late `close` event ends the form.
- `/backtest`: `BacktestTabs` shows the picker in place of the tabs. Before, each tab had its own picker.
- `/chart?account=<unknown>` keeps the bar, the account list and the alarm menu. The tests of the alarm menu without an account use this address. The bell of the app bar (UI-40, PR 919) stays on the picker page, because the alarm operates on each page.
- The first full check found one more test of the old layout (`control-bar.spec.ts`, UI-09: control bar without an account). Search for `page.reload()` after `dashboard.open()` when the state without an account changes.
- A manual build for the mocked e2e tests needs `NEXT_PUBLIC_E2E_SWITCHES=1` (see `playwright.config.ts`). Without it the tests that wait for `data-favorites-scan-ms` fail.

## Verification
The new tests of ACC-15 failed before the change and pass after it. Pictures at 390 × 664, 844 × 390, 800 × 1000 and 1440 × 900 were examined in light and dark. There was no horizontal overflow.

## Open points
- [ ] The owner examines the page on a real phone and on the web.
