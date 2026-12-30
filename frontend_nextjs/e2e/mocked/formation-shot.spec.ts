/**
 * FRM-93: Bildseite `/shot` (1229-A2.2): der Chart der App zeichnet einen Treffer, den ihm das Skript gibt; ohne Verbindung, ohne Schlüssel,
 * ohne Anfrage an den Worker. `SHOT_OUT=<Ordner>` schreibt die Bilder zur Ansicht.
 */
import { expect, test as base } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { SCAN_FORMATIONS } from '../../src/lib/formation/scan';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { layoutDrawings, type LayoutInput } from '../../src/lib/formation/drawingLayout';
import { DEFAULT_ENTRY_SETTINGS } from '../../src/lib/formation/entrySettings';
import { shotRange, type ShotInput, type ShotResult } from '../../src/lib/formation/shotPage';
import { shotInputs } from '../fixtures/formation-shot';

const OUT = process.env.SHOT_OUT;
const test = base.extend({ viewport: { width: 800, height: 520 }, deviceScaleFactor: 2 });
const TAG = { tag: '@FRM-93' };
const RATIO = /^(?:[A-Z]{2} )?-?\d[\d.,]*$|(?:AB|XA|BC|CD|XC|SI) -?\d|\b[01],\d{3}\b/;

type Shooter = { chartfoShot: (input: unknown) => Promise<ShotResult> };
const inputs = shotInputs();

async function open(page: import('@playwright/test').Page) {
  await page.addInitScript(() => localStorage.setItem('chartfo-connection', JSON.stringify({ state: { baseUrl: '', apiKey: '' }, version: 0 })));
  await page.goto('/shot');
  await page.waitForFunction(() => 'chartfoShot' in window);
}
const shoot = (page: import('@playwright/test').Page, input: ShotInput) => page.evaluate((v) => (window as unknown as Shooter).chartfoShot(v), input);

test('alle Formationen haben ein Beispiel', TAG, () => {
  expect([...inputs.keys()].sort()).toEqual([...SCAN_FORMATIONS].sort());
});

for (const [form, input] of inputs) {
  test(`${form}: Formation im Bild, ohne Verhältniszahlen, ohne Bedienung`, TAG, async ({ page }) => {
    const foreign: string[] = [];
    page.on('request', (r) => { if (/\/api\/|\/ws\//.test(r.url())) foreign.push(r.url()); });
    await open(page);
    const result = await shoot(page, input);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) return;
    const { clip } = result;
    expect(clip.width).toBe(738);
    expect(clip.height).toBe(503);
    if (OUT) {
      mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: `${OUT}/${form}.png`, clip });
    }

    const seen = await page.evaluate(() => {
      const chart = document.querySelector('[data-testid="formation-chart"]')!.getBoundingClientRect();
      const visible = (el: Element) => el.checkVisibility({ visibilityProperty: true });
      const inside = (r: DOMRect) => r.width > 0 && r.right > chart.left && r.left < chart.right && r.bottom > chart.top && r.top < chart.bottom;
      // Die Leiste der App liegt unter der Bildseite: gezählt wird nur, was obenauf liegt
      const onTop = (el: Element) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return top !== null && el.contains(top); };
      const texts = [...document.querySelectorAll('[data-testid="formation-overlay"] text, [data-testid="formation-d-badges"] text')].filter(visible).map((el) => el.textContent ?? '');
      return {
        texts,
        ratioLines: document.querySelectorAll('[data-testid="formation-overlay"] line[data-role="ratio"]').length,
        controls: [...document.querySelectorAll('button, a, input, select, nav')].filter((el) => visible(el) && inside(el.getBoundingClientRect()) && onTop(el) && !el.closest('[data-testid="analysis-chart"]')).map((el) => el.outerHTML.slice(0, 120)),
        panes: document.querySelectorAll('[data-testid="analysis-chart"] tr').length,
      };
    });
    expect(seen.controls).toEqual([]);
    expect(seen.ratioLines).toBe(0);
    expect(seen.texts.length).toBeGreaterThan(0);
    expect(seen.texts.filter((s) => RATIO.test(s) && !/pip/i.test(s))).toEqual([]);
    // Nur Kerzen und Zeitachse, kein RSI/EWO
    expect(seen.panes).toBe(2);
    expect(foreign).toEqual([]);
  });
}

