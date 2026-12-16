/**
 * Gültig geht vor (1205-A1.3 = C, Halil 2026-12-05): ist der beste Kandidat der letzten Kerze gültig, hat ein ungültiger laufender Handel keinen Vorrang (1121-A1.3);
 * ein gültiger laufender Handel behält ihn, auch wenn er nach dem ungültigen einging (die Schleife über die laufenden Handel überspringt den ungültigen, sie bricht nicht ab).
 * Reihe tdf-tri-h4-02 mit dem Kontext der Seite (nur H4 und eine M15-Kerze, FIXTURE_TREND): eine ungültige Box (H1 Kerze 134) ging in Kerze 146 ein und läuft (Kauf, Einstieg
 * 1,16659, Ziel 1,16892 über dem Einstieg, Stop 1,15908); eine gültige Schale (H1 Kerze 148) bricht in Kerze 151 aus (Einstieg 1,16772, unter dem Ziel der Box: die Box läuft weiter).
 * Bis 1214-A2.1 stand der Test auf tdf-tri-h4-01: dort lief eine ungültige Schale ab Kerze 168 nur, weil ihr Ziel (0,58427) unter dem Einstieg eines Kaufs (0,58617) lag; ein solcher
 * Handel endet nie (Ziel nur auf der Gewinnseite). Seit 1214-A2.1 gibt es diesen Handel nicht mehr, die Reihe zeigt den Fall nicht.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { crvGate } from '../../src/lib/formation/trade';
import { FormationContext } from '../../src/lib/formation/context';
import { parseFixture } from '../../src/lib/formation/fixture';
import { scanFormations } from '../../src/lib/formation/scan';
import type { FormationBar } from '../../src/lib/formation/types';
import { FIXTURE_TREND, named } from '../fixtures/formation-trend';

const frm = (name: string, fn: () => void) => test(name, { tag: ['@FRM-54', '@FRM-11'] }, fn);

// Ohne CRV-Sperre (1214-A2.2.1, wie die Mechanik-Tests in formation-ended-trade-drop-lib.spec.ts): der laufende ungültige Handel dieser Reihe hat ein CRV unter 1; geprüft wird „gültig geht vor“ (1205-A1.3), nicht das Einstiegs-Tor (formation-entry-gate-lib.spec.ts)
test.beforeEach(() => {
  crvGate.on = false;
});
test.afterEach(() => {
  crvGate.on = true;
});

const PATH = 'e2e/fixtures/formation/tdf-tri-h4-02.json';
const bars: FormationBar[] = named(PATH, parseFixture(JSON.parse(readFileSync(PATH, 'utf-8')))).bars;
const H4 = 14400;
/** Öffnungszeit der Bruchkerze der Schale (Kerze 151) */
const K = bars[151].time;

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
  // Vorbedingung: zum Schluss vor dem Bruch läuft die ungültige Box (Einstieg 146) und wird gezeigt; ihr Ziel liegt auf der Gewinnseite
  const before = shownAt(K);
  expect(before.c.verdict).toBe('invalid');
  expect(before.idx(before.c.points.H1.time)).toBe(134);
  expect(before.c.points.FLOOR).toBeDefined();
  expect(before.c.trade?.entryIdx).toBe(146);
  expect(before.c.trade?.status?.kind).toBe('open');
  expect(before.c.trade!.tp1!).toBeGreaterThan(before.c.trade!.entry!);
  // zum Schluss der Bruchkerze ist die Schale gültig: sie steht vor der ungültigen Box, die noch läuft (der Kurs erreicht weder ihr Ziel noch ihren Stop)
  const at = shownAt(K + H4);
  expect(at.c.verdict).toBe('valid');
  expect(at.idx(at.c.points.H1.time)).toBe(148);
  expect(at.c.points.LOW).toBeDefined();
  expect(at.c.trade?.entryIdx).toBe(151);
  const box = before.c.trade!;
  for (const b of bars.slice(151, 153)) {
    expect(b.high).toBeLessThan(box.tp1!);
    expect(b.close).toBeGreaterThan(box.stop!);
  }
});

frm('Gültig geht vor: ein später eingegangener gültiger laufender Handel behält den Vorrang, der ungültige davor wird übersprungen (1205-A1.3)', () => {
  // eine Kerze nach dem Einstieg der Schale: sie läuft (Einstieg 151, nach der ungültigen Box mit Einstieg 146) und bleibt gezeigt, mit ihrem Handel
  const after = shownAt(K + 2 * H4);
  expect(after.n).toBe(153);
  expect(after.c.verdict).toBe('valid');
  expect(after.idx(after.c.points.H1.time)).toBe(148);
  expect(after.c.trade?.entryIdx).toBe(151);
  expect(after.c.trade?.status?.kind).toBe('open');
});
