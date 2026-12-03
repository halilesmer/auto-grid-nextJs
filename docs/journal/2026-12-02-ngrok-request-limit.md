---
date: 2026-12-02
author: Claude
type: diagnosis
status: closed
pr: [730, 731, 735, 736, 739]
features: [SYS-07, FRM-29, FRM-30, NWS-01, ANA-06]
areas: [frontend, worker, ops]
---

# ngrok monthly HTTP request limit used up on day 2 (1202-A12)

## Problem
On 2026-12-02 the worker URL answers each request with HTTP 403 and the ngrok error page `ERR_NGROK_727` (monthly HTTP request limit reached). axios shows this as "Network Error" (first seen in `useAccounts.ts:26` and `FormationScanRunner.tsx:242`). The worker is not available until the limit resets or the plan changes.

The ngrok free plan allows 20,000 HTTP requests per month (ngrok docs, "Free plan limits"; a separate cap is 4,000/min). That is an average of 0.46 requests per minute for the full month. The tunnel watchdog on the VPS got the first 403 at 2026-12-02 12:28 (VPS time). So more than 20,000 requests went through the tunnel in about 36.5 hours after the start of the month (more than 9 per minute on average).

## Method
The worker is not available through ngrok. Measurements:
1. Code reading: each `setInterval`, `setTimeout` loop, polling and retry in `frontend_nextjs/src`, with its interval, endpoint and page.
2. Request count: a temporary Playwright spec (not committed) against the mocked worker (`e2e/fixtures/mock-worker.ts`), with the dev server on port 3000 and the connection set to the mock. `page.clock` runs 3 simulated minutes of warm-up and then 30 simulated minutes in steps of 5 s. Each request to the mock is counted by method and path. A route aborts each request to an ngrok or Vercel host (0 such requests).
3. Other clients: launchd agents, the dev panel, scheduled tasks, live tests.
4. After approval: the uvicorn access lines in `worker_console.log` on the VPS (5 MB plus one rotated file, back to 2026-11-26), read over SSH, not through ngrok. Client addresses were only used as anonymous labels.

## Measurement (one tab, per minute)
3 favorites, 30 simulated minutes after 3 minutes of warm-up. "Per month" = per minute × 43,200 for a tab that is open all the time (the free plan allows 20,000).

| Page and state | logs | rates | platform | news | deals | Total/min | Per month | Free limit used after |
|---|---|---|---|---|---|---|---|---|
| `/chart?zone&tf=M15`, visible | 12.13 | 4.80 | 2.00 | 1.00 | 0.50 | **20.4** | 881,000 | 16 h |
| `/chart?symbol=EURUSD&tf=H1`, visible | 12.13 | 4.80 | 2.00 | 1.00 | – | **19.9** | 861,000 | 17 h |
| `/` dashboard, visible | 6.03 | 0.80 | 2.00 | 1.00 | – | **9.8** | 425,000 | 34 h |
| `/` dashboard, 0 favorites, visible | 6.03 | – | 2.00 | 1.00 | – | **9.0** | 390,000 | 37 h |
| `/` dashboard, hidden (see note) | 6.03 | 0.80 | – | – | – | **6.8** | 295,000 | 49 h |
| `/stats`, visible | – | 0.80 | 2.00 | 1.00 | 0.50 | **4.3** | 186,000 | 3.2 days |
| `/` dashboard, `/rates` answers 500 | 6.03 | **23.60** | 2.00 | 1.00 | – | **32.6** | 1,410,000 | 10 h |

Per source:
- `logs` on `/chart` = live trades (`useLiveTrades`, 5 s). `logs` on `/` = log viewer (`LogViewer`, 10 s).
- `rates` on `/chart` = favorites scan (0.8) + the 60 s tail refresh of the chart and of the four formation timeframes (4.0).
- Favorites scan: 4 requests per favorite per M15 candle (0.27/min per favorite). After an error it repeats all four requests every 30 s: 7.9/min per favorite, 30 times more. It runs in one tab per browser (Web Lock), not per tab.

