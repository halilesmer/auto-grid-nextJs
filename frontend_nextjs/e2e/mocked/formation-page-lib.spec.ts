/**
 * Logik der Seite /formasyon ohne Browser: Zeichnungen → SVG-Bausteine (drawingLayout.ts) und Auswahl der Zeiteinheit
 * (scan.ts). Die Kandidaten sind von Hand gebaut; erwartet werden die Regeln des freigegebenen Entwurfs.
 * FRM-20 Zeichnungen einer Formation im Aufbau · FRM-18 Zählung und Sprung · FRM-19 Texte der Checkliste
 */
import { test, expect } from '@playwright/test';
import { runningBar, type Bar } from '../../src/lib/analysis/candles';
import { drawingPriceRange, layoutDrawings } from '../../src/lib/formation/drawingLayout';
import { LIB_CHECK_IDS } from '../../src/lib/formation/libChecks';
import { OBO_CHECK_IDS } from '../../src/lib/formation/oboChecks';
import { TDF_CHECK_IDS } from '../../src/lib/formation/tdfChecks';
import { F2618_CHECK_IDS } from '../../src/lib/formation/f2618Checks';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { hitsCount, timeframeForForm, type ScanHit } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';

const frm = (id: string, name: string, body: () => void) => test(name, { tag: `@${id}` }, body);

const point = (i: number, price: number) => ({ time: 1000 + i * 100, price });

/** ABCD im Aufbau (Verkauf): A, B, C bestätigt, D fehlt; eine Zone, eine Verhältnis-Linie */
const forming: Candidate = {
  code: 'ABCD',
  side: 'sell',
  tf: 'H4',
  points: { A: point(0, 10), B: point(1, 20), C: point(2, 15) },
  verdict: 'forming',
  checks: [],
  drawings: [
    { id: 'Z-1', tool: 'zigzag', anchors: [point(0, 10), point(1, 20), point(2, 15)], rules: ['ABCD-01'], side: 'sell' },
    { id: 'Z-2', tool: 'zone', anchors: [point(2, 24), { time: 1500, price: 26 }], rules: ['ABCD-09'], side: 'sell' },
    { id: 'Z-3', tool: 'fib', anchors: [point(0, 10), point(1, 20)], levels: [0.5, -0.272], rules: ['ABCD-04'], side: 'sell' },
  ],
};

const layout = (candidate: Candidate, x: (time: number) => number | null = (time) => (time - 1000) / 2) =>
  layoutDrawings({
    candidate,
    form: 'ABCD',
    width: 500,
    lastBar: { time: 1500, close: 22 },
    x,
    y: (price) => 300 - price * 10,
    yRsi: (value) => 400 - value,
    text: (key) => key,
    fmt: (n) => String(n),
  });

