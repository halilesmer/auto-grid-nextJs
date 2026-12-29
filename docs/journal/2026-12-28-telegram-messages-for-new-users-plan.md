---
date: 2026-12-28
author: Claude
type: plan
status: open
pr: [948, 949, 951, 954, 957]
features: [FRM-81, FRM-82, FRM-83, FRM-89, FRM-90, FRM-91]
areas: [worker, frontend, tests]
---

# Plan: Telegram messages arrive for new users

## Request

1. The project owner asked how Telegram messages reach a new user, and if the user can solve it in the settings (1228-A7).
2. He asked for one scan for each product. All users who want the product get the result at the same time (1228-A7.4).

The project owner approved the complete design on 2026-12-28. Design page: `https://claude.ai/artifact/AjmL7UWCcTukts19PSR9ib`.

## Cause

A new user links Telegram, and the bot says that alarms will arrive. No message arrives, and no text tells the reason.

| Fact | Where |
|---|---|
| The Telegram tick is off in each row at the start. | `alarmPersonal.ts` (`DEFAULT_PERSONAL`) |
| The row "Favoriler" is off at the start, and the favorites list of a new user is empty. | `alarmStore.ts`, `favorites.py` (`_read`) |
| The tab "Telegram" shows only "Bağlı". It does not examine the alarm rows. | `TelegramTab.tsx` |
| The bot does not answer an invalid code, a chat of a different user or an unknown chat. This is intentional (no data leak). | `telegram_bot.py` (`handle_update`) |
| The scan is shared only between users of the same MT5 account. The group key is account, product and settings key. | `formation_alarm.py` (`run_once`) |
| The candles are stored by broker server and product, not by account. | `market_db.py` |

## Decisions

| Code | Decision | By |
|---|---|---|
| 1228-A7.1.1 = B | After the link, the tab shows a list with three steps: MT5 account, product with an alarm, Telegram tick. Only the next missing step has a button. When the three steps are done, the list becomes one line "Mesajlar açık". | project owner |
| 1228-A7.1.2 | "Telegram'ı aç" sets the tick in all rows of the account that have an alarm. | proposal, approved |
| 1228-A7.1.3 | An account that the user selects in the list is only for the alarm. The selected account of the app does not change. | proposal, approved |
| 1228-A7.1.4 | When the user turns on the favorites alarm in the list, the browser does not ask for the notification permission. The bell menu asks as before. | proposal, approved |
| 1228-A7.1.5 | "Alarm tablosunu aç" closes the settings and opens the bell window on its settings tab. | proposal, approved |
| 1228-A7.2 | The bot answers in three cases (see step 2). | proposal, approved |
| 1228-A7.3 | Old texts that say "only while the app is open" change with the Telegram tick of the row. | proposal, approved |
| 1228-A7.4 | One scan for each broker server, product and settings key. Each user who wants the product gets the result. | project owner |

Rejected for 1228-A7.1.1: A (one warning line; a user without an account does not find the solution) and C (the tick turns on automatically; it helps only when an alarm is already on, and it overwrites stored ticks).

## Steps

Each step runs in its own session and ends with its own PR. The order is fixed: steps 1 and 2 change the same files.

| Step | PR content | Catalog | Session |
|---|---|---|---|
| P | This plan entry | — | coordinator |
| 1 | List in the Telegram tab, corrected texts | FRM-89 | Sonnet/medium |
| 2 | Answers of the bot, `/security-review` | FRM-90 | Sonnet/medium |
| 3 | Measurement, then the shared scan, `/security-review` | FRM-91 | Sonnet/medium |

If a catalog number is used by other work first, the PR takes the next free number.

### Step 1 · List in the Telegram tab and texts (1228-A7.1, 1228-A7.3)

