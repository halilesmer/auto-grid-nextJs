---
date: 2026-12-18
author: Claude
type: test
status: closed
features: [FRM-48, FRM-29]
areas: [frontend, tests]
---

# Tests for bell products and the history sync (1218-A5.2, A5.3)

PR 882 made two behaviors with code only. This entry adds their tests (`e2e/mocked/formation-ask.spec.ts`). No product code changed.

## Tests
- **1218-A5.2 (bell), `@FRM-48`:** a product with the bell on keeps a result that is not old 20 minutes later, because the alarm run searches again on the new M15 candle. A product without the bell, searched by hand, turns old in the same case (comparison test).
- **1218-A5.3, `@FRM-29`:** while the favorites list is open, the history sync reads again after 20 minutes without any search. While the list is closed, it does not.

## Proof that the tests can fail
Each test was red with a deliberate change, then the change was undone:
- Alarm run searches only once (`doneAt[s] === undefined` in `FormationScanRunner.tsx`): the bell test fails.
- `tick: 0` in `useFormationHistorySync` call in `OneChart.tsx`: the A5.3 test fails.
- Sync active also with the list closed: the A5.3 test fails.

## Lessons
- The first history sync runs a full scan before its second read. Wait for four reads before you move the clock; the scan takes several seconds, so a short wait looks like a stuck sync.
- A test that does not use the `worker` fixture gets no favorites.
