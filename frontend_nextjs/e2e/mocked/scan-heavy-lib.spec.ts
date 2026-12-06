/**
 * SYS-22 (1206-A16): tests that wait for a heavy formation search run one at a time; all other tests run in parallel.
 * No browser: these tests read the spec files, the two lists in e2e/fixtures/scan-heavy.ts and playwright.config.ts.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import config from '../../playwright.config';
import { CHECKOUT_ROOT } from '../fixtures/env';
import { SCAN_HEAVY_GLOBS, SCAN_HEAVY_SPECS, SCAN_LATE_GLOBS, SCAN_LATE_SPECS, SCAN_LIGHT_SPECS } from '../fixtures/scan-heavy';

const MOCKED = path.join(CHECKOUT_ROOT, 'frontend_nextjs/e2e/mocked');
/** A wait for the end of the formation search: `toHaveAttribute('data-scan-ms', /^\d+$/ …)`. `chartReady(page)` does not wait for it any more (1206-A16 C). */
const WAITS_FOR_SCAN = /'data-scan-ms',\s*\/\^\\d\+\$\//;

function specsThatWait(): string[] {
  return readdirSync(MOCKED)
    .filter((file) => file.endsWith('.spec.ts') && file !== 'scan-heavy-lib.spec.ts')
    .filter((file) => WAITS_FOR_SCAN.test(readFileSync(path.join(MOCKED, file), 'utf8')))
    .sort();
}

test.describe('SYS-22 Schwere Formationssuche nacheinander', () => {
  test('Jede Spec, die auf das Ende der Suche wartet, steht in genau einer Liste', { tag: '@SYS-22' }, () => {
    const listed = new Set([...SCAN_HEAVY_SPECS, ...SCAN_LIGHT_SPECS]);
    const missing = specsThatWait().filter((file) => !listed.has(file));
    expect(missing, 'Neue Spec wartet auf die Formationssuche: in SCAN_HEAVY_SPECS oder SCAN_LIGHT_SPECS eintragen (Messung im Journal)').toEqual([]);
    const both = SCAN_HEAVY_SPECS.filter((file) => SCAN_LIGHT_SPECS.includes(file));
    expect(both, 'in beiden Listen').toEqual([]);
    expect(listed.size, 'doppelte Einträge').toBe(SCAN_HEAVY_SPECS.length + SCAN_LIGHT_SPECS.length);
  });

  test('Jeder Listeneintrag ist eine vorhandene Spec, die noch auf die Suche wartet', { tag: '@SYS-22' }, () => {
    const waiting = new Set(specsThatWait());
    const stale = [...SCAN_HEAVY_SPECS, ...SCAN_LIGHT_SPECS].filter((file) => !existsSync(path.join(MOCKED, file)) || !waiting.has(file));
    expect(stale, 'Eintrag ohne Datei oder ohne Warten auf die Suche: aus der Liste nehmen').toEqual([]);
    expect(SCAN_HEAVY_SPECS.length).toBeGreaterThan(0);
  });

  test('Die späten Specs (schwere Suche ohne Warten) gibt es, und sie warten nicht auf die Suche', { tag: '@SYS-22' }, () => {
    const waiting = new Set(specsThatWait());
    const wrong = SCAN_LATE_SPECS.filter((file) => !existsSync(path.join(MOCKED, file)) || waiting.has(file));
    expect(wrong, 'ohne Datei, oder die Spec wartet auf die Suche: dann gehört sie in SCAN_HEAVY_SPECS oder SCAN_LIGHT_SPECS').toEqual([]);
    expect(new Set(SCAN_LATE_SPECS).size, 'doppelte Einträge').toBe(SCAN_LATE_SPECS.length);
  });

  test('Schwere Specs zuerst mit einem Worker, späte Specs zuletzt, alle anderen parallel dazwischen', { tag: '@SYS-22' }, () => {
    const projects = config.projects ?? [];
    expect(projects.map((p) => p.name)).toEqual(['mocked-scan', 'mocked', 'mocked-late']);
    const [scan, rest, late] = projects;
    expect(scan.workers).toBe(1);
    expect(scan.testMatch).toEqual(SCAN_HEAVY_GLOBS);
    expect(rest.workers).toBeUndefined();
    expect(rest.testIgnore).toEqual([...SCAN_HEAVY_GLOBS, ...SCAN_LATE_GLOBS]);
    expect(late.workers).toBeUndefined();
    expect(late.testMatch).toEqual(SCAN_LATE_GLOBS);
    expect(new Set(projects.map((p) => p.testDir)).size).toBe(1);
  });
});