test.describe('Zeichnungen einer Formation im Aufbau', () => {
  frm('FRM-20', 'bestätigte Punkte fest, Weg zum fehlenden D gestrichelt, D als offener Kreis mit Fragezeichen', () => {
    const zig = layout(forming).find((g) => g.id === 'Z-1')!;
    const lines = zig.prims.filter((p) => p.kind === 'line');
    expect(lines.map((l) => l.kind === 'line' && Boolean(l.dashed))).toEqual([false, false, true]);
    const open = zig.prims.find((p) => p.kind === 'circle' && p.open);
    expect(open).toMatchObject({ kind: 'circle', x: 150, y: 50, open: true });
    expect(zig.prims.some((p) => p.kind === 'text' && p.text === 'D?')).toBe(true);
    expect(zig.prims.filter((p) => p.kind === 'text').map((p) => p.kind === 'text' && p.text).sort()).toEqual(['25', 'A', 'B', 'C', 'D?']);
  });

  // A5.5 (2026-11-05): auch ein gemessenes, nicht erreichtes D zeigt das erwartete D am Zielniveau (C plus Dauer von AB)
  frm('FRM-20', 'D vorhanden, aber nicht erreicht: der Weg läuft gestrichelt zum erwarteten D, das als offener Kreis steht', () => {
    const open: Candidate = { ...forming, points: { ...forming.points, D: point(3, 24) } };
    const zig = layout(open).find((g) => g.id === 'Z-1')!;
    expect(zig.prims.find((p) => p.kind === 'circle' && p.open)).toMatchObject({ x: 150, y: 50 });
    expect(zig.prims.some((p) => p.kind === 'text' && p.text === 'D?')).toBe(true);
  });

  frm('FRM-20', 'gleiche Beschriftung auf gleicher Höhe nur einmal, nahe Beschriftungen mindestens 12 px auseinander', () => {
    const twice: Candidate = {
      ...forming,
      drawings: [
        { id: 'Z-3', tool: 'fib', anchors: [point(0, 10), point(1, 20)], levels: [0.5, 0.52], rules: [], side: 'sell' },
        { id: 'Z-4', tool: 'fib', anchors: [point(0, 10), point(1, 20)], levels: [0.5], rules: [], side: 'sell' },
      ],
    };
    const labels = layout(twice).flatMap((g) => g.prims.filter((p) => p.kind === 'text'));
    expect(labels.map((p) => p.kind === 'text' && p.text)).toEqual(['AB 0.5', 'AB 0.52']);
    const ys = labels.map((p) => (p.kind === 'text' ? p.y : 0)).sort((a, b) => a - b);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(12);
  });

  frm('FRM-20', 'Zone heißt „mögliche Zone“, solange D fehlt', () => {
    const zone = layout(forming).find((g) => g.id === 'Z-2')!;
    expect(zone.prims.some((p) => p.kind === 'text' && p.text === 'formation.draw.zonePossible')).toBe(true);
    const done = layout({ ...forming, verdict: 'valid', points: { ...forming.points, D: point(3, 24) } }).find((g) => g.id === 'Z-2')!;
    expect(done.prims.some((p) => p.kind === 'text' && p.text === 'formation.draw.zone')).toBe(true);
  });

  frm('FRM-20', 'Verhältnis-Linien: Preis = Ende + Level × (Start − Ende), mit Beschriftung am rechten Rand', () => {
    const fib = layout(forming).find((g) => g.id === 'Z-3')!;
    const ys = fib.prims.filter((p) => p.kind === 'line').map((p) => (p.kind === 'line' ? p.y1 : null));
    // Start 10, Ende 20: Level 0,5 → 15 (y 150), Level −0,272 → 22,72 (y 72.8)
    expect(ys[0]).toBeCloseTo(150, 5);
    expect(ys[1]).toBeCloseTo(72.8, 5);
    expect(fib.prims.filter((p) => p.kind === 'text').map((p) => p.kind === 'text' && p.text)).toEqual(['AB 0.5', 'AB -0.272']);
  });

  frm('FRM-20', 'jede Gruppe trägt die Bedingungs-IDs für den Hover', () => {
    expect(layout(forming).map((g) => [g.id, g.rules, g.pane])).toEqual([
      ['Z-1', ['ABCD-01'], 'price'],
      ['Z-2', ['ABCD-09'], 'price'],
      ['Z-3', ['ABCD-04'], 'price'],
    ]);
  });
});

