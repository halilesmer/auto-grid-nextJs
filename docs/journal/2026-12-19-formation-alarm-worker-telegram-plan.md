---
date: 2026-12-19
author: Claude
type: plan
status: done
pr: [888, 889, 891, 892, 894, 896, 897, 899]
features: [FRM-30]
areas: [worker, frontend, tests, ops]
---

# Plan: formation alarm on the worker, Telegram channel

## Request

The project owner wants two items (1219-A1):

1. A Telegram message for each formation alarm, with the same content as the browser notice.
2. The alarm scan runs on the worker. It runs when no browser is open, for each user who set an alarm.

The plan is approved (project owner, 2026-12-19). It has seven PRs: this plan entry and six phases. Each phase runs in its own session and ends with its own PR.

Plan page with the flow animation, the measurements and the sources: `https://claude.ai/artifact/YVYX9TrGawBX2itpoeqMXk`.

## Facts at the start (origin/main 026e63b0)

| Item | Fact |
|---|---|
| Scan | Only in the browser. `FormationScanRunner` (root layout) scans the alarm products at each new M15 candle, in one tab (Web Lock). |
| Alarm settings | On the worker, per user: `formation_alarm`, `formation_alarm_rows`, `analysis_trend`, `formation_rules` in `data/user_prefs_<user>.json`. |
| Alarm memory and history | In `localStorage` of each device. Two devices keep two memories. |
| Notice | Card, system notice (service worker) and sound, only in an open page. No push subscription. The worker has no notice channel and no runtime HTTP client. |
| Scan core | `runScan` → `FormationContext` → `scanFormations` already runs in a Web Worker. It has no browser or store imports. |
| Account id | The worker account `id` is the MT5 login number (`useAccounts.ts`, `accounts.py`). |
| Candles | `market_sync.get_rates()` serves `GET /market/{id}/rates` and can be called in the worker process. |
| Access | `can_access_account(principal, account_id)` in `access.py` is a pure function. |
| Update | `self_updater.py` runs `pip install -r requirements.txt` when the file changes, without admin rights. |

## Measurements (Mac, 2026-12-19)

| Check | Result |
|---|---|
| 818 golden scans (110 fixtures, 4 cut points, 2 trend settings) in Node 26.7 with native type stripping and a `registerHooks` resolve hook | 818 of 818 hashes equal to `formation-scan-golden.json` |
| Same 818 scans in Deno 2.9.7 (import map for `@/`, `--unstable-sloppy-imports`, only `--allow-read`) | 818 of 818 equal |
| Full scan of one product, five timeframes (three page scans of the golden spec), Node | 0.7 s to 1.4 s each |
| `alarm.ts`, `alarmScope.ts`, `alarmPersonal.ts`, `alarmRows.ts`, `requests.ts`, `i18n/translate.ts` outside the browser | All load. `translate('de', 'formation.alarm.system.valid', …)` gives the browser text. |

Not measured: the VPS CPU, Deno on Windows.

## Decisions

