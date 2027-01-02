/**
 * Durum eines AB=CD-Handels nach dem Einstieg (1114-A4.2 Schritt b). Reine Rechnung: läuft die Kerzen nach der Einfrierkerze ab.
 * Gilt nur zur Anzeige, es gibt keine Order.
 *
 * Regeln:
 * - Nachgezogener Stop (1209-A13.3, nur Bat): eine Regel (`tighten`, Daten) nennt je Kerze einen näheren Stop; er gilt ab der Folgekerze, nur vor TP1
 *   und nur, wenn er näher am Einstieg liegt (HDL-14). Ziele, CRV und Not-SL bleiben.
 * - Der Stop gilt mit dem Schluss der Kerze, der Not-SL schon bei Docht-Berührung (wie im Handelsblock: „Stop (Schluss)“ und „Not-SL“).
 * - TP1 und TP2 laufen mit dem äußersten Docht; jede Kerze nutzt das Extrem bis zur VORIGEN Kerze (Fib `from → Extrem`).
 * - Stop und Ziel in einer Kerze zählen als Stop. Macht die Kerze ein neues Extrem, zählt keine Zielberührung dieser Kerze.
 * - Nach TP1 rückt der Stop auf den Einstieg (nie gegen die Position). Der Rest schließt dort, wenn eine Kerze über dem Einstieg
 *   schließt (gleiche Schlussregel; Annahme). Der Not-SL gilt nur vor TP1: danach ist der Stop am Einstieg maßgebend, ein Docht allein beendet nichts.
 * - TP1 und TP2 in einer Kerze zählen beide; schließt dieselbe Kerze aber jenseits des Einstiegs, gilt TP1 mit Rest am Einstieg.
 * - Ein Ziel zählt nur, wenn es auf der Gewinnseite des Einstiegs liegt (Kauf: über, Verkauf: unter dem Einstieg; 1120-A35.1).
 * - Großes AB=CD-Ziel (1114-A4.3, nur mit `big`): TP2 beendet den Handel nicht, das letzte Drittel steht weiter am Einstieg (der Stop rückt nicht weiter).
 *   Das Ziel läuft wie TP1 mit dem äußersten Docht, zählt aber erst, wenn eine Kerze in Gewinnrichtung jenseits von A schloss (Aktivierung;
 *   die Kerze der Aktivierung darf es selbst berühren: Annahme). Ein Schluss jenseits des Einstiegs beendet den Rest am Einstieg.
 *
 * Feste Ziele (1203-P1.2, `fixed`; OBO, LIB, CDT, 2618, TDF): TP1 und TP2 sind Preise der Struktur (Zonenkante, Höhenprojektion), keine Fib.
 * Sie laufen nicht mit, und die Regel „neues Extrem in der Kerze: keine Zielberührung“ gilt nicht. Alles andere bleibt (Stop und Ziel in einer Kerze = Stop,
 * Schluss-Stop, Not-SL-Docht, Gewinnseite, nach TP1 Stop am Einstieg).
 * Ein Ziel (1203-P1.1, `fixed` ohne `tp2`): das Ziel schließt die ganze Position; Stand `target` mit `endIdx`, der Stop rückt nicht nach.
 * Stop-Ausnahme (1203-P1.7, nur CDT): ein Schluss jenseits des Stops zählt nicht, wenn die Ausnahme (`stopException`, Daten) ihn freistellt; der Not-SL gilt ohne Ausnahme.
 */
import { fibPrice, targetEnd } from './trade';
import type { FormationBar, Side } from './types';

/** `target`: das eine Ziel eines Handels mit einem Ziel ist erreicht, der Handel ist beendet (1203-P1.1) */
export type TradeStatusKind = 'open' | 'tp1' | 'tp12' | 'tp123' | 'stopped' | 'breakeven' | 'target';

