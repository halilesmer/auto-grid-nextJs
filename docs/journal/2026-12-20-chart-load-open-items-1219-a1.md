# Chart candles still late: live check after 1219-A1.2, and open items (1219-A1.3 to A1.5)

## Request
Halil, 2026-12-19: after a click on the chart menu the candles come late. Plan 1219-A1 is closed with PR 886 (first open shows the chart, UI-35), PR 887 (stale result in a closed market, 1219-A3.1) and PR 890 (symbol list fetched once per account, 1219-A1.2, UI-36). Halil asked to record the open items for a new session (2026-12-20).

Diagnosis before the fixes: `docs/journal/2026-12-19-first-open-chart-and-chart-load-1219-a1.md`. Fix of the symbol list: `docs/journal/2026-12-19-symbols-fetched-once-1219-a1-2.md`.

Note: another plan also uses the code 1219-A1 (`2026-12-19-scan-service-deno-phase0-1219-a1.md`, scan service). A search by code finds both.

## Live check after PR 890 (2026-12-19, about 20:00 UTC)
Method: localhost:3000 (main checkout, includes PR 890), live worker, DEMO account, read-only. Dashboard, then a click on "Grafik"; Resource Timing; end = `[data-testid="analysis-chart"]` has `data-bars > 0`. Load average of the Mac during the check: about 20 (8 cores), so the times are not comparable with the first measurement.

- `GET /symbols/<account>` after the click: 0 requests (before PR 890: 5; after a reload: 6). The fix works on the live path that the mocked test could not cover.
- Time until the chart has bars: 1631, 3421, 1631 ms (before PR 890: 1.1 to 1.3 s at an unknown load). No gain in ms is shown.
- First API requests after the click start at 240 to 880 ms. The clock request ends at about 0.7 s. The candle request (`/market/<account>/rates`, H4, range "All") starts at 1145 to 1226 ms and takes 137 to 168 ms (warm), once 2077 ms.

Conclusion: the symbol list was not the only wait in front of the candle request. My expected gain of 0.6 to 0.8 s (diagnosis entry) did not come.

## Open items
1219-A1.5 (new, cause unknown): the candle request starts about 450 ms after the clock request ends, and the first API requests start 240 to 880 ms after the click. Candidates, not examined: the `ready` frame in `OneChart` (requestAnimationFrame), `clockReady` (`useChartContext` → `useBrokerClock`), mount work of the chart page, `next dev` on localhost:3000. Measure at a low load (load average below about 4) and on the Vercel build (production) before a change.

1219-A1.3 (medium confidence): on a cold worker the candle request itself is slow. First open: XAUUSD H4 "All" (from 2024-09) took 2.9 s. At the same time the formation search asked EURUSD with `clean=true` (5.1 s) and `/history/<account>/deals` took 14.6 s. The worker has 2 readers for long work (`worker_python/src/utils/mt5_reader.py`, `READER_COUNT = 2`, lanes `long`/`fast`/`account`). Examine in the worker log (`worker_obs`) whether the chart request waits for a reader, and whether the deals request uses the MT5 lock (`mt5_connection._MT5_LOCK`).

1219-A1.4 (low confidence): on the cold first load the symbols were complete at 1.9 s, but the candle request started at 4.5 s. On a warm reload this gap was not there. A possible cause is the first compile of chart chunks by `next dev` (the console showed "An unknown error occurred when fetching the script"). A measurement on the Vercel build settles it.