| Code | Decision | By | Date |
|---|---|---|---|
| 1219-A1.1 = A1 | The scan runs in Deno. Deno comes from pip (`deno` in the requirements files, fixed version). Fallback A2: Node from pip (`nodejs-wheel-binaries`) with a resolve hook. | project owner | 2026-12-19 |
| 1219-A1.2 | One shared bot. The project owner makes it with BotFather. The token is only an environment variable on the VPS. Each user links one chat with a one-time code (`t.me/<bot>?start=<code>`, valid 10 min, used once, the worker keeps only a hash). | project owner | 2026-12-19 |
| 1219-A1.3 | One source: after phase 4, only the worker compares and notifies. The browser gets the notices from the worker. The automatic browser search of the alarm products for display stays. | project owner | 2026-12-19 |
| 1219-A1.4 | Telegram is a new channel column of the alarm matrix, after "Ses" (mask bit 9, set = on). The column is locked while no chat is linked. "Hepsi" includes it. Design first (phase 3). | project owner | 2026-12-19 |
| 1219-A1.5 | Message: the title is the text of the browser system notice. Then form, side, timeframe, account name and broker time; entry, stop and target when a trade block exists. Button "Grafikte aç". The link has no account id; it has the id of the history entry. No chart image. | project owner | 2026-12-19 |
| 1219-A1.6 | Scope: only the formation alarm. "Position closed" (1216-A9.7.2), news alerts and a chart image come in later plans and use the same channel. | project owner | 2026-12-19 |
| 1219-A1.7 | Max. 50 alarm products for each user (worker setting; phase 0 measurement sets the final number). When the candles of an account cannot be read in 3 rounds in sequence (error or missing data; a closed market does not count), one message "alarm durdu"; when it recovers, one message "yeniden çalışıyor". | project owner | 2026-12-19 |
| 1219-A1.8 | No Web Push: a fully closed desktop browser does not get push messages. | project owner | 2026-12-19 |
| 1219-A1.9 | Telegram is open to all users. Each user gets notices only for accounts that the user can access. The worker checks this at each scan. | project owner | 2026-12-19 |
| 1219-A1.10 | The message uses the language preference of the user (tr/en/de) and the browser texts (`translate.ts`). | project owner | 2026-12-19 |
| 1219-A1.11 | The notice history is on the worker: the last 100 entries for each user and account. All devices show the same history. The old device history is not moved. | project owner | 2026-12-19 |
| 1219-A1.12 | When a page opens, the card "since the last opening" shows the worker entries after the last entry that this device saw. | project owner | 2026-12-19 |
| 1219-A1.13 | The Telegram link is in a new tab "Telegram" of Settings › Notifications. | project owner | 2026-12-19 |

## Phases

| Phase | PR content | Catalog | Session |
|---|---|---|---|
| P | This plan entry | — | coordinator |
| F0 | Runtime and scan service | FRM-80 | Sonnet/medium |
| F1 | Alarm scan on the worker | FRM-81 | Sonnet/medium; security review Opus/high |
| F2 | Telegram channel (worker) | FRM-82 | Sonnet/medium; security review Opus/high |
| F3 | Design, then UI | FRM-83 | Sonnet/medium |
| F4 | One source: browser notices from the worker | FRM-84, text of FRM-30 | Sonnet/medium; security review Opus/high |
| F6 | Live test on the VPS, documents | — | coordinator |

If a catalog number is used by other work first, the PR takes the next free number.

### F0 · Runtime and scan service

Change:

- `worker_python/requirements.txt` and `requirements-dev.txt`: `deno`, one fixed version (CI and VPS use the same).
- `frontend_nextjs/scan-service/main.ts` and `deno.json`: one JSON object for each line on stdin and stdout. Commands: `ping`, `plan` (the candle ranges, from `formationRequests`), `scan` (`runScan`). When stdin closes, the service stops.
- `frontend_nextjs/src/lib/analysis/rateColumns.ts`: move the candle conversion (`columns()`) from `useMarketRates.ts` into a pure module. The browser and the service use the same function.
- `worker_python/src/utils/scan_service.py`: start, stop, time limit for each job, restart after a crash (max. 5 in 30 min). Deno permissions: read only `frontend_nextjs/`; no network, no write, no environment.
- Admin routes: `GET /api/system/scan-service` (state, Deno version, job times) and `POST /api/system/scan-service/measure` (one scan of one product of one account with real candles; no alarm).
- `worker_python/tests/test_scan_service_golden.py`: the 818 golden scans with the Deno from pip give the same hashes.

Do not change: the browser alarm, the formation rules, the candle read path (`market_sync`, `mt5_reader`).

The service does not connect to a network. The worker reads the candles in its own process (`market_sync.get_rates`, with paging and `clean`) and puts them into the job.

Done when: the golden test passes in CI; after the VPS update the state route says ready; the measure route gives the time of one real product.

### F1 · Alarm scan on the worker

Change:

