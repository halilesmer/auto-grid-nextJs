/**
 * Handelswerte zur Anzeige (A40.3): CRV, Risiko, Gewinn und Not-SL. Reine Rechnung ohne Abhängigkeiten.
 * Das Anbringen an einen Kandidaten (mit Veto und SIG-29) steht in `tradeApply.ts`.
 */
import type { Side, Trade } from './types';

/**
 * Zwei Preise sind gleich, wenn sie sich nur in der Rechengenauigkeit unterscheiden (1214-A2.8): Kurse liegen auf ganzen Punkten, ein Abstand unter 1e-9 des Preises ist
 * nur der Fehler der Dezimalzahl (1,41979 gegen 1,4197899999999999). Ein Punkt ist bei jedem Symbol viel größer (5 Stellen bei 1,4: 7e-6 des Preises; Index 24000 mit 0,01: 4e-7).
 */
export const PRICE_EPS = 1e-9;
export const samePrice = (a: number, b: number): boolean => Math.abs(a - b) <= PRICE_EPS * Math.max(1, Math.abs(a), Math.abs(b));

/** CRV = Abstand Einstieg → Ziel durch Abstand Einstieg → Stop; null bei Risiko 0 (auch bei gleichem Preis nur in der Rechengenauigkeit, 1214-A2.8) */
export function crvOf(entry: number, stop: number, target: number): number | null {
  const risk = Math.abs(stop - entry);
  return risk > 0 && !samePrice(entry, stop) ? Math.abs(entry - target) / risk : null;
}

/** Grund, warum `entryGate` einen Handel nicht eröffnet */
export type EntryGateReason = 'noRisk' | 'spread' | 'crv';

/** Rundung bei Dezimalpreisen: 1:1 soll nicht durch 1,0000000000000002 als „über 1“ gelten */
export const CRV_EPS = 1e-9;

/**
 * Nur für Tests der Suchmechanik (wie `entryRule: false` bei AB=CD): `on = false` lässt die CRV-Sperre (1214-A2.2.1) weg, damit handgebaute Reihen mit CRV unter 1 die Mechanik
 * eines eingegangenen Handels prüfen können. Die App schaltet sie nie aus.
 */
export const crvGate = { on: true };

/**
 * Einstiegs-Tor (1214-A2.8): die eine Stelle, die entscheidet, ob ein Handel mit diesen Werten eröffnet wird; `null` = ja, sonst der Grund, in dieser Reihenfolge:
 * - `noRisk`: der Stop liegt nicht auf der Verlustseite des Einstiegs, oder Stop und Einstieg sind derselbe Preis (`samePrice`). Kurse liegen auf ganzen Punkten,
 *   ein Risiko unter einem Punkt ist darum 0 (nur der Fehler der Dezimalzahl).
 * - `spread` (1214-A2.8.1 = A, Halil 2026-12-15): das Risiko ist kleiner als der Spread der Einstiegskerze (`spread`, Preis). Ein Kauf öffnet am Ask, sein Stop löst am Bid
 *   aus (A2.1.2): ein Stop näher als der Spread wäre beim Öffnen schon erreicht. Genau der Spread ist erlaubt. Ohne Spread (keine Spalte) gilt die Sperre nicht.
 * - `crv` (1214-A2.2.1 = A, Halil 2026-12-15; Regelbuch HDL-02 „CRV ≥ 1 an TP1, sonst kein Trade“): das Verhältnis Gewinn zu Risiko bis zum Ziel ist kleiner als 1
 *   (`CRV_EPS`: genau 1 ist erlaubt). Gemessen an TP1, ohne TP1 am einen Ziel; AB=CD gibt TP1 am Einstieg (`tp1AtEntry`). Ohne Ziel (`tp1` null) gilt die Sperre nicht.
 *
 * Aufrufer: `openEntry` (entryOpen.ts) für `withTrade` (tradeApply.ts) und jede Stelle, die einen Handel ohne `withTrade` baut (die leichten Kandidaten früherer Basen in
 * cdtChecks.ts, f2618Checks.ts, tdfChecks.ts, libChecks.ts, oboChecks.ts), und der leichte AB=CD-Handel (abcdChecks.ts, Umkehrweg und Level-Weg). Sonst sähe das Handelsbuch
 * andere Handel als die Suche. Weitere Sperren gehören hierher, nicht an die Aufrufer.
 */
export function entryGate(trade: { entry: number; stop: number; tp1: number | null; spread?: number | null }, side: Side): EntryGateReason | null {
  const risk = side === 'buy' ? trade.entry - trade.stop : trade.stop - trade.entry;
  if (!(risk > 0) || samePrice(trade.entry, trade.stop)) return 'noRisk';
  const { spread } = trade;
  if (spread !== null && spread !== undefined && spread > 0 && risk < spread && !samePrice(risk, spread)) return 'spread';
  if (crvGate.on && trade.tp1 !== null) {
    const reward = side === 'buy' ? trade.tp1 - trade.entry : trade.entry - trade.tp1;
    if (!(reward / risk >= 1 - CRV_EPS)) return 'crv';
  }
  return null;
}

