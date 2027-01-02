---
date: 2027-01-02
author: Claude
type: feature
status: done
pr: [993]
features: [FRM-11, FRM-18, FRM-19, FRM-70, UI-25]
areas: [frontend, tests]
---

# Trend continuation: the checklist shows the rules of the sub-form first

## Request

The project owner saw "required 7/7" in the checklist of a trend continuation, with many more rows below the required group. He asked why. He then approved design B ("fold inside the group", 0102-A4) before the code.

## Cause

| Fact | Detail |
|---|---|
| The counter was right | Rows of the other sub-forms (flag, triangle, bowl, box) stayed in the list as "does not apply". The counter left them out. |
| One real duplicate | For the bowl, TDF-22 is "TDF-03 is required" in the rule book. Both rows measured the same value, so the bowl counted one measurement twice. |

## Solution

| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/tdfSubForm.ts` (new) | Derives the sub-form from the checklist and marks the repeated row (TDF-03 next to an active TDF-22). |
| `frontend_nextjs/src/lib/formation/score.ts`, `shotData.ts`, `dArrow.ts`, `scan.ts` (menu reason) | Leave out the repeated row. The shared image also leaves out the rows of the other sub-forms and names the sub-form. |
| `frontend_nextjs/src/components/formation/FormationChecklist.tsx` | The rows of other sub-forms are folded at the end of each group. |
| `frontend_nextjs/src/components/chart-page/OneChart.tsx` | The card title names the sub-form. |
| `frontend_nextjs/src/components/formation/ExclusionHelp.tsx` (new) | The "?" of the exclusion group opens a short text on click only, with a link to the rule window. |

## Second defect found by the new test

The menu of the other formations named a triggered veto row (SIG-15, SIG-16) as the exclusion reason, and a triggered veto also took away the "near" state. A veto only warns and does not change the verdict. `reasonOf` and `hitState` in `scan.ts` now leave veto rows out.

Veto rows exist in four formations: trend continuation, head and shoulders, double top/bottom and Libra. All four get the row from the shared trade code (`withTrade`). The other readers of the veto (candidate badge, trade block, arrow, shared image) show it as a warning and did not change. 2618-10 is not a veto row: it changes the verdict or makes the entry wait.

## Decisions

- Detection, verdict and candidate selection did not change. Only the counter, the list, the image and the arrow hint changed.
- The fold applies to the trend continuation only. Crab and Deep Crab keep their inactive rows in place (decision of 2026-11-01).
- The "?" of the exclusion group has no hover hint. The project owner asked for a text that appears on click only.

## Facts that are not visible in the code alone

- A bowl now has one required rule less. A bowl with one volume candle in the bowl therefore counts one missing rule, not two missing out of seven. The limits "near" and "watch" in `scan.ts` use these counts.
- The popover is native (`popover="auto"`). The click outside and Escape come from the browser.

## Verification

| Check | Result |
|---|---|
| New tests before the change | 6 failed for the expected reasons (for example "required 7/7" instead of 6/6). |
| The two veto tests before their fix | Failed: the menu named SIG-16; the state was "other" instead of "near". |
| `precheck.sh` (2027-01-02, before the rebase on #992) | 7368 of 7368 e2e tests passed; catalog, worker, lint and tsc passed. |
| Screenshots of a test build (light, dark, narrow) | As designed. |
| Live app | Not verified. |
