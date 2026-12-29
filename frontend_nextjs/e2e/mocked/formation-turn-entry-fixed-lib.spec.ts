/**
 * 1227-A3.17: Der Umkehr-Einstieg von Butterfly, Crab, Gartley und Bat hängt nur an Kerzen bis zum Schluss seiner Kerze. Die Suche läuft auch zwischen zwei Schlüssen
 * (jede M15-Kerze); die Zonen-Prüfung der letzten geschlossenen H4-Kerze sah dann H1-Kerzen aus der noch offenen H4-Kerze und gab ihr einen Einstieg, der zum Schluss
 * nicht da war und mit der nächsten H4-Kerze weiterrückte.
 *
 * Reihe: nach dem D ein H4-Engulf (Kerze `k`) weit über dem Band am D (nur die Zonen-Prüfung kann ihn annehmen, und zum Schluss von `k` liegt dort keine Zone). In der
 * nächsten, noch offenen H4-Kerze (`k` + 1) bildet H1 eine Umkehrkerze am D. Erst zum Schluss von `k` + 1 ist das ein Einstieg, und zwar in `k` + 1.
 * Butterfly und Crab warten ohne RSI-Extrem auf die Umkehrkerze; Bat ist durch SIG-38 gesperrt, Gartley durch den Spread der Berührungskerze (1216-A14).
 */
import { expect, test } from '@playwright/test';
import { checkBatCandidate } from '../../src/lib/formation/batChecks';
import { checkButCandidate } from '../../src/lib/formation/butChecks';
import { FormationContext } from '../../src/lib/formation/context';
import { checkCrbCandidate } from '../../src/lib/formation/crbChecks';
import { checkGarCandidate } from '../../src/lib/formation/garChecks';
import { H1, H4, barsOf, plain, zig, type Row } from '../fixtures/formation-rows';
import { atOf, chop, harmonic, type At } from '../fixtures/formation-harmonic';
import { FIXTURE_TREND } from '../fixtures/formation-trend';

const PER = H4 / H1;
const SHORT = atOf();
const noisy = (points: number[]) => chop(harmonic(points), SHORT.d! - 5, SHORT.d! - 1);

interface Form {
  name: string;
  tag: string;
  check: typeof checkButCandidate;
  rows: Row[];
  at: At;
  /** Preis des D */
  d: number;
  /** Abstand der Kerzen nach dem D und Tiefe des H4-Engulfs: er bleibt über dem Band am D, und der Einstieg (Abstand + 1) bleibt vor dem ersten Ziel (0,382 von A–D) */
  up: number;
  dip: number;
  /** Spread der Berührungskerze: sperrt den Einstieg an der Berührung */
  spread?: number;
  /** Grund der Wartezeile */
  why: string;
}

const FORMS: Form[] = [
  { name: 'Butterfly', tag: '@FRM-13', check: checkButCandidate, rows: noisy([100, 130, 106, 120.16, 91.8]), at: SHORT, d: 91.8, up: 10, dip: 6, why: 'BUT-16' },
  { name: 'Crab', tag: '@FRM-14', check: checkCrbCandidate, rows: noisy([100, 130, 112, 123.68, 81.4]), at: SHORT, d: 81.4, up: 10, dip: 6, why: 'CRB-16' },
  { name: 'Gartley', tag: '@FRM-07', check: checkGarCandidate, rows: zig([100, 130, 111.46, 122.92, 106.41], [18, 4, 4, 5], 3), at: { x: 2, a: 20, b: 24, c: 28, d: 33 }, d: 106.41, up: 6, dip: 3, spread: 30, why: 'spread.wait' },
  { name: 'Bat', tag: '@FRM-07', check: checkBatCandidate, rows: zig([100, 130, 115, 120.8, 103.42], [18, 4, 4, 4], 3), at: { x: 2, a: 20, b: 24, c: 28, d: 32 }, d: 103.42, up: 7, dip: 3, why: 'SIG-38.wait' },
];

for (const f of FORMS) {
  test(`${f.name}: der Umkehr-Einstieg hängt nicht an Kerzen der noch offenen H4-Kerze und rückt später nicht weiter`, { tag: f.tag }, () => {
    const d = f.at.d!;
    const own = f.rows.slice(0, d + 1);
    const T = f.d + f.up;
    const low = T - f.dip;
    own.push(plain(T, T), [T + 2, T + 2.2, low, low + 0.2], [low + 0.2, T + 3, low, T + 2.8], plain(T + 1, T + 1), plain(T + 1, T + 1), plain(T + 1, T + 1));
    const k = d + 3;
    // H1: ruhig weit über dem D, nur in der H4-Kerze k + 1 die Umkehrkerze am D
    const h1: Row[] = Array.from({ length: (k + 4) * PER }, () => plain(T, T));
    const price = f.d + 1;
    h1[(k + 1) * PER] = [price + 0.5, price + 0.6, price - 0.1, price];
    h1[(k + 1) * PER + 1] = [price, price + 1.2, price - 0.1, price + 1.1];
    const h4 = barsOf(own, H4);
    if (f.spread !== undefined) h4[d].spread = f.spread;
    const point = (key: keyof At, high: boolean) => ({ time: f.at[key]! * H4, price: own[f.at[key]!][high ? 1 : 2] });
    const pts = { tf: 'H4' as const, x: point('x', false), a: point('a', true), b: point('b', false), c: point('c', true), d: point('d', false) };
    // jeder Stand mit eigenem Kontext (wie jede neue Suche) und einmal derselbe Kontext über alle Stände (wie der Verlauf)
    const fresh = () => new FormationContext('TEST', { H4: h4, H1: barsOf(h1, H1) }, { trend: FIXTURE_TREND });
    const one = fresh();
    const close = (k + 1) * H4;
    for (const [mode, ctxOf] of [['neuer Kontext', fresh], ['ein Kontext', () => one]] as const) {
      const at = (h: number) => {
        const c = f.check(ctxOf(), close + h * H1, pts);
        return [c.trade?.entryIdx ?? null, c.trade?.entry ?? null, c.trade?.reason.entry ?? null];
      };
      // zum Schluss von k wartet die Formation, und in der offenen Kerze danach bleibt es dabei
      for (const h of [0, 1, 2, 3]) expect(at(h), `${mode}, +${h} h`).toEqual([null, null, f.why]);
      // mit dem Schluss von k + 1 steigt sie dort ein und bleibt dort
      for (const h of [4, 5, 7, 8, 12]) expect(at(h).slice(0, 2), `${mode}, +${h} h`).toEqual([k + 1, T + 1]);
    }
  });
}
