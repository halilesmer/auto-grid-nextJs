---
date: 2026-12-29
author: Claude
type: fix
status: done
pr: [959]
features: [FRM-82, FRM-86]
areas: [worker]
---

# Telegram queue keeps messages; one stop message

## Request
Fix findings 30, 37 and 61 of the audit `2026-12-27-software-audit-two-passes.md` in one PR.

## Cause
| Finding | Symptom | Root cause |
|---|---|---|
| 30 (1227-A3.30) | A network loss of 2 minutes removed a message | `telegram_bot._retry` gave up after 6 attempts (approximately 62 s). The second rule, a maximum age of 6 hours, had no effect |
| 37 (1227-A3.37) | 50 or more help answers for one chat stopped the alarms of all other chats | `due_messages` read the 50 oldest rows without regard to the chat |
| 61 (1227-A3.61) | The worker sent a stop message two times: "İşlemdekiler" first, then the stage "Stop" | `entered_alarm._check_user` wrote `user.entered_stops` only at its end. An error before that line (`enteredPlan`) left the list empty. The list in memory (`_entered_stop`) was also lost at a restart, and a finished trade is not examined again |

## Solution
| File | Change |
|---|---|
| `telegram_bot.py` | A temporary error has no attempt limit. The wait doubles from 2 s (format error: 30 s) to a maximum of 5 minutes. A permanent error removes the message at once. A log line records each removal |
| `telegram_db.py` | `due_messages` reads a maximum of 3 rows for each chat. Help answers come after all other rows. The function removes nothing |
| `entered_alarm.py` | The stop notice and the mark `stopSent` in `entered_memory` are written in one transaction. `check` sets `user.entered_stops` for each user, also after an error |
| `features.yaml` | FRM-82 and FRM-86 describe the new behavior |

## Why
| Question | Decision | Reason |
|---|---|---|
| Which errors are temporary? | Network, timeout, 5xx, 429, and also 401/404/409 and a text that the worker cannot make | A wrong key or a stopped scan service can be repaired. The messages are then still there |
| Which errors are permanent? | 400, 403 and all other 4xx | Telegram will not accept the same message later |
| Does a format error stop the chat? | No. Only the row waits | The chat is not the cause. The other messages of the chat must not wait |
| Repeat or loss? | Repeat | Telegram: a crash between `sendMessage` and `sent` sends the message again (no change). Stop: the mark is written with the queue row; if the memory is not readable, the stage can report the stop again. The user must not lose the stop information |

The old test `test_network_error_retries_with_growing_wait_then_gives_up` recorded the rule that this decision removes. It was deleted. `test_a_temporary_error_keeps_the_message_until_it_is_six_hours_old` replaces it.

## Verification
| Check | Result |
|---|---|
| New tests before the change | 12 red, among them the two audit tests (`test_two_minute_network_loss`, `test_help_flood_blocks_others`) and three tests for finding 61 (`['myStop'], ['stop']`) |
| `test_telegram_bot.py` and `test_entered_trades_alarm.py` after the change | 91 passed |
| `scripts/features/precheck.sh` | see the PR |
| Live on the VPS | not verified |

## Follow-up: a trade that left the plan stopped the check of a user (same PR)
The coordinator session found this defect in the review of the diff. It is not one of the audit findings.

| Item | Content |
|---|---|
| Cause | `_check_user` removed gone keys with `del state[gone]` from three structures. `_entered_stop` is a set, and a set has no item removal: `TypeError` |
| Effect | When a trade with its stop in `_entered_stop` left the plan (exit, deleted mark, no row covers it), `_check_user` ended with `TypeError` for this user in each turn. The other entered trades of the user were not examined until the worker restarted |
| Since | `e6ba89b06`, 2026-12-22 (FRM-86, PR 901) |
| Fix | The set is reduced with `-=`. The two dictionaries use `del` as before |
| Test | `test_a_trade_that_left_the_plan_does_not_block_the_other_trades` (`exit`, `delete`): red before the change (`user failed: TypeError`), then green. 151 tests of the four alarm and Telegram test files passed |

## Open points
- A message that waited through a long network loss can arrive up to 5 minutes after the network is back.
- If the user sets "İşlemdekiler" to off after the stop message and before the search sees the stop, the worker removes the memory row and the stage can report the stop (read, not run).
- A 429 from Telegram stops only the chat of the message, not the other chats (no change).