test.describe('Trendbasierte Fib-Extension (fibExt)', () => {
  /** A 10, B 20, C 15: Level 1 = C + (B − A) = 25, Level 1,618 = 15 + 16,18 = 31,18 */
  const abc = (levels: number[], anchors = [point(0, 10), point(1, 20), point(2, 15)], tool: 'fib' | 'fibExt' = 'fibExt'): Candidate => ({
    ...forming,
    points: { A: point(0, 10), B: point(1, 20), C: point(2, 15) },
    drawings: [{ id: 'Z-E', tool, anchors, levels, rules: ['ABCD-04'], side: 'sell' }],
  });

  frm('FRM-20', 'drei Anker: Level 1 liegt bei C + (B − A) und die Linie beginnt bei C', () => {
    const line = layout(abc([1, 1.618])).flatMap((g) => g.prims.filter((p) => p.kind === 'line'));
    expect(line.map((p) => (p.kind === 'line' ? p.y1 : null))).toEqual([expect.closeTo(50, 5), expect.closeTo(-11.8, 5)]);
    expect(line.map((p) => (p.kind === 'line' ? p.x1 : null))).toEqual([100, 100]);
  });

  frm('FRM-20', 'die Preisachse weitet sich auf dieselben Preise aus', () => {
    const range = drawingPriceRange(abc([1, 1.618]));
    expect(range?.min).toBeCloseTo(25, 5);
    expect(range?.max).toBeCloseTo(31.18, 5);
  });

  frm('FRM-20', 'fehlt der Pixelwert von C, beginnt die Linie bei B und der Preis bleibt 25', () => {
    const line = layout(abc([1]), (time) => (time === 1200 ? null : (time - 1000) / 2)).flatMap((g) => g.prims.filter((p) => p.kind === 'line'));
    expect(line.map((p) => (p.kind === 'line' ? [p.x1, p.y1] : null))).toEqual([[50, expect.closeTo(50, 5)]]);
  });

  frm('FRM-20', 'ein einfaches fib mit drei Ankern ignoriert C: Level 1 liegt bei A (10)', () => {
    const fib = abc([1], [point(0, 10), point(1, 20), point(2, 15)], 'fib');
    const line = layout(fib).flatMap((g) => g.prims.filter((p) => p.kind === 'line'));
    expect(line.map((p) => (p.kind === 'line' ? p.y1 : null))).toEqual([expect.closeTo(200, 5)]);
    expect(drawingPriceRange(fib)).toEqual({ min: 10, max: 10 });
  });

  frm('FRM-20', 'zwei Anker rechnen weiter Ende + Level × (Start − Ende): Level −0,272 → 22,72', () => {
    const line = layout(abc([-0.272], [point(0, 10), point(1, 20)])).flatMap((g) => g.prims.filter((p) => p.kind === 'line'));
    expect(line.map((p) => (p.kind === 'line' ? p.y1 : null))).toEqual([expect.closeTo(72.8, 5)]);
    expect(drawingPriceRange(abc([-0.272], [point(0, 10), point(1, 20)]))?.min).toBeCloseTo(22.72, 5);
  });
});

