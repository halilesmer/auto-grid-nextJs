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
- New test `chart-card-scan.spec.ts` (@UI-22): the card opens and works while the search is 6 s late, at 1280 and at 900 px, and stays open when the search ends. It was green from the first run, because the product was already right; so it is a guard, not a repair. Check that it can fail: see the PR.
- The unused prop `collapseSignal` of `FloatingCard` is removed.

## Open
- The effect on the run time of the six group-3 specs: see the PR (measured on the Mac, one run each before and after).
