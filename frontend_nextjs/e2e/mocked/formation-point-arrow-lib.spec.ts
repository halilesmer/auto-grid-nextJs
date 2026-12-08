/**
 * Abstandspfeil der Formationen, deren Endpunkt nicht D ist (CDT, Libra, Kopf-Schulter, Trendfortsetzung, 2618; 1208-A3), ohne Browser:
 * Giriş seviyesi (`pendingEntryOf`), Ring, Notiz, Pfeil mit 30 % Neigung (auch bei den Harmoniken) und die Hinweise in tr, en und de.
 * FRM-49 D-Pfeil vor dem D
 */
import { expect, test } from '@playwright/test';
import { pendingEntryOf } from '../../src/lib/formation/entryLevel';
import { ARROW_SLANT, expectedD, layoutExpectedD } from '../../src/lib/formation/drawingLayout';
import { layoutDArrow, type DArrowModel } from '../../src/lib/formation/dArrow';
import { DEFAULT_ENTRY_SETTINGS, type EntrySettings } from '../../src/lib/formation/entrySettings';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { pipOf } from '../../src/lib/formation/xabcd';
import type { Candidate } from '../../src/lib/formation/types';
import type { ScanFormation } from '../../src/lib/formation/scan';
import { translate } from '../../src/i18n/translate';
import type { Lang } from '../fixtures/i18n';
import { H4, loadPointCase, POINT_CASES, type PointCase } from '../fixtures/formation-point-arrow';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-49' }, fn);
const PX_PER_PIP = 4;

interface Built {
  candidate: Candidate;
  model: DArrowModel | null;
  close: number;
  lastTime: number;
  width: number;
  pip: number;
  x: (time: number) => number;
  y: (price: number) => number;
}

function layout(candidate: Candidate, form: ScanFormation, last: { time: number; close: number }, pip: number, over: { lang?: Lang; width?: number; opts?: EntrySettings; live?: number } = {}): Built {
  const x = (time: number) => 400 + ((time - last.time) / H4) * 8;
  const y = (price: number) => 600 - ((price - last.close) / pip) * PX_PER_PIP;
  const width = over.width ?? 2000;
  const lang = over.lang ?? 'tr';
  const model = layoutDArrow({
    candidate,
    form,
    width,
    lastBar: { time: last.time, close: last.close },
    barSec: H4,
    pip,
    x,
    y,
    text: (key, params) => translate(lang, key as never, params),
    fmt: (n) => String(Number(n.toFixed(5))),
    ratio: (n) => n.toFixed(3),
    pips: (n) => n.toFixed(1),
    ruleName: (id) => ruleText(lang, id) ?? id,
    opts: over.opts ?? DEFAULT_ENTRY_SETTINGS,
    live: over.live ?? null,
  });
  return { candidate, model, close: last.close, lastTime: last.time, width, pip, x, y };
}

function build(c: PointCase, over: Parameters<typeof layout>[4] = {}): Built {
  const { fixture, candidate, last } = loadPointCase(c);
  return layout(candidate, c.form, last, pipOf(fixture.symbol), over);
}

const need = (m: DArrowModel | null): DArrowModel => {
  expect(m).not.toBeNull();
  return m!;
};

/** Waagerechter Weg = 30 % des senkrechten, Beginn auf Höhe des Kurses, Spitze 8 px vor dem Ring auf derselben Geraden */
function expectSlant(m: DArrowModel, fromY: number, ringX: number, ringY: number) {
  const a = m.arrow!;
  expect(a.y1).toBeCloseTo(fromY, 6);
  expect(a.x1).toBeCloseTo(ringX - ARROW_SLANT * Math.abs(ringY - fromY), 6);
  expect(Math.abs(a.y2 - ringY)).toBeCloseTo(8, 6);
  expect(Math.abs(a.x2 - a.x1) / Math.abs(a.y2 - a.y1)).toBeCloseTo(ARROW_SLANT, 6);
}

const zoneEdge = (c: Candidate, id: string, pick: 'min' | 'max') => Math[pick](...c.drawings.find((d) => d.id === id)!.anchors.map((a) => a.price));

