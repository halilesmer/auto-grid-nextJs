/**
 * 2618 in der Suche der Seite /formasyon: die Suche liefert dieselben Zustände wie `analyze2618` allein, das Badge zählt einen Treffer
 * im Aufbau erst mit I (und nicht, solange an I das Fraktal fehlt), Urteil mit settle und invalidBy, Status der Regeln laut Regelbuch.
 * FRM-08 Formationserkennung: 2618 · FRM-18 Zählung
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { analyze2618, check2618Candidate, F2618_CHECK_IDS } from '../../src/lib/formation/f2618Checks';
import { parseFixture } from '../../src/lib/formation/fixture';
import { countsAsHit, FINAL_POINT, PENULTIMATE_POINT, SCAN_FORMATIONS, scanFormations, type ScanHit } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';
import { H4 } from '../fixtures/formation-rows';
import { FIXTURE_TREND, named, trendOf } from '../fixtures/formation-trend';

const frm = (name: string, fn: () => void) => test(name, { tag: ['@FRM-08', '@FRM-18'] }, fn);
const load = (file: string) => named(`e2e/fixtures/formation/${file}.json`, parseFixture(JSON.parse(readFileSync(`e2e/fixtures/formation/${file}.json`, 'utf-8'))));
const run = (file: string, t: number) => {
  const fx = load(file);
  const bars = fx.bars.filter((b) => b.time + H4 <= t);
  return { fx, bars, ctx: () => new FormationContext(fx.symbol, { H4: bars }, { trend: trendOf(bars) }) };
};

const REAL = [
  { file: 'f2618-sell-h4-01', t: 1759737600 },
  { file: 'f2618-sell-h4-02', t: 1761811200 },
  { file: 'f2618-sell-h4-03', t: 1760385600 },
  { file: 'f2618-buy-h4-01', t: 1762747200 },
  { file: 'f2618-vol-h4-01', t: 1764374400 },
  { file: 'f2618-open-h4-01', t: 1761177600 },
];

for (const r of REAL) {
  frm(`Suche liefert für ${r.file} dieselben Zustände wie analyze2618 allein`, () => {
    const { ctx } = run(r.file, r.t);
    const alone = analyze2618(ctx(), r.t)
      .filter((a) => Object.keys(a.candidate.points).length > 0)
      .map((a) => ({ tf: a.tf, candidate: a.candidate }));
    const found = scanFormations(ctx(), r.t)
      .filter((h) => h.form === '2618')
      .map((h) => ({ tf: h.tf, candidate: h.candidate }));
    expect(found.length).toBeGreaterThan(0);
    expect(found).toEqual(alone);
  });
}

frm('2618 steht in der Leiste, der letzte Punkt ist K (Berührung), der vorletzte I', () => {
  expect(SCAN_FORMATIONS).toContain('2618');
  expect(FINAL_POINT['2618']).toBe('K');
  expect(PENULTIMATE_POINT['2618'].points).toEqual(['I']);
});

const at = (i: number) => ({ time: 1000 + i * 100, price: 10 + i });
const hit = (names: string[], verdict: Candidate['verdict'], unfinished = false): ScanHit => ({
  form: '2618',
  tf: 'H4',
  candidate: {
    code: '2618',
    side: 'sell',
    tf: 'H4',
    points: Object.fromEntries(names.map((n, i) => [n, at(i)])),
    checks: [{ id: '2618-03', kind: 'required', status: 'confirmed', state: unfinished ? 'unmet' : 'met', drawings: [] }],
    drawings: [],
    verdict,
  },
});

frm('Badge: im Aufbau zählt erst I mit fertigem Fraktal', () => {
  expect(countsAsHit(hit(['H1', 'N', 'H2'], 'forming'))).toBe(false); // ohne I
  expect(countsAsHit(hit(['H1', 'N', 'H2', 'I'], 'forming', true))).toBe(false); // I ohne fertiges Fraktal
  expect(countsAsHit(hit(['H1', 'N', 'H2', 'I'], 'forming'))).toBe(true);
  expect(countsAsHit(hit(['H1', 'N', 'H2', 'I', 'K'], 'valid'))).toBe(true);
  expect(countsAsHit(hit(['H1', 'N', 'H2', 'I', 'K'], 'invalid'))).toBe(false);
});

frm('Badge auf echter Reihe: I ohne fertiges Fraktal zählt nicht, mit Fraktal und Berührung zählt es', () => {
  const count = (t: number) => scanFormations(run('f2618-open-h4-01', t).ctx(), t).filter((h) => h.form === '2618' && countsAsHit(h)).length;
  // FRM-41 (2026-11-05, Formationen auf dem Trendzug des Nutzers): der Wechsel liegt am 2025-10-22 (vorher 2025-10-15)
  const before = scanFormations(run('f2618-open-h4-01', 1761091200).ctx(), 1761091200).find((h) => h.form === '2618')!;
  expect(before.candidate.verdict).toBe('forming');
  expect('I' in before.candidate.points).toBe(true);
  expect(count(1761091200)).toBe(0);
  expect(count(1761105600)).toBe(1);
});

frm('Status laut Regelbuch: 2618-04, -07, -09 und -10 sind bestätigt', () => {
  const { ctx } = run('f2618-sell-h4-01', 1759737600);
  const c = analyze2618(ctx(), 1759737600)[0].candidate;
  expect(c.checks.map((k) => k.id)).toEqual([...F2618_CHECK_IDS]);
  expect(c.checks.filter((k) => k.status !== 'confirmed').map((k) => k.id)).toEqual([]);
});

frm('Urteil: eine nicht messbare Pflicht (2618-01) hält „gültig“ zurück (settle)', () => {
  // FRM-41 (2026-11-05, Formationen auf dem Trendzug des Nutzers): dieselbe Reihe, 20 statt 30 Kerzen
  const t = 1761840000;
  const fx = JSON.parse(readFileSync('e2e/fixtures/formation/cyp-bad-h4-01.json', 'utf-8'));
  const bars = parseFixture(fx).bars.slice(0, 20);
  // Eigene Punkte statt der Suche: die Suche zeigt diesen Handel nicht mehr (Berührung in einer früheren Kerze, nicht zum Schluss ihrer Kerze gezeigt: Regel B, 1203-P1 Schritt 6)
  const a = (time: number, price: number) => ({ time, price });
  const c = check2618Candidate(new FormationContext('TEST', { H4: bars }, { trend: FIXTURE_TREND }), t, {
    tf: 'H4',
    h1: a(1761580800, 0.92694),
    n: a(1761638400, 0.92497),
    h2: a(1761652800, 0.92663),
    i: a(1761724800, 0.92371),
  });
  // Alles andere spricht für „gültig“: Berührung K da, die übrigen Pflichten ☑, kein Ausschluss
  expect('K' in c.points).toBe(true);
  expect(c.checks.filter((k) => k.kind === 'required' && k.state !== 'met').map((k) => k.id)).toEqual(['2618-01']);
  expect(c.checks.find((k) => k.id === '2618-01')!.state).toBe('unmeasurable');
  expect(c.invalidBy).toEqual([]);
  expect(c.verdict).toBe('forming');
});

frm('Urteil: invalidBy nennt nur die Regeln, die „ungültig“ auslösen', () => {
  const by = (file: string, t: number) => analyze2618(run(file, t).ctx(), t)[0].candidate;
  // Der Handel mit der volumenstarken Kerze an der Berührung zeigt sich in der Suche nicht mehr (Regel B), darum eigene Punkte; der Verkauf f2618-sell-h4-01 endete in Kerze 60 (Ziel), t = ihr Schluss
  const a = (time: number, price: number) => ({ time, price });
  const vol = check2618Candidate(run('f2618-vol-h4-01', 1764374400).ctx(), 1764374400, {
    tf: 'H4',
    h1: a(1764216000, 1.16131),
    n: a(1764230400, 1.15761),
    h2: a(1764259200, 1.16011),
    i: a(1764331200, 1.15546),
  });
  // 1216-A14.1.2: die volumenstarke Kerze an der Berührung sperrt nur den Einstieg; die Formation bleibt im Aufbau und wartet auf die Umkehrkerze
  expect(vol.invalidBy).toEqual([]);
  expect(vol.checks.find((k) => k.id === '2618-10')!.state).toBe('met');
  expect(vol.verdict).toBe('forming');
  expect(vol.trade!.blocked?.rule).toBe('2618-10');
  expect(by('f2618-sell-h4-01', 1759723200).invalidBy).toEqual([]);
  expect(by('f2618-open-h4-01', 1761177600).invalidBy).toEqual([]);
});
