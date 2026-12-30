---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [947]
features: [ZON-11, ZON-08]
areas: [worker, frontend]
---

# A change to one zone does not undo a change to another zone (1227-A3.9)

## Request
Repair finding 9 of the software audit (`2026-12-27-software-audit-two-passes.md`).

## Cause
"Pause or start a zone" and "save one card" read the full zone list, changed one zone and wrote the full list. The second of two quick calls read the list before the first call was saved. It wrote the old state of the first zone back. A zone that the user paused traded again.

## Solution
| Place | Change |
|---|---|
| `POST /api/settings/{id}/zone` (new) | Body `{id, zone}` (all fields, append when new) or `{id, is_active}`. The worker reads, changes and writes under the save lock of the account. It answers with `zone_ids` (engine order). An unknown id with `is_active` gets 404 `Zone not found` |
| `src/api/settings.py` | The full save and the new route use one pipeline (`_update_settings`): the same read check, step check, magic numbers, state move and zone registry |
| `services/zoneApi.ts` | `toggleZoneActive` and `saveZone` call the new route. The order "engine command, then save, undo on error" stays |
| Mock worker | Same route |

The route also opens an old nested `{"settings": {...}}` file before it reads the zones. Without this, the list looked empty and one zone replaced all zones. The full save does not change here (open point of `2026-12-28-unreadable-files-not-overwritten.md`).

## New web app with an old worker
Vercel deploys some minutes before the VPS pulls. In this time the new route answers 404 `Not Found`. The web app does not fall back to the full-list write, because that brings the defect back. It shows "the worker is not updated yet" and saves nothing. A pause or start is undone in the engine.

An old browser tab keeps the old code after the deploy. It writes the full list until a reload.

## Verification
| Check | Result |
|---|---|
| `tests/api/test_settings_zone_api.py` before the route | 18 failed |
| Same file after | 18 passed |
| `zone-single-write-lib.spec.ts`, the two audit cases before the fix | 2 failed |
| Same file after | 4 passed |
| `pytest tests/unit tests/api`, after the merge with PR 945 | 1874 passed, 2 skipped |
| `test_eng_zone_single_save.py`: the pause stays on its zone after the order changes, bot stopped and running | 2 passed |

Not verified: a real worker and a real account.

## Open points
- [x] (closed by `2026-12-29-settings-revision-and-ui-state.md`) Finding 46. "Save all" still writes the full list from the page, with no version check. An other device or an old page can put back an old state. The new route removes this only for pause, start and card save.
- [ ] The engine command (`/ui-state`) still uses the position of the zone from a read before the command. An other save between read and command can move the positions.