- [x] One pure function decides the state (`frontend_nextjs/src/lib/formation/`). The browser and the scan service (`format`, kind `linked`) use the same function. "Mesajlar açık" appears only when a message can really go out.
- [x] States of step 1 of the list: no account ("Hesap ekle"); more than one account and none selected (one button for each account); done (account name).
- [x] States of step 2, the first match applies: main switch off ("Alarmı aç"); no stage, timeframe or formation selected ("Alarm tablosunu aç"); favorites row on with an empty list ("Ürün ekle"); favorites exist but the row is off ("Favorilerin alarmını aç"); no product ("Ürün ekle" with the search in the tab).
- [x] State of step 3: no row goes to Telegram ("Telegram'ı aç"). Stored ticks stay as they are.
- [x] Done: one line with the products. If only a part of the rows goes to Telegram, the line says which part. This is not a warning.
- [x] Worker scan off: the warning of the tab "Formasyon alarmı" in a short form. Settings not readable: "Yeniden dene", never "Mesajlar açık".
- [x] Texts: the two alarm toasts (with and without the Telegram tick), the hints `formation.alarm.menu.hint` and `formation.alarm.favorites.hint`, and the bot message `formation.alarm.telegram.linked` (no product, or the number of products). If the state is not readable, the bot message makes no promise.
- [x] tr/en/de, a `hint` for each button, an entry in the settings search index.

Removed: only the old sentences in these texts.

Not changed: the link flow (link, QR code, countdown, new code), the states "not set up", "not linked" and "blocked", the test message, "Bağlantıyı kaldır" with its confirmation, the alarm table, the locked Telegram column, the bell, the tab "Formasyon alarmı".

Done when: `precheck.sh` passes, the e2e test covers each state, and the page agrees with the design at desktop width and 375 px, light and dark.

### Step 2 · Answers of the bot (1228-A7.2)

| Case | Answer (Turkish text on the design page) |
|---|---|
| Code expired, used or unknown | The same answer for the three cases, so that nobody learns if a code existed |
| Message without a link | How to link the chat |
| The chat belongs to a different ChartFo user | First `/stop`, then open the link again |

- The language comes from `language_code` of the Telegram message (tr/en/de, all others en).
- Max. one answer in one minute for each chat. The memory for this limit has a maximum size. Groups and channels stay ignored.

Done when: the unit tests cover the three cases, the limit and the languages; `/security-review` is clean.

### Step 3 · Shared scan (1228-A7.4)

1. Measure the time of one turn on the VPS again. The last value is from 2026-12-22 (14 products, 117.8 s), before PR 903.
2. Change the group key to broker server, product and settings key. The caches for the candles and the clock use the server.
3. If the terminal of one account does not answer, read with the next account of the group on the same server.
4. Different trend or rule settings: read the candles once, calculate again.
5. A shared read can use the terminal of an account of a different user. Only candles leave this read. The account of the read does not appear in a message, a route or the history.

| Stays separate for each user | Reason |
|---|---|
| Memory, history, evaluation, stages, timeframes, channels | The scope stays account and product |
| Access check at each scan, only with own accounts | No user sees an account or a product list of a different user |
| Limit of 50 products for each user | Decision 1219-A1.7 |
| Outage message | It counts only when all accounts of the group fail |

Messages go out together at the end of the turn, as today (`release_held`).

#### Many different settings (question of the project owner, 2026-12-28)

The settings are stored for each user on the worker (`analysis_trend`, `formation_rules`). The settings key makes the groups: users with equal settings share one result, and each result goes only to the users of its group.

The limit is the calculation time. Estimate with the values from 2026-12-22 (8.4 s for a full scan, 3.7 s for a calculation, one service, 14 common products, one broker server):

| Different settings | Time of one turn |
|---|---|
| 1 | 118 s |
| 5 | 325 s |
| 16 | 895 s (limit: 900 s, one M15 candle) |
| 100 | 5250 s (does not fit) |

Do these steps in step 3:

1. Measure the calculation time for each setting separately from the candle read. Measure the trend part and the rule part separately.
2. Make sure that the settings key contains only values that change the result. Two users with the same effective settings must get the same key.
3. Calculate the groups with the most users first. When a turn is longer than one M15 candle, the messages come late, but they are not lost.
4. Write the measured maximum number of different settings into this entry. If the maximum is less than 50, propose a faster calculation (for example: the trend part once for each trend setting) before the merge. The project owner decides.