Notes on the measurement:
- "hidden": `document.visibilityState` is forced to `hidden` from the first load. Then the connection check never runs, so the status never becomes `connected` and the news button does not ask. In a real tab that becomes hidden after the first check, news continues (1/min).
- Fake timers do not show Chrome timer throttling. Chrome runs chained timers of a tab that is hidden for more than 5 minutes at most once per minute (intensive throttling). So a real hidden tab sends about 1 request per minute per polling loop, not 0.
- Playwright routing does not show CORS preflight requests. The worker uses Starlette `CORSMiddleware` without `max_age`, so the default 600 s applies. The preflight cache key includes the full URL. `GET /news/events` sends `from=<now ISO>`, so each news request has a new URL and a preflight: news counts two times. Requests with a fixed URL (logs, platform probe, scan) get one preflight per 10 minutes.
- The WebSocket (`useWebSocketManager.ts`) is one request while it stays open. Reconnects use exponential backoff (1 s to 30 s) and stop after 10 tries. A close before `accept` (auth failure) never resets the counter. It is not a significant consumer.

## Sources found
| Source | Endpoint | Interval | Where | Pauses when hidden |
|---|---|---|---|---|
| Log viewer (`LogViewer.tsx`) | `GET /logs/{id}?log_type=all&lines=200` | 10 s (2 s while the bot connects) | dashboard `/` | no |
| Live trades (`useLiveTrades.ts`) | `GET /logs/{id}?log_type=metrics&lines=1` | 5 s | `/chart` | no |
| Connection check (`ConnectionSync.tsx`) | `GET /system/platform` | 30 s + focus | all pages | yes |
| News button (`NewsButton.tsx`) | `GET /news/events` | 60 s | all pages except `/vps`, `/users` | no |
| News alerts (`NewsAlertRunner.tsx`) | `GET /news/events` | 60 s, one tab per browser (Web Lock) | all pages, only with alerts on | no |
| Favorites scan (`FormationScanRunner.tsx`) | `GET /market/{id}/rates` ×4 per symbol | new M15 candle (check every 30 s); after an error every 30 s | all pages, one tab per browser (Web Lock) | no |
| Candle tail (`useMarketRates.ts`, `sharedRates.ts`) | `GET /market/{id}/rates` | 60 s per symbol and timeframe | `/chart`, `/stats` | no |
| Favorite quotes (`useFavoriteQuotes.ts`) | `GET /market/{id}/quotes` | 60 s | `/chart`, favorites sidebar open | no |
| Deals (`useDealsHistory.ts`) | `GET /history/{id}/deals` | 120 s when the range is live | `/chart`, `/stats` | no |
| Setup logs (`SymbolLogs.tsx`) | `GET /logs/{id}?log_type=robot&zone_id=…` | 10 s | dashboard, panel open | no |
| System and VPS (`useWorkerSystem.ts`, `useVps.ts`) | system endpoints | 15 s (3–4 s after a restart) | settings dialog, system section | yes |
| Retries (`useFavorites.ts`, `useChartContext.ts`, scan account list) | favorites, accounts | 10 s on error | as above | no |
| Broker clock (`useBrokerClock.ts`) | `GET /market/{id}/clock` | 60 s on error | as above | no |
| Tunnel watchdog on the VPS (`tunnel_watchdog.ps1`) | public ngrok URL `/api/system/platform` | 5 min | no browser, all the time | – |

Not a source on the Mac: the launchd agents `grid-frontend` (only `next dev`), `grid-main-sync` and `grid-devpanel` (only `git fetch`); no scheduled task calls the worker. Live tests (`run.sh live`) load pages and so add the page rates for some minutes; the transcripts since 2026-11-30 show no regular runs.

## Verification: VPS access log
Window 2026-12-01 16:00 to 2026-12-02 12:28 (VPS time). Before 16:00 on 2026-12-01 only the tunnel watchdog sent requests (about 190).

| Requests | Count | Share |
|---|---|---|
| `GET /market/{id}/rates` | 7,594 | 48.5 % |
| `OPTIONS /market/{id}/rates` (preflight) | 4,750 | 30.4 % |
| `GET /market/{id}/quotes` | 845 | 5.4 % |
| `GET /news/events` | 806 | 5.2 % |
| `GET /system/platform` (browser) | 565 | 3.6 % |
| `GET /system/platform` (tunnel watchdog) | 238 | 1.5 % |
| other (deals, symbols, accounts, clock, prefs, WebSocket, preflights) | about 850 | 5.4 % |
| **Total in the access log** | **15,650** | |

