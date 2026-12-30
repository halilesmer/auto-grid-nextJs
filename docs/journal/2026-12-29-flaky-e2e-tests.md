---
date: 2026-12-29
author: Claude
type: fix
status: open
pr: [973]
features: [SYS-24, FRM-55, UI-39, FRM-65, FRM-49, FRM-47, UI-16, UI-17, UI-24, UI-34, ANA-17, ANA-20, BKT-15]
areas: [frontend, tests, ci]
---

# Flaky e2e tests: causes, not retries

## Request
Find the root cause of each e2e test that sometimes fails, and repair it. More retries or longer time limits are not a repair. First: the RSI line test on the phone (UI-39) failed in both CI runs of PR 964. Also: a test was green on the Mac (Node 26) and red in CI (Node 22).

## Frequency in CI
68 runs of `tests.yml` from 2026-12-27 to 2026-12-29. "Count" is the number of runs in which the test failed at least once. The default log of a repeated run shows only the last attempt, thus the real numbers can be higher.

| Test | Count | Cause | State |
|---|---|---|---|
| `formation-rules-storage` "Vor dem Lesen der Einstellungen" (FRM-65) | 22 | The test held the answer of the worker for 3 s and had to finish its checks in this time | repaired |
| `chart-topbar-loading` | 4 | Repaired on `main` before this work | no change |
| `formation-history-ui` "Höhere Regelversion" (FRM-55) | 3 | Product defect, see below | repaired |
| `settings-revision` | 2 | Repaired on `main` (PR 965) | no change |
| `chart-toolbar-groups` keyboard menu (UI-16) | 1 | The test read `localStorage` before the page wrote it | repaired |
| `chart-pane-heights` (UI-24) | 1 | Reload before the page stored the height | repaired |
| `chart-workspace` pane menu (ANA-20) | 1 | The test wrote its start document into a page that was running; the page wrote its own document over it | repaired |
| `chart-formation-eye` (UI-34) | 1 | One count without a wait | repaired |
| `chart-dock-s5` (UI-17) | 1 | The test measured a box before the layout was there | repaired |
| `chart-phone-legend` "Vergrößerter Bereich" (UI-39) | 1 | The finger stayed on the chart for more than 500 ms, thus the long press opened the menu and closed the crosshair | repaired |
| `backtest-exact-range` (BKT-15) | 0 (2 of 20 in local runs with load) | The setup came after the click and the range panel closed | repaired |
| `chart-phone-touch` RSI line (UI-39) | 1 run, 2 attempts | The mock candles depend on the time of day | repaired |

`backtest-grid-parity-lib` failed one time. That was a correct failure of its PR.

## Cause
**RSI line on the phone (test).** The mock worker makes the candles from a sine of the real clock. In a long rise, the RSI line is at the top of its pane, below the row "RSI (7)". There the row takes the touch, and the test found no free point on the line. A probe with 48 start hours showed no free point at 12:20 and 17:20 UTC on 2026-12-29, and free points at almost all other hours. The screenshot of the first red CI attempt (tests started at 16:37 UTC) shows the RSI at 79, below the row. The page is correct: the menu of the indicator also opens from its row.

**"Geçmiş" stays on "yükleniyor" (product).** The user closed the window, or changed a setting, while the search ran. The cleanup stopped the Web Worker. A stopped Web Worker gives no answer, thus `scanInWorker` waited forever, and the search kept the Web Lock `grid-formation-history:<account>`. The next search waited for this lock: the window stayed on "loading" until the user loaded the page again. Other tabs waited too.

**Saved too late (tests).** The page shows a change at once and stores it a moment later: the chart document inside a Web Lock, the preferences with a `PUT` to the worker. A test that reads the storage or loads the page again directly after the click gets the old value.

**Long press on the phone (test).** The crosshair opens after 240 ms, the menu after 500 ms, and the menu closes the crosshair. The test held the finger down while it waited for the crosshair. On a slow machine the finger came up after 500 ms. The page of the failed run shows the open menu "Gösterge · RSI".

**Measured before the layout (tests).** The packages of the tool bar come to their places a moment after the header. Before that, `boundingBox()` gives `null`. The function `go` of `chart-dock-s5` waited only for the header. The functions of the other dock files wait for a package.

**Range panel closes (test).** The range field of the grid backtest belongs to the active setup (`key={activeId}`). When the setup comes after the click, React builds the field again and the panel is closed. For a user this is only a second click in the first moment after the page opens.

**Node versions.** From Node 25, the process has `localStorage` and `sessionStorage`. Node 22 has them only behind a flag.

