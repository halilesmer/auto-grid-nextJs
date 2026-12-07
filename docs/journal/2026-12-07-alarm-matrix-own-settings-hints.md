---
date: 2026-12-07
author: Claude
type: fix
status: open
pr: []
features: [FRM-52]
areas: [frontend, tests]
---

# Alarm matrix hints explain own settings

## Request
The project owner did not understand the two box looks in the Favorites section of the formation alarm (filled box and outlined tick), and the hint of ↺ ("Bu ürünün kendi ayarını siler …"). After an explanation, he asked to put clear hints into the UI.

## Cause
The hints did not tell what "own settings" are or where they come from:
- The hint of an inherited box said "içi boş kutu" (hollow box). An unchecked box is also hollow, so the text pointed to two looks.
- The hint of ↺ did not say that the own settings come from a click on a box of that row.
- A box of a favorite with own settings showed only the generic field hint. It did not tell that the Favorites row no longer applies to it.

How the code works (the hints now say this):
- The Favorites row is one rule in the personal fields on the worker (`user_prefs`, key `formation_alarm`; `lib/formation/alarmPersonal.ts`).
- A click on an inherited box copies the current Favorites row, applies the click, and stores the copy as `rules["<account>|<symbol>"]` in `localStorage` (`useAlarmRules.addRow`, `lib/formation/alarmStore.ts`). It is a copy, not a link: later changes of the Favorites row do not reach it. Only the header box "Hepsi" changes all rows together (`setAllRows`).
- `effectiveRule` (`lib/formation/alarmScope.ts:63`) uses the own row first, then the Favorites row. The scan list contains the own rows also when the Favorites switch is off (`hooks/useFormationAlarm.ts:119`).

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/src/i18n/messages/hints.ts` | New texts (tr/en/de) for `formation.alarm.cell.inherited.hint` ("outlined tick", follows the Favorites row, a click copies it) and `formation.alarm.row.reset.hint` (names the symbol). New key `formation.alarm.cell.own.note`: own settings (filled box), not reached by the Favorites row except "Hepsi", scanned also with the switch off, kept only in this browser, ↺ returns. |
| `frontend_nextjs/src/i18n/messages/formation.ts` | `formation.alarm.row.favorites.hint` and `formation.alarm.matrix.note` use the same words (outlined tick, filled box, copy). |
| `frontend_nextjs/src/components/formation/AlarmMatrix.tsx` | Boxes of a favorite with own settings append `cell.own.note` to their hint (also the row box "Hepsi"); the ↺ hint gets `{symbol}`. The Favorites row and the rows under "Eklenenler" do not get the note. |
| `frontend_nextjs/e2e/mocked/formation-alarm-matrix.spec.ts` | New FRM-52 test: hint of an inherited box, of the same box after the click (field hint + own note), of ↺, and of a row under "Eklenenler" (no own note). |

## Open
- The own rows are kept only in the browser (`localStorage`), the Favorites row on the worker. On another computer or browser a symbol with own settings follows the Favorites row. The code does not say if this split is intended. Decision for the project owner: keep it, or move the own rows to the worker too.
