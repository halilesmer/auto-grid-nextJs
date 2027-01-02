/**
 * Zeichnungen der Erkennung (`Drawing`) → SVG-Bausteine für das Overlay über dem Chart.
 * Reine Funktion: Koordinaten kommen als Funktionen herein (Zeit → x, Preis → y, RSI → y), Texte als Funktion.
 * Jede Gruppe trägt die Zeichnungs-ID und die Bedingungs-IDs, damit der Hover Zeile ↔ Zeichnung koppeln kann.
 */
import { axisNames, fibLevelPrice, tradeAxisLevels } from './axisLevels';
import { FINAL_POINT, type ScanFormation } from './scan';
import { TRADE_RULES, type Candidate, type Drawing } from './types';
import { entryLevelOf, pendingEntryOf, type PendingEntry } from './entryLevel';
import type { EntrySettings } from './entrySettings';
import { CHAR_PX } from './labelFit';
import { stopStepsOf } from './tradeStatus';
import { ratioKey } from './lineList';
import type { FormationLineRole } from './lineStyle';

export type Tone = 'side' | 'ratio' | 'target' | 'entry' | 'zone' | 'mark' | 'text' | 'stop' | 'profit' | 'muted';

/** Seçilebilir çizginin parçası (1230-A1.2): `keys` sind die Schlüssel aus `lineList.ts` (ist einer ausgeblendet, fällt der Baustein weg); `tag`: Preis eines Namens (Giriş, Stop, Hedef), der am Preisschild der Achse stehen kann */
interface PrimLine { keys?: readonly string[]; tag?: number }

export type Prim = PrimLine & (
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; tone: Tone; role: FormationLineRole; dashed?: boolean; width?: number; dotted?: boolean; /** Früherer Stop (0102-A4): blass */ faded?: true; /** Nachgezogener Stop: gestrichelt */ moved?: true; /** Ohne eigene Klickfläche: liegt auf der Giriş çizgisi */ noHit?: true }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; tone: Tone; role?: FormationLineRole; dashed?: boolean; /** Nur hafte Fläche, ohne Rand (Boyama zwischen Giriş, Stop und Hedef) */ fillOnly?: boolean; /** Risiko bis zum Nachziehen des Stops (0102-A4): blass */ faded?: true }
  | { kind: 'circle'; x: number; y: number; r: number; tone: Tone; open?: boolean; /** D? halkası: tıklanınca işaret menüsü açılır */ ring?: boolean }
  /** Pfeilspitze am Ende einer Linie zu Ziel oder Einstieg (1224-A20): `x`, `y` = Spitze, `angle` = Richtung der Linie */
  | { kind: 'head'; x: number; y: number; angle: number; tone: Tone; role?: FormationLineRole }
  | { kind: 'text'; x: number; y: number; text: string; tone: Tone; anchor?: 'start' | 'end'; bold?: boolean; /** Rolle der Linie, zu der die Schrift gehört: ist sie ausgeblendet, fällt auch die Schrift weg */ role?: FormationLineRole }
);

export interface DrawingGroup {
  id: string;
  rules: string[];
  /** price: Kerzen-Pane (außerhalb des Preisbereichs abgeschnitten), rsi: RSI-Pane */
  pane: 'price' | 'rsi';
  prims: Prim[];
}

export interface LayoutInput {
  candidate: Candidate;
  form: ScanFormation;
  /** Rechte Kante des Zeichenbereichs (ohne Preisachse) */
  width: number;
  /** Letzte geschlossene Kerze: Ziel des gestrichelten Weges bei einer Formation im Aufbau */
  lastBar: { time: number; close: number };
  /** Dauer einer Kerze in Sekunden: ein D, dessen Zeit schon vergangen ist, rückt eine Kerze hinter die letzte Kerze (R1-07) */
  barSec?: number;
  /** Stapel der Abzeichen am rechten Rand (Kanten): die Preisschrift des erwarteten D weicht ihm nach links aus (R1-08) */
  stack?: { left: number; top: number; bottom: number } | null;
  x: (time: number) => number | null;
  y: (price: number) => number | null;
  /** RSI-Wert → y im RSI-Pane (null: Pane nicht vorhanden) */
  yRsi: (value: number) => number | null;
  text: (key: string, params?: Record<string, string | number>) => string;
  fmt: (n: number) => string;
  /** Giriş çizgisi ve D oku ayarları (D oku 1201-A1.8); fehlt: bugünkü eski görünüm */
  opts?: EntrySettings;
  /** Laufender Preis (nur ohne `asOf`): Beginn des Pfeils bei `opts.from === 'live'`, also auch die Lage des Rings (1208-A3.4) */
  live?: number | null;
  /** Per Auge hinzugefügte Formation (1215-A1): ohne Abstandspfeil, der Weg zum „D?“ trägt darum selbst die Pfeilspitze (1224-A20.14) */
  added?: boolean;
  /** Bild für Telegram (FRM-93): ohne Verhältniszahlen und ihre Linien (AB 1,272, D 1,382 …); Einstieg, Stop, Ziele, Punkte und Zonen bleiben */
  plain?: boolean;
  /** Vom Benutzer ausgeblendete Linien (Schlüssel aus `lineList.ts`, 1230-A1.2): Linie und Schrift fallen zusammen weg */
  hidden?: ReadonlySet<string>;
  /** Ausgeblendete Rollen: ihre Schriften und Pfeilspitzen fallen mit weg (die Linien lässt `FormationLayer` weg) */
  hiddenRoles?: ReadonlySet<FormationLineRole>;
  /** Preise, die an der Achse ein Schild mit Namen tragen (1230-A1.1): Giriş, Stop und Hedef stehen dort, hier ohne ihre Schrift */
  axisPrices?: readonly number[];
  /** Linker Rand jedes Schilds an der Achse (FRM-99): die Giriş-, Stop- und Hedef-Linie endet dort; die Namen sind verschieden breit */
  axisEnds?: readonly { price: number; x: number }[];
  /** Sammelt die Schlüssel aller Linien, die diese Formation gerade hat, auch der ausgeblendeten */
  drawn?: Set<string>;
}

/** Beschriftungen, die im Bild für Telegram entfallen: Verhältnisse und Stufen (der Einstieg steht mit Namen und Preis da) */
const PLAIN_HIDDEN = new Set(['levelOne', 'passedLevelOne', 'ext1382', 'ext1618', 'passed1382']);
/** Linien der überschrittenen Stufen (ABCD-30) */
const PASSED_LINES = new Set(['Z-ABCD-13', 'Z-ABCD-15']);

/** Zonen im RSI-Pane: ihre „Preise“ sind RSI-Werte */
const RSI_ZONES = new Set(['Z-CDT-04']);

/** Zeichnet die Erkennung einen Zickzack? Dieselbe Quelle wie `primsOf`; die Legende zeigt die Zickzack-Zeile nur dann */
export const drawsZigzag = (c: Candidate): boolean => c.drawings.some((d) => d.tool === 'zigzag');

/**
 * Erwartetes D einer Formation im Aufbau (A5.5): Preis = Zielniveau (Linie „Level 1“, sonst Mitte der D-Zone, sonst Einstieg),
 * Zeit = C plus die Dauer von AB (liegt rechts der letzten Kerze). Null, wenn die Formation kein D hat, fertig ist oder das Niveau fehlt.
 */
export function expectedD(c: Candidate, form: ScanFormation, after?: { time: number; step: number }): { time: number; price: number } | null {
  // Endpunkt nicht D (1208-A3): eine Kerze hinter der letzten, Preis aus `pendingEntryOf`
  if (FINAL_POINT[form] !== 'D') {
    const pending = after ? pendingEntryOf(c, form) : null;
    if (!pending || !after) return null;
    const time = after.time + after.step;
    return { time, price: pending.priceAt(time) };
  }
  // Wie beim Zeichnen: ein gemessenes D zählt erst, wenn es im Zickzack steht (Ziel erreicht)
  const d = c.points.D;
  const reached = d !== undefined && c.drawings.some((x) => x.tool === 'zigzag' && x.anchors.some((a) => a.time === d.time && a.price === d.price));
  if (c.verdict !== 'forming' || reached) return null;
  const { A, B, C } = c.points;
  if (!A || !B || !C) return null;
  // Giriş seviyesi tek kaynak (D oku 1201-A1.6): önce formun Fib seviyesi, AB=CD çizgisi değil
  const price = entryLevelOf(c, form)?.price;
  if (price === null || price === undefined) return null;
  const time = C.time + Math.max(0, B.time - A.time);
  // Abgelaufene Zeit (R1-07): das D steht frühestens eine Kerze hinter der letzten Kerze, nie zwischen geschlossenen Kerzen
  return { time: after ? Math.max(time, after.time + after.step) : time, price };
}