test.describe('FRM-49 Abstandspfeil ohne D', () => {
  const LEVELS: { key: keyof typeof POINT_CASES; label: string; note: string | null; level: (c: Candidate) => number | null }[] = [
    { key: 'f2618', label: 'K?', note: null, level: (c) => c.trade!.entry },
    { key: 'lib', label: 'K?', note: null, level: (c) => c.trade!.entry },
    { key: 'cdtRsi', label: 'H2?', note: null, level: (c) => zoneEdge(c, 'Z-CDT-01', 'max') },
    { key: 'cdtNoRsi', label: 'H2?', note: null, level: (c) => zoneEdge(c, 'Z-CDT-01', 'min') },
    { key: 'obo', label: 'B?', note: 'kapanış', level: () => null },
    { key: 'tdf', label: 'B?', note: 'kapanış', level: (c) => zoneEdge(c, 'Z-TDF-04', c.side === 'buy' ? 'max' : 'min') },
  ];

  for (const k of LEVELS) {
    const c = POINT_CASES[k.key];
    frm(`${c.name}: Ring „${k.label}“ am Einstiegsniveau, Pfeil mit 30 % Neigung, Pips und Giriş çizgisi`, () => {
      const r = build(c);
      expect(r.candidate.verdict).toBe('forming');
      const m = need(r.model);
      expect(['wait', 'near']).toContain(m.state);
      const marker = m.marker!;
      expect(marker.label).toBe(k.label);
      expect(marker.note).toBe(k.note);
      const price = m.entryPrice!;
      const level = k.level(r.candidate);
      // schräge Linie (Nacken): Preis der nächsten Kerze, der Ring sitzt weiter rechts auf der Linie (eigener Test)
      if (level !== null) {
        expect(price).toBeCloseTo(level, 8);
        expect(marker.y).toBeCloseTo(r.y(price), 6);
      }
      expect(marker.x).toBeGreaterThanOrEqual(r.x(r.lastTime + H4));
      expectSlant(m, r.y(r.close), marker.x, marker.y);
      const pips = (Math.abs(r.close - price) / r.pip).toFixed(1);
      expect(m.arrowLabel!.text).toBe(`${pips} pip`);
      expect(m.level!.label).toBe('Giriş');
      expect(m.level!.dashed).toBe(true);
      // die Trefferfläche des Hovers enthält den Ring samt Name und Notiz
      expect(marker.x).toBeGreaterThan(m.hit.x);
      expect(marker.x).toBeLessThan(m.hit.x + m.hit.w);
      for (const py of [marker.y, marker.labelY, marker.noteY]) {
        expect(py).toBeGreaterThan(m.hit.y);
        expect(py).toBeLessThan(m.hit.y + m.hit.h);
      }
      expect(m.tip.title).toBe(`${k.label.slice(0, -1)} bekleniyor · ${r.candidate.side === 'buy' ? 'Alış' : 'Satış'}`);
      expect(m.tip.meta).toContain(`kalan ${pips} pip`);
      // dieselbe Quelle für erwarteten Endpunkt und Abzeichen
      const exp = expectedD(r.candidate, c.form, { time: r.lastTime, step: H4 })!;
      if (level !== null) expect(exp.price).toBeCloseTo(price, 8);
      const d = layoutExpectedD({ items: [{ id: 'a', form: c.form, candidate: r.candidate }], selectedId: 'a', width: r.width, height: 2000, lastTime: r.lastTime, barSec: H4, close: r.close, atr: null, x: r.x, y: r.y, text: (key) => translate('tr', key as never), fmt: String, opts: DEFAULT_ENTRY_SETTINGS });
      expect(d.badges).toHaveLength(1);
      expect(d.badges[0].x).toBeCloseTo(marker.x, 6);
      expect(d.badges[0].y).toBeCloseTo(marker.y, 6);
      expect(d.badges[0].label).toBe(`${translate('tr', `formation.form.${c.form}`)} · oluşuyor`);
    });
  }

  frm('die Hinweise nennen je Formation den Weg zum Einstieg (tr)', () => {
    const body = (key: keyof typeof POINT_CASES) => need(build(POINT_CASES[key]).model).tip.body;
    expect(body('f2618')).toMatch(/^Fiyat impuls bacağının 0,618 seviyesine \(.+\) dokunursa (Alış|Satış) girişi olur\.$/);
    expect(body('lib')).toMatch(/^Fiyat seçilen giriş kenarına \(.+\) dokunursa (Alış|Satış) girişi olur\.$/);
    expect(body('cdtRsi')).toMatch(/H1 bölgesine .+ dokunursa .+ girişi olur\. RSI sinyali H1’de var\.$/);
    expect(body('cdtNoRsi')).toMatch(/bir dönüş mumu kapanırsa .+ girişi olur \(H1’de RSI sinyali yok\)\.$/);
    expect(body('obo')).toMatch(/^Bir mum boyun çizgisinin \(.+\) altında kapanırsa Satış girişi olur\. Dokunmak yetmez\.$/);
    expect(body('tdf')).toMatch(/H1 bölgesinin alt kenarının \(.+\) altında kapanırsa Satış girişi olur\. Dokunmak yetmez\.$/);
  });

  frm('Texte in en und de', () => {
    expect(need(build(POINT_CASES.obo, { lang: 'en' }).model).tip.title).toBe('Waiting for B · Sell');
    expect(need(build(POINT_CASES.obo, { lang: 'en' }).model).marker!.note).toBe('close');
    expect(need(build(POINT_CASES.obo, { lang: 'de' }).model).tip.title).toBe('B abwarten · Verkauf');
    expect(need(build(POINT_CASES.cdtWait, { lang: 'de' }).model).marker!.note).toBe('Umkehrkerze abwarten');
  });

  frm('CDT berührt ohne Einstieg (A3.3): kein Pfeil, der Ring „H2?“ bleibt mit Notiz', () => {
    const r = build(POINT_CASES.cdtWait);
    expect(r.candidate.verdict).toBe('forming');
    expect(r.candidate.trade!.reason.entry).toBe('CDT-13');
    const m = need(r.model);
    expect(m.state).toBe('signal');
    expect(m.arrow).toBeNull();
    expect(m.arrowLabel).toBeNull();
    expect(m.marker!.label).toBe('H2?');
    expect(m.marker!.note).toBe('dönüş mumu bekleniyor');
    expect(m.tip.title).toBe('H2 · dönüş mumu bekleniyor · Satış');
    expect(m.tip.body).toMatch(/H1 bölgesine \(.+\) dokundu\./);
    expect(m.tip.meta).toContain('kalan 0.0 pip');
    expect(m.tag!.sub).toBe('dönüş mumu bekleniyor');
  });

  frm('schräge Nackenlinie: Ring und Giriş çizgisi liegen auf der Linie an der Stelle des Rings', () => {
    const r = build(POINT_CASES.obo);
    const m = need(r.model);
    const [n1, n2] = r.candidate.drawings.find((d) => d.id === 'Z-OBO-02')!.anchors;
    const priceAt = (px: number) => {
      const time = r.lastTime + ((px - r.x(r.lastTime)) / 8) * H4;
      return n1.price + ((n2.price - n1.price) * (time - n1.time)) / (n2.time - n1.time);
    };
    expect(Math.abs(m.marker!.y - r.y(priceAt(m.marker!.x)))).toBeLessThan(1);
    expect(m.level!.y1!).toBeCloseTo(r.y(priceAt(m.level!.x1)), 5);
    expect(m.level!.mid!.y).toBeCloseTo(r.y(priceAt(m.level!.mid!.x)), 5);
    expect(m.level!.y2!).toBeCloseTo(r.y(priceAt(m.level!.x2)), 5);
    // Preis, Pips und Achse gelten für die nächste Kerze und wandern nicht mit Zoom oder Verschieben
    expect(m.entryPrice!).toBeCloseTo(priceAt(r.x(r.lastTime) + 8), 8);
    for (const width of [420, 100]) expect(need(build(POINT_CASES.obo, { width }).model).entryPrice!).toBeCloseTo(m.entryPrice!, 10);
  });

  frm('TDF mit offener Form: der Hinweis sagt, dass sie erst fertig werden muss; nach einem Bruch wartet nichts mehr', () => {
    const r = build(POINT_CASES.tdfOpen);
    expect(r.candidate.checks.find((k) => k.id === 'TDF-04')!.state).toBe('unmeasurable');
    expect(need(r.model).tip.body).toMatch(/Dokunmak yetmez\. Şekil henüz tamamlanmadı/);
    expect(pendingEntryOf({ ...r.candidate, trade: { ...r.candidate.trade!, entry: 1 } }, 'TDF')).toBeNull();
  });

  frm('Kurs fast am Niveau: der Pfeil zeigt weiter zum Ring', () => {
    const base = build(POINT_CASES.f2618);
    const level = base.model!.entryPrice!;
    for (const pips of [-0.5, 0.5]) {
      const live = level + pips * base.pip;
      const m = need(build(POINT_CASES.f2618, { live }).model);
      // 0,5 Pips = 2 px: Spitze zwischen Beginn und Ring
      expect(Math.sign(m.arrow!.y2 - m.arrow!.y1)).toBe(Math.sign(m.marker!.y - m.arrow!.y1));
      expect(Math.abs(m.marker!.y - m.arrow!.y2)).toBeCloseTo(1, 6);
    }
  });

  frm('Flaggenlinie (TDF) ist schräg: der Preis folgt der oberen Linie, ein Schluss jenseits beendet das Warten', () => {
    const t0 = 1_000_000;
    const candidate: Candidate = {
      code: 'TDF', side: 'buy', tf: 'H4', verdict: 'forming', points: {}, checks: [],
      drawings: [{ id: 'Z-TDF-01a', tool: 'trendline', anchors: [{ time: t0, price: 1.2 }, { time: t0 + 10 * H4, price: 1.19 }], rules: [], side: 'buy' }],
    };
    const p = pendingEntryOf(candidate, 'TDF')!;
    expect(p.sloped).toBe(true);
    expect(p.priceAt(t0 + 20 * H4)).toBeCloseTo(1.18, 8);
    const below = layout(candidate, 'TDF', { time: t0 + 20 * H4, close: 1.17 }, 0.0001);
    expect(need(below.model).marker!.label).toBe('B?');
    expect(need(below.model).tip.body).toContain('bayrağın üst çizgisinin');
    expect(layout(candidate, 'TDF', { time: t0 + 20 * H4, close: 1.185 }, 0.0001).model).toBeNull();
  });

  frm('„D? bölgesi“ sammelt nur D-Niveaus: zwei nahe Einstiege ohne D bilden kein Band', () => {
    const r = build(POINT_CASES.lib);
    const item = (id: string) => ({ id, form: 'LIB' as const, candidate: r.candidate });
    const d = layoutExpectedD({ items: [item('a'), item('b')], selectedId: 'a', width: r.width, height: 2000, lastTime: r.lastTime, barSec: H4, close: r.close, atr: 1, x: r.x, y: r.y, text: String, fmt: String });
    expect(d.badges).toHaveLength(2);
    expect(d.bands).toHaveLength(0);
  });

  frm('ungültig und fertig zeigen bei diesen Formationen kein Modell', () => {
    const r = build(POINT_CASES.lib);
    for (const verdict of ['invalid', 'valid'] as const) {
      expect(layout({ ...r.candidate, verdict }, 'LIB', { time: r.lastTime, close: r.close }, r.pip).model).toBeNull();
    }
  });

  frm('Einstellungen gelten auch hier: Live-Kurs als Beginn, Pips aus, Linie erst mit dem Handel, grauer Pfeil', () => {
    const base = build(POINT_CASES.f2618);
    const live = base.close + 5 * base.pip;
    const r = build(POINT_CASES.f2618, { live });
    expect(need(r.model).arrow!.y1).toBeCloseTo(r.y(live), 6);
    const off = need(build(POINT_CASES.f2618, { opts: { ...DEFAULT_ENTRY_SETTINGS, pips: false, entryWhen: 'open', arrowColor: 'gray' } }).model);
    expect(off.arrowLabel).toBeNull();
    expect(off.level).toBeNull();
    expect(off.arrow!.color).toBe('var(--muted-foreground)');
  });

  frm('der Ring rückt am rechten Rand nicht hinaus; der Pfeil behält die Neigung', () => {
    const r = build(POINT_CASES.f2618, { width: 420 });
    const m = need(r.model);
    expect(m.marker!.x).toBe(412);
    expectSlant(m, r.y(r.close), 412, m.marker!.y);
  });
});
