---
date: 2026-12-04
author: Claude
type: fix
status: open
pr: [752, 754]
features: []
areas: [worker, ci]
---

# CI: opentelemetry-api 1.46.0 breaks fastapi 0.165.1

## Defect
On 2026-12-04, after 16:00 UTC, the job "Worker (unit + api)" failed on PR 751 with 551 failed tests. Each API request ended with `TypeError: get_logger() takes 1 positional argument but 3 positional arguments (and 1 keyword-only argument) were given` in `fastapi/telemetry/_asgi.py:332`. PR 751 does not change the worker.

## Root cause
`requirements-dev.txt` does not pin versions. The last green run on `main` (16:00 UTC) installed fastapi 0.165.1 with opentelemetry-api 1.45.3. The failed run installed fastapi 0.165.1 with opentelemetry-api 1.46.0. fastapi 0.165.1 calls `opentelemetry._logs.get_logger("fastapi", __version__, …)`; in 1.46.0 this function accepts only 1 positional argument.

Reproduction in a clean venv (fastapi 0.165.1, httpx, one GET route with `TestClient`):
- opentelemetry-api 1.46.0: `TypeError` (as in CI)
- opentelemetry-api 1.45.3: status 200

## Fix
`worker_python/requirements-dev.txt`: `opentelemetry-api<1.46`. CI installs this file.

## VPS
The live worker is not affected now: `self_updater.py` runs `pip install -r requirements.txt` only when `requirements.txt` changes, and without `--upgrade`. This change does not touch `requirements.txt`.

## Pin in requirements.txt (decision 1204-A2.3)
A new VPS installation (`bootstrap-user.ps1`) installs `requirements.txt` without versions and can get the same broken pair. Halil decided on 2026-12-04: pin also in `requirements.txt` (`opentelemetry-api<1.46`). The self-updater sees the changed file and runs `pip install -r requirements.txt` once on the VPS. Without `--upgrade`, the installed fastapi stays; only `opentelemetry-api` is installed or kept below 1.46.

## VPS check (2026-12-05)
- The worker log shows the pull of PR 754 (`worker_python/requirements.txt` in the diff) and then the self-updater line "requirements.txt değişti, bağımlılıklar kuruldu (pip install)."
- `GET /api/system/worker/status`: HTTP 200, version v0.7.796 (after PR 754), supervised, auto-update `up_to_date`.
- The last 2000 lines of the worker log contain no `Traceback`, `TypeError` or `ERROR`.

## Open
- Remove the pin when a fastapi or opentelemetry-api release fixes the pair.