#### Result of step 3 (measured 2026-12-28, before the change)

VPS, read only: 4 users, 14 products (1 user, 1 account), 1 broker server, 1 scan service.

| Value | Result |
|---|---|
| One full turn after a new M15 candle | 75.6 s |
| One `scan` job (calculation of one product) | 2.6 to 9.0 s, average 5.2 s (11 jobs) |
| Candle reads and evaluations of the turn | about 15 s |
| Share of the trend part in the calculation | about 1 to 2 % (Mac, CPU profile: 1.7 % with synthetic candles, 0.8 % with the real candles of the golden test) |
| Share of the rule part | almost all of the rest |

Maximum number of different settings in one M15 candle: `15 s + n x 14 x 5.2 s <= 900 s` gives **n = 12**.
Assumptions: 14 common products, 1 broker server, 1 scan service, the same calculation time for each setting.
The estimate of 16 in the table above is too high.

Decisions of the coordinator (the project owner left them to it):

- Merge without a faster calculation. The shared scan is better than the previous state, and the limit is far.
- Rejected: the trend part once for each trend setting. It saves only 1 to 2 %. The estimate in this plan was wrong.
- `FORMATION_ALARM_SERVICES` stays as it is.

The status route (administrator) shows `settings` and the turn time (`last_scan_turn.ms`).

A defect found in the measurement is in `2026-12-28-alarm-scan-stale-loading-read.md`.

#### Result after the change (measured 2026-12-28/29, UTC)

VPS, read only: 14 products, 1 broker server, 1 scan service, 1 setting. All turns: 14 scans, `unread` 0.

| Turn | Time | Candle reads (`read_ms`) | Calculation (`scan_ms`) | Rest |
|---|---|---|---|---|
| Before, 19:15 | 75.6 s | not separate | not separate | |
| 23:42 (first turn after the update, empty cache) | 125.3 s | 63.4 s | 51.1 s | 10.8 s |
| 23:45 | 58.5 s | 4.7 s | 52.6 s | 1.1 s |
| 00:00 (new hour) | 111.8 s | 6.7 s | 54.6 s | 50.4 s |
| 00:15 | 63.3 s | 4.9 s | 57.5 s | 0.9 s |
| 03:00 (new hour) | 56.0 s | 5.6 s | 48.7 s | 1.7 s |

The calculation of one product takes 3.5 to 4.1 s (`scan_ms` / 14).

Maximum number of different settings, with 4.1 s for each product: `rest + n x 14 x 4.1 s <= 900 s`, where rest is
all time that is not `scan_ms`.

| Turn | Rest | n |
|---|---|---|
| Between full hours (00:15) | 5.8 s | **15** |
| Worst turn at a new hour (00:00) | 57.1 s | **14** |

The evaluation (about 16 ms for each product and user) does not change these numbers. The turns after a new H4 or D1
candle were not measured with a filled cache.

The 50 s of the 00:00 turn that are not in `read_ms` and `scan_ms` have no known cause. The 03:00 turn did not show
them. From the code: the check of the entered trades (`entered_alarm`) runs before the scan and reads the candles of the
timeframe of each entered trade one time for each M15 candle. `read_ms` and `scan_ms` do not count it, and the job list
keeps only 20 jobs. No change is made, because the turn is much shorter than 300 s.

Done when: a unit test shows one scan for two users with different accounts on the same server; a test shows two scans for two servers; a user with other settings gets the result of the own settings; a test with many different settings shows one candle read for each product and one calculation for each settings key; the golden test is unchanged; `/security-review` is clean; the turn time on the VPS is measured before and after.

## Step 2 as built (2026-12-29)

