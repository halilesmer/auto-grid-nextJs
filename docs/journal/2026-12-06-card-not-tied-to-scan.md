---
date: 2026-12-06
author: Claude
type: diagnosis
status: closed
pr: []
features: [UI-22, UI-07]
areas: [frontend, tests]
---

# The card does not wait for the formation search

## Request
Plan 1203-P1, decision 1206-A8 (B): on `/chart` the card must open and work before the formation search ends, and the tests that do not test the search must not wait for it. Reason: on the CI runner the search of the TDF branch takes about 6 s and 41 tests failed at the 7 s wait for `data-scan-ms`.

## Diagnosis
- The product does not tie the card to the search. The open state comes from `useFormationSidebar` (browser storage; open from 1024 px on the first visit, closed below). `collapseSignal` (card closes while a formation is drawn) came with U4-4a (PR 458) and went out with U4-4b (PR 460, 2026-11-08). Only the unused prop stayed in `FloatingCard`.
- The wait is in the test helpers. Eight spec files had their own copy of `openCard` that first waited for `data-scan-ms`. The comment ("the card starts closed while a formation is drawn") was wrong since 2026-11-08.
- Measurement (mocked build, the answer of the search worker delayed by 6 s, one worker, `heavy_lock`):

| Layout | Card open and "Genel bakış" visible | Search end | Card after the end |
|---|---|---|---|
| 1280 px (side panel) | 235 ms | 7.47 s | open |
| 900 px (floating card) | 272 ms | 7.43 s | open |

  "Koşullar" shows "Formasyonlar aranıyor…" while the search runs; "Genel bakış" and "İşlemler" depend on the setup, not on the search. The search runs in a Web Worker: the page had no long task during the wait (one of 55 ms at page load).
- One test needs the wait: UI-07 (`tooltips.spec.ts`, last check on `/chart`). When the search ends, 4 controls appear (`formation-form-CRB`, `formation-form-LIB`, `formation-forms-more`, `formation-d-badge`; 95 → 99). The hint coverage must include them. That wait stays, with its reason in the test.

## Change (no visible change)
- `openOverview(page)` in `e2e/fixtures/card.ts` replaces the eight copies. It opens the card on "Genel bakış" and does not wait for the search. Tests that need the search wait for it themselves (`chartReady`, `data-scan-ms`).
- Not changed: `chart-layers-menu.spec.ts` (own `openCard` with a 30 s wait; it was not in the task group, and the Layers menu may depend on the formation layer) and the tests of formations or of a fixed chart pixel.
- New test `chart-card-scan.spec.ts` (@UI-22): the card opens and works while the search is 6 s late, at 1280 and at 900 px, and stays open when the search ends. It was green from the first run, because the product was already right; so it is a guard, not a repair. Check that it can fail: with a temporary change that shows "Genel bakış" only after the search (`!scan.loading` in `OneChart`), both cases failed (15 s each: the overview came only at the end of the delay). The change was reverted.
- The unused prop `collapseSignal` of `FloatingCard` is removed.

## Measurement (Mac, mocked build, one run each, `heavy_lock`, 3 workers)
Eight specs with `openOverview` against the same specs on `main` (96 tests, same build):

| Spec | Tests | Before | After |
|---|---|---|---|
| accounts | 11 | 34.2 s | 25.0 s |
| analysis-chart | 8 | 35.1 s | 22.5 s |
| analysis-trades | 5 | 21.9 s | 7.5 s |
| analysis | 15 | 48.6 s | 27.2 s |
| bot-metrics | 7 | 16.3 s | 11.8 s |
| logs-ui | 14 | 40.9 s | 31.1 s |
| system | 13 | 46.4 s | 33.0 s |
| tooltips | 23 | 49.8 s | 45.8 s |
| Sum of the test times | 96 | 293 s | 204 s |

All 96 passed before and after; the new spec adds 2 tests (98 passed). The sum is the time of all tests added together; the wall time of the run was 1.8 min before and 1.4 min after. The gain on this fast Mac is the time of the former wait; on the CI runner (search about 6 s) each former wait was up to 6 s longer.
