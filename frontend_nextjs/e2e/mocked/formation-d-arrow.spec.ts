/**
 * D-Pfeil (1124-F2) auf der Seite /chart: die fünf Zustände auf echten Butterfly-Kerzen (e2e/fixtures/formation/but-*.json), die der Mock-Worker ausliefert.
 * „D nah“ nimmt dieselbe Reihe wie „D wartet“ und setzt nur den Schluss der letzten Kerze 3 Pips über das D-Niveau (keine echte Reihe hat einen Rest unter 5 Pips).
 * FRM-49 D-Pfeil vor dem D
 */
import { readFileSync } from 'node:fs';
import { noPriceClock } from '../fixtures/no-price-clock';
import { chartReady } from '../fixtures/chart-ready';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { FormationContext } from '../../src/lib/formation/context';
import { analyzeBut } from '../../src/lib/formation/butChecks';
import { pipOf } from '../../src/lib/formation/xabcd';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';

const H4 = 14400;
const at = (iso: string) => Date.parse(`${iso}:00Z`) / 1000;
const load = (name: string) => {
  const path = `e2e/fixtures/formation/${name}.json`;
  return named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
};

interface Case {
  state: string;
  fixture: string;
  iso: string;
  /** Formation in der Adresse, Vorgabe BUT */
  form?: string;
  /** Nur „D nah“: Schluss der letzten Kerze in Pips über dem D-Niveau */
  nearPips?: number;
  expect: { state: string; level?: 'strong' | 'faint'; reason?: boolean; reasonArrow?: boolean; word?: string; ring?: boolean; arrow?: boolean; pill?: RegExp };
}

const CASES: Case[] = [
  { state: 'wait', fixture: 'but-buy-h4-02', iso: '2025-11-19T04:00', expect: { state: 'wait', level: 'strong', arrow: true, ring: false, pill: /^AL / } },
  { state: 'near', fixture: 'but-buy-h4-02', iso: '2025-11-19T04:00', nearPips: 3, expect: { state: 'near', level: 'strong', arrow: true, ring: true, pill: /^AL / } },
  { state: 'bBreak', fixture: 'but-buy-h4-02', iso: '2025-10-23T16:00', expect: { state: 'bBreak', level: 'faint', arrow: true, ring: false, pill: /^B / } },
  // 1202-A1.1: die Suche zeigt eine ungültige Butterfly nie (bis 1201 zeigte die Seite hier das Abzeichen „Geçersiz“). `invalidShort`: die Seite zeigt jetzt eine andere,
  // nicht ungültige Basis (B-Bruch fehlt) statt der ungültigen. `invalid`: die Seite zeigt eine nicht ungültige Basis mit laufendem Handel (Statusschild „açık“, kein Pfeil).
  // Der Grund am B und das Abzeichen „Geçersiz“ der Butterfly gelten für eigene Punkte (formation-d-arrow-lib.spec.ts, `checkButCandidate`).
  { state: 'invalidShort', fixture: 'but-form-h4-01', iso: '2025-10-06T08:00', expect: { state: 'bBreak', level: 'faint', arrow: true, ring: false, pill: /^B / } },
  // 1209-A16.1 giriş kuralı: die Basis mit Handel von früher hat ohne Umkehrkerze keinen Einstieg; die Seite zeigt keine Butterfly und keinen Pfeil
  { state: 'invalid', fixture: 'but-sell-h4-01', iso: '2026-01-27T20:00', expect: { state: 'none' } },
  { state: 'invalidGar', form: 'GAR', fixture: 'gar-buy-h4-01', iso: '2025-11-21T04:00', expect: { state: 'invalid', level: 'faint', arrow: false, reason: true, reasonArrow: false, word: 'eksik', pill: /^Geçersiz/ } },
  { state: 'invalidGarDeep', form: 'GAR', fixture: 'gar-buy-h4-02', iso: '2025-10-16T04:00', expect: { state: 'invalid', level: 'faint', arrow: false, reason: true, reasonArrow: false, word: 'fazla', pill: /^Geçersiz/ } },
  { state: 'invalidBat', form: 'BAT', fixture: 'bat-bad-h4-01', iso: '2025-10-20T20:00', expect: { state: 'invalid', level: 'faint', arrow: false, reason: true, reasonArrow: false, word: 'eksik', pill: /^Geçersiz/ } },
  { state: 'invalidBatDeep', form: 'BAT', fixture: 'bat-buy-h4-01', iso: '2025-10-15T04:00', expect: { state: 'invalid', level: 'faint', arrow: false, reason: true, reasonArrow: false, word: 'fazla', pill: /^Geçersiz/ } },
  // D gebildet: kein Pfeil zum D; mit offenem Handel zeigt der Zielpfeil (1222-A3) zum Ziel und zeigt das Statusschild „açık · pip“ (D oku 1201-A1.2)
  // Butterfly mit RSI am D im Extrem: Einstieg an der Berührung (1209-A16.1)
  { state: 'done', fixture: 'but-sell-h4-01', iso: '2026-02-19T08:00', expect: { state: 'open' } },
];

