# First open shows the chart; why the chart candles come late (1219-A1)

## Request
Halil, 2026-12-19: (1) when the app opens, the chart page must open by default; (2) after a click on the chart menu, the candles come very late. Find the cause.

Decision 1219-A1.1 = "Oturumun ilk açılışı": only the first open of the app in a tab goes to `/chart`. After that the dashboard menu opens `/` as before.

## Solution (1219-A1.1, UI-35)
- `FirstOpenRedirect` in the root layout. On the first load in a tab it writes `grid-robot-session-opened` to `sessionStorage`. If that first page is `/` without a query and without `#…`, it calls `router.replace('/chart')`.
- A first page other than `/` (link, bookmark) stays. `/?account=…` stays.
- A new tab starts with the chart again. A duplicated tab copies `sessionStorage` and stays on the dashboard.
- E2E: the fixture marks the tab as opened (option `firstOpen`, default `false`), so the tests that open `/` keep the dashboard. The live fixture does the same.

## Diagnosis (1219-A1.2 to A1.4), measured on localhost:3000 against the live worker, DEMO account, read-only
Time from the click on "Grafik" (dashboard to chart) until the chart has bars (`data-bars > 0`):
- Warm worker cache: 1.1 to 1.3 s. Reload of `/chart`: 2.2 s. Cold worker (first open of the day): more than 7 s.
- Long tasks on the main thread: 0.3 to 0.4 s in total. The delay comes from the order of the requests, not from rendering.

1219-A1.2 (cause, high confidence): `useSymbolDetails` keeps "already fetched for this account" in a `useRef` of each component, not in the store. On `/chart` at least four components use the hook (OneChart, FormationSelectors, AlarmMatrix, ZoneSettingsPanel). Each new instance sees an empty ref, clears the global `symbolDetails` (`{}`) that the dashboard already loaded, and fetches again. Measured: 5 equal `GET /symbols/<account>` requests at +170 ms; the worker answers them one after the other (ends at 391, 587, 774, 957 ms, about 190 ms each). The candle request waits for the symbol details (`accepted` in `OneChart`), so `rates` starts only at +767 ms. On a reload there were 6 such requests. Fix proposal: one shared request per account (like `sharedRates`) and the account of the list in the store; no clear and no fetch when the list of this account is there. Expected gain: 0.6 to 0.8 s per click.

1219-A1.3 (medium confidence): on a cold worker the candle request itself is slow. The default range "All" on H4 starts in 2024-09. The XAUUSD request took 2.9 s. At the same time the formation search asked EURUSD with `clean=true` (5.1 s) and `/history/deals` took 14.6 s. The worker has 2 readers for long work (`mt5_reader.py`); these requests can wait for each other. Not examined in the worker log.

1219-A1.4 (low confidence): on the cold first load the symbols were complete at 1.9 s, but the candle request started at 4.5 s. On a warm reload this gap was not there. A possible cause is the first compile of chart chunks by `next dev` (the console showed a script load error). A measurement on the Vercel build would settle it.

## Verification
See the pull request: `e2e/mocked/first-open.spec.ts` (@UI-35), tsc, lint, precheck.

## CI note
First CI run of the PR (run 50480073138, 11:16 UTC): `formation-ask.spec.ts:43` (@FRM-48) failed twice. Right after the search the row showed "Yeni mum · eski" (stale), and "Yeniden ara" moved into the "Devamı" overflow, so `formation-rescan` was hidden. The scan time comes from the last M15 bar of the mock (`useFormationScan`, `liveAt`), and stale means that a timeframe candle closed after it (`isStaleResult`), so the test depends on the clock. The change of this PR does not touch the search. Local runs on the same commit: 3 of 3 passed at real time, 1 of 1 with `E2E_FAKE_NOW=2026-12-19T11:16:30Z`. Main was green before. Not reproduced; if it comes again, examine the M15 tail of the mock against the clock.
