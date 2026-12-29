---
date: 2026-12-29
author: Claude
type: plan
status: open
pr: []
features: [FRM-82, FRM-83, FRM-85, FRM-86, FRM-90]
areas: [worker, frontend, tests]
---

# Plan: a user opens the Telegram messages to other persons

## Request

1. A ChartFo user invites persons with a link or a QR code. A person who accepts is in a list, and gets the messages of the user (1229-A3).
2. The message says if the stop operates on the close of a candle, and on which timeframe (1229-A3.12).

The project owner approved the complete design on 2026-12-29. Design page: `https://claude.ai/artifact/Yb36EVKsE6WGptMTXH5bUm`.
Authority: full (`yetki: tam`). The coordinator makes the open decisions and writes them in the closing summary.

## Facts in the code

| Fact | Where |
|---|---|
| A user has one chat, and a chat belongs to one user (`user_id` is the key, `chat_id` is unique). | `formation_alarm_db.py` (`tg_link`) |
| A link code is valid for 10 minutes, and the worker keeps only its hash. | `telegram_db.py` (`new_code`) |
| The queue row has a user, not a recipient. `dedupe` is `notice:<entry>`. More than three notices in one turn become one message, and each line has a link to the alarm entry of the user. | `telegram_db.py` (`enqueue_notices`, `release_held`) |
| The bot reads only `message` updates. A button in a chat needs `callback_query`. | `telegram_bot.py` (`poll_once`) |
| The message has the name of the MT5 account. | `alarmTelegram.ts` (`formatTelegram`) |
| The stop operates when a candle of the formation timeframe closes beyond it. The emergency stop is one ATR(14) behind it and operates on a touch. After TP1 the stop is at the entry and the emergency stop is off. | `tradeStatus.ts` |
| A stop of an entered trade can be the price at which MT5 closed the position. | `enteredAlarm.ts` (`pricesOf`, `mark.exit`) |

## Decisions

| Code | Decision |
|---|---|
| 1229-A3.1 | One invitation is for one person and is valid for 24 hours. The link is visible only until the user closes the invitation, because the worker keeps only the hash. |
| 1229-A3.2 | The invited person needs no ChartFo account. The button "Başlat" in Telegram is the acceptance. The bot then says whose messages arrive and how to stop them. |
| 1229-A3.3 | The list shows the Telegram name, the date and the state: receives, paused, not reachable, left, invitation open. The user can pause a person or remove a person. |
| 1229-A3.4 | A person can get messages from more than one user, and can be a ChartFo user. Each message names the sender. With more than one sender, `/stop` asks which one. |
| 1229-A3.5 | An invited person gets only formation messages: watch, valid, target point, stop. Messages about entered trades, outages and tests go only to the user. |
| 1229-A3.6 | The message of an invited person has "Gönderen: <name>" and not the account name. It has no button and no link to the app, also in the message for many formations. |
| 1229-A3.7 | The user writes the name that the invited person sees. The administrator has only the name "admin" in the worker. |
| 1229-A3.9 | At most 10 persons. Active, paused and not reachable persons and open invitations count. A person who left does not count. |
| 1229-A3.10 | A pause is silent. When the user removes a person, the bot tells the person one time. |
| 1229-A3.11 | Without an active Telegram link of the user, no message goes to the invited persons. The list stays. |
| 1229-A3.12 | The line of the stop names the timeframe: "Stop: 1.0815 (H1 mum kapanışıyla)". A second line gives the emergency stop: "Acil stop: 1.0803 (fiyat değince)". A stop message names the stop that operated. |
| 1229-A3.13.7 | When MT5 closed an entered trade at its stop, the message does not say "mum kapanışı". |

## Steps

| Step | Content | Done when |
|---|---|---|
| 1 | Stop lines in the message (1229-A3.12). `alarmTelegram.ts`, `enteredAlarm.ts`, texts in three languages. Old rows in the queue keep the old text. | PR merged, tests for close, touch, after TP1 and MT5 close |
| 2 | Worker: invitations, persons, one queue row for each recipient, bot replies, `/stop` choice, routes, message texts. `/security-review`. | PR merged, tests for each decision above |
| 3 | Settings: section "Bildirimlerimi alan kişiler" in the tab Telegram, as in the design. | PR merged, e2e tests in the catalog |
| 4 | Live test with a second Telegram account. | The project owner saw the messages |

The steps operate in sequence, because steps 1 and 2 change `alarmTelegram.ts` and step 3 uses the routes of step 2.
The work for the formation image (1229-A2) will change the send code in `telegram_bot.py`. Do not change that code in the two works at the same time.
