/**
 * Goldene Aufzeichnung der Formationssuche (Regression PR 647/648: die Suche wurde 10× langsamer): `scanFormations` liefert auf allen
 * Formations-Fixtures zu mehreren Zeitpunkten genau dieselben Treffer (Kandidaten, Punkte, Prüfungen, Handelsblöcke) wie beim Stand
 * vor der Beschleunigung. Ein Hash je Fixture und Zeitpunkt (Datei formation-scan-golden.json). Neu schreiben nur nach einer Regeländerung:
 * GOLDEN_UPDATE=1 npx playwright test e2e/mocked/formation-scan-golden-lib.spec.ts --project=mocked --workers=1
 * Golden je Formation (1206-A2.1, formation-form-golden.json, derselbe Befehl): je Schlüssel ein Hash je Formation, aus ihren Treffern; dazu `rec:<Fixture>` mit der
 * Aufzeichnung (`historyTrades`) je Formation. Die Regelversions-Prüfung (scripts/features/rule-version-check.mjs, SYS-19) verlangt eine höhere Version
 * genau für die Formationen, deren Hash sich geändert hat.
 * Arbeitsgrenze: die Suche zählt ihre Arbeit (`xabcdWork`); die Seitenläufe prüfen die Zahl der Kandidatenmessungen (`evaluated`) und der in `historicBases` gebauten Schlüssel, nicht die Zeit (stabil unter Last).
 * FRM-08 Formationserkennung
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { SCAN_FORMATIONS, scanFormations } from '../../src/lib/formation/scan';
import { HISTORY_FORMS, historyTrades } from '../../src/lib/formation/history';
import { noteIdCheck } from '../../src/lib/formation/shownTrade';
import { LOAD_DAYS } from '../../src/lib/formation/requests';
import { splitDaily } from '../../src/lib/formation/weekly';
import { DAY_SEC } from '../../src/lib/serverTime';
import type { FormationBar } from '../../src/lib/formation/types';
import { abcdWork } from '../../src/lib/formation/abcdChecks';
import { trendWork } from '../../src/lib/formation/trd';
import { xabcdWork } from '../../src/lib/formation/xabcd';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { fixtureTrend, named, trendOf } from '../fixtures/formation-trend';

// jede gemerkte Kennung des Handelsbuchs (`noteInto`) wird neu gebaut und verglichen (nur im Test)
noteIdCheck.on = true;

const DIR = 'e2e/fixtures/formation';
const GOLDEN = 'e2e/fixtures/formation-scan-golden.json';
const FORM_GOLDEN = 'e2e/fixtures/formation-form-golden.json';
const UPDATE = process.env.GOLDEN_UPDATE === '1';

const names = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
const golden: Record<string, string> = existsSync(GOLDEN) && !UPDATE ? JSON.parse(readFileSync(GOLDEN, 'utf-8')) : {};
const written: Record<string, string> = {};
const formGolden: Record<string, Record<string, string>> = existsSync(FORM_GOLDEN) && !UPDATE ? JSON.parse(readFileSync(FORM_GOLDEN, 'utf-8')) : {};
const formWritten: Record<string, Record<string, string>> = {};

const resetWork = () => {
  Object.assign(xabcdWork, { evaluated: 0, keys: 0, bases: 0, entered: 0, running: 0, keyBuilds: 0 });
  abcdWork.full = 0;
  trendWork.steps = 0;
};
/** Treffer mit Handelsblock (Einstieg gesetzt) */
const blocksOf = (hits: readonly { candidate: { trade?: { entry?: number | null } } }[]) => hits.filter((h) => h.candidate.trade?.entry != null).length;
/** Hash des vollen Ergebnisses; mit GOLDEN_FULL_DIR liegt das volle JSON dort (Vorher/Nachher-Vergleich mit diff -r) */
function hashOf(key: string, hits: unknown): string {
  const json = JSON.stringify(hits);
  if (process.env.GOLDEN_FULL_DIR) writeFileSync(`${process.env.GOLDEN_FULL_DIR}/${key.replace(/[^\w@.:-]/g, '_')}.json`, json);
  return createHash('sha256').update(json).digest('hex').slice(0, 16);
}
const shortHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
/** Hash je Formation: ihre Treffer (Golden je Formation, 1206-A2.1) */
const byForm = (hits: readonly { form: string }[]): Record<string, string> => Object.fromEntries(SCAN_FORMATIONS.map((f) => [f, shortHash(hits.filter((h) => h.form === f))]));
/** Wie `byForm` für den Lauf Kerze für Kerze: je Formation die Folge ihrer Treffer */
const byFormWalk = (all: readonly (readonly { form: string }[])[]): Record<string, string> => Object.fromEntries(SCAN_FORMATIONS.map((f) => [f, shortHash(all.map((hits) => hits.filter((h) => h.form === f)))]));
/** Formations-Golden eines Schlüssels prüfen oder aufzeichnen */
function checkForms(key: string, hashes: Record<string, string>) {
  formWritten[key] = hashes;
  if (!UPDATE) expect(hashes, `${FORM_GOLDEN}: ${key}`).toEqual(formGolden[key]);
}
/** Aufzeichnung (`historyTrades`) des ganzen Fixtures je Formation, ohne die Regelversion */
function recordsOf(name: string): Record<string, string> {
  const fx = named(`${DIR}/${name}.json`, parseFixture(JSON.parse(readFileSync(`${DIR}/${name}.json`, 'utf-8'))));
  const dur = TIMEFRAME_SEC[fx.timeframe as keyof typeof TIMEFRAME_SEC];
  const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: { bars: fx.bars, missing: [] } } as ContextInput, { trend: trendOf(fx.bars) });
  const from = fx.bars[Math.min(60, fx.bars.length - 1)].time + dur;
  const recs = historyTrades(ctx, from, fx.bars[fx.bars.length - 1].time + dur);
  // ohne `rule_version`: sonst änderte jede Erhöhung den Hash, den die Prüfung der Erhöhung liest
  return Object.fromEntries(HISTORY_FORMS.map((f) => [f, shortHash(recs.filter((r) => r.form === f).map((r) => ({ ...r, rule_version: 0 })))]));
}

