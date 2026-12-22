# The chart loads all deals of the account: cause of the worker stall (1219-A1.3)

## Request
Halil, 2026-12-20: find the cause of 1219-A1.3, no fix before his approval. He stopped the work while another session changed the worker, and continued it on 2026-12-22. First diagnosis: `2026-12-20-chart-load-diagnosis-1219-a1-3-a1-5.md`.

## State on 2026-12-22
PR 896, 897 and 898 are merged. They do not change `api/market.py`, `market_sync.py`, `mt5_market.py`, `mt5_reader.py`, `useSetupLayers.ts` or `useDealsHistory.ts`, so the first diagnosis is still valid.
The load average of the Mac was 80 to 276 (other sessions). No time measurement was made. The results below are counts, sizes, source code and CPU time.

## Findings
- The loop block is the JSON encoding (high confidence; it was "most likely" before). `GET /history/{id}/deals` has no response model. In FastAPI 0.141.1, `serialize_response` then calls `jsonable_encoder` directly on the event loop. Synthetic data with 48,632 deals (15.2 MB), CPU time on the Mac: `jsonable_encoder` 2.90 s, `json.dumps` 0.41 s. The rows are plain dicts already, so the first step (88 %) is not necessary.
- `json.dumps` holds the GIL. In a thread it can still stop the loop for a short time, in proportion to the size.
- The request repeats. `useDealsHistory` loads again every 120 s while the range ends now. One open chart asks for about 15 MB x 30 = 450 MB per hour (not compressed; the size on the wire was not measured).
- Deals per symbol (830 days, one read-only GET): total 48,904 in 16 symbols, 15.0 MB. USOUSD 29,819 (8.5 MB), XAUUSD 7,528 (2.2 MB), EURCHF 4,201, USDJPY 2,596, EURUSD 1,746. A symbol filter alone helps XAUUSD much and USOUSD less.
- A symbol filter is safe for the trade pairing: `pairTrades` groups by `position_id`, and a position has one symbol. The comparison must ignore upper and lower case (`belongsToZoneView`). The sync with MT5 must stay complete; only the read is filtered.
- One visible number needs all symbols: `otherTrades` in the trades table of the setup card (`analysis.trades.summary`). A filter must keep it.

## Decision
1219-A1.3.1 = A (Halil, 2026-12-22): filter by symbol, and make the reply in the worker thread. Rejected: B, only the reply; C, no change. Visual: https://claude.ai/artifact/XNggcgCi5DTLPgSK4mmNu4 (private).

## Change
- Worker: `GET /history/{id}/deals` has the optional query `symbol`. It filters the read, not the sync with MT5. The new field `other_symbol_trades` gives the number of closed trades of the other symbols, with the count rule of `pairTrades`: one trade per exit deal (OUT, INOUT, OUT_BY), without balance deals and without magic 200000.
- Worker: the route returns a finished `JSONResponse` from the thread. FastAPI does not run `jsonable_encoder` for a `Response`. This helps all users of the route, also the statistics page and the backtest.
- Frontend: only the chart sends `symbol` (`useSetupLayers`). The statistics page, the live comparison and the backtest still load all symbols.
- Compatibility: an old worker ignores `symbol` and sends no count. The chart then filters as before and the number stays correct. An old frontend sends no `symbol` and gets all deals.
- Side effect: a change of the symbol in an open chart loads the deals again. Before, the loaded deals of the account were used again when the range did not change.

## Evidence
- Red before the change: the two API tests (ANA-07) and the browser test (ANA-08). Counter-check: with the route changed back to a dict, the encoder test fails in `jsonable_encoder`.
- `precheck.sh`: catalog, worker (1545 passed), lint and tsc green. Browser: 6796 of 6800 passed, 1 flaky, 3 failed two times (UI-07 `tooltips.spec.ts:323`, FRM-84 `formation-alarm-feed.spec.ts:77`, ANA-27 `chart-workspace.spec.ts:867`), all with a timeout; load average 55 directly after the run. The three tests, the flaky one (FRM-48) and the trades tests then ran alone with 2 workers: 10 of 10 passed in 52 s, load average 33. The load is the probable cause; it was not proved. CI is the final check.
- CI of PR 900 failed two times in one other test (FRM-29, `formation-page.spec.ts:1473`). Cause: a race in the test helper `openCardTab` (`e2e/fixtures/card.ts`), not this change. The trace shows `isVisible()` on the right rail 370 ms after the start of the reload. The rail was not drawn yet, so the helper used the path of the floating card and waited for a button that does not exist from 1024 px. Repeatable with `reload({ waitUntil: 'commit' })`: red before, 6 of 6 green after. The helper now waits until the rail, the card button or the floating card is visible.
- The gain on the VPS is not measured yet. Look for `[heartbeat] loop late` in the worker log after the VPS has pulled the change.

## Open
- 1219-A1.3.2 and later, separate decisions: the shared MT5 lock of deals and clock, and the lazy start of the readers (cold open).
- 1219-A1.4: the preview and the production address of Vercel ask for a Vercel login.
