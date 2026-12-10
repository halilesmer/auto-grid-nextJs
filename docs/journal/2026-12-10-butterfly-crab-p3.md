---
date: 2026-12-10
author: Claude
type: feature
status: open
pr: [807]
features: [FRM-13, FRM-14]
areas: [frontend, tests, docs]
---

# Butterfly and Crab decisions 1208-A16/A20

## Request
- Third step of the formation review 1208-A4, after Gartley (PR 802) and Bat/Cypher (PR 806).
- Decisions of 2026-12-09: A16.1 and A20.2 (entry), A16.2 (BUT-15), A16.3 and A20.3 (1 pip), A16.4 and A20 (SIG-38), A20.1 (CRB-15).

## Solution
| Decision | Change |
|---|---|
| A16.1, A20.2 | Entry (SIG-05, `harmonicEntry.ts`): RSI(7) of the first candle that touches D is at an extreme: entry at that touch (as before). Else: entry at the close of the first candle at whose close a reversal candle at D exists, stop 1:1 to TP1. Else: no entry, the verdict is `forming`. One parameter: `ENTRY_PARAMS.butterflyCrab`. |
| A16.2 | BUT-15 reads the next higher timeframe with `higherTrendTf` (W1 for D1). `higherWith` is deleted. |
| A16.3, A20.3 | BUT-02/04/07, CRB-02/04/06/08 and the touch of D hold up to 1 pip before the level. Exclusions have no tolerance. |
| A16.4, A20 | SIG-38 blocks the entry at the touch. No exception. It does not apply to the reversal path (same as ABCD-27). |
| A20.1 | CRB-15 holds for H4 and D1 (`HARMONIC_PARAMS.highTimeframes`). `preferredTimeframe` is deleted. |

## Design decisions
- The reversal scan of the entry is the same as the AB=CD reversal path (decision of the coordinator, 2026-12-10): formation timeframe and next lower timeframe (`reversalBandOnly`, `reversalAt` with zones only if necessary). Only candles in which a high-volume engulf is complete are examined, with the data up to their close, so a later candle cannot change an entry. One difference to AB=CD: an older engulf that gets a zone only later does not count. Reason: a check of each candle made the page search three times slower (about 0.65 s to 2.1 s; now about 0.9 s). The check rows BUT-16/CRB-16 do not change: lower timeframe only.
- The lower timeframe counts only if its data reaches back to the touch candle. The H4 history window is shorter than the D1 window.
- If TP1 is already behind the close of the entry candle, there is no trade block (same as AB=CD).
- The RSI row (BUT-13/CRB-13) shows the value of the touch candle.
- The search does not skip a base with D before the history window (`entryAfterD`), because the entry can be after D.

## Known limits
- A reversal candle of the lower timeframe that is complete before the price reaches D, in the same formation candle as D, counts. AB=CD, CDT and BUT-16 do the same.
- When D is touched and the entry waits, the chart arrow shows "waiting" at the D level, as for AB=CD.

## Tests
- New: `e2e/mocked/formation-but-crb-p3-lib.spec.ts` (D1, H4, H1, M15).
- Changed expectations (approved by the coordinator): 1 pip (`formation-but-lib`, `formation-crb-lib`, `formation-boundaries-lib`); CRB-15 in D1; entry rule 1209-A16.1 on series with one timeframe (`formation-but-lib`, `formation-crb-lib`, `formation-harmonic-valid-first-lib`, `formation-harmonic-x-window-lib`).
- Changed inputs, same expectations: touch entry tests use a long C to D leg (`formation-trade-lib`, `formation-harmonic-trade`, `formation-but-lib`, `formation-crb-lib`, `formation-entry-settings-lib`, `formation-d-arrow-lib`). With the short leg, SIG-38 blocks the entry or RSI is not at an extreme.
- Page tests: `formation-d-freeze` (long C to D leg), `formation-d-arrow` (state `done` uses `but-sell-h4-01`; state `invalid` now shows no Butterfly), `formation-history-ui` (the ended card uses a hand-made series), `formation-page` (Deep Crab is `forming`).
- Coverage lost: `formation-harmonic-x-window-lib` no longer shows that a running XABCD trade stays after X leaves the window (no M5 data, so no Crab entry).

## Versions
- `RULE_VERSION`: BUT 6, CRB 7. No other formation reads the Butterfly or Crab result (`scan.ts` ANALYZERS).
