/**
 * Zielpfeil der Libra bei offenem Handel und Zielpfeil bei erfülltem Veto (grau, „veto“ im Abzeichen) auf echten Kerzen (1222-A3).
 * FRM-09 Formationserkennung: Libra, FRM-71 Zielpfeil bei offenem Handel
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { layoutDArrow } from '../../src/lib/formation/dArrow';
import { openTargetOf } from '../../src/lib/formation/drawingLayout';
import { separateLabels } from '../../src/lib/formation/labelFit';
import { DEFAULT_ENTRY_SETTINGS } from '../../src/lib/formation/entrySettings';
import { parseFixture } from '../../src/lib/formation/fixture';
import { scanFormations } from '../../src/lib/formation/scan';
import type { Candidate } from '../../src/lib/formation/types';
import { named, trendOf } from '../fixtures/formation-trend';

const H4 = 14400;
const tags = { tag: ['@FRM-09', '@FRM-71'] };

/** Die gezeigte Libra der Reihe zum Schluss `t` */
function libAt(file: string, t: number) {
  const path = `e2e/fixtures/formation/${file}.json`;
  const fixture = named(path, parseFixture(JSON.parse(readFileSync(path, 'utf-8'))));
  const bars = (Array.isArray(fixture.bars) ? fixture.bars : []).filter((b) => b.time + H4 <= t);
  const hit = scanFormations(new FormationContext(fixture.symbol, { H4: bars }, { trend: trendOf(bars) }), t, ['LIB']).find((h) => h.form === 'LIB')!;
  return { c: hit.candidate, last: bars[bars.length - 1] };
}

function arrowOf(c: Candidate, last: { time: number; close: number }) {
  const y = (p: number) => 300 - ((p - last.close) / last.close) * 20000;
  return layoutDArrow({
    candidate: c, form: 'LIB', width: 900, lastBar: { time: last.time, close: last.close }, barSec: H4, pip: 0.0001,
    x: (t) => 600 + ((t - last.time) / H4) * 10, y, text: (key) => key, fmt: String, ratio: String, pips: String, ruleName: (id) => id,
    opts: { ...DEFAULT_ENTRY_SETTINGS, arrowColor: 'side' },
  });
}

test('offener Libra-Handel ohne Veto: Zielpfeil in der Farbe der Richtung zum Ziel tp1', tags, () => {
  const { c, last } = libAt('lib-swing-h4-01', 1760947200);
  expect(c.trade?.status?.kind).toBe('open');
  expect(openTargetOf(c, 'LIB')).toEqual({ target: c.trade!.tp1 });
  const m = arrowOf(c, last)!;
  expect(m.state).toBe('open');
  expect(m.veto ?? false).toBe(false);
  expect(m.arrow!.color).toBe('var(--danger)');
  expect(m.goal!.badge!.text).toBe('formation.dArrow.goal');
});

test('offener Libra-Handel mit Veto: Zielpfeil grau und als Veto gekennzeichnet', tags, () => {
  const { c, last } = libAt('lib-gone-h4-01', 1763064000);
  expect(c.checks.some((k) => k.veto && k.state === 'met')).toBe(true);
  const m = arrowOf(c, last)!;
  expect(m.veto).toBe(true);
  expect(m.arrow!.color).toBe('var(--muted-foreground)');
  expect(m.goal!.badge!.text).toBe('formation.dArrow.goalVeto');
});

test('Libra ohne offenen Handel: kein Zielpfeil', tags, () => {
  const { c } = libAt('lib-swing-h4-01', 1760947200);
  expect(openTargetOf({ ...c, verdict: 'forming' }, 'LIB')).toBeNull();
  expect(openTargetOf({ ...c, trade: { ...c.trade!, status: { ...c.trade!.status!, kind: 'stopped' } } }, 'LIB')).toBeNull();
});

