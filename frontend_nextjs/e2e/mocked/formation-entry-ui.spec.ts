/**
 * Giriş çizgisi ve D oku (D oku 1201-A1) auf der Seite /chart: Vorgaben, Menü je Marke, Ayar bloğu, Speicherung, „Varsayılana dön“.
 * Echte Butterfly-Kerzen (but-buy-h4-02, D wartet) aus dem Mock-Worker.
 * FRM-49 D-Pfeil vor dem D
 */
import { confirmReset } from '../fixtures/reset';
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { noPriceClock } from '../fixtures/no-price-clock';
import { chartInteractive, chartReady } from '../fixtures/chart-ready';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';

const H4 = 14400;
const NOW = Date.parse('2025-11-19T04:00:00Z') / 1000;
const fixture = named('e2e/fixtures/formation/but-buy-h4-02.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/but-buy-h4-02.json', 'utf-8'))));

async function openPage(page: Page, worker: MockWorker, c: { fixture: typeof fixture; now: number; form: string } = { fixture, now: NOW, form: 'BUT' }) {
  const { fixture, now: NOW, form } = c;
  const eur = worker.state.symbols.find((x) => x.name === 'EURUSD')!;
  if (!worker.state.symbols.some((x) => x.name === fixture.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: fixture.symbol }];
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: fixture.symbol })]) };
  const rows = fixture.bars.filter((b) => b.time + H4 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, last[4], last[4], last[4], last[4]]] };
  await seedFixtureTrend(page, trendOf(fixture.bars), true);
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=${form}&tf=H4`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.getByTestId('formation-d-arrow')).toBeVisible();
  await chartInteractive(page);
}

/**
 * Erst neu laden, wenn der Worker die Einstellung hat: `formation_style` geht als PUT hinaus, ein Neuladen direkt nach dem Klick bricht ihn ab und
 * der alte Stand des Workers gewinnt.
 */
async function reloadKeepingStorage(page: Page, worker: MockWorker, saved: Record<string, unknown>) {
  await expect.poll(() => (worker.userPrefs.admin?.formation_style as { entry?: unknown } | undefined)?.entry).toMatchObject(saved);
  await reloadWithStorage(page);
}

async function reloadWithStorage(page: Page) {
  const saved = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
  await page.addInitScript((json) => { for (const [k, v] of Object.entries(JSON.parse(json) as Record<string, string>)) localStorage.setItem(k, v); }, saved);
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.getByTestId('formation-d-arrow')).toBeVisible();
  await chartInteractive(page);
}

/** Klickpunkt auf einer Treffer-Linie, an dem sie obenauf liegt */
async function pointOn(hit: Locator) {
  return hit.evaluate((el) => {
    const line = el as unknown as SVGLineElement, m = line.getScreenCTM()!;
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((a) => Number(line.getAttribute(a)));
    let fallback: { x: number; y: number } | null = null;
    for (const t of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9]) {
      const p = new DOMPoint(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t).matrixTransform(m);
      fallback ??= { x: p.x, y: p.y };
      if (document.elementFromPoint(p.x, p.y) === el) return { x: p.x, y: p.y };
    }
    return fallback!;
  });
}
async function dbl(page: Page, hit: Locator) {
  const p = await pointOn(hit);
  await page.mouse.dblclick(p.x, p.y);
}

const level = (page: Page) => page.getByTestId('formation-d-level');
const tag = (page: Page) => page.getByTestId('formation-d-tag');
const menu = (page: Page) => page.getByTestId('line-menu');

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('FRM-49 Giriş çizgisi ve D oku auf der Seite', () => {
  test('Vorgabe: Giriş çizgisi mit Quelle, Statusschild statt Kasten, grauer Pfeil mit Pips', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await expect(level(page)).toContainText('Giriş · D = XA 1,272');
    await expect(tag(page)).toHaveAttribute('data-main', '▲ AL girişi');
    await expect(tag(page)).toHaveAttribute('data-sub', /^bekliyor · \d+,\d pip$/);
    await expect(page.getByTestId('formation-d-pill')).toHaveCount(0);
    await expect(page.getByTestId('formation-d-arrow-line')).toHaveAttribute('data-color', 'var(--muted-foreground)');
    await expect(page.getByTestId('formation-d-arrow-pips')).toContainText(/^\d+,\d pip$/);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('entry-default.png') });
  });

  // 1216-A6: Karte aus Kopfzeile (Abzeichen der Formation) und Richtungszeile, auf der Seite des D (Kauf: unter der Linie), 10 px Abstand, gestrichelter Bağ
  // mit Punkt; nach allen Seiten ziehen und mit ← → ↑ ↓ schieben; sie deckt die Linie nie ab; „Etiketi yerine al“ bringt sie zurück.
  test('Karte: Kopfzeile + Richtungszeile unter der Linie (Kauf), 2B ziehen und Pfeiltasten, springt über die Linie, „Etiketi yerine al“', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await chartReady(page);
    const pill = page.getByTestId('formation-d-tag-pill');
    const leader = page.getByTestId('formation-d-tag-leader');
    const rect = pill.locator('rect');
    await expect(tag(page)).toHaveAttribute('data-shift', '0');
    await expect(tag(page)).toHaveAttribute('data-below', 'true');
    await expect(leader).toHaveCount(1);
    // Kopfzeile: das Abzeichen der gewählten Formation steht in der Karte, ein eigenes gibt es nicht
    await expect(page.getByTestId('formation-d-badge')).toHaveCount(1);
    await expect(pill.getByTestId('formation-d-badge')).toContainText(msg('formation.verdict.forming'));
    // Maße aus den SVG-Attributen: der Rahmen (1,3 px) zählt nicht mit; 21 + 1 + 24 px
    expect(Number(await rect.getAttribute('height'))).toBe(46);
    const pane = (await page.getByTestId('formation-d-badges').boundingBox())!;
    const box = (await rect.boundingBox())!;
    expect(pane.x + pane.width - (box.x + box.width)).toBeGreaterThan(40);
    // die Karte endet mit der Schrift: rechts der längsten Zeile bleiben höchstens 10 px (+ Rundung)
    const rightEdge = await pill.evaluate((g) => {
      const r = g.querySelector('rect')!.getBoundingClientRect();
      const texts = [...g.querySelectorAll('text')].map((t) => t.getBoundingClientRect().right);
      return r.right - Math.max(...texts);
    });
    expect(rightEdge).toBeGreaterThan(8);
    expect(rightEdge).toBeLessThan(13.5);
    // Abstand zur Linie: Oberkante der Karte − Linie = 10 (Kauf: darunter); über der Karte steht kein anderer Text
    const lineY = Number(await leader.getAttribute('data-y'));
    const top = async () => Number(await rect.getAttribute('y'));
    const gapBelow = async () => (await top()) - lineY;
    const gapAbove = async () => lineY - ((await top()) + 46);
    expect(Math.abs((await gapBelow()) - 10)).toBeLessThan(0.6);
    const covered = () => page.getByTestId('formation-d-badges').evaluate((svg) => {
      const p = svg.querySelector('[data-testid="formation-d-tag-pill"] rect')!.getBoundingClientRect();
      return [...svg.querySelectorAll('text')].filter((t) => !t.closest('[data-testid="formation-d-tag"]')).filter((t) => {
        const b = t.getBoundingClientRect();
        return b.width > 0 && b.left < p.right && p.left < b.right && b.top < p.bottom && p.top < b.bottom;
      }).map((t) => t.textContent);
    });
    expect(await covered()).toEqual([]);
    // Der Bağ geht senkrecht von der Oberkante der Karte zur Linie, im geraden Teil der Karte
    const bag = async () => {
      const lx = Number(await leader.getAttribute('data-x'));
      const x = Number(await rect.getAttribute('x'));
      const w = Number(await rect.getAttribute('width'));
      expect(lx).toBeGreaterThanOrEqual(Math.floor(x + 12));
      expect(lx).toBeLessThanOrEqual(Math.ceil(x + w - 12));
      expect(Number(await leader.getAttribute('data-y'))).toBe(lineY);
    };
    await bag();
    // An der Vorgabestelle ist „Etiketi yerine al“ nicht wählbar, und der Hinweis nennt den Grund
    await tag(page).locator('foreignObject').dispatchEvent('dblclick', { clientX: 400, clientY: 300 });
    const restore = menu(page).getByRole('menuitem', { name: msg('formation.tag.restore'), exact: true });
    await expect(restore).toBeDisabled();
    await menu(page).locator('[data-tooltip-trigger]').filter({ hasText: msg('formation.tag.restore') }).hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('formation.tag.restore.disabled.hint'));
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    // Tasten: ← → ↑ ↓ 10 px, mit Umschalt 40 px
    await pill.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(tag(page)).toHaveAttribute('data-shift', '-10');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(tag(page)).toHaveAttribute('data-shift', '-50');
    await page.keyboard.press('ArrowRight');
    await expect(tag(page)).toHaveAttribute('data-shift', '-40');
    await page.keyboard.press('ArrowDown');
    expect(Math.abs((await gapBelow()) - 20)).toBeLessThan(0.6);
    await page.keyboard.press('ArrowUp');
    expect(Math.abs((await gapBelow()) - 10)).toBeLessThan(0.6);
    // ↑ aus 10 px Abstand: die Karte springt über die Linie, 10 px darüber; ↓ springt zurück
    await page.keyboard.press('ArrowUp');
    await expect(tag(page)).toHaveAttribute('data-below', 'false');
    expect(Math.abs((await gapAbove()) - 10)).toBeLessThan(0.6);
    await page.keyboard.press('Shift+ArrowUp');
    expect(Math.abs((await gapAbove()) - 50)).toBeLessThan(0.6);
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(tag(page)).toHaveAttribute('data-below', 'true');
    expect(Math.abs((await gapBelow()) - 10)).toBeLessThan(0.6);
    await bag();
    // ziehen nach allen Seiten: 30 px nach links und 20 px nach unten (darunter ist wenig Platz im Pane)
    const drag = async (dx: number, dy: number) => {
      const b = (await rect.boundingBox())!;
      const grab = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + dx, grab.y + dy, { steps: 6 });
      await page.mouse.up();
    };
    const y0 = await top();
    await drag(-30, 20);
    // links hält der Bağ die Karte an der Linie: weiter als −40, höchstens −70
    await expect.poll(async () => Number(await tag(page).getAttribute('data-shift'))).toBeLessThan(-41);
    expect(await top()).toBeCloseTo(y0 + 20, 0);
    expect(await covered()).toEqual([]);
    await bag();
    // auf die Linie gezogen: die Mitte liegt darüber → die Karte steht 10 px über der Linie, nie auf ihr
    await drag(0, -(20 + 10 + 46 / 2 + 3));
    await expect(tag(page)).toHaveAttribute('data-below', 'false');
    expect(Math.abs((await gapAbove()) - 10)).toBeLessThan(0.6);
    // weit nach oben und links gezogen: sie bleibt im Kerzen-Pane
    await drag(-5000, -5000);
    expect(await top()).toBeGreaterThanOrEqual(2);
    expect(Number(await rect.getAttribute('x'))).toBeGreaterThanOrEqual(2);
    // weniger als 4 px bleibt ein Klick: nichts bewegt sich
    const at = await top();
    const b2 = (await rect.boundingBox())!;
    await page.mouse.move(b2.x + 20, b2.y + 10);
    await page.mouse.down();
    await page.mouse.move(b2.x + 22, b2.y + 11);
    await page.mouse.up();
    expect(await top()).toBe(at);
    await expect(pill).not.toBeFocused();
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('entry-card-dragged.png') });
    // Doppelklick öffnet das Menü der Marke; „Etiketi yerine al“ bringt die Karte an die Vorgabestelle
    // (an der Vorgabestelle ist der Eintrag nicht wählbar; der Hinweis nennt den Grund: siehe unten)
    await tag(page).locator('foreignObject').dispatchEvent('dblclick', { clientX: 400, clientY: 300 });
    await expect(menu(page)).toContainText(msg('formation.entry.mark.status'));
    await menu(page).getByRole('menuitem', { name: msg('formation.tag.restore'), exact: true }).click();
    await expect(tag(page)).toHaveAttribute('data-shift', '0');
    await expect(tag(page)).toHaveAttribute('data-below', 'true');
    expect(Math.abs((await gapBelow()) - 10)).toBeLessThan(0.6);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('entry-card-default.png') });
  });

  // 1216-A6 + 1216-A2.1: Verkauf: die Karte steht über der Linie, dort, wo auch die Niveau-Schrift steht. Schmale Formation (X kurz vor der letzten Kerze):
  // die Karte rückt nach links (Bağ am Linienanfang), 10 px über der Linie, die Niveau-Schrift beginnt rechts der Karte auf ihrer Linie.
  test('Verkauf, schmale Formation (Option A): Karte exakt 10 px über der Linie, Bağ am Linienanfang, Niveau-Schrift rechts der Karte', { tag: '@FRM-49' }, async ({ page, worker }) => {
    const sell = named('e2e/fixtures/formation/but-sell-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/but-sell-h4-01.json', 'utf-8'))));
    await openPage(page, worker, { fixture: sell, now: Date.parse('2026-01-09T08:00:00Z') / 1000, form: 'BUT' });
    await chartReady(page);
    // Wie in PR 855: Zoom am rechten Ende der Linie, bis sie mindestens 150 px lang ist (die Schrift ist auf dem Mac 95 px, unter Linux 104 px breit)
    const levelLine = level(page).locator('line, polyline').first();
    const ends = () => levelLine.evaluate((el) => {
      const pts = el.tagName === 'line' ? [[el.getAttribute('x1'), el.getAttribute('y1')], [el.getAttribute('x2'), el.getAttribute('y2')]] : el.getAttribute('points')!.split(' ').map((q) => q.split(','));
      const a = pts[0].map(Number), b = pts[pts.length - 1].map(Number);
      const m = (el as SVGGraphicsElement).getScreenCTM()!;
      const e = new DOMPoint(b[0], b[1]).matrixTransform(m);
      return { span: b[0] - a[0], x: e.x, y: e.y };
    });
    for (let i = 0; i < 12 && (await ends()).span < 150; i++) {
      const was = (await ends()).span;
      const end = await ends();
      await page.mouse.move(end.x - 2, end.y + 60);
      await page.mouse.wheel(0, -100);
      await expect.poll(async () => (await ends()).span).not.toBe(was);
    }
    expect((await ends()).span).toBeGreaterThanOrEqual(150);
    await page.mouse.move(5, 5);
    await chartReady(page);
    const pill = page.getByTestId('formation-d-tag-pill');
    const rect = pill.locator('rect');
    const leader = page.getByTestId('formation-d-tag-leader');
    const levelText = page.getByTestId('formation-d-level-label');
    await expect(tag(page)).toHaveAttribute('data-below', 'false');
    await expect(tag(page)).toHaveAttribute('data-main', '▼ SAT girişi');
    await expect(leader).toHaveCount(1);
    const lineY = Number(await leader.getAttribute('data-y'));
    const x = Number(await rect.getAttribute('x'));
    const w = Number(await rect.getAttribute('width'));
    const top = Number(await rect.getAttribute('y'));
    expect(Number(await rect.getAttribute('height'))).toBe(46);
    // genau 10 px über der Linie
    expect(Math.abs(lineY - (top + 46) - 10)).toBeLessThan(0.6);
    // Bağ am rechten geraden Ende der Karte, am Anfang der Linie
    expect(Math.abs(Number(await leader.getAttribute('data-x')) - (x + w - 12))).toBeLessThanOrEqual(0.5);
    // Niveau-Schrift rechts der Karte, auf ihrer Linie (6 px darüber; ein 14-px-Schritt, wenn dort eine andere Schrift liegt)
    expect(Number(await levelText.getAttribute('x'))).toBeGreaterThanOrEqual(x + w + 3);
    expect(Math.abs(Number(await levelText.getAttribute('y')) - (lineY - 6))).toBeLessThanOrEqual(14.5);
    const covered = await page.getByTestId('formation-d-badges').evaluate((svg) => {
      const p = svg.querySelector('[data-testid="formation-d-tag-pill"] rect')!.getBoundingClientRect();
      return [...svg.querySelectorAll('text')].filter((t) => !t.closest('[data-testid="formation-d-tag"]')).filter((t) => {
        const b = t.getBoundingClientRect();
        return b.width > 0 && b.left < p.right && p.left < b.right && b.top < p.bottom && p.top < b.bottom;
      }).map((t) => t.textContent);
    });
    expect(covered).toEqual([]);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('entry-card-sell.png') });
  });

  test('Gartley: das Schild am Bildschirm zeigt die Uzantı mit Minuszeichen („AB -0,272“), nicht „AB 0,272“', { tag: '@FRM-49' }, async ({ page, worker }) => {
    const gar = named('e2e/fixtures/formation/gar-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8'))));
    await openPage(page, worker, { fixture: gar, now: Date.parse('2025-11-17T04:00:00Z') / 1000, form: 'GAR' });
    await expect(level(page)).toContainText(/^Giriş · D = AB -0,272$/);
    await expect(tag(page)).toHaveAttribute('data-main', '▲ AL girişi');
  });

  test('Mausrad über der Giriş çizgisi, dem Pfeil und dem Schild zoomt den Chart (Treffer-Flächen schlucken das Rad nicht)', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    const chart = page.getByTestId('analysis-chart');
    for (const id of ['entry-hit', 'distance-hit']) {
      const before = await chart.getAttribute('data-visible-logical');
      const p = await pointOn(page.getByTestId(id));
      await page.mouse.move(p.x, p.y);
      await page.mouse.wheel(0, -400);
      await expect.poll(() => chart.getAttribute('data-visible-logical'), id).not.toBe(before);
    }
  });

  test('Doppelklick auf die Giriş çizgisi öffnet das Menü der Marke; „Seviyenin kaynağını yaz“ schaltet die Quelle; Neuladen behält es; „Varsayılana dön“ stellt her', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await dbl(page, page.getByTestId('entry-hit'));
    await expect(menu(page)).toBeVisible();
    await expect(menu(page)).toContainText(msg('formation.entry.mark.entry'));
    await menu(page).getByRole('menuitemcheckbox', { name: msg('formation.entry.source'), exact: true }).click();
    await page.keyboard.press('Escape');
    // Kaynaksız „Giriş“ çizgide yazmaz, eksendeki fiyatın yanında durur (1230-A1.1)
    await expect(level(page)).toHaveText('');
    await expect(page.getByTestId('formation-overlay')).toHaveAttribute('data-axis-names', /Giriş/);
    await reloadKeepingStorage(page, worker, { source: false });
    await expect(level(page)).toHaveText('');
    await dbl(page, page.getByTestId('entry-hit'));
    await menu(page).getByRole('menuitem', { name: msg('formation.entry.reset.mark'), exact: true }).click();
    await confirmReset(page);
    await expect(level(page)).toContainText('Giriş · D = XA 1,272');
  });

  test('Menü je Marke: Statusschild, Abstandspfeil, Stil der Giriş çizgisi; „Tüm giriş ayarları…“ öffnet den Block', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await tag(page).locator('foreignObject').dispatchEvent('dblclick', { clientX: 5, clientY: 5 });
    await expect(menu(page)).toContainText(msg('formation.entry.mark.status'));
    await page.keyboard.press('Escape');
    await dbl(page, page.getByTestId('distance-hit'));
    await expect(menu(page)).toContainText(msg('formation.entry.mark.distance'));
    await menu(page).getByRole('menuitemradio', { name: msg('formation.entry.arrowColor.side'), exact: true }).click();
    await expect(page.getByTestId('formation-d-arrow-line')).toHaveAttribute('data-color', 'var(--success)');
    await menu(page).getByRole('menuitem', { name: msg('formation.entry.all'), exact: true }).click();
    await expect(page.getByTestId('chart-workspace-settings').getByTestId('entry-block')).toBeVisible();
  });

  test('D? halkası: Doppelklick auf den Treffer öffnet das Menü der Marke „D? halkası“', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    const ring = page.getByTestId('ring-hit');
    await expect(ring).toHaveCount(1);
    const box = (await ring.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect(menu(page)).toContainText(msg('formation.entry.mark.ring'));
    await menu(page).getByRole('menuitemradio', { name: msg('formation.entry.dq.extreme'), exact: true }).click();
    await expect(page.getByTestId('ring-hit')).toHaveCount(0);
  });

  test('Ayar bloğu: beş Gruppe; Statusschild auf Kasten stellen und Abbrechen macht es rückgängig, Übernehmen behält es', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await page.getByTestId('workspace-settings').click();
    const dialog = page.getByTestId('chart-workspace-settings');
    await dialog.getByRole('button', { name: msg('cw.overlays'), exact: true }).click();
    await expect(dialog.getByTestId('entry-group')).toHaveCount(5);
    await dialog.getByRole('button', { name: msg('formation.entry.status.pill'), exact: true }).click();
    await expect(page.getByTestId('formation-d-pill')).toHaveCount(1);
    await expect(tag(page)).toHaveCount(0);
    await dialog.getByRole('button', { name: msg('cw.cancel'), exact: true }).click();
    await expect(tag(page)).toHaveCount(1);
    await page.getByTestId('workspace-settings').click();
    await dialog.getByRole('button', { name: msg('cw.overlays'), exact: true }).click();
    await dialog.getByRole('button', { name: msg('formation.entry.status.pill'), exact: true }).click();
    await dialog.getByRole('button', { name: msg('cw.apply'), exact: true }).click();
    await reloadKeepingStorage(page, worker, { status: 'pill' });
    await expect(page.getByTestId('formation-d-pill')).toHaveCount(1);
    await expect(tag(page)).toHaveCount(0);
  });

  test('Giriş çizgisi „yalnız işlem açılınca“: keine Linie beim Warten, Schild bleibt', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await page.getByTestId('workspace-settings').click();
    const dialog = page.getByTestId('chart-workspace-settings');
    await dialog.getByRole('button', { name: msg('cw.overlays'), exact: true }).click();
    await dialog.getByRole('button', { name: msg('formation.entry.when.open'), exact: true }).click();
    await expect(level(page)).toHaveCount(0);
    await expect(tag(page)).toHaveCount(1);
  });
});