/**
 * Offener Handel mit Zielpfeil (1218-A6; 1222-A3: alle Formationen). `target`: TDF Z-TDF-09, OBO Z-OBO-05, sonst `trade.tp1`, bei den Harmoniken nach TP1 `trade.tp2`; null sonst.
 * Eine Quelle für den Zielpfeil und für die Messlinie, die er ersetzt (TDF, OBO). Der Pfeil beginnt am Kurs, nicht an einem Strukturpunkt (`goalSpot`).
 */
export function openTargetOf(c: Candidate, form: ScanFormation): { target: number } | null {
  const trade = c.trade;
  if (c.verdict !== 'valid' || trade?.entry === null || trade?.entry === undefined) return null;
  // Ohne Stand kein Handel (1214-A2.1/A2.3.1/A14.2.1: Ziel hinter dem Einstieg, Kopf zu kurz), also kein Zielpfeil.
  // Nach TP1 läuft nur weiter: die Flagge zur Masthöhe, die Harmoniken (Endpunkt D) zum zweiten Ziel; alle anderen haben nur ein Ziel
  const kind = trade.status?.kind;
  const second = kind === 'tp1' && FINAL_POINT[form] === 'D';
  if (kind !== 'open' && !second && !(form === 'TDF' && kind === 'tp1')) return null;
  const drawn = form === 'TDF' || form === 'OBO' ? c.drawings.find((d) => d.id === (form === 'TDF' ? 'Z-TDF-09' : 'Z-OBO-05'))?.anchors[0]?.price : undefined;
  const fixed = second ? trade.tp2 : trade.tp1;
  const target = form === 'TDF' || form === 'OBO' ? drawn : fixed;
  return target === undefined || target === null ? null : { target };
}

/**
 * Legendenzeile zum Ziel: Zielpfeil vom Kurs (offener Handel; 2618 und Libra immer, 1218-A6.5), Messpfeil vom letzten Punkt (Trendfortsetzung und Kopf-Schulter
 * ohne offenen Handel, 1224-A20.10/.11), sonst Zielpunkt und letzte Strecke.
 */
export function targetLegendOf(c: Candidate, form: ScanFormation): 'goalArrow' | 'measureArrow' | 'target' {
  if (openTargetOf(c, form) || form === '2618' || form === 'LIB') return 'goalArrow';
  return form === 'TDF' || form === 'OBO' ? 'measureArrow' : 'target';
}

/** Der Ring des Zielpfeils steht so viele Kerzen rechts der letzten Kerze (1218-A6.5) */
export const GOAL_AHEAD_BARS = 5;

/** Messpunkt des Zielpfeils: laufender Preis bei „live“, sonst der letzte Schluss (wie das Abzeichen) */
export function goalFromPrice(opts: EntrySettings | undefined, live: number | null | undefined, close: number): number {
  return opts && opts.from === 'live' && live !== undefined && live !== null ? live : close;
}

/**
 * Lage des Zielpfeils (1218-A6): Beginn an der letzten Kerze auf Höhe des Kurses, Ring am Ziel `GOAL_AHEAD_BARS` Kerzen rechts davon, höchstens bis `width - 8` (im Zeichenbereich).
 * Null, wenn eine Koordinate fehlt.
 */
export function goalSpot(i: { width: number; lastBar: { time: number }; barSec: number; x: (t: number) => number | null; y: (p: number) => number | null; target: number; fromPrice: number }): { sx: number; sy: number; gx: number; gy: number } | null {
  const sx = i.x(i.lastBar.time);
  const sy = i.y(i.fromPrice);
  const gy = i.y(i.target);
  const ahead = i.x(i.lastBar.time + GOAL_AHEAD_BARS * i.barSec);
  if (sx === null || sy === null || gy === null || ahead === null) return null;
  return { sx, sy, gx: Math.max(sx, Math.min(ahead, i.width - 8)), gy };
}

/** Neigung jedes Pfeils (1208-A3.4, für alle Pfeile der Formationen seit 1224-A20.17): er lehnt nach rechts, waagerechter Weg = 30 % des senkrechten. Kein Pfeil steht senkrecht */
export const ARROW_SLANT = 0.3;

/** Länge einer Pfeilspitze (px); der Abstandspfeil rechnet sie aus seiner Strichdicke (2 px = 10 px) */
export const HEAD_PX = 10;
/** Senkrechter Weg eines kurzen Pfeils, der nur die Stelle des Einstiegs zeigt (px) */
export const SHORT_ARROW_PX = 34;

export interface ArrowLine { x1: number; y1: number; x2: number; y2: number }

/** Schräger Pfeil von Höhe `fromY` genau auf (`tx`, `ty`), Neigung `ARROW_SLANT` */
export const slantTo = (tx: number, ty: number, fromY: number): ArrowLine => ({ x1: tx - ARROW_SLANT * Math.abs(ty - fromY), y1: fromY, x2: tx, y2: ty });

/** Ecken der Pfeilspitze als `points` eines Polygons: Spitze bei (`x`, `y`), Richtung `angle` */
export const headPoints = (x: number, y: number, angle: number, size = HEAD_PX): string =>
  `${x},${y} ${[-0.45, 0.45].map((d) => `${x - size * Math.cos(angle + d)},${y - size * Math.sin(angle + d)}`).join(' ')}`;

/** Die Linie eines Pfeils endet in der Spitze, nicht davor heraus: Endpunkt um 80 % der Spitze zurück (nie hinter den Anfang) */
export function shaftOf(a: ArrowLine, size = HEAD_PX): ArrowLine {
  const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
  const k = len === 0 ? 0 : Math.max(0, 1 - (size * 0.8) / len);
  return { ...a, x2: a.x1 + (a.x2 - a.x1) * k, y2: a.y1 + (a.y2 - a.y1) * k };
}

/** Bedingung „eine Kerze schließt jenseits von B“ der Harmoniken, die sie verlangen */
const B_BREAK: Partial<Record<ScanFormation, string>> = { BUT: 'BUT-06', CRB: 'CRB-05', CYP: 'CYP-15' };

/** Fehlt der B-Bruch? Dann geht der Abstandspfeil zu B und nicht zum „D?“ (Zustand `bBreak` in dArrow.ts) */
export const waitsForB = (c: Candidate, form: ScanFormation): boolean =>
  c.points.B !== undefined && B_BREAK[form] !== undefined && c.checks.find((k) => k.id === B_BREAK[form])?.state === 'unmet';

export interface RingSpotInput {
  candidate: Candidate;
  form: ScanFormation;
  width: number;
  lastBar: { time: number; close: number };
  barSec: number;
  x: (time: number) => number | null;
  y: (price: number) => number | null;
  opts?: EntrySettings;
  live?: number | null;
}

/** Lage des Rings am erwarteten Endpunkt und der Start des Pfeils */
export interface RingSpot {
  x: number;
  y: number;
  price: number;
  fromY: number;
  fromPrice: number;
  /** Waagerechte Grundstellung am letzten Kurs (Beginn ohne Neigung) */
  fromX: number;
  /** x der letzten Kerze */
  lastX: number;
  /** nur Formationen, deren Endpunkt nicht D ist */
  pending: PendingEntry | null;
}

/**
 * Ring am erwarteten Endpunkt, eine Quelle für Zeichnung, Abzeichen und Pfeil. Grundstellung: die erwartete Zeit des D, sonst eine Kerze hinter der letzten.
 * 1208-A3.4: der Ring rückt so weit nach rechts, dass der Pfeil vom Kurs mit der Neigung `ARROW_SLANT` dort endet (am rechten Rand begrenzt).
 */
