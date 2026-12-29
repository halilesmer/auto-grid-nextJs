---
date: 2026-12-29
author: Claude
type: decision
status: done
pr: [970]
features: [FRM-82, FRM-85, FRM-86]
areas: [frontend, tests]
---

# The Telegram message says how the stop operates (1229-A3.12, 1229-A3.13.7)

Step 1 of the plan `2026-12-29-telegram-invited-recipients-plan.md`.

## What the message says

| State of the trade | Lines |
|---|---|
| Open, stop not moved | stop "on candle close" with the timeframe, then the emergency stop "on price touch" |
| Open, stop moved by the engulf rule (before TP1) | the moved stop (`status.stopNow`), then the emergency stop |
| Open, after TP1 | the stop at the entry, no emergency stop line |
| Stopped by a close | the stop that operated, "candle closed beyond it" |
| Stopped by a touch | the emergency stop only, "price touched it" |
| Ended without a stop (`endIdx` set) | the price only, no claim, no emergency stop |
| Closed by MT5 (`mark.exit`) | the price only |
| Old row in the queue or in the history | the price only |

`NoticeTrade` has two new optional fields: `stopState` and `emergency`. The worker passes the block through as JSON, so the worker code did not change.

## Decision 1229-A3.12.2 (coordinator)

The first brief said that the price in the message must not change. The message always had the first stop (`trade.stop`).
After TP1 and after an engulf tightening this price does not operate. A label "on candle close" would be false, and the price alone would mislead too.
Thus an open trade shows the stop that operates now.

## Difference to the trade block in the chart

The stop price of an open trade and of a trade stopped by a close is the same as in the block.
For a trade stopped by a touch the block shows the close stop and the emergency stop below it. The message shows only the emergency stop.
For an ended trade after TP1 (`breakeven`, `tp12`, `tp123`) the block shows the entry, and the message keeps the first stop.
The block shows the emergency stop price also after TP1. The message does not.
