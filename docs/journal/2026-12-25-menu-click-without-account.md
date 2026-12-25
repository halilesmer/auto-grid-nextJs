---
date: 2026-12-25
author: Claude
type: fix
status: done
pr: [923, 925]
features: [ACC-15, FRM-30, FRM-48]
areas: [frontend]
---

# Menu click without an account had no visible effect (1225-A3)

## Symptom
The owner selected "Statistics" in the menu and nothing occurred. The click also felt slow, as if work operated in the background.

## Cause
| Code | Cause |
|---|---|
| 1225-A3.1 | Since PR 920 the four pages show the same account picker and the menu marks no page. The address changed, but the picture stayed the same. |
| 1225-A3.2 | `scanSymbol` (alarm search and manual search) calculated in the main thread. It operates in the layout, thus also on the picker and on pages without a chart, when the page opens and at each new M15 candle. |
| 1225-A3.2 | On `localhost:3000` (dev server) each page change waits for the server: 0.5 to 5.2 s on a loaded Mac. In the production build the pages are prefetched: 5 to 15 ms, the first click 71 ms. |

## Measurement
Production build, mocked worker, 6 alarm products with 3000 synthetic candles per timeframe, account picker open, loaded Mac.

| Alarm search | Long tasks of the page |
|---|---|
| off | one, 56 ms |
| on, before the change | 6 tasks of 795 to 2682 ms, approx. 7.7 s in total |
| on, after the change | two, 55 and 75 ms (start of the page) |

## Decision
| Code | Decision |
|---|---|
| 1225-A3.3.1 | Option A: the target page has a frame in the menu; the open page stays filled. The owner said before that a filled "Chart" is wrong while no account is selected (1225-A1.6). The heading names the target page. |
| 1225-A3.4 | The alarm search and the manual search use the Web Worker of the chart search (`scan.worker.ts`) through `scanOffThread`. The chart keeps its own worker instance, thus it does not wait for these searches. |

## Lessons
- `requestFromCandles` (candles to request) is separate from `runScan`. The scan service (FRM-80) still calls `scanFromCandles`, which does both.
- When the last search is aborted, the worker is terminated. Without this, the old calculation continues and delays the next search.
- Do not keep the pending state at the link (`useLinkStatus`). The ☰ menu closes with the click and removes the link, and the state goes away with it. `NavProgress` in the layout opens the page in a transition and knows the target until the page is there. A prefetched page skips the pending state; the test holds the `_rsc` answer to see it.
- The heading must change with the click, not with the page. Menu and picker read the target from `useNavProgress`.
- `setAccount` of a page calls `router.replace` for its own address. Next.js then cancels a page change that still loads. An account selected in this time waits in `useAccountStore.waitingAccount`; the picker of the new page opens it (found in the review).
- The heading of the picker contains the page name ("Grafik için hesap seçin"). A test that finds the page title by `getByRole('heading', { name })` without `exact: true` can find two headings. The local run passed because of its timing, CI failed.

## Second step: menu that closes with the click
In PR 923 (repaired in PR 925) an account selected before the page arrived opened the old page when the ☰ menu was used (phone on Dashboard, Statistics and Backtest; narrow window on all pages). The phone menu of `/chart` is only hidden, thus it was not affected. Cause and solution: see the first `NavProgress` item in Lessons. The test runs in four layouts; the ☰ layout failed before the change.

The review found one more defect: a waiting account stayed in the store when a page without the picker (tools, users) opened in between, and the next menu page opened it without a click. `NavProgress` now removes it on such a page.

## Verification
`formation-scan-thread.spec.ts` failed on the build before the change (no product was sent to a worker).
The test for an account that is selected before the page arrives also failed before the repair. `precheck.sh`: 7057 of 7058 e2e tests passed, 0 failed, 1 flaky (ANA-27, `chart-workspace.spec.ts:897`, passed on the retry).

## Open points
- [ ] The owner clicks through the menu without an account, on the web and on a phone.
