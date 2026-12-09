---
date: 2026-12-08
author: Claude
type: feature
status: done
pr: []
features: [FRM-63, FRM-05, FRM-08, FRM-13, FRM-14, FRM-21]
areas: [frontend, tests]
---

# M5 is the lower timeframe of M15

## Request
- 1208-A6.3.3, part of the formation review 1208-A4 (requirement: each formation works the same on all timeframes).
- The rulebook says that the reversal candle can be on the formation timeframe "or lower". Halil decided on 2026-11-19 that "lower" is one timeframe lower.
- Under H1, H4 and D1 the rules read the next lower timeframe. Under M15 they read nothing, because the search did not load M5. Rules that need the lower timeframe were "unmeasurable" on M15.
- Halil chose variant B: load M5 as a lower timeframe only.

## Solution
| File | Change |
|---|---|
| `lib/formation/params.ts` | New `LOWER_ONLY_TF = 'M5'`, `CANDLE_TIMEFRAMES` (context plus M5) and `CandleTimeframe`. `TrendTimeframe` now includes M5. `CONTEXT_TIMEFRAMES` is unchanged. |
| `lib/formation/requests.ts` | `LOAD_DAYS.M5 = LOAD_DAYS.M15` (window plus trend lead). `formationRequests` returns five requests. `gapInHistory` uses the M15 window for M5. |
| `lib/formation/context.ts` | The input can carry M5. M5 gets RSI, wave, ATR and wide/narrow like every timeframe. `timeframes()` does not list M5: no zones, no Fibonacci, no search. M5 without candles counts as not loaded. |
| `lib/formation/reasons.ts` | `computeEnv` adds the M5 view and trend. Both are computed only when a rule reads them. New `lowerTfOf(env, tf)`: M5 under M15, else `neighborTf(env, tf, 1)`. |
| `lib/formation/trdFormation.ts` | The trend model of M5 has the label M15 (as W1 has D1). The label only drives the zone geometry. |
| `abcdChecks.ts`, `cLeg.ts`, `cdtChecks.ts`, `xabcd.ts`, `sigChecks.ts`, `enc.ts`, `reasons.ts` (G8) | The rules that read candles or the trend of the lower timeframe use `lowerTfOf`. |
| `lib/formation/reversal.ts` | The scan timeframes and the timeframe of a reversal candle can be M5. |
| `lib/formation/scanKey.ts`, `hooks/useFormationScan.ts` | The page loads M5. The scan signature includes M5, so a late M5 answer starts the scan again. |
| `components/formation/FormationScanRunner.tsx` | Favorites and alarm load M5. They read M5 at the cadence of M15: the scan runs at the M15 close and reads only M5 candles up to then. |
| `hooks/useFormationHistorySync.ts` | The history scan loads M5. |
| `e2e/fixtures/mock-worker.ts` | A test with fixed candles and no M5 series gets no M5 candles. Sine candles would change the checks of its fixed M15 series. |

Rules that now read M5 under M15:

| Rule | What it reads on the lower timeframe |
|---|---|
| ABCD-20 and Erken dönüş (AB=CD) | Engulf after D |
| C leg (AB=CD trade block) | Reversal candle after C; small AB=CD (trend pivots) |
| CDT-13 and the confirmation candle | Engulf after H2 |
| BUT-16, CRB-16 | Engulf after D |
| SIG-28, SIG-29 | Engulf at the last candle |
| G8 (reasons) | Engulf at the last candle |
| ENC-01, KEI | Trend direction |

## Decision
- **Decision (Halil, B):** M5 is loaded as a lower timeframe only, the counterpart of W1 (FRM-34). The worker is not changed: it already serves M5 rates.
- **Decision (coordinator, 2026-12-08):** M5 gets a trend model, computed only when read. ENC-01, KEI and the small AB=CD of the C leg need it. M5 has no zones and no Fibonacci.
- `lowerTfOf` is a new function. `neighborTf` is unchanged, because its callers also read Fibonacci (FIB-27, FIB-28) and higher timeframes.
- **Cost (Bedel):** each search loads M5 for 20 days (about 5 760 candles per symbol). Favorites and alarm read M5 once per M15 candle, not once per M5 candle.

