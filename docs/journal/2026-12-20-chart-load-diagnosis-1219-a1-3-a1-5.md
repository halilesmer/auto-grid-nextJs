# Chart candles late: diagnosis of 1219-A1.5 and 1219-A1.3 (A1.4 open)

## Request
Halil, 2026-12-20: find the root cause of the three open items in `2026-12-20-chart-load-open-items-1219-a1.md`, in the order A1.5, A1.4, A1.3. Diagnosis only; no code change before his approval.

## Method
- localhost:3000 (`next dev`, main checkout, v0.7.933), live worker, DEMO account, read-only. Dashboard, select the account, then a click on "Grafik".
- Resource Timing from the click until `[data-testid="analysis-chart"]` has `data-bars > 0`. Also: a `requestAnimationFrame` loop (frame times), a `MessageChannel` probe (main thread gaps), Long Animation Frame entries, a `MutationObserver` (DOM and `<link>` insert times).
- Worker side: `GET /system/worker/log?lines=2000` (admin, read-only), lines `[rates-timing]`, `[heartbeat]`, `[mt5-reader]`.
- Load average of the Mac during all runs: 3.0 to 3.7 (8 cores).
- Limit: the session was not open in a window, so the browser pane was not on screen. `document.visibilityState` was `visible`, but the frame times were irregular (33 to 167 ms between frames on warm runs, not 16.7 ms). Frame-based times can be too long. Request times and worker times are not affected.

## 1219-A1.5: the candle request waits for the first frame after the chart mounts
Measured (first click after a page load, 4 runs): bars at 2214, 1537, 1472, 1498 ms. Later clicks on the same page: 553, 526, 521 ms.

Request order of one first click (1472 ms run):
- 55 ms: chart chunks inserted (41 files, all loaded at 166 ms). 211 ms: chart page in the DOM.
- 231 ms: `logs`, `clock` (2x, dev StrictMode), `entered-trades`, `positions`. Clock ends at 322/376 ms.
- 408–1006 ms: `rates` EURUSD H4 `clean=true` (formation scan, not the chart).
- Frames: 10, 79, then none until 1079 ms. The main thread had no task longer than 12 ms from about 420 ms to 1076 ms.
- 1174–1310 ms: `rates` XAUUSD H4 (the chart). Bars at 1472 ms.

Cause (high confidence for the mechanism): `OneChart` sets `ready` in a `requestAnimationFrame` after mount, and `accepted` (and thus the candle request) needs `ready`. The gate prevents a request with the symbol list of the previous account. On each first click, the XAUUSD request started 70 to 95 ms after the first frame, not after the clock answer. Without frames, the request waits.

Open (low confidence): whether the frame gap of about 1 s also occurs in a visible window, or only in the hidden pane. The idle main thread points to the hidden pane. Measure again with the pane on screen.

Fix proposal: since PR 890 the store knows the account of the list (`symbolsAccount`). `useSymbolDetails` returns `{}` while `symbolsAccount !== selectedAccount`; then `OneChart` does not need the frame gate. Expected gain: one frame on a normal screen; up to about 0.8 s if the frame gap is real.

Decision 1219-A1.5.1 = A (Halil, 2026-12-20). Fix (UI-37): `OneChart` replaces the frame gate with `useSettingsStore((s) => s.symbolsAccount === accountId)`. The same flag also replaces `ready` in `chartHere` and in the "invalid symbol" notice. `useSymbolDetails` is not changed.

Tests: `e2e/mocked/chart-candles-no-frame-wait.spec.ts` (@UI-37).
- "No animation frame" holds all `requestAnimationFrame` callbacks. Before the fix: failed (`page.waitForRequest` timeout 8000 ms). After the fix: passed. Precheck: ran 6778, passed 6777, failed 0, flaky 1 (FRM-48 `formation-ask.spec.ts:217`, clock-dependent, not touched by this change).
- "Account change" checks that no candle request goes out with a symbol that is only in the list of the previous account. The mock worker has a list per account now (`symbolsByAccount`). Limit: with the gate removed and no check (probe run), this test also passed. Reason: the candle request also waits for the clock of the new account (`clockReady`), and the symbol hook clears the old list before the clock answer comes. So the frame gate was a second guard, not the only one. The test guards the behaviour; it does not prove the new check.

Also seen: `clock`, `logs` and RSC requests run twice. This is React StrictMode in `next dev` only.

## 1219-A1.3: the chart loads all deals of the account; the reply blocks the worker event loop
Measured: on each chart open, `useSetupLayers` requests `GET /history/<account>/deals` for the full range "All" (833 days), for all symbols. One repeat of the same GET: HTTP 200, 48,632 deals, 14.6 MB, 3.2 s until the first byte (warm worker). The browser keeps only the trades of the chart symbol (`belongsToZoneView`).

Worker log, 4 chart opens between 07:18 and 07:20 UTC:
- The chart request XAUUSD H4: `fetch_slot ... wait=0.00s got=True fast`, `get_rates ... total=0.05–0.08s`. It did not wait for a reader.
- About 1.7 s later each time: `[heartbeat] loop late 1.2s–1.4s`, and then the deals request ends. Only the loop was late (10 times "loop late", 2 times "thread late" in 2000 lines). The MT5 call of deals runs in `asyncio.to_thread`, so the loop block is most likely the work on the loop after it (not measured per function): FastAPI encodes the 48,632 dicts of the `async def` handler on the event loop. During this time the worker answers no request.
- `_fetch_deals` and `measure_clock` both use `mt5_market._connected`, which holds `mt5_connection._MT5_LOCK`. When deals must fetch from MT5 (cold: 14.6 s on 2026-12-19), a clock measurement (cache 10 min) waits for it, and the candle request waits for the clock (`clockReady`).
- Readers start lazily. After the worker restart (auto-update to v0.7.933), the first chart open started `mt5-reader-fast-1` at 07:15:09; its first `rates_chunk` timed out after 0.5 s and was done after 1.7 s. Each auto-update restart makes the next chart open cold again.

Not measured: a cold open with the deals fetch from MT5 and the clock wait at the same time. The lock path is shown by the code, not by a log line (no lock-wait log exists).

Fix proposals: (a) ask deals only for the chart symbol (worker filter `symbol=`) or only for the visible range; (b) build the deals reply off the loop (`to_thread` returns ready bytes, or a plain `Response`); (c) the clock does not wait for a deals fetch (own lock scope, or measure in the reader lane `account`); (d) start the readers at worker start.

## 1219-A1.4
Not examined yet. It needs a measurement on the Vercel build; Halil gives the address and the connection.
