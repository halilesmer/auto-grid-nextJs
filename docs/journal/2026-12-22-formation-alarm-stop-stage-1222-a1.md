---
date: 2026-12-22
author: Claude
type: feature
status: open
pr: []
features: [FRM-85, FRM-52, FRM-74]
areas: [frontend, worker, tests]
---

# Formation alarm: stage "Stop" (1222-A1)

## Request
Halil asked for a "Stop" stage beside "Hedef" in the formation alarm, with a notice when a stop occurs. After the design he asked to make the window large enough for the full table.

## Solution
| File | Change |
|---|---|
| `alarm.ts` | Event `stop`, function `stoppedOut`, memory field `stop` |
| `alarmScope.ts`, `alarmRows.ts`, `alarmPersonal.ts` | Column after `target`. Row mask bit 10 (set = on). Default and old values: off. |
| `alarmTelegram.ts`, `alarmNotify.ts`, `telegram_db.py` | Texts, red card, the stop price that closed the trade (`stopNow`), stop mark in the summary |
| `AlarmMatrix.tsx`, `FormationAlarmMenu.tsx`, `FormationAlarmTab.tsx` | Column, history label, chip in the settings, window width 880 px |
| `window-move.tsx`, `windowPosition.ts` | A window that is anchored to a button opens fully inside the screen (`fitOffsetX`) |

## Decisions
- **What a stop is.** The entered trade of a valid formation has the status `stopped`. A close at entry after TP1 (`breakeven`) is not a loss and gives no notice. Halil saw this rule in the design and did not object.
- **"Hedef" is not take profit.** It is the last point of the formation (for example D). There is no alarm for take profit. This change does not alter that.
- **Off after the update.** This is the same as "Takip" (FRM-51): an update must not cause new messages.
- **Memory from before the update.** The first search accepts a stop that is already visible as known. A later stop gives a notice.
- **Summary title.** A summary with a stop has the title "N formasyon bildirimi". "N yeni formasyon" is wrong for a trade that ended.
- **First opening.** The card "since you last opened the app" asks to check the entry. This is wrong after a stop, so the card has its own text when a stop is in the list. Found in the review.
- **Window width.** By calculation, a 760 px window left about 724 px for the table, but the table needed 733 px. This agrees with the screenshot of Halil, where the first column was cut before this change. The new column adds 58 px.
- **Close or wick.** The alarm uses the trade status of the scan and has no stop rule of its own. The normal stop needs a candle close beyond the line. The emergency stop (stop ± 1 × ATR(14)) needs only a wick. There is no setting to change this. The scan reads closed candles only, so the notice for a wick also comes after the candle closes. The message shows the emergency stop price when the wick caused the stop (`stopBy: wick`); the first version showed the close stop.
- **Window position.** The window opens under the bell, so its right side was outside the screen: at 1280 px with the old width, and at 1440 px with the new width. Now the window moves to the left until it is fully visible. A remembered position moves into the screen when the window opens. During a drag, the window can still go over the edge (1201-A2.5). Only this window uses the anchored mode.

## Measurement
A trial on 8 of 110 formation fixtures (last 60 candles, one search for each candle) had 8 stops. Each stop was visible in exactly 1 candle, with a key that was already known. 5 of the 8 formations were valid. The other 3 were still forming and give no notice.

## CI
The worker job failed on `test_weekend_memory_with_a_stale_tick_does_not_move_the_alarm_clock` (FRM-81, PR 897): the difference was 1.26 s and the limit was 1 s. The test took its start time before it wrote 576 log rows, so it also measured the database. Now the test takes the time immediately before and after the call and has no fixed limit.

## Open
- **A missed M15 slot.** A stop is visible for one candle of its time frame. If the worker cannot read a product during a full M15 candle (outage, restart), the stop of an M15 formation in that candle gives no notice. H1, H4 and D1 have 4 or more searches for each candle. A repair must keep the open trade in the memory and calculate its status again from the candles (`recheck` in `history.ts`).
- **Two trades in one candle.** The scan shows one candidate for each formation and time frame. If a trade stops in the same candle in which a new trade of the same formation and time frame enters, the scan shows the new trade (`sameCandle` in `xabcd.ts` and `tradeSelect.ts`). The stop then gives no notice. The frequency is not measured. The repair is the same as for the missed M15 slot.
- Live check on the VPS (catalog entry FRM-85).