Findings:
- **The access log does not show `/api/logs`.** `_NoisyEndpointFilter` in `worker_python/main.py` drops these lines. The log shows about 15,840 requests for the full period, and ngrok counted more than 20,000. So at least about 4,200 requests were most probably `/api/logs` polls and their preflights (log viewer, live trades).
- **The favorites scan is the largest visible consumer.** One browser of the Mac (one IPv6 client, its address changes each few hours) was open all night. From 00:00 to 05:00 each hour has 387 or 388 requests from it. Of these, 176 are `GET /rates`: 11 favorites × 4 timeframes × 4 M15 candles. Each one has a preflight, because the scan URL comes back after 15 minutes and the preflight cache of the worker is 600 s (Starlette default). With quotes and the connection check, that is about 390 per hour or 9,300 per day for one browser that is left open. For the window: about 7,200 requests (46 %).
- **The rest of `/rates` (about 5,100) is the chart.** In the day hours, each symbol on the chart has `GET /rates` for D1, H4, H1 and M15 about once per minute (formation timeframes and tail refresh). News and quotes come about 2 times per minute: two tabs were open.
- **The tunnel watchdog uses 43 % of the free plan by itself.** `tunnel_watchdog.ps1` (scheduled task, each 5 minutes) checks the public ngrok URL `/api/system/platform`: 288 requests per day, about 8,600 per month, also when nobody uses the app.
- **The watchdog does not know the quota error.** Since 12:28 it reads the 403 as a broken tunnel and stops ngrok each 5 minutes (59 times until 17:23). That does not repair a quota error.
- **No error loop.** At night each favorite and timeframe has exactly 4 requests per hour. The scan retry after an error (7.9 per minute per favorite in the measurement) did not happen in this window.
- The mock measurement used 3 favorites and found `/logs` as the largest source. The real account has 11 favorites, so the scan is larger than in the measurement. `/logs` is not visible in the real log, so its real share is not known (at least about 4,200).

## Analysis
- The limit is 0.46 requests per minute for the full month. The watchdog alone uses 0.2 per minute. One browser that stays open uses about 6.5 per minute only for the favorites scan with 11 favorites.
- So the free plan cannot carry the app: even with all frontend proposals, the scan of 11 favorites without preflights still needs about 180 requests per hour (about 130,000 per month) while a browser is open.
- Each browser (Chrome on the Mac, the Claude browser pane, the phone, a Vercel preview) has its own Web Lock and `localStorage`. The scan and news alerts run once per browser; all other loops run once per tab.

## Proposals (not applied, waiting for approval)
Ranked by the real gain.

1. **Tunnel without a request limit (decision for Halil, 1202-A12.1).** Replace the ngrok free tunnel with a tunnel that has no monthly request limit, or with a paid plan. A paid plan with 100,000 requests is still below the measured use. Gain: removes the outage. Confidence: high (measured). The choice of the tunnel needs a separate check of current terms.
2. **Tunnel watchdog without the public URL (1202-A12.7).** Check the tunnel through the local ngrok agent API (`127.0.0.1:4040/api/tunnels`), or check the public URL at most once per hour. When the answer has the header `ngrok-error-code: ERR_NGROK_727`, do not stop ngrok. Gain: about 8,600 per month (43 % of the free plan). Confidence: high (measured).
3. **Longer preflight cache (1202-A12.8).** `CORSMiddleware(max_age=7200)` in `worker_python/main.py` (Chrome caps the value at 2 h). Gain: the scan preflights go from 1 per request to 1 per 2 h per URL, about 45 % of the scan, about 4,000 per day for one open browser. Confidence: high for the scan, medium for the chart (its tail URL changes with each new candle).
4. **Scan the higher timeframes less often (1202-A12.9, decision for Halil).** M15 each candle, H1 each hour, H4 each 4 hours, D1 once per day, instead of all four each 15 minutes. Gain: about 67 % of the scan requests. Risk: the running H1/H4/D1 candle in the scan is older (up to its own period). Alternative with more work: the worker runs the scan and the browser asks once per M15 candle for the result.
5. **Pause polling in hidden tabs (1202-A12.2)**: `LogViewer`, `useLiveTrades`, `NewsButton`, the `sharedRates` tick, `useDealsHistory`, `useFavoriteQuotes`. On `visibilitychange` to visible: one refresh at once. The scan and news alerts stay (they must work in the background). Gain: the unseen `/logs` share and the chart tails of hidden tabs. Confidence: high.
6. **Live trades and log viewer from the WebSocket (1202-A12.3).** While the socket is open, poll `GET /logs` at most each 60 s. Positions and orders need a worker change. Gain: up to 10 per minute per chart tab. Confidence: medium.
7. **Connection check from traffic and news `from` rounded to the minute (1202-A12.5).** Gain: about 2 to 3 per minute per visible tab. Confidence: high.
8. **Backoff for the scan after an error (1202-A12.4).** Not seen in the real window, but measured at 7.9 per minute per failing favorite. Confidence: high.

