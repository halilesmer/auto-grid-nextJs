---
date: 2026-12-30
author: Claude
type: change
status: done
pr: [983]
features: [FRM-96]
areas: [frontend, tests]
---

# Telegram: invited recipients, settings section (1229-A3, step 3)

Plan and decisions: `2026-12-29-telegram-invited-recipients-plan.md`. Routes: `2026-12-30-telegram-recipients-worker-1229-a3.md`.

## What changed

- Settings → Notifications → Telegram has the section "Bildirimlerimi alan kişiler" (`TelegramGuests.tsx`, `TelegramInvite.tsx`, `useTelegramGuests.ts`).
- The disconnect question names the number of persons that receive (`active` only).
- The settings search has the entry `telegramGuests`.
- The mock worker mirrors the recipient routes; `guests = false` is an old worker (404).

## Facts that are not visible in the code alone

- The invitation link lives only in the state of the component. A change of the settings tab also loses it. Since 1230-A1 the page can get it again from the worker (`2026-12-30-telegram-invite-view-again-1230-a1.md`).
- An invitation that is not in `GET /recipients` is "accepted" only when more than 15 s remain. Else it is "expired": the worker removes expired invitations from the answer.
- An old answer never replaces a newer one: each request has a sequence number.
- The page also asks every 5 s while the invitation panel is open. Without this, a failed read after `POST /invites` stops the polling, and an accepted invitation stays "waiting" (found in review).
- A successful change (pause, resume, remove, cancel, name) shows at once. A failed read after it must not show the old state.

## Choices made in this step

- The design shows "… ’dan beri". The Turkish ending depends on the year, so the text is "Alıyor · <date> tarihinden beri".
- The design has the sender name only in the invitation panel. With a full list, no panel opens, so the name cannot change then.
- The section is after the status steps (FRM-89). The design did not show these steps.

Step 4 (live test) is done; its limits are in the plan entry.