test.describe('Texte der Checkliste stimmen mit der Messung überein', () => {
  frm('FRM-19', 'GAR-04 nennt 0,618 (nicht 0,382), BAT-05 nennt 0,5 (nicht 0,45)', () => {
    expect(ruleText('de', 'GAR-04')).toBe('C erreicht Fib 0,618 Korrektur von AB');
    expect(ruleText('en', 'GAR-04')).toBe('C reaches the Fib 0.618 correction of AB');
    expect(ruleText('tr', 'GAR-04')).toBe('C, AB’nin Fib 0,618 düzeltmesine ulaşır');
    expect(ruleText('de', 'BAT-05')).toBe('B erreicht Fib 0,5 von XA');
    expect(ruleText('en', 'BAT-05')).toBe('B reaches Fib 0.5 of XA');
    expect(ruleText('tr', 'BAT-05')).toBe('B, XA’nın Fib 0,5’ine ulaşır');
  });

  frm('FRM-19', 'CDT-06 nennt den Trend beim Anlauf zu H2 und dass er seit H1 nicht gedreht hat, nicht die Reihenfolge der Punkte', () => {
    expect(ruleText('de', 'CDT-06')).toBe('Trend beim Anlauf zu H2 läuft zur Zone hin und hat seit H1 nicht gedreht');
    expect(ruleText('en', 'CDT-06')).toBe('The trend on the approach to H2 runs toward the zone and has not turned since H1');
    expect(ruleText('tr', 'CDT-06')).toBe('H2’ye yaklaşırken trend bölgeye doğru, H1’den beri dönmedi');
  });

  frm('FRM-19', 'Jede Libra-Bedingung hat einen Kurztext in tr, en und de; LIB-12 nennt die Einstiegskante', () => {
    const missing = LIB_CHECK_IDS.flatMap((id) => (['tr', 'en', 'de'] as const).filter((locale) => ruleText(locale, id) === null).map((locale) => `${id} ${locale}`));
    expect(missing).toEqual([]);
    expect(ruleText('de', 'LIB-12')).toBe('Preis berührt die Einstiegskante (Zone oder Fib 0,786)');
    expect(ruleText('en', 'LIB-12')).toBe('Price touches the entry edge (zone or Fib 0.786)');
    expect(ruleText('tr', 'LIB-12')).toBe('Fiyat giriş kenarına dokunur (bölge veya Fib 0,786)');
  });

  frm('FRM-19', 'Jede Kopf-Schulter-Bedingung hat einen Kurztext in tr, en und de', () => {
    const missing = OBO_CHECK_IDS.flatMap((id) => (['tr', 'en', 'de'] as const).filter((locale) => ruleText(locale, id) === null).map((locale) => `${id} ${locale}`));
    expect(missing).toEqual([]);
  });

  frm('FRM-19', 'Jede Trendfortsetzungs-Bedingung hat einen Kurztext in tr, en und de', () => {
    const missing = TDF_CHECK_IDS.flatMap((id) => (['tr', 'en', 'de'] as const).filter((locale) => ruleText(locale, id) === null).map((locale) => `${id} ${locale}`));
    expect(missing).toEqual([]);
  });

  frm('FRM-19', 'Jede 2618-Bedingung hat einen Kurztext in tr, en und de', () => {
    const missing = F2618_CHECK_IDS.flatMap((id) => (['tr', 'en', 'de'] as const).filter((locale) => ruleText(locale, id) === null).map((locale) => `${id} ${locale}`));
    expect(missing).toEqual([]);
  });

  frm('FRM-19', 'GAR-10, BAT-11, BUT-12, CRB-12 und CYP-09 messen „D in einer Zone“ und sagen es', () => {
    for (const id of ['GAR-10', 'BAT-11', 'BUT-12', 'CRB-12', 'CYP-09']) {
      expect(ruleText('de', id)).toBe('D liegt in einer Zone');
      expect(ruleText('en', id)).toBe('D lies inside a zone');
      expect(ruleText('tr', id)).toBe('D bir bölgenin içinde');
    }
  });

  frm('FRM-19', 'CYP-10 nennt den bereits berührten Libra-Einstieg', () => {
    expect(ruleText('de', 'CYP-10')).toBe('Einstieg fällt mit einem bereits berührten Libra-Einstieg zusammen');
    expect(ruleText('en', 'CYP-10')).toBe('The entry coincides with a Libra entry that price has touched');
    expect(ruleText('tr', 'CYP-10')).toBe('Giriş, fiyatın dokunduğu bir Libra girişiyle çakışır');
  });
});

const hit = (form: ScanHit['form'], tf: ScanHit['tf'], verdict: Candidate['verdict']): ScanHit => ({
  form,
  tf,
  candidate: { ...forming, code: form, tf, verdict },
});

test.describe('Treffer zählen und Zeiteinheit wählen', () => {
  const hits = [hit('GAR', 'H4', 'valid'), hit('GAR', 'H1', 'forming'), hit('GAR', 'D1', 'invalid'), hit('BAT', 'M15', 'valid')];

  frm('FRM-18', 'ungültige Treffer zählen nicht', () => {
    expect(hitsCount(hits, { form: 'GAR' })).toBe(2);
    expect(hitsCount(hits, { tf: 'D1' })).toBe(0);
    expect(hitsCount(hits, { tf: 'M15' })).toBe(1);
  });

  frm('FRM-18', 'Klick auf eine Formation: eigene Zeiteinheit bleibt, sonst die höchste mit Treffer', () => {
    expect(timeframeForForm(hits, 'GAR', 'H1')).toBe('H1');
    expect(timeframeForForm(hits, 'GAR', 'M15')).toBe('H4');
    expect(timeframeForForm(hits, 'BAT', 'D1')).toBe('M15');
    expect(timeframeForForm(hits, 'CRB', 'H4')).toBe('H4');
  });
});

