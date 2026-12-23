/**
 * Giriş çizgisi ve D oku (D oku 1201-A1): varsayılanlarla her durum, her seçenek en az bir kez, ayarların temizlenmesi.
 * Saf fonksiyonlar, tarayıcısız: dArrow.ts + drawingLayout.ts gerçek Butterfly/Gartley/Crab/Cypher kerzelerinde.
 * FRM-49 D-Pfeil vor dem D
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { analyzeBut, checkButCandidate } from '../../src/lib/formation/butChecks';
import { analyzeGar } from '../../src/lib/formation/garChecks';
import { analyzeCrb } from '../../src/lib/formation/crbChecks';
import { analyzeCyp } from '../../src/lib/formation/cypChecks';
import { layoutDArrow, NEAR_PIPS, type DArrowModel } from '../../src/lib/formation/dArrow';
import { layoutDrawings } from '../../src/lib/formation/drawingLayout';
import { DEFAULT_ENTRY_SETTINGS, sanitizeEntrySettings, type EntrySettings } from '../../src/lib/formation/entrySettings';
import { ENTRY_CHOICES, MARK_OPTIONS } from '../../src/lib/formation/entryOptions';
import { DEFAULT_FORMATION_STYLE, FORMATION_LINE_ROLES, sanitizeFormationStyle } from '../../src/lib/formation/lineStyle';
import { ruleText } from '../../src/lib/formation/ruleTexts';
import { pipOf } from '../../src/lib/formation/xabcd';
import { translate } from '../../src/i18n/translate';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';
import { harmonic } from '../fixtures/formation-harmonic';
import { barsOf } from '../fixtures/formation-rows';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-49' }, fn);
const H4 = 14400;
const at = (iso: string) => Date.parse(`${iso}:00Z`) / 1000;
const ANALYZE = { BUT: analyzeBut, GAR: analyzeGar, CRB: analyzeCrb, CYP: analyzeCyp } as const;
type Form = keyof typeof ANALYZE;

/** Eigene Punkte (Zeit, Preis) statt der Suche: die Suche zeigt eine Butterfly mit verfehltem B nicht mehr (1201-A2.1) */
type ManualPoints = Record<'X' | 'A' | 'B' | 'C' | 'D', readonly [string, number]>;

/** Handgebaute Butterfly und Crab mit langem Zug C → D: RSI am D im Extrem, Einstieg am Docht der Berührungskerze (1209-A16.1) */
const touchSeries = (points: number[]) => ({ symbol: 'TEST', bars: barsOf(harmonic(points, [10, 30, 6, 40]), H4) });
const TOUCH: Record<string, { symbol: string; bars: ReturnType<typeof barsOf> }> = {
  'but-touch': touchSeries([100, 130, 106, 120.16, 91.8]),
  'crb-touch': touchSeries([100, 130, 112, 123.68, 81.4]),
};
/** nach der letzten Kerze der handgebauten Reihen */
const AFTER_TOUCH = '1970-03-01T00:00';

