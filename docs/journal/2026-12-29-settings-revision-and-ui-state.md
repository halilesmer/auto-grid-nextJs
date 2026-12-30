---
date: 2026-12-29
author: Claude
type: fix
status: open
pr: [964]
features: [SET-08, BOT-09, FRM-77, NWS-02]
areas: [worker, frontend, tests]
---

# Settings version check and three UI states

## Request
Repair findings 46, 51, 52 and 53 of the software audit (`2026-12-27-software-audit-two-passes.md`).

## Cause
| Finding | Cause | Result before the fix |
|---|---|---|
| 46 | A save of the zone list had no version check | "Save all" on an old page put back the zones that an other device deleted or paused |
| 51 | `BotControls` had one `loading` and one `error` state for all accounts | A start of account A locked the button of account B and showed its error there |
| 52 | A ref marked a run of `useEnteredTradesSync` as busy until the stopped run ended | The next run returned at once. The state was old until the next M15 candle |
| 53 | The early return of `fetchEvents` did not count as a newer request | The older answer replaced the newer state |

## Solution
| File | Change |
|---|---|
| `worker_python/src/api/settings.py` | `GET` gives `revision`. A save gives `previous_revision` and `revision`. A save with `ZONES` or `SYMBOLS` needs the loaded revision: old value → 409 `SETTINGS_CHANGED`, no value → 428 `UI_OUTDATED`. Nothing is written |
| `worker_python/src/api/models.py` | `SettingsPayload.revision` |
| `store/useSettingsStore.ts` | Holds the revision. `adoptRevision` takes a new value only when the page had `previous_revision` and did not load again since the write was queued (`loadCount`) |
| `lib/settingsWriteQueue.ts` | Writes of one account go one after the other |
| `components/ZoneSettingsPanel.tsx` | `Alert` with "Reload" after a refusal. The inputs stay until "Reload" |
| `app/hooks/useDashboard.ts` | The reference for "unsaved" is cleared when the settings are dropped |
| `components/BotControls.tsx` | Waiting state and error per account. A late answer does not change the state of an other account |
| `hooks/useEnteredTradesSync.ts` | The busy ref is removed. The cleanup of the effect already stops the older run |
| `store/useNewsStore.ts` | Each call raises the request number, also the early return |
| `e2e/live/live.ts`, `trading.spec.ts` | The live test sends the current revision |

## Why
| Decision | Reason |
|---|---|
| The revision is a hash of the stored content. No field and no side file | The bot reads this file (`load_settings`). Its structure does not change. A rollback to an older worker leaves nothing behind. Each writer of the file changes the revision without extra code |
| The empty default file of the bot counts as no file | The bot writes it at its first start. Without this rule, the first save of a new account got 409 |
| The page adopts a revision only from its own base | An old page can save one zone. If it then took the new revision, its next "save all" would pass and put back the deleted zones |
| Only a save with a zone list needs a revision | The check interval and the decision for old orders do not replace the list. An old page can still save them |
| No new revision after a load that overtook a queued write | The review found this case: the load gives the state before the write. The page does not show the write, so its next "save all" must be refused |
| No automatic merge | Decision of the coordinator |

## Verification
| Check | Result |
|---|---|
| New tests before the fix | Worker: 11 failed or error. Frontend: 8 failed |
| Worker tests after the fix (in the precheck) | 2269 passed, 2 skipped |
| `scripts/features/precheck.sh` | OK: catalog, worker, lint, tsc, e2e 7245 passed, 0 failed, 0 flaky |

Not verified: a real worker and a real account.

## Open points
- [x] (closed by `2026-12-29-five-audit-leftovers.md`) A single-zone save from an old page still writes its zone. It can put back a zone that an other device deleted. This is the decision for `POST /zone`.
- [ ] An old worker gives no revision: there is no check until the VPS has the new version.
- [ ] A tab that was open before this change cannot "save all" after the worker update. It shows the English text of the worker until a reload.

## Lessons
A version check needs a rule for who can take the new version. A response with only the new value lets a stale page become current without the data.
