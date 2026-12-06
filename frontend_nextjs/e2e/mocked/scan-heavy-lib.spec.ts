/**
 * SYS-22 (1206-A16): tests that wait for a heavy formation search run one at a time; all other tests run in parallel.
 * No browser: these tests read the spec files, the two lists in e2e/fixtures/scan-heavy.ts and playwright.config.ts.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import config from '../../playwright.config';
import { CHECKOUT_ROOT } from '../fixtures/env';
import { SCAN_HEAVY_GLOBS, SCAN_HEAVY_SPECS, SCAN_LIGHT_SPECS } from '../fixtures/scan-heavy';

const MOCKED = path.join(CHECKOUT_ROOT, 'frontend_nextjs/e2e/mocked');
/** A wait for the end of the formation search: `chartReady(page)` or `toHaveAttribute('data-scan-ms', /^\d+$/ …)`. */
const WAITS_FOR_SCAN = /chartReady\(|'data-scan-ms',\s*\/\^\\d\+\$\//;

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

  test('Die schweren Specs laufen im ersten Projekt mit einem Worker, alle anderen im parallelen Projekt', { tag: '@SYS-22' }, () => {
    const projects = config.projects ?? [];
    expect(projects.map((p) => p.name)).toEqual(['mocked-scan', 'mocked']);
    const [scan, rest] = projects;
    expect(scan.workers).toBe(1);
    expect(scan.testMatch).toEqual(SCAN_HEAVY_GLOBS);
    expect(rest.workers).toBeUndefined();
    expect(rest.testIgnore).toEqual(SCAN_HEAVY_GLOBS);
    expect(scan.testDir).toBe(rest.testDir);
  });
});