test('„Hedef“ steht nur auf der Gewinnseite, Verhältnisse stehen nirgends; ohne `plain` bleibt die Zeichnung, wie sie war', TAG, () => {
  for (const [form, { hit, pages }] of inputs) {
    const { candidate } = hit;
    const { t, c } = pages[0];
    const sec = TIMEFRAME_SEC[hit.tf];
    // Ein Pixel je 1/100 der Kerzenspanne genügt nicht: der Preis selbst ist die Höhe, Beschriftungen stehen höchstens ein paar Einheiten daneben
    const [lo, hi] = [Math.min(...pages[0].l), Math.max(...pages[0].h)];
    const y = (price: number) => ((hi - price) / (hi - lo)) * 10_000;
    const layout: LayoutInput = {
      candidate, form: hit.form, width: 900, lastBar: { time: t[t.length - 1], close: c[c.length - 1] }, barSec: sec,
      x: (time) => 700 + (time - t[t.length - 1]) / sec, y, yRsi: () => null, text: (key) => key, fmt: (n) => String(n), opts: DEFAULT_ENTRY_SETTINGS,
    };
    const texts = (plain: boolean) => layoutDrawings({ ...layout, plain }).flatMap((g) => g.prims.flatMap((p) => (p.kind === 'text' ? [p] : [])));
    const plain = texts(true);
    expect(plain.filter((p) => /^(?:[A-Z]{2} )?-?\d/.test(p.text) && p.tone !== 'side'), form).toEqual([]);
    expect(plain.length).toBeLessThanOrEqual(texts(false).length);
    const entry = candidate.trade?.entry;
    if (entry == null) continue;
    for (const p of plain.filter((q) => /^formation\.draw\.(target|target1|target2|bigTarget)$/.test(q.text))) {
      if (candidate.side === 'sell') expect(p.y, form).toBeGreaterThan(y(entry) - 20);
      else expect(p.y, form).toBeLessThan(y(entry) + 20);
    }
  }
});

test('Ausschnitt: alle Punkte und die letzte Kerze liegen im Bild, die Formation füllt es', TAG, () => {
  for (const [form, { hit, pages }] of inputs) {
    const times = pages[0].t;
    const { from, to } = shotRange(times, hit);
    const at = Object.values(hit.candidate.points).map((p) => times.findIndex((t) => t >= p.time)).filter((i) => i >= 0);
    const share = (i: number) => (i - from) / (to - from);
    expect(share(Math.min(...at)), form).toBeGreaterThan(0.05);
    expect(share(times.length - 1), form).toBeLessThan(0.85);
    expect(share(times.length - 1), form).toBeGreaterThan(0.5);
    // kurze Formationen: mindestens 45 Kerzen, sonst beginnt die Formation am linken Rand
    if (times.length - 1 - Math.min(...at) >= 45) expect(share(Math.min(...at)), form).toBeLessThan(0.1);
  }
});

test('Thema und Sprache kommen aus der Eingabe, „System“ ist hell; ein zweites Bild ersetzt das erste', TAG, async ({ page }) => {
  await open(page);
  const [first, second] = [...inputs.values()];
  const dark = () => page.evaluate(() => document.documentElement.classList.contains('dark'));
  await shoot(page, { ...first, theme: 'dark', locale: 'de' });
  expect(await dark()).toBe(true);
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('de');
  if (OUT) await page.screenshot({ path: `${OUT}/dark.png`, clip: { x: 52, y: 0, width: 738, height: 503 } });
  await page.emulateMedia({ colorScheme: 'dark' });
  const again = await shoot(page, { ...second, theme: 'system', locale: 'tr' });
  expect(again.ok).toBe(true);
  expect(await dark()).toBe(false);
  await expect(page.getByTestId('formation-chart')).toHaveCount(1);
});

test('unbrauchbare Eingabe: Antwort mit Fehler statt Bild, kein Hänger', TAG, async ({ page }) => {
  await open(page);
  const input = [...inputs.values()][0];
  for (const bad of [{}, null, { ...input, pages: [] }, { ...input, hit: { ...input.hit, tf: 'X9' } }]) {
    const result = await shoot(page, bad as ShotInput);
    expect(result.ok).toBe(false);
  }
});