const pt = (i: number) => point(i, 10 + i);
const chk = (id: string, state: 'met' | 'unmet' | 'unmeasurable') => ({ id, kind: 'required' as const, status: 'confirmed' as const, state, drawings: [] });
/** Treffer im Aufbau mit den genannten Punkten und Prüfzuständen */
const formingWith = (form: ScanHit['form'], tf: ScanHit['tf'], names: string[], checks: ReturnType<typeof chk>[] = []): ScanHit => ({
  form,
  tf,
  candidate: { ...forming, code: form, tf, verdict: 'forming', points: Object.fromEntries(names.map((n, i) => [n, pt(i)])), checks },
});

test.describe('Im Aufbau zählt erst ab dem vorletzten Punkt', () => {
  frm('FRM-18', 'Harmonik und Doppeltop: ohne vorletzten Punkt (C bzw. N) zählt der Treffer nicht, mit ihm zählt er', () => {
    expect(hitsCount([formingWith('GAR', 'H4', ['A', 'B'])], { form: 'GAR' })).toBe(0);
    expect(hitsCount([formingWith('GAR', 'H4', ['A', 'B', 'C'])], { form: 'GAR' })).toBe(1);
    expect(hitsCount([formingWith('CDT', 'H1', ['H1', 'T'])], { form: 'CDT' })).toBe(0);
    expect(hitsCount([formingWith('CDT', 'H1', ['H1', 'T', 'N'])], { form: 'CDT' })).toBe(1);
  });

  frm('FRM-18', 'Libra: P3 zählt erst, wenn es ein fertiges Fraktal ist (LIB-04 nicht „nicht erfüllt“)', () => {
    const names = ['P1', 'P2', 'C', 'P3', 'E'];
    expect(hitsCount([formingWith('LIB', 'H4', names, [chk('LIB-04', 'unmet')])], { form: 'LIB' })).toBe(0);
    expect(hitsCount([formingWith('LIB', 'H4', names, [chk('LIB-04', 'met')])], { form: 'LIB' })).toBe(1);
    expect(hitsCount([formingWith('LIB', 'H4', ['P1', 'P2', 'C'], [chk('LIB-04', 'met')])], { form: 'LIB' })).toBe(0);
  });

  frm('FRM-18', 'Kopf-Schulter: die rechte Schulter zählt erst fertig (OBO-02 nicht „nicht messbar“)', () => {
    const names = ['LS', 'K', 'N1', 'N2', 'RS'];
    expect(hitsCount([formingWith('OBO', 'H4', names, [chk('OBO-02', 'unmeasurable')])], { form: 'OBO' })).toBe(0);
    expect(hitsCount([formingWith('OBO', 'H4', names, [chk('OBO-02', 'met')])], { form: 'OBO' })).toBe(1);
    expect(hitsCount([formingWith('OBO', 'H4', ['LS', 'K', 'N1'], [chk('OBO-02', 'met')])], { form: 'OBO' })).toBe(0);
  });

  frm('FRM-18', 'gültige Treffer zählen auch ohne die Prüfung des vorletzten Punktes; ein nicht zählender Treffer gibt keinen Sprung', () => {
    expect(hitsCount([hit('OBO', 'H4', 'valid')], { form: 'OBO' })).toBe(1);
    const early = [formingWith('OBO', 'H1', ['LS', 'K'], [chk('OBO-02', 'unmeasurable')]), hit('OBO', 'D1', 'valid')];
    expect(timeframeForForm(early, 'OBO', 'M15')).toBe('D1');
    expect(timeframeForForm([early[0]], 'OBO', 'M15')).toBe('M15');
  });
});

