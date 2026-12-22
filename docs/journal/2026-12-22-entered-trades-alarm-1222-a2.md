---
date: 2026-12-22
author: Claude
type: feature
status: open
pr: []
features: [FRM-86, FRM-52, FRM-85, FRM-77]
areas: [frontend, worker, tests]
---

# Formation alarm: own trades, TP1, TP2 and stop (1222-A2)

## Request
Halil wants messages only for the trades that he entered, and only for TP1, TP2 and stop. He approved design C: the column group "İşlemdekiler" in the alarm matrix. He also asked for the channel "Tarayıcı" beside Telegram. The channel existed with the name "Bildirim"; it has a new name and a new position.

## Solution
| File | Change |
|---|---|
| `enteredAlarm.ts` | Calculates which events a marked trade reached, and which account and row apply |
| `history.ts` (`recheckLive`) | Status of a trade when the last candle is still open |
| `scan-service/main.ts` | Commands `enteredPlan` and `enteredCheck`; `evaluate` takes `enteredStops` |
| `entered_alarm.py`, `formation_alarm_db.py` | Loop for each user and mark, table `entered_memory` (schema 4) |
| `alarmRows.ts` | Row mask bits 11–13 (set = on). Default and old values: off |
| `AlarmMatrix.tsx`, `FormationAlarmMenu.tsx` | Three columns, window width 970 px |

## Decisions
- **The worker does not use the scan for this.** The scan shows a stop for one candle only, and it can show a different trade. The worker calculates the status again from the candles after the entry. Thus a stop is not lost after an outage.
- **The worker does not write the mark.** Only the browser writes the status of a mark (1216-A9.5). The worker keeps its own memory for each user and mark. A status that the browser writes first does not prevent the message.
- **Open candle.** A target and the emergency stop count when the wick touches them, in the next check. The worker checks each trade once in 15 minutes, as the scan does. A stop by close counts only after the candle closes, plus 30 s for late candles.
- **First view is silent.** An event that occurred before the first check gives no message. An event with its column off is remembered and is not reported later.
- **One message for one stop.** When "İşlemdekiler" Stop is on, the stage "Stop" (FRM-85) gives no message for the same trade.
  This applies only while the worker can read the candles of the trade. If it cannot read them for 2 quarter hours, the stage "Stop" speaks again and the next account with the same columns takes over.
- **A linked MT5 position that closed.** The browser writes the exit within 30 s, often before the next check. The worker then checks one more time: the closed candles before the exit, and the exit price. A price at the stop or at a target (tolerance 10 % of the risk) gives the message. A close between them gives no message. "I left the trade" on the card without a link stays silent.
- **No filter by timeframe or formation.** A trade that the user entered is always reported.
- **Which row applies.** The linked MT5 account only. Without a link: own row, then favorite, then the row "Favoriler", also for a product without a row.
- **No own message** for the close at entry after TP1 and for the third target.

## Defect found and repaired
`useEnteredTradesSync` calculated the status with the open candle as if it was closed. A price beyond the stop during a candle wrote a permanent "stopped", also when the candle closed on the good side. The browser now uses `recheckLive`, also when it creates the mark (`recordOfHit`).

## Review
A review before the PR found four gaps that are now closed: messages lost after the broker closed a linked position, the stage "Stop" silent for a trade that the worker cannot read, raw candles without the rollover data (`clean_missing`), and the target price of moving Fibonacci targets.

## Open
- An order mark becomes a trade only in the browser. If the order fills while the page is closed, messages start after the page opens.
- A position that the user closes by hand in MT5 between stop and TP1 gives no message (1222-A4.5).
- Live check on the VPS (catalog entry FRM-86).
