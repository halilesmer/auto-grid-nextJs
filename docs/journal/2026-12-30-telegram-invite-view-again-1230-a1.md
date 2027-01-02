---
date: 2026-12-30
author: Claude
type: change
status: done
pr: [985, 988]
features: [FRM-95, FRM-96]
areas: [worker, frontend, tests]
---

# Telegram: show an invitation again, invite again (1230-A1)

## Request

After the invitation panel closed, the user could not see the link or the QR code again. The user asked for "Daveti gör" and "Tekrar davet et", in the most reliable way. The project owner approved the design on 2026-12-30 (`https://claude.ai/artifact/Yb36EVKsE6WGptMTXH5bUm`, frame 1230-A1).

## Cause

Decision 1229-A3.1: the worker kept only the hash of the code. A link cannot be made from a hash. An expired invitation went out of the list without a message.

## Solution

| Code | Decision |
|---|---|
| 1230-A1.1 | "Daveti gör" shows the same link and QR code, also after a reload and on a different device. "Daveti iptal et" stays as text in the row. |
| 1230-A1.2 | "Tekrar davet et" on an open invitation asks first. Then the same row gets a new link for 24 hours, and the old link is not valid. |
| 1230-A1.3 | An expired invitation stays in the list for 7 days and takes no place. It has "Tekrar davet et" without a question. Persons who left or are not reachable have it too. |
| 1230-A1.4 | Optional note "Kimin için?" (max. 40 characters). Only the user sees it. The label of the field says this too (added 2027-01-02; PR 985 did not have that part of the approved text). |
| 1230-A1.5 | The code is `inv-` + the first 24 bytes of HMAC-SHA256(bot token, `nonce`). The database has the `nonce` and the hash. |

Database `formation_alarm.sqlite`, schema 7: columns `tg_invite.nonce` and `tg_invite.label`.

| Route (below `/api/me/telegram`) | Answer | Errors |
|---|---|---|
| `GET /invites/{id}/link` | `{id, url, label, created_at, expires_at, remaining}`, `no-store` | 404, 409 `link cannot be shown`, 503 |
| `POST /invites/{id}/renew` | the same, with a new link | 404, 409 `telegram is not linked`, 409 `recipient limit reached`, 503 |
| `PUT /invites/{id}/label` | `{label}` | 404, 422 |

`POST /invites` also accepts `label`. `GET /recipients` has `label` and `viewable` for each invitation, and the new list `expired`.

## Why

| Alternative | Reason for the rejection |
|---|---|
| Keep the link as text in the database | A copy of the file gives all open invitations. |
| Make a new link each time the user looks | The link that the user sent stops operating. |
| Keep the link in the browser | It is not there on a different device, and it stays in `localStorage`. |

- `expired` is a separate list, because an older page shows each entry of `invites` as open.
- The page uses the key `expired` to find out if the worker has these routes. With an older worker the new buttons do not show.

## Facts that are not visible in the code alone

- After a change of the bot token, and for invitations made before schema 7, the link cannot be shown. Only "Tekrar davet et" operates.
- When a different device renews the invitation, an open panel sees a new `created_at` and reads the new link.

- An expired row can be old, because the page does not poll without an open invitation. Thus "Tekrar davet et" on such a row reads the list first. If a different device renewed the invitation, the page asks before it replaces that link.
- The worker tests searched the answers for the short chat number `888` (and `777`). On 2027-01-02 the time stamp `1798882662` contained `888`, and CI was red without a defect. The tests now use chat numbers with 13 digits, which are longer than a time stamp.

## Live check

2027-01-02, project owner, real Telegram: show the invitation again, invite again, accept with a second account. "Hepsi çalıştı".
