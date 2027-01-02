/**
 * D-Pfeil (1124-F2, alle Formationen seit 1208-A3): was der Kurs tun muss, bevor der Endpunkt einer Formation steht.
 * Reine Funktion: Koordinaten kommen als Funktionen herein; das Ergebnis ist ein Modell in Pixeln, das `FormationLayer` zeichnet.
 *
 * Zustände:
 *  - `wait`:    Formation gültig oder im Aufbau, D fehlt. Das D-Niveau ist kräftig, der Pfeil geht vom letzten Schluss zum D-Ring.
 *  - `near`:    wie `wait`, der Rest bis D ist klein: der Ring blinkt (nur ohne reduzierte Bewegung).
 *  - `bBreak`:  die Pflicht „eine Kerze schließt jenseits von B“ fehlt: der Pfeil geht zu B, das D-Niveau ist blass.
 *  - `invalid`: ungültig. Kein D-Pfeil. Ist die B-Tiefe die Ursache, zeigt die Zeichnung am B den Grund (rote Linie, roter Pfeil, Pip).
 * Bei einem gebildeten D (gültig mit Punkt D) und bei allen anderen Urteilen gibt es kein Modell.
 *
 * Formationen, deren Endpunkt nicht D ist (CDT, LIB, OBO, TDF, 2618; `pendingEntryOf`), kennen nur `wait`, `near` und `signal` (CDT: Zone berührt, Einstieg wartet; kein Pfeil).
 * Ihren Ring mit Namen und Notiz (`marker`) zeichnet dieses Modell, bei den Harmoniken zeichnet ihn `drawingLayout.ts`. Ungültig bleibt den Harmoniken, der offene Handel auch (außer TDF, unten).
 * Offener Handel (alle Formationen; 1218-A6, 1222-A3): Zustand `open` mit Pfeil vom Kurs an der letzten Kerze zum Ring am Ziel, `GOAL_AHEAD_BARS` Kerzen rechts davon (`goal`), ohne Etikett.
 * Der Pfeil geht schräg (waagerecht 30 % des senkrechten Wegs) vom Kurs zum Ring (1208-A3.4).
 */
import { ARROW_SLANT, goalSpot, openTargetOf, ringSpot, shortFromY, slantTo, waitsForB, type ArrowLine } from './drawingLayout';
import { ENTRY_FIB, entryLevelOf, fibLevel, pendingEntryOf, type PendingEntry } from './entryLevel';
import type { EntrySettings } from './entrySettings';
import { CHAR_PX, TAG_H } from './labelFit';
import { FINAL_POINT, type ScanFormation } from './scan';
import type { Candidate, Side } from './types';
import { isRepeatedRow } from './tdfSubForm';

export type DArrowState = 'wait' | 'near' | 'signal' | 'bBreak' | 'invalid' | 'open';

/** Rest bis zum D (in Pips), ab dem der Ring blinkt */
export const NEAR_PIPS = 5;

/** Kürzester Abstand B ↔ Niveau (px), bei dem ein Pfeil mit Schrift daneben noch lesbar ist */
export const MIN_REASON_ARROW_PX = 30;

/** Regeln einer Formation, an denen der Pfeil hängt; was fehlt, bleibt ohne Zeichnung (bei Ungültig nur der Hinweis) */
interface FormRules {
  /** B-Tiefe: je Regel die Zeichnung mit dem Fib X → A, die Stelle der Stufe in `levels` und die Art (`min` = B muss mindestens bis dorthin, `max` = B darf nicht darüber hinaus) */
  bDepth?: DepthRule[];
}

interface DepthRule {
  rule: string;
  drawing: string;
  level: number;
  leg: string;
  kind: 'min' | 'max';
}

const RULES: Partial<Record<ScanFormation, FormRules>> = {
  BUT: { bDepth: [{ rule: 'BUT-02', drawing: 'Z-BUT-01', level: 0, leg: 'XA', kind: 'min' }] },
  // Gartley: B bis 0,618 (GAR-03), nicht tiefer als 0,786 (GAR-15); D an der AB-Ausdehnung (GAR-05)
  GAR: {
    bDepth: [
      { rule: 'GAR-03', drawing: 'Z-GAR-02', level: 1, leg: 'XA', kind: 'min' },
      { rule: 'GAR-15', drawing: 'Z-GAR-02', level: 2, leg: 'XA', kind: 'max' },
    ],
  },
  // Bat: B bis 0,5 (BAT-05), nicht tiefer als 0,618 (BAT-14); D bei 0,886 (BAT-07)
  BAT: {
    bDepth: [
      { rule: 'BAT-05', drawing: 'Z-BAT-02', level: 0, leg: 'XA', kind: 'min' },
      { rule: 'BAT-14', drawing: 'Z-BAT-02', level: 1, leg: 'XA', kind: 'max' },
    ],
  },
  CRB: { bDepth: [{ rule: 'CRB-06', drawing: 'Z-CRB-01', level: 0, leg: 'XA', kind: 'min' }] },
  CYP: { bDepth: [{ rule: 'CYP-03', drawing: 'Z-CYP-01', level: 0, leg: 'XA', kind: 'min' }] },
};