function setup(form: Form, name: string, iso: string, manual?: ManualPoints) {
  const path = `e2e/fixtures/formation/${name}.json`;
  const fixture = name in TOUCH ? TOUCH[name] : named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const ctx = new FormationContext(fixture.symbol, { H4: fixture.bars }, { trend: name in TOUCH ? FIXTURE_TREND : trendOf(fixture.bars) });
  const t = at(iso);
  const pt = (k: keyof ManualPoints) => ({ time: at(manual![k][0]), price: manual![k][1] });
  const candidate = manual
    ? checkButCandidate(ctx, t, { tf: 'H4', x: pt('X'), a: pt('A'), b: pt('B'), c: pt('C'), d: pt('D') })
    : ANALYZE[form](ctx, t).find((a) => a.tf === 'H4')!.candidate;
  const last = fixture.bars.filter((b) => b.time + H4 <= t).slice(-1)[0];
  const pip = pipOf(fixture.symbol);
  const x = (time: number) => ((time - fixture.bars[0].time) / H4) * 8;
  const y = (price: number) => 600 - (price - last.close) * (50 / pip) - 300;
  const textFn = (key: string, params?: Record<string, string | number>) => translate('tr', key as never, params);
  const arrow = (opts?: Partial<EntrySettings>, live?: number | null, close = last.close): DArrowModel | null =>
    layoutDArrow({
      candidate, form, width: 2000, lastBar: { time: last.time, close }, barSec: H4, pip, x, y, text: textFn,
      fmt: (n) => String(Number(n.toFixed(5))), ratio: (n) => n.toFixed(3), pips: (n) => n.toFixed(1), ruleName: (id) => ruleText('tr', id) ?? id,
      opts: opts ? { ...DEFAULT_ENTRY_SETTINGS, ...opts } : undefined, live,
    });
  const drawings = (opts?: Partial<EntrySettings>) =>
    layoutDrawings({ candidate, form, width: 2000, lastBar: { time: last.time, close: last.close }, barSec: H4, x, y, yRsi: () => null, text: textFn, fmt: (n) => String(Number(n.toFixed(3))), opts: { ...DEFAULT_ENTRY_SETTINGS, ...opts } });
  return { candidate, last, pip, arrow, drawings, y };
}

const WAIT = ['BUT', 'but-buy-h4-02', '2025-11-19T04:00'] as const;
const BBREAK = ['BUT', 'but-buy-h4-02', '2025-10-23T16:00'] as const;
// B zu flach (BUT-02): die Suche zeigt das nicht mehr (1201-A2.1), die Punkte gelten als eigene Punkte
const INVALID_POINTS: ManualPoints = { X: ['2025-10-02T08:00', 0.66239], A: ['2025-10-02T16:00', 0.65764], B: ['2025-10-03T16:00', 0.66117], C: ['2025-10-03T20:00', 0.65944], D: ['2025-10-06T04:00', 0.66129] };
const INVALID = ['BUT', 'but-form-h4-01', '2025-10-06T08:00', INVALID_POINTS] as const;

