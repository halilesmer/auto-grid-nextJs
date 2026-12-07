---
date: 2026-12-07
author: Claude
type: fix
status: closed
pr: []
features: [ANA-22]
areas: [tests]
---

# The chart hover tests use a fixed clock

## Request
CI of PR 779 (a test-only change in `chart-running-candle-gap.spec.ts`) failed in shard 4/4: `chart-hover.spec.ts:110` ("Linie unter der Maus …"), in both attempts, at 22:21 UTC.

## Diagnosis
- Error: "Klickpunkt muss auf dem Chart (Kursbereich) liegen": the empty click point below the top bar was not on the chart. PR 779 does not change this page.
- The spec used the real clock (only the describe "Alarm bei fester Werktagsuhr" had a fixed clock). The mock computes its candles from the clock, so the formation search and the strips of the page change with the hour (same class as `2026-12-07-ui29-floating-bar-fixed-clock`).
- Measurement with `E2E_FAKE_NOW`, only this test: fail at 22:21 and 22:22:30 UTC; pass at 10:00 and 13:00 UTC (2026-12-07).

## Change
- `frontend_nextjs/e2e/mocked/chart-hover.spec.ts`: `test.use({ fakeNow: '2026-12-07T10:00:00Z' })` for the file. The describe "Alarm bei fester Werktagsuhr" keeps its own clock.
- Same file, test "Indikatorwerte folgen dem Fadenkreuz …": it read the last RSI value directly after the chart opened. Sometimes the legend row showed only "RSI" (no value yet), and the test then expected "RSI" back after the hover (1 failure in 5 runs with the fixed clock; 5 of 5 passed at the real clock 22:39 and at 10:00 and 13:00 UTC, so this race does not depend on the hour). The test now waits for a digit in the row before it reads the value.

## Evidence
- Before: only the test "Linie unter der Maus", `E2E_FAKE_NOW` 22:21 and 22:22:30 UTC: failed; 10:00 and 13:00 UTC: passed.
- After: whole file, `--repeat-each=5`: 45 of 45 passed. With `E2E_FAKE_NOW=2026-12-07T22:21:00Z` (the clock of the spec has priority): 9 of 9 passed.

## Open
- Other chart specs without a fixed clock can have the same hour dependency (also noted in `2026-12-07-ui29-floating-bar-fixed-clock`).
