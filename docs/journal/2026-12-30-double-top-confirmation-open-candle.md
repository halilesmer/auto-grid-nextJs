---
date: 2026-12-30
author: Claude
type: fix
status: done
pr: [971]
features: [FRM-06, FRM-54]
areas: [frontend]
---

# Double top and bottom: the confirmation candle counts at the close of its formation candle (1229-A5.8.1)

## Request
`2026-12-29-entered-trades-candle-gap.md` left one open point: in an open H4 candle, a new H1 confirmation candle (CDT-13) gave an entry in the H4 candle before it. When the H4 candle closed, the entry moved to the correct candle.

## Cause
`confirmGeometry` in `cdtChecks.ts` read all lower candles that were closed at the scan time. It put a confirmation candle into the last closed formation candle that opened before it. In an open formation candle, that is the candle before. The key of a trade contains its entry time, thus a mark or a notification from the open candle belonged to a trade that did not exist later. This broke the rule of `2026-12-05-cdt-13-confirmation-entry.md`: "An entry must not change later".

## Rule check before the change
The rulebook (CDT-13, E-1, SIG-28) puts the entry at the close of the confirmation candle, also in the next lower timeframe. It does not say when a result must be shown. The decision 1205-B1.1 sets the entry price (close of the confirmation candle) and the entry candle (the formation candle that contains this close).

## Decision 1229-A5.8.1 (option A)
The coordinator session made this decision with the decision authority that Halil gave to it. Halil gets a report about the delay.

| Option | Content | Result |
|---|---|---|
| A | A confirmation candle counts when its formation candle is closed. The entry price stays the close of the confirmation candle | Selected. It keeps both parts of 1205-B1.1, and the harmonics (`firstTurn`) already do this |
| B | Show the entry immediately, in the open formation candle | Not done. The search uses only closed candles, thus each reader of the entry index changes. The coordinator gives it to Halil as a separate plan |

The price of option A is a delay. The entry and its notification come at the close of the formation candle:

| Formation / confirmation | Maximum delay |
|---|---|
| D1 / H4 | 20 h |
| H4 / H1 | 3 h |
| H1 / M15 | 45 min |
| M15 / M5 | 10 min |

## Change
- `cdtChecks.ts`: `closedConfirms` returns only the confirmation candles whose formation candle is closed. The entry (`confirmGeometry`) and the state of CDT-13 use the same list. Thus CDT-13 stays ☐ and the formation stays "forming" while the candle is open.
- If the formation candle is missing (gap), its confirmation candle never counts. A check of only the last candle was not sufficient: after the next candle, the entry went into the candle before the gap.
- `RULE_VERSION`: CDT 13 → 14. No fixture has a lower timeframe in an open candle, thus the golden does not show the change.
- With an RSI extreme (CDT-12 ☑), CDT-13 is a bonus row without an effect on the entry. It still reads the candles of the scan time.

## Shared second entry (`openEntry`)
The second entry with a reversal candle (ratio below 1, five formations) does not have this defect. `secondEntryOf` stops at the first lower candle that closes after the last closed formation candle. No change.

## Verification
| Check | Result |
|---|---|
| New tests before the fix (`run.sh e2e FRM-06`) | 4 failed, 72 passed. H4/H1, H1/M15 and the missing candle failed because of the defect. D1/H4 failed because the test data had 4 instead of 6 lower candles; the data was corrected, the expectation is the same |
| After the fix | FRM-06 76 passed, FRM-54 403 passed |
| Old and new code side by side at each formation close (temporary test; XAUUSD H4/H1 and H1/M15, EURUSD H4/H1; pairs without an RSI extreme) | 958 comparisons, 129 of them with an entry: all fields are equal. The shown double top is also equal at each close, in six series |
| The same in open candles | 2826 comparisons, 8 are different: the old code had CDT-13 ☑ too early. One is a real case of the defect: XAUUSD H1/M15, 2026-10-02, entry 4195.73 in the candle before, for three M15 closes (45 min). With the new code, no entry differs from the entry at the last close |
| `openEntry` on real H4/H1 candles (XAUUSD, EURUSD; constructed direct entries with a ratio below 1) | 33632 comparisons of an open candle with its last close: 0 different. 23 second entries. In 58 comparisons a reversal candle was ready in the open candle, and it did not count |

The pairs with an entry in the measurement come from one series (XAUUSD H1/M15), thus they are few different trades. No D1/H4 series had a pair without an RSI extreme; the constructed test covers D1/H4. M15/M5 has no measurement and no test of its own.

## Open points
- Not examined on the live worker.
- The tooltip of the arrow says that the entry comes when a reversal candle closes. It does not name the close of the formation candle.
- History records and marks that got the wrong entry candle: a scan with the new version does not delete a record that it does not find. In the scanned range such a record is hidden, outside it has the label of the old rule. A mark with the wrong entry time stays until the user removes it.