## Known limit
- FIB-27 compares the Fibonacci band with the next lower and the next higher timeframe. M5 has no Fibonacci, so on M15 FIB-27 reads only H1 (as before).
- M5 has no zones. On H1 a reversal candle on M15 can touch an M15 zone. On M15 a reversal candle on M5 can touch only an M15 zone or the band around the point.

## Verification
- New `e2e/mocked/formation-m5-lower-lib.spec.ts` (@FRM-63), 13 tests. Each rule test has the signal only on M5.
- Red on the code before the change (commit 53f53495, same tests in a separate worktree): all 11 rule tests failed. Examples: ABCD-20 "unmet" instead of "met", BUT-16 "unmeasurable" instead of "met", G8 `null` instead of `true`, ENC-01 trend `undefined` instead of "up", Erken dönüş without trade.
- Green after the change: 13 passed.
- `tsc --noEmit` and `eslint` clean.
- Changed expectations (follow from decision B, no check was relaxed): `formation-ask.spec.ts` (FRM-48) expects the scan timeframes D1, H4, H1, M15 and M5. `formation-page.spec.ts` (FRM-30) expects 5 rate requests per favorite scan instead of 4.
- First precheck: 9 failures. Seven were the expectations above. Two (`chart-one-chart.spec.ts`, UI-22, M5 chart) had an empty M5 chart: the mock first gave no M5 candles to every M5 request of a test with fixed candles. Now only the M5 request of the formation search (period `LOAD_DAYS.M5`) gets no candles.

### Golden difference
- Full output before and after (`GOLDEN_FULL_DIR`), 826 files: all fixture keys are equal. The fixtures load one timeframe only.
- Only the three page runs (`pageScan`, all timeframes plus M5 as the page loads them) changed. Each has 38 hits before and after. No verdict, entry, stop or target changed. The mock candles are a sine curve without an engulf on M5, so the changes go from "unmeasurable" to "unmet":

| Page run | Formation (M15) | Change |
|---|---|---|
| USOUSD 11-12 16:21 | ABCD | C leg: candle and small AB=CD unmeasurable → unmet |
| USOUSD 11-12 16:21, EURUSD 11-12 14:00 | GAR | SIG-29 in the trade block unmeasurable → unmet |
| all three | CRB | CRB-16 unmeasurable → unmet |
| EURUSD 11-12 05:00 | 2618 | SIG-29 in the trade block unmeasurable → unmet |

- Rule versions: ABCD, GAR, CRB and 2618 go up by one (their golden changed). CDT also goes up by one (hooks/RULES.md §4.20): on M15, CDT-13 is required without an RSI extreme, and an engulf on M5 can now give a CDT trade that the fixtures do not show.
- BUT also goes up by one (hooks/RULES.md §4.20): on M15, BUT-16 now reads M5 and goes from "unmeasurable" to met or unmet, as CRB-16 does in the golden; no fixture shows it.
- BAT, CYP, LIB, OBO and TDF keep their version. On M15 they change only SIG-29 in the trade block; the history record (entry, stop, targets, status) does not contain it.

### Measurement (page scan, `pageScan`, mock candles, fixed clock)
- Same process, the runs with and without M5 alternate (8 runs each after one warm-up).

| Page run | Median without M5 | Median with M5 | Change | Trend steps without → with |
|---|---|---|---|---|
| USOUSD 11-12 16:21 | 951 ms | 1146 ms | +20 % | 4 983 → 8 922 |
| EURUSD 11-12 05:00 | 966 ms | 1004 ms | +4 % | 4 924 → 8 728 |
| EURUSD 11-12 14:00 | 881 ms | 923 ms | +5 % | 4 971 → 4 971 |

- The work counters (`evaluated`, `keyBuilds`, `abcdFull`) are equal. The trend steps grow where a rule reads the M5 trend.
- The limit of the plan was +25 %. All three runs are below the limit. The times scatter by about ±30 % under load on this Mac.
