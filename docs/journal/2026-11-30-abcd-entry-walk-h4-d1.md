---
date: 2026-11-30
author: Claude
type: diagnosis
status: closed
pr: []
features: [FRM-05]
areas: [tests]
---

# AB=CD entry rule: H4 and D1 year walk, search for a second reversal-path trade (1130-A1.6, 1130-A1.7)

## Request
The measurement of 1126-A20.2.1.2 recorded only H1 candidates. This entry adds the H4 and D1 trades, checks the H4 trade named in that entry (18 Mar 2026), and looks for a second real trade on the reversal path. No code under `src/` changed. These lists are the base for later rule changes (SIG-38, ABCD-22).

## Method
- Walk: `analyzeAbcd` at every H1 close from 2025-11-03 to 2026-11-26, one context per symbol, H1 + H4 + D1 (`long-leg-{xauusd,eurusd}-h1.json`). The walk records every shown candidate that has a trade, per timeframe. XAUUSD 6300 closes, 265 s; EURUSD 6626 closes, 659 s.
- H4 and D1 bars are UTC buckets of the H1 bars (4 hour and 1 day). Broker bars can differ at the day edge (broker day starts at a different UTC hour), so an H4 or D1 time here can move by the broker offset. The D1 walk has no weekly split; the lib test builds D1 with `splitDaily`.
- Path: RSI path = ABCD-17 or ABCD-18 met at the entry candle (entry at level 1). Reversal path = ABCD-17 and ABCD-18 both unmet, ABCD-20 met (entry = close of the reversal candle).

## Trades (H1 + H4 + D1, all times UTC, open time of the entry candle)
| Symbol | TF | Time | Side | Entry | Stop | Path | Result |
|---|---|---|---|---|---|---|---|
| XAUUSD | H1 | 2026-07-17 16:00 | buy | 3997.47 | 3942.36 | reversal | TP1+TP2 |
| XAUUSD | H1 | 2026-10-07 15:00 | buy | 4061.99 | 3999.24 | RSI | TP1+TP2 |
| XAUUSD | H1 | 2026-10-09 07:00 | sell | 4186.73 | 4216.07 | RSI | closed at entry (breakeven) |
| XAUUSD | H4 | 2026-03-18 16:00 | buy | 4816.24 | 4654.88 | RSI | stopped (2026-03-19) |
| EURUSD | H1 | 2026-06-01 16:00 | buy | 1.16201 | 1.16032 | RSI | TP1+TP2 |
| EURUSD | H1 | 2026-08-28 17:00 | buy | 1.16145 | 1.15908 | RSI (ABCD-18) | stopped |
| EURUSD | H1 | 2026-10-01 10:00 | buy | 1.12962 | 1.12286 | RSI | stopped |

- No D1 trade in either symbol, and no H4 trade for EURUSD.
- H1 matches the accepted list (3 and 3). The only new row is the XAUUSD H4 trade.
- 18 Mar 2026: the walk gives the same trade as the PR 698 journal (16:00 buy 4816.24, stopped). The stop is 4654.88; first shown at 20:00 (close of the entry candle), shown as `stopped` from 2026-03-19 16:00 on (H1 close time). It is an RSI-path trade (ABCD-17 and ABCD-18 met, ABCD-20 unmet), so it is not a second reversal trade.
- The XAUUSD 17 Jul 2026 trade stays the only reversal-path trade.

Raw walk data: `/Users/halilesmer/Library/Application Support/Claude/side-session-notes/local_6d6cc83f-4d35-4774-ba88-f0afa9aafbf6/1130-a1.6-a1.7/w-h4-xauusd.json` and `w-h4-eurusd.json` (same folder: `fx.json`, `rows.json`, scripts `walk.spec.ts`, `fx.spec.ts`, `rows.spec.ts`).

## Search for a second reversal-path trade (A1.6): not found
Searched, with the same rule (shown candidate has a trade, unique per side, A, C and entry candle):
- Year walk XAUUSD and EURUSD, H1 + H4 + D1: 7 trades, 1 on the reversal path.
- All 110 formation fixtures in `e2e/fixtures/formation/` (each its own timeframe: H1, H4 or D1; symbols such as GBPUSD, GBPJPY, AUDUSD, XAGUSD, GBPCAD, GER40): 243 observations of a candidate with a trade, 7 distinct trades (abcd-breakc-h4-01, cdt-top-h4-02 and lib-zigzag-h4-01 share one, cyp-bad-h4-02, fib-levelprice-h1-01, sig-rsi-h4-01, trd-ref-d1-gbpcad). All 7 have ABCD-17 or ABCD-18 met and entry at level 1 (not at the candle close): RSI path, 0 reversal.
- 14 real candle windows from the `*-rows.ts` fixtures (XAUUSD M15 ×7, H1 ×4, H4 ×1, EURUSD H1 ×1 and H4 ×1): 5 distinct trades (XAUUSD M15 2026-03-26, 2026-07-02, 2026-09-28, 2026-10-06; EURUSD H4 2026-07-29), all RSI path, 0 reversal. The windows are short (96 to 1472 bars); the first 40 bars of each only warm up.
- Result: 19 distinct trade observations in total, 1 reversal trade. The reversal path stays covered by the one real trade (and its mirror) in `formation-abcd-entry-rule-lib.spec.ts`. Cause is probably the rule: the reversal path needs RSI(7) not at the extreme and a strong ABCD-20 candle with a valid candidate, which is rare. More real data (other symbols, longer H1 and H4 series) is the way to find a second one; the repository holds no other real series.

## Tests
- New in `formation-abcd-entry-rule-lib.spec.ts` (@FRM-05): XAUUSD 2026-03-18 16:00 H4 buy, RSI path (entry 4816.24 at level 1, not the candle close; stop 4654.88; ABCD-17 and ABCD-18 met, ABCD-20 unmet; open at the entry, stopped on 2026-03-19). It covers the H4 trade of the acceptance list.
- No reversal-path test was added because no second real trade exists.

## Acceptance list H1 + H4 + D1 (rule state of PR 698)
XAUUSD: the 3 H1 trades above and the 1 H4 trade. EURUSD: the 3 H1 trades. D1: none. Total 7.
