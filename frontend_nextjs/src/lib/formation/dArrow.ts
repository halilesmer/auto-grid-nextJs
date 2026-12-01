/**
 * D-Pfeil (1124-F2): was der Kurs tun muss, bevor das D einer Harmonik steht.
 * Reine Funktion: Koordinaten kommen als Funktionen herein; das Ergebnis ist ein Modell in Pixeln, das `FormationLayer` zeichnet.
 *
 * Zustände:
 *  - `wait`:    Formation gültig oder im Aufbau, D fehlt. Das D-Niveau ist kräftig, der Pfeil geht vom letzten Schluss zum D-Ring.
 *  - `near`:    wie `wait`, der Rest bis D ist klein: der Ring blinkt (nur ohne reduzierte Bewegung).
 *  - `bBreak`:  die Pflicht „eine Kerze schließt jenseits von B“ fehlt: der Pfeil geht zu B, das D-Niveau ist blass.
 *  - `invalid`: ungültig. Kein D-Pfeil. Ist die B-Tiefe die Ursache, zeigt die Zeichnung am B den Grund (rote Linie, roter Pfeil, Pip).
 * Bei einem gebildeten D (gültig mit Punkt D) und bei allen anderen Urteilen gibt es kein Modell.
 */
import { expectedD } from './drawingLayout';
import { ENTRY_FIB, entryLevelOf, fibLevel } from './entryLevel';
import type { EntrySettings } from './entrySettings';
import { CHAR_PX } from './labelFit';
import { FINAL_POINT, type ScanFormation } from './scan';
import type { Candidate, Side } from './types';

export type DArrowState = 'wait' | 'near' | 'bBreak' | 'invalid' | 'open';

/** Rest bis zum D (in Pips), ab dem der Ring blinkt */
export const NEAR_PIPS = 5;

/** Kürzester Abstand B ↔ Niveau (px), bei dem ein Pfeil mit Schrift daneben noch lesbar ist */
export const MIN_REASON_ARROW_PX = 30;

/** Regeln einer Formation, an denen der Pfeil hängt; was fehlt, bleibt ohne Zeichnung (bei Ungültig nur der Hinweis) */
interface FormRules {
  /** Pflicht „eine Kerze schließt jenseits von B“ */
  bBreak?: string;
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
  BUT: { bBreak: 'BUT-06', bDepth: [{ rule: 'BUT-02', drawing: 'Z-BUT-01', level: 0, leg: 'XA', kind: 'min' }] },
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
  CRB: { bBreak: 'CRB-05', bDepth: [{ rule: 'CRB-06', drawing: 'Z-CRB-01', level: 0, leg: 'XA', kind: 'min' }] },
  CYP: { bBreak: 'CYP-15', bDepth: [{ rule: 'CYP-03', drawing: 'Z-CYP-01', level: 0, leg: 'XA', kind: 'min' }] },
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

/** Durum etiketi (A1.2): am rechten Ende der Giriş çizgisi, auf der Seite, von der der Preis kommt */
export interface EntryTag {
  /** Rechte Kante */
  x2: number;
  /** Mitte der Giriş çizgisi */
  y: number;
  /** Etiket altta mı (Preis unter der Linie) */
  below: boolean;
  w: number;
  h: number;
  /** Senkrechte Verschiebung durch `separateLabels` */
  dy: number;
  main: string;
  sub: string;
  color: string;
  border: string;
  pulse: boolean;
  faint: boolean;
}

export interface DArrowModel {
  state: DArrowState;
  side: Side;
  /** D-Niveau: Linie über den Chart, Beschriftung links */
  level: { y: number; x1: number; x2: number; label: string; strength: 'strong' | 'faint'; /** Kesikli (fiyat gelmeden) */ dashed?: boolean; /** Senkrechte Verschiebung der Schrift, wenn sie sonst eine andere überdeckt (`separateLabels`) */ labelDy?: number } | null;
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
    arrow: { x: number; y1: number; y2: number } | null;
    /** Schrift links vom Pfeil, rechtsbündig bei `x` (rechts vom Pfeil läge sie am Rand des Charts außerhalb) */
    arrowLabel: { x: number; y: number; text: string } | null;
    /** Richtung von B zum Niveau (+1: Niveau liegt unter B auf dem Bildschirm): Schriften stehen auf den Seiten, die der Strecke ausweichen */
    dir: 1 | -1;
    b: { x: number; y: number; label: string };
  } | null;
  pill: { x: number; y: number; main: string; badge: string; color: string };
  /** Trefferfläche des Hovers */
  hit: { x: number; y: number; w: number; h: number };
  tip: { title: string; body: string; meta: string };
}

const dLevelOf = entryLevelOf;

const COLOR = { buy: 'var(--success)', sell: 'var(--danger)', warn: 'var(--warning)', bad: 'var(--danger)', target: 'var(--info)', muted: 'var(--muted-foreground)' } as const;