export function ringSpot(input: RingSpotInput): RingSpot | null {
  const { candidate: c, form, width, lastBar, barSec, x, y, opts, live } = input;
  if (c.verdict !== 'forming') return null;
  const lx0 = x(lastBar.time);
  const ly = y(lastBar.close);
  if (lx0 === null || ly === null) return null;
  const livePrice = opts && opts.from === 'live' && live !== undefined && live !== null ? live : null;
  const fromPrice = livePrice ?? lastBar.close;
  const fromY = y(fromPrice) ?? ly;
  const nextX = x(lastBar.time + barSec);
  const fromX = livePrice !== null ? (nextX ?? lx0 + 6) : lx0 + 6;
  const final = FINAL_POINT[form] !== 'D' ? pendingEntryOf(c, form) : null;
  let base: number;
  let price: number;
  if (FINAL_POINT[form] === 'D') {
    const exp = expectedD(c, form, { time: lastBar.time, step: barSec });
    const level = exp?.price ?? entryLevelOf(c, form)?.price ?? null;
    if (level === null) return null;
    price = level;
    base = Math.max((exp ? x(exp.time) : null) ?? lx0, lx0);
  } else {
    if (!final) return null;
    // Ausbruch per Schluss: steht der letzte Schluss schon jenseits der Kante, wartet nichts mehr auf diesen Weg
    const edge = final.priceAt(lastBar.time);
    if (final.how === 'close' && (c.side === 'buy' ? lastBar.close > edge : lastBar.close < edge)) return null;
    price = final.priceAt(lastBar.time + barSec);
    base = nextX ?? lx0 + 6;
  }
  const place = (at: number) => {
    const py = y(at);
    return py === null ? null : { y: py, x: Math.max(8, Math.min(width - 8, Math.max(base, fromX + ARROW_SLANT * Math.abs(py - fromY)))) };
  };
  let spot = place(price);
  // Schräge Linie: der Ring sitzt auf der Linie an seiner Stelle (Zeit aus dem Kerzenabstand, nie vor der nächsten Kerze), zwei Schritte genügen.
  // Der Preis für Text, Achse und Pips bleibt der der nächsten Kerze: er darf nicht mit Zoom oder Verschieben wandern
  if (final?.sloped && nextX !== null && nextX !== lx0) {
    for (let k = 0; k < 2 && spot; k++) spot = place(final.priceAt(lastBar.time + Math.max(1, (spot.x - lx0) / (nextX - lx0)) * barSec));
  }
  return spot ? { x: spot.x, y: spot.y, price, fromY, fromPrice, fromX, lastX: lx0, pending: final } : null;
}

type LineLook = Omit<Extract<Prim, { kind: 'line' }>, 'kind' | keyof ArrowLine>;

/** Gestrichelter Weg zum erwarteten Endpunkt */
const EXPECTED: LineLook = { tone: 'side', role: 'expected', dashed: true, width: 2 };

/** Linie mit Pfeilspitze am Ende */
const arrowTo = (a: ArrowLine, look: LineLook, tone: Tone): Prim[] => [
  { kind: 'line', ...shaftOf(a), ...look },
  { kind: 'head', x: a.x2, y: a.y2, angle: Math.atan2(a.y2 - a.y1, a.x2 - a.x1), tone, role: look.role },
];

/** Schlüssel des gestrichelten Wegs zum erwarteten Endpunkt */
const PATH_KEYS = ['expected'];
const keyed = (keys: readonly string[], prims: Prim[]): Prim[] => prims.map((p) => ({ ...p, keys }));

/** Schriften des Handels und die Rolle ihrer Linie */
const TRADE_LABEL_ROLE: Partial<Record<string, FormationLineRole>> = { entry: 'entry', stop: 'stop', target: 'takeProfit' };

const pointName = (c: Candidate, time: number, price: number): string | null =>
  Object.entries(c.points).find(([, a]) => a.time === time && a.price === price)?.[0] ?? null;

/** Beginn (Höhe) des kurzen Pfeils auf den Einstieg: er kommt von der Seite des Kurses; ist die Zone schon berührt, von der Seite, von der der Kurs in sie lief (Verkauf: von unten) */
export function shortFromY(spot: RingSpot, side: Candidate['side']): number {
  const fromBelow = spot.pending?.waiting ? side === 'sell' : spot.fromY > spot.y;
  return spot.y + (fromBelow ? SHORT_ARROW_PX : -SHORT_ARROW_PX);
}

