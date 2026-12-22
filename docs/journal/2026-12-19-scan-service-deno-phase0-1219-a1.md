---
date: 2026-12-19
author: Claude
type: feature
status: done
pr: [889]
features: [FRM-80]
areas: [worker, frontend, tests]
---

# Scan service in Deno (plan 1219-A1, phase 0)

## Request
Plan 1219-A1 moves the formation alarm search from the browser to the worker. Phase 0 (this entry) builds the base: Deno comes with pip, the worker starts and manages a scan service child process, and the service runs the browser formation code. No timer, no alarm comparison, no Telegram and no UI in this phase.

## Solution
| File | Change |
|---|---|
| `worker_python/requirements.txt`, `requirements-dev.txt` | `deno==2.9.9` |
| `worker_python/src/utils/scan_service.py` | Starts and manages the Deno child process. Also `read_pages` and `measure`. |
| `worker_python/src/api/system.py` | `GET /api/system/scan-service` and `POST /api/system/scan-service/measure` (administrator only) |
| `frontend_nextjs/scan-service/main.ts`, `deno.json` | The service: JSON lines on stdin and stdout. Commands `ping`, `plan`, `scan`. |
| `frontend_nextjs/src/lib/analysis/rateColumns.ts` | `columns` and `mergePages`, moved out of `useMarketRates.ts` |
| `frontend_nextjs/src/lib/formation/scanCandles.ts` | `scanFromCandles`: the part of `scanSymbol` after the candles are loaded |
| `frontend_nextjs/scan-service/test/` | `golden.ts` and an import map with an empty `@playwright/test` module |

The browser and the service call the same functions (`mergePages`, `scanFromCandles`). Browser behavior is the same: both golden files are unchanged.

## Why
- **Deno version 2.9.9.** It is the newest stable release on PyPI. It has wheels for win_amd64, manylinux_2_27 x86_64 and aarch64, and macOS arm64 and x86_64. The coordinator measured 818/818 golden hashes on 2.9.7. The test runs the same 818 scans on the pinned version, so a change of version shows in CI.
- **Binary path.** The `deno` package has a Python API: `deno.find_deno_bin()` returns `<scripts dir>/deno` (Windows `Scripts\deno.exe`, POSIX `bin/deno`). The worker uses it first, then the folder of `sys.executable`, then `PATH`. No binary: state `unavailable`, and the rest of the worker runs.
- **Permissions.** `--allow-read=<frontend_nextjs>` only: no network, no write, no environment. `DENO_DIR` is `worker_python/data/deno` (ignored by git). `DENO_NO_UPDATE_CHECK=1`.
- **Failure handling.** One job at a time (lock). A job that is too long kills the service and the next job starts it again. After a crash, the next job restarts it. After 5 restarts in 30 minutes the state is `error`; it clears when the window ends. This is the same limit as `bot_watchdog.py`.
- **No orphan.** The worker keeps stdin open. When the worker dies, stdin closes and the service exits on EOF. A test kills a parent with SIGKILL and checks that the child is gone.

## Verification
| Check | Result (Mac, arm64, Deno 2.9.9 from pip) |
|---|---|
| `test_scan_service_golden.py`: 818 golden scans, only `--allow-read` | 818/818 hashes equal. 49 s alone. |
| `test_scan_service.py` (protocol, restart, timeout, orphan, binary path) | 10 passed, 9 s |
| `test_scan_service_api.py` (admin only, measure with replayed candles) | 3 passed |
| `tsc`, ESLint on the changed files | no error after `scan-service` is excluded from `tsconfig.json` |
| Service scan time, one product, sine candles (D1 1100, H4 1026, H1 1368, M15 1440, M5 4320 bars) | 1.0 to 1.1 s per scan (2.2 s on the first scan), read 20 to 30 ms |

The first test run took 200 s. The cause was load: `npm ci` and other tests ran at the same time. Alone, the golden run takes 43 to 49 s (Deno 2.9.7 from Homebrew: 45 s). The first run in an empty `DENO_DIR` compiles the TypeScript once. Each test run starts Deno once, so there is no process cost per scan.

## Open points
- [x] (2026-12-22: state `ready`, Deno 2.9.9, 0 restarts) The coordinator checks the VPS: `GET /api/system/scan-service` shows `deno_found`; `POST /api/system/scan-service/measure` gives times for one product.
- [x] (2026-12-22: the service runs on the Windows VPS) Windows is not tested here: `CREATE_NO_WINDOW` and the path `Scripts\deno.exe` are only checked by reading the package code.