## Solution
| File | Change |
|---|---|
| `src/hooks/formationScanSymbol.ts` | `scanInWorker` takes the abort signal and rejects with `AbortError`. No change of `RULE_VERSION` |
| `playwright.config.ts`, `e2e/fixtures/node-globals.ts` | Remove the web globals that Node 22 does not have, before the first test file (SYS-24) |
| `e2e/fixtures/workspace-storage.ts` | `readWorkspace` reads the chart document inside the same Web Lock, thus after the writes that are in the queue |
| `e2e/fixtures/mock-worker.ts` | `holdUserPrefs()` holds the answer of `GET /me/prefs` until the test releases it |
| `chart-phone-touch.spec.ts` | RSI test with a fixed clock; it waits for two frames, not for 15 ms |
| `chart-phone-legend.spec.ts` | The clock of the page stands still while the finger is down (`page.clock.pauseAt`, `runFor(300)`) |
| `backtest-exact-range`, `backtest-tabs` | Wait for the setup, then open the range panel |
| `formation-entry-ui`, `formation-line-menu` | Wait until the worker has the preference, then load the page again |
| `chart-dock-s5` | `go` waits for the first package. On the phone there is no package handle, thus no wait |
| `chart-dock*`, `chart-toolbar-groups`, `chart-workspace`, `chart-pane-heights`, `chart-formation-eye` | Wait for the state, then read or load again |

Other callers that wait for a Web Worker: `scanOffThread` rejects on abort already. `useFormationScan` and `useBacktestRun` hold no promise. They have no such defect.

## Why
- A fixed clock for all mocked tests was rejected: many tests examine the running clock, and the change is large.
- The Node version of the Mac stays as it is. The lib tests get the globals of CI.

## Search for the two patterns
| Pattern | Place | Result |
|---|---|---|
| Short number in the text of the full page | `formation-entered-mt5.spec.ts` | Repaired before (PR 963): the version number is removed from the text |
| | `users.spec.ts` | Long key, no risk |
| Reload directly after a change | `chart-workspace` "Indikatorinstanzen", `formation-entry-ui` "Ayar bloğu" and "Doppelklick", `formation-line-menu` (2 tests), `chart-pane-heights` (2 tests) | Repaired |
| | `backtest-apply` (draft that must not be saved), `formation-page` (3 places, store of the browser) | No defect found, no change |
| Fixed delay as time limit | `backtest-backward-scan`, `settings-dialog-s3`, `settings-chart-prefs`, `settings-formation-alarm`, `formation-alarm-rows-sync` | Repaired with `holdUserPrefs` |

## Verification
All runs: `scripts/features/run.sh e2e <filter>`, 3 local workers, no retry, other sessions active on the Mac.

| Run | Repeats | Result |
|---|---|---|
| UI-39 before the changes | 1 | 178 passed |
| All changed tests, before the product repair | 1 | 611 passed, 2 failed: the new FRM-55 test (red as planned: `data-status` stays on "loading") and FRM-65 (wrong wait in the first version of the repair) |
| Repaired tests, load average 32 to 67 | 10 | 367 passed, 3 failed: `backtest-exact-range` (2), `chart-phone-legend` (1). Causes found and repaired |
| `backtest-exact-range`, `backtest-tabs`, `chart-phone-legend`, RSI line | 30 | 210 passed |
| Dock files, `chart-formation-eye`, the files with `holdUserPrefs` | 10 | 1467 passed, 3 failed: `chart-dock-s5` (1, cause above, repaired) and `chart-formation-eye` (2, see Open points) |
| `chart-dock-s5`, `chart-formation-eye` after the repair | 10 | 720 passed, 0 failed |
| `scripts/features/precheck.sh` (one retry permitted, as in CI) | 1 | 7280 passed, 0 flaky, 0 failed |

## Open points
- `chart-formation-eye`: two tests failed at the same time in one of ten repeats. The trace shows a machine that stood still: answers of the mock worker that usually take some milliseconds took 5 s, and the search started when the 7 s of the check were at the end. This is not a defect of the test or of the page. A longer time limit is not a repair, thus no change.
- `account-media`: no failure in the CI logs of the three days and none in 10 local repeats. No cause known, no change.
- Range panel of the grid backtest: it closes when the setup comes after the click (`key={activeId}` in `BacktestView.tsx`). Small product defect, not repaired here.
- Counts without a wait that did not fail until now: `formation-page.spec.ts` (4 places), `chart-dock.spec.ts` (1), `tools-grid-risk.spec.ts` (1).

## Lessons
- Read the state that the test needs, not the time. A state on the screen is not a stored state: wait for the worker or for the Web Lock before you load the page again.
- A test that uses the default mock candles and looks for a point on a line needs a fixed clock (`fakeNow`).
- A gesture with a time limit in the page needs a clock that stands still during the gesture.
- `terminate()` on a Web Worker settles no promise. A function that waits for a Web Worker needs the abort signal.
- Repeat a test 10 times with load on the machine (`repeatEach`): this showed two causes that the CI logs did not show.
