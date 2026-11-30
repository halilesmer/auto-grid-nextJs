---
date: 2026-11-30
author: Claude
type: fix
status: closed
pr: []
features: [ANA-20, ANA-22, UI-07]
areas: [tests]
---

# Two alarm tests fail on Monday morning: they now use a fixed weekday clock

## Cause
On Monday 2026-11-30 (10:40 UTC) main CI was red in `chart-hover.spec.ts:163` ("Hover-Werte lösen keinen Alarm aus", ANA-22 and ANA-20): the test needs more than 5 different RSI values under the mouse, and it saw 4. `chart-workspace.spec.ts:691` (ANA-20, UI-07) failed the same way on a local run. Both tests used the real clock, and the mock candles follow it (the weekend gap is at the end of the series on Monday morning).

## Proof (same code, only the clock changed, `E2E_FAKE_NOW`)
| Clock | Result of `chart-hover.spec.ts:163` |
|---|---|
| Friday 2026-11-27 10:40 UTC | 2 of 2 passed |
| Sunday 2026-11-29 12:00 UTC | 3 of 3 passed |
| Monday 2026-11-30 10:40 UTC | 2 of 2 failed (4 values) |
| real clock (Monday 10:4x UTC) | 3 of 3 failed |

The result is the same on every run of one clock, so it is not a race with the formation search (no `chartReady` needed; the test does not start a search). The first precheck of PR 698 passed on Sunday evening and the second failed on Monday.

## Change
Both tests run with `test.use({ fakeNow: '2026-11-27T10:40:00Z' })` (a weekday). The expectations are the same. After the change both tests passed 2 of 2 on the real Monday clock.

## Open
No other test of this class was seen in the failed runs (only these two); a search for more tests that use the real clock near the weekend gap was not done.
