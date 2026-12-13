---
date: 2026-12-13
author: Claude
type: feature
status: open
pr: []
features: [FRM-70]
areas: [frontend, tests, docs]
---

# Formation rules explainer: the window (1208-A7 E1)

## Request
- E1 of `2026-12-12-formation-rules-explainer-plan.md`: the window "Formasyon kuralları nedir?" next to the formation card.

## Change
| File | Change |
|---|---|
| `lib/formation/rulesHelp.ts` | One table for the 11 formations: structure rules, waiting rules, rules that turn invalid after an event, rows without effect, special cases, veto rows. |
| `components/formation/FormationRulesHelpWindow.tsx` | The window: tabs "Genel" and "Bu formasyonda: <name>". |
| `store/useFormationRulesHelpStore.ts` | Open, tab, section, request counter, formation of the last selected candidate. |
| `components/ui/modal.tsx` | New option `modeless`: no backdrop, no focus trap, not in the window stack; Escape closes only with the focus inside; the layer is below real dialogs. |
| `components/formation/FormationRulesShortcut.tsx` | The header row is drawn for all formations and has "Kurallar nedir?". The chip and "Kuralları ayarla" need a settings tab, as before. |
| `i18n/messages/formationRulesHelp.ts`, `hints.ts` | Texts and hints in tr, en, de. |

## Where the code differs from the design and from the notes
The window tells the code (1212-B5.1 = A).

| Topic | Design or notes | Code, and the window |
|---|---|---|
| OBO-12 | waits | Judged at the break: not met makes it invalid (`oboChecks.ts`). |
| TDF-05 | not listed | Judged at the break: not met makes it invalid. TDF-19 is the same measurement as TDF-04. |
| TDF-03 | not listed | Required for the bowl, a bonus for the other shapes. |
| AB=CD, rules at D | "the signals at D wait" | They wait only until D is reached and a close is beyond B (ABCD-03, ABCD-08). Then ABCD-10, and ABCD-19 or ABCD-20 when required, make it invalid. ABCD-11 is met or gray, so it only waits. |
| AB=CD, entry and stop | entry at 1.0, stop 0.382 beyond | That is the RSI path. Without RSI at or near the extreme, the entry is the close of the reversal candle, and the stop is as far behind it as TP1 is ahead. |
| Targets after the entry | not listed | Only the start of the target Fibonacci (A or C) is fixed; the targets move with the outermost wick. |
| Bonus rules | "do not change the result" | An unmet bonus rule never makes it invalid, but it can change the trade (Butterfly and Crab entry, Gartley and Bat block). |
| ABCD-20 is required | RSI at D not in the extreme zone | RSI neither in the extreme zone (ABCD-17) nor near it (ABCD-18). |
| ABCD-07 | not listed | A required row that does not change the result. |
| LIB-02, LIB-03, LIB-07 | not listed | Wait until P3 is finished, then make it invalid. LIB-07 is required only on M15 with the setting on. |
| Bat | BAT-01 gray does not hold the result | One of BAT-01 and BAT-02 is enough, also when not met. BAT-02 is a bonus while BAT-01 is met. |
| Butterfly, Crab | not listed | While the entry rule waits for a reversal candle, the result is "forming". |
| Reversal candle | own timeframe and one below | True for AB=CD and double top or bottom. The row of the harmonics looks only one timeframe below. |
| Higher zone | general | The rule that needs a higher timeframe is ABCD-12 (AB=CD). |
| Row marks | no "bilgi" | The list has "bilgi" (ABCD-30). |

## Decisions
- 1213-A16.1 (coordinator): the header button "Kurallar nedir?" (1212-B3.1, entry 1) moved from E2 to E1, because without it no user could open the window. The design is the same. These stay in E2: the "?" on the three group headers, the links "Neden oluşuyor?" and "Neden geçersiz?" in the note box, and the full words for the abbreviations in the (i) legend.
- The window gets the formation of the selected candidate from `OneChart`. When there is no candidate, it keeps the last one.

## Review before the PR (`reviewer`)
- Fixed: "the targets stay fixed after the entry" was wrong.
- Fixed: the D-leg table did not show the reversal-candle entry.
- Fixed: in full screen the window was outside the full-screen element, so it was not visible. It is now mounted inside `ChartPage`; test added.
- Fixed: Escape in the window also reached the page listeners, and the focus did not return to the button.
- Fixed: the texts for ABCD-10, ABCD-11, the bonus rules and the right shoulder of OBO.

## Verification
- `formation-rules-help-lib.spec.ts`: for each formation, all fixtures at many times; each required row is in one list and the list agrees with `invalidBy` and the verdict. The first run found TDF-03 (a conditional kind that the table did not have).
- `precheck.sh`: PRECHECK OK, e2e 6289 of 6289 passed. No golden file changed.
- Mutation (local, restored): GAR-05 moved to the structure list and a CYP-99 entry without a text made 3 unit tests red.
- Screenshots use the mock worker; the account selector shows "E2E Demo", so there is no account number to cover.

| Card header with a settings tab | without |
|---|---|
| ![light](images/2026-12-13-formation-rules-help-head-settings-light.png) ![dark](images/2026-12-13-formation-rules-help-head-settings-dark.png) | ![light](images/2026-12-13-formation-rules-help-head-plain-light.png) ![dark](images/2026-12-13-formation-rules-help-head-plain-dark.png) |

| General (light, 1440) | This formation (dark, 1440) | D leg (light, 1280) |
|---|---|---|
| ![general](images/2026-12-13-formation-rules-help-general-light.png) | ![form](images/2026-12-13-formation-rules-help-form-dark.png) | ![legs](images/2026-12-13-formation-rules-help-abcd-legs-light.png) |

## Open points
- [ ] E2.
- [ ] Older behaviour, not changed: the "Geçmiş" window (`FormationHistoryWindow`) is also mounted outside `ChartPage`, so it is probably not visible in full screen (not tried).
- [ ] Eye check on the real app (13 to 26 inch).
