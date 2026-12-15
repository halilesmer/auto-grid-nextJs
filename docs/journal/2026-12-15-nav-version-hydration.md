---
date: 2026-12-15
author: Claude
type: fix
status: done
pr: [838]
features: [UI-33]
areas: [frontend, tests]
---

# Version label broke hydration after main moved

## Request

Halil saw two errors in the Next.js overlay on `localhost:3000` and asked for a fix (1215-A1):

1. `Encountered a script tag while rendering React component`, at the theme script in `<head>` (`layout.tsx`).
2. `Hydration failed because the server rendered text didn't match the client`, at the version label in `AppNav` (`+ v0.7.874`, `- v0.7.876`).

## Cause

| Finding | Proof |
|---|---|
| Error 1 is a consequence of error 2. React writes the warning only when it creates a new `<script>` element on the client. Hydration does not create elements. | `react-dom-client.development.js`, branch `case "script"` in the element creation. |
| After a hydration failure, React regenerates the full root tree on the client. The theme script is in that tree. | Text of error 2: "this tree will be regenerated on the client". |
| The inline theme script is correct. | Next.js 16 guide "Preventing flash before hydration" uses the same pattern. |
| In the React diff, `+` is the client and `-` is the server. The browser ran JS with `v0.7.874`. The server rendered `v0.7.876`. | `describeTextDiff`: `added(indent)` before the client text. |
| The dev server ran without a restart since 2026-12-08. `grid-main-sync` moved main from 874 to 875 (22:05) and to 876 (01:04) under it. | `ps` start time, `~/Library/Logs/grid-main-sync.log`. |
| `AppNav` is a client component and rendered `VERSION` from its own JS bundle. | `AppNav.tsx` before this change. |
| The same mismatch occurred before in the other direction (client `v0.7.830`, server `v0.7.829`). | `~/Library/Logs/grid-frontend.log`. |

Not verified: the source of the old module (the browser or Turbopack). At the time of the check, the HTML and the client chunk both had `v0.7.876`. The chunk had `Cache-Control: no-cache, must-revalidate`. The service worker has no cache.

## Solution

| File | Change |
|---|---|
| `frontend_nextjs/src/app/layout.tsx` | The root layout (server component) gives `VERSION` to `AppNav` as the prop `version`. |
| `frontend_nextjs/src/components/layout/AppNav.tsx` | The label and the tooltip use the prop. The label has `data-testid="app-nav-version"`. |
| `frontend_nextjs/e2e/mocked/app-nav-version.spec.ts` | New test (@UI-33). |
| `docs/features/features.yaml` | New entry UI-33. |

No visible change, no new text.

## Why

The HTML and the first client render get the version from the same RSC payload. Thus a version bump under the dev server cannot cause a hydration mismatch, and the root tree stays.

Rejected: `suppressHydrationWarning` on the label. It hides the mismatch but does not remove its cause.

Limit: old client code continues to run until a reload, as before. The Turbopack error `module factory is not available` (seen once after a restart) needs a hard reload or a restart of the dev server. This change does not prevent it.

## Verification

The test replaces the version in the HTML (text and RSC data) with `v9.9.999`, as a server that is newer than the JS in the browser.

| Run | Result |
|---|---|
| Old code | Red: page error `Minified React error #418` (text mismatch). After the account selection the label showed the client value `v0.7.876`. |
| New code | Green in `scripts/features/precheck.sh`: `PRECHECK OK` · e2e ran=6372 passed=6370 failed=0 flaky=2. The UI-33 test passed at the first try. |

Flaky in that run, not in the area of this change: `chart-running-candle-gap.spec.ts:68` (FRM-31), `legacy-setup-orders.spec.ts:65` (ENG-29).

Not verified: the dev server on `localhost:3000` with a real move of main. The e2e test simulates the version difference.

## Lessons

- When an overlay shows "Encountered a script tag" together with a hydration error, fix the hydration error first.
- Read the React diff as `+` client, `-` server.