/** Pip-Größe als Preis: 10 × Punkt bei 3 oder 5 Nachkommastellen, sonst null (dann zeigt die Anzeige den Preisabstand) */
export const pipSizeOf = (digits: number | null): number | null => (digits === 3 || digits === 5 ? 10 ** (1 - digits) : null);

export interface TradeMetrics {
  risk: number;
  reward: number;
  crv: number;
}

/**
 * Risiko, Gewinn und CRV bis TP1 in Richtung der Seite; null, wenn ein Wert fehlt, Stop oder Ziel nicht auf ihrer Seite des Einstiegs liegen
 * (`!(x > 0)` fängt auch NaN ab) oder Stop und Einstieg derselbe Preis sind (`samePrice`).
 */
export function tradeMetrics(trade: Pick<Trade, 'entry' | 'stop' | 'tp1'> & Partial<Pick<Trade, 'tp1AtEntry'>>, side: Side): TradeMetrics | null {
  // AB=CD: das Verhältnis gilt am Einstieg (TP1 am Einstieg), nicht am mitlaufenden TP1
  const { entry, stop } = trade;
  const tp1 = trade.tp1AtEntry ?? trade.tp1;
  if (entry === null || stop === null || tp1 === null) return null;
  const risk = side === 'buy' ? entry - stop : stop - entry;
  const reward = side === 'buy' ? tp1 - entry : entry - tp1;
  // Einstieg = Stop bis auf die Rechengenauigkeit ist kein Risiko (1214-A2.8: sonst CRV 3,8e13)
  if (!(risk > 0) || !(reward > 0) || samePrice(entry, stop)) return null;
  const crv = reward / risk;
  return Number.isFinite(crv) ? { risk, reward, crv } : null;
}

export interface TradeOutcomes {
  /** Stop: das ganze Risiko */
  stop: number;
  /** TP1 zum Anteil, der Rest schließt am Einstieg */
  tp1: number;
  /** TP1 und TP2 zu ihren Anteilen, der Rest schließt am Einstieg (mit großem Ziel) oder ist ganz geschlossen (ohne) */
  tp12: number;
  /** Nur mit großem AB=CD-Ziel (1114-A4.3): alle drei Ziele, je ein Drittel */
  tp123?: number;
}

type OutcomeTrade = Pick<Trade, 'entry' | 'stop' | 'tp1'> & Partial<Pick<Trade, 'tp1AtEntry' | 'tp2' | 'tp2AtEntry' | 'tpBig' | 'tpBigAtEntry'>>;

/**
 * Ergebnis in R (Risiko = 1) der Wege (1114-A4.2, A4.3): Stop −1; TP1 und Rest am Einstieg; TP1 und TP2; mit großem Ziel dazu alle drei.
 * Ohne großes Ziel gilt ½ · ½: TP1 = 0.5 × TP1-Abstand / Risiko, TP1 und TP2 = 0.5 × (TP1- + TP2-Abstand) / Risiko.
 * Mit großem Ziel gilt ⅓ · ⅓ · ⅓ (TP2: ⅓ × (r1 + r2), alle drei: ⅓ × (r1 + r2 + r3)). Alle Abstände gelten am Einstieg.
 * null ohne TP2 oder bei falscher Seite.
 */
export function outcomesOf(trade: OutcomeTrade, side: Side): TradeOutcomes | null {
  const m = tradeMetrics(trade, side);
  const tp2 = trade.tp2AtEntry ?? trade.tp2;
  if (m === null || tp2 === undefined || trade.entry === null) return null;
  const reward2 = side === 'buy' ? tp2 - trade.entry : trade.entry - tp2;
  if (!(reward2 > 0)) return null;
  if (trade.tpBigAtEntry === undefined) return { stop: -1, tp1: (0.5 * m.reward) / m.risk, tp12: (0.5 * (m.reward + reward2)) / m.risk };
  const reward3 = side === 'buy' ? trade.tpBigAtEntry - trade.entry : trade.entry - trade.tpBigAtEntry;
  if (!(reward3 > 0)) return null;
  return {
    stop: -1,
    tp1: m.reward / (3 * m.risk),
    tp12: (m.reward + reward2) / (3 * m.risk),
    tp123: (m.reward + reward2 + reward3) / (3 * m.risk),
  };
}