export interface DArrowInput {
  candidate: Candidate;
  form: ScanFormation;
  width: number;
  lastBar: { time: number; close: number };
  barSec: number;
  /** Ein Pip in Preis */
  pip: number;
  x: (time: number) => number | null;
  y: (price: number) => number | null;
  text: (key: string, params?: Record<string, string | number>) => string;
  fmt: (n: number) => string;
  /** Verhältnis einer Fib-Stufe mit genau drei Nachkommastellen (z. B. „0,786“; Dezimalzeichen der Sprache) */
  ratio: (n: number) => string;
  /** Preis-Pips mit einer Nachkommastelle */
  pips: (n: number) => string;
  /** Kurztext der Regel (nie die ID) */
  ruleName: (id: string) => string;
  /** Giriş çizgisi ve D oku ayarları (D oku 1201-A1.8); fehlt: bugünkü eski görünüm (D hedefi çizgisi, renkli ok, kutu) */
  opts?: EntrySettings;
  /** Laufender Preis (nur ohne `asOf`): Messpunkt des Pfeils bei `opts.from === 'live'`; null: letzter Schluss */
  live?: number | null;
}

/** Durum etiketi (A1.2; Form und Ort 1215-A6): eine Pille neben der Linie, an der sie hängt, auf der Seite, von der der Preis kommt.
 *  Vorgabe: rechte Kante 10 px rechts der letzten Kerze, 10 px von der Linie; ein gestrichelter Bağ mit Punkt führt zur Linie. Die Pille lässt sich waagerecht ziehen (`placeTag`). */
export interface EntryTag {
  /** Rechte Kante an der Vorgabestelle */
  x2: number;
  /** Rechte Kante höchstens hier: Rand; über der Linie des offenen Handels bleibt die Schrift „Giriş“ am rechten Ende frei */
  maxX2: number;
  /** Linie des Etiketts von links nach rechts: waagerecht zwei Punkte gleicher Höhe, Nacken- und Flaggenlinie mit Knick */
  line: { x: number; y: number }[];
  /** Bağ zur Linie: nur, wenn die Linie gezeichnet wird (B-Bruch: kein Niveau an B) */
  leader: boolean;
  /** Karte unter der Linie: Vorgabeseite ist die des D (Verkauf: darüber, Kauf: darunter; 1216-A6) */
  below: boolean;
  w: number;
  h: number;
  main: string;
  sub: string;
  color: string;
  border: string;
  pulse: boolean;
  faint: boolean;
  /** Schriften, denen das Etikett senkrecht ausweicht, weg von der Linie (`separateLabels`) */
  avoid: { x: number; y: number; w: number; h: number }[];
  /** Kopfzeile der Karte (1216-A6): Name und Stand der gewählten Formation; sie setzt `separateLabels` (null: nur die Zeile mit der Richtung) */
  head?: { id: string; label: string; status: 'forming' | 'valid' } | null;
}

