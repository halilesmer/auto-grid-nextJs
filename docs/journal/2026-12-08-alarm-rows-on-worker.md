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

## Main CI failure after the merge (1208-A2)
- Symptom: the `tests.yml` run of the merge commit `de11a0b8` (run 48031266069) failed in `formation-alarm-rows-sync.spec.ts:69`, in the first try and in the retry. The test waits until the old `enabled` field is removed from `localStorage`. The same test passed in the PR run.
- Reproduction: the test alone, `--repeat-each=30 --workers=6`: 21 of 30 failed. Some runs failed one step earlier: the worker did not get the rows in 7 s.
- First hypothesis (rejected): a second write to `formation_alarm_rows` leaves the status at `saving`, so `retireLegacyRows` is not called. Console logs in a temporary copy of the test showed the opposite: in each failed run there is one write, the status is `saved`, `retireLegacyRows` runs, and at the end `localStorage` holds only `{"account":"1001"}`.
- Cause: time, not the product. The mock worker runs in the Playwright worker process. Under load it answers late: from the page load to the clean-up took up to 13 s, the PUT alone up to 9 s. Console events of two different tests arrived in the test process in the same millisecond, so the test process itself was late. The default `expect` timeout is 7 s. With `formationAsk: 'manual'` (no automatic chart scan) the failure rate was the same (2 of 12 against 1 of 12), so the chart scan is not the cause.
- Fix: in `formation-alarm-rows-sync.spec.ts` the six `expect.poll` calls that wait for a way through the mock worker use `ROUND_TRIP = { timeout: 20_000 }`. All seven tests of the file have `test.slow()` now: two tests call `openMatrix` (a wait of up to 30 s) inside the default test timeout of 30 s. The test "Vor dem Lesen aus dem Worker wird keine Zeile geschrieben" delays `GET /me/prefs` by 12 s instead of 6 s: under load `openMatrix` alone took more than 6 s, so the click came after the read and the test lost its condition. 12 s stays below the read timeout `PUT_TIMEOUT_MS` (15 s). The assertions did not change.
- Evidence: whole file, `--repeat-each=20 --workers=6 --retries=0`: before the last two changes 6 and then 3 of 140 failed (test timeout, then the late click); after them 140 of 140 passed.

## Open
- Two devices that write: the last write wins, and it writes the rows of all accounts. A tab that stayed open does not read the worker again before its next write. The other personal settings behave the same way.
- After the deployment, the first device that has rows uploads them. Rows of a second device are only in its backup key.
- A reconnect while a row write is in progress can load the old worker value. The other personal settings behave the same way.
- Eye check on two devices of the project owner is not done.
