---
date: 2026-12-30
author: Claude
type: change
status: done
pr: [979, 982]
features: [FRM-95]
areas: [worker, frontend, tests]
---

# Telegram: invited recipients, worker side (1229-A3, step 2)

Plan and decisions: `2026-12-29-telegram-invited-recipients-plan.md`. This step has no user interface. Step 3 builds it on the routes below.

## What changed

- New module `worker_python/src/utils/telegram_guests.py`: invitations, persons, states.
- Database `formation_alarm.sqlite`, schema 6: tables `tg_sender`, `tg_invite`, `tg_recipient`; columns `tg_outbox.recipient_id` and `guest`. The upgrade adds each column on its own, so a broken upgrade can run again.
- Each recipient has its own queue row and `dedupe` key (`notice:<entry>:r<id>`). The worker examines the row again when it sends it: the person receives, and the own link of the user is active.
- The bot reads `callback_query` updates for the buttons of `/stop`.
- An invitation code starts with `inv-` and has 36 characters. The own link code has 22 characters.

## Routes for step 3

All routes are below `/api/me/telegram`. The key selects the user. An id of a different user gives 404.

| Route | Body | Answer | Errors |
|---|---|---|---|
| `GET /recipients` | — | `{sender_name, limit, used, persons, invites}` | — |
| `GET /sender-name` | — | `{sender_name}` (`null` = none) | — |
| `PUT /sender-name` | `{sender_name}` | `{sender_name}` (trimmed) | 422 |
| `POST /invites` | `{sender_name?}` | `{id, url, created_at, expires_at}`, `Cache-Control: no-store` | 409 `telegram is not linked`, 409 `recipient limit reached`, 422 name, 503 bot |
| `DELETE /invites/{id}` | — | `{cancelled: true}` | 404 |
| `POST /recipients/{id}/pause` | — | `{state: "paused"}` | 404, 409 |
| `POST /recipients/{id}/resume` | — | `{state: "active"}` | 404, 409 |
| `DELETE /recipients/{id}` | — | `{removed: true, notified}` | 404 |

- `persons`: `{id, name, state, since, updated_at}`. `name` is the Telegram name and can be empty. `state`: `active`, `paused`, `unreachable`, `left`. `since` and `updated_at` are Unix seconds.
- `invites`: `{id, created_at, expires_at}`, only valid ones. The link is only in the answer of `POST /invites`; the QR code comes from this link.
- `used` counts persons that are not `left` and valid invitations. `limit` is 10.
- `DELETE /recipients/{id}` is "Çıkar" and "Listeden sil". The bot tells an `active` or `paused` person one time (`notified: true`).
- A sender name has 1 to 40 characters. Control characters are removed.
- `GET /api/me/telegram` did not change.

Later change (1230-A1): the link can be shown again, and the answers have more fields. See `2026-12-30-telegram-invite-view-again-1230-a1.md`.

## Choices made in this step

- Decision 1229-A3.13.8 (coordinator, 2026-12-30): an invited person gets text only in this step. The formation picture (1229-A2) goes only to the user. A queue row of an invited person never asks for the picture, so it cannot use or delay the picture of the user.
- Decision 1229-A3.13.9 (coordinator, 2026-12-30): a person can accept an open invitation while the own link of the user is not active. The person gets the welcome message. No notices go out then. Notices start when the user links again, and old notices do not follow.
- Decision 1229-A3.13.10 (coordinator, 2026-12-30): when two accounts report the same signal, an invited person gets it once. The `dedupe` key of an invited person is built from the formation key (product, formation, timeframe, side, anchor times), the events and the trade prices. Different prices or events give a second message. The send time is not in the key. The user still gets one message per account.
- Limit of 13.10: when the two accounts report different event sets (for example `valid, target` and `valid`), both messages go out.
- Decision 1229-A3.13.11 (coordinator, 2026-12-30; second PR): an invited person always gets the formation stop. When the user marked the trade and switched on "İşlemdekiler: Stop", the own stage stop stays silent (FRM-86: no message, history, WebSocket or sound). `evaluate` of the scan service then gives the full notice in `muted`, and `enqueue_notices` uses it only for invited persons. The guest row is written in the same transaction as the memory. It has the same content and `dedupe` key as a stop that is not muted, so it tells nothing about the mark. The stop stage and the Telegram channel of the alarm row still apply.
- The language of an invited person is the Telegram language at acceptance (tr, de, en; else en).
- When a person who is already in the list opens a new invitation, the invitation stays open.
- A chat that becomes the own link of a user leaves the list of this user.
- An unreachable person keeps a place. At 10 places the user must delete the entry before a new invitation.
- The stop button data has the time of the message. An old button does nothing to a later link or invitation.

Step 3 (settings) is PR 983. Step 4 (live test) is done; its limits are in the plan entry.