export interface DArrowModel {
  state: DArrowState;
  side: Side;
  /** Zielpfeil bei erfülltem Veto (1222-A3): grau, gepunktet und blass, auch bei eigener Pfeilfarbe und Linienart */
  veto?: boolean;
  /** D-Niveau: Linie über den Chart, Beschriftung links */
  level: { y: number; /** Nur schräge Linie (Nacken, Flagge): Höhe bei `x1` und `x2`, Knick an der letzten Kerze, `y` gilt am Ring */ y1?: number; y2?: number; mid?: { x: number; y: number }; x1: number; x2: number; label: string; strength: 'strong' | 'faint'; /** Kesikli (fiyat gelmeden) */ dashed?: boolean; /** Senkrechte Verschiebung der Schrift, wenn sie sonst eine andere überdeckt (`separateLabels`) */ labelDy?: number; /** Waagerechte Verschiebung der Schrift entlang der Linie, rechts der Pille (1216-A2.1) */ labelDx?: number } | null;
  /** Ring am Endpunkt mit Name und Notiz; nur Formationen, deren Endpunkt nicht D ist. `arrow` (Einstieg wartet, kein Abstandspfeil): kurzer schräger Pfeil auf die Kante statt des Rings (1224-A20.13) */
  marker?: { x: number; y: number; arrow: ArrowLine | null; label: string; labelY: number; note: string | null; noteY: number; anchor: 'middle' | 'end' } | null;
  /** Pfeil vom letzten Schluss zum Ziel (D-Ring oder B) */
  arrow: { x1: number; y1: number; x2: number; y2: number; color: string } | null;
  /** Pip yazısı okun yanında */
  arrowLabel?: { x: number; y: number; text: string } | null;
  /** Durum etiketi (nur mit `opts`) */
  tag?: EntryTag | null;
  /** Beklenen D (D? halkası): tıklama alanı; Menü der Marke „ring“ */
  dRing?: { x: number; y: number } | null;
  /** Giriş fiyatı (Eksen etiketi) ve B fiyatı (bBreak) */
  entryPrice?: number | null;
  bPrice?: number | null;
  /** Offener Handel (1218-A6): Zielring GOAL_AHEAD_BARS Kerzen rechts der letzten Kerze und Abzeichen „noch n Pips“ (aus bei „Pip-Text neben dem Pfeil“ = aus) */
  goal?: { x: number; y: number; badge: { x: number; y: number; w: number; h: number; text: string } | null } | null;
  /** Ring des D (nur `near`: blinkt) */
  ring: { x: number; y: number } | null;
  /** Grund bei Ungültig (B zu flach) */
  reason: {
    lineY: number;
    x1: number;
    x2: number;
    lineLabel: string;
    fill: { y: number; h: number };
    /** Pfeil von B zum Niveau und seine Beschriftung; null, wenn der Abstand für Pfeil und Schrift zu kurz ist (dann steht „n pip eksik“ in `lineLabel`) */
    arrow: { x: number; x2: number; y1: number; y2: number } | null;
    /** Schrift links vom Pfeil, rechtsbündig bei `x` (rechts vom Pfeil läge sie am Rand des Charts außerhalb) */
    arrowLabel: { x: number; y: number; text: string } | null;
    /** Richtung von B zum Niveau (+1: Niveau liegt unter B auf dem Bildschirm): Schriften stehen auf den Seiten, die der Strecke ausweichen */
    dir: 1 | -1;
    b: { x: number; y: number; label: string };
  } | null;
  /** Hinweis der Karte, wenn er nicht der des Pfeils ist (Harmonik mit Zielpfeil: offener Handel) */
  tagInfo?: { title: string; body: string; meta: string };
  pill: { x: number; y: number; main: string; badge: string; color: string };
  /** Trefferfläche des Hovers */
  hit: { x: number; y: number; w: number; h: number };
  tip: { title: string; body: string; meta: string };
}

const dLevelOf = entryLevelOf;

/** Senkrechter Abstand der Pfeilspitze von der Ringmitte (px) */
const TIP_GAP = 8;
/** Abstand des Zielpfeils vom Beginn am Kurs (px) */
const TAIL_GAP = 6;
/** Zielabzeichen: Höhe und Abstand zur Ringmitte (px) */
const GOAL_BADGE_H = 20;
const GOAL_BADGE_GAP = 12;

/** Schräger Pfeil (1208-A3.4) von Höhe `fromY` zum Ziel (`tx`, `ty`): die Gerade liefe in die Ringmitte, die Spitze hält `TIP_GAP` davor (auf derselben Geraden) */
function slanted(tx: number, ty: number, fromY: number) {
  const rise = Math.abs(ty - fromY);
  const up = fromY < ty ? -1 : 1;
  // Kurs fast am Niveau: der Abstand schrumpft mit, sonst zeigte der Pfeil vom Ring weg
  const gap = Math.min(TIP_GAP, rise / 2);
  return { x1: tx - ARROW_SLANT * rise, y1: fromY, x2: tx - ARROW_SLANT * gap, y2: ty + up * gap };
}

const COLOR = { buy: 'var(--success)', sell: 'var(--danger)', warn: 'var(--warning)', bad: 'var(--danger)', target: 'var(--info)', muted: 'var(--muted-foreground)' } as const;