export function layoutDrawings(input: LayoutInput): DrawingGroup[] {
  const { candidate, form, width, lastBar, barSec, stack, x, y, yRsi, text, fmt, opts, live, added = false, plain = false, hidden, hiddenRoles, axisPrices = [], axisEnds = [], drawn } = input;
  const off = (key: string) => hidden?.has(key) ?? false;
  const spot = barSec ? ringSpot({ candidate, form, width, lastBar, barSec, x, y, opts, live }) : null;
  // D oku 1201-A1.5: Stop rot, Hedefe grün, Boyama; nur Formationen, deren Endpunkt D ist, und nur mit `opts`
  const dForm = FINAL_POINT[form] === 'D' && opts !== undefined;
  // Handelszeichnungen tragen keine Regel-IDs (`TRADE_RULES` = leer)
  const isTrade = (d: Drawing) => dForm && d.rules.length === 0;
  const final = candidate.points[FINAL_POINT[form]];
  // „Im Aufbau“ mit offenem Endpunkt: der Endpunkt fehlt oder ist noch nicht Teil des Zickzacks (Ziel nicht erreicht)
  const zigzag = candidate.drawings.find((d) => d.tool === 'zigzag');
  const reached = final !== undefined && zigzag !== undefined && zigzag.anchors.some((a) => a.time === final.time && a.price === final.price);
  const forming = candidate.verdict === 'forming' && !reached;
  const out: DrawingGroup[] = [];
  // 1213-A1.3: bei offenem TDF-/OBO-Handel ersetzt der Zielpfeil (`layoutDArrow`) die Messlinie vom LOW, den 4. Punkt des Zickzacks (1218-A6: der Pfeil beginnt am Kurs)
  const goalShown = opts !== undefined && openTargetOf(candidate, form) !== null;
  // 1214-A2.6: schon gesetzte Zonenschriften (Kästen); eine neue Schrift weicht ihnen aus
  const placedZoneLabels: { left: number; right: number; baseline: number }[] = [];

  for (const d of candidate.drawings) {
    const prims = primsOf(d);
    for (const p of prims) p.keys ??= [keyOf(d)];
    if (prims.length > 0) out.push({ id: d.id, rules: d.rules, pane: d.tool === 'rsi' || RSI_ZONES.has(d.id) ? 'rsi' : 'price', prims });
  }
  if (dForm && opts) out.push(...tradeExtras(opts));
  else if (opts) out.push(...tradeLines());
  // 1218-A6.3: der Punkt K der 2618 (Berührung von 0,618) bekommt Ring und Namen wie die Punkte der Zickzacke; die Linie Z-2618-05 zeigte ihn bisher
  const kPoint = form === '2618' ? candidate.points.K : undefined;
  const kx = kPoint ? x(kPoint.time) : null;
  const ky = kPoint ? y(kPoint.price) : null;
  if (kx !== null && ky !== null) {
    out.push({ id: 'K-POINT', rules: ['2618-05'], pane: 'price', prims: [
      { kind: 'circle', x: kx, y: ky, r: 4, tone: 'text', keys: ['K-POINT'] },
      { kind: 'text', x: kx - 4, y: ky + (candidate.side === 'sell' ? -9 : 17), text: text('formation.point2618.touch'), tone: 'text', bold: true, keys: ['K-POINT'] },
    ] });
  }
  return separateLabels(mergeLabels(chosen(movedStop(out))));

  /** Schlüssel einer Zeichnung; die Stufe des AB=CD wechselt mit der Verlängerung ihren Namen (Seviye 1, D 1,382, D 1,618) */
  function keyOf(d: Drawing): string {
    if (d.id !== 'Z-ABCD-02' && d.id !== 'Z-ABCD-06') return d.id;
    return candidate.drawings.find((o) => o.id === 'Z-ABCD-06')?.label ?? 'levelOne';
  }

  /** Nur, was der Benutzer sehen will: vor dem Zusammenlegen und Auseinanderschieben der Schriften, damit Ausgeblendetes keinen Platz belegt */
  function chosen(groups: DrawingGroup[]): DrawingGroup[] {
    if (drawn) for (const g of groups) for (const p of g.prims) p.keys?.forEach((k) => drawn.add(k));
    return groups.flatMap((g) => {
      const prims = g.prims.filter((p) => !p.keys?.some(off) && !(p.tag !== undefined && axisPrices.some((a) => Math.abs(a - p.tag!) < 1e-9)) && !((p.kind === 'text' || p.kind === 'head') && p.role && hiddenRoles?.has(p.role)));
      return prims.length > 0 ? [{ ...g, prims }] : [];
    });
  }

  /** Endpunkt nicht D (CDT, Libra, Kopf-Schulter, Trendfortsetzung, 2618; 0102-A3.1): Giriş, Stop und Hedef ab der Einstiegskerze auf den Preisen der Schilder an der Achse */
  function tradeLines(): DrawingGroup[] {
    const trade = candidate.trade;
    const start = trade?.status?.entryTime;
    // Nur ein eröffneter Handel: „İşlem yok“ und die wartende Formation haben keine Einstiegskerze (beim Warten zeichnet der D-Pfeil die Giriş çizgisi)
    if (candidate.verdict !== 'valid' || !trade || trade.entry === null || start === undefined) return [];
    const sx = x(start);
    if (sx === null) return [];
    const x1 = Math.min(width, Math.max(sx, 0));
    const labels = candidate.drawings.filter((d) => d.tool === 'label');
    // Was eine Zeichnung schon beschriftet, bekommt keine zweite Schrift; der Stop der Umkehrkerze steht dort auf einem anderen Preis, darum zählt beim Stop die Rolle
    const stopWritten = labels.some((d) => d.label === 'stop' || d.anchors.length > 1);
    const written = (price: number) => labels.some((d) => d.anchors.some((a) => Math.abs(a.price - price) < 1e-9));
    const levels: { price: number; role: FormationLineRole; tone: Tone; kind: 'entry' | 'stop' | 'target'; named: boolean }[] = [
      { price: trade.entry, role: 'entry', tone: 'entry', kind: 'entry', named: false },
      ...tradeAxisLevels(candidate).map((l) => (l.kind === 'stop'
        ? { price: l.price, role: 'stop' as const, tone: 'stop' as const, kind: 'stop' as const, named: stopWritten }
        : { price: l.price, role: 'takeProfit' as const, tone: 'profit' as const, kind: 'target' as const, named: written(l.price) })),
    ];
    // Eksendeki adlarla aynı: birden çok hedefte Hedef 1, Hedef 2
    const names = axisNames(levels.map((l) => l.kind), text);
    const prims: Prim[] = levels.flatMap((l, i) => {
      const py = y(l.price);
      if (py === null) return [];
      // Bis an das eigene Schild; ohne Schild bis an den Rand der Zeichnung
      const x2 = axisEnds.find((e) => Math.abs(e.price - l.price) < 1e-9)?.x ?? width;
      const line: Prim = { kind: 'line', x1, y1: py, x2, y2: py, tone: l.tone, role: l.role };
      return l.named ? [line] : [line, { kind: 'text', x: width - 6, y: py - 4, text: names[i], tone: l.tone, anchor: 'end', role: l.role, tag: l.price }];
    });
    return prims.length > 0 ? [{ id: 'TRADE-LINES', rules: TRADE_RULES, pane: 'price', prims }] : [];
  }

  /** Beginn der Handelslinien und der Boyama: die Berührungskerze (Giriş çizgisi); Cypher: die D-Kerze im Marker Z-CYP-06 */
  function entryStartX(): number | null {
    const entryDrawing = candidate.drawings.find((d) => d.tool === 'hline' && d.label === 'entry');
    const startTime = entryDrawing?.anchors[0]?.time ?? candidate.drawings.find((d) => d.id === 'Z-CYP-06')?.anchors[1]?.time;
    const sx = startTime === undefined ? null : x(startTime);
    return sx === null ? null : Math.min(width, Math.max(sx, 0));
  }

  /** Nachgezogener Stop einer D-Formation (0102-A4): je Stufe ein Abschnitt ab ihrer Kerze, der letzte gilt; null, solange der Stop steht */
  function stopSegments(): { x1: number; x2: number; price: number; past: boolean }[] | null {
    const trade = candidate.trade;
    const steps = trade?.status && stopStepsOf(trade.status);
    const line = entryStartX();
    // „İşlem yok“ (`blocked`, 1214-A2.5.1): die Karte liest den Stand nicht, die Zeichnung also auch nicht
    if (!dForm || !trade || trade.blocked || trade.stop === null || !steps || line === null) return null;
    // Cypher: die Linien beginnen an der D-Kerze, und der äußerste Docht D kann nach dem Einstieg liegen; die Spur beginnt spätestens an der Einstiegskerze
    const entered = trade.status?.entryTime === undefined ? null : x(trade.status.entryTime);
    const x0 = entered === null ? line : Math.min(line, Math.max(entered, 0));
    const starts = [{ at: x0, price: trade.stop }];
    for (const s of steps) {
      const at = x(s.time);
      if (at === null) return null;
      starts.push({ at: Math.min(width, Math.max(at, 0)), price: s.price });
    }
    return starts.map((s, i) => {
      const past = i < starts.length - 1;
      return { x1: s.at, x2: past ? starts[i + 1].at : width - 6, price: s.price, past };
    }).filter((s) => !s.past || s.x2 > s.x1);
  }

  /**
   * Nachgezogener Stop (0102-A4, B): statt der Stop-Linie der Zeichnung die früheren Stufen blass bis zu ihrer Ablösung und der geltende Stop gestrichelt,
   * mit einem Namen an seinem Preis; die Gruppe kommt nach hinten, damit sie über der Giriş çizgisi auf demselben Preis liegt
   */
  function movedStop(groups: DrawingGroup[]): DrawingGroup[] {
    const segments = stopSegments();
    const isStop = (p: Prim) => (p.kind === 'line' || p.kind === 'text') && p.role === 'stop';
    const host = groups.find((g) => g.prims.some((p) => p.kind === 'line' && p.role === 'stop'));
    if (!segments || !host) return groups;
    const keys = host.prims.find(isStop)?.keys;
    const nameKeys = groups.flatMap((g) => g.prims).find((p) => p.kind === 'text' && p.role === 'stop')?.keys ?? keys;
    const now = segments[segments.length - 1];
    const prims: Prim[] = segments.flatMap((s) => {
      const py = y(s.price);
      if (py === null) return [];
      // Liegt der geltende Stop am Einstieg, bleibt die Klickfläche die der Giriş çizgisi darunter (ihr Menü); das Stop-Menü bleibt an der blassen Spur
      const onEntry = candidate.trade?.entry != null && Math.abs(s.price - candidate.trade.entry) < 1e-9;
      return [{ kind: 'line', x1: s.x1, y1: py, x2: s.x2, y2: py, tone: 'stop', role: 'stop', keys, ...(s.past ? { faded: true as const } : { moved: true as const, ...(onEntry ? { noHit: true as const } : {}) }) }];
    });
    const ny = y(now.price);
    if (ny !== null) prims.push({ kind: 'text', x: width - 6, y: ny - 4, text: text('formation.draw.stop'), tone: 'stop', anchor: 'end', role: 'stop', keys: nameKeys, tag: now.price });
    const rest = groups.flatMap((g) => {
      const kept = g.prims.filter((p) => !isStop(p));
      return kept.length > 0 ? [{ ...g, prims: kept }] : [];
    });
    return [...rest, { ...host, prims }];
  }

  /** Açık işlemde ek çizimler: Cypher girişi, D seviyesi ince gri çizgi (Butterfly, Crab), giriş–stop–hedef boyaması (A1.1, A1.5) */
  function tradeExtras(o: EntrySettings): DrawingGroup[] {
    const trade = candidate.trade;
    const entry = trade?.entry;
    if (!trade || entry === null || entry === undefined) return [];
    const entryDrawing = candidate.drawings.find((d) => d.tool === 'hline' && d.label === 'entry');
    const x1 = entryStartX();
    const ey = y(entry);
    if (x1 === null || ey === null) return [];
    const extras: DrawingGroup[] = [];
    if (!entryDrawing && form === 'CYP') {
      extras.push({ id: 'D-ENTRY', rules: TRADE_RULES, pane: 'price', prims: [
        { kind: 'line', x1, y1: ey, x2: width - 6, y2: ey, tone: 'entry', role: 'entry' },
        { kind: 'text', x: width - 6, y: ey - 4, text: text('formation.draw.entry'), tone: 'entry', anchor: 'end', role: 'entry', tag: entry },
      ] });
    }
    const level = entryLevelOf(candidate, form);
    if (o.dGrey && (form === 'BUT' || form === 'CRB') && level && Math.abs(level.price - entry) > 1e-9) {
      const ly = y(level.price);
      if (ly !== null) {
        const name = level.ratio !== null && level.leg ? text('formation.draw.dLevel', { leg: level.leg, ratio: fmt(level.ratio) }) : text('formation.draw.dLevelPlain');
        extras.push({ id: 'D-LEVEL', rules: TRADE_RULES, pane: 'price', prims: [
          { kind: 'line', x1, y1: ly, x2: width - 6, y2: ly, tone: 'muted', role: 'ratio', keys: ['D-LEVEL'] },
          // Kein Platz rechts vom Einstieg (junge Formation am rechten Rand): die Schrift endet dort, statt unter die Namen der Achse zu laufen
          { kind: 'text', ...(x1 + 6 + name.length * CHAR_PX > width - 6 ? { x: width - 6, anchor: 'end' as const } : { x: x1 + 6 }), y: ly + 13, text: name, tone: 'muted', role: 'ratio', keys: ['D-LEVEL'] },
        ] });
      }
    }
    if (o.fill) {
      const prims: Prim[] = [];
      const band = (price: number | null | undefined, tone: Tone, role: FormationLineRole) => {
        const py = price === null || price === undefined ? null : y(price);
        if (py !== null) prims.push({ kind: 'rect', x: x1, y: Math.min(ey, py), w: Math.max(0, width - 6 - x1), h: Math.max(1, Math.abs(ey - py)), tone, role, fillOnly: true });
      };
      const segments = stopSegments();
      if (!segments) band(trade.stop, 'stop', 'stop');
      // Nachgezogener Stop (0102-A4): Rot nur, solange Risiko war oder ist; abgelöste Stufen blass. Am Einstieg gibt es keines mehr
      else for (const s of segments) {
        const py = y(s.price);
        if (py !== null && Math.abs(s.price - entry) > 1e-9) prims.push({ kind: 'rect', x: s.x1, y: Math.min(ey, py), w: Math.max(0, s.x2 - s.x1), h: Math.max(1, Math.abs(ey - py)), tone: 'stop', role: 'stop', fillOnly: true, ...(s.past ? { faded: true as const } : {}) });
      }
      band(trade.tp2 ?? trade.tp1, 'profit', 'takeProfit');
      if (prims.length > 0) extras.push({ id: 'D-FILL', rules: TRADE_RULES, pane: 'price', prims });
    }
    return extras;
  }

  /** Beschriftung der Zone: erste Stelle (links/rechts, innen/außen), an der sie keinen Formationspunkt verdeckt */
  function zoneLabelSpot(label: string, z: { x1: number; x2: number; top: number; bottom: number }) {
    const w = label.length * 6;
    const dots = [...Object.values(candidate.points), ...(candidate.heldPoint ? [candidate.heldPoint] : [])].flatMap((a) => {
      const px = x(a.time);
      const py = y(a.price);
      return px === null || py === null ? [] : [{ px, py }];
    });
    // 1214-A2.6: auch die Namen der Punkte (K, RS …) belegen Platz: 9 px über dem Punkt, bei einem tieferen Punkt 17 px darunter (wie im Zickzack), fett
    const names = candidate.drawings
      .filter((d) => d.tool === 'zigzag')
      .flatMap((d) => {
        const ok = d.anchors.flatMap((a) => {
          const px = x(a.time);
          const py = y(a.price);
          return px === null || py === null ? [] : [{ a, px, py }];
        });
        return ok.flatMap((p, i) => {
          const name = pointName(candidate, p.a.time, p.a.price);
          if (!name) return [];
          const high = i > 0 ? p.py < ok[i - 1].py : ok.length > 1 && p.py < ok[1].py;
          return [{ left: p.px - 4, right: p.px - 4 + name.length * 7, baseline: p.py + (high ? -9 : 17) }];
        });
      });
    // Zielpfeil (1218-A6): die Schrift steht nicht auf dem Weg vom Kurs an der letzten Kerze zum Ring (x von der letzten Kerze bis zum Ring, Höhe von Kurs bis Ziel, je LABEL_GAP Rand für das Verschieben durch `separateLabels`)
    const goal = goalShown ? openTargetOf(candidate, form) : null;
    const spotG = goal && barSec ? goalSpot({ width, lastBar, barSec, x, y, target: goal.target, fromPrice: goalFromPrice(opts, live, lastBar.close) }) : null;
    const gx = spotG ? [spotG.sx, spotG.gx] : [];
    const gy = spotG ? [spotG.sy, spotG.gy] : [];
    // Zielring und Abzeichen „hedefe n pip“ (dArrow.ts: unter dem Ring beim Verkauf, darüber beim Kauf, bis rund 150 px links des Rings): Fläche am Ziel, 40 px hoch auf der Seite des Abzeichens
    const onBadge = (left: number, baseline: number) => {
      if (!spotG) return false;
      const [y1, y2] = candidate.side === 'sell' ? [spotG.gy - 8, spotG.gy + 40] : [spotG.gy - 40, spotG.gy + 8];
      return left < spotG.gx + 30 && spotG.gx - 160 < left + w && baseline - 10 < y2 && y1 < baseline + 3;
    };
    const onArrow = (left: number, baseline: number) => onBadge(left, baseline) || gx.length > 0 && gy.length === 2 && left - 4 < Math.max(...gx) + 4 && Math.min(...gx) - 4 < left + w && baseline - 10 < Math.max(...gy) + LABEL_GAP && Math.min(...gy) - LABEL_GAP < baseline + 3;
    const hitsName = (left: number, baseline: number) => names.some((n) => n.left < left + w + 2 && left < n.right + 2 && n.baseline - 10 < baseline + 3 && baseline - 10 < n.baseline + 3);
    const covers = (left: number, baseline: number) => hitsName(left, baseline) || dots.some((p) => p.px > left - 8 && p.px < left + w + 8 && p.py > baseline - 22 && p.py < baseline + 10);
    const spots = [
      { x: z.x1 + 6, y: z.top + 12, anchor: 'start' as const },
      { x: z.x2 - 6, y: z.top + 12, anchor: 'end' as const },
      { x: z.x1 + 6, y: z.top - 4, anchor: 'start' as const },
      { x: z.x2 - 6, y: z.bottom + 14, anchor: 'end' as const },
      { x: z.x1 + 6, y: z.bottom + 14, anchor: 'start' as const },
      // 1214-A2.6: sind alle fünf Stellen belegt, die übrigen Ecken der Zone (oberhalb rechts, unten innen)
      { x: z.x2 - 6, y: z.top - 4, anchor: 'end' as const },
      { x: z.x1 + 6, y: z.bottom - 4, anchor: 'start' as const },
      { x: z.x2 - 6, y: z.bottom - 4, anchor: 'end' as const },
      // sehr flache Zone im dichten Chart: Schritt für Schritt (16 px, höchstens 5 Schritte) weiter weg, oben und unten
      ...Array.from({ length: 5 }, (_, k) => [
        { x: z.x1 + 6, y: z.top - 20 - 16 * k, anchor: 'start' as const },
        { x: z.x2 - 6, y: z.top - 20 - 16 * k, anchor: 'end' as const },
        { x: z.x1 + 6, y: z.bottom + 30 + 16 * k, anchor: 'start' as const },
        { x: z.x2 - 6, y: z.bottom + 30 + 16 * k, anchor: 'end' as const },
      ]).flat(),
    ];
    // Der Kasten liegt im Zeichenbereich (0 bis Breite, ohne Preisachse) und deckt keine schon gesetzte Zonenschrift (zwei Zeilen brauchen LABEL_GAP: `separateLabels` schiebt rechts ausgerichtete Schriften sonst auseinander)
    const leftOf = (sp: { x: number; anchor: 'start' | 'end' }) => (sp.anchor === 'start' ? sp.x : sp.x - w);
    const free = (sp: { x: number; y: number; anchor: 'start' | 'end' }) => {
      const left = leftOf(sp);
      return left >= 0 && left + w <= width && !covers(left, sp.y) && !onArrow(left, sp.y) && !placedZoneLabels.some((q) => q.left < left + w + 2 && left < q.right + 2 && Math.abs(sp.y - q.baseline) < LABEL_GAP);
    };
    // Ohne freie Stelle: die erste, in den Zeichenbereich geschoben
    const found = spots.find(free) ?? { ...spots[0], x: Math.max(0, Math.min(width - w, leftOf(spots[0]))) + (spots[0].anchor === 'end' ? w : 0) };
    const left = leftOf(found);
    placedZoneLabels.push({ left, right: left + w, baseline: found.y });
    return found;
  }

  function primsOf(d: Drawing): Prim[] {
    const pts = d.anchors.map((a) => ({ a, px: x(a.time), py: y(a.price) }));
    const right = (px: number) => Math.min(width, Math.max(px, 0));
    const prims: Prim[] = [];
    switch (d.tool) {
      case 'zigzag': {
        // Messlinie zum Ziel (TDF, OBO): ihr 4. Punkt ist das Ziel, kein Strukturpunkt
        const measure = d.id === 'Z-TDF-03' || d.id === 'Z-OBO-04';
        // Punkte sind eine eigene Wahl; die der Kopf-Schulter-Messlinie gehören auch zu ihr (ihr Punkt am Nacken bliebe sonst allein stehen)
        const pointKeys = d.id === 'Z-OBO-04' ? ['points', d.id] : ['points'];
        const path = measure ? pts.slice(0, 3) : pts;
        const ok = path.filter((p): p is typeof p & { px: number; py: number } => p.px !== null && p.py !== null);
        for (let i = 1; i < ok.length; i++) prims.push({ kind: 'line', x1: ok[i - 1].px, y1: ok[i - 1].py, x2: ok[i].px, y2: ok[i].py, tone: 'side', role: 'zigzag', width: 2.2 });
        const high = (i: number) => (i > 0 ? ok[i].py < ok[i - 1].py : ok.length > 1 && ok[0].py < ok[1].py);
        ok.forEach((p, i) => {
          prims.push({ kind: 'circle', x: p.px, y: p.py, r: 4, tone: 'text', keys: pointKeys });
          const name = pointName(candidate, p.a.time, p.a.price);
          if (name) prims.push({ kind: 'text', x: p.px - 4, y: p.py + (high(i) ? -9 : 17), text: name, tone: 'text', bold: true, keys: pointKeys });
        });
        const last = ok[ok.length - 1];
        // 1224-A20.10/.11: das letzte Stück geht schräg zum Zielpreis und endet dort in einer Pfeilspitze; bei offenem Handel steht der Zielpfeil dafür
        const target = measure && !goalShown ? pts[3]?.py : null;
        if (last && ok.length === 3 && target != null) {
          const tx = Math.max(last.px, Math.min(width - 8, last.px + ARROW_SLANT * Math.abs(target - last.py)));
          prims.push(...keyed([d.id === 'Z-TDF-03' ? 'measure' : d.id], arrowTo({ x1: last.px, y1: last.py, x2: tx, y2: target }, { tone: 'side', role: 'zigzag', width: 2.2 }, 'target')));
        }
        // Ziel des offenen Weges: der noch nicht erreichte Endpunkt, sonst die letzte Kerze
        const lx = final ? x(final.time) : x(lastBar.time);
        const ly = final ? y(final.price) : y(lastBar.close);
        // Gemessener, aber vom Urteil gehaltener Endpunkt: wie ein bestätigter Punkt an der Bruchkerze (durchgezogen, Name ohne „?“);
        // ein Zug, der die Bruchkerze schon enthält (Zielweg), zeichnet nichts dazu
        const held = candidate.heldPoint;
        // A1.4: D? halkası giriş çizgisine taşınır, ölçülen en uç nokta gri nokta olur
        const entryDq = opts?.dq === 'entry' && forming && held !== undefined && expectedD(candidate, form, barSec ? { time: lastBar.time, step: barSec } : undefined) !== null;
        if (forming && held && !entryDq) {
          const hx = x(held.time);
          const hy = y(held.price);
          if (last && hx !== null && hy !== null && !ok.some((p) => p.a.time === held.time)) {
            // Der Strich geht nur von einem gemessenen Punkt aus; die Messlinie zum Ziel (Mast der Trendfortsetzung) ist kein Weg des Kurses
            if (!measure && pointName(candidate, last.a.time, last.a.price)) prims.push({ kind: 'line', x1: last.px, y1: last.py, x2: hx, y2: hy, tone: 'side', role: 'zigzag', width: 2.2 });
            prims.push({ kind: 'circle', x: hx, y: hy, r: 4, tone: 'text', keys: pointKeys });
            prims.push({ kind: 'text', x: hx - 4, y: hy + (hy > (target ?? last.py) ? 17 : -9), text: FINAL_POINT[form], tone: 'text', bold: true, keys: pointKeys });
          }
          return prims;
        }
        // Erwartetes D (A5.5): gestrichelter Weg von C zum Zielniveau, in der Zukunft rechts der letzten Kerze (am Rand abgeschnitten)
        const exp = forming && FINAL_POINT[form] === 'D' ? expectedD(candidate, form, barSec ? { time: lastBar.time, step: barSec } : undefined) : null;
        const ex = exp ? x(exp.time) : null;
        const ey = exp ? y(exp.price) : null;
        if (forming && last && exp && ex !== null && ey !== null) {
          const dx = spot ? spot.x : Math.min(width - 8, Math.max(ex, last.px));
          const way = { x1: last.px, y1: last.py, x2: dx, y2: ey };
          // Ring, wenn der Abstandspfeil dort ankommt; sonst (Pfeil geht zu B, oder hinzugefügte Formation ohne Pfeil) endet der Weg selbst in der Spitze (1224-A20.12/.14)
          const arrow = added || waitsForB(candidate, form);
          prims.push(...keyed(PATH_KEYS, arrow ? arrowTo(way, EXPECTED, 'side') : [{ kind: 'line', ...way, ...EXPECTED }]));
          // Der Ring steht auch da, wo der ausgeblendete Weg keine Spitze mehr trägt: Name und Preis des „D?“ hängen nie in der Luft
          if (!arrow || off('expected') || hiddenRoles?.has('expected')) prims.push({ kind: 'circle', x: dx, y: ey, r: 5, tone: 'side', open: true, ring: true, keys: [] });
          // Name unter/über dem Ring, Preis auf der anderen Seite am rechten Rand; nahe am Rand steht der Name links vom Ring
          const below = ey > last.py;
          const edge = dx > width - 40;
          prims.push({ kind: 'text', x: edge ? dx - 8 : dx - 4, y: ey + (below ? 17 : -9), text: `${FINAL_POINT[form]}?`, tone: 'side', bold: true, keys: [], ...(edge ? { anchor: 'end' as const } : {}) });
          // Der Stapel der Abzeichen sitzt am rechten Rand: schneidet die Preisschrift ihn, steht sie links davon (R1-08)
          const priceY = ey + (below ? -9 : 17);
          const hitsStack = stack != null && priceY - 12 < stack.bottom && priceY + 4 > stack.top;
          prims.push({ kind: 'text', x: hitsStack ? Math.min(width - 4, stack.left - 6) : width - 4, y: priceY, text: fmt(exp.price), tone: 'side', anchor: 'end', bold: true, keys: [] });
          if (entryDq && held && opts?.extreme) {
            const hx = x(held.time);
            const hy = y(held.price);
            if (hx !== null && hy !== null) {
              prims.push({ kind: 'circle', x: hx, y: hy, r: 3.5, tone: 'muted', keys: ['extreme'] });
              prims.push({ kind: 'text', x: hx - 14, y: hy + (candidate.side === 'sell' ? -9 : 17), text: text(candidate.side === 'sell' ? 'formation.draw.highest' : 'formation.draw.lowest'), tone: 'muted', keys: ['extreme'] });
            }
          }
        } else if (forming && last && spot?.pending) {
          // 1208-A3: Ring und „B?“ am Einstieg zeichnet der Abstandspfeil; bei Kopf-Schulter bleibt der Weg von der rechten Schulter zum Kurs
          if (form === 'OBO' && lx !== null && ly !== null) prims.push({ kind: 'line', x1: last.px, y1: last.py, x2: lx, y2: ly, ...EXPECTED, keys: PATH_KEYS });
        } else if (forming && last && ly !== null) {
          if (lx !== null) {
            // 1224-A20.15
            prims.push(...keyed(PATH_KEYS, arrowTo({ x1: last.px, y1: last.py, x2: lx, y2: ly }, EXPECTED, 'side')));
            prims.push({ kind: 'text', x: lx - 4, y: ly + (ly > last.py ? 17 : -9), text: `${FINAL_POINT[form]}?`, tone: 'side', bold: true, keys: PATH_KEYS });
          }
        }
        return prims;
      }
      case 'fib':
      case 'fibExt': {
        const [start, end] = pts;
        const from = d.tool === 'fibExt' ? pts[2] : undefined;
        if (!start || !end || end.px === null || !d.levels) return prims;
        const leg = [pointName(candidate, start.a.time, start.a.price), pointName(candidate, end.a.time, end.a.price)];
        const legName = leg[0] && leg[1] ? `${leg[0]}${leg[1]} ` : '';
        // Mit drittem Anker C beginnt die Linie bei C (fehlt dessen Pixelwert, bei B), sonst an der Strecke
        const lineStart = from ? (from.px ?? end.px) : Math.min(end.px, start.px ?? end.px);
        for (const level of d.levels) {
          const price = fibLevelPrice([start.a, end.a, from?.a], level);
          const py = y(price);
          if (py === null) continue;
          if (isTrade(d)) {
            // Negatif seviye = stop (Cypher), pozitif = hedef; Hedef 1 ve Hedef 2 yeşil (A1.5)
            const stop = level < 0;
            const k = d.levels.filter((l) => l >= 0).indexOf(level);
            const pair = d.levels.filter((l) => l >= 0).length === 2;
            const single = plain ? text('formation.draw.target') : `${legName}${fmt(level)}`;
            const targetName = pair ? text(k === 0 ? 'formation.draw.target1' : 'formation.draw.target2') : single;
            const name = stop ? text('formation.draw.stop') : targetName;
            const t: Tone = stop ? 'stop' : 'profit';
            prims.push({ kind: 'line', x1: right(lineStart), y1: py, x2: width - 6, y2: py, tone: t, role: stop ? 'stop' : 'takeProfit' });
            prims.push({ kind: 'text', x: width - 6, y: py - 4, text: name, tone: t, anchor: 'end', role: stop ? 'stop' : 'takeProfit', tag: price });
            continue;
          }
          // Bild für Telegram: hier stehen nur Verhältnisse; „Hedef“ daneben wäre falsch (sie liegen auch jenseits des Einstiegs), das Ziel hat seine eigene Schrift
          if (plain) continue;
          const tone: Tone = d.rules.length === 0 ? 'target' : 'ratio';
          const role = tone === 'target' ? 'target' : 'ratio';
          const keys = [ratioKey(d.id, level)];
          prims.push({ kind: 'line', x1: right(lineStart), y1: py, x2: width - 6, y2: py, tone, role, dotted: true, keys });
          prims.push({ kind: 'text', x: width - 6, y: py - 4, text: `${legName}${fmt(level)}`, tone, anchor: 'end', role, keys });
        }
        return prims;
      }
      case 'hline': {
        const p = pts[0];
        if (!p || p.px === null || p.py === null) return prims;
        if (isTrade(d)) {
          // Giriş mavi, Stop kırmızı (A1.5); çizgi stili rolden gelir
          // Z-ABCD-09 ist das große AB=CD-Ziel (ein Ziel, kein Stop)
          const entry = d.label === 'entry';
          const big = d.id === 'Z-ABCD-09';
          let tone: Tone = 'stop';
          let role: FormationLineRole = 'stop';
          if (entry) { tone = 'entry'; role = 'entry'; } else if (big) { tone = 'profit'; role = 'takeProfit'; }
          prims.push({ kind: 'line', x1: right(p.px), y1: p.py, x2: width - 6, y2: p.py, tone, role });
          return prims;
        }
        // Bild für Telegram: die Stufe ohne Namen neben der Linie des Einstiegs wäre nur Unruhe; im Aufbau zeigt sie das erwartete D
        if (plain && (d.levels?.[0] === 1 || PASSED_LINES.has(d.id)) && candidate.trade?.entry != null) return prims;
        prims.push({ kind: 'line', x1: right(p.px), y1: p.py, x2: width - 6, y2: p.py, tone: d.label === 'entry' ? 'entry' : 'target', role: 'target', dotted: true });
        return prims;
      }
      case 'zone': {
        const [p0, p1] = pts;
        if (!p0 || !p1) return prims;
        const rsi = RSI_ZONES.has(d.id);
        const mast = d.label === 'mast';
        const py = (price: number) => (rsi ? yRsi(price) : y(price));
        const ya = py(p0.a.price);
        const yb = py(p1.a.price);
        if (p0.px === null || ya === null || yb === null) return prims;
        const x2 = p1.px === null || p1.a.time >= lastBar.time ? width : p1.px;
        const x1 = Math.max(0, p0.px);
        prims.push({ kind: 'rect', x: x1, y: Math.min(ya, yb), w: Math.max(0, x2 - x1), h: Math.max(2, Math.abs(ya - yb)), tone: rsi || mast ? 'mark' : 'zone', ...(rsi || mast ? {} : { role: 'zone' as const }), dashed: true });
        // Eine ausgeblendete Zone belegt auch keinen Platz für ihre Schrift
        if (!rsi && !off(d.id)) {
          const zoneKey = forming ? 'formation.draw.zonePossible' : 'formation.draw.zone';
          const label = text(mast ? 'formation.draw.mast' : zoneKey);
          const place = zoneLabelSpot(label, { x1, x2, top: Math.min(ya, yb), bottom: Math.max(ya, yb) });
          prims.push({ kind: 'text', x: place.x, y: place.y, text: label, tone: mast ? 'mark' : 'zone', anchor: place.anchor, ...(mast ? {} : { role: 'zone' as const }) });
        }
        return prims;
      }
      case 'trendline': {
        const [p0, p1] = pts;
        if (!p0 || !p1 || p0.px === null || p0.py === null || p1.px === null || p1.py === null) return prims;
        prims.push({ kind: 'line', x1: p0.px, y1: p0.py, x2: p1.px, y2: p1.py, tone: 'ratio', role: 'neck', width: 2 });
        return prims;
      }
      case 'label': {
        const [p0, p1] = pts;
        if (!p0 || p0.py === null) return prims;
        const single = d.label ? (`formation.draw.${d.label}` as const) : 'formation.draw.levelOne';
        const key = p1 ? 'formation.draw.stop' : single;
        if (plain && !p1 && PLAIN_HIDDEN.has(d.label ?? 'levelOne')) return prims;
        let labelTone: Tone = 'target';
        // Giriş, Stop und Hedef stehen auch am Preisschild der Achse; das große AB=CD-Ziel und die Stufen haben dort keins
        const tradeRole = p1 ? 'stop' : TRADE_LABEL_ROLE[d.label ?? ''];
        const role: FormationLineRole = tradeRole ?? (d.label === 'bigTarget' ? 'takeProfit' : 'target');
        if (d.label === 'entry') labelTone = 'entry';
        else if (isTrade(d)) labelTone = d.label === 'bigTarget' ? 'profit' : 'stop';
        // Überschrittene Stufe (ABCD-30): links vom Anfang der Linie (über B, dort ist frei); am rechten Rand läge sie auf der Fib −0,272 und den Marken
        const before = (d.label === 'passedLevelOne' || d.label === 'passed1382') && p0.px !== null;
        // 1214-A2.3.1: beim zweiten Einstieg (Umkehrkerze) liegt der Stop des Handels jenseits der Engulf-Zone; die Stop-Schrift steht dort wie im Handelsblock
        const tradeStop = (d.label === 'stop' || p1) && candidate.trade?.reversal && candidate.trade.stop != null ? y(candidate.trade.stop) : null;
        const tagPrice = tradeStop === null ? p0.a.price : candidate.trade!.stop!;
        prims.push({ kind: 'text', x: before ? right(p0.px!) - 6 : width - 6, y: (tradeStop ?? p0.py) - 4, text: text(key), tone: labelTone, anchor: 'end', role, tag: tradeRole && tagPrice });
        if (p1 && p1.py !== null) prims.push({ kind: 'text', x: width - 6, y: p1.py - 4, text: text('formation.draw.target'), tone: isTrade(d) ? 'profit' : 'target', anchor: 'end', role: 'takeProfit', tag: p1.a.price });
        return prims;
      }
      case 'marker': {
        // Z-LIB-07 trägt seinen eigenen Anker (Kerze, die das Ziel erreicht); die Marker der anderen Formationen sitzen am Endpunkt
        const at = form === 'LIB' ? d.anchors[0] : candidate.points[FINAL_POINT[form]];
        if (!at || forming) return prims;
        const px = x(at.time);
        const py = y(at.price);
        if (px === null || py === null) return prims;
        prims.push({ kind: 'rect', x: px - 9, y: py - 9, w: 18, h: 18, tone: 'mark' });
        return prims;
      }
      case 'rsi': {
        for (const p of pts) {
          const ry = yRsi(p.a.price);
          if (p.px !== null && ry !== null) prims.push({ kind: 'circle', x: p.px, y: ry, r: 5, tone: 'mark', open: true });
        }
        return prims;
      }
      default:
        return prims;
    }
  }
}