- `worker_python/src/utils/formation_alarm.py`: scheduler (check each 30 s; M15 slot from the broker clock of each account), job list, candle cache (a timeframe without a new candle is not read again, as in the browser). No new M15 candle (closed market): no scan of that product.
- `worker_python/src/utils/formation_alarm_db.py`: `data/formation_alarm.sqlite`, pattern of `entered_trades_db.py`. Tables: memory (user, account|product), history, outage state.
- Users from `users_store`; settings from the preference file of each user (`formation_alarm`, `formation_alarm_rows`, `analysis_trend`, `formation_rules`, `locale`); favorites from the account file. A public read helper in `user_prefs.py`.
- Service command `evaluate`: `effectiveRule` and `evaluateAlarm` from the browser files. A product seen for the first time is stored without a notice, as today.
- The same account, product, trend setting and rule setting is scanned once. Each user compares the result with the own memory.
- Access: `can_access_account` at each scan. A row of an account without access is skipped.
- Switch `FORMATION_ALARM_WORKER`. It is on by default if the phase 0 measurement is good.
- State route: products for each user, time of the last round, last notices.

Do not change: the browser alarm (it runs in parallel), the format of the preference files (the worker only reads them).

Tests (pytest, real Deno, fake candles): first view without a notice; one notice for a new transition; no repeat after a restart; no scan after access is removed; two users, same product: one scan, two comparisons; no comparison with missing candles; limit of 50 products.

Done when: the tests pass; `/security-review` is clean; on the VPS the state route shows the round time and the first history entries.

### F2 · Telegram channel

Change:

- `worker_python/src/utils/telegram_bot.py`: standard library (`urllib`), no new dependency. `getMe`; long polling (`getUpdates`, the offset is kept in a file); `/start <code>` links, `/stop` unlinks, other messages get a short help text; unknown chats are ignored.
- Outgoing queue (SQLite): min. 1 s between two messages to one chat; on 429 wait for the given time; on 403 (the user blocked the bot) the link becomes inactive.
- `worker_python/src/api/telegram.py`: `GET /api/me/telegram`, `POST /api/me/telegram/link`, `POST /api/me/telegram/test`, `DELETE /api/me/telegram`. `GET /api/me/formation-alarm/entry/{id}` for the link of the button.
- The message text comes from the service command `format`, in the language of the user. Button URL: `APP_PUBLIC_URL/chart?alarm=<entry id>`.
- TypeScript: mask bit 9 (`telegram`, set = on) in `alarmRows.ts`, field `telegram` in `AlarmPrefs`. Old values read as off.
- Without a token, Telegram is off and the state says "not set up". Nothing else changes.
- `docs/windows_start_guide.md`: BotFather steps and `setx`.

Do not change: the UI (phase 3), card, system notice and sound.

Tests: link (code time limit, single use, code of another user), `/stop`, rate limit, 429, 403, no token, no account id in a message, mask round trip.

Done when: the tests pass; `/security-review` is clean; with the token on the VPS a test message arrives on the phone.

### F3 · Design, then UI

- Design page first: the Telegram tab in four states (not set up, not linked, code waiting, linked), test message, unlink; the matrix column and its lock; a message preview. Code only after the project owner approves the design.
- `NotificationsSection.tsx`: new tab. `AlarmMatrix.tsx`, `alarmScope.ts`: Telegram column, locked while no chat is linked.
- The link `/chart?alarm=…` reads the entry from the worker and opens product, form and timeframe. Between phase 2 and phase 3 the link opens only the chart page.
- i18n tr/en/de and a hint for each button and field (`hints.ts`).
- `e2e/fixtures/mock-worker.ts`: the new routes. e2e tests: link flow, lock, mask.

Do not change: the column order and behavior of the matrix (1215-A1); screen sizes 13 to 26 inch.

The design session can run while phases 1 and 2 run (design page only, no repository files).

Done when: the design is approved; `precheck.sh` passes; screenshots are in the PR.

### F4 · One source

Change:

- `ws_server.py`: keep the user of each connection. The worker pushes a new notice to the open connections of that user (message `formation_alarm`).
- `GET /api/me/formation-alarm/history?since=…`, `DELETE` (clear).
- Frontend: WebSocket message → card, system notice and sound (from the channels of the row; system notice and sound only in the tab that holds the lock).
- On page open: the entries after the last entry that this device saw → card "since the last opening".
- `FormationAlarmMenu` shows the worker history.

