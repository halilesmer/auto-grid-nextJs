/**
 * UI-34 Formation eye (1215-A1): each formation button on /chart is an eye (adds the drawing to the chart or removes it) and a name
 * (selects only this formation and shows only it). Entry = the leftmost valid formation alone; none valid = empty chart;
 * the menu of the further candidates has an eye in each row.
 * gar-buy-h4-01 at 2025-11-17 12:00: Gartley valid, ABCD / Bat / Crab forming (ABCD stands left of Gartley in the row).
 * The same fixture at FORMING_NOW has no valid formation. abcd-double-h4-01 has a candidate in the menu (OBO).
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';

const load = (name: string) => named(`e2e/fixtures/formation/${name}.json`, parseFixture(JSON.parse(readFileSync(`e2e/fixtures/formation/${name}.json`, 'utf-8')))).bars;
const GAR = load('gar-buy-h4-01');
const DOUBLE = load('abcd-double-h4-01');
const VALID_NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const FORMING_NOW = 1761192000;
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&tf=H4`;

async function open(page: Page, worker: MockWorker, bars: typeof GAR, now: number, url = URL) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = bars.filter((b) => b.time + 14400 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedFixtureTrend(page, trendOf(bars), true);
  await page.goto(url);
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
}

const bar = (page: Page) => page.getByTestId('chart-topbar');
const eye = (page: Page, form: string) => bar(page).getByTestId(`formation-eye-${form}`);
const name = (page: Page, form: string) => bar(page).getByTestId(`formation-form-${form}`);
/** The formations with a full drawing on the chart: the `data-drawing` groups of the selected one, `data-added-drawing` of the added ones */
const added = (page: Page) => page.locator('[data-added-drawing]');
const selectedDrawings = (page: Page) => page.locator('[data-drawing]');

