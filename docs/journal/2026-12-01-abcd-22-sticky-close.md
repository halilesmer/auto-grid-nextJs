---
date: 2026-12-01
author: Claude
type: fix
status: closed
pr: []
features: [FRM-05, FRM-08]
areas: [frontend, tests]
---

# AB=CD: ABCD-22 stays checked after a close beyond the zone (1130-A1.5)

## Problem
The rule book: a close beyond the zone at D is a closing stop. The zone is broken, and the setup is not traded later as "an AB=CD was here". The close is a fixed event.

`evaluateFull` measured ABCD-22 again at each close, with today's D and today's zone list. So a checked ABCD-22 could fall back. The year walk (H1, XAUUSD and EURUSD) shows 50 such cases (XAUUSD 30, EURUSD 20), in two ways:
- **M1, D makes a new extreme (24 cases).** The close search starts at today's `d.idx`. When D moves on, the earlier close is outside the range.
- **M2, D stays (26 cases).** The zone that the close broke leaves `env.frz` at a later close, or its limits change.

Cases, with real candles (UTC, H1 close time):
- M2 XAUUSD sell, A 2026-01-02 20:00: checked 2026-01-12 11:00 to 13:00, at 14:00 the zone is not in the list and ABCD-22 falls to "not measurable".
- M2 EURUSD buy, A 2026-03-04 13:00: checked 2026-03-09 01:00 to 03:00, falls at 16:00.
- M1 EURUSD buy, A 2026-02-13 20:00: at 2026-02-17 04:00 `invalid` (ABCD-20, ABCD-22); at 06:00 D moves to 1.18376 and the verdict is `valid`.
- M1 XAUUSD buy, A 2026-04-21 01:00: at 2026-04-28 15:00 ABCD-22 checked; at 16:00 D moves from 4555.69 to 4555.12 and ABCD-22 falls, only ABCD-20 stays.

## Change
- `closedBeyondEarlier` (new, `abcdChecks.ts`) and a store per context, `closeBeyondStore`, key `tf|A|B|C|C.price` (like `entryRuleStore`). Value: last candle checked and a hit flag.
- Each candle `k` from `k1` (first touch of level 1, ABCD-08 tolerance) to the candle before the last is checked once, in its own environment: `shapeOf(..., k)` for D and `buildEnv` up to the close of `k` for the zones. The zones are the same sets as in `evaluateFull`: near zones, engulf zones and the turned (`broken`) zones on the other side.
- Pre-filter as `need22` in `entryChecksAt`: only a close near or beyond level 1 builds the environment.
- The last candle stays with the live measure of `evaluateFull`. So the store costs at most one new candle per search step.
- `evaluateFull`: ABCD-22 is met when the store has a hit, else as before. Not used for own points (`dInput`).
- Not touched: `entryChecksAt`, `entryRuleOf`, entry rule, trade code, texts, `frz.ts`.

## Remaining gap
Closes before `k1` are not covered by the store: only today's D measures them. At that time D has not reached level 1, so no trade is possible; the list can still fall back for such a candidate. We found no case in the year walk. A close can also miss in the store when a zone was in no environment at its candle (the zone forms later): that is correct, no look ahead.
When a hit is stored, a later candle with another D does not unset it. This is wanted (closing stop).

## Measurement
Year walk as in `2026-11-30-abcd-entry-walk-h4-d1.md`, H1 + H4 + D1, XAUUSD (15 031 rows) and EURUSD (17 671 rows), all candidates, before = `origin/main` (PR 704) and after = this change.
- Rows that exist: identical sets (0 only in one run).
- Changed rows: XAUUSD 456, EURUSD 759. In every one only ABCD-22 and `invalidBy` change (EURUSD also `verdict` in 14 rows). ABCD-22 goes from `unmet` (379 + 631) or `unmeasurable` (77 + 128) to `met`; none goes the other way. Every changed row has a D.
- The verdict flips `valid` to `invalid` in 14 EURUSD rows: H1 2026-02-13 20:00 buy (2 rows, 17 Feb 06:00 to 07:00) and H4 2026-03-30 16:00 sell (12 rows, 14 Apr 00:00 to 11:00). Neither has a trade (trade lists equal).
- Trades: acceptance list the same, 2 trades (XAUUSD H1 2026-07-17 16:00 reversal path and 2026-10-09 07:00 RSI path), 0 in EURUSD. No trade dropped, no new trade, entry and stop unchanged.
- `!d` and `!reached`: no changed row has D missing. The store starts at `k1`, where level 1 is reached by definition, so a candidate that has not reached level 1 is never changed.
- Time (walk of the whole year, same machine, two runs each, ms): XAUUSD before 73 216 / 72 135, after 73 917 / 70 966. EURUSD before 77 484 / 81 866, after 77 726 / 77 146. No difference outside the noise.

## Golden record
`formation-scan-golden.json` rewritten (`GOLDEN_UPDATE=1 KEY_MAX=75000 EVALUATED_MAX=6000 ... --workers=1`; with several workers each worker writes a part of the file). 47 of 828 keys changed (44 fixture files of the full result compared). Full JSON before and after: the difference is only in AB=CD candidates, only in the check `ABCD-22`, `invalidBy` and in 3 hits `verdict`. No other formation, no trade field, no other check.

## Tests
`formation-abcd-close-sticky-lib.spec.ts` (@FRM-05): the four cases above, real candles of `long-leg-*-h1.json`. First red (ABCD-22 `unmeasurable` or `unmet`), then green. Specs of "Rule for the next change" (`2026-11-29-abcd-entry-rule.md`) pass: entry-checks, entry-rule, trade-only, scan golden, bases sweep.
