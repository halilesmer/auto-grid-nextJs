/** Grenzfälle mit eigenen Preisen; beide Handelsrichtungen nutzen gespiegelte Kerzen. */
import { expect, test } from '@playwright/test';
import { FormationContext } from '../../src/lib/formation/context';
import { checkButCandidate } from '../../src/lib/formation/butChecks';
import { checkCrbCandidate } from '../../src/lib/formation/crbChecks';
import { checkCypCandidate } from '../../src/lib/formation/cypChecks';
import { checkBatCandidate } from '../../src/lib/formation/batChecks';
import { checkGarCandidate } from '../../src/lib/formation/garChecks';
import { pipOf } from '../../src/lib/formation/xabcd';
import type { FormationBar } from '../../src/lib/formation/types';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const M15 = 900;
const H1 = 3600;
const H4 = 14400;
const D1 = 86400;
const DUR = { M15, H1, H4, D1 } as const;
const bar = (time: number, low: number, high: number, body: number): FormationBar => ({ time, low, high, open: body, close: body });
/** Fraktal-Tief mit der Körperkante `edge`: Körper 0,6 × Docht, also kein Manipulationsdocht (FRZ-16 gilt in jeder Zeiteinheit, 1208-A6.3.4.2); die Zone ist [low; edge] */
const fractal = (time: number, low: number, high: number, edge: number): FormationBar => ({ time, low, high, open: edge, close: edge + 0.6 * (edge - low) });
const reflect = (b: FormationBar): FormationBar => ({ time: b.time, low: -b.high, high: -b.low, open: -b.open, close: -b.close });

const ZONE_SPECS = [
  { id: 'GAR-10', tag: '@FRM-07', check: checkGarCandidate, b: 500, c: 800, target: 364 },
  { id: 'BAT-11', tag: '@FRM-07', check: checkBatCandidate, b: 200, c: 800, target: 114 },
  { id: 'BUT-12', tag: '@FRM-13', check: checkButCandidate, c: 800, target: -272 },
  { id: 'CRB-12', tag: '@FRM-14', check: checkCrbCandidate, c: 800, target: -618 },
  { id: 'CYP-09', tag: '@FRM-12', check: checkCypCandidate, c: 2000, target: 428 },
] as const;

for (const spec of ZONE_SPECS) {
  for (const buy of [true, false]) {
    for (const edge of [{ gap: 0, want: 'met' }, { gap: 0.001, want: 'unmet' }] as const) {
      test(`${spec.id}: ${buy ? 'Kauf' : 'Verkauf'}, Zonenkante mit Abstand ${edge.gap}`, { tag: spec.tag }, () => {
        // Frühere D1-Unterstützung mit Breite 1. Das Ziel liegt an der Unterkante oder 0.001 darunter.
        const low = spec.target + edge.gap;
        const h4 = Array.from({ length: 50 }, (_, i) => bar(i * H4, 2999, 3001, 3000));
        const d1 = Array.from({ length: 5 }, (_, i) => i === 2 ? fractal(i * D1, low, low + 3, low + 1) : bar(i * D1, low + 2, low + 4, low + 3));
        const ctx = new FormationContext('TEST', { H4: buy ? h4 : h4.map(reflect), D1: buy ? d1 : d1.map(reflect) }, { trend: FIXTURE_TREND });
        const anchor = (idx: number, price: number) => ({ time: idx * H4, price: buy ? price : -price });
        const candidate = spec.check(ctx, 50 * H4, {
          tf: 'H4', x: anchor(36, 0), a: anchor(38, 1000), b: anchor(40, 'b' in spec ? spec.b : 200), c: anchor(42, spec.c), d: anchor(44, spec.target),
        });
        expect(candidate.side).toBe(buy ? 'buy' : 'sell');
        expect(candidate.checks.find((c) => c.id === spec.id)?.state).toBe(edge.want);
      });
    }
  }
}