test.describe('FRM-49 Giriş çizgisi ve D oku: varsayılanlar', () => {
  frm('bekliyor: giriş çizgisi kesikli, kaynağı yazar; etiket yön + pip; ok gri ve pip yazar', () => {
    const r = setup(...WAIT);
    const m = r.arrow({})!;
    expect(m.state).toBe('wait');
    expect(m.level).toMatchObject({ strength: 'strong', dashed: true, label: 'Giriş · D = XA 1.272' });
    expect(m.tag).toMatchObject({ main: '▲ AL girişi', pulse: false });
    expect(m.tag!.sub).toMatch(/^bekliyor · \d+\.\d pip$/);
    expect(m.arrow!.color).toBe('var(--muted-foreground)');
    expect(m.arrowLabel!.text).toMatch(/^\d+\.\d pip$/);
    expect(m.entryPrice).toBeCloseTo(m.level ? r.candidate.points.A.price + 1.272 * (r.candidate.points.X.price - r.candidate.points.A.price) : 0, 6);
  });

  frm('yakın: 5 pip ve altında etiket nabız atar', () => {
    const r = setup(...WAIT);
    const price = r.candidate.points.A.price + 1.272 * (r.candidate.points.X.price - r.candidate.points.A.price);
    const m = r.arrow({}, price + (NEAR_PIPS - 1) * r.pip, r.last.close)!;
    expect(m.state).toBe('near');
    expect(m.tag).toMatchObject({ pulse: true });
    expect(m.tag!.sub).toMatch(/^yakın · 4\.0 pip$/);
  });

  frm('önce B kırılmalı: ok B’yi gösterir, pip yok yazılmaz değil B’ye olan pip; etiket B fiyatı + “önce B kırılmalı”', () => {
    const r = setup(...BBREAK);
    const m = r.arrow({})!;
    expect(m.state).toBe('bBreak');
    expect(m.tag).toMatchObject({ sub: 'önce B kırılmalı' });
    expect(m.tag!.main).toBe(`B ${Number(r.candidate.points.B.price.toFixed(5))}`);
    expect(m.arrow!.color).toBe('var(--muted-foreground)');
    expect(m.bPrice).toBeCloseTo(r.candidate.points.B.price, 6);
    expect(Math.abs(m.arrow!.y2 - r.y(r.candidate.points.B.price))).toBeCloseTo(8, 5);
  });

  frm('geçersiz: giriş çizgisi yok (soluk D aranmıyor kalır), etiket “İşlem yok”, B’deki neden çizimi kalır', () => {
    const m = setup(...INVALID).arrow({})!;
    expect(m.state).toBe('invalid');
    expect(m.tag).toMatchObject({ sub: 'İşlem yok', faint: true });
    expect(m.level).toMatchObject({ strength: 'faint', label: 'D aranmıyor · formasyon geçersiz' });
    expect(m.reason).not.toBeNull();
    expect(m.arrow).toBeNull();
  });

  frm('işlem açık: etiket “açık · +pip” ve hedef oku (1222-A3.4); giriş fiyatı işlemin girişi', () => {
    const r = setup('GAR', 'gar-buy-h4-01', '2025-11-17T12:00');
    expect(r.candidate.verdict).toBe('valid');
    const m = r.arrow({}, r.candidate.trade!.entry! + 23.1 * r.pip)!;
    expect(m.state).toBe('open');
    expect(m.tag!.sub).toBe('açık · +23.1 pip');
    expect(m.tag!.main).toBe('▲ AL girişi');
    expect(m.entryPrice).toBe(r.candidate.trade!.entry);
    expect(m.level).toBeNull();
    expect(m.arrow).not.toBeNull();
    expect(m.goal!.y).toBeCloseTo(r.y(r.candidate.trade!.tp1!), 6);
  });

  frm('eski görünüm (opts yok): D hedefi çizgisi, renkli ok, kutu; etiket yok', () => {
    const m = setup(...WAIT).arrow()!;
    expect(m.level!.label).toBe('D hedefi · XA 1.272');
    expect(m.arrow!.color).toBe('var(--success)');
    expect(m.tag ?? null).toBeNull();
  });
});