export interface TradeStatus {
  kind: TradeStatusKind;
  /** Der Stop, der jetzt gilt: Schluss-Stop, nach TP1 der Einstieg */
  stopNow: number;
  /** Index der Kerze, ab der der Stop nachgezogen ist (TP1 erreicht: Einstieg; `stopMovedBy`: Preis der Regel) */
  stopMovedIdx?: number;
  /** `stopNow` stammt von der Regel `tighten` (1209-A13.3), nicht von TP1 */
  stopMovedBy?: 'engulf';
  /** Die Regel hat den Stop einmal nachgezogen (bleibt nach TP1 stehen; die Stop-Linie läuft dann mit `stopNow`) */
  tightened?: true;
  /** Womit der Stop auslöste (nur `stopped`) */
  stopBy?: 'close' | 'wick';
  /** Index der Kerze, in der der Handel endete (Stop, Rest am Einstieg, TP2, mit großem Ziel dieses, oder das eine Ziel) */
  endIdx?: number;
  /** Preis, zu dem TP1 (bei einem Ziel: das Ziel) gezählt wurde (das mitlaufende TP1 der Kerze, in der es erreicht wurde; festes Ziel: sein Preis); fehlt, solange es nicht erreicht ist */
  tp1Fill?: number;
  /** Preis, zu dem TP2 gezählt wurde; fehlt, solange TP2 nicht erreicht ist */
  tp2Fill?: number;
  /** Index der Kerze, in der TP2 gezählt wurde (1114-A4.4: Wiedereinstieg zählt erst danach) */
  tp2Idx?: number;
  /** Preis, zu dem das große Ziel gezählt wurde (nur `tp123`) */
  bigFill?: number;
  /** Nur mit großem Ziel: eine Kerze hat jenseits von A geschlossen, das Ziel ist aktiv */
  bigActive?: boolean;
  /** Öffnungszeit der Einstiegskerze (MT5-Sekunden, 1213-A30); fehlt bei einem Stand, der nicht aus `tradeStatusOf` kommt */
  entryTime?: number;
  /** Öffnungszeit der Kerze `endIdx` (MT5-Sekunden, 1213-A30); nur bei beendetem Handel */
  endTime?: number;
  /**
   * Eingaben dieses Stands (`runOf`) als Daten. Nur die Suche im Web Worker setzt das Feld (`scanRun.ts`): die Zuordnung `runOf` geht beim Kopieren der Treffer verloren,
   * die Seite braucht die Eingaben aber für „İşleme girdim“ (FRM-77: Kopie des Handels beim Worker, später `recheck`).
   */
  run?: TradeRun;
  /**
   * Nach der Einstiegskerze fehlen Kerzen: dieser Stand rechnet über die Lücke und taugt nicht als gespeicherter Ausgang (1227-A3.40). Wie `run` nur von der Suche gesetzt
   * (`scanRun.ts`); fehlt, wenn nichts fehlt.
   */
  gapAfterEntry?: true;
  /**
   * Jedes Nachziehen des Stops mit der Öffnungszeit seiner Kerze, alt → neu (0102-A4): die Zeichnung zeigt frühere Stufen als blasse Spur. Wie `run` nur von der Suche gesetzt
   * (`scanRun.ts`), damit Ergebnis und Aufzeichnung der Suche dieselben bleiben; gelesen mit `stopStepsOf`. Fehlt, solange der Stop steht.
   */
  stopSteps?: StopStep[];
}

export interface StopStep { time: number; price: number }

/** Stop-Ausnahme als Daten (1203-P1.7): `kind` nennt die mit `defineStopException` gebundene Regel, `params` ihre Zahlen; so rechnet `recheck` sie nach */
export interface StopException {
  kind: string;
  params: Record<string, number>;
}

/** Ausnahme-Regel: true = der Schluss jenseits des Stops in Kerze `k` ist KEIN Stop */
export type StopExceptionRule = (bars: readonly FormationBar[], k: number, params: Record<string, number>, side: Side) => boolean;

const stopExceptions = new Map<string, StopExceptionRule>();

/** Näherer Stop als Daten (1209-A13.3), gebunden mit `defineStopTightening`; so rechnet `recheck` ihn auf neuen Kerzen nach */
export interface StopTighten {
  kind: string;
  params: Record<string, number>;
}

/** Regel eines nachgezogenen Stops: je Kerzenreihe eine Funktion, die für Kerze `k` den Preis des neuen Stops nennt (oder null); sie liest keine spätere Kerze */
export type StopTightenRule = (bars: readonly FormationBar[], params: Record<string, number>, side: Side) => (k: number) => number | null;

const stopTightenings = new Map<string, StopTightenRule>();

export function defineStopTightening(kind: string, rule: StopTightenRule): void {
  stopTightenings.set(kind, rule);
}

