---
date: 2026-12-03
author: Claude
type: change
status: done
pr: [739]
features: [BOT-08, BOT-01]
areas: [frontend]
---

# Start request without a response: the UI waits for live data (A12.16)

Decision: Halil, 2026-12-03, option A (UI only). Related: `2026-12-03-cloudflare-tunnel-worker-side.md` (decision 1202-A12.1.6).

## Why
Cloudflare waits 125 s for the start of a response and then returns error 524. `POST /start` can stay open for up to 120 s in the API process and again in the bot process, so the bot can start although the browser sees 524. The Cloudflare error page has no CORS header, so axios reports a network error with no `response`.

Before the change, `handleStartBot` handled this like every other error. It set `isConnecting` and `isRunning` to false and showed a red box. `getApiErrorMessage` returned "worker not reachable (VPS or tunnel offline?)". The message was wrong twice: the start did not fail, and the connection worked.

## What changed
- In `BotControls.tsx`, a request with no response that ended more than 100 s after it began counts as "result not known". The UI keeps `isConnecting` and `isRunning`, shows no error box and writes one `warn` line (`bot.activity.startTimeout`, tr/en/de). The status then follows the live data (`mt5_connected`, `startup_error`).
- The 180 s timer stays. If the bot is still not connected then, it ends "Connecting" and writes the existing `noConnection` line.
- A failure with no response in less than 100 s and each failure with an HTTP status work as before.
- The time comes from `performance.now()`. The threshold stays below the 125 s limit of Cloudflare.
- The line has level `warn`, like `noConnection`: the result is not known, and failure is not sure. A line is not a setting, field or button, so it has no `hint` (`hooks/RULES.md` §5).
- Catalog entry BOT-08. Tests: `e2e/mocked/bot-start-timeout.spec.ts` (99 s error, 101 s and 125 s not known, HTTP 500 after 125 s error). The test runs the fake clock with `page.clock.runFor`.

## Not changed
- The worker. Options B (the worker answers at once with 202) and C (leave it) were rejected.
- The case where the axios client has a time-out: `src/lib/api.ts` has none, so a 524 never has the code `ECONNABORTED`.
- A live check. The test does not make a real 524.