Remove (closed list):

- The alarm comparison in `FormationScanRunner`: `compareAlarm`, `flushAlarm`, `comparedHere`, `reportedSinceOpening`.
- The alarm memory (`memory`) and history (`history`) fields in `localStorage`: removed once.
- The BroadcastChannel message `notices`: the WebSocket replaces it.

Keep:

- The automatic search of the bell products, and of the favorites when "all favorites" is on, and its result in the favorites and on the chart (FRM-30, 1218-A1).
- The search in one tab with the Web Lock.
- The fill of "Girdiklerim" (`fillFromHits`, `offerHits`; FRM-77, FRM-79).
- The alarm matrix, its rows and the favorites switch (worker preferences).
- The manual search (chart and favorites).
- Card, system notice, sound, and the lock of the system column without browser permission.
- News alerts (NWS-03): separate, no change in this plan.

Tests: WebSocket notice with sound in one tab and only a card in the other tabs; card on open; same history on two devices; old `localStorage` fields removed once.

Done when: `precheck.sh` passes; `/security-review` (`ws_server`) is clean; with an open browser the card and the Telegram message arrive together.

### F6 · Live test and close

- On the VPS with DEMO account A: candle → scan → Telegram message with the browser closed; card "since the last opening" on open; round time in the state route; "alarm durdu" when a terminal is closed. No test opens a trade.
- `docs/proje_dosya_krokisi.md`: the new process and flow.
- This entry: `status: done`, open points.

## Manual steps of the project owner

| Step | When |
|---|---|
| Make the bot with BotFather. Do not give the token to Claude. | Before phase 2 |
| On the VPS, as for `WORKER_API_KEY`: `setx TELEGRAM_BOT_TOKEN "…"` and `setx APP_PUBLIC_URL "…"`, then restart the worker. | After phase 2 is merged |
| Approve the design. | Phase 3 |
| Link Telegram, turn on the bell of one product on DEMO account A, close the browser. | Phase 6 |

## Why

The browser already runs the scan in a Web Worker, so the scan core has no browser dependency. The worker can run the same TypeScript files, and the browser and the worker give the same result. The project goal is a minimal difference between the browser, the backtest and the live system.

Deno comes from the official pip package. The update path of the worker installs it, so the VPS needs no manual install and no admin rights. Its permissions keep the scan process away from the network and from `configs/`, where the MT5 passwords are.

Rejected:

| Option | Reason |
|---|---|
| A2 Node from pip | Unofficial package, no permission model by default. It stays the fallback. |
| D V8 in Python (mini-racer) | Needs a bundle step for each change; a long scan blocks the API process. |
| B Port to Python | Approx. 26,000 lines twice; each rule change twice. |
| C Headless browser on the VPS | Heavy, fragile, one tab and one key for each user. |
| E Cloud cron (Cloudflare Workers) | 10 ms CPU for each trigger on the free plan; a scan takes approx. 1 s. |
| Single executable (Deno compile, Bun compile, Node SEA) | A build and a release step more, with no gain over pip. |

## Risks

| Risk | Action |
|---|---|
| The VPS CPU is too slow. | Measure route in phase 0; one scan for each product; limit for each user; a second service process if necessary. |
| Deno behaves differently on Windows. | CI runs on Linux. Phase 0 is done only when the VPS says ready. Fallback A2. |
| The MT5 terminal of an account is closed. | No comparison without candles, memory stays; "alarm durdu" after 3 rounds. |
| Candle reads of the chart and of the worker at the start of an M15 candle. | Same reader; round time in the state route. |
| The worker restarts at each update. | Memory and queue in SQLite; the first round reads the candles again. |
| Privacy | No account id in messages or links. |

## F6 result (live test, 2026-12-20 to 2026-12-22)