function scansOf(name: string) {
  const fx = named(`${DIR}/${name}.json`, parseFixture(JSON.parse(readFileSync(`${DIR}/${name}.json`, 'utf-8'))));
  const tf = fx.timeframe as keyof typeof TIMEFRAME_SEC;
  const out: { key: string; hash: string; forms: Record<string, string>; work: typeof xabcdWork; blocks: number; abcdFull: number; trendSteps: number }[] = [];
  for (const share of [1, 0.8, 0.6, 0.4]) {
    const i = Math.floor((fx.bars.length - 1) * share);
    if (i < 60) continue;
    const t = fx.bars[i].time + TIMEFRAME_SEC[tf];
    const bars = fx.bars.slice(0, i + 1);
    const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: bars } as ContextInput, { trend: trendOf(fx.bars) });
    resetWork();
    const hits = scanFormations(ctx, t);
    out.push({ key: `${name}@${share}`, hash: hashOf(`${name}@${share}`, hits), forms: byForm(hits), work: { ...xabcdWork }, blocks: blocksOf(hits), abcdFull: abcdWork.full, trendSteps: trendWork.steps });
    // Zweiter Lauf mit dem Chart-Standard (`DEFAULT_TREND_SETTINGS`: welle382, EWO aus dem Schluss, Teilung des langen Schenkels): die Fixtures
    // oben laufen mit eigener Einstellung ohne Teilung, der Standard des Charts wäre sonst nirgends in der Aufzeichnung (1126-A20.4). Der Hash zeigt Stabilität, nicht Richtigkeit.
    const dctx = new FormationContext(fx.symbol, { [fx.timeframe]: bars } as ContextInput, { trend: DEFAULT_TREND_SETTINGS });
    resetWork();
    const dhits = scanFormations(dctx, t);
    out.push({ key: `${name}@${share}#default`, hash: hashOf(`${name}@${share}#default`, dhits), forms: byForm(dhits), work: { ...xabcdWork }, blocks: blocksOf(dhits), abcdFull: abcdWork.full, trendSteps: trendWork.steps });
  }
  return out;
}

for (const name of names) {
  test(`Suche auf ${name} liefert denselben Treffer-Hash wie die Aufzeichnung`, { tag: '@FRM-08' }, () => {
    for (const s of scansOf(name)) {
      written[s.key] = s.hash;
      if (process.env.GOLDEN_WORK) console.log(`WORK ${s.key} evaluated=${s.work.evaluated} keyBuilds=${s.work.keyBuilds} abcdFull=${s.abcdFull} trendSteps=${s.trendSteps}`);
      if (!UPDATE) expect(s.hash, s.key).toBe(golden[s.key]);
      checkForms(s.key, s.forms);
    }
    checkForms(`rec:${name}`, recordsOf(name));
  });
}

