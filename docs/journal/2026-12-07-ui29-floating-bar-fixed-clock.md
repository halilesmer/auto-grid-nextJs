---
date: 2026-12-07
author: Claude
type: fix
status: closed
pr: []
features: [UI-29]
areas: [frontend, tests]
---

# The floating bar tests use a fixed clock

## Request
Decision 1207-A4 (coordinator, plan 1203-P1): the phone test of the floating bar fails at some hours on `main`. Fix it in a separate PR, then rebase PR 763 (TDF) on it.

## Diagnosis
- The test `chart-floating-bar.spec.ts:128` ("UI-29: bei 375 px unten ohne Griff und ohne seitliches Scrollen") failed in the precheck of the TDF branch in both attempts: after the click on the drawing, `drawing-floating-toolbar` did not show. The branch does not change this file.
- The same test fails on `main` (6b71e643) in a temporary worktree, 3 of 3 at 02:30 UTC.
- The spec used the real clock. The mock computes its candles from the clock (a sine curve), so the formation search, its result and the strips of the page change with the hour. PR 770 moved the phone drawing from y 240 to y 320 (below the strip "running search"). At some hours this point misses.
- Measurement on `main` with `E2E_FAKE_NOW` (one test, one worker): pass at 23:40, 01:30, 03:00, 03:30, 06:00, 09:00, 13:00 UTC; fail at 02:00, 02:30, 04:00, 05:00 UTC. The screen at the failure also shows the card "formasyon taraması bitti".

## Change
- `frontend_nextjs/e2e/mocked/chart-floating-bar.spec.ts`: `test.use({ fakeNow: '2026-12-02T09:00:00Z' })` for all tests of the file (all five use the same clock mock page). This is the pattern of other chart specs (for example `chart-scan-scale-tool.spec.ts`). The steps, the coordinates and the assertions did not change.

## Evidence
- Before: `main`, `E2E_FAKE_NOW=2026-12-07T02:00:00Z`, whole file: 4 passed, 1 failed (`:128`).
- After: whole file with `E2E_FAKE_NOW` 02:00, 04:00 and 13:00 UTC: 5 of 5 passed each time (`fakeNow` of the test has priority over the environment). With the real clock, 3 repeats, 2 workers: 15 of 15 passed.
- No catalog change: UI-29 and its test stay the same; only the clock of the test is fixed.

## Open
- Other chart specs that use the clock mock without a fixed clock can have the same hour dependency. Not examined here.
