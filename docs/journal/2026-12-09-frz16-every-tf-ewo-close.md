---
date: 2026-12-09
author: Claude
type: feature
status: open
pr: [793]
features: [FRM-01, FRM-02, FRM-07, FRM-08, FRM-12, FRM-13, FRM-14]
areas: [frontend, tests, docs]
---

# Manipulation wick on every timeframe, formation wave on the close

## Request
- Part of the formation review 1208-A4. Requirement: each formation works the same on all timeframes.
- 1208-A6.3.4.2: the manipulation wick (FRZ-16) applies on every timeframe. The candle of the timeframe of the zone is measured.
- 1208-A6.3.4.1: one zone for each side on M15. The code already had this value. Only the comment changed.
- 1208-A6.2.3.1: the wave (EWO) of the formation detection uses the close, as the chart EWO and the trend line do.

## Solution
| File | Change |
|---|---|
| `lib/formation/frz.ts` | `zoneGeometry` has no timeframe condition and no timeframe parameter. |
| `lib/formation/params.ts` | `FRZ_PARAMS.manipulation` has only `ratio: 2`. `WAVE_PARAMS.source = 'close'`. |
| `lib/formation/context.ts` | The wave uses `WAVE_PARAMS.source`. |
| callers of `zoneGeometry`, `zoneAt`, `secondTop` | The unused timeframe argument is removed. |
| `lib/formation/ruleVersion.ts` | All 11 versions are raised by 1. The golden hash of each formation changed. |
| `docs/formation-rules-explainer.md` | New file (Turkish): notes for a later explanation page and tooltips. |

The trend line computes its own EWO from `ewoSource`. Its pivots did not change. The trend line anchor (TRD-36) reads `zoneGeometry`, so the anchor now moves on every timeframe.

## Measurements
Dumps before the change, after FRZ-16 only, and after both changes (`GOLDEN_FULL_DIR`). The two effects are separate.

### FRZ-16: fractal zones and anchors in the fixtures
The fixtures have no M15 series.

| Timeframe | Fixtures | Zones with a new width | Anchor points changed (fixture trend / chart default) |
|---|---|---|---|
| H4 | 100 | 0 of 21726 | 0 of 356 / 0 of 131 |
| D1 | 9 | 319 of 1670 | 3 of 14 / 2 of 16 |
| H1 | 1 | 67 of 303 | 1 of 2 / 2 of 4 |

Trend pivots changed in 0 fixtures.

In the scan results (same candidate before and after): 33 check states changed (GAR-10 8, CYP-09 8, ABCD-22 4, BAT-11 4, ABCD-13 3, CRB-12 2, ABCD-10 1, TDF-09 1, CDT-10 1, BUT-12 1). One verdict changed (ABCD, D1: invalid to forming). TDF shows another candidate in 16 runs; 2618 and OBO in 1 run each. Stop levels of the same candidate changed for CDT (13), 2618 (12) and TDF (8); targets for TDF (2) and LIB (1). The three page runs add stop changes for 2618 (2), CDT (3) and TDF (2). The emergency stop moves with the stop.

### Wave on the close (fixtures, page runs and candle-by-candle runs)
| Row | Changed states |
|---|---|
| CYP-05 | 51 |
| OBO-08 | 38 |
| CDT-09 | 19 |
| CRB-14 | 16 |
| ABCD-19 | 16 |
| GAR-14 | 14 |
| GAR-19 | 1 |
| SIG-15 / SIG-16 (rows in CDT, LIB, OBO, TDF) | 39 / 33 |
| BUT-14, T618-08 | 0 |

- Verdict changes for the same candidate: 0. Entry, stop and target changes for the same candidate: 0. Trend pivots: 0 changes.
- CYP shows another candidate in 8 fixture runs, because CYP-05 is a required rule and the selection reads it. In 3 of these runs the entry, the stop and the target of the shown trade appear or change.

## Changed test expectations
| Test | Change | Reason |
|---|---|---|
| `formation-frz-lib` | H1 case "no manipulation" replaced by D1, H1 and M15 cases "met". | Decision 1208-A6.3.4.2. |
| `formation-base-lib` | `WAVE_PARAMS` and the context wave expect the close. New test. | Decision 1208-A6.2.3.1. |
| `formation-boundaries-lib` | The zone candles have a body now. Assertions are the same. | A candle without a body is a manipulation wick; the tests need a normal zone of width 1. |
| `formation-fib-lib` (fib-counter) | FIB-30 met to unmet. | The D1 high of 2025-09-12 has a wick of 5.7 times the body. The zone is narrower. |
| `formation-but-lib` | BASE: BUT-14 unmet. New case with a shorter C to D leg for "met". | On the close, the steep C to D leg has its full momentum. |
| `formation-crb-lib` | BASE: CRB-14 unmet (Deep Crab stays met); bonus score 3/6. | Same reason. |
| `formation-cyp-lib` | `cyp-sell-h4-01`: CYP-05 unmet. One synthetic case: CYP-05 now met. | Wave on the close. |

## Verification
- The new tests were red before the change (4 failed) and are green after it.
- `scripts/features/precheck.sh`: PRECHECK OK, e2e 5810 passed, 0 failed, 0 flaky; worker, lint and tsc ok.
- Read-only review (`reviewer`): no critical finding. FEATURES.md, two test comments and one sentence of the explainer were corrected after it.
- `scripts/features/rule-version-check.mjs`: exit 0.

## CI failure of the pull request
- Symptom: `formation-alarm-matrix.spec.ts` "+ fügt ein Produkt hinzu" exceeded the 30 s test timeout in CI (32 s, also in the retry). In the five `main` runs before it, the same test took 23 s to 29 s.
- Question: does the new code make the formation search slower? Measured with the build before and after the change, in alternating order:

| Measurement | Before | After |
|---|---|---|
| In-browser scan time (`data-scan-ms`, CPU throttled 4×, 2 × 10 runs, median) | 1058 / 1068 ms | 1065 / 1060 ms |
| Sum of long tasks of the page (same runs, median) | 8254 / 8384 ms | 8329 / 8312 ms |
| The failed test alone, 1 worker | 5.9 s | 5.9 s |
| The failed test, `--repeat-each=30 --workers=6`, failed runs (two rounds) | 14 and 11 | 22 and 8 |

- Cause: time, not the product. The favorites scan of the page blocks the main thread, and the clicks wait for it. The failures under load follow the load of the machine, not the build.
- Fix: this one test has `test.slow()`, as in PR 784. The assertions did not change.
- Evidence after the fix: the same test, `--repeat-each=30 --workers=6 --retries=0`: 30 of 30 passed (longest 50 s).

## Why
- The timeframe parameter of `zoneGeometry` was removed and not kept unused: a parameter without an effect suggests a difference between timeframes.
- The wave source is a constant in `WAVE_PARAMS`. It is not bound to the trend settings of the user, because these settings act only on the line.

## Open points
- [ ] A candle without a body (doji) with a wick is a manipulation wick (wick ≥ 2 × 0). This was already true on H4; now it is true on every timeframe. No decision about a minimum body exists.
- [ ] The indicator preset "Kural kitabı ayarları" still sets the EWO source (high + low) / 2. It now differs from the formation detection. The preset and its texts were out of scope.
