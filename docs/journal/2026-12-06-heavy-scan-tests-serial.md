---
date: 2026-12-06
author: Claude
type: fix
status: open
pr: [768]
features: [SYS-22]
areas: [tests, ci]
---

# e2e: tests that wait for a heavy formation search run one at a time

## Request
Plan 1203-P1, last formation TDF (draft PR 763). With TDF, the formation search of the `/chart` mock page takes longer. In CI, PR 763 had the same code in 3 runs: the longest search (log line `SCANMS`) was 4694 ms in run 1 (green), 6462 ms in run 2 and 7392 ms in run 3 (red). All red and flaky tests were in shard 1. Each one timed out while it waited for `data-scan-ms` (`expect` timeout 7000 ms). Decision 1206-A16 = A (Halil, 2026-12-06): the e2e tests that open the heavy page run one at a time in CI; all other tests stay parallel. The product does not change, no time limit increases, no assertion goes away.

## Cause
- How it was found: the CI logs of PR 763 (run 47644441418, attempts 1–3) and of the last 3 `main` runs (47649944317, 47634728655, 47584277745), parsed per test (end time stamp and duration of the `list` reporter); the Playwright 1.63 source (`lib/runner/index.js`: `createTestGroups`, `filterForShard`, the dispatcher with `_workerLimitPerProjectId`).
- Compared with attempt 1, tests that do not wait for the search had a duration ratio of 0.90–1.07; tests that wait for the search had 1.22–1.34 (coordinator measurement). Thus the search itself became slower, not the runner.
- Root cause: a CI runner has 2 cores and runs 2 Playwright workers. When both workers run a test that waits for a heavy search, the two searches share the CPU. In shard 1 of the last `main` run, 221 of 232 tests (95 %) of the heavy files overlapped in time with another heavy test (618 s overlap of 1383 s). In attempt 3 of PR 763: 212 of 236 (90 %).
- Why shard 1: `--shard` splits the test list by test count into contiguous parts, in project order and then in file order. All `chart-*` files are near the start of the alphabet, so shard 1 gets them.
- The red tests of attempts 2 and 3 in `analysis-*`, `accounts` and `bot-metrics` came from a copy of the card helper that waited for the search. PR 767 (merged) removed that wait. They are not in the list below.

## Which tests, and how they were selected
- Unit: the spec file, not the single test. Reasons: (1) the property is the page that the file opens (the `/chart` mock page with the default series); (2) one list in one file, used by the config and by a guard test; (3) a test-level selection needs a tag or a lock in each test declaration. The cost of the file level is in the simulation below (about +1 min for shard 1, upper bound).
- Step 1, static: a spec waits for the end of the search when it calls `chartReady(` or `toHaveAttribute('data-scan-ms', /^\d+$/ …)`. 36 spec files.
- Step 2, measurement: the TDF commits (`6552fcaa`, `4de3d7f3`) were cherry-picked on `main` in a temporary worktree (not pushed). A temporary fixture recorded each finished search of each page (`data-scan-ms`, MutationObserver) and printed it after the test. Full mocked run, `CI=1` (4 workers on the 8-core Mac), heavy lock: 5360 passed, 7 failed (`test-scripts-lib`, environment of the temporary worktree: no Python `yaml`), 40.5 min.
- Result: the longest search per file is either 2.27 s or more, or 0.59 s or less. Nothing is between. 23 files are heavy (`SCAN_HEAVY_SPECS`), 13 files are light (`SCAN_LIGHT_SPECS`). Light are the files with their own short candle series (`formation-*` except `formation-ask`) and `chart-header`, `chart-one-chart`, `chart-formation-toggle`, `chart-formation-more`.

| File group | Longest search (Mac, 4 workers, TDF) | CI, PR 763 (`SCANMS`) |
|---|---|---|
| heavy (23 files) | 2.27–5.78 s | 3.5–7.4 s |
| light (13 files) | 0.06–0.59 s | 0.12–0.42 s |