test.afterAll(() => {
  // eine Zeile je Schlüssel: der Diff zeigt, welche Fixtures sich ändern
  if (UPDATE) {
    const lines = Object.keys(formWritten).sort().map((k) => ` ${JSON.stringify(k)}: ${JSON.stringify(Object.fromEntries(Object.entries(formWritten[k]).sort()))}`);
    writeFileSync(FORM_GOLDEN, `{\n${lines.join(',\n')}\n}\n`);
  }
  if (UPDATE) writeFileSync(GOLDEN, `${JSON.stringify({ __keyBuildsMax: Number(process.env.KEY_MAX ?? 0), __evaluatedMax: Number(process.env.EVALUATED_MAX ?? 0), ...Object.fromEntries(Object.entries(written).sort()) }, null, 1)}\n`);
});

/** Kerzen wie der Mock-Worker sie liefert (Sinuskurve, Wochenende nur bei D1), für die fünf Zeiteinheiten der Seite (Kontext plus M5); feste Uhr, daher stabil */
const mid = (t: number) => 97 + 2 * Math.sin(t / 43200) + 0.3 * Math.sin(t / 2700);
function mockBars(tf: number, from: number, to: number): FormationBar[] {
  const out: FormationBar[] = [];
  for (let t = Math.ceil(from / tf) * tf; t < to; t += tf) {
    const wd = new Date(t * 1000).getUTCDay();
    if (tf < 86400 && (wd === 0 || wd === 6)) continue;
    const open = mid(t), close = mid(t + tf);
    out.push({ time: t, open: Number(open.toFixed(3)), high: Number((Math.max(open, close) + 0.05).toFixed(3)), low: Number((Math.min(open, close) - 0.05).toFixed(3)), close: Number(close.toFixed(3)) });
  }
  return out;
}
export function pageScan(nowIso: string, symbol: string) {
  const now = Date.parse(nowIso) / 1000;
  const dayEnd = Math.floor(now / DAY_SEC) * DAY_SEC + DAY_SEC;
  const from = (days: number) => dayEnd - days * DAY_SEC;
  // Tage wie die Seite sie lädt (`LOAD_DAYS` von formationRequests: Verlaufsfenster plus Vorlauf, D1 der Verlauf für W1, M5 wie M15)
  const d1 = mockBars(86400, from(LOAD_DAYS.D1), dayEnd).filter((b) => b.time <= now);
  const upTo = (bars: FormationBar[], tf: number) => bars.filter((b) => b.time <= Math.floor(now / tf) * tf);
  const h4 = upTo(mockBars(14400, from(LOAD_DAYS.H4), dayEnd), 14400);
  const h1 = upTo(mockBars(3600, from(LOAD_DAYS.H1), dayEnd), 3600);
  const m15 = upTo(mockBars(900, from(LOAD_DAYS.M15), dayEnd), 900);
  const m5 = upTo(mockBars(300, from(LOAD_DAYS.M5), dayEnd), 300);
  const daily = splitDaily(d1, []);
  const input = { D1: daily.d1, W1: daily.w1, H4: { bars: h4, missing: [] }, H1: { bars: h1, missing: [] }, M15: { bars: m15, missing: [] }, M5: { bars: m5, missing: [] } } as ContextInput;
  const at = m15[m15.length - 1].time;
  const ctx = new FormationContext(symbol, input, { trend: fixtureTrend('gar-buy-h4-01') });
  resetWork();
  const started = performance.now();
  const hits = scanFormations(ctx, at);
  return { hash: hashOf(`page:${symbol}@${nowIso}`, hits), forms: byForm(hits), ms: Math.round(performance.now() - started), work: { ...xabcdWork }, abcdFull: abcdWork.full, trendSteps: trendWork.steps, hits: hits.length, blocks: blocksOf(hits) };
}

