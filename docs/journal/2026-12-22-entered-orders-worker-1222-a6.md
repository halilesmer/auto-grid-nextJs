---
date: 2026-12-22
author: Claude
type: change
status: open
pr: []
features: [FRM-86, FRM-77, FRM-81]
areas: [worker, frontend, tests]
---

# Marked orders that fill while the page is closed (1222-A6.2)

## Problem
An order mark ("Emir verdim") became a trade only in the browser. If the order filled while the page was closed, no message for TP1, TP2 or stop came. Halil decided that the worker must watch these orders.

## Solution
| Part | Behavior |
|---|---|
| Fill rule | `orderStates` (`enteredAlarm.ts`, Deno command `orderFills`) uses the rule of the list (`fillOf`): same points, entry = order price |
| Memory | Table `entered_orders` (alarm database, schema 5). Empty data = the search saw the formation before the entry. Data = copy of the trade |
| Check | `entered_alarm.py` checks the copy as a marked trade. The trade key is the key that the browser writes later, so no message comes twice |
| Products | A product without an alarm row is searched only for the order, once in 15 minutes, 20 products per user at most. It gives no stage message and does not count for the outage message |

## Decisions
- The worker does not change the mark (1216-A9.5). The list shows the order as filled after the page opens and its search shows the trade.
- The worker uses the price of the formation, not the MT5 order. A mark can exist without an order in MT5, and the list uses the same rule. If the broker did not fill the order at a touch (spread), a message can come for an order that is still open.
- If the search saw the order before the entry, a target or stop between two searches gives a message. If it saw the order for the first time after the entry, the first look is silent.
- A new mark is searched at once, also if the product was searched in the running quarter hour. If the browser writes the fill first, the trade continues with the memory of the order.
- The key of an order holds the prices of its points. Thus only candles of its own broker show it, and the worker searches one account of each server.
- A new price or a deleted mark removes the copy.

## Review
A review before the PR found three gaps that are now closed: a new order waited for the next quarter hour, a fill that the browser wrote first started silent, and a product without a row was searched on one account only.

## Limits
- The search hides a trade that ended before the last candle. If an order fills and ends while the worker does not run, no message comes.
- If the entry and the stop occur between two searches, the stage "Stop" and "İşlemdekiler" can give one message each.

## Open
- Live check on the VPS (catalog entry FRM-86) with a marked order and a closed browser.