No visible UI change in 2 to 8. 4 changes how fresh the higher timeframes of the scan are.

## Status 1202-A12.9 (2026-12-03)

Halil accepted the cost and asked for the change. It is done in the frontend: see `2026-12-03-scan-timeframe-cadence.md`. The ngrok limit is gone; the goal is less load on the VPS, MT5 and the tunnel.

## Status 1202-A12.8 (2026-12-03)

Done: item 3 (`max_age=7200`); see `2026-12-03-cors-preflight-max-age.md`.

## Decisions of 2026-12-03

Halil decided each proposal. Items 2 to 8 of the list "Proposals" keep their text above.

| Item | Decision | PR |
|---|---|---|
| 1202-A12.1 Tunnel | Done. The Cloudflare Tunnel carries the worker and ngrok is removed. | 730, 731 |
| 1202-A12.7 Watchdog | Done with the tunnel change. See `2026-12-03-cloudflare-tunnel-worker-side.md`. | 730 |
| 1202-A12.8 Preflight cache | Done: `CORSMiddleware(max_age=7200)`. | 735 |
| 1202-A12.9 Scan cadence | Done: the scan reads a timeframe only on a new candle. | 736 |
| 1202-A12.2 Pause polling in hidden tabs | Not done. | – |
| 1202-A12.3 Live trades and log from the WebSocket | Not done. | – |
| 1202-A12.4 Backoff for the scan after an error | Not done. | – |
| 1202-A12.5 Connection check from traffic, news `from` rounded | Not done. | – |
| `POST /api/start` returns error 524 | UI part done (A12.16): a start with no answer after more than 100 s counts as "result not known". The worker is unchanged. | 739 |

### Why the items were not done
| Item | Reason | Reopen when |
|---|---|---|
| A12.2 | Chrome already cuts the timers of a tab that is hidden for more than 5 minutes to at most one run per minute. There is no request quota now. The change touches six places and can show old data on the live position and deal screens. | Idle tabs load the VPS, or the battery of a phone drains. |
| A12.3 | The worker and the frontend must change together. The change touches the data path of live positions. There is no request quota now. | Users report a delay on the position screen. Then write a separate task for the delay, not for the load. |
| A12.4 | A12.9 already limits the repeat to the pairs that failed. The remaining case is a full outage. In an outage the requests end at Cloudflare. A fast recovery is more useful for the formation alarms. | A restart of the worker meets a burst of requests after an outage. |
| A12.5 | The gain is about 150 requests per hour for each visible tab. The change touches the trust of the connection badge. A12.8 already caches the preflight of the connection check for 2 hours. | A measurement shows that the news requests are the largest source of preflights. Then round only `from`, as a small separate task. |
| `POST /api/start` (option B) | Option B is "answer 202 at once". It was not done. | Error 524 is frequent. Then do option B. |

### Domain
- Auto-renew is ON in the Cloudflare Registrar. The domain is active and expires on 2027-12-02.
- Halil checked this in the registrar panel on 2026-12-03. The public registration data show the same date.
- The expiry date of the payment card is not verified.
- The domain and the subdomain are not in this repository (`.claude/rules/public-address.md`).

### Status
| Item | State |
|---|---|
| Entered addresses of the other devices and browser profiles | Open. Halil enters the new address in each one (1202-A12.13). It is not a code task. Tracked in `2026-12-03-cloudflare-tunnel-ngrok-removed.md`. |
| `.env.local` of the main checkout (A12.12) | Done by Halil on 2026-12-03 and verified. |

This entry has no code work left. Status is `closed`. The open device step is tracked in the PR 2 entry.
