---
date: 2026-12-06
author: Claude
type: fix
status: open
pr: []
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

- Files that run a heavy search but do not wait for it (for example `formation-alarm-matrix` 8.6 s, `chart-older-heavy` 6.3 s, `chart-dock-s5`, `chart-indicator-menu`, `analysis-chart`) stay in the parallel project. Their search can still share the CPU with a heavy test on the other worker. They do not assert on the search, and moving them would make the serial chain longer than half of shard 1 (see the simulation).

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/e2e/fixtures/scan-heavy.ts` | New: `SCAN_HEAVY_SPECS`, `SCAN_LIGHT_SPECS`, `SCAN_HEAVY_GLOBS`. |
| `frontend_nextjs/playwright.config.ts` | Two mocked projects: `mocked-scan` (`testMatch` = heavy files, `workers: 1`) first, then `mocked` (`testIgnore` = heavy files). |
| `frontend_nextjs/package.json`, `scripts/features/run.sh`, `scripts/features/precheck.sh` | Run both projects (`--project=mocked-scan --project=mocked`). |
| `.github/workflows/tests.yml` | Comment only: CI calls `npm run test:e2e`, which runs both projects. |
| `frontend_nextjs/e2e/mocked/scan-heavy-lib.spec.ts` | New test SYS-22 (no browser). |
| `docs/features/features.yaml` | New entry SYS-22. |

Mechanism (Playwright 1.63, `TestProject.workers`, verified in the installed types and with Context7): a project with `workers: 1` runs at most one test at a time; the other worker takes the next job of another project. The dispatcher skips a job of a project at its limit and takes the next job in the queue. The project order is the queue order, and it is also the order for `--shard`. Thus `mocked-scan` first puts the heavy tests at the start of shard 1, and the serial chain starts at once.

Rejected alternatives:
- Test lock (`lock: 'formation-scan'` in each test declaration): no project-level lock exists; each heavy test declaration would change, and in today's file order the heavy tests come in the middle of the shard queue. Simulation: shard 1 +5 min.
- Heavy tests in a separate project last: they go to shard 4 and run there serially (about 22 min alone).
- A `mocked-scan` part for each shard (second Playwright call per CI job): each call builds Next again (about 3 min), and the second call runs after the first on the same runner. No gain.
- Separate CI jobs for the heavy tests: this decreases the wall time but changes the CI structure. Not part of decision A.
- Local only in CI: the local run with 4 workers showed heavy searches of 2.3–5.8 s, so the same contention exists on the Mac. The rule applies locally too (`run.sh`, `precheck.sh`).

## Simulation (before the PR)
Per-test durations of the last 3 `main` runs; 2 workers; greedy queue as in the Playwright dispatcher; heavy tests never at the same time. The durations are from today's runs with contention, so the values are an upper bound.

| Run | Shard 1 today | Shard 1 new | Heavy chain | Shards 2 / 3 / 4 |
|---|---|---|---|---|
| 47649944317 | 1464 s | 1514 s | 1293 s | unchanged (252–972 s) |
| 47634728655 | 1236 s | 1301 s | 1113 s | unchanged |
| 47584277745 | 1483 s | 1544 s | 1310 s | unchanged |

## Verification
TO BE FILLED: precheck, CI of this PR (shard times, overlap of `mocked-scan` tests), local TDF run after the change.

## Open points
- Shard imbalance (separate task): `--shard` splits by test count. Shard 1 has about 2900 test-seconds, shard 2 about 450–600. The CI wall time is shard 1 (23–27 min); shard 2 ends after 7–8.5 min. Possible ways: reorder or split the large `chart-*` files, or separate CI jobs. Not in this PR (coordinator, 2026-12-06).
- TDF (PR 763) is rebased on this change and measured 3 times in CI. If the longest search is above 6 s, option B follows (chart ready separate from the search).
- `hooks/RULES.md` §4.12 shows `heavy_lock.sh npx playwright test --project=mocked` as an example. With this change that command runs only the parallel project. The rule file changes only on Halil's request.
