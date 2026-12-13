/**
 * Kerzenreihen für das verlängerte AB=CD (1208-A8, P6), von Hand gerechnet.
 *
 * A 100, B 130 (AB = 30), C 109 (Tiefe 0,70). Stufen: Level 1 = 139, AB × 1,382 = 150,46, AB × 1,618 = 157,54.
 * Die Vorlauf-Hochs 157,6 / 150,5 / 139 sind die Zonen am D der drei Stufen. „Erreicht“ heißt Docht höchstens 1,5 (5 % von AB) darunter.
 * Alle Kerzen nach C sind gleichmäßig klein (3,5 je Kerze): keine volumenstarke Kerze, also kein anderer Ausschluss als ABCD-22.
 */
import { walk, zig, type Row } from './formation-rows';

/** Vorlauf mit den Zonen der drei Stufen, dann A, B, C (Indizes 42, 50, 58) */
export const VORLAUF = [157.6, 120, 150.5, 120, 139, 100, 130, 109];
/** Zone der Stufe 1,618 höher (158,6): ein Docht knapp über 1,618 × AB (157,54) bleibt in der Zone (P8) */
export const VORLAUF_HIGH_1618 = [158.6, ...VORLAUF.slice(1)];
/** Ohne die Zone der Stufe 1,382 */
export const VORLAUF_NO_1382 = [157.6, 120, 139, 100, 130, 109];
/** Ohne die Zone am Level 1 */
export const VORLAUF_NO_1 = [157.6, 120, 150.5, 100, 130, 109];
export const A_IDX = 42;
export const B_IDX = 50;
export const C_IDX = 58;

/** Vorlauf bis C (letzte Kerze = C), danach Kerzen mit diesen Schlusskursen */
export function after(closes: readonly number[], points: number[] = VORLAUF): Row[] {
  const base = zig(points, 8, 0);
  return [...base, ...walk(base[base.length - 1][3], [...closes])];
}

/** Indizes 59–66: der D-Schenkel bis unter Level 1 */
export const UP = [112.5, 116, 119.5, 123, 126.5, 130, 133, 136.5];
/** Index 67: Schluss 140 jenseits der Zone am Level 1 (Stufe 1,382) */
export const JUMP = [...UP, 140];
/** Index 70: Docht 149,6 berührt 150,46; Schluss 149,5 unter der Zone */
export const TOUCH_1382 = [...JUMP, 143.5, 147, 149.5];
/** Index 70: Schluss 152 jenseits der Zone bei 150,46 (Stufe 1,618) */
export const BEYOND_1382 = [...JUMP, 143.5, 147, 152];
/** Index 72: Docht 156,9 berührt 157,54; Schluss 156,8 unter der Zone */
export const TOUCH_1618 = [...BEYOND_1382, 154.5, 156.8];
/** Index 73: Schluss 159,5; der Docht läuft über 1,618 × AB hinaus (`maxCdAb`) */
export const BEYOND_1618 = [...TOUCH_1618, 159.5];
