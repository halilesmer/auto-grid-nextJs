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
import { chartReady } from '../fixtures/chart-ready';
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
}

async function reloadKeepingStorage(page: Page) {
  const saved = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
  await page.addInitScript((json) => { for (const [k, v] of Object.entries(JSON.parse(json) as Record<string, string>)) localStorage.setItem(k, v); }, saved);
  await page.reload();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await expect(page.getByTestId('formation-d-arrow')).toBeVisible();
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

  // 1215-A6: das Schild ist eine Pille neben der Giriş çizgisi (nicht am rechten Rand), 10 px Abstand, gestrichelter Bağ mit Punkt; waagerecht ziehen und ← → schieben.
  // Schmale Formation (X kurz vor der letzten Kerze): die Pille steht links mit dem Bağ am Linienanfang, 10 px von der Linie,
  // die Niveau-Schrift rechts daneben auf ihrer Linie (1216-A2.1). Liegt beim Verschieben eine Schrift im Weg, rückt sie 12 px weg (10 + 12k).
  test('Statusschild: Pille an der Linie mit Bağ, ziehen und Pfeiltasten verschieben waagerecht, die Linie bleibt frei', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await chartReady(page);
    // Im 1280-px-Bild ist die Linie nur 118 px lang: die Niveau-Schrift (Mac 95 px, Linux-CI 104 px breit) passt dann rechts neben die Pille
    // nur auf dem Mac. Darum Zoom am rechten Ende der Linie (der Balken unter dem Zeiger bleibt stehen, X rückt nach links), bis die Linie
    // mindestens 150 px lang ist. Die Formation bleibt schmal: die Niveau-Schrift liegt weiter an der 10-px-Stelle der Pille.
    const levelLine = level(page).locator('line').first();
    const span = () => levelLine.evaluate((el) => Number(el.getAttribute('x2')) - Number(el.getAttribute('x1')));
    for (let i = 0; i < 12 && (await span()) < 150; i++) {
      const was = await span();
      const end = await levelLine.evaluate((el) => {
        const p = new DOMPoint(Number(el.getAttribute('x2')), Number(el.getAttribute('y2'))).matrixTransform((el as SVGGraphicsElement).getScreenCTM()!);
        return { x: p.x, y: p.y };
      });
      await page.mouse.move(end.x - 2, end.y + 60);
      await page.mouse.wheel(0, -100);
      await expect.poll(span).not.toBe(was);
    }
    expect(await span()).toBeGreaterThanOrEqual(150);
    await page.mouse.move(5, 5);
    await chartReady(page);
    const pill = page.getByTestId('formation-d-tag-pill');
    const leader = page.getByTestId('formation-d-tag-leader');
    const rect = pill.locator('rect');
    const levelText = page.getByTestId('formation-d-level-label');
    await expect(tag(page)).toHaveAttribute('data-shift', '0');
    await expect(leader).toHaveCount(1);
    const pane = (await page.getByTestId('formation-d-badges').boundingBox())!;
    const before = (await rect.boundingBox())!;
    // Maße aus den SVG-Attributen: der Rahmen (1,3 px) zählt nicht mit
    expect(Number(await rect.getAttribute('height'))).toBe(24);
    // nicht mehr an der Preisachse
    expect(pane.x + pane.width - (before.x + before.width)).toBeGreaterThan(40);
    // der Punkt des Bağ sitzt auf der Giriş çizgisi (data-y gerundet); Luft zwischen Pille und Linie 10 + 12k px
    const steps = async () => {
      const top = Number(await rect.getAttribute('y'));
      const lineY = Number(await leader.getAttribute('data-y'));
      return (Math.min(Math.abs(top - lineY), Math.abs(top + 24 - lineY)) - 10) / 12;
    };
    const whole = (k: number) => expect(Math.abs(k - Math.round(k))).toBeLessThan(0.05);
    // Vorgabe: genau 10 px
    expect(Math.abs(await steps())).toBeLessThan(0.05);
    // keine andere Schrift liegt unter der Pille
    const covered = () => page.getByTestId('formation-d-badges').evaluate((svg) => {
      const p = svg.querySelector('[data-testid="formation-d-tag-pill"] rect')!.getBoundingClientRect();
      return [...svg.querySelectorAll('text')].filter((t) => !t.closest('[data-testid="formation-d-tag"]')).filter((t) => {
        const b = t.getBoundingClientRect();
        return b.width > 0 && b.left < p.right && p.left < b.right && b.top < p.bottom && p.top < b.bottom;
      }).map((t) => t.textContent);
    });
    expect(await covered()).toEqual([]);
    // Der Bağ steht im geraden Teil der Pille und endet auf der Linie
    const xAttr = async () => Number(await rect.getAttribute('x'));
    const w = Number(await rect.getAttribute('width'));
    const lineY0 = Number(await leader.getAttribute('data-y'));
    const bagInPill = async () => {
      const lx = Number(await leader.getAttribute('data-x'));
      const x = await xAttr();
      expect(lx).toBeGreaterThanOrEqual(Math.floor(x + 12));
      expect(lx).toBeLessThanOrEqual(Math.ceil(x + w - 12));
      expect(Number(await leader.getAttribute('data-y'))).toBe(lineY0);
    };
    await bagInPill();
    // am Linienanfang: der Bağ am rechten geraden Ende der Pille; die Niveau-Schrift beginnt rechts der Pille an ihrer Linie
    // (6 px darüber; liegt dort die Pips-Schrift des Abstandspfeils, ein 14-px-Schritt wie vor 1216-A2.1)
    const atStart = async () => expect(Math.abs(Number(await leader.getAttribute('data-x')) - (await xAttr() + w - 12))).toBeLessThanOrEqual(0.5);
    await atStart();
    expect(Number(await levelText.getAttribute('x'))).toBeGreaterThanOrEqual((await xAttr()) + w + 3);
    expect(Math.abs(Number(await levelText.getAttribute('y')) - (lineY0 - 6))).toBeLessThanOrEqual(14.5);
    // Tasten: ← → 10 px, mit Umschalt 40 px; links ist an der Vorgabe Schluss, der Bağ bliebe sonst neben der Linie
    await pill.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(tag(page)).toHaveAttribute('data-shift', '0');
    await page.keyboard.press('ArrowRight');
    await expect(tag(page)).toHaveAttribute('data-shift', '10');
    // jetzt über der Niveau-Schrift: die Pille rückt in 12-px-Schritten weg, keine Schrift liegt unter ihr
    const k1 = await steps();
    whole(k1);
    expect(k1).toBeGreaterThan(0.95);
    expect(await covered()).toEqual([]);
    await bagInPill();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(tag(page)).toHaveAttribute('data-shift', '50');
    const x50 = await xAttr();
    // ziehen: 30 px nach links, der Zeiger geht dabei 40 px nach unten; die Pille folgt nur waagerecht
    const drag = async (dx: number) => {
      const b = (await rect.boundingBox())!;
      const grab = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + dx, grab.y + 40, { steps: 6 });
      await page.mouse.up();
    };
    await drag(-30);
    await expect(tag(page)).toHaveAttribute('data-shift', '20');
    expect(await xAttr()).toBeCloseTo(x50 - 30, 5);
    whole(await steps());
    expect(await covered()).toEqual([]);
    await bagInPill();
    // weit nach links gezogen hält die Pille wieder an der Vorgabe: 10 px, Bağ am Linienanfang
    await drag(-200);
    await expect(tag(page)).toHaveAttribute('data-shift', '0');
    expect(Math.abs(await steps())).toBeLessThan(0.05);
    await atStart();
    expect(await covered()).toEqual([]);
    // Doppelklick öffnet weiter das Menü der Marke
    const now = (await rect.boundingBox())!;
    await page.mouse.dblclick(now.x + now.width / 2, now.y + now.height / 2);
    await expect(menu(page)).toContainText(msg('formation.entry.mark.status'));
    await page.keyboard.press('Escape');
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('entry-tag-dragged.png') });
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
    await expect(level(page)).toContainText(/^Giriş$/);
    await reloadKeepingStorage(page);
    await expect(level(page)).toContainText(/^Giriş$/);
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
    await reloadKeepingStorage(page);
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
