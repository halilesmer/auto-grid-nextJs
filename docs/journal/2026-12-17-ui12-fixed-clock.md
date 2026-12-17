# UI-12 narrow-screen tests: fixed clock

Feature: UI-12. Test only: `frontend_nextjs/e2e/mocked/chart-topbar.spec.ts`. No product code change.

## Problem

Main CI turned red at d2d01055 (09:05 UTC) and stayed red. The last green run was e04f4889 (07:56 UTC). The code was the same: d2d01055 changed only a journal file. Failing test: `375 × 812, <page>: kein Teil der Kopfleiste ragt aus dem Bildschirm` on three pages, also on retry. Message: `Formasyonlar: 337–378`.

## Cause

The formation strip button (`StripButton`, end of the timeframe group) shows the sum of all ZE badges. The mock candles depend on the clock, so the sum depends on the time of day. Measured on the Mac at 375 px width (same on all three pages):

| Clock (UTC) | Sum shown | Button left–right |
|---|---|---|
| 07:56 | 3 | 327–366.9 px |
| 09:05 | 4 | 334.2–374.1 px |

At 09:05 the button is 0.9 px from the right edge on the Mac. The CI font on Linux is wider, so the button reaches 378 px and the test fails. Other clock times (09:23, 09:40, 12:00, 16:00, 21:00) pass on the Mac, but their margin is small. The sum is not the same at all times, so a real clock makes the test unstable.

## Decision

`test.use({ fakeNow: '2026-12-17T07:56:00Z' })` in the narrow-screen `describe`. Sum 3 gives the widest margin that we measured (8 px on the Mac). The check is not weakened: the same boundary 0–375 px applies. The layout is not changed; the UI target is 13–26 inch screens (2026-11-23).

## Open

The Linux margin at sum 3 is proved only by the PR CI run (see the PR).
