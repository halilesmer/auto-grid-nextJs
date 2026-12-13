---
date: 2026-12-13
author: Claude
type: feature
status: open
pr: [823]
features: [FRM-70]
areas: [frontend, tests, docs]
---

# Formation rules explainer: entry points on the card (1208-A7 E2)

## Request
- E2 of `2026-12-12-formation-rules-explainer-plan.md`. The header button "Kurallar nedir?" was done in E1 (1213-A16.1).

## Change
| File | Change |
|---|---|
| `components/formation/FormationChecklist.tsx` | A "?" button beside each group header (Zorunlu, Takviye, Dışlama) opens "Genel › Kural türleri". It is a separate button, so the group does not open or close. The note box has the link "Neden oluşuyor?" or "Neden geçersiz?" after its last sentence; it opens "Genel › Sonuç". |
| `components/formation/FormationChecklist.tsx` | Decision 1213-A22.1: a "forming" or "invalid" hit without a note sentence shows the same box with the link only. |
| `i18n/messages/formation.ts`, `hints.ts` | Link and button texts and hints in tr, en, de. The (i) legend writes the words in full; the abbreviations are removed. |
| `docs/features/features.yaml` | FRM-70 includes E2. |

## Decisions
- 1213-A22.1 (coordinator, not Halil): the design does not cover a hit that is not "valid" and has no note sentence. Option A: the same box, with the link only; no new text. To report to Halil at the end.

## Why
- The "?" is a sibling of the group toggle, not a child: a button inside a button is not valid HTML, and a click must not change the group.
- The link is a sibling of the note text, so the note texts and the tests that match them exactly do not change.

## Verification
- Red first: with the old `FormationChecklist.tsx`, 5 new tests failed and 26 passed. With the final change, the two help specs pass (32 of 32).
- Mutation (local, restored): "?" with `openHelp('result')` made the group test red (225 px from the section).
- Without a note sentence (1213-A22.1): the new test was red with the first version and green after the change.
- Screenshots use the mock worker; the account selector shows "E2E Demo".

| Forming, light, 1440 | Invalid, dark, 1280 |
|---|---|
| ![forming](images/2026-12-13-formation-rules-entries-forming-light-1440.png) | ![invalid](images/2026-12-13-formation-rules-entries-invalid-dark-1280.png) |

| Groups | light 1440 | light 1280 | dark 1440 | dark 1280 |
|---|---|---|---|---|
| Forming | ![a](images/2026-12-13-formation-rules-entries-forming-light-1440-groups.png) | ![b](images/2026-12-13-formation-rules-entries-forming-light-1280-groups.png) | ![c](images/2026-12-13-formation-rules-entries-forming-dark-1440-groups.png) | ![d](images/2026-12-13-formation-rules-entries-forming-dark-1280-groups.png) |
| Invalid | ![e](images/2026-12-13-formation-rules-entries-invalid-light-1440-groups.png) | ![f](images/2026-12-13-formation-rules-entries-invalid-light-1280-groups.png) | ![g](images/2026-12-13-formation-rules-entries-invalid-dark-1440-groups.png) | ![h](images/2026-12-13-formation-rules-entries-invalid-dark-1280-groups.png) |

| Without a note, light 1440 | dark 1280 |
|---|---|
| ![n1](images/2026-12-13-formation-rules-entries-nonote-light-1440.png) | ![n2](images/2026-12-13-formation-rules-entries-nonote-dark-1280.png) |

Legend: ![legend](images/2026-12-13-formation-rules-entries-legend.png)

## Open points
- [ ] Older behaviour, not changed: an AB=CD can have `points.D` before the price reaches the D level. The card then has no "D henüz ulaşılmadı" note (seen on `gar-buy-h4-01` at time 1761192000).
- [ ] "invalid" with an empty `invalidBy` has no e2e test: no candidate of this kind exists in the H4 fixtures (all 11 formations scanned candle by candle). It uses the same code path as the tested "forming" case (no sentence, verdict is not "valid").
- [ ] Eye check on the real app (13 to 26 inch).
