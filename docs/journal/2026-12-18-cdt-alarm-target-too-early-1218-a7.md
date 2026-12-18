---
date: 2026-12-18
author: Claude
type: fix
status: done
pr: [885]
features: [FRM-27]
areas: [frontend, tests]
---

# Double top/bottom alarm: "target point" came before the price reached H2

## Request
Halil, 2026-12-18: an alarm "CADJPY · Çift tepe/dip · Hedef noktası · Alış · H1" came at 21:01. The chart showed the formation as forming, with "H2?" and "AL girişi bekliyor · 54,9 pip". The price was not at H2.

## Root cause
- `evaluateAlarm` (`lib/formation/alarm.ts`) sends the event `target` when the last point of the formation (`FINAL_POINT`) is in `candidate.points`.
- For the other formations, the last point is set only when it is reached: D with the stage of the D leg, K at the touch (Libra, 2618), B at the breakout (OBO, TDF).
- For the double top/bottom, `checkCdtCandidate` (`lib/formation/cdtChecks.ts`) sets `points.H2` for each `h2`. `h2` is the outermost wick after N, so it exists with the first candle after N. Thus the alarm sent "target point" at the start of the second leg, before the price came back to the zone of H1.
- The catalog text of FRM-27 says "Zielpunkt (… bei CDT H2 …) erreicht". The code did not do this for CDT.

## Fix (1218-A7.1)
- New function `finalPointReached(hit)` in `alarm.ts`. For CDT, the target is reached only when CDT-05 is met (H2 touches the near edge of the zone of H1). The other formations are not changed.
- `points.H2` in the candidate is not changed. The drawing, the history and the golden tests use it.
- Test: `e2e/mocked/formation-alarm-lib.spec.ts` (@FRM-27), "Doppelboden meldet den Zielpunkt H2 erst, wenn H2 die Zone erreicht (CDT-05)". It failed before the fix.
- Four tests in `formation-page.spec.ts` (FRM-27, FRM-30, FRM-32) expected 5 alarms from the fixture `gar-buy-h4-01` at NOW. The fifth was the same defect: a double top with H1 1.16556, N 1.16085, H2 1.16379, verdict forming, CDT-05 unmet. A temporary scan of the fixture showed this. The tests now expect 4 alarms (ABCD, Gartley, Bat, Crab).

## Not changed
- A CDT candidate that sent the early alarm before this fix has `target: true` in the alarm memory of the browser. It does not send a second alarm when the price reaches the zone.
- The row "CADJPY · Çift tepe/dip · Alış · 15m · hedef alındı +6,02" in the favorites history is a different item: an M15 trade that reached its take profit. "Hedef alındı" (take profit) and "Hedef noktası" (last point of the formation) use the same word.
