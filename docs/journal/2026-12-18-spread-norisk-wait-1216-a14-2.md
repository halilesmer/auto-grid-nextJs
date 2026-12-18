# Spread and no-risk gates wait for the reversal candle (1216-A14.2 = B)

## Request
Decision 1216-A14.2 = B (Halil, 2026-12-17): when the entry gate blocks the entry through the spread or through no risk, the formation does not lose its entry for good. It stays forming, waits for the reversal candle through the second-entry path, and the gate measures again on the reversal candle. If that fails, the window closes. The existing "Dönüş mumu bekleniyor" line is used; there is no new screen. Out of scope: target behind the entry (decision 4) and the OBO `headShort` rule.

## Solution
- `entryOpen.ts` (`openEntry`): the second entry waits for every gate reason (`crv`, `spread`, `noRisk`), not only `crv`. The block keeps its own reason and `wait: true`. `secondEntryOf` already measures the gate again on the reversal candle and closes the window with that reason.
- `tradeApply.ts` (`withTrade`): a waiting `noRisk` block keeps the entry and the stop for display (before, `noRisk` removed the entry); before the entry the gate waits for every reason. Only formations in `SECOND_ENTRY_FORMS` (OBO, TDF, CDT with RSI entry, Libra, 2618) wait here.
- Gartley, Bat, Butterfly, Crab: they have their own reversal path (`entryByTurn`). `touchGateWait` (`harmonicEntry.ts`) returns the reason `spread.wait` or `noRisk.wait` when the touch candle blocks the entry; the formation then takes the same path as after SIG-38. The reversal candle gives a new entry and stop 1:1, and `withTrade` measures the gate again on it. The setting "only RSI" has no reversal path and stays as it is.
- Text: the status line uses new sub texts and hints for spread and no risk (tr/en/de); `blockedKeys` and `FormationTrade` map them. No new element.

## Left open (technical reason, own follow-up)
- AB=CD: the entry rule (`entryRuleOf`, states `entered`, path `direct` or `turn`) decides the path before the trade exists, and the spread is measured after it in two places. Making the spread part of that rule changes a memoised, causal decision and needs its own design and golden.
- Cypher: no reversal path (`firstTurn` needs the Xabcd shape with A as start of the target fib; Cypher measures from C).
- CDT with confirmation candle, ENC, KEI, T618: they have no second entry (`second: false` or no run). A confirmation candle is already a reversal candle.
- OBO with target behind the entry, and target behind the reversal close: decision 4.

## Verification
See the pull request: failing tests first (`formation-entry-gate-lib`, `formation-gar-bat-lib`, `formation-but-crb-p3-lib`, `formation-trade-block-text-lib`), form golden per formation, `RULE_VERSION`, precheck.
