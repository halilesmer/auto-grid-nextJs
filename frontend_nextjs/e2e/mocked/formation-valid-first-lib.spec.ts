/**
 * Gültig geht vor (1205-A1.3 = C, Halil 2026-12-05): ist der beste Kandidat der letzten Kerze gültig, hat ein ungültiger laufender Handel keinen Vorrang (1121-A1.3);
 * ein gültiger laufender Handel behält ihn, auch wenn er nach dem ungültigen einging (die Schleife über die laufenden Handel überspringt den ungültigen, sie bricht nicht ab).
 * Reihe tdf-tri-h4-01 mit dem Kontext der Seite (nur H4 und eine M15-Kerze, FIXTURE_TREND): eine ungültige Schale (H1 Kerze 163) ging in Kerze 168 ein und läuft (ferner Stop);
 * ein gültiges Dreieck (H1 Kerze 194) bricht in Kerze 200 aus.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { scanFormations } from '../../src/lib/formation/scan';
import type { FormationBar } from '../../src/lib/formation/types';
import { FIXTURE_TREND, named } from '../fixtures/formation-trend';

const frm = (name: string, fn: () => void) => test(name, { tag: ['@FRM-54', '@FRM-11'] }, fn);

const PATH = 'e2e/fixtures/formation/tdf-tri-h4-01.json';
const bars: FormationBar[] = named(PATH, parseFixture(JSON.parse(readFileSync(PATH, 'utf-8')))).bars;
const H4 = 14400;
/** Öffnungszeit der Bruchkerze des Dreiecks (Kerze 200) */
const K = 1769630400;

/** Der gezeigte TDF-Kandidat zum Schluss `now`, wie die Seite ihn rechnet */
function shownAt(now: number) {
  const h4 = bars.filter((b) => b.time + H4 <= now);
  const last = h4[h4.length - 1];
  const m15 = [{ time: now - 900, open: last.close, high: last.close, low: last.close, close: last.close }];
  const ctx = new FormationContext('EURUSD', { H4: { bars: h4, missing: [] }, M15: { bars: m15, missing: [] } }, { trend: FIXTURE_TREND });
  const hit = scanFormations(ctx, now).find((h) => h.form === 'TDF');
  expect(hit, `TDF zum Schluss ${now}`).toBeDefined();
  const idx = (time: number | undefined) => h4.findIndex((b) => b.time === time);
  return { c: hit!.candidate, idx, n: h4.length };
}

frm('Gültig geht vor: der gültige Kandidat der letzten Kerze steht vor dem ungültigen laufenden Handel (1205-A1.3)', () => {
  // Vorbedingung: zum Schluss vor dem Bruch läuft die ungültige Schale (Einstieg 168) und wird gezeigt, der beste Kandidat (das Dreieck im Aufbau) ist nicht gültig
  const before = shownAt(K);
  expect(before.c.verdict).toBe('invalid');
  expect(before.idx(before.c.points.H1.time)).toBe(163);
  expect(before.c.trade?.entryIdx).toBe(168);
  expect(before.c.trade?.status?.kind).toBe('open');
  // zum Schluss der Bruchkerze ist das Dreieck gültig: es steht vor der ungültigen Schale, die noch läuft
  const at = shownAt(K + H4);
  expect(at.c.verdict).toBe('valid');
  expect(at.idx(at.c.points.H1.time)).toBe(194);
  expect(at.c.points.L2).toBeDefined();
  expect(at.c.trade?.entryIdx).toBe(200);
});

frm('Gültig geht vor: ein später eingegangener gültiger laufender Handel behält den Vorrang, der ungültige davor wird übersprungen (1205-A1.3)', () => {
  // eine Kerze nach dem Einstieg des Dreiecks: es läuft (Einstieg 200, nach der ungültigen Schale mit Einstieg 168) und bleibt gezeigt, mit seinem Handel
  const after = shownAt(K + 2 * H4);
  expect(after.n).toBe(202);
  expect(after.c.verdict).toBe('valid');
  expect(after.idx(after.c.points.H1.time)).toBe(194);
  expect(after.c.trade?.entryIdx).toBe(200);
  expect(after.c.trade?.status?.kind).toBe('open');
});
