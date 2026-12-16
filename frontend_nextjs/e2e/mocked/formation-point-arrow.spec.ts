/**
 * Abstandspfeil der Formationen ohne D (1208-A3) auf der Seite /chart, auf echten Fixture-Reihen: Ring mit Namen und Notiz, Neigung, Hinweis am Ring,
 * Menü am Pfeil; das Abzeichen „oluşuyor“ lässt sich waagerecht ziehen (A3.5).
 * FRM-49 D-Pfeil vor dem D
 */
import type { Page } from '@playwright/test';
import { chartReady } from '../fixtures/chart-ready';
import { groupZones, makeZone } from '../fixtures/data';
import { seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { H4, loadPointCase, POINT_CASES, type PointCase } from '../fixtures/formation-point-arrow';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

async function open(page: Page, worker: MockWorker, c: PointCase) {
  const { fixture, closed, now } = loadPointCase(c);
  const eur = worker.state.symbols.find((x) => x.name === 'EURUSD')!;
  if (!worker.state.symbols.some((x) => x.name === fixture.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: fixture.symbol }];
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: fixture.symbol })]) };
  const rows = closed.map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  expect(last[0] + H4).toBeLessThanOrEqual(now);
  await seedFixtureTrend(page, trendOf(fixture.bars), true);
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=${c.form}&tf=H4`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await chartReady(page);
  await expect(page.getByTestId('formation-d-marker')).toBeVisible();
}

/** Waagerechter durch senkrechten Weg des gezeichneten Pfeils */
const slopeOf = (page: Page) =>
  page.getByTestId('formation-d-arrow-line').evaluate((el) => {
    const n = (name: string) => Number(el.getAttribute(name));
    return { ratio: Math.abs(n('data-x2') - n('data-x1')) / Math.abs(n('data-y2') - n('data-y1')), rise: Math.abs(n('data-y2') - n('data-y1')), head: n('data-head') };
  });

const CASES: { key: keyof typeof POINT_CASES; label: string; note: string | null; arrow: boolean; tip: RegExp }[] = [
  { key: 'f2618', label: 'K?', note: null, arrow: true, tip: /0,618 seviyesine/ },
  { key: 'lib', label: 'K?', note: null, arrow: true, tip: /giriş kenarına/ },
  { key: 'cdtRsi', label: 'H2?', note: null, arrow: true, tip: /H1 bölgesine/ },
  { key: 'cdtWait', label: 'H2?', note: msg('formation.dArrow.note.reversal'), arrow: false, tip: /dokundu/ },
  { key: 'obo', label: 'B?', note: msg('formation.dArrow.note.close'), arrow: true, tip: /boyun çizgisinin .+ Dokunmak yetmez/ },
  { key: 'tdf', label: 'B?', note: msg('formation.dArrow.note.close'), arrow: true, tip: /H1 bölgesinin .+ Dokunmak yetmez/ },
];

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('FRM-49 Abstandspfeil ohne D auf der Seite', () => {
  for (const k of CASES) {
    const c = POINT_CASES[k.key];
    test(`${c.name}: Ring „${k.label}“, Notiz, Pfeil und Hinweis am Ring`, { tag: '@FRM-49' }, async ({ page, worker }) => {
      await open(page, worker, c);
      await expect(page.getByTestId('formation-d-marker')).toHaveAttribute('data-label', k.label);
      if (k.note) await expect(page.getByTestId('formation-d-note')).toHaveText(k.note);
      else await expect(page.getByTestId('formation-d-note')).toHaveCount(0);
      await expect(page.getByTestId('formation-d-arrow-line')).toHaveCount(k.arrow ? 1 : 0);
      if (k.arrow) {
        const s = await slopeOf(page);
        // gerundete Pixel: bei einem sehr kurzen Pfeil trägt die Rundung mehr als die Toleranz
        if (s.rise >= 40) expect(Math.abs(s.ratio - 0.3)).toBeLessThan(0.03);
        expect(s.head).toBe(10);
        await expect(page.getByTestId('formation-d-arrow-pips')).toContainText('pip');
      }
      // kein zweiter Ring mit demselben Namen in der Zeichnung
      await expect(page.getByTestId('formation-overlay').getByText(k.label, { exact: true })).toHaveCount(0);
      await expect(page.getByTestId('formation-d-badge').and(page.locator('[data-selected="true"]'))).toContainText(msg('formation.verdict.forming'));
      await page.mouse.move(5, 5);
      await page.screenshot({ path: test.info().outputPath(`point-arrow-${k.key}.png`) });
      await page.getByTestId('ring-hit').hover();
      await expect(page.getByRole('tooltip')).toContainText(k.tip);
      await page.screenshot({ path: test.info().outputPath(`point-arrow-${k.key}-hover.png`) });
    });
  }

  test('Doppelklick auf den Pfeil öffnet dasselbe Menü „Abstandspfeil“', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await open(page, worker, POINT_CASES.lib);
    await page.getByTestId('distance-hit').dispatchEvent('dblclick', { clientX: 400, clientY: 300 });
    await expect(page.getByTestId('line-menu')).toContainText(msg('formation.entry.mark.distance'));
  });

  // 1216-A6: das Abzeichen der gewählten Formation steht in der Karte des Durum etiketi; die Karte lässt sich nach allen Seiten ziehen,
  // ihr Bağ geht zur Linie (nicht mehr eine Verbindung vom Abzeichen zum Ring); ein kurzer Ruck bleibt ein Klick
  test('Karte mit Abzeichen ziehen: nach allen Seiten, Bağ zur Linie; ein kurzer Ruck bleibt ein Klick', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await open(page, worker, POINT_CASES.f2618);
    const card = page.getByTestId('formation-d-tag-pill');
    const head = card.getByTestId('formation-d-badge');
    await expect(head).toHaveAttribute('data-selected', 'true');
    await expect(head).toContainText(msg('formation.verdict.forming'));
    const tag = page.getByTestId('formation-d-tag');
    const rect = card.locator('rect');
    const before = (await rect.boundingBox())!;
    const grab = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
    await expect(page.getByTestId('formation-d-badge-link')).toHaveCount(0);

    // unter der Schwelle (4 px): nichts bewegt sich
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x - 3, grab.y + 1);
    await page.mouse.up();
    await expect(tag).toHaveAttribute('data-shift', '0');
    const dy0 = Number(await tag.getAttribute('data-dy'));

    // weg von der Linie (Karte unten: nach unten, oben: nach oben) und nach links
    const away = (await tag.getAttribute('data-below')) === 'true' ? 1 : -1;
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x - 15, grab.y + away * 25, { steps: 5 });
    await page.mouse.up();
    // links hält der Bağ die Karte an der Linie: waagerecht höchstens bis zur Grenze, senkrecht frei
    expect(Number(await tag.getAttribute('data-shift'))).toBeLessThanOrEqual(0);
    expect(Math.abs(Number(await tag.getAttribute('data-dy')) - dy0 - away * 25)).toBeLessThanOrEqual(1);
    const after = (await rect.boundingBox())!;
    expect(after.y - before.y).toBeCloseTo(away * 25, 0);
    await expect(page.getByTestId('formation-d-tag-leader')).toHaveCount(1);
    // kein Fokusrahmen nach dem Ziehen mit der Maus
    await expect(card).not.toBeFocused();
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('point-arrow-badge-dragged.png') });
  });
});