/** Gleiche Beschriftung auf gleicher Höhe (zwei Zeichnungen, ein Level) nur einmal; die Linien bleiben */
function mergeLabels(groups: DrawingGroup[]): DrawingGroup[] {
  const seen = new Set<string>();
  return groups.map((g) => ({
    ...g,
    prims: g.prims.filter((p) => {
      if (p.kind !== 'text' || p.anchor !== 'end') return true;
      const key = `${p.text}|${Math.round(p.y / 3)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  }));
}

const LABEL_GAP = 12;

/** Rechts ausgerichtete Beschriftungen, die näher als LABEL_GAP beieinander liegen, werden senkrecht auseinandergeschoben (von oben nach unten) */
function separateLabels(groups: DrawingGroup[]): DrawingGroup[] {
  const labels = groups.flatMap((g) => g.prims.filter((p): p is Extract<Prim, { kind: 'text' }> => p.kind === 'text' && p.anchor === 'end'));
  labels.sort((a, b) => a.y - b.y);
  for (let i = 1; i < labels.length; i++) {
    if (labels[i].y - labels[i - 1].y < LABEL_GAP) labels[i].y = labels[i - 1].y + LABEL_GAP;
  }
  return groups;
}

/** Preisspanne aller Zeichnungen im Kerzen-Pane (Zonen, Linien, Verhältnis-Level); der Chart weitet seine Preisachse darauf aus */
export function drawingPriceRange(candidate: Candidate): { min: number; max: number } | null {
  const prices: number[] = [];
  // Die blasse Spur des ersten Stops (0102-A4) bleibt im Preisbereich, auch wenn die Zeichnung schon auf dem neuen Stop steht
  const status = candidate.trade?.status;
  const first = status && stopStepsOf(status) && FINAL_POINT[candidate.code as ScanFormation] === 'D' ? candidate.trade!.stop : null;
  if (first !== null && first !== undefined) prices.push(first);
  for (const d of candidate.drawings) {
    if (d.tool === 'rsi' || RSI_ZONES.has(d.id) || d.tool === 'wave') continue;
    if (d.tool === 'fib' || d.tool === 'fibExt') {
      const [start, end] = d.anchors;
      const from = d.tool === 'fibExt' ? d.anchors[2] : undefined;
      if (start && end) for (const level of d.levels ?? []) prices.push(fibLevelPrice([start, end, from], level));
    } else {
      prices.push(...d.anchors.map((a) => a.price));
    }
  }
  return prices.length === 0 ? null : { min: Math.min(...prices), max: Math.max(...prices) };
}

// ---------- Abzeichen am erwarteten D (A5.6, A5.6.1) ----------

export interface DItem {
  /** Schlüssel zum Auswählen (Formation und Zeitrahmen) */
  id: string;
  form: ScanFormation;
  candidate: Candidate;
}

export interface DBadge {
  id: string;
  selected: boolean;
  status: 'forming' | 'valid';
  /** Lage des D-Rings (Mitte) */
  x: number;
  y: number;
  /** Abzeichen: Text, linke obere Ecke und Größe */
  label: string;
  bx: number;
  by: number;
  w: number;
  h: number;
}

export interface DBand {
  x: number;
  top: number;
  bottom: number;
  label: string;
}

export interface DLayout {
  badges: DBadge[];
  /** Abzeichen der Formation, die in der Karte des Durum etiketi steht (`cardId`, 1216-A6): kein eigenes Abzeichen, nur Name und Stand für die Kopfzeile */
  head: DBadge | null;
  /** Blasse Ringe am gebildeten D der nicht gewählten Formationen */
  rings: { id: string; x: number; y: number }[];
  /** Blasse Pfeile zum erwarteten Einstieg der nicht gewählten Formationen ohne D (1224-A20.14); bei den übrigen trägt der Weg zum „D?“ die Spitze */
  arrows: ({ id: string } & ArrowLine)[];
  bands: DBand[];
}

export interface DLayoutInput {
  items: DItem[];
  selectedId: string | null;
  width: number;
  /** Höhe des Zeichenbereichs (Kerzen-Pane): der Stapel der Abzeichen bleibt darin (R1-08) */
  height: number;
  /** Zeit der letzten Kerze und Kerzendauer: ein vergangenes D rückt dahinter (R1-07) */
  lastTime: number;
  barSec: number;
  /** Letzter Schlusskurs: bestimmt die Reihenfolge im Stapel (nächstes D oben) */
  close: number;
  /** ATR der letzten Kerze: D-Niveaus näher als 1,5 ATR bilden ein Band; null: keine Bänder */
  atr: number | null;
  x: (time: number) => number | null;
  y: (price: number) => number | null;
  text: LayoutInput['text'];
  fmt: (n: number) => string;
  /** Wie bei `ringSpot`: bestimmen mit dem Beginn des Pfeils die Lage des Rings (1208-A3.4) */
  opts?: EntrySettings;
  live?: number | null;
  /** Formation, deren Abzeichen in die Karte des Durum etiketi aufgeht (1216-A6): sie fehlt in `badges` und im Stapel, hier steht sie als `head` */
  cardId?: string | null;
  /** Breite einer 11-px-Schrift (Stärke 600) im Browser; ohne sie gilt die Schätzung nach Zeichenzahl */
  textW?: (text: string, weight: 600) => number;
}

const BADGE_H = 20;
const BADGE_GAP = 4;
/** Abstand von der D-Mitte bis zur nahen Kante des Abzeichens: der D-Buchstabe (ca. 16 px) liegt dazwischen */
const D_LETTER_SPACE = 24;
/** Wie `D_LETTER_SPACE`, mit der Notiz („kapanış“) unter dem Namen */
const NOTE_SPACE = 40;
export const BAND_ATR = 1.5;

export function layoutExpectedD(input: DLayoutInput): DLayout {
  const { items, selectedId, width, height, lastTime, barSec, close, atr, x, y, text, fmt, opts, live, cardId = null, textW } = input;
  const found = items.flatMap((it) => {
    const c = it.candidate;
    const name = text(`formation.form.${it.form}`);
    let at: { price: number; x: number; y: number; below: boolean; space: number; fromY?: number } | null = null;
    let status: DBadge['status'] = 'forming';
    if (c.verdict === 'forming') {
      // Ring wie beim Pfeil (`ringSpot`); Formationen ohne D: das Abzeichen sitzt hinter dem Ring, vom Kurs aus gesehen
      const spot = ringSpot({ candidate: c, form: it.form, width, lastBar: { time: lastTime, close }, barSec, x, y, opts, live });
      const pending = spot?.pending;
      const noted = pending ? pending.how === 'close' || pending.waiting !== null : false;
      if (spot && (pending || expectedD(c, it.form, { time: lastTime, step: barSec }))) {
        const fromY = shortFromY(spot, c.side);
        at = { price: spot.price, x: spot.x, y: spot.y, fromY, below: pending ? spot.y >= fromY : c.side === 'buy', space: noted ? NOTE_SPACE : D_LETTER_SPACE };
      }
    } else if (c.verdict === 'valid' && c.points.D) {
      status = 'valid';
      const px = x(c.points.D.time);
      const py = y(c.points.D.price);
      if (px !== null && py !== null) at = { price: c.points.D.price, x: Math.min(width - 8, px), y: py, below: c.side === 'buy', space: D_LETTER_SPACE };
    }
    if (!at) return [];
    const label = status === 'valid' ? `${name} ✓` : `${name} · ${text('formation.verdict.forming')}`;
    return [{ id: it.id, selected: it.id === selectedId, status, ...at, label, w: (textW ? Math.ceil(textW(label, 600)) : label.length * 6.6) + 16, hasD: FINAL_POINT[it.form] === 'D' }];
  });
  found.sort((a, b) => Math.abs(a.price - close) - Math.abs(b.price - close));
  // 1216-A6: das Abzeichen der Karten-Formation ist nicht mehr eigen; Ringe und Bänder zählen sie weiter
  const cardFound = cardId ? found.find((f) => f.id === cardId) : undefined;
  const stacked = cardFound ? found.filter((f) => f !== cardFound) : found;

  // Der Stapel beginnt am nächsten D, rutscht aber nach oben, damit der letzte Eintrag noch im Zeichenbereich steht
  const stackTop = Math.max(2, Math.min(stacked[0] ? stacked[0].y - BADGE_H / 2 : 2, height - stacked.length * (BADGE_H + BADGE_GAP)));
  const badges: DBadge[] = stacked.map((f, i) => {
    let bx: number;
    let by: number;
    if (found.length === 1) {
      // Kauf: D ist ein Tief, das Abzeichen sitzt unter dem D-Buchstaben; Verkauf: D ist ein Hoch, es sitzt darüber. Waagerecht mittig auf D.
      bx = Math.max(2, Math.min(width - f.w - 2, f.x - f.w / 2));
      by = f.below ? f.y + f.space : f.y - f.space - BADGE_H;
      by = Math.max(2, Math.min(height - BADGE_H - 2, by));
    } else {
      // Ein Stapel am rechten Rand, das nächste D oben
      bx = Math.max(2, width - f.w - 6);
      by = stackTop + i * (BADGE_H + BADGE_GAP);
    }
    return { id: f.id, selected: f.selected, status: f.status, x: f.x, y: f.y, label: f.label, bx, by, w: f.w, h: BADGE_H };
  });
  const rest = found.filter((f) => !f.selected);
  const rings = rest.filter((f) => f.status === 'valid').map((f) => ({ id: f.id, x: f.x, y: f.y }));
  const arrows = rest.flatMap((f) => (f.status === 'forming' && !f.hasD && f.fromY !== undefined ? [{ id: f.id, ...slantTo(f.x, f.y, f.fromY) }] : []));

  const bands: DBand[] = [];
  if (atr !== null && atr > 0) {
    // „D? bölgesi“ sammelt nur D-Niveaus, nicht die Einstiege der übrigen Formationen (K, H2, B)
    const sorted = [...found].filter((f) => f.status === 'forming' && f.hasD).sort((a, b) => a.price - b.price);
    let group: typeof sorted = [];
    const flush = () => {
      if (group.length >= 2) {
        const lo = group[0];
        const hi = group[group.length - 1];
        const ys = group.map((g) => g.y);
        bands.push({
          x: Math.max(0, Math.min(...group.map((g) => g.x)) - 24),
          top: Math.min(...ys) - 6,
          bottom: Math.max(...ys) + 6,
          label: `${text('formation.expectedD.band')} ${fmt(lo.price)} – ${fmt(hi.price)}`,
        });
      }
      group = [];
    };
    for (const f of sorted) {
      if (group.length > 0 && f.price - group[group.length - 1].price >= BAND_ATR * atr) flush();
      group.push(f);
    }
    flush();
  }
  const head: DBadge | null = cardFound ? { id: cardFound.id, selected: true, status: cardFound.status, x: cardFound.x, y: cardFound.y, label: cardFound.label, bx: 0, by: 0, w: cardFound.w, h: BADGE_H } : null;
  return { badges, head, rings, arrows, bands };
}