test('Zielpfeil in allen Formationen: Doppeltop am Ziel tp1, Harmoniken nach TP1 am Ziel tp2 (1222-A3.4)', { tag: '@FRM-71' }, () => {
  const { c } = libAt('lib-swing-h4-01', 1760947200);
  const status = (kind: 'open' | 'tp1') => ({ ...c, trade: { ...c.trade!, tp2: c.trade!.tp1! - 1, status: { ...c.trade!.status!, kind } } });
  expect(openTargetOf(status('open'), 'CDT')).toEqual({ target: c.trade!.tp1 });
  for (const form of ['ABCD', 'GAR', 'BAT', 'BUT', 'CRB', 'CYP'] as const) {
    expect(openTargetOf(status('open'), form), form).toEqual({ target: c.trade!.tp1 });
    expect(openTargetOf(status('tp1'), form), form).toEqual({ target: c.trade!.tp1! - 1 });
  }
  for (const form of ['LIB', 'CDT', '2618', 'OBO'] as const) expect(openTargetOf(status('tp1'), form), form).toBeNull();
});

test('Harmonik mit offenem Handel: Zielpfeil und zugleich das Etikett „açık“', { tag: '@FRM-71' }, () => {
  const { c, last } = libAt('lib-swing-h4-01', 1760947200);
  const harmonic = { ...c, points: { ...c.points, D: c.points.K! } };
  const y = (p: number) => 300 - ((p - last.close) / last.close) * 20000;
  const m = layoutDArrow({
    candidate: harmonic, form: 'GAR', width: 900, lastBar: { time: last.time, close: last.close }, barSec: H4, pip: 0.01,
    x: (t) => 600 + ((t - last.time) / H4) * 10, y, text: (key) => key, fmt: String, ratio: String, pips: String, ruleName: (id) => id,
    opts: { ...DEFAULT_ENTRY_SETTINGS, status: 'tag' },
  })!;
  expect(m.goal).toBeTruthy();
  expect(m.arrow).toBeTruthy();
  expect(m.tag?.sub).toBe('formation.dArrow.tag.open');
});

/** Harmonik mit offenem Handel (Punkt D an K gesetzt) */
function harmonicOpen(x: (t: number, lastTime: number) => number | null, pips = true) {
  const { c, last } = libAt('lib-swing-h4-01', 1760947200);
  const y = (p: number) => 300 - ((p - last.close) / last.close) * 20000;
  return layoutDArrow({
    candidate: { ...c, points: { ...c.points, D: c.points.K! } }, form: 'GAR', width: 900, lastBar: { time: last.time, close: last.close }, barSec: H4, pip: 0.01,
    x: (t) => x(t, last.time), y, text: (key) => key, fmt: String, ratio: String, pips: String, ruleName: (id) => id,
    opts: { ...DEFAULT_ENTRY_SETTINGS, status: 'tag', pips },
  })!;
}
const linear = (t: number, lastTime: number) => 600 + ((t - lastTime) / H4) * 10;

test('Harmonik: das Etikett behält seinen eigenen Hinweis, der Pfeil den des Ziels', { tag: '@FRM-71' }, () => {
  const m = harmonicOpen(linear);
  expect(m.tip.title).toBe('formation.dArrow.tip.goal.title');
  expect(m.tagInfo?.title).toBe('formation.dArrow.tip.open.title');
});

test('Harmonik ohne x-Stelle für den Zielring (erste Kerze nach dem Wochenende): das Etikett bleibt', { tag: '@FRM-71' }, () => {
  const m = harmonicOpen((t, lastTime) => (t > lastTime ? null : linear(t, lastTime)));
  expect(m.goal ?? null).toBeNull();
  expect(m.tag?.sub).toBe('formation.dArrow.tag.open');
});

test('Harmonik mit Zielpfeil: das Etikett weicht festen Kästen aus', { tag: '@FRM-71' }, () => {
  const m = harmonicOpen(linear);
  const out = separateLabels(m, [], 600);
  expect(out.model!.tag!.avoid).toContainEqual(expect.objectContaining({ w: 12, h: 12 }));
});

test('Veto ohne Pip-Text: das Abzeichen nennt nur „veto“', { tag: '@FRM-71' }, () => {
  const { c, last } = libAt('lib-gone-h4-01', 1763064000);
  const m = layoutDArrow({
    candidate: c, form: 'LIB', width: 900, lastBar: { time: last.time, close: last.close }, barSec: H4, pip: 0.0001,
    x: (t) => linear(t, last.time), y: (p) => 300 - ((p - last.close) / last.close) * 20000, text: (key) => key, fmt: String, ratio: String, pips: String, ruleName: (id) => id,
    opts: { ...DEFAULT_ENTRY_SETTINGS, pips: false },
  })!;
  expect(m.goal!.badge!.text).toBe('formation.dArrow.vetoOnly');
});
