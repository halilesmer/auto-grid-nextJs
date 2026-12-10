---
date: 2026-12-08
author: Claude
type: plan
status: closed
pr: [790, 791, 794, 796, 797, 798, 799, 800, 801, 803]
features: [BKT-32, BKT-33, BKT-34, BKT-35, BKT-36, BKT-37]
areas: [frontend, backtest, formation-history]
---

# Backtest page: Formation tab and Grid tab

## Request
Halil, 2026-12-06 to 2026-12-08 (plan 1208-B1, approved 2026-12-08, authority "tam"). The backtest page gets two tabs. The tab "Grid" holds the current backtest page without changes. The tab "Formation" shows the formation history in detail: which formation, on which timeframe and on which product, gives the most robust result. A click on a trade opens a chart window that shows the trade. The "Geçmiş" window on the chart page does not change. The design was finished in a design artifact (owner only): page "Formasyon sekmesi · bütün görünümler", 11 views as tabs.

## Solution
Six PRs. Each PR has its own catalog entry, tagged tests, UI text in tr/en/de with a `hint`, and an update of this entry.

| Step | PR content | Depends on |
|---|---|---|
| 1 | Tabs on `/backtest`: Formation and Grid; the tab is in the URL (`tab=`). Grid renders the current `BacktestView` without changes. The default tab stays Grid until step 6. | — |
| 2 | Pure functions with unit tests: total R, hit rate, average R, profit factor, max drawdown, positive months, robustness score, confidence label, combinations (formation × timeframe × product), findings, pie shares. | — |
| 3 | Formation tab: filters (account, trend rule with 5 options, product, formation, timeframe, date range), filter badges, views "Pie" and "Findings". | 1, 2 |
| 4 | Backward scan: first a measurement of the scan cost in the browser, then a scan without gaps from the start of the selected date range, with progress. The worker rejects a backward scan that leaves a gap. | 3 |
| 5 | The other 9 views: heat map, ranking, podium, cube, scatter, drill-down, curves, consistency, comparison. | 3 |
| 6 | Chart window (modal) for one trade: candles, points X A B C D, entry, stop, TP lines, result mark, link "open on chart page". After this step the default tab is Formation, and the e2e tests of the Grid page use `?tab=grid`. | 3 (the component can start earlier) |

Product filter: "Favorites" (the formation favorites of the chart page), "All" (all saved products), "Selected before" (max. 30 per account, in the browser, each with a remove button), and a search in the products of the system. The date range uses `DateRangePicker`.

## Why
- The formation history covers only 10 days back from the first scan of a product (`scanPlan`, `HISTORY_FIRST_DAYS`). A backtest of months needs a backward scan. The worker already accepts an earlier `scanned_from` (`formation_history_db._upsert_cursor` keeps the minimum), but it does not check that the backward scan ends at the old `scanned_from`. Thus step 4 adds that check.
- The scan runs in the browser. The cost of a scan of 6 months for many products is not known. Thus step 4 starts with a measurement.
- 45 e2e spec files open `/backtest` and expect the Grid page. Thus the default tab changes only in step 6, when the Formation tab is complete. A user does not see an incomplete tab as the default.
- Robustness score = average R × √(number of trades). A total R from few trades can be luck; the square root gives a lower rank to combinations with few trades. Confidence: fewer than 8 trades = "few samples".
- "Avoid" is shown only for a combination with at least 8 trades and a negative total R. The design review on 2026-12-08 found that, without this rule, one combination could be "most robust" and "avoid" at the same time.
- The Formation tab does not share the selected history set with the "Geçmiş" window (`useFormationHistoryStore.selectedKey`). A selection on the backtest page must not change the chart page.
- A change of the trend rule selects a different history set (the set key includes the trend settings). A set that was not scanned is scanned.

## Step 1: facts for the next steps
| Fact | Detail |
|---|---|
| Component | `BacktestTabs` holds the title and the tabs. `BacktestView` is the Grid tab; only its title moved out. |
| Grid stays mounted | After the first opening, the Grid tab is hidden, not removed. A removal stops the running tests and the workers of the replay chart (`useBacktestRun`). |
| Hidden with width | The Grid panel uses `invisible h-0 overflow-hidden`, not `hidden`. A chart that is created in a `display: none` panel gets width 0 and stays squashed (`ChartCore`, `EquityOverlay`). Review finding; the test failed with width 0 before the correction. |
| Step 6 | The test link of a zone (`ZoneHeader`, `/backtest?account=&zone=`) must also get `tab=grid` when the default changes. |

## Step 2: decisions
`frontend_nextjs/src/lib/formation/backtestStats.ts` (BKT-32): `backtestStats`, `groupStats`, `sortGroups`, `findingsOf`, `pieSlices`. The input is the ended rows of the formation history.

