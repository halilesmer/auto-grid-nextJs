---
date: 2026-12-03
author: Claude
type: fix
status: done
pr: []
features: []
areas: [hooks]
---

# Git hooks check the worktree that pushes, not the main checkout (1203-A1.2)

## Symptom
On 2026-12-03 the dev server in the main checkout wrote `.next/dev/types/validator.ts` only in part. After that, `tsc` failed in the pre-push check, and the pushes of all sessions stopped, also those from clean worktrees. A coordinator deleted the file with the approval of Halil.

## Root cause
`core.hooksPath` points to `hooks/` of the main checkout. `hooks/lib/checks.sh` computed `ROOT` from its own place (`BASH_SOURCE`), so `ROOT` was always the main checkout. `pre-push` did `cd "$ROOT"`, and `check_frontend` ran `tsc` and `eslint` there. Two results:
1. A push from a worktree did not check the pushed code for TypeScript and lint errors.
2. An unrelated error in the main checkout stopped every push.

## Change
- `lib/checks.sh` has two variables now: `HOOKS_DIR` (files of the hook) and `ROOT` (tree to check). `ROOT` still defaults to the checkout that holds the hook, so the Claude hooks do not change.
- New function `use_worktree_root` sets `ROOT` and `FRONTEND_DIR` to `git rev-parse --show-toplevel`. `pre-push` and `pre-commit` call it before `cd "$ROOT"`.
- A worktree without `node_modules` still gets the warning and skips `tsc`/`eslint`. The check does not use `node_modules` of the main checkout.
- `--no-verify` and `SKIP_HOOKS` are not changed.

## Evidence
`hooks/test_worktree_root.sh` builds a throwaway repository with worktrees and stub `tsc`/`eslint`. Before the fix: 4 red results (error in the worktree not found; unrelated error in the main checkout stopped a clean worktree; the same without `node_modules`). After the fix: all green.
