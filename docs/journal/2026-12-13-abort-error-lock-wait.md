---
date: 2026-12-13
author: Claude
type: fix
status: done
pr: [826]
features: [FRM-54]
areas: [frontend, tests]
---

# AbortError in the console when the "Geçmiş" search stops during the lock wait

## Defect
- Next.js showed "Console AbortError: signal is aborted without reason" at `controller.abort()` in `useFormationHistorySync.ts`.

## Cause
- The hook asks for the Web Lock with `navigator.locks.request(name, { signal }, run)`. When the effect cleanup aborts the controller while the request waits (another tab holds the lock, or the effect starts again), the browser rejects the request with the reason of the signal: a `DOMException` with the name `AbortError`.
- `isAbortError` (`src/lib/apiError.ts`) knew only the axios cancel (`CanceledError`). Thus the `.catch` called `console.error`, and Next.js showed the error.
- `FormationScanRunner.tsx` and `useFormationBackwardScan.ts` use the same pattern and had the same defect.

## Fix
- `isAbortError` also accepts an `Error` with the name `AbortError`. All three lock sites use it, so the fix is in one place. A `TimeoutError` is still an error.

## Verification
- New test `e2e/mocked/api-error-lib.spec.ts` (FRM-54). Before the fix it failed on the signal reason; after the fix it passed. `tsc --noEmit` and `eslint` on the changed files: no findings.