// Gemessen wird beim echten D (erreicht); ist D nicht erreicht oder fehlt es, beim Ziel-Preis. Ein Zwischenextrem ist kein D. Die Zeilen sind Bonus; dass das Urteil gleich bleibt, zeigen die Echtkerzen-Tests (Urteil als Literal).
for (const spec of ZONE_SPECS) {
  const overshoot = spec.target - 50;
  const run = (zoneAt: number, dAt: number | null) => {
    // ohne D endet die Reihe bei C: kein Docht danach, an dem ein D gemessen werden könnte
    const length = dAt === null ? 43 : 50;
    const h4 = Array.from({ length }, (_, i) => bar(i * H4, 2999, 3001, 3000));
    const d1 = Array.from({ length: 5 }, (_, i) => i === 2 ? fractal(i * D1, zoneAt, zoneAt + 3, zoneAt + 1) : bar(i * D1, zoneAt + 2, zoneAt + 4, zoneAt + 3));
    const ctx = new FormationContext('TEST', { H4: h4, D1: d1 }, { trend: FIXTURE_TREND });
    const anchor = (idx: number, price: number) => ({ time: idx * H4, price });
    return spec.check(ctx, length * H4, {
      tf: 'H4', x: anchor(36, 0), a: anchor(38, 1000), b: anchor(40, 'b' in spec ? spec.b : 200), c: anchor(42, spec.c),
      ...(dAt === null ? {} : { d: anchor(44, dAt) }),
    });
  };
  const stateOf = (cand: ReturnType<typeof run>) => cand.checks.find((x) => x.id === spec.id)?.state;

  test(`${spec.id}: D über das Ziel hinaus, Zone nur am Ziel → unmet`, { tag: spec.tag }, () => {
    expect(stateOf(run(spec.target, overshoot))).toBe('unmet');
  });
  test(`${spec.id}: D über das Ziel hinaus, Zone am echten D → met`, { tag: spec.tag }, () => {
    expect(stateOf(run(overshoot, overshoot))).toBe('met');
  });
  test(`${spec.id}: D nicht erreicht, Zone nur am Zwischenextrem → unmet`, { tag: spec.tag }, () => {
    expect(stateOf(run(spec.target + 50, spec.target + 50))).toBe('unmet');
  });
  test(`${spec.id}: D nicht erreicht, Zone am Ziel → met`, { tag: spec.tag }, () => {
    expect(stateOf(run(spec.target, spec.target + 50))).toBe('met');
  });
  test(`${spec.id}: ohne D wird am Ziel gemessen`, { tag: spec.tag }, () => {
    expect(stateOf(run(spec.target, null))).toBe('met');
    expect(stateOf(run(overshoot, null))).toBe('unmet');
  });
}