- 12 files run a heavy search (2.2–8.6 s) but do not wait for it, for example `formation-alarm-matrix` 8.6 s, `chart-older-heavy` 6.3 s, `chart-dock-s5`, `chart-indicator-menu`, `analysis-chart` (`SCAN_LATE_SPECS`). They stay parallel, but they run last (project `mocked-late`, see "Local measurement after the change" for the reason). They do not go into the serial chain: that makes shard 1 about 9 min longer (simulation V3).
- The second local run (below) found one more: `analysis-trend` (3.2 s, no wait), so `SCAN_LATE_SPECS` has 13 files.
- Gap: a test that leaves the page before its search ends records no finished search. For example, `chart-dock-s4` started web workers in 21 of 24 tests, but no search finished. Such files stay in `mocked`.

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/e2e/fixtures/scan-heavy.ts` | New: `SCAN_HEAVY_SPECS` (23), `SCAN_LIGHT_SPECS` (13), `SCAN_LATE_SPECS` (13) and the globs. |
| `frontend_nextjs/playwright.config.ts` | Three mocked projects: `mocked-scan` (`testMatch` = heavy files, `workers: 1`) first, then `mocked` (all other files), then `mocked-late` (`testMatch` = late files). |
| `frontend_nextjs/package.json`, `scripts/features/run.sh`, `scripts/features/precheck.sh` | Run the three projects (`--project=mocked-scan --project=mocked --project=mocked-late`). |
| `.github/workflows/tests.yml` | Comment only: CI calls `npm run test:e2e`, which runs the three projects. |
| `hooks/RULES.md` §4.12 | The example command and its sentence name the three mocked projects (Halil's approval). |
| `frontend_nextjs/e2e/mocked/scan-heavy-lib.spec.ts` | New test SYS-22 (no browser). |
| `docs/features/features.yaml` | New entry SYS-22. |

Mechanism (Playwright 1.63, `TestProject.workers`, verified in the installed types and with Context7): a project with `workers: 1` runs at most one test at a time; the other worker takes the next job of another project. The dispatcher skips a job of a project at its limit and takes the next job in the queue. The project order is the queue order, and it is also the order for `--shard`. Thus `mocked-scan` first puts the heavy tests at the start of shard 1, and the serial chain starts at once. `mocked-late` last puts the late files into shard 4, so the second worker of shard 1 runs only tests without a heavy search. `--list --shard` with the change: shard 1 has 194 `mocked-scan` tests and 1140 other tests, shard 4 has the 149 `mocked-late` tests, shards 2 and 3 have no test of the two projects.

Rejected alternatives:
- Test lock (`lock: 'formation-scan'` in each test declaration): no project-level lock exists; each heavy test declaration would change, and in today's file order the heavy tests come in the middle of the shard queue. Simulation: shard 1 +5 min.
- Heavy tests in a separate project last: they go to shard 4 and run there serially (about 22 min alone).
- A `mocked-scan` part for each shard (second Playwright call per CI job): each call builds Next again (about 3 min), and the second call runs after the first on the same runner. No gain.
- Separate CI jobs for the heavy tests: this decreases the wall time but changes the CI structure. Not part of decision A.
- Local only in CI: the local run with 4 workers showed heavy searches of 2.3–5.8 s, so the same contention exists on the Mac. The rule applies locally too (`run.sh`, `precheck.sh`).

## Simulation (before the PR)
Per-test durations of the last 3 `main` runs; 2 workers; greedy queue as in the Playwright dispatcher; heavy tests never at the same time; split by test count as in `filterForShard`. The durations are from today's runs with contention, so the values are an upper bound. "Late load" is the time of late-file tests in shard 1, which can run next to the chain.

| Run | Today s1 / s2 / s3 / s4 | V1: heavy first | V2: heavy first, late last (this PR) | V3: heavy + late serial |
|---|---|---|---|---|
| 47649944317 | 1464 / 274 / 972 / 725 s | s1 1514 s, late load 536 s | 1293 / 181 / 994 / 1006 s, late load 0 | s1 2046 s |
| 47634728655 | 1236 / 369 / 701 / 896 s | s1 1301 s, late load 457 s | 1113 / 237 / 730 / 1157 s, late load 0 | s1 1879 s |
| 47584277745 | 1483 / 384 / 842 / 807 s | s1 1544 s, late load 545 s | 1310 / 269 / 869 / 1101 s, late load 0 | s1 2137 s |

The heavy chain is 1113–1310 s. In V2 the chain sets the time of shard 1, and shard 4 grows but stays below shard 1.

## Local measurement after the change (V1)
Same temporary worktree (`main` + TDF + V1), same fixture, `CI=1`, 4 workers, no shard: 5362 passed, 1 flaky (`chart-page.spec.ts:90`, `mocked-scan`), 7 failed (`test-scripts-lib`, environment as above), 41.3 min.

| Heavy files, all searches | n | median | p90 | max | ≥ 5 s |
|---|---|---|---|---|---|
| before (all parallel) | 106 | 3730 ms | 5065 ms | 5780 ms | 11 |
| after V1 (`mocked-scan`, 1 worker) | 98 | 3072 ms | 4623 ms | 6922 ms | 7 |

The median and p90 decreased, but the maximum increased. The 6922 ms search (the flaky test) ran while the other 3 workers ran `formation-alarm-matrix` (search 8.6 s per test, no wait). Files late in the chain (`chart-workspace`, `chart-topbar`, `chart-trend-menu`, `formation-ask`, `tooltips`) became 1.5–2× faster. Thus the remaining contention came from heavy searches without a wait. This is the reason for `mocked-late` (V2). The local run has no shard, so in V2 the late files start only after all files of `mocked`.

## Verification
- Guard test SYS-22 without a browser: with `tooltips.spec.ts` removed from the list it fails ("Neue Spec wartet auf die Formationssuche …"); with the correct lists 4 of 4 pass.
- `scripts/features/precheck.sh` (V2, without TDF): `PRECHECK OK in 1776s · e2e ran=5335 passed=5335 failed=0 flaky=0`.

CI of PR 768, run 47668069268 (V2, without TDF; first push). Shard times are the time from the start of the first test to the end of the last test, from the `list` reporter (end time stamp minus duration):

| | Shard 1 | Shard 2 | Shard 3 | Shard 4 | CI wall time |
|---|---|---|---|---|---|
| `main` 47649944317 | 1475 s | 281 s | 981 s | 736 s | 27.0 min |
| `main` 47634728655 | 1245 s | 375 s | 706 s | 908 s | 22.8 min |
| `main` 47584277745 | 1495 s | 388 s | 853 s | 818 s | 27.2 min |
| PR 768 | 976 s | 136 s | 949 s | 935 s | 18.5 min (jobs 18.4 / 3.7 / 18.0 / 17.5 min) |

- Heavy chain: 194 `mocked-scan` tests in shard 1, first test at +0 s, chain 975 s, sum of their durations 973 s. Simulation: 1113–1310 s (upper bound). The same tests took 1113–1310 s in total on `main`, so each test was 13–26 % faster without contention.
- One heavy test at a time: in the time stamps of shard 1, a `mocked-scan` test starts after the previous one ends. 67 of 193 transitions show an "overlap" of at most 0.04 s (1.2 s in total). This is the resolution of the log time stamps (the line is written after the teardown), not a second test. The chain is gap-free: span 975 s, sum 973 s.
- `mocked-late` and the tests that wait for a short search: shard 4 has the late tests (149) and `formation-trade` (33 tests, the only file in shard 4 that waits for a search). `formation-trade` ran at +0–43 s, `mocked-late` at +614–935 s. No light waiting test overlapped a late test in any shard (0).
- One flaky test: shard 3, `formation-page.spec.ts:1070` (FRM-27, `mocked`), first attempt 2.1 s, failed at "eine freie Stelle der Chart-Leinwand" (`null`), the retry passed. The file has a short search and is in the same shard as before. It did not fail in the last 3 `main` runs.

Local run with TDF and V2 (same temporary worktree and fixture, now with time stamps per test and per search; `CI=1`, 4 workers, no shard): 5364 passed, 0 flaky, 7 failed (`test-scripts-lib`, environment), 39.6 min.

| Heavy files, all searches | n | median | p90 | max | ≥ 5 s | ≥ 6 s |
|---|---|---|---|---|---|---|
| before (all parallel) | 106 | 3730 ms | 5065 ms | 5780 ms | 11 | 0 |
| V1 | 98 | 3072 ms | 4623 ms | 6922 ms | 7 | 1 |
| V2 (this PR) | 100 | 2848 ms | 4237 ms | 5875 ms | 4 | 0 |

- 193 `mocked-scan` tests, 0 overlaps (time stamps of the fixture).
- Longest search 5875 ms: `chart-dock-formation.spec.ts`, row 2 test. Beside it, the other 3 workers ran 4 `analysis-trend` tests; one of them ran a 3244 ms search without a wait. This file is now in `SCAN_LATE_SPECS`.
- The local Mac has 4 workers, no shard and other load, so the values are not CI values. The 6 s criterion applies to the next CI runs of TDF (PR 763 after a rebase).

## Open points
- Shard imbalance (separate task): `--shard` splits by test count. Shard 2 is still short (136 s of tests in PR 768, job 3.7 min); shards 1, 3 and 4 take 935–976 s. Possible ways: reorder or split the large `chart-*` files, or separate CI jobs. Not in this PR (coordinator, 2026-12-06).
- FRM-27 (`formation-page.spec.ts:1070`) was flaky once in PR 768 (free canvas point not found). Watch it in the next runs.
- TDF (PR 763) is rebased on this change and measured 3 times in CI. If the longest search is above 6 s, option B follows (chart ready separate from the search).
- Done in this PR: `hooks/RULES.md` §4.12 showed `heavy_lock.sh npx playwright test --project=mocked`, which now runs only the parallel project. Halil approved the update (2026-12-06, through the coordinator: "Evet, güncelle"); the example and its sentence now name the three projects.
