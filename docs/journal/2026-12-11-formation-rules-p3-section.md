---
date: 2026-12-11
author: Claude
type: feature
status: open
pr: []
features: [FRM-66]
areas: [frontend, tests, docs]
---

# Formation rules settings, P3: settings section (1208-A8)

## Request
- P3 of the approved plan `2026-12-11-formation-rules-settings-plan.md`: the section "Formasyon kuralları" in the personal group of the settings dialog. Controls for the P1 settings only. Perfect AB=CD and Extended AB=CD (P5, P6) and the PDF rules (phase 2) are not shown.

## Change
- `SettingsDialog.tsx`: new section `formationRules` (badge `user`) with five tabs: AB=CD, Gartley, Butterfly and Crab, Libra, Head and Shoulders and Trend continuation. The menu summary shows "Kural kitabı" or "Kural kitabından N fark" (applied rules).
- New `FormationRulesSection.tsx` and `FormationRuleDrawings.tsx`. Drawings are React SVG with theme tokens only.
- Controls: deepest C (four steps), Gartley C limit, Butterfly and Crab entry (four options), Libra in M15 and its H4 sub-switch (disabled while Libra in M15 is off), Head and Shoulders in M15, Trend continuation in M15.
- Each option with the rule book value has the label "Kural kitabı". The header shows `rulesDiffCount` of the draft. "Kural kitabına dön" changes the draft only. "Vazgeç" goes back to the applied rules. "Uygula ve yeniden tara" writes `formation_rules`.
- Store: no change. The section uses `formationRulesDraft`, `setFormationRules`, `applyFormationRules`, `revertFormationRules`, `resetFormationRules`.
- Texts: `i18n/messages/formationRules.ts` (tr, en, de), each control has a `.hint`. Catalog entry FRM-66.
- `parts.tsx`: `PrefLoadBadge` is exported (loading and offline state of the section).

## Decisions
- The prototype does not say what happens to a draft when the window closes. The draft stays (as the trend settings draft does). The footer says "Uygulanmamış değişiklik var". No dirty mark on the tabs.
- Write failure: the pref writer reverts the applied rules and, through `applyPrefs`, also the draft. The section puts the user's draft back after a `failed` status, and the row shows "Kaydedilemedi" (`PrefStatusBadge`). Without it the choices of the user would vanish.
- The section is locked (fieldset) while preferences are loading, offline or read-only, as the other personal sections are.
- The Gartley drawing hides the second line when the AB=CD value is 88.6 % (it would lie on the 88.6 % line).

## Verification
- `e2e/mocked/formation-rules-settings.spec.ts` (`@FRM-66`, 21 tests): each of the 11 choices writes the right field of `formation_rules` and nothing is written before Apply; counter and reset; rule book label; cancel goes to the applied state; buttons disabled without change; Libra sub-switch lock; write failure; stored value is selected on open; menu summary; UI-07 hint coverage on every tab; the scan request carries the applied rules and a draft starts no scan (`e2e/fixtures/scan-requests.ts`).
- Mutations (local, not committed, source restored): (1) the Libra switch writes `libM15NeedsH4` instead of `libM15`: 2 tests red (Libra off; H4 lock). (2) "Vazgeç" does nothing: 1 test red (cancel goes to applied state). Together 3 failed, 18 passed.
- The tests were written with the code, not before it. The red proof is the mutation run.
- Both golden files were not touched. `scripts/features/precheck.sh`: first run 2 red (menu count 7 → 8 in `settings-dialog.spec.ts`; the new spec was not in `scan-heavy.ts`) and 1 lint error (nested ternary); after the fix: catalog, worker, lint, tsc ok, e2e 6152 passed, 0 failed, 0 flaky.
- Footer (1212-A1.1): in this section the footer says "changes are saved with Apply and rescan" instead of "all changes are saved at once" (state `ok` only; `saving` and `failed` are unchanged). Test: footer text in this section and in Appearance. Mutation: always the old key → the test is red.
- Screenshots (mock worker, no account data): `docs/journal/images/2026-12-11-formation-rules-p3-<tab>-<light|dark>.png`.

## Open points
- [ ] Eye check on the real app (13 to 26 inch).
- [ ] 1212-A1.2: if the user presses Apply, closes the window before the answer and the write fails, the draft returns to the old value and the choice is lost. The code that puts the draft back lives in the section component, which is unmounted then. Rare; no fix wanted.
- [ ] P4 (card shortcut), P5, P6.
- [ ] The texts of ABCD-06 and GAR-08 on the card still name fixed values (journal P1).
