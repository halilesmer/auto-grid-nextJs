---
date: 2026-12-23
author: Claude
type: fix
status: done
pr: [907]
features: [UI-07]
areas: [frontend]
---

# UI-07 test "mouse click on (i)" failed: a late scroll event closed the hint

## Problem

`tooltips.spec.ts` › "Mausklick auf (i) zeigt den Hinweis sofort" failed in CI shard 1 of PR 907. It failed also on `origin/main` (f8d4e9d0) on the Mac.

## Cause

Playwright scrolls the icon into view before the click. The `scroll` event of the document arrived 12 ms after the click (measured with event listeners in the page). The tooltip was open then and closed itself, as it must when its anchor scrolls. The product code is correct; the test had a race.

## Solution

The test scrolls the icon into view, waits two animation frames, then clicks. The assertions do not change.

## Verification

`scripts/features/run.sh e2e UI-07`: before 1 failed, 44 passed; after 45 passed in three runs.
