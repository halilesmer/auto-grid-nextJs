---
date: 2026-12-01
author: Claude
type: diagnosis
status: open
pr: []
features: [FRM-39, FRM-05]
areas: [frontend, tests]
---

# AB=CD page tests: no valid trade with big target or re-entry in the fixtures (1130-A1.4)

## Request
13 page tests of `formation-trade.spec.ts` (@FRM-39) run with the entry rule off (`ruleOff`, `entryRuleSwitch.ts`, `NEXT_PUBLIC_E2E_SWITCHES`). Task: move them to a trade that is valid at the entry, then remove the switch. This entry records what was measured. The switch stays; no test was moved.

## Measurement
- Scan: every H4 fixture in `e2e/fixtures/formation`, every candle from index 40, entry rule on (`analyzeAbcd`, fixture trend). 75 states with an entered trade (the same real triples recur in many fixtures: `abcd-buy-h4-02`, `crb-buy-h4-01` sell A 1760544000, `enc-form`, `kei-form`, `sig-nosignal`, `sig-rsi`, `tdf-box`, `but-form`, `cyp-bad`).
- In none of the 75 states the trade has a big target (`trade.big`) or a re-entry (`trade.re`).
- Why the fixtures of the 13 tests have no entered trade with the rule on:
  - `crb-buy-h4-01` (big target, harmonic D): RSI(7) at D is 37, no engulf candle after D (ABCD-20), so the candidate waits (`forming`).
  - `crb-form-h4-01` (re-entry, two targets, wick tests): RSI(7) at D is 29 to 45. With the tweaks of the tests the verdict is `invalid` (ABCD-20, ABCD-22).
  - `abcd-neg-h4-01` (zone return warning): RSI(7) at D is 44; also ABCD-23.

## What was tried (all without a valid entry)
- Move the closes of the n candles before D to their lows: for n up to 5 the triple stays, but RSI(7) stays near 37. For n of 6 or more the triple moves (ABCD-22, ABCD-23).
- Add an engulf candle after D: ABCD-20 needs both candles to be wide (range at least 1.5 times the mean of the 20 candles before; `WIDE_RANGE_PARAMS`).
- Reversal path on `crb-form-h4-01` (D candle: wide bear candle; next candle: wide bull candle that closes above its high): after the D candle closes inside the zones (ABCD-22 gone) and the D candle is wide, the verdict is `valid` but there is no trade.

## Cause of the missing trade on the reversal path
`turnTradeOf` needs TP1 on the profit side of the entry. Entry is the close of the reversal candle. TP1 = D + 0.382 × (start − D). For the triple of `crb-form-h4-01` (A 101.289, D about 100.25) TP1 is about 100.65. The wide previous candle needs a range of about 0.55 (1.5 × 0.37, the mean of the 20 candles before), and the reversal candle must close above its high, so the entry is about 100.8 or higher. Entry is above TP1: no trade (decision 4 of the entry rule). Both numbers belong to the real candles of the fixture: a valid reversal-path trade needs a triple with a larger A − D, or calmer candles before D (smaller mean range). The RSI path needs RSI(7) at D at or below 25 (ABCD-18) or 20 (ABCD-17) and SIG-38 (ABCD-27) must not apply.

## Result
- Moved: none. Switch and `ruleOff` stay for all 13 tests.
- Not moved, and why: a trade that is valid at the entry, with a big target (5 tests) or with a re-entry section (7 tests) or with the zone return warning (1 test), needs a new synthetic series for the triple (X before A for the big target, an engulf zone that touches D, calm candles before D, RSI or reversal candle at D). The real candles do not hold it.
- Next step (not done): build that series as one new fixture (calm 20 candles before D, A − D at least 1.5 times the wide range) and derive the variants by candles after the entry. Done criterion: `formation-trade.spec.ts` passes with the rule on and the repository has no switch (`grep entryRuleSwitch` empty).
