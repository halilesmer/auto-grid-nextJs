---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [941]
features: [SET-07]
areas: [frontend, tests]
---

# No settings save before the settings are loaded

## Request
Repair findings 8 and 39 of the software audit (`2026-12-27-software-audit-two-passes.md`). Examine findings 49 and 50. The worker does not change.

## Cause
| Finding | Cause | Result before the fix |
|---|---|---|
| 8 | The store did not record that a load failed. `setZones` made a settings object from nothing | A save after a failed `GET /settings` replaced all stored zones of the account |
| 39 | `setGlobalSettings` made a settings object with no zones | The same as finding 8 |
| 49 | The answer of a save was used without a check of the selected account | The values of account A became the reference, or the check interval, of account B |
| 50 | The dashboard took the reference for "changed" from the old store value before the new load ended | After a return to the page, a change from another place showed as "unsaved" |

## Solution
| File | Change |
|---|---|
| `store/useSettingsStore.ts` | New state `load` (loading or failed) and `settingsLoadedFor()`, the one gate for a save. `setZones` and `setGlobalSettings` do nothing before a load. `mergeAndSaveSettings` throws |
| `hooks/useAccountSettings.ts` | Loading and failure are in the store. `retryLoad()` asks again. The request has a timeout of 30 s |
| `hooks/useZoneActions.ts`, `components/SettingsForm.tsx` | Ask the gate before a write, and again before they use the answer |
| `app/hooks/useDashboard.ts` | Same check for "save all". The reference waits for the end of the load |
| `components/ZoneSettingsPanel.tsx`, `app/page.tsx`, `SaveSettingsBar.tsx` | A failed load shows the error text of the worker and "try again" (existing `Alert` and `Button`). "Add symbol" and the save buttons are off, and their hints say why |

## Why
The gate is at the start of each user action, not in `zoneApi.saveSettings`. A save that started for account A must end, also when the user changes to B before the request goes out.

A reload of an account that was loaded before can fail. Then the gate stays open and no error shows. A "try again" would delete the unsaved changes.

## Verification
| Check | Result |
|---|---|
| `settings-load*.spec.ts` before the fix | Each new test failed, findings 49 and 50 included |
| The statistics page after a failed dashboard reload (found in review), before its fix | 1 failed |
| `scripts/features/run.sh SET-07` after the fix | 11 passed |
| `npx tsc --noEmit`, `npm run lint` | 0 errors |
| `scripts/features/precheck.sh` | OK: 7126 passed, 0 failed, 3 flaky. Two of them were the new store tests (cause: the memory storage came too late for a store that another file had loaded). Fixed in the test, then 4 passed with such a file first |

Not verified: a real worker and a real account.

## Open points
- [ ] Findings 9 and 46 (two writers of the full zone list) stay open. They are a later step.
- [ ] A failed reload of an account that was loaded before stays silent on the dashboard. The reference for "changed" is then the value in the store. Unsaved changes from before show as saved, and the save button is off until the next change. The code before this change did the same.
- [ ] The symbol counter shows 0 after a failed load.

## Lessons
Run a test that imports a store also with `NODE_OPTIONS=--no-experimental-webstorage`. Node 22 in CI has no `localStorage`; a newer local Node has one. The first CI run failed in all four e2e parts for this reason.

"Loaded and empty" and "not loaded" need different states. A setter that makes an object from nothing hides the difference.