export function layoutDArrow(input: DArrowInput): DArrowModel | null {
  const { candidate: c, form, width, lastBar, barSec, pip, x, y, text, fmt, ratio: fmtRatio, pips, ruleName } = input;
  if (FINAL_POINT[form] !== 'D' || pip <= 0) return null;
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
    const p = c.points.X ?? c.points.A;
    const px = p ? x(p.time) : null;
    return px === null ? 0 : Math.max(0, px);
  })();

  const o = input.opts ?? null;
  const live = o && o.from === 'live' && input.live !== undefined && input.live !== null ? input.live : null;
  const fromPrice = live ?? lastBar.close;
  const tagOf = (priceY: number, fromY: number | null, main: string, sub: string, color: string, extra: Partial<EntryTag> = {}): EntryTag => ({
    x2: width - 6,
    y: priceY,
    below: fromY !== null && fromY > priceY,
    w: Math.max(main.length, sub.length) * CHAR_PX + 18,
    h: 36,
    dy: 0,
    main,
    sub,
    color,
    border: 'var(--info)',
    pulse: false,
    faint: false,
    ...extra,
  });
  const tagSide = text(side === 'buy' ? 'formation.dArrow.tag.buy' : 'formation.dArrow.tag.sell');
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
      tag: o && o.status === 'tag' && level ? tagOf(level.y, ly, tagSide, text('formation.dArrow.tag.none'), 'var(--muted-foreground)', { border: 'var(--muted-foreground)', faint: true }) : null,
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
          arrow: long ? { x: bx + 14, y1: by + dir * 2, y2: ny - dir } : null,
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

  // ---- Offener Handel (A1.2): nur das Etikett „açık · +pip“ an der Giriş çizgisi; ohne `opts` bleibt es wie bisher ohne Modell ----
  // „açık“ nur, solange der Handel läuft (kein Stop, kein Ende bei TP2 oder am Einstieg)
  const running = !c.trade?.status || c.trade.status.kind === 'open' || c.trade.status.kind === 'tp1';
  if (o && running && c.verdict === 'valid' && c.trade && c.trade.entry !== null && c.trade.entry !== undefined && c.points.D) {
    const ey = y(c.trade.entry);
    if (ey === null) return null;
    const pnl = (side === 'buy' ? fromPrice - c.trade.entry : c.trade.entry - fromPrice) / pip;
    const sign = pnl < 0 ? '−' : '+';
    return {
      state: 'open',
      side,
      level: null,
      arrow: null,
      ring: null,
      reason: null,
      pill: { x: Math.max(2, lx), y: ey, main: tagSide, badge: '', color: COLOR[side] },
      hit: { x: 0, y: 0, w: 0, h: 0 },
      tip: { title: text('formation.dArrow.tip.open.title', { side: sideWord }), body: text('formation.dArrow.tip.open.body', { price: fmt(c.trade.entry) }), meta: text('formation.dArrow.tip.meta', { close: fmt(lastBar.close), pips: pips(Math.abs(pnl)), missing: '—' }) },
      tag: o.status === 'none' ? null : tagOf(ey, y(fromPrice), tagSide, text('formation.dArrow.tag.open', { pips: `${sign}${pips(Math.abs(pnl))}` }), COLOR[side]),
      entryPrice: c.trade.entry,
    };
  }

  // ---- Im Aufbau: ein erwartetes D gibt es nur dann, wenn Niveau und Zeit stehen ----
  if (c.verdict !== 'forming') return null;
  const exp = expectedD(c, form, { time: lastBar.time, step: barSec });
  const price = exp?.price ?? dLevel?.price ?? null;
  if (price === null) return null;
  const ex = exp ? x(exp.time) : null;
  const dx = Math.min(width - 8, Math.max(ex ?? lx0, lx0));
  const dy = y(price);
  if (dy === null) return null;
  const ratio = dLevel && Math.abs(dLevel.price - price) < 1e-9 ? dLevel.ratio : null;
  const breakCheck = rules?.bBreak ? c.checks.find((k) => k.id === rules.bBreak) : undefined;
  const bPending = breakCheck?.state === 'unmet';
  const missingRules = c.checks.filter((k) => k.kind === 'required' && k.state !== 'met').map((k) => ruleName(k.id));
  // A1.3: Messpunkt = laufender Preis (Standard) oder letzter Schluss; der Pfeil beginnt dort
  const remaining = Math.abs(fromPrice - price) / pip;
  const fromY = o ? y(fromPrice) : ly;
  const fromX = o && live !== null ? (x(lastBar.time + barSec) ?? lx) : lx;
  const strongLevelX1 = levelX1;
  const leg = dLevel?.leg ?? null;
  // A1.1: Giriş çizgisi; „D hedefi“ çizgisi ihr aufgegangen. Kaynak yazısı kapalıysa yalnız „Giriş“
  const entryLabel = o?.source && ratio !== null && leg ? text('formation.dArrow.entrySource', { leg, ratio: fmt(ratio) }) : text('formation.dArrow.entry');
  const levelLabel = o ? entryLabel : targetLabel(ratio);
  const lineVisible = !o || o.entryWhen === 'always';
  const arrowText = (n: number) => (o?.pips ? text('formation.dArrow.pips', { pips: pips(n) }) : null);
  const fromCloseNote = o && o.from === 'close' ? text('formation.dArrow.fromClose') : '';

  if (bPending && c.points.B) {
    const B = c.points.B;
    const by = y(B.price);
    if (by !== null) {
      const above = (fromY ?? ly) < by;
      const ty = by + (above ? -8 : 8);
      const arrowColor = o && o.arrowColor === 'gray' ? COLOR.muted : COLOR.warn;
      const x1 = o ? fromX : lx;
      const y1 = o ? (fromY ?? ly) : ly;
      const toB = Math.abs(fromPrice - B.price) / pip;
      return {
        state: 'bBreak',
        side,
        level: lineVisible ? { y: dy, x1: strongLevelX1, x2: width - 6, label: levelLabel, strength: 'faint', dashed: true } : null,
        arrow: { x1, y1, x2: dx - 2, y2: ty, color: arrowColor },
        arrowLabel: o && arrowText(toB) ? { x: x1 - 8, y: (y1 + ty) / 2 + 4, text: arrowText(toB)! } : null,
        ring: null,
        reason: null,
        pill: { x: Math.max(2, dx - 12), y: by + (above ? -26 : 26), main: text('formation.dArrow.bPill', { price: fmt(B.price) }), badge: text('formation.dArrow.bBadge'), color: COLOR.warn },
        tag: o?.status === 'tag' ? tagOf(by, fromY, text('formation.dArrow.bPill', { price: fmt(B.price) }), text('formation.dArrow.tag.bFirst'), COLOR.warn, { border: 'var(--warning)' }) : null,
        entryPrice: price,
        bPrice: B.price,
        dRing: { x: dx, y: dy },
        hit: { x: Math.max(0, Math.min(lx, dx) - 150), y: Math.min(ly, by) - 44, w: Math.abs(dx - lx) + 170, h: Math.abs(by - ly) + 70 },
        tip: {
          title: text('formation.dArrow.tip.b.title'),
          body: text('formation.dArrow.tip.b.body', { price: fmt(B.price) }),
          meta: text('formation.dArrow.tip.meta', { close: fmt(lastBar.close), pips: pips(Math.abs(lastBar.close - B.price) / pip), missing: missingRules.join(', ') }),
        },
      };
    }
  }

  const near = remaining <= NEAR_PIPS;
  const color = COLOR[side];
  const above = ly < dy;
  const ty = dy + (above ? -8 : 8);
  const arrowColor = o && o.arrowColor === 'gray' ? COLOR.muted : color;
  const x1 = o ? fromX : lx;
  const y1 = o ? (fromY ?? ly) : ly;
  return {
    state: near ? 'near' : 'wait',
    side,
    level: lineVisible ? { y: dy, x1: strongLevelX1, x2: width - 6, label: levelLabel, strength: 'strong', dashed: true } : null,
    arrow: { x1, y1, x2: dx - 5, y2: o ? dy + ((fromY ?? ly) < dy ? -8 : 8) : ty, color: arrowColor },
    arrowLabel: o && arrowText(remaining) ? { x: x1 - 8, y: (y1 + dy) / 2 + 4, text: arrowText(remaining)! } : null,
    ring: near ? { x: dx, y: dy } : null,
    reason: null,
    pill: { x: Math.max(2, dx - 14), y: dy + (above ? 26 : -26), main: `${sideWord} ${fmt(price)}`, badge: text('formation.dArrow.badge', { pips: pips(remaining) }), color },
    tag: o?.status === 'tag' ? tagOf(dy, fromY, tagSide, `${text(near ? 'formation.dArrow.tag.near' : 'formation.dArrow.tag.waiting', { pips: pips(remaining) })}${fromCloseNote}`, color, { pulse: near && o.pulse }) : null,
    entryPrice: price,
    dRing: { x: dx, y: dy },
    hit: { x: Math.max(0, Math.min(lx, dx) - 150), y: Math.min(ly, dy) - 44, w: Math.abs(dx - lx) + 170, h: Math.abs(dy - ly) + 70 },
    tip: {
      title: text(near ? 'formation.dArrow.tip.near.title' : 'formation.dArrow.tip.wait.title', { side: sideWord }),
      body: text('formation.dArrow.tip.wait.body', { price: fmt(price), side: sideWord }),
      meta: text('formation.dArrow.tip.meta', { close: fmt(fromPrice), pips: pips(remaining), missing: missingRules.join(', ') }),
    },
  };
}
