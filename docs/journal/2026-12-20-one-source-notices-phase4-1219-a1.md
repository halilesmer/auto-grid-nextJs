---
date: 2026-12-20
author: Claude
type: feature
status: done
pr: [896]
features: [FRM-84, FRM-30, FRM-32]
areas: [worker, frontend, tests, docs]
---

# One source: notices come from the worker (plan 1219-A1, phase 4)

## Request
Phase 4 of plan 1219-A1 (decisions A1.3, A1.11, A1.12). The worker is the only place that compares and remembers. The browser shows what the worker sends. All devices of a user see the same history.

## Solution
| Part | File | Change |
|---|---|---|
| Push | `ws_server.py`, `formation_alarm.py` | The connection manager keeps the user and the key of each connection. After the alarm scan writes a notice, it sends the entries as message `formation_alarm` to the open connections of that user. |
| History routes | `formation_alarm_history.py`, `formation_alarm_db.py` | `GET /api/me/formation-alarm/history?account=&since=` (newest first, `latest_id`, `enabled`) and `DELETE` (clears, sends `formation_alarm_clear`). |
| Browser feed | `alarmFeed.ts`, `FormationAlarmFeed.tsx`, `useAlarmFeedStore.ts`, `useWebSocketManager.ts` | One handler shows the card in each tab. The tab with the Web Lock `grid-formation-alarm-notify` also shows the system notice and plays the sound. |
| History menu | `useFormationAlarm.ts`, `FormationAlarmMenu.tsx` | The menu reads the history from the worker. Clear calls `DELETE`. |
| Removed | `FormationScanRunner.tsx`, `alarmStore.ts`, `alarmHistory.ts` | `compareAlarm`, `flushAlarm`, `comparedHere`, `reportedSinceOpening`, the `notices` message of the BroadcastChannel; `memory` and `history` in `localStorage` (deleted once at the first read). |
| Kept | | The automatic search of the bell products and of "all favorites" with its result in favorites and chart, the Web Lock for one search tab, `fillFromHits` and `offerHits`, the alarm table and rows, the manual search, card, system notice, sound and the lock of the system column, news alerts. |

## Decisions (taken here, inside the plan)
- **Access at each message.** A connection stores the user id and the key. For each message the worker authenticates the key again and checks `can_access_account` for the account of the notice. A key that is no longer valid, or a user who lost the account, gets nothing, also when the connection is still open (the 5 s guard closes it later). The connection can watch another account than the notice: the push goes to all connections of the user, so a tab with no chart account still gets notices if it has a connection. Account numbers go only to the own client of that user.
- **Last seen number.** `localStorage` key `grid-robot-formation-alarm-seen` keeps one number for each user and account. A device without a number (new device, deleted storage) writes the highest number silently and shows no card, because the old history is not news (A1.12 says "after the last entry that this device saw"; a new device has seen none). Numbers never go back after a clear (`AUTOINCREMENT`), so the stored number stays valid.
- **No WebSocket.** `/chart` without a chosen account has no stream. The feed then asks for the history every 60 s (only when the tab is visible). After a lost connection that comes back, it asks once at once.
- **Same card in two tabs at open.** Two tabs that open in the same second can both show the "since the last opening" card. A later tab finds the number already saved. This was accepted: a shared decision between tabs would need a second lock.
- **Worker switch off.** `GET .../history` returns `enabled` (the `FORMATION_ALARM_WORKER` switch). When it is false, Settings › Notifications › Formasyon alarmı shows a warning (tr/en/de, with a hint). Without the history route (old worker) the store does not know the state and shows nothing.
- **Clear sends a message.** `DELETE` sends `formation_alarm_clear` to the connections of the user, so other devices empty their list at once.
- **Batch.** The worker batch (`single` or `many`) is per save of one product. The card for one message uses the count of entries (`batchOf`). The browser summary of a whole scan turn does not exist any more.

## Verification
precheck.sh: catalog ok, worker 1531 passed, lint ok, tsc ok, e2e 6781 passed + 1 flaky (UI-07 tooltips, unrelated). FRM-84 e2e 18 of 18; worker FRM-84 tests 6 api + 1 unit.

`/security-review` (user separation in `ws_server`, the stored key, the history routes, SQL): no finding. Screenshots (13 and 26 inch): `docs/journal/img/1219-a1-4/`.

## Not verified
- No run against the VPS and a real browser with the worker. The live steps are in the catalog entry FRM-84.
- The sound and the system notice need browser permission and a real tab: the e2e tests use stubs for the notification and check only the call.