// Eine D1-Zone zählt an D erst, wenn ihre Fraktalkerze UND die 2 rechten Nachbarkerzen vor D geschlossen haben (A46.1; FRZ-01..04). D selbst braucht keinen Kerzenschluss.
// D1-Kerze k deckt die H4-Kerzen 6k bis 6k+5. Die Fraktal-Kerze ist die tiefste, ihre Nachbarn liegen höher.
// `skip`: D1-Kerzen, die fehlen (Wochenende); die Nachbarn zählen als Kerzen, nicht als Sekunden.
for (const spec of ZONE_SPECS) {
  for (const buy of [true, false]) {
    for (const c of [
      { name: 'D liegt in der Fraktal-Kerze', dip: 7, dIdx: 44, want: 'unmet' },
      { name: 'D liegt in der ersten Nachbar-Kerze', dip: 6, dIdx: 44, want: 'unmet' },
      { name: 'D liegt in der zweiten Nachbar-Kerze', dip: 6, dIdx: 50, want: 'unmet' },
      { name: 'D öffnet, wenn die zweite Nachbar-Kerze schließt', dip: 6, dIdx: 54, want: 'met' },
      { name: 'beide Nachbarn schlossen vor D', dip: 3, dIdx: 44, want: 'met' },
      { name: 'Freitag-Fraktal, D öffnet mit der ersten Nachbar-Kerze (Montag)', dip: 7, dIdx: 60, skip: [8, 9], want: 'unmet' },
      { name: 'Freitag-Fraktal, D in der zweiten Nachbar-Kerze (Dienstag)', dip: 7, dIdx: 66, skip: [8, 9], want: 'unmet' },
      { name: 'Freitag-Fraktal, D öffnet nach dem Dienstag', dip: 7, dIdx: 72, skip: [8, 9], want: 'met' },
    ] as ReadonlyArray<{ name: string; dip: number; dIdx: number; skip?: number[]; want: 'met' | 'unmet' }>) {
      test(`${spec.id}: ${buy ? 'Kauf' : 'Verkauf'}, D1-Zone, ${c.name} → ${c.want}`, { tag: spec.tag }, () => {
        const h4 = Array.from({ length: 84 }, (_, i) => bar(i * H4, 2999, 3001, 3000));
        const low = spec.target;
        const d1 = Array.from({ length: 14 }, (_, i) => i)
          .filter((i) => !c.skip?.includes(i))
          .map((i) => i === c.dip ? fractal(i * D1, low, low + 3, low + 1) : bar(i * D1, low + 2 + i * 0.01, low + 4 + i * 0.01, low + 3 + i * 0.01));
        const ctx = new FormationContext('TEST', { H4: buy ? h4 : h4.map(reflect), D1: buy ? d1 : d1.map(reflect) }, { trend: FIXTURE_TREND });
        const anchor = (idx: number, price: number) => ({ time: idx * H4, price: buy ? price : -price });
        const candidate = spec.check(ctx, 84 * H4, {
          tf: 'H4', x: anchor(36, 0), a: anchor(38, 1000), b: anchor(40, 'b' in spec ? spec.b : 200), c: anchor(42, spec.c), d: anchor(c.dIdx, spec.target),
        });
        expect(candidate.checks.find((x) => x.id === spec.id)?.state).toBe(c.want);
      });
    }
  }
}

// Zusammengelegte Zone: ein jüngeres, noch unbestätigtes Mitglied nimmt dem älteren, bestätigten die Zone nicht (A46.1). Ältere D1-Kerze 3 (Rechteck Ziel − 2.5 bis − 0.1), jüngere D1-Kerze 6 (Ziel − 0.2 bis + 1.5, überlappt, ohne die ältere zu brechen); mit `shift` 1.5 liegt das Ziel nur im älteren.
// Das Ziel liegt nur im Rechteck des jüngeren Mitglieds: es zählt erst, wenn dieses bestätigt ist (schließt mit der Nachbar-Kerze 8 bei H4-Kerze 54).
// Ist D nicht erreicht, misst die Zeile am Ziel-Preis mit der Zone, wie sie jetzt besteht (ein Zwischenextrem ist kein D).
for (const spec of ZONE_SPECS) {
  for (const buy of [true, false]) {
    for (const c of [
      { name: 'zusammengelegte Zone, Ziel nur im unbestätigten jüngeren Mitglied, D davor', dIdx: 44, miss: false, shift: 0, want: 'unmet' },
      { name: 'zusammengelegte Zone, Ziel nur im jüngeren Mitglied, D nach dessen Bestätigung', dIdx: 54, miss: false, shift: 0, want: 'met' },
      { name: 'zusammengelegte Zone, Ziel nur im bestätigten älteren Mitglied, D vor dem jüngeren', dIdx: 44, miss: false, shift: 1.5, want: 'met' },
      { name: 'D nicht erreicht, Zone inzwischen bestätigt', dIdx: 44, miss: true, shift: 0, want: 'met' },
    ] as const) {
      test(`${spec.id}: ${buy ? 'Kauf' : 'Verkauf'}, D1-Zone, ${c.name} → ${c.want}`, { tag: spec.tag }, () => {
        const h4 = Array.from({ length: 84 }, (_, i) => bar(i * H4, 2999, 3001, 3000));
        const t = spec.target;
        const z = t + c.shift;
        const dips: Record<number, FormationBar> = { 3: fractal(3 * D1, z - 2.5, z + 3, z - 0.1), 6: fractal(6 * D1, z - 0.2, z + 3, z + 1.5) };
        const d1 = Array.from({ length: 14 }, (_, i) => dips[i] ?? bar(i * D1, z + 4 + i * 0.01, z + 6 + i * 0.01, z + 5 + i * 0.01));
        const ctx = new FormationContext('TEST', { H4: buy ? h4 : h4.map(reflect), D1: buy ? d1 : d1.map(reflect) }, { trend: FIXTURE_TREND });
        const anchor = (idx: number, price: number) => ({ time: idx * H4, price: buy ? price : -price });
        const candidate = spec.check(ctx, 84 * H4, {
          tf: 'H4', x: anchor(36, 0), a: anchor(38, 1000), b: anchor(40, 'b' in spec ? spec.b : 200), c: anchor(42, spec.c), d: anchor(c.dIdx, c.miss ? t + 50 : t),
        });
        expect(candidate.checks.find((x) => x.id === spec.id)?.state).toBe(c.want);
      });
    }
  }
}

