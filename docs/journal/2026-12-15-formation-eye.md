# 1215-A1 (Formationsauge / formation eye): eye and name on each formation button

Features: UI-34 (new), UI-31 and UI-25 (changed). Code name in the plan: 1215-A1 (the same code was also used for the card panel close button, PR 840). Design: Artifact "Formasyon gözü 6 · Sekme ve göz", variant 6 with study 1 "Ortak alt çizgi" (Halil, 2026-12-15, decision 1215-A1.6).

## Decision

Each formation button on `/chart` is now two buttons:

- **Eye** (`formation-eye-X`, 22 px): adds the formation to the chart or removes it. The selection and the card do not change.
- **Name** (`formation-form-X`): selects only this formation and shows only it on the chart. A click on the selected name does the same ("only this"): it shows a hidden drawing and removes the added ones.

Both share one underline: selected = 2 px in the state colour (valid `success`, forming or near `warning`, no state `primary`); eye on but not selected = 2 px `muted-foreground`; hidden = 1 px `border`.

## Rules (Halil, 2026-12-15)

1. Entry (no `form` in the address, or the symbol changed): the leftmost formation of the row with `formState(...).state === 'valid'` is selected and is the only drawing. A forming candidate does not count (before, the first badge counted, and a forming one has a badge).
2. No valid formation (1215-A1.2): none is selected, the chart is empty, the card says so (`formation.empty.noneValid`).
3. Eye of the selected formation closed (1215-A1.3): the selection and the card stay, only the drawing is hidden. This is the old `hide=1` address behaviour (UI-31); a reload and a shared link stay hidden.
4. Menu "Diğer N aday" (1215-A1.4): each row has an eye (adds, menu stays open) and a name (only this, menu closes). The menu button shows the number of formations added from the menu with an eye icon.
5. Hidden candidates draw no expected-D ring or badge (1215-A1.5). `FormationLayer` gets in `others` only the formations with an open eye.
6. An added formation draws its full drawing (zigzag, points, ratios, target zone) and its expected-D badge, without interaction. D arrow, price-axis labels, legend, price-axis focus (1206-A16 C), line menu and drawing hover belong to the selected formation only. A click on the D badge of an added formation selects it; what is on the chart stays (the old selected formation becomes an added one if it was visible).
7. Added formations are page state (not in the address). They reset with a new account, a new symbol, a new timeframe and a click on a name (1215-A1.9). The reset is permanent: the list is emptied when the key (account, symbol, timeframe) changes, so a return to the old timeframe does not bring the formations back. Links with `form` (favorites, alarms, Geçmiş) keep the formation.

## Removed (closed list of the task)

Check mark on a valid button; filled look of the selected button (underline instead); a click on the selected button as hide/show (the eye does it); dashed frame of a near candidate; ring and badge of hidden candidates.

## Changes in code

- `FormationForms.tsx`: `FormButtons` rewritten (eye, name, underline), menu rows with eye. `segment` and `idle` are unchanged (used by the favorites bar and the timeframe select). `CountBadge` has an optional `tone` (default `success`, so the favorites bar and the timeframe select stay the same); the name button gives it the colour of the state: valid green, forming and near amber (`data-tone`). The first version kept the badge green for every state; this hid what the removed check mark said. Found in the closing check; test in UI-34.
- `OneChart.tsx`: selection (`entryForm`, `form` may be null), `added` state, eye and name handlers, `others` = added hits, `FormationLayer` gets `tf`, `selectedHidden`.
- `FormationLayer.tsx`: `hit` may be null; `others` are drawn in full (`extras`); `selectedHidden` removes only the selected drawing, D arrow and axis labels.
- `useChartParams.ts`: `setSymbol` and `setAccount` clear `form` and `hide` (a new account also means a new symbol). A caller that moves symbol and formation together (favorites, Geçmiş) writes the formation after it; both writes go to the same pending address.
- `FormationConditions.tsx`: `noneSelected` note.
- i18n: eye and name hints and aria labels in tr/en/de; `formation.forms.stateBtn.hint` no longer says "green check"; `formation.form.shown.hint` and `formation.form.hidden.hint` removed (the eye has its own hints).

## Assumptions

- "Leftmost" is the order of `SCAN_FORMATIONS`, which is also the order of the row.
- The best hit of a formation (`formState`) is the one an eye adds; the choice of a hit by the candidate list works for the selected formation only.
- While the search runs, the entry selection can change when a more left valid formation arrives. It is stable after a name click (the formation is then in the address).
- Phone layouts were not measured (Halil, 2026-11-23: 13–26 inch only).

## Tests

`chart-formation-toggle.spec.ts` (UI-31) and `chart-formation-more.spec.ts` (UI-25) were rewritten for the new behaviour, not loosened. New `chart-formation-eye.spec.ts` (UI-34), later with tests for the symbol change, the D badge of an added formation (1215-A1.8), the timeframe reset and the badge colour. The symbol-change test cannot show a second product with formations: the user trend of the fixture belongs to EURUSD.