export function layoutDArrow(input: DArrowInput): DArrowModel | null {
  const { candidate: c, form, width, lastBar, barSec, pip, x, y, text, fmt, ratio: fmtRatio, pips, ruleName } = input;
  const harmonic = FINAL_POINT[form] === 'D';
  const open = openTargetOf(c, form);
  // Ungültig und offener Handel zeigen nur die Harmoniken; dazu die Trendfortsetzung mit offenem Handel (1213-A1.3)
  if (pip <= 0 || (!harmonic && c.verdict !== 'forming' && !open)) return null;
  const rules = RULES[form];
  const side = c.side;
  const lx0 = x(lastBar.time);
  const ly = y(lastBar.close);
  if (lx0 === null || ly === null) return null;
  const lx = lx0 + 6;
  const dLevel = dLevelOf(c, form);
  const sideWord = text(side === 'buy' ? 'formation.dArrow.buy' : 'formation.dArrow.sell');
  const targetLabel = (ratio: number | null) =>
    ratio !== null && ENTRY_FIB[form] ? text('formation.dArrow.targetRatio', { leg: ENTRY_FIB[form]!.leg, ratio: fmt(ratio) }) : text('formation.dArrow.target');
  const levelX1 = (() => {
    // Beginn der Giriş çizgisi: X bzw. A der Harmoniken, sonst die Stelle des Niveaus
    const from = harmonic ? (c.points.X ?? c.points.A)?.time : (pendingEntryOf(c, form)?.from ?? undefined);
    const px = from === undefined ? null : x(from);
    return px === null ? 0 : Math.max(0, px);
  })();

  const o = input.opts ?? null;
  const live = o && o.from === 'live' && input.live !== undefined && input.live !== null ? input.live : null;
  const fromPrice = live ?? lastBar.close;
  // 1215-A6, 1216-A6: Karte 24 px hoch (mit Kopf 46); die Breite hier ist eine Schätzung, `separateLabels` setzt Größe und Kopf mit der gemessenen Schrift
  const tagOf = (line: { x: number; y: number }[], main: string, sub: string, color: string, extra: Partial<EntryTag> & { reserveRight?: number } = {}): EntryTag => {
    const { reserveRight = 0, ...rest } = extra;
    // 1216-A6: die Karte steht auf der Seite des D (Verkauf: über der Linie, Kauf: darunter), nicht mehr auf der Preisseite
    const below = side === 'buy';
    const maxX2 = width - 6 - (!below && reserveRight > 0 ? reserveRight + 10 : 0);
    return {
      x2: Math.min(maxX2, lx0 + 10),
      maxX2,
      line,
      leader: true,
      below,
      w: Math.round((main.length + sub.length) * CHAR_PX + 27),
      h: TAG_H,
      main,
      sub,
      color,
      border: 'var(--info)',
      pulse: false,
      faint: false,
      avoid: [],
      ...rest,
    };
  };
  const flat = (ly: number, x1 = 0, x2 = width - 6) => [{ x: x1, y: ly }, { x: x2, y: ly }];
  const tagSide = text(side === 'buy' ? 'formation.dArrow.tag.buy' : 'formation.dArrow.tag.sell');
  // „açık · +pip“ an der Giriş çizgisi (A1.2), nur Formationen mit Endpunkt D; „açık“ nur, solange der Handel läuft (kein Stop, kein Ende bei TP2 oder am Einstieg)
  const openTag = (): { ey: number; tag: EntryTag | null; tip: DArrowModel['tip'] } | null => {
    const running = !c.trade?.status || c.trade.status.kind === 'open' || c.trade.status.kind === 'tp1';
    if (!o || !running || c.verdict !== 'valid' || !c.trade || c.trade.entry === null || c.trade.entry === undefined || !c.points.D) return null;
    const ey = y(c.trade.entry);
    if (ey === null) return null;
    const pnl = (side === 'buy' ? fromPrice - c.trade.entry : c.trade.entry - fromPrice) / pip;
    // Beginn der Giriş çizgisi wie in `layoutDrawings`: Berührungskerze, Cypher die D-Kerze im Marker Z-CYP-06
    const entryStart = c.drawings.find((d) => d.tool === 'hline' && d.label === 'entry')?.anchors[0]?.time ?? c.drawings.find((d) => d.id === 'Z-CYP-06')?.anchors[1]?.time ?? c.points.D.time;
    const entryX1 = Math.max(0, x(entryStart) ?? 0);
    const sign = pnl < 0 ? '−' : '+';
    return {
      ey,
      tag: o.status === 'none' ? null : tagOf(flat(ey, entryX1), tagSide, text('formation.dArrow.tag.open', { pips: `${sign}${pips(Math.abs(pnl))}` }), COLOR[side], { reserveRight: text('formation.draw.entry').length * CHAR_PX }),
      tip: { title: text('formation.dArrow.tip.open.title', { side: sideWord }), body: text('formation.dArrow.tip.open.body', { price: fmt(c.trade.entry) }), meta: text('formation.dArrow.tip.meta', { close: fmt(lastBar.close), pips: pips(Math.abs(pnl)), missing: '—' }) },
    };
  };

  // ---- Offener Handel mit Zielpfeil (1218-A6): vom Kurs an der letzten Kerze zum Ring am Ziel, GOAL_AHEAD_BARS Kerzen rechts der letzten ----
  // Fehlt eine Koordinate (erste Kerze nach dem Wochenende), bleibt unten die Karte ohne Pfeil
  const spotG = open && o ? goalSpot({ width, lastBar, barSec, x, y, target: open.target, fromPrice }) : null;
  if (open && o && spotG && Math.hypot(spotG.gx - spotG.sx, spotG.gy - spotG.sy) > 0) {
    const { sx, sy, gx, gy } = spotG;
    const len = Math.hypot(gx - sx, gy - sy);
    const card = openTag();
    const ux = (gx - sx) / len;
    const uy = (gy - sy) / len;
    const tail = Math.min(TAIL_GAP, len / 4);
    const tip = Math.min(TIP_GAP, len / 2);
    const left = Math.max(0, (side === 'buy' ? open.target - fromPrice : fromPrice - open.target) / pip);
    // 1222-A3: erfülltes Veto (A40.2) → grau, gepunktet, blass, „veto“ im Abzeichen; das Urteil und das Ziel bleiben
    const veto = c.checks.some((k) => k.veto && k.state === 'met');
    // ohne Pip-Text bleibt bei Veto das Wort allein stehen
    const vetoOnly = veto ? text('formation.dArrow.vetoOnly') : null;
    const badgeText = o.pips ? text(veto ? 'formation.dArrow.goalVeto' : 'formation.dArrow.goal', { pips: pips(left) }) : vetoOnly;
    const w = badgeText ? badgeText.length * CHAR_PX + 18 : 0;
    const badge = badgeText
      ? {
          x: Math.max(2, Math.min(width - 6, gx + 22) - w),
          // Unter dem Ring beim Verkauf (Ziel unten), darüber beim Kauf
          y: side === 'sell' ? gy + GOAL_BADGE_GAP : gy - GOAL_BADGE_GAP - GOAL_BADGE_H,
          w,
          h: GOAL_BADGE_H,
          text: badgeText,
        }
      : null;
    const arrowColor = veto || o.arrowColor === 'gray' ? COLOR.muted : COLOR[side];
    return {
      state: 'open',
      veto,
      side,
      level: null,
      arrow: { x1: sx + tail * ux, y1: sy + tail * uy, x2: gx - tip * ux, y2: gy - tip * uy, color: arrowColor },
      goal: { x: gx, y: gy, badge },
      ring: null,
      reason: null,
      tag: card?.tag ?? null,
      tagInfo: card?.tip,
      entryPrice: c.trade!.entry,
      pill: { x: 0, y: 0, main: '', badge: '', color: arrowColor },
      hit: { x: 0, y: 0, w: 0, h: 0 },
      tip: {
        title: text('formation.dArrow.tip.goal.title', { side: sideWord }),
        body: text('formation.dArrow.tip.goal.body', { price: fmt(open.target) }),
        meta: text('formation.dArrow.goal', { pips: pips(left) }),
      },
    };
  }

  // ---- Ungültig: kein D-Pfeil, der Grund steht dort, wo er entsteht ----
  if (c.verdict === 'invalid') {
    const causes = c.invalidBy ?? [];
    // Die B-Tiefe zeigt den Grund am B, auch wenn davor eine andere Pflicht fehlt
    const cause = causes.find((id) => rules?.bDepth?.some((r) => r.rule === id)) ?? causes[0];
    const dy = dLevel ? y(dLevel.price) : null;
    const level: DArrowModel['level'] = dLevel && dy !== null ? { y: dy, x1: levelX1, x2: width - 6, label: text('formation.dArrow.notSearched'), strength: 'faint' } : null;
    const depth = rules?.bDepth?.find((r) => r.rule === cause);
    const need = depth ? fibLevel(c, depth.drawing, depth.level) : null;
    const deep = depth?.kind === 'max';
    const B = c.points.B;
    const A = c.points.A;
    const bx = B ? x(B.time) : null;
    const by = B ? y(B.price) : null;
    const ay = A ? x(A.time) : null;
    const ny = need ? y(need.price) : null;
    const name = cause ? ruleName(cause) : '';
    const pillY = ly + 22;
    const missing = need && B ? Math.abs(B.price - need.price) / pip : null;
    const rB = depth ? c.checks.find((k) => k.id === depth.rule)?.value : undefined;
    const depthBadge = need && rB !== undefined && depth ? `B ${fmtRatio(rB)} ${deep ? '>' : '<'} ${fmtRatio(need.ratio)}` : null;
    const shortName = name.length > 30 ? `${name.slice(0, 29)}…` : name;
    const base = {
      state: 'invalid' as const,
      side,
      level,
      arrow: null,
      ring: null,
      pill: { x: Math.max(2, lx + 4), y: pillY, main: text('formation.dArrow.invalid'), badge: depthBadge ?? shortName, color: COLOR.bad },
      tag: o && o.status === 'tag' && level ? tagOf(flat(level.y, level.x1, level.x2), tagSide, text('formation.dArrow.tag.none'), 'var(--muted-foreground)', { border: 'var(--muted-foreground)', faint: true }) : null,
    };
    if (need && depth && B && bx !== null && by !== null && ay !== null && ny !== null && missing !== null) {
      const x1 = Math.max(0, ay);
      const right = Math.min(width - 6, lx);
      const gap = Math.abs(ny - by);
      const long = gap >= MIN_REASON_ARROW_PX;
      const dir = ny >= by ? 1 : -1;
      const levelText = text(deep ? 'formation.dArrow.reasonLineMax' : 'formation.dArrow.reasonLine', { leg: depth.leg, ratio: fmt(need.ratio), price: fmt(need.price) });
      const missingText = text(deep ? 'formation.dArrow.missingMax' : 'formation.dArrow.missing', { pips: pips(missing) });
      return {
        ...base,
        reason: {
          lineY: ny,
          x1,
          x2: right,
          lineLabel: long ? levelText : `${levelText} · ${missingText}`,
          fill: { y: Math.min(by, ny), h: gap },
          // Beginn 2 px hinter B, Spitze 1 px vor der Linie: der senkrechte Weg ist `gap - 3`
          arrow: long ? { x: bx + 14, x2: Math.max(bx + 14, Math.min(width - 6, bx + 14 + ARROW_SLANT * (gap - 3))), y1: by + dir * 2, y2: ny - dir } : null,
          arrowLabel: long ? { x: bx + 6, y: (by + ny) / 2 + 4, text: missingText } : null,
          dir,
          b: { x: bx, y: by, label: text('formation.dArrow.bAt', { ratio: rB === undefined ? '' : fmtRatio(rB) }).trim() },
        },
        hit: { x: x1, y: Math.min(by, ny) - 24, w: Math.max(40, right - x1), h: Math.abs(ny - by) + 48 },
        tip: {
          title: text(deep ? 'formation.dArrow.tip.invalidDeep.title' : 'formation.dArrow.tip.invalidDepth.title'),
          body: text(deep ? 'formation.dArrow.tip.invalidDeep.body' : 'formation.dArrow.tip.invalidDepth.body', { rule: name, leg: depth.leg, ratio: fmt(need.ratio), pips: pips(missing) }),
          meta: text(deep ? 'formation.dArrow.tip.invalidDeep.meta' : 'formation.dArrow.tip.invalidDepth.meta', { b: fmt(B.price), need: fmt(need.price) }),
        },
      };
    }
    return {
      ...base,
      reason: null,
      hit: { x: Math.max(0, lx - 160), y: pillY - 14, w: Math.min(width, 200), h: 28 },
      tip: { title: text('formation.dArrow.tip.invalid.title'), body: text('formation.dArrow.tip.invalid.body', { rule: name || '—' }), meta: text('formation.dArrow.tip.invalid.meta', { close: fmt(lastBar.close) }) },
    };
  }

  // ---- Offener Handel ohne Zielpfeil (A1.2): nur das Etikett; ohne `opts` bleibt es wie bisher ohne Modell ----
  const running = openTag();
  if (running) {
    const entry = c.trade!.entry!;
    return {
      state: 'open',
      side,
      level: null,
      arrow: null,
      ring: null,
      reason: null,
      pill: { x: Math.max(2, lx), y: running.ey, main: tagSide, badge: '', color: COLOR[side] },
      hit: { x: 0, y: 0, w: 0, h: 0 },
      tip: running.tip,
      tag: running.tag,
      entryPrice: entry,
    };
  }

  // ---- Im Aufbau: ein erwarteter Endpunkt steht nur, wenn Niveau und Ring bestimmbar sind (`ringSpot`) ----
  if (c.verdict !== 'forming') return null;
  const spot = ringSpot({ candidate: c, form, width, lastBar, barSec, x, y, opts: input.opts, live: input.live });
  if (!spot) return null;
  const { price, x: dx, y: dy, pending } = spot;
  const ratio = dLevel && Math.abs(dLevel.price - price) < 1e-9 ? dLevel.ratio : null;
  const missingRules = c.checks.filter((k) => k.kind === 'required' && k.state !== 'met' && (harmonic || !k.inactive) && !isRepeatedRow(k, c.checks)).map((k) => ruleName(k.id));
  // CDT: Zone berührt, Einstieg wartet (A3.3): kein Pfeil, kein Rest
  const waiting = pending?.waiting ?? null;
  // A1.3: Messpunkt = laufender Preis (Standard) oder letzter Schluss; der Pfeil beginnt auf dessen Höhe
  const remaining = waiting ? 0 : Math.abs(fromPrice - price) / pip;
  const fromY = spot.fromY;
  const lineVisible = !o || o.entryWhen === 'always';
  const arrowText = (n: number) => (o?.pips ? text('formation.dArrow.pips', { pips: pips(n) }) : null);
  const fromCloseNote = o && o.from === 'close' ? text('formation.dArrow.fromClose') : '';
  // A1.1: Giriş çizgisi; „D hedefi“ çizgisi ihr aufgegangen. Kaynak yazısı kapalıysa yalnız „Giriş“
  const entryLabel = o?.source && ratio !== null && dLevel?.leg ? text('formation.dArrow.entrySource', { leg: dLevel.leg, ratio: fmt(ratio) }) : text('formation.dArrow.entry');
  const levelLabel = o || !harmonic ? entryLabel : targetLabel(ratio);
  const label = (tx: number, a: { x1: number; y1: number; x2: number; y2: number }, n: number) => (o && arrowText(n) ? { x: (a.x1 + tx) / 2 - 8, y: (a.y1 + a.y2) / 2 + 4, text: arrowText(n)! } : null);

  if (waitsForB(c, form) && c.points.B) {
    const B = c.points.B;
    const by = y(B.price);
    if (by !== null) {
      const above = fromY < by;
      const arrowColor = o && o.arrowColor === 'gray' ? COLOR.muted : COLOR.warn;
      const tx = Math.min(width - 8, Math.max(dx, spot.fromX + ARROW_SLANT * Math.abs(by - fromY)));
      const line = slanted(tx, by, fromY);
      const toB = Math.abs(fromPrice - B.price) / pip;
      return {
        state: 'bBreak',
        side,
        level: lineVisible ? { y: dy, x1: levelX1, x2: width - 6, label: levelLabel, strength: 'faint', dashed: true } : null,
        arrow: { ...line, color: arrowColor },
        arrowLabel: label(tx, line, toB),
        ring: null,
        reason: null,
        pill: { x: Math.max(2, dx - 12), y: by + (above ? -26 : 26), main: text('formation.dArrow.bPill', { price: fmt(B.price) }), badge: text('formation.dArrow.bBadge'), color: COLOR.warn },
        tag: o?.status === 'tag' ? tagOf(flat(by), text('formation.dArrow.bPill', { price: fmt(B.price) }), text('formation.dArrow.tag.bFirst'), COLOR.warn, { border: 'var(--warning)', leader: false }) : null,
        entryPrice: price,
        bPrice: B.price,
        dRing: { x: dx, y: dy },
        hit: { x: Math.max(0, Math.min(lx, dx) - 150), y: Math.min(ly, by) - 44, w: Math.abs(tx - lx) + 170, h: Math.abs(by - ly) + 70 },
        tip: {
          title: text('formation.dArrow.tip.b.title'),
          body: text('formation.dArrow.tip.b.body', { price: fmt(B.price) }),
          meta: text('formation.dArrow.tip.meta', { close: fmt(lastBar.close), pips: pips(Math.abs(lastBar.close - B.price) / pip), missing: missingRules.join(', ') }),
        },
      };
    }
  }

  const near = !waiting && remaining <= NEAR_PIPS;
  const color = COLOR[side];
  const arrowColor = o && o.arrowColor === 'gray' ? COLOR.muted : color;
  const line = waiting ? null : slanted(dx, dy, fromY);
  let state: DArrowState = near ? 'near' : 'wait';
  if (waiting) state = 'signal';
  // Einstieg wartet: kein Abstandspfeil, der kurze Pfeil zeigt die Kante
  const short = waiting ? slantTo(dx, dy, shortFromY(spot, side)) : null;
  // Ring unter dem Kurs: Name und Notiz stehen darunter, sonst darüber (beim kurzen Pfeil: auf der Seite, von der er nicht kommt)
  const under = dy >= (short ? short.y1 : fromY);
  let note: string | null = pending?.how === 'close' ? text('formation.dArrow.note.close') : null;
  if (waiting) note = text(waiting === 'CDT-13' ? 'formation.dArrow.note.reversal' : 'formation.dArrow.note.rsi');
  const edge = dx > width - (note ? note.length * CHAR_PX / 2 + 4 : 16);
  const marker: DArrowModel['marker'] = pending ? { x: dx, y: dy, arrow: short, label: `${FINAL_POINT[form]}?`, labelY: dy + (under ? 19 : -11), note, noteY: dy + (under ? 33 : -26), anchor: edge ? 'end' : 'middle' } : null;
  // Giriş çizgisi: waagerecht auf dem Niveau; bei Nacken- und Flaggenlinie entlang der Linie
  const level: DArrowModel['level'] = lineVisible ? { y: dy, x1: levelX1, x2: width - 6, label: levelLabel, strength: 'strong', dashed: true } : null;
  // Linie des Etiketts: das Niveau; bei Nacken- und Flaggenlinie deren Verlauf, auch wenn sie erst mit dem Handel gezeichnet wird
  let tagLine = flat(dy, levelX1);
  if (pending?.sloped) {
    // Rechts der letzten Kerze zählt der Kerzenabstand; links davon fehlen Wochenenden auf der Achse, darum zwei Stücke: Ankerpunkt → letzte Kerze → Rand
    const nextX = x(lastBar.time + barSec);
    const rightY = nextX === null || nextX === spot.lastX ? dy : y(pending.priceAt(lastBar.time + ((width - 6 - spot.lastX) / (nextX - spot.lastX)) * barSec));
    const midY = y(pending.priceAt(lastBar.time));
    const anchorX = pending.from === null ? null : x(pending.from);
    const anchorY = pending.from === null ? null : y(pending.priceAt(pending.from));
    if (rightY !== null && midY !== null) {
      const mid = { x: Math.min(width - 6, spot.lastX), y: midY };
      let start = mid;
      if (anchorX !== null && anchorY !== null && anchorX < mid.x) {
        // Anker links außerhalb: am Rand abschneiden
        const cut = Math.max(0, anchorX);
        start = { x: cut, y: anchorY + ((mid.y - anchorY) * (cut - anchorX)) / (mid.x - anchorX) };
      }
      if (level) Object.assign(level, { x1: start.x, y1: start.y, mid, y2: rightY });
      tagLine = [start, mid, { x: width - 6, y: rightY }];
    }
  }
  const waitingText = waiting ? note! : `${text(near ? 'formation.dArrow.tag.near' : 'formation.dArrow.tag.waiting', { pips: pips(remaining) })}${fromCloseNote}`;
  const meta = text('formation.dArrow.tip.meta', { close: fmt(fromPrice), pips: pips(remaining), missing: missingRules.join(', ') || (harmonic ? '' : '—') });
  return {
    state,
    side,
    level,
    marker,
    arrow: line ? { ...line, color: arrowColor } : null,
    arrowLabel: line ? label(dx, line, remaining) : null,
    ring: near ? { x: dx, y: dy } : null,
    reason: null,
    pill: { x: Math.max(2, dx - 14), y: dy + (ly < dy ? 26 : -26), main: `${sideWord} ${fmt(price)}`, badge: waiting ? note! : text('formation.dArrow.badge', { pips: pips(remaining), point: FINAL_POINT[form] }), color },
    tag: o?.status === 'tag' ? tagOf(tagLine, tagSide, waitingText, color, { pulse: near && o.pulse, leader: level !== null }) : null,
    entryPrice: price,
    dRing: { x: dx, y: dy },
    hit: { x: Math.max(0, Math.min(lx, dx) - 150), y: Math.min(ly, dy) - 44, w: Math.abs(dx - lx) + 170, h: Math.abs(dy - ly) + (marker ? 96 : 70) },
    tip: pending
      ? { ...pointTip(pending, waiting), meta }
      : {
          title: text(near ? 'formation.dArrow.tip.near.title' : 'formation.dArrow.tip.wait.title', { side: sideWord }),
          body: text('formation.dArrow.tip.wait.body', { price: fmt(price), side: sideWord }),
          meta,
        },
  };

  /** Titel und Text der Formationen ohne D (1208-A3.1.1): was erwartet wird und wie der Einstieg entsteht */
  function pointTip(p: PendingEntry, wait: PendingEntry['waiting']): { title: string; body: string } {
    const params = { point: FINAL_POINT[form], side: text(side === 'buy' ? 'formation.dArrow.word.buy' : 'formation.dArrow.word.sell'), price: fmt(price) };
    if (wait) {
      const kind = wait === 'CDT-13' ? 'reversal' : 'rsi';
      return { title: text(`formation.dArrow.tip.signal.${kind}.title`, params), body: text(`formation.dArrow.tip.signal.${kind}.body`, params) };
    }
    const title = text('formation.dArrow.tip.point.title', params);
    if (p.how === 'close') {
      let shape = p.sloped ? 'flag' : 'zone';
      if (form === 'OBO') shape = 'neck';
      const body = text(`formation.dArrow.tip.close.${shape}.${side === 'buy' ? 'above' : 'below'}`, params);
      return { title, body: p.shapeOpen ? `${body} ${text('formation.dArrow.tip.close.shapeOpen')}` : body };
    }
    if (p.how === 'touch') return { title, body: text(form === 'LIB' ? 'formation.dArrow.tip.touch.edge' : 'formation.dArrow.tip.touch.fib', params) };
    // CDT: RSI an H1 steht fest; fehlt das Extrem, braucht der Einstieg die Umkehrkerze (CDT-13)
    const rsiMet = c.checks.find((k) => k.id === 'CDT-12')?.state === 'met';
    return { title, body: text(rsiMet ? 'formation.dArrow.tip.cdt.rsi' : 'formation.dArrow.tip.cdt.reversal', params) };
  }
}

