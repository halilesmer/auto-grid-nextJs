# A result does not go stale when the market is closed (1219-A3.1)

## Request
Decision 1219-A3.1 (Halil, 2026-12-19): fix the rule. At the weekend the result of a manual formation search showed "Yeni mum · eski" at once. This is a defect fix. There is no design change.

## Cause
`isStaleResult(tf, at, nowSec)` in `manualScan.ts` compared only the clock: `floor(now / dur) > floor(at / dur)`. On Saturday the last M15 candle is from Friday, so the clock crossed a period at once, although no candle could close. On CI (Linux, text about 9 % wider) the "Yeniden ara" button then moved into the overflow menu, and `formation-ask.spec.ts:43` (@FRM-48) failed. On the Mac it passed.

## Solution
- `isStaleResult` has a fourth argument `searchedAt` (time of the search, MT5 seconds). A result is stale only if the clock crossed a period of the timeframe and the market was open at the time of the search. The market counts as closed when the last candle was older than `MARKET_CLOSED_AFTER_SEC` (3 candles of M15) at the search: `searchedAt - at > 2700`.
- `tfState` computes `searchedAt` from the mark: `nowSec - (Date.now() - mark.savedAt) / 1000`. Both callers (`OneChart.tsx`, `FavoritesSidebar.tsx`) need no change. The mark carries `at` (last candle) and `savedAt` (tab clock), so the sidebar needs no chart data.
- Crypto trades at the weekend: its last candle is young at the search, so the clock rule stays and the result goes stale as before.
- A result of a closed market must not stay current for ever (review of the coordinator): it goes stale when the market opened and a candle of a later period of the timeframe exists. The chart passes the newest loaded M15 candle (`scan.lastBar`, new field of `useFormationScan`) as `latestBar`. `isStaleResult` compares its period with the period of `at`. This is the data rule.
- The favorites sidebar has no candle data. Its fallback is the calendar of the broker clock: Monday to Friday counts as open, so a result of a closed market goes stale after the period change. Limit: on a weekday holiday the result shows "eski" although no candle closed (the old behaviour, only for results searched while closed). No other case is wrong that the data rule gets right. Saturday and Sunday stay current.
- Without `savedAt` (no data) only the clock counts. No fixed calendar is used when data exist.
- The rule for a product with the bell on (1218-A5.2) is not changed.
- The age uses two durations (`nowSec - (Date.now() - savedAt) / 1000`), never `savedAt` against `at`, so the broker offset cancels. `formation-stale-lib.spec.ts` checks this with offset +2 h.

## Known limit
- Friday just before the close, the last candle is young at the search: the result can show "eski" until the next search.

## Verification
Tests first: `formation-ask.spec.ts`, "Borsa kapalıyken sonuç eskimez": Saturday search (`fakeNow` 2026-12-19 11:16 UTC) stays current; the same search is stale on Monday 10:05 UTC after the mock clock moved (`setFakeNow` and `page.clock.fastForward`). Both failed before the fix (the Saturday test with the first version, the Monday test with the data-less version). See the pull request for the commands.
