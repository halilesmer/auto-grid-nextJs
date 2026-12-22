---
date: 2026-12-20
author: Claude
type: feature
status: done
pr: [894]
features: [FRM-83]
areas: [frontend, worker, tests, docs]
---

# Telegram user interface and messages (plan 1219-A1, phase 3b)

## Request
Phase 3b of plan 1219-A1: build the approved design (1219-A3.1 to A3.10) in code. The Telegram tab in Settings, the Telegram column of the alarm table, the `/chart?alarm=<id>` link, and the message changes in the worker.

## Solution
| Part | File | Change |
|---|---|---|
| Tab | `TelegramTab.tsx`, `TelegramQr.tsx`, `useTelegramLink.ts`, `useTelegramStore.ts`, `telegramApi.ts` | Five states (not set up, not linked, lost, code waiting, linked). The QR code is drawn in the browser only. |
| Table | `alarmScope.ts`, `AlarmMatrix.tsx`, `useFormationAlarm.ts` | `telegram` is a rule field after "Ses". It is locked while no chat is linked. A click on the locked box opens Settings › Notifications › Telegram (`useSettingsDialogStore.showTab`). |
| Link | `useAlarmLink.ts`, `chart/page.tsx` | `?alarm=<id>` reads the entry and opens account, product, form and time frame. |
| Messages | `alarmTelegram.ts`, `telegram_db.py`, `telegram_bot.py`, `formation_alarm.py`, `formation_alarm_db.py` | Summary list, outage duration. |
| Tests | `telegram-settings.spec.ts`, `test_telegram_alarm.py`, `mock-worker.ts` | See Verification. |

## Decisions (taken here, inside the approved design)
- **QR library.** `@liquid-js/qrcode-generator` 1.1.10 (no dependencies, TypeScript, checked with Context7 on 2026-12-20). The page uses `QRCodeMinimal` and draws the modules itself as one SVG path. It does not use `innerHTML`. The link goes to no third party. The QR stays black on white in the dark theme, because cameras read it better.
- **No `parse_mode`.** The Telegram messages stay plain text. For the summary (A3.8) each row has the address on its own line, and Telegram makes it tappable. A product name cannot add markup, because the text is not parsed. Escaped HTML would have worked too, but needs a correct escape in every place. The address has only `APP_PUBLIC_URL` and a whole number. A test uses a name with HTML and Markdown and an entry number that is not a number.
- **Summary limit.** At most 15 rows, then "… and N more". A message has at most 4096 characters. The account name and the broker time are in the summary only if all rows have one account. Old queue rows without `items` keep the old text and button.
- **Outage time.** `outage.last_ok` is the start of the last M15 slot that read candles (broker time). The table has a new column (`ALTER TABLE` migration). The "resumed" message shows `last_ok` to the start of the slot of the return. The numbers are multiples of 15 minutes. After a restart without a known `last_ok`, the message has the short form and keeps the warning.
- **Code time.** The tab counts down from `expires_in` on its own clock. It does not use the server clock, so a wrong device clock cannot show a wrong time. Polling stops when the code has expired.
- **Open code after a reload.** The server keeps only the hash of the code. A page reload loses the address, so the tab shows "not linked" and a new code replaces the old one.
- **Settings dialog jump.** `useSettingsDialogStore.tabTarget` and `showTab` follow the pattern of `ruleTarget`. The dialog matches its tab once per call.

## Verification
See the PR.

## Not verified
- No request to the real Telegram API and no run on the VPS. The live steps are in the catalog entry FRM-83.