// Zonen zählen nur aus der Formations-Zeiteinheit oder einer höheren (Regelbuch: „der Formations- oder einer höheren ZE“)
type Tf = keyof typeof DUR;
for (const spec of ZONE_SPECS) {
  for (const c of [
    { form: 'H4', zone: 'H1', want: 'unmet' },
    { form: 'H4', zone: 'H4', want: 'met' },
    { form: 'H4', zone: 'D1', want: 'met' },
    { form: 'D1', zone: 'H4', want: 'unmet' },
    { form: 'H1', zone: 'M15', want: 'unmet' },
    { form: 'M15', zone: 'H1', want: 'met' },
    { form: 'M15', zone: 'M15', want: 'met' },
  ] as const) {
    test(`${spec.id}: Formation ${c.form}, Zone nur in ${c.zone} → ${c.want}`, { tag: spec.tag }, () => {
      const dur = DUR[c.form as Tf];
      // Grundreihe fällt so steil, dass jede Kerze unter dem Tief ihrer Vorgängerin schließt: sie hat kein Fraktal
      const falling = Array.from({ length: 50 }, (_, i) => bar(i * dur, 2999 - 10 * i, 3001 - 10 * i, 3000 - 10 * i));
      // Fraktal-Tief am Ziel (Zonenbreite 1): in der Grundreihe selbst oder als eigene 5-Kerzen-Reihe der Zonen-Zeiteinheit
      const dip = (time: number): FormationBar => ({ time, low: spec.target, high: spec.target + 4, open: spec.target + 1, close: spec.target + 3 }); // Docht 1 < 2 × Körper 2: keine Manipulationszone
      const own = c.zone === c.form;
      const base = own ? falling.map((b, i) => (i === 24 ? dip(b.time) : b)) : falling;
      const start = 10 * dur;
      const zoneBars = Array.from({ length: 5 }, (_, i) => (i === 2 ? dip(start + i * DUR[c.zone as Tf]) : bar(start + i * DUR[c.zone as Tf], spec.target + 2, spec.target + 4, spec.target + 3)));
      const extra = own ? null : zoneBars;
      const ctx = new FormationContext('TEST', { [c.form]: base, ...(extra ? { [c.zone]: extra } : {}) }, { trend: FIXTURE_TREND });
      const anchor = (idx: number, price: number) => ({ time: idx * dur, price });
      const candidate = spec.check(ctx, 50 * dur, {
        tf: c.form, x: anchor(36, 0), a: anchor(38, 1000), b: anchor(40, 'b' in spec ? spec.b : 200), c: anchor(42, spec.c), d: anchor(44, spec.target),
      });
      expect(candidate.checks.find((x) => x.id === spec.id)?.state).toBe(c.want);
    });
  }
}

