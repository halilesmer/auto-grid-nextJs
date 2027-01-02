/**
 * Spec files whose tests wait for a heavy formation search (SYS-22, decision 1206-A16).
 *
 * These tests open a page whose formation search takes 3–7 s on a CI runner (2 cores) and then wait for the end of the
 * search (`data-scan-ms`) with the `expect` timeout of 7 s. `chartReady` does not wait for it any more (1206-A16 C). When two of these
 * searches run at the same time on one runner, each search gets slower and the wait times out. playwright.config.ts
 * runs these files in their own project `mocked-scan` with one worker; all other tests run in parallel as before.
 * Files whose page also runs a heavy search, but which do not wait for it, go last (project `mocked-late`), so that
 * their search does not share the CPU with the serial chain at the start of shard 1.
 *
 * Selection and measurement: docs/journal/2026-12-06-heavy-scan-tests-serial.md.
 * A new spec file that waits for a finished search goes into one of the two lists; e2e/mocked/scan-heavy-lib.spec.ts
 * fails until it is in one.
 */

/**
 * The search of the page is heavy: one at a time. Longest search per file, measured with the TDF branch: 2.3–5.8 s on the
 * Mac with 4 workers, 3.5–7.4 s on the CI runner (PR 763).
 */
export const SCAN_HEAVY_SPECS: readonly string[] = [
  'chart-card-scan.spec.ts',
  'chart-dock-formation.spec.ts',
  'chart-price-scale.spec.ts', // waits since 1208-A3 (formation price on the axis); search 1.0 s on the Mac, one worker
  'chart-scan-scale-tool.spec.ts',
  'chart-tool-over-formation-line.spec.ts',
  'chart-topbar.spec.ts',
  'chart-trend-menu.spec.ts',
  'chart-view-like-tradingview.spec.ts',
  'formation-ask.spec.ts',
  'tooltips.spec.ts',
];

/** These files also wait for a finished search, but the search of their page is short (same measurement: 0.6 s or less). */
export const SCAN_LIGHT_SPECS: readonly string[] = [
  'formation-2618-goal.spec.ts', // 1218-A6: one H4 fixture, one UI test
  'formation-lib-goal.spec.ts', // 1222-A3: one H4 fixture per test, two tests
  'formation-lines-picker.spec.ts', // FRM-97: one H4 fixture, same page as formation-line-menu
  'formation-arrow-ends.spec.ts', // 1224-A20: one H4 fixture per test, 0.06–0.11 s on the Mac, one worker (2026-12-25)
  'chart-formation-strip.spec.ts', // 1216-A12: one H4 fixture, one UI test
  'chart-formation-eye.spec.ts', // 1215-A1: small fixtures, one per test
  'chart-formation-more.spec.ts',
  'chart-phone-menus.spec.ts', // 1224-A18.2: one test waits, one H4 fixture, 0.1 s on the Mac, one worker (2026-12-25)
  'chart-formation-toggle.spec.ts',
  'chart-phone-touch.spec.ts', // 1224-A18.3: small H4 fixtures; the tests on formation lines wait for the page search
  'chart-header.spec.ts',
  'chart-one-chart.spec.ts',
  'chart-running-candle-gap.spec.ts', // 0.7–0.9 s on the Mac, one worker (2026-12-07, 1207-C1)
  'formation-d-arrow.spec.ts',
  'formation-rules-extended.spec.ts', // 1208-A8 P6: small hand-built series
  'formation-rules-help.spec.ts', // 1208-A7 E1: one small fixture per test
  'formation-rules-perfect.spec.ts', // 1208-A8 P5: small hand-built series and two small fixtures
  'formation-rules-shortcut.spec.ts', // 1208-A8 P4: one small fixture per formation
  'formation-rules-settings.spec.ts', // one test waits for the page search of one H4 fixture (1208-A8 P3)
  'formation-entered.spec.ts', // FRM-77: one small H4 fixture per test
  'formation-entered-chart.spec.ts', // FRM-78: the same fixture; each test waits for the page search
  'formation-entered-mt5.spec.ts', // FRM-79: the same fixture; each test waits for the page search
  'formation-entry-ui.spec.ts',
  'formation-harmonic-trade-ui.spec.ts',
  'formation-history-ui.spec.ts',
  'formation-alarm-rail.spec.ts', // UI-45: one H4 fixture per test, the same page as formation-line-menu
  'formation-line-menu.spec.ts',
  'formation-obo-trade-ui.spec.ts',
  'formation-page.spec.ts',
  'formation-past.spec.ts',
  'formation-point-arrow.spec.ts',
  'formation-rules-storage.spec.ts',
  'formation-obo-goal.spec.ts', // 1214-A2.7.1: one H4 fixture per test, four tests (2026-12-16)
  'formation-tdf-goal.spec.ts', // 1213-A1.3: one H4 fixture per test, 0.1 s on the Mac, one worker (2026-12-14)
  'formation-trade-blocked-ui.spec.ts', // 1214-A2.5.2: one H4 fixture per test, four tests, 2.6–3.2 s each on the Mac, one worker (2026-12-17)
  'formation-trade.spec.ts',
];

/**
 * The page runs a heavy search, but no test of the file waits for it (same measurements: 2.2–8.6 s; `analysis-trend`
 * came from the second run). These run in parallel, but last: in CI they move from shard 1 to shard 4. A file that is
 * not in this list only runs earlier.
 */
export const SCAN_LATE_SPECS: readonly string[] = [
  'analysis-chart.spec.ts',
  'analysis-trend.spec.ts',
  'chart-dock-s5.spec.ts',
  'chart-drawing-menu.spec.ts',
  'chart-fib-hit.spec.ts',
  'chart-fib-settings.spec.ts',
  'chart-fib-text-opacity.spec.ts',
  'chart-fib-unsaved.spec.ts',
  'chart-floating-bar-templates.spec.ts',
  'chart-floating-bar.spec.ts',
  'chart-hover.spec.ts',
  'chart-indicator-dialog.spec.ts',
  'chart-indicator-menu.spec.ts',
  'chart-latest-bar.spec.ts',
  'chart-layers-menu.spec.ts',
  'chart-magnet.spec.ts',
  'chart-older-heavy.spec.ts',
  'chart-page.spec.ts',
  'chart-toolbar-groups.spec.ts',
  'chart-toolbar.spec.ts',
  'chart-workspace.spec.ts',
  'formation-alarm-matrix.spec.ts',
  'formation-alarm-switch.spec.ts',
  'settings-chart-prefs.spec.ts',
  'system.spec.ts',
  'trend-templates.spec.ts',
];

const globs = (files: readonly string[]) => files.map((file) => `**/${file}`);
/** Glob patterns for `testMatch` / `testIgnore` in playwright.config.ts. */
export const SCAN_HEAVY_GLOBS = globs(SCAN_HEAVY_SPECS);
export const SCAN_LATE_GLOBS = globs(SCAN_LATE_SPECS);