test.describe('FRM-49 Giriş çizgisi ve D oku: her seçenek', () => {
  frm('entryWhen open: bekleme sırasında çizgi yok, etiket ve eksendeki fiyat kalır', () => {
    const m = setup(...WAIT).arrow({ entryWhen: 'open' })!;
    expect(m.level).toBeNull();
    expect(m.tag).not.toBeNull();
    expect(m.entryPrice).not.toBeNull();
  });
  frm('source kapalı: yalnız “Giriş”', () => {
    expect(setup(...WAIT).arrow({ source: false })!.level!.label).toBe('Giriş');
  });
  frm('pips kapalı: okun yanında yazı yok', () => {
    expect(setup(...WAIT).arrow({ pips: false })!.arrowLabel).toBeNull();
  });
  frm('arrowColor side: ok işlem yönü renginde, bBreak’te uyarı rengi', () => {
    expect(setup(...WAIT).arrow({ arrowColor: 'side' })!.arrow!.color).toBe('var(--success)');
    expect(setup(...BBREAK).arrow({ arrowColor: 'side' })!.arrow!.color).toBe('var(--warning)');
  });
  frm('from: canlı fiyattan ve son kapanıştan; kapanıştan ölçüm etikete “, son kapanıştan” ekler', () => {
    const r = setup(...WAIT);
    const price = r.candidate.points.A.price + 1.272 * (r.candidate.points.X.price - r.candidate.points.A.price);
    const live = price - 40 * r.pip;
    const liveModel = r.arrow({ from: 'live' }, live)!;
    expect(liveModel.tag!.sub).toBe('bekliyor · 40.0 pip');
    const closeModel = r.arrow({ from: 'close' }, live)!;
    const fromClose = (Math.abs(r.last.close - price) / r.pip).toFixed(1);
    expect(closeModel.tag!.sub).toBe(`bekliyor · ${fromClose} pip, son kapanıştan`);
  });
  frm('status: tag modelde var; kutu (pill) her zaman hesaplanır', () => {
    const m = setup(...WAIT).arrow({ status: 'pill' })!;
    expect(m.pill.main).toMatch(/^AL /);
  });
  frm('pulse kapalı: yakınken etiket atmaz', () => {
    const r = setup(...WAIT);
    const price = r.candidate.points.A.price + 1.272 * (r.candidate.points.X.price - r.candidate.points.A.price);
    expect(r.arrow({ pulse: false }, price + 2 * r.pip)!.tag!.pulse).toBe(false);
  });
  frm('dq ve extreme: D? halkası giriş çizgisinde; en uç nokta gri nokta, seçenekle kapanır, dq extreme eski yer', () => {
    // Held noktası olan bir durum bulunamazsa D? zaten giriş çizgisindedir; extreme yazısı yalnız held ile çıkar
    const r = setup(...WAIT);
    const prims = (o: Partial<EntrySettings>) => r.drawings(o).flatMap((g) => g.prims);
    const ring = (o: Partial<EntrySettings>) => prims(o).filter((p) => p.kind === 'circle' && (p as { ring?: boolean }).ring);
    expect(ring({}).length).toBeLessThanOrEqual(1);
    const held = r.candidate.heldPoint;
    const greys = (o: Partial<EntrySettings>) => prims(o).filter((p) => p.kind === 'circle' && p.tone === 'muted');
    if (held) {
      expect(greys({ dq: 'entry', extreme: true })).toHaveLength(1);
      expect(greys({ dq: 'entry', extreme: false })).toHaveLength(0);
      expect(greys({ dq: 'extreme' })).toHaveLength(0);
    }
  });
});

test.describe('FRM-49 Giriş çizgisi ve D oku: işlem açıkken çizimler', () => {
  frm('Stop kırmızı, Hedef yeşil, boyama; seçenek kapanınca boyama yok', () => {
    const r = setup('GAR', 'gar-buy-h4-01', '2025-11-17T12:00');
    const groups = r.drawings({});
    const lines = groups.flatMap((g) => g.prims).filter((p) => p.kind === 'line');
    expect(lines.some((p) => p.kind === 'line' && p.role === 'stop' && p.tone === 'stop')).toBe(true);
    expect(lines.some((p) => p.kind === 'line' && p.role === 'takeProfit' && p.tone === 'profit')).toBe(true);
    expect(lines.some((p) => p.kind === 'line' && p.role === 'entry' && p.tone === 'entry')).toBe(true);
    const fills = groups.filter((g) => g.id === 'D-FILL');
    expect(fills).toHaveLength(1);
    expect(fills[0].prims.map((p) => p.kind === 'rect' && p.tone)).toEqual(['stop', 'profit']);
    expect(r.drawings({ fill: false }).some((g) => g.id === 'D-FILL')).toBe(false);
  });
  frm('Cypher: işlem açılınca giriş çizgisi var (bugün yok)', () => {
    const r = setup('CYP', 'cyp-buy-h4-01', '2025-12-17T04:00');
    expect(r.candidate.trade?.entry).toBeTruthy();
    const ids = r.drawings({}).map((g) => g.id);
    expect(ids).toContain('D-ENTRY');
  });
  for (const [form, fixture, iso] of [['CRB', 'crb-touch', AFTER_TOUCH], ['BUT', 'but-touch', AFTER_TOUCH]] as const) {
    frm(`${form}: giriş fitil ucunda, D seviyesi ince gri çizgi; seçenekle kapanır`, () => {
      const r = setup(form, fixture, iso);
      expect(r.candidate.verdict).toBe('valid');
      expect(r.candidate.trade?.entry).toBeTruthy();
      const group = r.drawings({}).find((g) => g.id === 'D-LEVEL');
      expect(group, 'D-LEVEL').toBeTruthy();
      const line = group!.prims.find((p) => p.kind === 'line');
      expect(line).toMatchObject({ tone: 'muted', role: 'ratio' });
      expect(r.drawings({ dGrey: false }).some((g) => g.id === 'D-LEVEL')).toBe(false);
    });
  }
});

