---
date: 2026-12-07
author: Claude
type: diagnosis
status: closed
pr: []
features: [FRM-31]
areas: [frontend, tests]
---

# The second cause of "Cannot update oldest data" is reproduced and has a test

## Request
Open item of `2026-12-07-running-candle-before-gap-slot` (PR 776): the second possible cause of the error had no test. Halil: "devam".

## Diagnosis
- Steps: the stream writes the live candle of the current hour, the page clock moves into the next hour, the stream writes the live candle of the next hour. Then the stream stops (`market_open: false`, so `live` = null). The running candle of the formation search is still the one of the previous hour (its M15 requests get no answer after the first search).
- Without the guard of PR 776 in `writeLastBar` (line removed for this run only): the page showed "This page couldn't load", and the trace has "Cannot update oldest data" two times. So this cause is real, not only possible.
- With the guard: the running candle of the search comes back at the previous hour, no error.

## Change
- `frontend_nextjs/e2e/mocked/chart-running-candle-gap.spec.ts`: third test (@FRM-31) with the steps above. `page.clock.fastForward('03:00')` moves the page clock from 12:58 to 13:01 UTC.
- Catalog FRM-31: the test description names the third case.
- No change to the application code.

## Evidence
- Guard removed: 1 failed (above). Guard in place: the three tests of the file, `--repeat-each=3`: 9 of 9 passed.
- Precheck: catalog, worker, lint, tsc ok; e2e 5727 of 5727 passed, no flaky test.

## Open
- None.
