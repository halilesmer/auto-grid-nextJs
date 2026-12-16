# 1214-A14.6: synthetic tests for the Libra touch rules

Features: FRM-09, FRM-54. No rule change. Rule version and golden files are unchanged.

## What was missing

PR 842 (1214-A2.3.4) added two behaviors to `libChecks.ts`. Only the golden files tested them.

- (a) `lightOf`: a Libra base whose target lies behind both edges shows once, at the close of its touch candle. At the next candle it is no candidate.
- (b) `compare` with `noTradeOf`: with an equal number of violated conditions, a touched base without a target ranks behind a candidate with a real trade.

## Tests

`e2e/mocked/formation-fixed-target-side-lib.spec.ts`, tags `@FRM-09` and `@FRM-54`.

- (a) Series `LIB_ROWS`, sell and buy (mirror). At candle 31 (touch) the shown base has P3 = candle 30, `reason.tp1 = 'targetBehind'`, no entry and no status. At candles 32, 33, 36 and 40 the shown candidate is another base.
- (b) Direct tests of `compare` and `noTradeOf`. Two bases with equal violations: the base with a trade ranks first, also when its P3 is older. Fewer violations rank first, also for the base without a target. Two bases with a trade: the newer P3 ranks first.

`compare`, `noTradeOf` and `lazy` are exported only for these tests. `compare` reads P3 from `lazy`, so the test must register its candidates there. The behavior is the same as before.

## Red proof

- (a) With the guard line in `lightOf` as a comment, the two (a) tests fail (candle 32 still shows P3 = candle 30).
- (b) With `noTradeOf` removed from `compare`, the test "equal number of violated conditions" fails (`compare(trade, noTrade)` returns 10, not below 0).

## Finding

(b) never fires in the real series. Scan: 22 fixtures (`lib`, `crb`, `cyp`), every candle from 30, shown candidate with and without `noTradeOf` in `compare`: 0 differences. 150 random tails after `LIB_ROWS` gave 0 differences too. The reason: with equal violations the newer P3 already wins, so the rule only matters when the base without a target has the newer P3. (b) is a defensive guard.