test('Pip-Klassen: Währungspaare, Metalle und übrige Symbole', { tag: '@FRM-07' }, () => {
  expect(pipOf('EURUSD')).toBe(0.0001);
  expect(pipOf('eurusd.a')).toBe(0.0001);
  expect(pipOf('USDJPY')).toBe(0.01);
  expect(pipOf('XAUUSD')).toBe(0.1);
  expect(pipOf('XAGUSD')).toBe(0.01);
  expect(pipOf('GERMANY40')).toBe(0.01);
  expect(pipOf('BTCUSD')).toBe(0.01);
});

for (const buy of [true, false]) {
  for (const edge of [{ b: 382.01, want: 'met' }, { b: 382.011, want: 'unmet' }] as const) {
    test(`GAR-03: GERMANY40 ${buy ? 'Kauf' : 'Verkauf'}, B ${edge.b}`, { tag: '@FRM-07' }, () => {
      const bars = Array.from({ length: 12 }, (_, i) => bar(i * H4, 0, 1000, 500));
      const anchor = (idx: number, price: number) => ({ time: idx * H4, price: buy ? price : -price });
      const candidate = checkGarCandidate(new FormationContext('GERMANY40', { H4: buy ? bars : bars.map(reflect) }, { trend: FIXTURE_TREND }), 12 * H4, {
        tf: 'H4', x: anchor(2, 0), a: anchor(4, 1000), b: anchor(6, edge.b), c: anchor(8, 800), d: anchor(10, 300),
      });
      expect(candidate.side).toBe(buy ? 'buy' : 'sell');
      expect(candidate.checks.find((c) => c.id === 'GAR-03')?.state).toBe(edge.want);
    });
  }
}

for (const spec of [
  { id: 'BUT-02', tag: '@FRM-13', check: checkButCandidate, key: 'b', level: 214, short: 214.001, far: 214.02 },
  { id: 'BUT-04', tag: '@FRM-13', check: checkButCandidate, key: 'c', level: 505.6, short: 505.599, far: 505.58 },
  { id: 'BUT-07', tag: '@FRM-13', check: checkButCandidate, key: 'd', level: -272, short: -271.999, far: -271.98 },
  { id: 'BUT-08', tag: '@FRM-13', check: checkButCandidate, key: 'c', level: 694.4, short: 694.399 },
  { id: 'CRB-02', tag: '@FRM-14', check: checkCrbCandidate, key: 'c', level: 505.6, short: 505.599, far: 505.58 },
  { id: 'CRB-04', tag: '@FRM-14', check: checkCrbCandidate, key: 'd', level: -618, short: -617.999, far: -617.98 },
  { id: 'CRB-06', tag: '@FRM-14', check: checkCrbCandidate, key: 'b', level: 618, short: 618.001, far: 618.02 },
  { id: 'CRB-08', tag: '@FRM-14', check: checkCrbCandidate, key: 'b', level: 114, short: 114.001, far: 114.02 },
  { id: 'CYP-03', tag: '@FRM-12', check: checkCypCandidate, key: 'b', level: 618, short: 618.001 },
  { id: 'CYP-04', tag: '@FRM-12', check: checkCypCandidate, key: 'c', level: 1272, short: 1271.999 },
] as const) {
  for (const buy of [true, false]) {
    // Butterfly und Crab berühren bis 1 Pip davor (1209-A16.3, A20.3; Symbol TEST: 0.01): `short` liegt innerhalb, `far` (2 Pip) außerhalb
    for (const edge of [
      { price: spec.level, want: 'met' },
      { price: spec.short, want: 'far' in spec ? 'met' : 'unmet' },
      ...('far' in spec ? [{ price: spec.far, want: 'unmet' }] : []),
    ]) {
      test(`${spec.id}: ${buy ? 'Kauf' : 'Verkauf'}, Pflichtlevel ${edge.price}`, { tag: spec.tag }, () => {
        const bars = Array.from({ length: 12 }, (_, i) => bar(i * H4, -1000, 2000, 500));
        const prices = { x: 0, a: 1000, b: 200, c: 800, d: -700, [spec.key]: edge.price };
        const anchor = (idx: number, price: number) => ({ time: idx * H4, price: buy ? price : -price });
        const candidate = spec.check(new FormationContext('TEST', { H4: buy ? bars : bars.map(reflect) }, { trend: FIXTURE_TREND }), 12 * H4, {
          tf: 'H4', x: anchor(2, prices.x), a: anchor(4, prices.a), b: anchor(6, prices.b), c: anchor(8, prices.c), d: anchor(10, prices.d),
        });
        expect(candidate.side).toBe(buy ? 'buy' : 'sell');
        expect(candidate.checks.find((c) => c.id === spec.id)?.state).toBe(edge.want);
      });
    }
  }
}

