---
date: 2026-12-03
author: Claude
type: change
status: done
pr: [736]
features: [FRM-29]
areas: [frontend]
---

# Favorites scan reads each timeframe only after a new candle (1202-A12.9)

Date: 2026-12-03. Decision: Halil, 2026-12-03. Related: `2026-12-02-ngrok-request-limit.md`.

## Rule

The favorites scan reads a (product, timeframe) pair only when a new candle of that timeframe
has opened since the last successful read:

| Timeframe | Read |
|---|---|
| M15 | each M15 candle |
| H1 | each hour |
| H4 | each H4 candle |
| D1 | each day |

Code: `src/lib/formation/scanCadence.ts` (pure rule), `FormationScanRunner.tsx` (per-tab memory of the last answers).
The candle border uses the broker time that the scan already uses (`brokerNow`), not `Date.now()` alone.

- First open, new favorite: no stored answer, so all four timeframes are read at once.
- A read error, or an answer with missing candles, is not stored. The pair is read again in the next check (30 s), not after one period.
- The M15 check each candle is unchanged. The formation engine and the scan result logic are unchanged.
- The memory is per tab. Only the tab with the lock reads. A tab that takes the lock reads all pairs once.
- A trend setting change restarts the analysis, but reads no candles (candles do not depend on the trend).
- The day change opens a new candle on every timeframe, so all pairs are read again then.

## Accepted cost

The running H1, H4 and D1 candle in the scan can be older than before: at most one period of its timeframe
(H1 up to 1 hour, H4 up to 4 hours, D1 up to 24 hours). A formation that completes inside a running H1, H4 or D1 candle
shows in the scan with that delay. The M15 candle and the search time are always current. Halil accepted this cost.

## Expected request reduction

Estimate, not measured: per product and hour, 4 timeframes x 4 candles = 16 reads become 4 (M15) + 1 (H1) + 0.25 (H4) + 0.04 (D1),
about 5.3 reads. That is about 67 % fewer scan reads.

## Tests

- `e2e/mocked/formation-scan-cadence-lib.spec.ts` (FRM-29): candle borders, one day of checks every 30 s (96 / 24 / 6 / 1 reads), first open, new favorite, error, missing candles, prune.
- `formation-page.spec.ts`: the alarm tests now move the clock by one H4 candle where they bring a new H4 candle (the data now arrives with the new candle). Two trend tests prove the restart with the channel `put` messages, not with `GET /rates` counts.

## Status of 1202-A12.9

Done in the frontend (this entry). Open: measure the real request reduction on the VPS.