test.describe('Laufende Kerze nur zur Anzeige', () => {
  const bar = (time: number, open: number, high: number, low: number, close: number): Bar => ({ time, open, high, low, close });
  const rates = { bars: [bar(0, 10, 12, 9, 11), bar(100, 11, 13, 10, 12)], liveFrom: 100 };

  frm('FRM-31', 'Preis innerhalb der Kerze setzt nur den Schluss', () => {
    expect(runningBar(rates, 12.5)).toEqual(bar(100, 11, 13, 10, 12.5));
  });

  frm('FRM-31', 'Preis über dem High oder unter dem Low erweitert die Kerze', () => {
    expect(runningBar(rates, 14)).toEqual(bar(100, 11, 14, 10, 14));
    expect(runningBar(rates, 8)).toEqual(bar(100, 11, 13, 8, 8));
  });

  frm('FRM-31', 'ohne laufende Kerze oder ohne Preis: null', () => {
    expect(runningBar({ ...rates, liveFrom: null }, 12)).toBeNull();
    expect(runningBar({ ...rates, liveFrom: 50 }, 12)).toBeNull();
    expect(runningBar(rates, null)).toBeNull();
    expect(runningBar(rates, 0)).toBeNull();
    expect(runningBar(null, 12)).toBeNull();
  });
});

test.describe('Gemessener, aber gehaltener Endpunkt (pointHeld)', () => {
  /** OBO: Bruch B gemessen, das Urteil bleibt „im Aufbau“; B steht nicht in `points`, die Lage trägt `heldPoint` */
  const held: Candidate = {
    code: 'OBO',
    side: 'sell',
    tf: 'H4',
    points: { LS: point(0, 10), K: point(1, 20), RS: point(2, 15) },
    verdict: 'forming',
    pointHeld: true,
    heldPoint: point(3, 12),
    checks: [],
    drawings: [{ id: 'Z-1', tool: 'zigzag', anchors: [point(0, 10), point(1, 20), point(2, 15)], rules: ['OBO-01'], side: 'sell' }],
  };
  const heldLayout = (c: Candidate) =>
    layoutDrawings({
      candidate: c,
      form: 'OBO',
      width: 500,
      lastBar: { time: 1500, close: 22 },
      x: (time) => (time - 1000) / 2,
      y: (price) => 300 - price * 10,
      yRsi: (value) => 400 - value,
      text: (key) => key,
      fmt: (n) => String(n),
    });

  frm('FRM-20', 'B gemessen und gehalten: durchgezogen an der Bruchkerze, Name „B“ ohne Fragezeichen, kein offener Kreis', () => {
    const zig = heldLayout(held).find((g) => g.id === 'Z-1')!;
    expect(zig.prims.some((p) => p.kind === 'text' && p.text === 'B?')).toBe(false);
    expect(zig.prims.some((p) => p.kind === 'circle' && p.open)).toBe(false);
    expect(zig.prims.filter((p) => p.kind === 'line').every((l) => l.kind === 'line' && !l.dashed)).toBe(true);
    expect(zig.prims.find((p) => p.kind === 'text' && p.text === 'B')).toBeDefined();
    expect(zig.prims.filter((p) => p.kind === 'circle').some((p) => p.kind === 'circle' && p.x === 150 && p.y === 180 && !p.open)).toBe(true);
  });

  frm('FRM-20', 'Zickzack endet in einer Zielprojektion (Trendfortsetzung): B steht als Punkt mit Namen, aber ohne Strich vom Ziel', () => {
    const tdf: Candidate = { ...held, code: 'TDF', drawings: [{ id: 'Z-1', tool: 'zigzag', anchors: [point(0, 10), point(1, 20), point(2, 30)], rules: ['TDF-01'], side: 'sell' }] };
    const zig = layoutDrawings({ candidate: tdf, form: 'TDF', width: 500, lastBar: { time: 1500, close: 22 }, x: (time) => (time - 1000) / 2, y: (price) => 300 - price * 10, yRsi: (v) => 400 - v, text: (key) => key, fmt: (n) => String(n) }).find((g) => g.id === 'Z-1')!;
    expect(zig.prims.filter((p) => p.kind === 'line')).toHaveLength(2);
    expect(zig.prims.some((p) => p.kind === 'text' && p.text === 'B')).toBe(true);
  });

  frm('FRM-20', 'ohne gehaltenen Punkt bleibt der offene Weg zu „B?“', () => {
    const { heldPoint: _h, pointHeld: _p, ...open } = held;
    const zig = heldLayout(open).find((g) => g.id === 'Z-1')!;
    expect(zig.prims.some((p) => p.kind === 'text' && p.text === 'B?')).toBe(true);
  });
});
