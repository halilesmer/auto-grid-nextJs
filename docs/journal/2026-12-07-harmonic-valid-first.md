---
date: 2026-12-07
author: Claude
type: feature
status: done
pr: []
features: [FRM-54, FRM-07, FRM-14]
areas: [frontend]
---

# Harmonics: a valid candidate goes before an invalid running trade (1205-A1.3 = C, 1207-A8)

## Request

Decision 1205-A1.3 = C (Halil, 2026-12-05) applies to OBO, LIB, CDT, 2618 and TDF (`tradeSearchOf`, PR 763). The harmonics (Gartley, Bat, Butterfly, Crab, Cypher) and AB=CD kept their own priority rule. Measure the effect of C on them, then apply it if the coordinator accepts.

## Measurement (before the change, temporary branch)

Data: the 110 formation fixtures and three real series (EURUSD H1, EURUSD H4, XAUUSD M15), from 35 % of each series to its end, the same method as the TDF measurement of 1205-A1.3.

- Trades in the record (`shownTrades`, verdict at the close of the entry candle): valid BAT 39 → 42, valid CRB 73 → 75. GAR (13), BUT (35) and CYP (0) do not change. The shown invalid trades do not change (CYP 847, GAR 807, BAT 520, CRB 226).
- AB=CD: no effect. Its entry rule (1126-A20.2.1.2) accepts only a trade with a valid candidate at the close of the entry candle, and the verdict freezes there (1130-A1.1). In the measurement, the running trade with priority was never not valid (0 cases). The AB=CD path does not change.
- Close by close (16 816 closes, two contexts, with and without C): 18 differences. Each difference changes the shown candidate from invalid to valid. No valid trade is removed from the card (1121-A1.3 stays).
- Golden per formation: 7 keys in 6 fixtures change (BAT 3, CRB 4).

Decision 1207-A8 (coordinator, with the authority of 1206-A23): accept. C applies to the harmonics in `analyzeXabcd`; AB=CD does not change.

## Change

- `xabcd.ts`, `analyzeXabcd`: in the loop over the running trades, a running trade with verdict `invalid` is skipped when the best base of the last candle is `valid` (and is not this trade). The loop continues, so a valid running trade that entered later keeps the priority. Against an invalid or forming best base, the invalid running trade keeps the priority. The verdict is the verdict of the measured candidate. This is the same rule as in `tradeSelect.ts`.
- `harmonicValidFirst` (`{ on: true }`): a switch for tests only. With `on = false` the search shows the old priority.
- Rule version: BAT 4 → 5, CRB 3 → 4. GAR, BUT, CYP and ABCD: unchanged (their golden hashes do not change).

## Same trade key, other base (gar-sell-h4-01)

In the series gar-sell-h4-01 (the same candles as tdf-flag-h4-01), Crab sell, close 355: two bases have a trade with the same entry candle (344) and the same entry, so the same `tradeKey`. Before the change, the card showed the base that was shown at the entry (frozen points, verdict invalid, status TP1). With C, the invalid base is skipped and the card shows the other base (verdict valid, status open). The trade key is the same, the points and the status are different. `tradeSearchOf` has the same behaviour. The record does not change, because the record reads the verdict at the close of the entry candle.

## Test

`e2e/mocked/formation-harmonic-valid-first-lib.spec.ts` (`@FRM-07`, `@FRM-14`, `@FRM-54`):

- Bat (bat-sell-h4-02): at close 104 the invalid running trade (entry 100) is shown; at close 105 the valid Bat with entry 105 is shown.
- Crab (f2618-sell-h4-02): at close 67 the invalid trade (entry 55) is shown; at closes 68 and 69 the valid Crab with entry 68 is shown (a later valid running trade keeps the priority).
- Close by close on all series, in parts of 120 closes: each difference between the search without C and with C goes from invalid to valid, and differences occur only in the 7 expected series.
- The seven difference closes of the measurement: without C invalid, with C valid.

The first two tests and the last test failed before the change (shown verdict `invalid` at close 105 and 68).

Each context in this test is isolated from the shared memo of earlier closes (`isolateShown`). The memo shares rule-B results between contexts with the same candles and settings (1204-A3.2) and does not know the test switch. Without the isolation, a context with C read the earlier closes of a context without C in the same process: at bat-sell-h4-02 close 106 a fresh context showed the buy Bat instead of the end of the sell Bat. In production the switch does not change, so the memo is correct. With isolated contexts the comparison gives the same 18 differences in the same 7 series.

Changed test: `formation-gar-bat-lib.spec.ts`, "bat-sell-h4-02". It asserted the old priority: at 10-24 16:00 the earlier running buy Bat (verdict invalid) was shown. This is one of the 18 differences of the decision. Now the test asserts the valid sell Bat at 10-24 16:00, the end of the sell trade at 10-24 20:00 (TP2), the running buy Bat again at 10-27 04:00, and its end at 10-27 16:00 (unchanged). The buy Bat stays in the search and shows its end once, as before.

## Cost

C compares the verdicts of candidates that the search already measured. It adds no measurement.

Browser, M15 mock page (`data-scan-ms` of the first scan, `DEFAULT_TREND_SETTINGS`), production build, 2 workers, 6 runs per build, the same tree with the switch on and off:

| Build | Load (1 min) | ms |
|---|---|---|
| C on | 4.5 | 1885–2178 |
| C off (as before) | 7.2 | 2086–2333 |

A first measurement at a higher load (6–14) also showed no consistent difference (C off 1872–2256 and 2067–2225 ms, C on 2099–2369 and 1854–2173 ms).