async function serve(worker: MockWorker, c: Case) {
  const f = load(c.fixture);
  const now = at(c.iso);
  // Das Konto kennt nur wenige Symbole: das der Fixture kommt als Kopie von EURUSD dazu
  const eur = worker.state.symbols.find((x) => x.name === 'EURUSD')!;
  if (!worker.state.symbols.some((x) => x.name === f.symbol)) worker.state.symbols = [...worker.state.symbols, { ...eur, name: f.symbol }];
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: f.symbol })]) };
  const rows = f.bars.filter((b) => b.time + H4 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  if (c.nearPips !== undefined) {
    const ctx = new FormationContext(f.symbol, { H4: f.bars }, { trend: trendOf(f.bars) });
    // D-Niveau der Butterfly: XA 1,272 = A + 1.272 × (X − A)
    const { X, A } = analyzeBut(ctx, now).find((a) => a.tf === 'H4')!.candidate.points;
    const d = A.price + 1.272 * (X.price - A.price);
    const row = rows[rows.length - 1];
    const close = d + c.nearPips * pipOf(f.symbol);
    row[4] = close;
    row[2] = Math.max(row[2], close);
    row[3] = Math.min(row[3], close);
  }
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
  return f;
}

/** Bugünkü görünüm (D oku 1201-A1.8): kutu, işlem yönü renkli ok, son kapanıştan ölçüm, D? en uç noktada; bu spec bu ayar takımıyla eski beş durumu denetler, yeni varsayılanlar formation-entry-ui.spec.ts'te */
const TODAY_ENTRY = { status: 'pill', arrowColor: 'side', from: 'close', dq: 'extreme' } as const;