test.describe('UI-34 Formationsauge', () => {
  test('Einstieg: die linkeste gültige Formation ist gewählt und allein im Chart', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW);
    // ABCD is forming and stands left of Gartley, but only a valid formation counts
    await expect(name(page, 'ABCD')).toHaveAttribute('aria-pressed', 'false');
    await expect(name(page, 'GAR')).toHaveAttribute('aria-pressed', 'true');
    await expect(eye(page, 'GAR')).toHaveAttribute('aria-pressed', 'true');
    await expect(eye(page, 'ABCD')).toHaveAttribute('aria-pressed', 'false');
    expect(await selectedDrawings(page).count()).toBeGreaterThan(0);
    await expect(added(page)).toHaveCount(0);
    // No check mark on a valid formation: the name button has no icon, the green badge says the state
    await expect(name(page, 'GAR').locator('svg')).toHaveCount(0);
    // The underline: selected = 2 px
    expect(await page.getByTestId('formation-underline-GAR').evaluate((e) => e.getBoundingClientRect().height)).toBe(2);
    expect(await page.getByTestId('formation-underline-ABCD').evaluate((e) => e.getBoundingClientRect().height)).toBe(1);
  });

  test('Auge fügt hinzu, Auswahl und Karte bleiben; Name zeigt nur diese Formation', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW);
    await eye(page, 'CRB').click();
    await expect(eye(page, 'CRB')).toHaveAttribute('aria-pressed', 'true');
    await expect(added(page)).toHaveCount(1);
    await expect(name(page, 'GAR')).toHaveAttribute('aria-pressed', 'true'); // the selection stays
    expect(await selectedDrawings(page).count()).toBeGreaterThan(0);
    // the added underline is 2 px and grey, the hidden one is 1 px
    expect(await page.getByTestId('formation-underline-CRB').evaluate((e) => e.getBoundingClientRect().height)).toBe(2);
    await expect(page).not.toHaveURL(/form=/);

    // the eye again takes it out
    await eye(page, 'CRB').click();
    await expect(added(page)).toHaveCount(0);

    // a name shows only this formation: the added ones and the old selection leave
    await eye(page, 'BAT').click();
    await expect(added(page)).toHaveCount(1);
    await name(page, 'CRB').click();
    await expect(page).toHaveURL(/form=CRB/);
    await expect(name(page, 'CRB')).toHaveAttribute('aria-pressed', 'true');
    await expect(added(page)).toHaveCount(0);
    await expect(eye(page, 'BAT')).toHaveAttribute('aria-pressed', 'false');
    await expect(eye(page, 'GAR')).toHaveAttribute('aria-pressed', 'false');
    await expect(eye(page, 'CRB')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Auge der gewählten Formation: nur die Zeichnung geht, Hinzugefügte bleiben', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW);
    await eye(page, 'CRB').click();
    await eye(page, 'GAR').click();
    await expect(page).toHaveURL(/hide=1/);
    await expect(selectedDrawings(page)).toHaveCount(0);
    await expect(added(page)).toHaveCount(1); // Crab stays on the chart
    await expect(page.getByTestId('formation-overlay')).toBeVisible();
    await expect(page.getByTestId('formation-legend')).toHaveCount(0);
    await expect(name(page, 'GAR')).toHaveAttribute('aria-pressed', 'true'); // selection and card stay
    // a click on the name of the selected formation: "only this" shows it again and removes the added one
    await name(page, 'GAR').click();
    await expect(page).not.toHaveURL(/hide=1/);
    await expect(added(page)).toHaveCount(0);
    expect(await selectedDrawings(page).count()).toBeGreaterThan(0);
  });

  test('keine gültige Formation: keine gewählt, Chart leer, Karte sagt es; Auge fügt trotzdem hinzu', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, FORMING_NOW);
    await expect(bar(page).locator('button[data-testid^="formation-form-"][aria-pressed="true"]')).toHaveCount(0);
    await expect(selectedDrawings(page)).toHaveCount(0);
    await expect(added(page)).toHaveCount(0);
    await expect(page.getByTestId('conditions-none-valid')).toBeVisible();
    await eye(page, 'ABCD').click();
    await expect(added(page)).toHaveCount(1);
    await expect(bar(page).locator('button[data-testid^="formation-form-"][aria-pressed="true"]')).toHaveCount(0);
  });

  test('Menü: das Auge fügt hinzu und lässt das Menü offen, der Name wählt nur diese und schließt', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, DOUBLE, DOUBLE[DOUBLE.length - 1].time + 14400);
    await page.getByTestId('formation-forms-more').click();
    await page.getByTestId('formation-more-eye-OBO').click();
    await expect(page.getByTestId('formation-more-OBO')).toBeVisible(); // the menu stays open
    await expect(page.getByTestId('formation-more-eye-OBO')).toHaveAttribute('aria-pressed', 'true');
    await expect(added(page)).toHaveCount(1);
    await expect(page.getByTestId('formation-more-eyes')).toHaveText('1');
    await page.getByTestId('formation-more-OBO').click();
    await expect(page).toHaveURL(/form=OBO/);
    await expect(page.getByTestId('formation-more-OBO')).toHaveCount(0); // the menu closed
    await expect(name(page, 'OBO')).toHaveAttribute('aria-pressed', 'true');
    await expect(added(page)).toHaveCount(0);
  });

  test('Produktwechsel: form und hide fallen weg, die linkeste gültige Formation ist wieder gewählt (1215-A1.1)', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW, `${URL}&form=CRB&hide=1`);
    await expect(name(page, 'CRB')).toHaveAttribute('data-hidden', '');
    const symbol = page.getByTestId('formation-symbol').getByRole('combobox');
    await symbol.fill('gold');
    await page.getByRole('option', { name: /XAUUSD/ }).click();
    await expect(page).toHaveURL(/symbol=XAUUSD/);
    await expect(page).not.toHaveURL(/form=/);
    await expect(page).not.toHaveURL(/hide=/);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    // The trend of the user belongs to EURUSD: the new product has no formation, so nothing from the old product stays selected or hidden
    await expect(bar(page).locator('[data-hidden]')).toHaveCount(0);
    await expect(bar(page).locator('button[data-testid^="formation-form-"][aria-pressed="true"]')).toHaveCount(0);
    await symbol.fill('eur');
    await page.getByRole('option', { name: /EURUSD/ }).click();
    await expect(page).toHaveURL(/symbol=EURUSD/);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    // back on the first product the entry rule picks the leftmost valid formation again, not the old CRB
    await expect(name(page, 'GAR')).toHaveAttribute('aria-pressed', 'true');
    await expect(name(page, 'CRB')).toHaveAttribute('aria-pressed', 'false');
    expect(await selectedDrawings(page).count()).toBeGreaterThan(0);
  });

  test('D-Abzeichen einer hinzugefügten Formation wählt sie, die bisherige bleibt im Chart (1215-A1.8)', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW);
    await eye(page, 'CRB').click();
    await expect(added(page)).toHaveCount(1);
    const badge = page.locator('[data-testid="formation-d-badge"][data-selected="false"]').first();
    await expect(badge).toBeVisible();
    await badge.click();
    await expect(name(page, 'CRB')).toHaveAttribute('aria-pressed', 'true');
    await expect(name(page, 'GAR')).toHaveAttribute('aria-pressed', 'false');
    await expect(eye(page, 'GAR')).toHaveAttribute('aria-pressed', 'true'); // the old selection stays on the chart as an added one
    await expect(added(page)).toHaveCount(1);
    expect(await selectedDrawings(page).count()).toBeGreaterThan(0);
  });

  // 1216-A6.4: das Abzeichen einer hinzugefügten Formation (kein Giriş-Schild, keine Karte) bleibt einzeln und lässt sich nach allen Seiten ziehen; eine gestrichelte Linie führt zum Ring
  test('Abzeichen einer hinzugefügten Formation: nach allen Seiten ziehen, gestrichelte Linie zum Ring (1216-A6.4)', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW);
    await eye(page, 'CRB').click();
    await expect(added(page)).toHaveCount(1);
    const badge = page.locator('[data-testid="formation-d-badge"][data-selected="false"]').first();
    await expect(badge).toBeVisible();
    const rect = badge.locator('rect').first();
    const before = (await rect.boundingBox())!;
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 - 70, before.y + before.height / 2 + 45, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => Number(await badge.getAttribute('data-shift'))).toBe(-70);
    await expect(badge).toHaveAttribute('data-dy', '45');
    const after = (await rect.boundingBox())!;
    expect(after.x).toBeCloseTo(before.x - 70, 0);
    expect(after.y).toBeCloseTo(before.y + 45, 0);
    await expect(page.getByTestId('formation-d-badge-link')).toHaveCount(1);
    await expect(badge).not.toBeFocused();
  });

  test('Zeiteinheitwechsel setzt die hinzugefügten zurück, auch beim Zurückkehren (1215-A1.9)', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW);
    await eye(page, 'CRB').click();
    await expect(eye(page, 'CRB')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('radio', { name: /^H1/ }).click();
    await expect(page).toHaveURL(/tf=H1/);
    await page.getByRole('radio', { name: /^H4/ }).click();
    await expect(page).not.toHaveURL(/tf=H1/); // H4 is the default and leaves the address
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(eye(page, 'CRB')).toHaveAttribute('aria-pressed', 'false');
    await expect(added(page)).toHaveCount(0);
  });

  test('Zahl-Abzeichen trägt die Zustandsfarbe: gültig grün, im Aufbau Bernstein (1215-A1)', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW);
    const badge = (form: string) => name(page, form).getByTestId('hit-badge');
    await expect(badge('GAR')).toHaveAttribute('data-tone', 'success');
    await expect(badge('GAR')).toHaveClass(/text-success/);
    // ABCD, Bat and Crab are forming here
    for (const form of ['ABCD', 'BAT', 'CRB']) {
      await expect(badge(form), form).toHaveAttribute('data-tone', 'warning');
      await expect(badge(form), form).toHaveClass(/text-warning/);
      await expect(badge(form), form).not.toHaveClass(/text-success/);
    }
  });

  test('Link mit form und hide behält die Formation, ausgeblendet', { tag: '@UI-34' }, async ({ page, worker }) => {
    await open(page, worker, GAR, VALID_NOW, `${URL}&form=CRB&hide=1`);
    await expect(name(page, 'CRB')).toHaveAttribute('aria-pressed', 'true');
    await expect(name(page, 'CRB')).toHaveAttribute('data-hidden', '');
    await expect(eye(page, 'CRB')).toHaveAttribute('aria-pressed', 'false');
  });
});
