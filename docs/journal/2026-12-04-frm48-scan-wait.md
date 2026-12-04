---
date: 2026-12-04
author: Claude
type: diagnosis
status: done
pr: []
features: [FRM-48]
areas: [frontend, tests]
---

# FRM-48: the test waits 30 s for a full scan

## Defect
The main CI run of PR 746 (`1bb2602b`, run 47311464762) failed in "Frontend e2e (2/4)". The test `formation-ask.spec.ts:72` ("Favorit: keine Frage …") failed twice (first try and retry): `data-scan-ms` of `chart-page` stayed empty for 7 s. The same test failed in the first CI run of PR 746.

## Diagnosis
- PR 746 did not cause it. The LIB session measured the favorite path on the Mac under CPU load: the code before PR 746 failed 2 of 20 runs with the same error, the code after PR 746 failed 0 of 80. The scan times were equal (1.3 to 2.8 s under load, 0.7 to 0.8 s without load).
- Trace of the failed run (artifact `playwright-report-2`): the candles of D1, H4, H1 and M15 arrived within 0.3 s after the page load. There was no error, no second request and no second scan. The favorite scan (own Web Worker, same symbol) ended after 2601 ms. At 7 s the page scan still showed "searching" and `data-scan-runs` was 0. The scan was slow, not stuck.
- In earlier main runs this test took 5.2 s and 7.7 s. It was always close to the limit.
- The limit of 7 s is the default `expect` timeout of `playwright.config.ts`, not a value for a full scan. Other tests that wait for `data-scan-ms` after a full scan set their own value: `chart-dock-formation.spec.ts` 20 s and 30 s (with `test.setTimeout(60_000)`), `chart-layers-menu.spec.ts` 30 s.

## Decision
Halil, 2026-12-04 (1204-A3.1): the waits for a full scan in `formation-ask.spec.ts` use 30 s, the same value as `chart-dock-formation.spec.ts`. The test timeout of the file is 60 s, because the first test has more steps after the scan (badge 8 s). The assertions do not change.

## Open
- On page load the page scan and the favorite scan compute the same symbol at the same time in two Web Workers. One shared result would remove the competition on the CI runner. Not examined.
- If a CI run shows a full scan of more than 15 s, the cause is in the code, not in the test.
