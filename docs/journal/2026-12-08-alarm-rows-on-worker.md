---
date: 2026-12-08
author: Claude
type: decision
status: open
pr: [782]
features: [FRM-52, USR-15]
areas: [frontend, tests]
---

# Alarm rows and Favorites switch on worker

## Request
Decision 1208-A1 of the project owner: the own alarm settings of a symbol must be the same on every device. Move the symbol rows and the Favorites switch from the browser to the worker.

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/alarmRows.ts` | New. Format of the `user_prefs` key `formation_alarm_rows`, reading and removal of the old browser fields. |
| `frontend_nextjs/src/lib/formation/alarmStore.ts` | `enabled`, `rules`, `favoritesEnabled` come from the worker value. `memory`, `history`, `account` stay in `localStorage`. |
| `frontend_nextjs/src/store/useUserPrefsStore.ts` | Loads and writes the new key. One-time upload of old rows. 8 KB check before the write. |
| `frontend_nextjs/src/components/formation/FormationScanRunner.tsx` | The effect that filled rows without a rule is removed. The upload fills them. |
| `frontend_nextjs/src/i18n/messages/hints.ts` | `formation.alarm.cell.own.note` no longer says "only in this browser". |
| `frontend_nextjs/src/i18n/messages/formation.ts` | `formation.alarm.rest.gone.note`: the history stays in the browser, the alarm settings on the server. |

The worker code did not change: `PUT /api/me/prefs/{key}` accepts the new key. The key belongs to the user of the API key.

| Case at load | Result |
|---|---|
| Worker has the key | The worker value applies. Different old rows go to `localStorage` key `grid-robot-formation-alarm-rows-backup`, then the old fields are removed. |
| No key, the browser has rows | Upload once, then remove the old fields. |
| No key, the browser has no rows | Nothing is written. |
| The old rows belong to a different user (`grid-robot-chart-prefs-owner`) | No upload, no removal. The owner is noted in `grid-robot-formation-alarm-rows-owner`; the rows upload when that user loads. |
| The worker value is not read yet | The alarm does not scan. A change of a row is refused with a message. |

## Why
- Size. Measured with `json.dumps` of the worker: one row as `enabled` plus `rules` object is about 140 bytes, so 8 KB hold about 57 rows for all accounts together. One row as a number (5 bits) is about 14 bytes; the API test writes 400 rows. The limits of `user_prefs.py` did not change.
- The old fill effect is removed because a failed write restores the old value. The effect then wrote again, without end.
- The review found that a second user in the same browser removed the only copy of the first user's rows. The rows now stay.
- Rejected: a merge of the old rows of each device. A row that the user removed on one device would come back from the old storage of another device.

## Open
- Two devices that write: the last write wins, and it writes the rows of all accounts. A tab that stayed open does not read the worker again before its next write. The other personal settings behave the same way.
- After the deployment, the first device that has rows uploads them. Rows of a second device are only in its backup key.
- A reconnect while a row write is in progress can load the old worker value. The other personal settings behave the same way.
- Eye check on two devices of the project owner is not done.
