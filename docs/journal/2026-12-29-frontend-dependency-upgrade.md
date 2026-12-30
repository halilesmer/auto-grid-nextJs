---
date: 2026-12-29
author: Claude
type: fix
status: done
areas: [frontend]
---

# Frontend dependency upgrade: all `npm audit` findings closed

## Request

Software audit 1227-A3: close the known vulnerabilities in `frontend_nextjs` without a major version change.

## Audit results

| | critical | high | moderate | total |
|---|---|---|---|---|
| Before (`origin/main`, `npm audit`) | 4 | 7 | 8 | 19 |
| After | 0 | 0 | 0 | 0 |

Before:

- critical: `next` (16.0.0 – 16.4.4), `concurrently` (10.0.0 – 10.0.5), `shell-quote`, `cross-spawn`
- high: `axios`, `follow-redirects`, `brace-expansion`, `js-yaml`, `sharp`, `source-map-js`, `zod`
- moderate: `minimatch`, `semver`, `typescript-eslint` and five `@typescript-eslint/*` packages

After: `found 0 vulnerabilities`.

## Exposure of this application

- The critical `next/og` defect and the `use cache`, Draft Mode and image optimization defects did not affect the deployed site. The application does not use `next/og`, `ImageResponse`, `use cache`, `draftMode`, `next/image`, Server Actions code or middleware (`git grep` in `src` and `next.config.ts`).
- `concurrently` (and `shell-quote`) runs only in the `npm run dev` script.
- `axios` runs in the browser. This work did not examine each axios advisory for the browser use.
- The other packages are build, lint or tool packages.

## Versions

| Package | Before | After |
|---|---|---|
| `next`, `eslint-config-next` | 16.3.3 | 16.5.3 |
| `axios` | 1.19.0 | 1.23.0 |
| `concurrently` (dev) | 10.0.5 | 10.1.0 |
| `sharp` (transitive) | 0.35.3 | 0.35.6 |
| `zod` (transitive) | 4.4.3 | 4.6.7 |
| `typescript-eslint` (transitive) | 8.68.0 | 8.79.0 |
| `follow-redirects` (transitive) | 1.16.0 | 1.16.3 |

- No direct package has a major change. Some transitive packages have a new major version, because the new parent version requires it: `minimatch` (below `typescript-eslint`, 10 to 11), `chalk`, `supports-color` and `string-width` (below `concurrently`).
- No `overrides`, no `npm audit fix --force`.
- `npm audit fix` also raised some packages that had no finding (`ansi-regex`, `fastq`, `yargs-parser`, `get-east-asian-width`, `ts-api-utils`, `ignore`). Their lock file entries are back to the old versions. `npm ci` and `npm ls --all` accept the result.

## Behavior change in Next.js 16.5: `next dev` writes into `AGENTS.md`

Measured with `next dev` 16.5.3 on a separate port:

1. A new default, `experimental.agentUpgrade: 'security'`, added a block "Next.js upgrade reminders" to `frontend_nextjs/AGENTS.md`.
2. The existing managed block changed its heading from `#` to `##`.

A tracked change in the main checkout stops the automatic update of the main checkout (launchd job). Thus:

- `next.config.ts` has `experimental.agentUpgrade: false`. The dev server log shows `⨯ agentUpgrade`.
- The new heading is in this commit. The second start of `next dev` wrote nothing.

Do not rely on a Next.js reminder for new vulnerabilities. Run `npm audit`.

## Main checkout

`~/grid-dev-panel/main-sync.sh` runs `npm ci` and restarts the frontend agent when `package-lock.json` changes. A manual step is not necessary.

## Verification

| Check | Result (2026-12-30) |
|---|---|
| `npm ci`, `npm ls --all`, `npm audit` | pass, `found 0 vulnerabilities` |
| `npm run lint` | 0 errors, 11 warnings |
| `npx tsc --noEmit` | pass |
| `npm run build` | `Compiled successfully` |
| `scripts/features/precheck.sh` | `PRECHECK OK`, e2e 7266 passed, 0 failed, 0 flaky (waited 9143 s for the heavy lock) |
| `next dev` on a separate port, `/api/vps/status` | loopback: reaches the route (404 `disabled`). LAN address, also with a forged `X-Forwarded-For`: 403 `localOnly` |
| Same server, `/formasyon?symbol=EURUSD` | 307 to `/chart?symbol=EURUSD` |

## Not verified

- The formation and backtest Web Workers in `next dev` 16.5.3. The e2e tests run them in the production build only.
- The first automatic update of the main checkout after the merge. The old `next dev` can restart between the pull and the stop of the agent (because `next.config.ts` changes) and write the old heading back into `AGENTS.md`. The time window is very short. If the automatic update later logs "izlenen dosyalarda değişiklik var", examine `frontend_nextjs/AGENTS.md`.
