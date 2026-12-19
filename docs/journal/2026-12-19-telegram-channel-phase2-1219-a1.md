---
date: 2026-12-19
author: Claude
type: feature
status: open
pr: []
features: [FRM-82]
areas: [worker, frontend, tests, docs]
---

# Telegram channel in the worker (plan 1219-A1, phase 2)

## Request
Phase 2 of plan 1219-A1: a user links one Telegram chat. Notices of rows with the Telegram channel on, and the outage messages, go to that chat. No user interface (phase 3). The browser alarm does not change.

## Solution
| File | Change |
|---|---|
| `worker_python/src/utils/telegram_bot.py` | Bot API with `urllib` (`getMe`, `getUpdates` long polling, `deleteWebhook`, `sendMessage`). Poll thread and send thread. Start only with `TELEGRAM_BOT_TOKEN`. |
| `worker_python/src/utils/telegram_db.py` | Link, code (hash only), poll offset, outgoing queue. |
| `worker_python/src/utils/formation_alarm_db.py` | Tables `tg_*` in `formation_alarm.sqlite` (schema version 2). `save_result(..., extra)` and `set_outage(..., extra)` run the queue write in the same transaction. `get_history_entry`. |
| `worker_python/src/utils/formation_alarm.py` | Queue a notice with `channels.telegram`. One message at `stopped` and one at the return to `ok`. |
| `worker_python/src/api/telegram.py` | `GET /api/me/telegram`, `POST …/link`, `POST …/test`, `DELETE …`, `GET /api/me/formation-alarm/entry/{id}`. |
| `frontend_nextjs/src/lib/formation/alarmRows.ts` and others | Mask bit 9 `telegram` (set = on). `AlarmPrefs.telegram`, `AlarmRule.telegram`, `AlarmChannels.telegram`. |
| `frontend_nextjs/src/lib/formation/alarmTelegram.ts` | Message text. Service command `format`. |
| `frontend_nextjs/src/i18n/messages/formation.ts` | `formation.alarm.telegram.*` in tr, en, de. |
| `docs/windows_start_guide.md` | BotFather steps, `setx TELEGRAM_BOT_TOKEN`, `setx APP_PUBLIC_URL`, restart. |

## Decisions (taken here, inside the plan)
- **Queue place.** The queue tables are in `formation_alarm.sqlite`, not in a new file. The notice is written to the queue in the same transaction as the memory and the history entry. A crash between the two steps cannot lose a notice, and the key `notice:<history id>` cannot send the same notice twice. A second file would break this.
- **Text at send time.** The queue keeps a small JSON (kind, entry number, account name, broker time, notice fields). The sender makes the text with the service command `format` and the language of the user at that time. The queue has no account number.
- **One chat, one user.** `chat_id` is unique. A chat that is linked to another user cannot take a code of a second user (the second user must send `/stop` first). The code belongs to the user who asked for it.
- **Silence on bad input.** A wrong, expired or used code, a stranger chat and a group chat get no answer. The bot does not show which codes exist and cannot be used for spam.
- **Reactivation.** After a 403 the link is `blocked`. When the user writes to the bot again, the link is active again.
- **Rate and retry.** At least 1 s between two messages to one chat (the wait is kept in memory; a restart takes longer than 1 s). 429: wait `retry_after` + 1 s, the try does not count. Network and server errors: at most 6 tries, wait 2, 4, 8, … s. A message older than 6 hours is dropped (after a long outage the chat must not get old notices). A crash between send and mark can send one message twice (at least once).
- **Button fallback.** Telegram refuses a button with a `localhost` address (400). The sender then sends the text without a button and puts the address in the text.
- **Outage messages.** Only for a user who has at least one Telegram row on that account (mask bit 9, or "all favorites" with `telegram`). The key is `outage:<user>:<account hash>:<slot>:<kind>`.
- **One message for each notice.** A save of more than 3 notices becomes one summary card in the browser, but Telegram gets one message for each notice (paced at 1 s). Phase 3 or the owner can decide on a summary message if this is too loud.
- **No trade block yet.** The notice of phase 1 has no entry, stop or target. `format` prints them when it gets them (`trade`); the worker does not pass them. The plan text "when a trade block exists" is true only for `format`.
- **Mask.** Bits 5–8 (time frames) stay "set = off". Bit 9 is "set = on". All old values are below 512 and read Telegram as off. A test goes through all 1024 masks.
- **Logs.** The token is only in `call_api`. A network error is thrown outside the `except` block, so the chain (`__context__`) holds no address. Logs hold only the kind of error. The test uses an error text that contains the address with the token.
- **Webhook.** At start the poll thread calls `deleteWebhook`. An existing webhook of the bot would block `getUpdates`.

## Verification
| Check | Result |
|---|---|
| `pytest tests/unit/test_telegram_bot.py tests/unit/test_telegram_alarm.py tests/api/test_telegram_api.py` (real Deno for `format`) | 36 passed |
| `pytest tests/unit/test_formation_alarm_worker.py tests/api/test_scan_service_api.py` | 21 passed (the `evaluate` helper `scan-service/test/evaluate.ts` now passes `telegram` too) |
| `npx tsc --noEmit`, `eslint` on the changed folders | clean |
| Playwright without a web server: `formation-alarm-telegram`, `formation-alarm-lib`, `formation-alarm-history-lib` | 33 passed |

## Not verified
- No request to the real Telegram API (not allowed). The paths `getMe`, `getUpdates`, `sendMessage`, `deleteWebhook` follow the Bot API documentation and are tested with a fake server only.
- No run on the VPS. The live steps are in the catalog entry.
- The UI e2e specs that compare the saved `formation_alarm` value (`settings-formation-alarm.spec.ts`, `formation-alarm-matrix.spec.ts`) have the new `telegram: false` field in their expected value. They need the full e2e run (precheck).
