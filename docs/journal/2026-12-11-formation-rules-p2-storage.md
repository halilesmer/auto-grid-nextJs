---
date: 2026-12-11
author: Claude
type: feature
status: open
pr: []
features: [FRM-65]
areas: [frontend, tests]
---

# Formation rules settings, P2: storage and keys (1208-A8)

## Request
- P2 of the approved plan `2026-12-11-formation-rules-settings-plan.md`: store the rules, put them into the keys, pass them to the scans. No UI (P3). The worker does not change.

## Change
- Storage: user pref key `formation_rules`, value `{ rules }`, in `CHART_PREF_KEYS`. Reading goes through `sanitizeFormationRules`. The key is the 27th of 40 worker keys (12 other keys + 15 chart keys). The value is about 150 bytes (limit 8 KB).
- Store `useAnalysisPrefsStore`: `formationRules` (applied), `formationRulesDraft`, `setFormationRules`, `applyFormationRules`, `revertFormationRules`, `resetFormationRules`. It follows the trend settings: `chartPrefsBridge` reads, applies and defaults the key; the persisted copy and `applyPrefs` keep the same object when the fingerprint is equal.
- Keys: `setKeyOf` adds `|r<fingerprint>` only for non-default rules. With the defaults the key is byte for byte the key of before. The same suffix (`rulesKeySuffix`) goes into the page scan key, the alarm `trendKey` and `currentTrendKey` (a run that began with old rules reports nothing and stores no state).
- `HistorySettings.rules` is optional (a missing field means the defaults). `storedSettings` sends `rules` to the worker only for non-default rules. `parseSettings` reads `rules` with `sanitizeFormationRules`, so an old set without the field opens with the defaults.
- Scans: the history sync, the backward scan and the backtest pass `settings.rules` in each request. The history window (1211-A27.1): today's set carries today's rules; an older set is scanned with the rules stored in that set.
- A set with other rules shows "Kural kitabından N fark" (`rulesDiffCount`) in the set picker, in the trigger and in the hint of each row. N is the count of settings that differ from the defaults. P3 and P4 use the same function.
- No scan before the preferences are read: the page scan (`useFormationScan`) and the history sync wait for `useUserPrefsStore.settled`. Without the wait the first scan would write into the set of the default rules. The backward-scan strip appears only after the history sync has read the set, so it follows the same wait; the button is also disabled with a hint as a safeguard, and the automatic start of a single-product scan waits for `settled`.

## Lengths
- The longest set key is 113 characters (trend part 60, rules part 48, separators). The worker accepts 200 (`HISTORY_SET_KEY`). The test builds all 512 rule combinations and the longest trend fingerprint (all rules, sources and leg measures, upper limits, 17-digit decimals).
- `settings` of a set stays far under the worker limit of 4000 bytes (under 1000 bytes with the largest rules).

## Evidence
- New tests (`@FRM-65`): `formation-rules-storage-lib.spec.ts` (7), `formation-rules-storage.spec.ts` (4), one alarm test in `formation-page.spec.ts`, two in `backtest-backward-scan.spec.ts`. Requests to the scan web worker are recorded with `e2e/fixtures/scan-requests.ts`.
- Failing test first, by local damage (not committed): (1) the older set scanned with today's rules; (2) the suffix removed from `setKeyOf`; (3) the `settled` wait removed; (4) only the scan request gets today's rules. Each turns the matching tests red; the source was restored after each run.

## Open
- The alarm test sends the new rules like a second tab (`BroadcastChannel`), because there is no UI before P3.
- Eye check of the set picker with real data is open.
