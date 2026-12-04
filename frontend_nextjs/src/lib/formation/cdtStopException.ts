/**
 * CDT-15 als Stop-Ausnahme des Doppeltops (1203-P1.7, Halil 2026-12-03): ein Schluss jenseits des Stops (Außenkante der Zone von H1) ist kein Stop, wenn die Kerze
 * nicht volumenstark ist (SIG-34) und die Ausdehnung der Fib Impulsbeginn → H1 noch unter `violationExtension` liegt (FIB-21). Ohne Impulsbeginn (`len` 0) gibt es keine
 * Ausnahme. Eine Kerze, deren Volumen unbekannt ist (`null`, SIG-34 hat noch keinen Vorlauf), ist kein Stop: der Handel bleibt offen (wie `violated` in cdt.ts, das dort
 * `null` gibt). Die Regel steht als Daten im Stand (`stopException`), also rechnet `recheck` sie auf neuen Kerzen gleich nach; die Datei bindet sie beim Laden
 * (`cdtChecks.ts` lädt sie, `history.ts` über `scan.ts`).
 */
import { outward, wickEnd, type ZoneSide } from './frz';
import { wideRange } from './indicators';
import { defineStopException, type StopException } from './tradeStatus';
import type { FormationBar, Side } from './types';

export const CDT_STOP_EXCEPTION = 'CDT-15';

/** Eingaben der Regel: Öffnungszeit und Preis von H1, Länge Impulsbeginn → H1 (0: keine Ausnahme) und die Ausdehnung, ab der der Schluss ein Stop ist */
export const cdtStopException = (h1Time: number, h1Price: number, len: number, extension: number): StopException => ({
  kind: CDT_STOP_EXCEPTION,
  params: { h1Time, h1Price, len, extension },
});

interface Series {
  wide: (boolean | null)[];
  h1Idx: Map<number, number>;
  /** Ausdehnung des äußersten Dochts bis Kerze k, je (H1, Länge) */
  reach: Map<string, number[]>;
}
const seriesOf = new WeakMap<readonly FormationBar[], Series>();

function seriesFor(bars: readonly FormationBar[]): Series {
  let s = seriesOf.get(bars);
  if (!s) seriesOf.set(bars, (s = { wide: wideRange(bars), h1Idx: new Map(bars.map((b, i) => [b.time, i])), reach: new Map() }));
  return s;
}

/** true: der Schluss in Kerze `k` jenseits des Stops ist kein Stop */
function exempt(bars: readonly FormationBar[], k: number, params: Record<string, number>, side: Side): boolean {
  const { h1Time, h1Price, len, extension } = params;
  if (!(len > 0)) return false;
  const s = seriesFor(bars);
  const h1 = s.h1Idx.get(h1Time);
  if (h1 === undefined || k <= h1) return false;
  const es: ZoneSide = side === 'sell' ? 'resistance' : 'support';
  const id = `${h1Time}|${len}`;
  let reach = s.reach.get(id);
  if (!reach) s.reach.set(id, (reach = []));
  // Ausdehnung bis Kerze k: der größte Docht jenseits von H1 seit H1 (die Kerze k zählt mit, wie in `violated`)
  while (reach.length <= k - h1 - 1) {
    const j = h1 + 1 + reach.length;
    const prev = reach.length > 0 ? reach[reach.length - 1] : 0;
    reach.push(Math.max(prev, (outward(es, wickEnd(bars[j], es)) - outward(es, h1Price)) / len));
  }
  return reach[k - h1 - 1] < extension && s.wide[k] !== true;
}

defineStopException(CDT_STOP_EXCEPTION, (bars, k, params, side) => exempt(bars, k, params, side));
