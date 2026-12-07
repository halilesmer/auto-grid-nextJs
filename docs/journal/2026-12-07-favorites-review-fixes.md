---
date: 2026-12-07
author: Claude
type: fix
status: closed
pr: []
features: [FRM-29]
areas: [frontend, tests]
---

# Favorites: three defects after PR 778

## Request
Final review of PR 778 (decision 1207-A2) found three defects (1207-A3.1 to A3.3). Halil: "tüm hataları çöz".

## Diagnosis
- A3.1: the mark "YENİ" compares `validAt` with the last favorites scan slot. Before the first scan the slot is 0, so every recorded open trade showed "YENİ".
- A3.2: the age of a row ("2 sa önce") changed only when the page rendered again for another reason.
- A3.3: the record sync runs only while the favorites list is open. When the list opened, the old browser copy showed its open trades until the record answered. A trade that ended in the meantime stayed in the list for that time.

## Change
- `OneChart`: no row is new while the scan slot is 0.
- `FavoritesSidebar`: a timer renders the rows once a minute while ages show.
- `useFormationHistoryStore`: `activeSince`/`activeCount` (not stored). `useFormationHistorySync` sets the moment when a sync opens, in an effect without `tick`, with a count, because the favorites list and the "Geçmiş" window can open the same set. `OneChart` uses open trades only from a copy with `fetchedAt` after that moment.
- Mock worker: `formationHistoryGetDelayMs`. New test in `formation-history-ui.spec.ts` (@FRM-29).

## Evidence
- The new test fails without the A3.3 change (expected 0, received 1) and passes with it; the whole spec file: 12 passed.
- Precheck (2026-12-08): catalog, worker, lint, tsc ok; e2e 5728 of 5730. FRM-26 copy test flaky (passed on retry). `chart-hover.spec.ts:110` (ANA-22) failed 3 of 3 with the real clock and passed with `E2E_FAKE_NOW=2026-12-07T13:00:00Z`: the mock candles follow the clock, the click point missed the price area. The PR does not change chart hover. Fix: `test.use({ fakeNow })` for the file, as in `chart-floating-bar.spec.ts`; whole file 9 of 9 passed. In CI the test at line 57 then failed: it read the RSI row before the value showed ("RSI" without number). The test now waits for a number before it reads the last value; whole file 3 repeats, 27 of 27 passed.

## Open
- Halil's visual check on the live page.
