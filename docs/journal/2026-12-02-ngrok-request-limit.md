---
date: 2026-12-02
author: Claude
type: diagnosis
status: open
pr: []
features: [SYS-07, FRM-29, FRM-30, NWS-01, ANA-06]
areas: [frontend, worker, ops]
---

# ngrok monthly HTTP request limit used up on day 2 (1202-A12)

## Problem
On 2026-12-02 the worker URL answers each request with HTTP 403 and the ngrok error page `ERR_NGROK_727` (monthly HTTP request limit reached). axios shows this as "Network Error" (first seen in `useAccounts.ts:26` and `FormationScanRunner.tsx:242`). The worker is not available until the limit resets or the plan changes.

The ngrok free plan allows 20,000 HTTP requests per month (ngrok docs, "Free plan limits"; a separate cap is 4,000/min). That is an average of 0.46 requests per minute for the full month. The month started on 2026-12-01, so the browsers used more than 20,000 requests in less than two days (more than 7 per minute without a stop).

## Method
The worker is not available, so all measurements are on the frontend:
1. Code reading: each `setInterval`, `setTimeout` loop, polling and retry in `frontend_nextjs/src`, with its interval, endpoint and page.
2. Request count: a temporary Playwright spec (not committed) against the mocked worker (`e2e/fixtures/mock-worker.ts`), with the dev server on port 3000 and the connection set to the mock. `page.clock` runs 3 simulated minutes of warm-up and then 30 simulated minutes in steps of 5 s. Each request to the mock is counted by method and path. A route aborts each request to an ngrok or Vercel host (0 such requests).
3. Other clients: launchd agents, the dev panel, scheduled tasks, live tests.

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

Not a source: the launchd agents `grid-frontend` (only `next dev`), `grid-main-sync` and `grid-devpanel` (only `git fetch`); no scheduled task calls the worker. Live tests (`run.sh live`) load pages and so add the page rates for some minutes; the transcripts since 2026-11-30 show no regular runs.

## Analysis
- The limit is 0.46 requests per minute for the full month. One visible tab of any page except `/stats` uses it 20 to 45 times faster. So the limit was not used by one defect: normal use of the app is enough.
- Example that fits the observed date (an estimate, the open tabs on 2026-12-01 are not known): one `/chart` tab visible for 8 h (about 9,800) and hidden for 16 h (about 6 loops × 1/min because of throttling, about 5,800), plus a hidden dashboard tab (about 2/min, about 2,900). That is about 18,500 per day, so the limit is used on day 2.
- Each browser (Chrome on the Mac, the Claude browser pane, the phone, a Vercel preview) has its own Web Lock and its own `localStorage`. So the favorites scan and news alerts run once per browser, and all other loops run once per tab.
- Largest consumers, in order: (1) `GET /logs` polling: 12/min per chart tab and 6/min per dashboard tab. The WebSocket already streams `METRICS` and `LOG` lines, so most of this polling repeats data. (2) The favorites scan retry after an error: 7.9/min per failing favorite, without a stop and in each browser. One symbol that the broker always refuses is enough. (3) The connection check (2/min) and the news button (1/min, 2/min with preflight) on each visible tab.
- Even when proposals 2 to 5 are applied, a visible chart tab still sends about 6 to 8 requests per minute (the formation tails stay). With 8 h use per day that is about 100,000 per month. So frontend changes alone cannot keep the app under 20,000 per month. Only a tunnel without a request limit removes the outage risk.

## Proposals (not applied, waiting for approval)
1. **Tunnel without a request limit (decision for Halil).** Replace the ngrok free tunnel with a tunnel that has no monthly request limit, or with a paid plan. A paid plan with 100,000 requests is still below the use estimated above. Gain: removes the outage. Confidence: high that the free limit cannot be kept with daily use; the choice of the tunnel needs a separate check of current terms.
2. **Pause polling in hidden tabs** (`document.visibilityState`): `LogViewer`, `useLiveTrades`, `NewsButton`, the `sharedRates` tick, `useDealsHistory`, `useFavoriteQuotes`. On `visibilitychange` to visible: one refresh at once. Gain: about 2 to 7/min per hidden tab (more in browsers that do not throttle). Confidence: high (code read; Chrome throttling is the known behaviour). No visible UI change.
3. **Live trades and log viewer from the WebSocket.** While the socket is open, poll `GET /logs` at most every 60 s (only as a fallback); keep 5 s/10 s only without a socket. Positions and orders need a worker change (the socket sends `METRICS`, not the position lists). Gain: about 10/min per chart tab and 5/min per dashboard tab. Confidence: medium (worker change needed; log lines from the socket must be checked to be complete).
4. **Backoff for the favorites scan after an error:** 30 s, 1, 2, 4, 8 min, then the next M15 candle. Gain: 7.9/min to at most 0.3/min per failing favorite (measured 23.6/min for 3 favorites). Confidence: high (measured). No visible UI change.
5. **Connection check only without traffic:** a successful worker response counts as a check; probe only when no response came for 5 min, and on focus. Round `from` of `GET /news/events` to the minute so the preflight is cached. Gain: about 2 to 3/min per visible tab. Confidence: high.

Verification that can change this analysis: the access lines of `worker_console.log` on the VPS (uvicorn access log, 5 MB plus one rotated file) show the real requests of 2026-12-01 and 2026-12-02 by endpoint. They can be read over SSH (`vps.ps1 logs worker`, page `/vps`), not through ngrok. Not done yet: it needs Halil's approval.