| Point | Decision |
|---|---|
| "Combination" in the findings | formation × timeframe; the product is a second answer (`bestSymbolOfBest`) |
| Rank of "best" and "weakest" (timeframe, product, combination) | robustness score |
| "Avoid" with more than one candidate | the lowest score among combinations with ≥ 8 trades and total R < 0 |
| Trades that close at the same time | one step of the drawdown curve, because their order is not known |
| A group where no row has `result_r` | not in the list |
| Sums near zero (rounding rest) | zero, thus not a profit and not a positive month |

The most robust combination can have a negative total R, when all combinations with enough trades lose. Step 3 must read `best.stats.totalR` before the text praises the combination.

## Step 3: decisions
| Point | Decision |
|---|---|
| Sets | The trend rule selects the chart trend settings with that rule. `setKeyOf` gives the set key. A set that does not exist is created by the scan (`useFormationHistorySync`). The tab keeps its own selection; `useFormationHistoryStore.selectedKey` stays untouched. |
| Rows | The browser copy holds at most 1500 rows. The tab reads the full set from the worker when a scan ends and uses the copy before and when the worker is not reachable. |
| Symbols to scan | Favorites: the favorites list. One product: that product. All: the products that the set already holds (rows and cursors). |
| Count at an option | Trades with R under the other filters, including the date range. The own dimension is skipped (`optionCount`). |
| Findings text | The best combination is praised only when its total R is above zero. Else the text says "lost the least". A formation with total R of zero or less gets its own sentence. No "answer" line. |
| Pie | A selected slice is a state of the view. It does not change a filter. When the filters remove the selected formation, the view goes back to the general card. |
| Date range | The tab uses the URL range of `useAnalysisParams`, like the Grid tab. `DateRangePicker` got `focusFrom` and `rangeLabel`. |
| Texts | New area file `i18n/messages/btFormation.ts` (messages and hints). The old key `backtest.tab.formation.empty` is gone. |

Step 3, 2026-12-09: see the verification table for the commands and results. Not done: the other 9 views, the chart window (steps 5, 6), clickable rows in Findings (no chart window yet).

## Verification
| Command | Result |
|---|---|
| `npx playwright test e2e/mocked/backtest-tabs.spec.ts --project=mocked` | 3 passed (before the implementation: 3 failed) |
| `scripts/features/precheck.sh` (step 1, before the rebase on PR 790) | see the PR description |
| `scripts/features/run.sh BKT-33` (after the rebase) | 3 passed; catalog check, `tsc` ok; lint 0 errors |

| `npx playwright test e2e/mocked/backtest-formation.spec.ts e2e/mocked/backtest-tabs.spec.ts --project=mocked` (step 3) | 8 passed |
| `backtest-formation-filter-lib.spec.ts` and `backtest-formation-stats-lib.spec.ts` | 25 passed |

Step 5, 2026-12-09: `backtest-formation-views-lib.spec.ts` (7 tests) and `backtest-formation-views.spec.ts` (13 tests: each view opens, empty selection, few samples, a losing set, one sort change); see the PR for `precheck.sh`.

Step 6, 2026-12-09: `npx playwright test backtest-formation backtest-backward backtest-tabs --project=mocked`: 88 passed, 2 failed (wrong expectations in the new window tests); after the correction `backtest-formation-views.spec.ts` window tests: passed. See the PR for `precheck.sh`.

Clock-dependent test, 2026-12-09: main CI run 48404609867 failed in `backtest-backward-scan.spec.ts` (2 tests). The run started at 21:02 UTC, 00:02 broker time. The range is 90 days plus the broker time of day. In the first 15 minutes after broker midnight it is exactly 90 days: 3 chunks, not 4. The code is correct. The spec now uses a fixed clock (`fakeNow`), and a second test covers the midnight case.

Design check: The design was checked on 2026-12-08: 73 states of the final design page were run in Node (each view, filter combinations, empty selections, clicks). 7 defects in the design code were found and fixed.

Step 2, 2026-12-08: `scripts/features/run.sh e2e BKT-32`: 19 tests passed. 7 deliberate defects in `backtestStats.ts` (sort order, rounding, two label limits, pie order, weakest group) each made at least one test fail.

## Open points
- [x] Step 1: tabs (BKT-33).
- [x] Step 2: pure functions.
- [x] Step 3: Formation tab, filters, Pie and Findings (BKT-35).
- [x] Step 4: backward scan (BKT-37). Measurement (`2026-12-09-backtest-backward-scan-measurement.md`), engine and worker gap check (2a, PR 798), strip in the Formation tab (2b).
  - Decision 1209-B9.1 = A (Halil, 2026-12-09, "önerini gerçekleştir"): one selected product scans backward by itself after the forward scan; Favorites and All show a strip with the estimate and the button "Geriye tara". The scan starts only with the button there.
  - Strip (below the filter card, above the view bar): missing range, scanning (product i/N, month j/M, bar, remaining time, "Durdur"), stopped ("Devam et"), done (hides after 4 s). A warning line shows when the range starts more than 12 months back. With no range start (date range "Tümü"), the strip offers a scan to the 12-month limit that starts only with the button (decision 1209-B16.1, see Step 6 below).
  - "Durdur" ends the scan after the running chunk; that chunk is still written. The write request is never aborted.
  - The estimate starts from the measurement (6.5 s per 30-day chunk, 3 s candle load per product) and uses the real chunk times after the start.
  - Views read the new rows after each written chunk, at most every 3 s; the last state is always read.
  - Not done: finding 3 (forward scan, M15 record open longer than 20 days).