async function open(page: Page, worker: MockWorker, c: Case, formationStyle?: object) {
  const f = await serve(worker, c);
  await seedFixtureTrend(page, trendOf(f.bars), true);
  await page.addInitScript(([entry, style]) => {
    const key = 'grid-robot-analysis-prefs';
    const v = JSON.parse(localStorage.getItem(key) ?? '{"state":{},"version":0}');
    v.state = { ...v.state, entrySettings: entry, ...(style ? { formationStyle: style } : {}) };
    // Sürüm 0 kaydında stil atılır (migrate): stil tohumlanıyorsa sürüm 1
    if (style) v.version = 1;
    localStorage.setItem(key, JSON.stringify(v));
  }, [TODAY_ENTRY, formationStyle ?? null] as const);
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=${c.form ?? 'BUT'}&tf=H4`);
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
  // Die erste Suche wartet auf die Kerzen; auf einem ausgelasteten Rechner dauert das länger als die üblichen 7 s (Vorab-Lauf 2026-12-25)
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/, { timeout: 20_000 });
}

test.beforeEach(({ page }) => noPriceClock(page));

test.describe('FRM-49 D-Pfeil auf der Seite', () => {
  for (const c of CASES) {
    test(`Zustand ${c.state} auf echten Kerzen`, { tag: '@FRM-49' }, async ({ page, worker }) => {
      await open(page, worker, c);
      const root = page.getByTestId('formation-d-arrow');
      const e = c.expect;
      if (e.state === 'none') {
        await expect(root).toHaveCount(0);
        await expect(page.getByTestId('formation-d-level')).toHaveCount(0);
      } else if (e.state === 'open') {
        await expect(root).toHaveAttribute('data-state', 'open');
        // 1222-A3: der offene Handel zeigt den Zielpfeil; das Statusschild bleibt
        await expect(page.getByTestId('formation-d-arrow-line')).toHaveCount(1);
        await expect(page.getByTestId('formation-goal-badge')).toBeVisible();
        await expect(page.getByTestId('formation-d-level')).toHaveCount(0);
        await expect(page.getByTestId('formation-d-tag')).toHaveAttribute('data-sub', /^açık · [+−]\d+,\d pip$/);
        await page.screenshot({ path: test.info().outputPath(`formation-d-arrow-${c.state}.png`) });
      } else {
        await expect(root).toHaveAttribute('data-state', e.state);
        await expect(page.getByTestId('formation-d-level')).toHaveAttribute('data-strength', e.level!);
        await expect(page.getByTestId('formation-d-arrow-line')).toHaveCount(e.arrow ? 1 : 0);
        await expect(page.getByTestId('formation-d-ring-near')).toHaveCount(e.ring ? 1 : 0);
        await expect(page.getByTestId('formation-d-reason')).toHaveCount(e.reason ? 1 : 0);
        if (e.reason) {
          await expect(page.getByTestId('formation-d-reason-arrow')).toHaveCount(e.reasonArrow ? 1 : 0);
          // „n pip eksik/fazla“ steht genau einmal: neben dem Pfeil oder in der Zeile der Linie
          const word = `pip ${e.word ?? 'eksik'}`;
          await expect(page.getByTestId('formation-d-reason')).toContainText(word);
          expect(((await page.getByTestId('formation-d-reason').textContent()) ?? '').split(word).length - 1).toBe(1);
        }
        await expect(page.getByTestId('formation-d-pill')).toHaveAttribute('data-main', e.pill!);
        // 1124-F11.1: der Grund nennt B mit drei Stellen („B 0,948 > 0,786“, Dezimalzeichen der Sprache)
        if (e.reason) await expect(page.getByTestId('formation-d-pill')).toContainText(/B \d,\d{3} [<>] \d,\d{3}/);
        await page.mouse.move(5, 5);
        await page.screenshot({ path: test.info().outputPath(`formation-d-arrow-${c.state}.png`) });
        // Hover: der Hinweis nennt Titel und Rest
        await page.getByTestId('formation-d-arrow-hit').locator('span').first().hover({ force: true });
        await expect(page.getByRole('tooltip')).toContainText(/\S/);
        await page.screenshot({ path: test.info().outputPath(`formation-d-arrow-${c.state}-hover.png`) });
      }
    });
  }

  // 1222-B1: Stop ve hedef etiketleri eksende (canvas; fiyatlar overlay'in `data-axis-levels` alanında)
  test('eksende giriş, stop ve hedef etiketi', { tag: '@FRM-87' }, async ({ page, worker }) => {
    await open(page, worker, CASES.find((c) => c.state === 'done')!);
    const overlay = page.getByTestId('formation-overlay');
    await expect(overlay).toHaveAttribute('data-axis-levels', /entry:[\d.]+\|stop:[\d.]+\|target:[\d.]+\|target:[\d.]+/);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('formation-axis-levels.png') });
  });

  // 1223-A1: etiket çizgi anahtarına bağlı değil; yalnız „Fiyatları eksende göster“ kapatır
  test('stop ve hedef çizgileri kapalıyken eksen etiketleri durur', { tag: '@FRM-87' }, async ({ page, worker }) => {
    const off = { color: '', style: 'solid', width: 1, visible: false };
    await open(page, worker, CASES.find((c) => c.state === 'done')!, { stop: off, takeProfit: off });
    await expect(page.getByTestId('formation-overlay')).toHaveAttribute('data-axis-levels', /entry:[\d.]+\|stop:[\d.]+\|target:[\d.]+\|target:[\d.]+/);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('formation-axis-levels-lines-off.png') });
  });

  // 1208-A4.1, 1216-A6: das Abzeichen einer gültigen Formation („Butterfly ✓“) steht in der Karte des Giriş-Schilds und lässt sich mit ihr nach allen Seiten ziehen
  test('Abzeichen „✓“ in der Karte: nach allen Seiten ziehen, gestrichelter Bağ zur Linie', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await open(page, worker, CASES.find((c) => c.state === 'done')!);
    await chartReady(page);
    const card = page.getByTestId('formation-d-tag-pill');
    const head = card.getByTestId('formation-d-badge');
    await expect(head).toHaveAttribute('data-status', 'valid');
    await expect(head).toContainText('✓');
    const tag = page.getByTestId('formation-d-tag');
    const rect = card.locator('rect');
    const before = (await rect.boundingBox())!;
    const dy0 = Number(await tag.getAttribute('data-dy'));
    const away = (await tag.getAttribute('data-below')) === 'true' ? 1 : -1;
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 - 20, before.y + before.height / 2 + away * 30, { steps: 8 });
    await page.mouse.up();
    expect(Math.abs(Number(await tag.getAttribute('data-dy')) - dy0 - away * 30)).toBeLessThanOrEqual(1);
    const after = (await rect.boundingBox())!;
    expect(after.y - before.y).toBeCloseTo(away * 30, 0);
    await expect(page.getByTestId('formation-d-tag-leader')).toHaveCount(1);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: test.info().outputPath('formation-d-arrow-valid-badge-dragged.png') });
  });

  test('reduzierte Bewegung: der Ring blinkt nicht', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, worker, CASES[1]);
    const name = await page.getByTestId('formation-d-ring-near').evaluate((el) => getComputedStyle(el).animationName);
    expect(name).toBe('none');
  });
  // 1124-F11.1: die Etiketten am D (Abzeichen, „D?“, Niveau-Schrift, Grund, Ring) dürfen sich nicht überdecken
  for (const c of CASES.filter((k) => k.expect.state !== 'open' && k.expect.state !== 'none')) {
    test(`Etiketten überdecken sich nicht: ${c.state}`, { tag: '@FRM-49' }, async ({ page, worker }) => {
      await open(page, worker, c);
      await expect(page.getByTestId('formation-d-pill')).toBeVisible();
      const boxes = await page.evaluate(() => {
        const pick = (sel: string, name: string) =>
          [...document.querySelectorAll(sel)].map((el) => {
            const r = el.getBoundingClientRect();
            return { name, x: r.left, y: r.top, w: r.width, h: r.height };
          });
        return [
          ...pick('[data-testid="formation-d-pill"]', 'pill'),
          ...pick('[data-testid="formation-d-badge"]', 'badge'),
          ...pick('[data-testid="formation-d-level"] text', 'levelLabel'),
          ...pick('[data-testid="formation-d-reason"] text', 'reasonText'),
          ...pick('[data-testid="formation-d-band"] text', 'bandLabel'),
          ...pick('[data-testid="formation-d-ring-near"]', 'ring'),
        ].filter((b) => b.w > 0 && b.h > 0);
      });
      const hits: string[] = [];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          // Der Ring umkreist das D; das Abzeichen „D?“ steht bewusst am D, nicht am Ring
          if (a.name === 'ring' || b.name === 'ring') continue;
          if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(`${a.name} × ${b.name}`);
        }
      }
      expect(hits, JSON.stringify(boxes.map((b) => ({ ...b, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) })))).toEqual([]);
    });
  }

  // 1124-F11.1: der gestrichelte Pfeil fließt zum Ziel; ungültig und reduzierte Bewegung: kein Fluss
  for (const c of [CASES[0], CASES[2]]) {
    test(`Pfeil fließt zum Ziel: ${c.state}`, { tag: '@FRM-49' }, async ({ page, worker }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await open(page, worker, c);
      const line = page.getByTestId('formation-d-arrow-line').locator('line').first();
      const name = await line.evaluate((el) => getComputedStyle(el).animationName);
      expect(name).not.toBe('none');
      // Der Versatz wird negativ: die Striche wandern in Richtung der Linie, also zum Ziel (die Linie läuft vom Schluss zum D)
      const keyframes = await page.evaluate((n) => {
        for (const sheet of [...document.styleSheets]) {
          for (const rule of [...sheet.cssRules]) {
            const r = rule as CSSKeyframesRule;
            if (r.type === CSSRule.KEYFRAMES_RULE && r.name === n) return r.cssText;
          }
        }
        return '';
      }, name);
      expect(keyframes).toMatch(/stroke-dashoffset:\s*-11/);
    });
  }

  test('reduzierte Bewegung: der Pfeil fließt nicht', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, worker, CASES[0]);
    const name = await page.getByTestId('formation-d-arrow-line').locator('line').first().evaluate((el) => getComputedStyle(el).animationName);
    expect(name).toBe('none');
  });

  test('ungültig: kein Pfeil, also kein Fluss', { tag: '@FRM-49' }, async ({ page, worker }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open(page, worker, CASES[4]);
    await expect(page.getByTestId('formation-d-arrow-line')).toHaveCount(0);
  });
});