/** Kennt dieser Client die Stop-Ausnahme? (ein Eintrag des Workers kann von einem neueren Client stammen) */
export const hasStopException = (kind: string): boolean => stopExceptions.has(kind);

/** Bindet eine Stop-Ausnahme an ihren Namen (das Modul der Formation, beim Laden); derselbe Name zweimal ersetzt die Regel */
export function defineStopException(kind: string, rule: StopExceptionRule): void {
  stopExceptions.set(kind, rule);
}

/** Ziele: Fib `from → äußerster Docht` (Harmoniken, AB=CD) oder feste Preise (1203-P1.2) */
type TargetInput =
  | { from: number; targets: { tp1: number; tp2: number }; fixed?: undefined }
  | { fixed: { tp1: number; tp2?: number }; from?: undefined; targets?: undefined };

/** Eingaben von `tradeStatusOf` ohne Kerzen: genug, um den Stand später auf neuen Kerzen nachzurechnen (Formationsverlauf, 1202-A3.6.2); die Einstiegskerze als Öffnungszeit */
export type TradeRun = {
  entryTime: number;
  side: Side;
  entry: number;
  stop: number;
  emergencyStop: number | null;
  big?: { offset: number; activation: number };
  extreme?: number;
  stopException?: StopException;
  tighten?: StopTighten;
} & TargetInput;

/** Ein Ziel (1203-P1.1): festes TP1 ohne TP2 */
export const isSingleTarget = (run: Pick<TradeRun, 'fixed'>): boolean => run.fixed !== undefined && run.fixed.tp2 === undefined;

/** Stand → seine Eingaben (`runOf`); ändert das Ergebnis nicht */
const runs = new WeakMap<TradeStatus, TradeRun>();

/** Eingaben, mit denen `tradeStatusOf` diesen Stand rechnete; fehlt bei einem Stand, der nicht aus `tradeStatusOf` kommt */
export const runOf = (status: TradeStatus): TradeRun | undefined => runs.get(status);

/** Stufen des nachgezogenen Stops je Stand (0102-A4): neben dem Stand, wie `runs`, nicht in ihm */
const moves = new WeakMap<TradeStatus, StopStep[]>();
export const stopStepsOf = (status: TradeStatus): StopStep[] | undefined => status.stopSteps ?? moves.get(status);

type StatusInput = Parameters<typeof statusOf>[0];

export function tradeStatusOf(o: StatusInput): TradeStatus {
  const { moved, ...raw } = statusOf(o);
  // Zeiten für die Anzeige im Handelsblock (1213-A30): wann der Einstieg kam und wann der Handel endete
  const endTime = raw.endIdx === undefined ? undefined : o.bars[raw.endIdx]?.time;
  const status: TradeStatus = { ...raw, entryTime: o.bars[o.entryIdx].time, ...(endTime === undefined ? {} : { endTime }) };
  if (moved.length > 0) moves.set(status, moved);
  runs.set(status, {
    entryTime: o.bars[o.entryIdx].time,
    side: o.side,
    entry: o.entry,
    stop: o.stop,
    emergencyStop: o.emergencyStop,
    ...(o.fixed ? { fixed: o.fixed } : { from: o.from, targets: o.targets }),
    ...(o.big ? { big: o.big } : {}),
    ...(o.extreme === undefined ? {} : { extreme: o.extreme }),
    ...(o.stopException ? { stopException: o.stopException } : {}),
    ...(o.tighten ? { tighten: o.tighten } : {}),
  } as TradeRun);
  return status;
}

/**
 * Stand aus gespeicherten Eingaben (`runOf`) auf Kerzen `bars`; `null`, wenn die Einstiegskerze fehlt (1202-A3.6.2, `recheck`) oder die Stop-Ausnahme diesem Client
 * unbekannt ist (der Eintrag bleibt dann, wie er ist, statt die Suche des Produkts abzubrechen)
 */
export function rerun(run: TradeRun, bars: readonly FormationBar[]): TradeStatus | null {
  if (run.stopException && !hasStopException(run.stopException.kind)) return null;
  if (run.tighten && !stopTightenings.has(run.tighten.kind)) return null;
  const entryIdx = bars.findIndex((b) => b.time === run.entryTime);
  if (entryIdx < 0) return null;
  const { entryTime, ...rest } = run;
  return entryTime === bars[entryIdx].time ? tradeStatusOf({ ...rest, bars, entryIdx } as StatusInput) : null;
}