/** Punkt K der 2618 (1218-A6.3): Lage und Hinweis „K · Auslösepunkt“; null ohne Punkt K oder bei einer anderen Formation */
export interface KPoint {
  x: number;
  y: number;
  tip: { title: string; body: string; meta: string };
}

export function kPointOf(i: {
  candidate: Candidate;
  form: ScanFormation;
  x: (time: number) => number | null;
  y: (price: number) => number | null;
  text: (key: string, params?: Record<string, string | number>) => string;
  fmt: (n: number) => string;
  /** Datum und Uhrzeit einer Zeit in Sekunden */
  dateTime: (sec: number) => string;
}): KPoint | null {
  const k = i.candidate.points.K;
  if (i.form !== '2618' || !k) return null;
  const px = i.x(k.time);
  const py = i.y(k.price);
  if (px === null || py === null) return null;
  // 2618-10: umgekehrt hohes Volumen an der Berührung, der Einstieg wartet auf die Umkehrkerze
  const waited = i.candidate.checks.find((c) => c.id === '2618-10')?.state === 'met';
  return {
    x: px,
    y: py,
    tip: {
      title: i.text('formation.dArrow.tip.k.title', { label: i.text('formation.point2618.touch') }),
      body: i.text(waited ? 'formation.dArrow.tip.k.bodyWait' : 'formation.dArrow.tip.k.body'),
      meta: i.text('formation.dArrow.tip.k.meta', { time: i.dateTime(k.time), price: i.fmt(k.price) }),
    },
  };
}
