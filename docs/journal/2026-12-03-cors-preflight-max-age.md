---
date: 2026-12-03
author: Claude
type: change
status: done
pr: [735]
features: [SYS-21]
areas: [worker]
---

# CORS preflight cache of 2 hours (1202-A12.8)

## Decision
Halil, 2026-12-03, approved 1202-A12.8: the browser keeps the answer to a CORS preflight for 2 hours (`max_age=7200`). Chrome caps the value at 2 hours.

## Change
- `worker_python/main.py`: both `CORSMiddleware` blocks (all origins, and the list of allowed origins) now set `max_age=7200`. No other behavior changes.
- Small refactor: the two blocks moved into `add_cors_middleware(app, origins)`. The app is built when the module loads, so a test cannot reach both branches otherwise. The test calls the function on a new app.
- Test: `tests/api/test_cors_max_age_api.py` (SYS-21). Before the change the header was 600 (Starlette default) and both tests failed. After the change both pass.

## Effect
No measurement. The gain is indirect: fewer preflight requests (about 45 % of the scan requests, see 1202-A12.8), so less load on the VPS and fewer tunnel round trips. The risk is low: only the permission cache in the browser lives longer. The worker is live after the VPS pulled `main` (default 5 minutes).

## Status 1202-A12.8
Done. Live check not made.