/**
 * Tatsächliches Ergebnis in R (1115-A21.1): TP1, TP2 und das große Ziel zählen zu den Preisen, die `tradeStatusOf` beim Erreichen festhielt, nicht zu den Werten am Einstieg.
 * Risiko bleibt der Abstand Einstieg → ursprünglicher Stop. Stop −1 (auch bei Schluss-Stop; Engulf-Stop der Bat: Abstand bis zum nachgezogenen Stop). Ohne Status, offen oder ohne Zählpreis gilt `outcomesOf`;
 * bei TP1 erreicht zeigt der Weg „TP1 und TP2“ den Zählpreis von TP1 und das aktuelle TP2 (`trade.tp2`), der Weg „alle drei“ dazu das aktuelle große Ziel.
 */
export function realizedOutcomesOf(
  trade: OutcomeTrade,
  side: Side,
  status: { tp1Fill?: number; tp2Fill?: number; bigFill?: number; stopMovedBy?: 'engulf'; stopNow?: number; stopBy?: 'close' | 'wick' } | undefined,
): TradeOutcomes | null {
  const base = outcomesOf(trade, side);
  const m = tradeMetrics(trade, side);
  // Engulf-Schluss-Stop (1209-A13.3): der Verlust reicht nur bis zum nachgezogenen Stop
  if (base && m && trade.entry !== null && status?.stopMovedBy === 'engulf' && status.stopBy === 'close' && status.stopNow !== undefined) {
    return { ...base, stop: (side === 'buy' ? status.stopNow - trade.entry : trade.entry - status.stopNow) / m.risk };
  }
  if (base === null || m === null || trade.entry === null || status?.tp1Fill === undefined) return base;
  const away = (price: number) => (side === 'buy' ? price - trade.entry! : trade.entry! - price);
  const d1 = away(status.tp1Fill);
  const d2 = away(status.tp2Fill ?? trade.tp2 ?? Number.NaN);
  if (base.tp123 === undefined) {
    return {
      stop: -1,
      tp1: (0.5 * d1) / m.risk,
      tp12: Number.isFinite(d2) ? (0.5 * (d1 + d2)) / m.risk : base.tp12,
    };
  }
  const d3 = away(status.bigFill ?? trade.tpBig ?? Number.NaN);
  return {
    stop: -1,
    tp1: d1 / (3 * m.risk),
    tp12: Number.isFinite(d2) ? (d1 + d2) / (3 * m.risk) : base.tp12,
    tp123: Number.isFinite(d2) && Number.isFinite(d3) ? (d1 + d2 + d3) / (3 * m.risk) : base.tp123,
  };
}

/** Ergebnis in R eines Handels mit einem Ziel (1203-P1.1): Stop −1, Ziel = (Ziel − Einstieg) / Risiko (das CRV); das Ziel ist fest, es gibt keinen Plan-Unterschied */
export interface SingleOutcomes {
  stop: number;
  target: number;
}

export function singleOutcomesOf(trade: Pick<Trade, 'entry' | 'stop' | 'tp1'>, side: Side): SingleOutcomes | null {
  const m = tradeMetrics(trade, side);
  return m ? { stop: -1, target: m.crv } : null;
}

/** Hinweis A4.2.8: eine sehr starke Zone der Gegenseite (Verkauf: Stütze) enthält den Preis; `rect` mit `top` und `bottom` */
export function strongZoneAt(
  zones: { side: 'support' | 'resistance'; strength: 0 | 1 | 2; rect: { top: number; bottom: number } }[],
  price: number,
  side: Side,
): boolean {
  const target = side === 'sell' ? 'support' : 'resistance';
  return zones.some((z) => z.side === target && z.strength === 2 && price >= z.rect.bottom && price <= z.rect.top);
}

/** Not-SL (HDL-41): Schluss-Stop ± 1 × ATR(14) der Zeiteinheit der Formation, gegen die Position; null ohne ATR oder Stop */
export function emergencyStopOf(stop: number | null, side: Side, atr: number | null): number | null {
  if (stop === null || atr === null || !Number.isFinite(atr)) return null;
  return side === 'buy' ? stop - atr : stop + atr;
}

/**
 * Ende der mitlaufenden Ziel-Fib `from → äußerster Docht` (1121-A14.1): ein Docht jenseits des Stops (ohne Schluss dort, also kein Stop)
 * zieht die Ziele nicht weiter; das Ende bleibt am Stop. So liegt TP1 nie auf der Verlustseite des Einstiegs. Ohne Stop (vor dem Einstieg) das Extrem.
 */
export function targetEnd(from: number, extreme: number, stop: number | null): number {
  if (stop === null) return extreme;
  const beyondStop = (from - extreme) * (from - stop) > 0 && Math.abs(from - extreme) > Math.abs(from - stop);
  return beyondStop ? stop : extreme;
}

/** Preis eines Fibonacci-Levels, Notation Start = 1, Ende = 0 (wie `levelPrice` in fib.ts, ohne dessen Abhängigkeiten) */
export const fibPrice = (start: number, end: number, level: number): number => end + level * (start - end);