function statusOf(
  o: {
    bars: readonly FormationBar[];
    /** Einfrierkerze: der Einstieg; abgelaufen werden die Kerzen danach */
    entryIdx: number;
    side: Side;
    entry: number;
    stop: number;
    emergencyStop: number | null;
    /** Großes AB=CD-Ziel: Preis = äußerster Docht + `offset`; `activation` = A (nur mit Fib-Zielen) */
    big?: { offset: number; activation: number };
    /** Äußerster Docht bis zur Einstiegskerze (Einstieg am Schluss einer späteren Kerze); ohne Angabe der Docht der Einstiegskerze */
    extreme?: number;
    /** Stop-Ausnahme (1203-P1.7): freigestellte Schlüsse jenseits des Stops sind kein Stop */
    stopException?: StopException;
    /** Nachgezogener Stop (1209-A13.3) */
    tighten?: StopTighten;
  } & TargetInput,
): TradeStatus & { moved: StopStep[] } {
  const { bars, side, entry, stop, emergencyStop, from, fixed } = o;
  const exempt = (() => {
    if (!o.stopException) return () => false;
    const rule = stopExceptions.get(o.stopException.kind);
    if (!rule) throw new Error(`Stop-Ausnahme ${o.stopException.kind} ist nicht gebunden (defineStopException)`);
    const params = o.stopException.params;
    return (k: number) => rule(bars, k, params, side);
  })();
  const single = fixed !== undefined && fixed.tp2 === undefined;
  // Gegen die Position: Verkauf nach oben, Kauf nach unten
  const sell = side === 'sell';
  const against = (b: FormationBar) => (sell ? b.high : b.low);
  // 1214-A2.1 (Entscheidung A2.1.2 = 1): das Füllen folgt der Order wie in MT5. Ein Kauf schließt am Bid (Stop und Ziel),
  // ein Verkauf am Ask (Bid + Spread); die Struktur (`against`/`toward`, neues Extrem) bleibt bei der sauberen Kerze.
  // Ohne die Bid-/Ask-Felder (alter Worker, Testdaten) gelten Hoch und Tief wie bisher.
  const fillAgainst = (b: FormationBar) => (sell ? (b.askHigh ?? b.bidHigh ?? b.high) : (b.bidLow ?? b.low));
  const fillToward = (b: FormationBar) => (sell ? (b.askLow ?? b.bidLow ?? b.low) : (b.bidHigh ?? b.high));
  const beyond = (price: number, level: number) => (sell ? price > level : price < level);
  /** Docht berührt den Not-SL (Verkauf: Hoch ≥ Not-SL) */
  const touchesEmergency = (price: number, level: number) => (sell ? price >= level : price <= level);
  // Decision 1120-A35.1 (Schutz): ein Ziel zählt nur auf der Gewinnseite des Einstiegs. Ein mitlaufendes Ziel, das ein sehr tiefer Docht
  // hinter den Einstieg zieht (ohne Schluss jenseits des Stops, ohne Not-SL), zählt in dieser Kerze nicht
  const onProfitSide = (level: number) => (sell ? level < entry : level > entry);
  const touchesTarget = (b: FormationBar, level: number) => onProfitSide(level) && (sell ? fillToward(b) <= level : fillToward(b) >= level);

  let ext = o.extreme ?? against(bars[o.entryIdx]);
  let kind: TradeStatusKind = 'open';
  let stopNow = stop;
  let stopMovedIdx: number | undefined;
  const moved: StopStep[] = [];
  let tp1Fill: number | undefined;
  let tp2Fill: number | undefined;
  let tp2Idx: number | undefined;
  let bigFill: number | undefined;
  let bigActive = false;
  let stopMovedBy: 'engulf' | undefined;
  let tightened = false;
  const closer = (() => {
    if (!o.tighten) return null;
    const rule = stopTightenings.get(o.tighten.kind);
    if (!rule) throw new Error(`Stop-Regel ${o.tighten.kind} ist nicht gebunden (defineStopTightening)`);
    return rule(bars, o.tighten.params, side);
  })();
  // die erste passende Kerze zieht den Stop nach; er gilt ab der Folgekerze
  const tightenAt = (k: number) => {
    if (!closer || tightened || kind !== 'open') return;
    const price = closer(k);
    if (price === null || !(sell ? price < stopNow : price > stopNow)) return;
    stopNow = price;
    stopMovedIdx = k;
    moved.push({ time: bars[k].time, price });
    stopMovedBy = 'engulf';
    tightened = true;
  };
  const status = (extra: Partial<TradeStatus> = {}): TradeStatus & { moved: StopStep[] } => ({
    moved,
    kind,
    stopNow,
    ...(stopMovedIdx === undefined ? {} : { stopMovedIdx }),
    ...(stopMovedBy === undefined ? {} : { stopMovedBy }),
    ...(tightened ? { tightened: true as const } : {}),
    ...(tp1Fill === undefined ? {} : { tp1Fill }),
    ...(tp2Fill === undefined ? {} : { tp2Fill }),
    ...(tp2Idx === undefined ? {} : { tp2Idx }),
    ...(bigFill === undefined ? {} : { bigFill }),
    ...(o.big ? { bigActive } : {}),
    ...extra,
  });

  tightenAt(o.entryIdx);
  for (let k = o.entryIdx + 1; k < bars.length; k++) {
    const b = bars[k];
    // Feste Ziele (1203-P1.2): kein mitlaufendes Ziel, also auch keine Sperre durch ein neues Extrem
    const newExtreme = fixed ? false : beyond(against(b), ext);
    // Ende der Ziel-Fib höchstens am Stop (1121-A14.1); „neues Extrem“ misst weiter den rohen Docht
    const end = fixed ? Number.NaN : targetEnd(from!, ext, stop);
    const tp1 = fixed ? fixed.tp1 : fibPrice(from!, end, o.targets!.tp1);
    const tp2 = fixed ? (fixed.tp2 ?? Number.NaN) : fibPrice(from!, end, o.targets!.tp2);
    // Schluss jenseits von A in Gewinnrichtung aktiviert das große Ziel (bleibt aktiv)
    if (o.big && (sell ? b.close < o.big.activation : b.close > o.big.activation)) bigActive = true;
    let justTp1 = false;
    if (kind === 'open') {
      // Nach dem Nachziehen liegt der Not-SL weit hinter dem Schluss-Stop: er greift im Kerzenverlauf, also vor dem Schluss
      if (stopMovedBy && emergencyStop !== null && touchesEmergency(fillAgainst(b), emergencyStop)) {
        return status({ kind: 'stopped', stopBy: 'wick', endIdx: k });
      }
      if (beyond(b.close, stopNow) && !exempt(k)) return status({ kind: 'stopped', stopBy: 'close', endIdx: k });
      if (emergencyStop !== null && touchesEmergency(fillAgainst(b), emergencyStop)) {
        return status({ kind: 'stopped', stopBy: 'wick', endIdx: k });
      }
      if (!newExtreme && touchesTarget(b, tp1)) {
        // Ein Ziel (1203-P1.1): die ganze Position schließt am Ziel, kein Rest am Einstieg
        if (single) {
          tp1Fill = tp1;
          return status({ kind: 'target', endIdx: k });
        }
        kind = 'tp1';
        tp1Fill = tp1;
        stopNow = entry;
        stopMovedIdx = k;
        moved.push({ time: b.time, price: entry });
        stopMovedBy = undefined;
        justTp1 = true;
        // Dieselbe Kerze: schließt sie jenseits des Einstiegs, ist der Rest am Einstieg ausgestoppt; sonst zählt TP2, falls berührt
        if (beyond(b.close, entry)) return status({ kind: 'breakeven', endIdx: k });
      }
    }
    if (kind !== 'open') {
      if (!justTp1 && beyond(b.close, entry)) return status({ kind: 'breakeven', endIdx: k });
      if (kind === 'tp1' && !newExtreme && touchesTarget(b, tp2)) {
        tp2Fill = tp2;
        tp2Idx = k;
        kind = 'tp12';
        // Ohne großes Ziel beendet TP2 den Handel
        if (!o.big) return status({ kind: 'tp12', endIdx: k });
      }
      if (o.big && kind === 'tp12' && bigActive && !newExtreme && touchesTarget(b, end + o.big.offset)) {
        bigFill = end + o.big.offset;
        return status({ kind: 'tp123', endIdx: k });
      }
    }
    if (newExtreme) ext = against(b);
    tightenAt(k);
  }
  return status();
}
