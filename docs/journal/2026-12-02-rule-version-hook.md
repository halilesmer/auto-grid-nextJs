---
date: 2026-12-02
author: Claude
type: feature
status: done
pr: []
features: [SYS-19]
areas: [frontend, hooks, ci]
---

# Rule version per formation and a push check (1202-A3, PR 2)

## Request
Halil, 2026-12-02 (1202-A3.6.3): the formation history stores each trade with the rule version that found it. When the detection of one formation changes, only the records of that formation are checked again. A hook must stop a push that forgets to raise the version. He approved the rule file change (`hooks/RULES.md`, "Her ikisini de yap", 1202-A3.6.3.1) and the escape line (1202-A3.21, "devam").

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/ruleVersion.ts` | `RULE_VERSION` (all 1) and `RULE_FILES` per formation: the runtime import closure of each analyzer (`<form>Checks.ts`), type-only imports left out. CYP and LIB contain GAR, BAT (and CYP) because they import them. |
| `e2e/mocked/formation-rule-files-lib.spec.ts` | Computes the same closure and fails when an imported file is in no list of its formation (`@SYS-19`). |
| `scripts/features/rule-version-check.mjs` | Reads `ruleVersion.ts` as text. Changed files (merge-base with `origin/main` to head) select the formations. Exit 1 when `RULE_VERSION` is not higher than on `origin/main`. |
| `hooks/pre-push`, `hooks/lib/checks.sh` | `check_rule_versions` runs the script for each pushed commit. |
| `.github/workflows/tests.yml` | Same script in job `catalog`, with full history (`fetch-depth: 0`). |
| `scripts/features/test_rule_version_check.sh`, `worker_python/tests/unit/test_rule_version_check.py` | Shell test in a throw-away git repository, run by pytest. |
| `hooks/RULES.md` §4 item 20, `SYS-19` | Rule and catalog entry. |

## Why
- Escape line `Rule-Version: unchanged <FORM> — <reason>`: without it, each refactor of a shared file would raise five versions and force a re-scan. It only counts when the golden hashes of that formation are unchanged. Golden key prefixes `abcd`, `gar`, `bat`, `but`, `crb`, `cyp`, `cdt`, `lib`, `obo`, `tdf`, `f2618` map to one formation; `sig`, `frz`, `trd`, `fib`, `page` count for all; `enc`, `kei`, `t618` are not in the scan and are ignored.
- `ruleVersion.ts` is in no list. This PR adds it under `lib/formation/`, and the check passes on it (tested).
- `scan.ts` is in every list although no analyzer imports it. It decides which results an analyzer gets (`ANALYZERS`: CYP and LIB get GAR, BAT and CYP) and holds the summary functions of Favoriler. A change there that does not alter behavior passes with the escape line, because the golden hashes stay equal. The lib test requires the file in every list (Halil's coordinator, 2026-12-02).

## Verification
- `rule-version-check` shell test: 9 cases (file changed and version same: 1; version raised: 0; escape line and golden same: 0; escape line and golden changed: 1; only `ruleVersion.ts` changed: 0).
- Lib spec: 14 passed.
