---
date: 2026-12-13
author: Claude
type: feature
status: open
pr: []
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
| `i18n/messages/formation.ts`, `hints.ts` | Link and button texts and hints in tr, en, de. The (i) legend writes the words in full; the abbreviations are removed. |
| `docs/features/features.yaml` | FRM-70 includes E2. |

## Why
- The "?" is a sibling of the group toggle, not a child: a button inside a button is not valid HTML, and a click must not change the group.
- The link is a sibling of the note text, so the note texts and the tests that match them exactly do not change.

## Verification
- Red first: with the old `FormationChecklist.tsx`, 5 new tests failed and 26 passed. After the change, 31 of 31 passed.
- Mutation (local, restored): "?" with `openHelp('result')` made the group test red (225 px from the section).
- Screenshots use the mock worker; the account selector shows "E2E Demo".

| Forming, light, 1440 | Invalid, dark, 1280 |
|---|---|
| ![forming](images/2026-12-13-formation-rules-entries-forming-light-1440.png) | ![invalid](images/2026-12-13-formation-rules-entries-invalid-dark-1280.png) |

| Groups | light 1440 | light 1280 | dark 1440 | dark 1280 |
|---|---|---|---|---|
| Forming | ![a](images/2026-12-13-formation-rules-entries-forming-light-1440-groups.png) | ![b](images/2026-12-13-formation-rules-entries-forming-light-1280-groups.png) | ![c](images/2026-12-13-formation-rules-entries-forming-dark-1440-groups.png) | ![d](images/2026-12-13-formation-rules-entries-forming-dark-1280-groups.png) |
| Invalid | ![e](images/2026-12-13-formation-rules-entries-invalid-light-1440-groups.png) | ![f](images/2026-12-13-formation-rules-entries-invalid-light-1280-groups.png) | ![g](images/2026-12-13-formation-rules-entries-invalid-dark-1440-groups.png) | ![h](images/2026-12-13-formation-rules-entries-invalid-dark-1280-groups.png) |

Legend: ![legend](images/2026-12-13-formation-rules-entries-legend.png)

## Open points
- [ ] A forming hit can have no note box (the end point is reached, no required rule is gray, a signal is awaited). It has no "Neden oluşuyor?" link. Question sent to the coordinator.
- [ ] Eye check on the real app (13 to 26 inch).