for (const buy of [true, false]) {
  test(`BUT-02: ${buy ? 'Kauf' : 'Verkauf'}, exakter Preis 106.42`, { tag: '@FRM-13' }, () => {
    const bars = Array.from({ length: 12 }, (_, i) => bar(i * H4, 90, 140, 110));
    const anchor = (idx: number, price: number) => ({ time: idx * H4, price: buy ? price : -price });
    const candidate = checkButCandidate(new FormationContext('TEST', { H4: buy ? bars : bars.map(reflect) }, { trend: FIXTURE_TREND }), 12 * H4, {
      tf: 'H4', x: anchor(2, 100), a: anchor(4, 130), b: anchor(6, 106.42), c: anchor(8, 120), d: anchor(10, 91.84),
    });
    expect(candidate.checks.find((c) => c.id === 'BUT-02')?.state).toBe('met');
  });
}

for (const buy of [true, false]) {
  for (const edge of [{ d: 428.01, want: 'met' }, { d: 428.011, want: 'unmet' }] as const) {
    test(`CYP-07: ${buy ? 'Kauf' : 'Verkauf'}, 1-Pip-Grenze bei D ${edge.d}`, { tag: '@FRM-12' }, () => {
      const bars = Array.from({ length: 12 }, (_, i) => bar(i * H4, 0, 2000, 500));
      const anchor = (idx: number, price: number) => ({ time: idx * H4, price: buy ? price : -price });
      const candidate = checkCypCandidate(new FormationContext('TEST', { H4: buy ? bars : bars.map(reflect) }, { trend: FIXTURE_TREND }), 12 * H4, {
        tf: 'H4', x: anchor(2, 0), a: anchor(4, 1000), b: anchor(6, 500), c: anchor(8, 2000), d: anchor(10, edge.d),
      });
      expect(candidate.checks.find((c) => c.id === 'CYP-07')?.state).toBe(edge.want);
    });
  }
}

for (const spec of [
  { id: 'GAR-10', check: checkGarCandidate, b: 500 },
  { id: 'BAT-11', check: checkBatCandidate, b: 200 },
]) {
  test(`${spec.id}: ohne ATR (zu wenige Kerzen) ist die Zeile ☐ und nicht messbar`, { tag: '@FRM-07' }, () => {
    const bars = Array.from({ length: 12 }, (_, i) => bar(i * H4, 500, 500, 500)); // flache Kerzen: kein Fraktal, keine Zone
    const anchor = (idx: number, price: number) => ({ time: idx * H4, price });
    const candidate = spec.check(new FormationContext('TEST', { H4: bars }, { trend: FIXTURE_TREND }), 12 * H4, {
      tf: 'H4', x: anchor(2, 0), a: anchor(4, 1000), b: anchor(6, spec.b), c: anchor(8, 800), d: anchor(10, 300),
    });
    expect(candidate.checks.find((c) => c.id === spec.id.replace(/-\d+$/, '-09'))?.state).toBe('unmeasurable');
    expect(candidate.checks.find((c) => c.id === spec.id)?.state).toBe('unmet');
  });
}
