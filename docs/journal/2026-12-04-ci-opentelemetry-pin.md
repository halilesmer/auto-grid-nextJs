---
date: 2026-12-04
author: Claude
type: fix
status: open
pr: []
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

## Open
- A new VPS installation (`bootstrap-user.ps1`) installs `requirements.txt` without versions. It can get the same broken pair. Decision for Halil: pin also in `requirements.txt`. That change makes the self-updater run `pip install` on the VPS.
- Remove the pin when a fastapi or opentelemetry-api release fixes the pair.