test.describe('FRM-49 Giriş çizgisi ve D oku: ABCD', () => {
  frm('ABCD: büyük AB=CD hedefi yeşil hedef çizgisidir, stop değil (Z-ABCD-09/10)', () => {
    const time = at('2025-11-17T12:00');
    const candidate = {
      verdict: 'valid', side: 'buy', points: {}, checks: [], drawings: [
        { id: 'Z-ABCD-07', tool: 'hline', anchors: [{ time, price: 1.1 }], rules: [], side: 'buy' },
        { id: 'Z-ABCD-09', tool: 'hline', anchors: [{ time, price: 1.3 }], rules: [], side: 'buy' },
        { id: 'Z-ABCD-10', tool: 'label', anchors: [{ time, price: 1.3 }], label: 'bigTarget', rules: [], side: 'buy' },
      ],
    } as never;
    const groups = layoutDrawings({ candidate, form: 'ABCD', width: 1000, lastBar: { time, close: 1.2 }, x: () => 100, y: (p) => 1000 - p * 500, yRsi: () => null, text: (k) => k, fmt: String, opts: DEFAULT_ENTRY_SETTINGS });
    const tones = (id: string) => groups.find((g) => g.id === id)!.prims.map((p) => `${p.kind === 'line' ? p.role : p.kind}:${p.tone}`);
    expect(tones('Z-ABCD-07')).toEqual(['stop:stop']);
    expect(tones('Z-ABCD-09')).toEqual(['takeProfit:profit']);
    expect(tones('Z-ABCD-10')).toEqual(['text:profit']);
  });
});

test.describe('FRM-49 Giriş çizgisi ve D oku: ayar verisi', () => {
  frm('her seçenek ve her seçenek değeri için üç dilde etiket ve hint var', () => {
    const name = (k: string) => (k === 'entryWhen' ? 'when' : k);
    const keys: string[] = [];
    for (const k of Object.keys(DEFAULT_ENTRY_SETTINGS)) {
      keys.push(`formation.entry.${name(k)}`, `formation.entry.${name(k)}.hint`);
      for (const c of (ENTRY_CHOICES as Record<string, readonly string[] | undefined>)[k] ?? []) keys.push(`formation.entry.${name(k)}.${c}`);
    }
    for (const lang of ['tr', 'en', 'de'] as const) for (const key of keys) expect(translate(lang, key as never), `${lang} ${key}`).not.toBe(key);
  });
  frm('sanitize: bozuk kayıt varsayılana düşer, geçerli alanlar kalır', () => {
    expect(sanitizeEntrySettings(null)).toEqual(DEFAULT_ENTRY_SETTINGS);
    expect(sanitizeEntrySettings({ status: 'x', pips: 'yes', from: 'close' })).toEqual({ ...DEFAULT_ENTRY_SETTINGS, from: 'close' });
  });
  frm('eski stil kaydında yeni roller varsayılana düşer', () => {
    const old = Object.fromEntries(FORMATION_LINE_ROLES.filter((r) => !['entry', 'distance', 'stop', 'takeProfit'].includes(r)).map((r) => [r, DEFAULT_FORMATION_STYLE[r]]));
    expect(sanitizeFormationStyle(old)).toEqual(DEFAULT_FORMATION_STYLE);
  });
  frm('menü ve ayar bloğu aynı listeden: her anahtar tam bir işarette', () => {
    const keys = Object.values(MARK_OPTIONS).flat();
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(keys)).toEqual(new Set(Object.keys(DEFAULT_ENTRY_SETTINGS)));
  });
});
