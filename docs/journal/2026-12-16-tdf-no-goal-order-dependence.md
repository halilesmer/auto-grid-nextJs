# 1215-A14: `formation-tdf-no-goal-lib.spec.ts` failed when it ran after `formation-tdf-goal-lib.spec.ts`

Features: FRM-11, FRM-54, FRM-71. Memo key of the shown trades in `shownTrade.ts`; output of the app, `RULE_VERSION` and golden unchanged.

## Problem

The spec `formation-tdf-no-goal-lib.spec.ts` (PR 852, 1214-A14.3) passed alone and in CI, but failed in some file lists. The session of PR 858 saw it fail in a list of 14 lib files (228 passed, 1 failed), also with `main` code.

Failing test: `Echte Reihe tdf-flag-h4-02, Kerze 174: die Schale ohne Ziel steht hinter dem Handel der Verkaufsflagge derselben Kerze` (line 64: `expect(shown.side).toBe('sell')`, received `buy`). The `tdf()` helper opens all four tests on line 24, so the line did not name the test.

## Reproduction (`--workers=1`, `--retries=0`, empty local server)

- List of 11 files (golden, line-ends, obo, tdf-draw/goal/no-goal/record/retire/scan/target-side, ended-trade-drop): 282 passed, 1 failed (the test above).
- Each of the 6 files that run before `no-goal`, paired alone with `no-goal`: only `formation-tdf-goal-lib.spec.ts` fails (11 passed, 1 failed). The others pass.
- Of the 8 tests of `goal`, only `offener Handel (Verkauf, Flagge)` causes it (it loads the same series `tdf-flag-h4-02`). The other two series (Schale, Box) do not.
- The full run of all 185 `*-lib` files with the default workers (4778 tests) did not fail this test: which file shares a worker with it depends on the schedule. This is why CI was green and a run with another list was red.

## Root cause

`shownTrade.ts` keeps a process-wide list `memos` (`MAX_SERIES` = 8). A new `FormationContext` takes over the entry readings of an earlier context when `settingsKey` is equal and the candles are equal by value (`commonLimit`, `sameBar`). `settingsKey` does not contain `crvGate.on` (`trade.ts`).

`goal` sets `crvGate.on = false` for its open trades (CRV below 1) and sets it back to `true`, but leaves the readings computed without the gate in the memo. `no-goal` then builds a context of the same series with the gate on and takes over those readings: the sell flag of candle 174 is not shown and the bowl wins (`buy`).

`crvGate` is a test switch: it is `true` in the app, so the app never reads readings made without the gate. The defect is in the memo key: it omits an input that changes the result, and five specs switch that input.

## Change (root fix, decision of the coordinator session)

- `shownTrade.ts` (`linkOf`): the memo signature is `settingsKey` while the gate is on and `settingsKey|crvGate:off` while it is off. A context with the gate on never takes over readings made without it, and the other way round. The comment of the memo (`shownTrade.ts`, above `store`) names the gate.
- New guard test in `formation-tdf-no-goal-lib.spec.ts` (one file, independent of the file order): clear the memo, read candle 174 of `tdf-flag-h4-02` with the gate off, set the gate on, read it with a new context and compare with a fresh read (`sell`). The gate and the memo are reset in `finally`. Existing expectations unchanged. All five specs that switch the gate (`tdf-goal`, `tdf-record`, `valid-first`, `ended-trade-drop`, `tdf-target-side`) are covered.

Why `RULE_VERSION` did not change: in the app the gate is always on, so the signature is the same string as before and the output of every formation is the same. Proof: `formation-scan-golden-lib.spec.ts` runs without `GOLDEN_UPDATE` and passes (118 passed, 4.2 min, `--workers=1`); `formation-scan-golden.json` and `formation-form-golden.json` are not in the diff. `shownTrade.ts` is in `RULE_FILES`, so `scripts/features/rule-version-check.mjs` compares the golden files: no difference, no version needed (hooks/RULES.md §4 item 20).

## Proof (pair `goal` + `no-goal`, `--workers=1`, `--retries=0`)

| State | Result |
|---|---|
| `main` code (before) | 5 of 5 red (11 passed, 1 failed) |
| Trial: `clearShownMemo()` in the `no-goal` helper | 12 passed |
| Root fix | 5 of 5 green (12 passed) |
| Root fix, order `ended-trade-drop`, `goal`, `no-goal`, `target-side`, `record`, `valid-first` | 88 passed |


Guard test (`no-goal` file, 5 tests; `--workers=1`, `--retries=0`, 5 runs each): with the `shownTrade.ts` of `main` 5 of 5 red (1 failed, 4 passed); with the root fix 5 of 5 green (5 passed).
