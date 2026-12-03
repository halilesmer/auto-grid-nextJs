---
date: 2026-12-02
author: Claude
type: change
status: done
pr: []
features: [FRM-54]
areas: [worker, frontend]
---

# Formation history store in the worker (1202-A3, part 1)

Halil decided that ended formations move to a new "History" mode in the favorites. History reads a record, it does not search again. This PR builds only the record in the worker. The scan and the UI follow in other PRs.

## Decisions (Halil, 2026-12-02)

- 1202-A3.1 An ended trade is `stopped`, `tp123`, `breakeven`, or `tp12` without an open big target and without an open re-entry window (1114-A4.4; coordinator note). `open` and `tp1` stay current. The client sends both flags (`big_open`, `reentry_open`); the scan-fix session defines the re-entry rule in one function.
- 1202-A3.3 The record keeps two years. 1202-A3.6 The record belongs to the account in the worker, like the favorites.
- 1202-A3.18 Only entered trades are recorded. 1202-A3.23 Own file `data/formation_history.sqlite`, not `market.sqlite`.
- 1202-A3.6.4 The record carries the settings it was found with. One "setting set" (`set_key` = trend fingerprint + entry rule) per scan. Up to 100 per account (1202-A3.6.4.4). History shows one set at a time; the default is the current settings.

## What it does

- Storage: `src/utils/formation_history_db.py`. Tables `trades`, `cursors` (last scanned time per set, product, form), `settings_sets`. WAL, `busy_timeout`, one write lock, `BEGIN IMMEDIATE`.
- Routes: `src/api/formation_history.py`. `GET /api/formation-history/{id}/sets`, `GET /api/formation-history/{id}?set=`, `POST /api/formation-history/{id}/sync`. All with `account_access`. Reading never creates the database file.
- Write rule (idempotent upsert by trade key): a higher rule version replaces a lower one; a lower one is ignored; with the same version the status only moves forward and an ended trade does not come back.
- Cursor rule: the cursor moves only to `complete_to` (end of gap-free data). Missing data keeps `partial_from`. A scan that does not touch the cursor gets 409 and writes nothing. A higher rule version resets only the cursor of that form.
- Pages use `limit`/`offset`, not `next_from` as in the plan: the list is sorted by end time and offsets are simpler. Max 2000 per page.
- Retention: a purge runs at most once an hour inside `sync` (trades older than two years, old cursors, unused empty sets).

## Check

- `tests/unit/test_formation_history_db.py` and `tests/api/test_formation_history_api.py` (@FRM-54), mock `e2e/fixtures/formation-history-mock.ts` with `formation-history-mock-lib.spec.ts`.
- Not checked live: the ngrok account reached its monthly request limit (`ERR_NGROK_727`), so the worker is not reachable from the Mac. Live check is pending after the VPS pulled the change.
- Live check 2026-12-03 passed, on the DEMO account through the new Cloudflare Tunnel address. `GET /api/formation-history/{account}/sets` returned 200: 0 sets before and 1 set after the History window ran (4 records, 4 ended, not partial). `GET /api/formation-history/{account}` returns 422 without the `set` parameter (schema as designed) and 200 with it (`trades`, `total`, `next_offset`, `cursors`, `versions_seen`). The History window scanned 3 products, wrote to the worker and listed 4 rows. Not checked: the record endpoint for the filled set was not fetched separately (count from `/sets`).

## Open

- The catalog code `FRM-54` replaces `FRM-52`/`FRM-53` of the plan (taken by the alarm menu, PR 719). The UI part will need the next free code.
- Part 2 (rule version hook, `SYS`) waits for the scan fix PR; parts 3 and 4 (scan, UI) follow.