// Seitenläufe (alle Zeiteinheiten wie der Chart, dazu M5, Mock-Kerzen, feste Uhr): Treffer wie aufgezeichnet; Arbeit begrenzt (Zahl der Messungen, nicht Zeit)
const PAGE = [['2026-11-12T16:21:00Z', 'USOUSD'], ['2026-11-12T05:00:00Z', 'EURUSD'], ['2026-11-12T14:00:00Z', 'EURUSD']] as const;
const LIMITS = JSON.parse(readFileSync('e2e/fixtures/formation-scan-golden.json', 'utf-8')) as { __keyBuildsMax?: number; __evaluatedMax?: number };
const KEY_MAX = LIMITS.__keyBuildsMax;
const EVALUATED_MAX = LIMITS.__evaluatedMax;
// AB=CD-Suche (1124-C1): je Tripel genügt der Handel (`tradeOnlyOf`), voll gemessen wird nur das Ergebnis; der Trend am Einstieg läuft aus einem
// angehaltenen Lauf (`TrendRun`). Vorher (Stand 21210c5b) rechnete ein Seitenlauf 655 bis 669 volle Messungen und 874 000 bis 916 000 Trendkerzen; jetzt höchstens 5 und 106 000 bis 113 000 (Verhältnis 8×; Grenze 200 000 = 4× unter dem alten Mindestwert, 1,8× über dem neuen Höchstwert).
const ABCD_FULL_MAX = 20;
const TREND_STEPS_MAX = 200_000;
for (const [now, sym] of PAGE) {
  test(`Seitenlauf ${sym} ${now}: gleiche Treffer, begrenzte Arbeit`, { tag: '@FRM-08' }, () => {
    const r = pageScan(now, sym);
    // Abdeckung: der Lauf rechnet laufende Handel und Handelsblöcke, sonst sagt gleiche Treffer nichts über PR 647/648
    expect(r.hits, 'Treffer').toBeGreaterThan(0);
    expect(r.work.running, 'laufende Handel').toBeGreaterThan(0);
    expect(r.blocks, 'Handelsblöcke').toBeGreaterThan(0);
    written[`page:${sym}@${now}`] = r.hash;
    checkForms(`page:${sym}@${now}`, r.forms);
    if (!UPDATE) {
      expect(r.hash, `page:${sym}@${now}`).toBe(golden[`page:${sym}@${now}`]);
      expect(r.work.keyBuilds, 'Schlüssel in historicBases').toBeLessThanOrEqual(KEY_MAX ?? 0);
      // PR 647/648 messten ~18 000 bis ~24 000 Kandidaten je Seitenlauf (die meisten beendete oder nie eingegangene Handel); bitte nicht wieder dorthin
      expect(r.work.evaluated, 'Kandidatenmessungen').toBeLessThanOrEqual(EVALUATED_MAX ?? 0);
      expect(r.abcdFull, 'volle AB=CD-Messungen').toBeLessThanOrEqual(ABCD_FULL_MAX);
      expect(r.trendSteps, 'gelaufene Trendkerzen').toBeLessThanOrEqual(TREND_STEPS_MAX);
    }
  });
}

// Kerze für Kerze (FRM-07/FRM-39: Einstieg, Einfrieren, laufender Handel): die Fälle der Tests „beim Einstieg gezeigt“ und „Basis friert ein“
const WALK = ['bat-sell-h4-01', 'abcd-breakc-h4-01', 'gar-buy-h4-01', 'but-sell-h4-01', 'crb-buy-h4-01'];
for (const name of WALK) {
  test(`Kerze für Kerze auf ${name}: gleiche Treffer, Abdeckung der Handelspfade`, { tag: ['@FRM-07', '@FRM-39'] }, () => {
    const fx = named(`${DIR}/${name}.json`, parseFixture(JSON.parse(readFileSync(`${DIR}/${name}.json`, 'utf-8'))));
    const dur = TIMEFRAME_SEC[fx.timeframe as keyof typeof TIMEFRAME_SEC];
    const all: unknown[] = [];
    const cover = { evaluated: 0, keys: 0, bases: 0, entered: 0, running: 0, blocks: 0 };
    for (let i = Math.max(60, fx.bars.length - 120); i < fx.bars.length; i++) {
      const bars = fx.bars.slice(0, i + 1);
      const ctx = new FormationContext(fx.symbol, { [fx.timeframe]: bars } as ContextInput, { trend: trendOf(fx.bars) });
      resetWork();
      const hits = scanFormations(ctx, bars[i].time + dur);
      all.push(hits);
      for (const k of ['evaluated', 'keys', 'bases', 'entered', 'running'] as const) cover[k] += xabcdWork[k];
      cover.blocks += blocksOf(hits);
    }
    const key = `walk:${name}`;
    const hash = hashOf(key, all);
    expect(cover.running, `${key}: laufende Handel`).toBeGreaterThan(0);
    expect(cover.blocks, `${key}: Handelsblöcke`).toBeGreaterThan(0);
    written[key] = hash;
    if (!UPDATE) expect(hash, key).toBe(golden[key]);
    checkForms(key, byFormWalk(all as { form: string }[][]));
  });
}