- [x] Step 5: the other 9 views (BKT-36).
  - Views, in the order of the design: Pie, Findings, Heat map, Ranking, Podium, Cube, Scatter, Drill-down, Curves, Consistency, Compare. Each view is one file in `components/backtest/formation/` and gets the same filtered rows.
  - New pure functions in `backtestStats.ts`: `equityCurve`, `scatterOf`, `robustCombos`, `monthGrid`. Unit tests: `backtest-formation-views-lib.spec.ts`.
  - Rule: Podium and the "five most robust" line list only combinations with a total R above zero (`robustCombos`). If none wins, Podium shows a note.
  - In this step a click on a row or point opened no chart window. Step 6 added the click (see below).
  - Curves use SVG, not `createChart` (lint rule unchanged).
  - Fix after review (Halil, 2026-12-09): Scatter labels use `placeLabels` (four places, hidden if all are taken). Cube bars use a relative scale (`cubeBarHeight`) with the legend "longest bar = X R".
- [x] Step 6: chart window, default tab Formation.
  - The window component (BKT-34, `components/backtest/TradeChartWindow.tsx`) is connected to the Formation tab.
  - Lint exception (Halil, 2026-12-09): `TradeChartWindow.tsx` alone may call `createChart`. It is a read-only trade chart with no toolbar and no drawing tools. Colors come from `chartTheme`, digits from the rates response, as in `ChartCore`.
  - Connected (2026-12-09): one window state for the tab (`formation/useTradeWindow.ts`). A click opens the trade of the group that closed last. Buttons: top list of Findings, heat map cell, ranking row, podium card, cube cell, scatter point and the "five most robust", third column of Drill-down, the two buttons of Compare. Curves, Consistency and Pie have no click, as in the design.
  - Cube: the design text says "cell". The button is the cell (formation × timeframe), not the bar.
  - The views hold slim rows. The full record comes from the set that the tab already reads; if it is not read yet, the click reads it from the worker.
  - Default tab: Formation. The test link of a zone has `tab=grid`. The e2e specs of the Grid page use `tab=grid`. One test that goes to the page from the menu now selects the tab Grid.
  - Decision 1209-B16.1 (Halil, 2026-12-09, "Evet, düğmeyle"): with the date range "Tümü", the strip offers a backward scan to the 12-month limit. It starts only with the button, also for one product. A dated range keeps decision 1209-B9.1 = A.
  - 1209-B16.2: the strip text has singular and plural ("1 product", "1 Produkt").
- [ ] SVG text with values did not show in the design tool. This is a defect of the design tool only; the product uses HTML or lightweight-charts labels.

## Open after the plan
- FRM-55: in the first CI run of a PR it stayed at "loading" for 7 s in both attempts and passed on a rerun (PR 794 and PR 797; 3.9–5.5 s on main). The cause is not known.
- FRM-52: it is near its 30 s limit (22.9–29.0 s on main).
- ANA-27: it fails locally at 60 s when the Mac is under load; main CI needs 7.6–16.6 s.
- The forward scan does not update an M15 record that stays open longer than 20 days (finding 3 in `2026-12-09-backtest-backward-scan-measurement.md`, a risk). No such record was seen in the live data.
- A click on a row before the record is read shows no reaction until the request ends (review of PR 803, `formation/useTradeWindow.ts`).
- No visual check was made with the live worker; the screenshots of PR 803 use the mock worker.
- The month names on the chart time axis follow the browser language (also in `ChartCore`; this behaviour existed before the plan).
- The comparison of chunks against one pass cannot be made for 182 days, because one pass does not fit in the memory (check B11.1 compared 60 days).
- The backward scan writes into the same history set that the "Geçmiş" window on the chart page reads. After a backward scan, that window also shows the older records; it filters only by timeframe and formation (`FormationHistoryWindow.tsx`). The code of the window did not change. Nobody examined the window with 12 months of records (list length, speed).

## Lessons
Run the design code with test states before the owner approves a design. Empty selections and a single combination gave wrong or conflicting text.

Write a clock-dependent e2e expectation with a fixed clock (`fakeNow`). The BKT-37 spec used `Date.now()`; main CI failed at 21:02 UTC (run 48404609867). The correction is in PR 803. The cause was also in the coordinator: the brief for step 4 did not require a fixed clock. A brief for a step with clock-dependent tests must require `fakeNow`.

Do not accept a precheck result from a session without the log. A session reported "precheck passed", but the log ended with `EXIT 1` (tsc failed on a deleted temporary file). Read the result line and the exit code of the log.

When the Mac is under load, the local precheck can fail in tests that the change does not affect. Run those tests alone and on a clean main, and write the result lines into the PR (`hooks/RULES.md` §1, 1116-A30.1).