| Point | Result |
|---|---|
| 1228-A7.2.1 (coordinator) | An invalid code in a chat that is already linked gets the usual `help` answer. The text "get a new link" would mislead there. It says nothing about the code. |
| Where the answers go out | A third thread of the bot (`telegram-reply`). No `tg_outbox` row, no second attempt. The poll loop only puts the answer into a bounded queue. |
| Limits | One answer in one minute for each chat; 20 in one minute for all chats; the memory holds 1000 chats. A valid code and the message "linked" are not limited. The limits count at the send, so a delayed queue does not send a burst. |
| Stale answer | An answer that waits is dropped when the link of the chat changed. An old "type /stop" must not remove a new link. |
| Text | From the web i18n through `format`. The worker keeps each text after the first call, because the Deno service has one lock for the scan and for the messages. |
| Malformed parameter | `/start <one word>` that is not a code pattern counts as an unknown code. `/start a b` counts as "other message". |
| Service not ready | The answer is skipped. A service that is only not yet started is started by the call, as for the other messages. |

## Step 1 as built (2026-12-28)

| Point | Result |
|---|---|
| Accounts (decision of the coordinator session, during step 1) | The list evaluates all accounts that the user can access, as the bot does. If one of them can send, the state is "Mesajlar açık", with the account name at each product when there is more than one account. The three steps apply to the alarm account only when no account can send. |
| Deviation from the design | "Hesap ekle" opens the account form above the Telegram tab. The animation on the design page opens the section "MT5 hesapları" first. |
| One function | `frontend_nextjs/src/lib/formation/telegramReady.ts`: the tab and the scan service (`format`, kind `linked`) use it. |

Corrected after the review (each with a test):

| Finding | Correction |
|---|---|
| A later failed read of the settings left old values in memory | The list promises nothing when the settings are not `ready` |
| The product limit of the worker was not applied | The same order and cut as the worker, on (account, product) pairs. A product after the limit does not count as sent |
| A row with only "İşlemdekiler" | It can send, but the text names only the TP and stop messages of entered trades (tab and bot) |
| "Telegram'ı aç" also ticked silent rows | It ticks only rows that report. The hint says that the favorites row is shared by all accounts |
| The bell is locked in the past view of the chart | The button "Alarm tablosunu aç" is off and its hint says why |
| The selected account was deleted on another device | The list reads the favorites of the alarm account itself (no endless loading) |
| The toast "arrives in Telegram" with the main switch or the scan off | It makes no promise then |
| Codex: the toast promised Telegram for a row that reports nothing | The toast uses the same rule as the list |
| Codex: unread favorites of one account could fill the product limit | The list shows "unknown" then |
| Codex: "Ürün ekle" did not save for the account that replaced a deleted one | The list writes the favorites of that account |
| Codex: ticked rows after the product limit left a button with no effect | Step 3 names the limit and opens the alarm table |

Defect found in the live check after PR 949 (1228-A7.1.9): with two accounts and no selected or remembered account, the list said "Mesajlar açık", but "Alarm tablosunu aç" opened the bell without a table ("hesap seçilmedi"). Correction: the button first remembers the first account that sends as the alarm account. The selection of the app does not change.

Known limits:

- The browser does not know `FORMATION_ALARM_MAX_PRODUCTS`. It uses the default 50 (`PRODUCT_LIMIT`). The bot uses the value of the worker.
- The favorites row is shared by all accounts (`prefs.telegram`). This is the present data layout.
- A favorites row that has only "İşlemdekiler" and an empty favorites list can still send a message for an entered trade. The list says "Ürün ekle" then, as the approved design says for an empty list. It does not promise too much.

## Verification

- The design page was rendered for each path: 10 paths, 6 further states, widths 1280, 720 and 375 px, no error.
- The texts "today" on the page agree with the i18n files.
- Step 1: unit (pytest), library and mocked e2e tests for each state (`telegram-ready*.spec.ts`), screenshots light and dark at desktop width and 375 px against the design.
- Not verified: the behavior with a real new user key.

## Open points

- [x] Step 1
- [x] Step 2
- [x] Step 3
- [ ] Faster calculation of the formation rules (almost all of the time). Start when there are 8 different settings, or
      when a turn takes more than 600 s.
- [ ] Find the cause of the long 00:00 turn when a turn takes more than 300 s: measure the time of the check of the
      entered trades and put it in the status.
- [ ] Live check with a new user key after step 1 (project owner)