| Check | Result |
|---|---|
| Worker state (2026-12-20) | `FORMATION_ALARM_WORKER=1`, `TELEGRAM_BOT_TOKEN` and `APP_PUBLIC_URL` are set. `GET /api/system/formation-alarm`: enabled, running, one administrator with 14 products. `GET /api/me/telegram`: linked. |
| Test message | Sent two times (`POST /api/me/telegram/test`). The project owner received it on the phone. |
| First real notice (2026-12-22, 08:19 UTC) | One turn: 14 products, 117.8 s (approx. 8.4 s for each product), not longer than the M15 slot. 20 notices in the history. Telegram: one summary message (20 notices, rows `merged`) and one message "alarm runs again". The project owner received both. |
| Turn time | 117.8 s for 14 products on the VPS. The Deno `scan` command takes 1.7 s to 5.7 s for each product. |
| Button "Grafikte aç" | On the public app, a link of the summary opens the correct product, form and timeframe (project owner, 2026-12-22). Local check: `/chart?alarm=12` opens EURCAD, CDT, H4. |
| Card "since the last opening" | The app was closed with entry 29 as the last seen entry. Entries 30 to 32 came at 14:00 to 14:02 UTC. After the app opened, the card showed "Son açılıştan beri: 3 formasyon" and the last seen entry became 32 (2026-12-22). |

### Defect found in F6

After the market opened, the alarm was silent for about 34 hours (until Tuesday 2026-12-22, 08:19 UTC). It sent "alarm stopped" on Sunday night and then no notice.

Root cause: `/clock` measured the broker offset on Sunday from the last tick of Friday (-34.5 h, the correct value is +2 h) and kept it in memory without an age limit. The alarm used this value first, so it read the closed weekend in the open market. A new `/clock` request on Tuesday replaced the value, and the next turn worked. The weekend itself did not count as an outage.

Fix (PR 897): the alarm uses the most frequent offset of the last 7 days from `broker_offset_log`. Details: `2026-12-22-formation-alarm-stale-broker-offset-1219-a1.md`.

Check after the fix (VPS v0.7.936, 2026-12-22): `last_ok` moved from the 12:30 UTC slot to the 12:45 UTC slot, state `ok`, 0 failures.

Not part of this plan: the candle reader of another account fails with `UnicodeEncodeError` (the Windows console cannot write the red circle emoji).

## Open points

- [x] P: this entry merged (PR 888).
- [x] F0: runtime and scan service (FRM-80, PR 889).
- [x] F1: alarm scan on the worker (FRM-81, PR 891).
- [x] F2: Telegram channel (FRM-82, PR 892).
- [x] F3: design and UI (FRM-83, design approved as 1219-A3.1 to A3.10, PR 894).
- [x] F4: one source (FRM-84, text of FRM-30 and FRM-32, PR 896).
- [x] F6: live test, `docs/proje_dosya_krokisi.md`, `status: done`.
- [ ] e2e: the text "tell your administrator" for a user who is not an administrator has no e2e test.
- [ ] e2e: the sound is not tested (the tests use a stub for the notice and check only the call).
- [ ] Telegram counts all accounts of a user in one turn for the summary; the browser card counts one account (one save of one product).
- [ ] Phase 2, observation 2: when access to an account was removed, a message that is already in the queue can still go out, at most within one turn.
- [ ] The account label `acc-` + 6 hex characters is short. Two accounts can get the same label (low probability).
- [ ] The candle reader of one account fails with `UnicodeEncodeError` on the Windows console (see "Defect found in F6").
- [ ] `/rates`, `/coverage` and `/clock` still use the `/clock` memory. The chart can show a wrong broker time on a weekend.
- [ ] The fast candle reader waits 2 s, but an empty range costs 2 retries of 1 s. An empty end piece always times out.
- [ ] Manual checks that are not done: `/stop` in Telegram (FRM-82); two devices at the same time, and "clear history" on both (FRM-84). The catalog entries FRM-80 to FRM-84 are not signed.
- [ ] "Alarm stopped" when an MT5 terminal is closed was not tested with a real terminal. The message was seen live only because of the clock defect.
