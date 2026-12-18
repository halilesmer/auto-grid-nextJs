/**
 * Hängt den Handelsblock (A40.3) und die Veto-Zeile (A40.2) an einen fertigen Kandidaten. Das Urteil, `invalidBy`, Alarm und Favoriten
 * bleiben unberührt: die Veto-Zeile kommt erst nach `settle` in die Liste.
 */
import { outward, wickEnd, type ZoneSide } from './frz';
import { openEntry, SECOND_ENTRY_FORMS } from './entryOpen';
import { tradeSigChecks } from './sigChecks';
import { emergencyStopOf, entryGate, fibPrice, targetEnd } from './trade';
import { tradeStatusOf, type StopException, type StopTighten } from './tradeStatus';
import { lowerTfOf, type Env } from './reasons';
import type { ContextTimeframe } from './params';
import { TRADE_RULES, type Candidate, type Drawing, type FormationBar, type Side, type Trade, type TradeBlock } from './types';

/** Werte, die der Prüfer kennt; der Not-SL und SIG-29 kommen hier dazu */
export type TradeInput = Pick<Trade, 'entry' | 'stop' | 'tp1' | 'reason'> & Partial<Pick<Trade, 'tp1AtEntry' | 'missed' | 'tp2' | 'tp2AtEntry' | 'tp3' | 'tpBig' | 'tpBigAtEntry' | 'tpBigActivation' | 'tpBigHarmonicBroken' | 'tp1StrongZone' | 'status' | 'earlyReversal' | 'reentry' | 'reentryTp1Only' | 'cLeg' | 'single' | 'firstBehind'>> & {
    /** Kerze, deren ATR(14) beim Einstieg bekannt war (bei Einstieg in der Kerze die davor): der Not-SL rechnet mit ihr, nicht mit der der letzten Kerze; fehlt vor dem Einstieg */
    entryAtrIdx?: number;
  };

/** Stand nach dem Einstieg mit Fib-Zielen (Harmoniken): `entryIdx` = Einfrierkerze, `from` = Fib-Start der Ziele (A, bei Cypher C), `targets` = TP1 und TP2 */
export interface FibRun {
  entryIdx: number;
  from: number;
  targets: { tp1: number; tp2: number };
  /** Nachgezogener Stop (1209-A13.3, nur Bat) */
  tighten?: StopTighten;
}

/**
 * Stand nach dem Einstieg mit festen Zielen (1203-P1.2; OBO, LIB, CDT, 2618, TDF): die Ziele sind `input.tp1` und `input.tp2` (ohne `tp2`: ein Ziel, 1203-P1.1).
 * `entryBy` wählt die ATR des Not-SL (1203-P1.3): Einstieg am Schluss (`close`, OBO und TDF) mit der ATR der Einstiegskerze (beim Schluss bekannt),
 * Einstieg bei Berührung in der Kerze (`touch`, CDT, LIB, 2618) mit der ATR der Kerze davor. `stopException`: nur CDT (1203-P1.7).
 */
export interface FixedRun {
  entryIdx: number;
  fixed: true;
  entryBy: 'close' | 'touch';
  stopException?: StopException;
  /** false: kein zweiter Einstieg mit der Umkehrkerze (1214-A2.3.1), z. B. CDT mit Bestätigungskerze: dieser Einstieg ist schon eine Umkehrkerze */
  second?: false;
  /** Regel, die den Einstieg an der Berührung sperrt (1216-A14.1.2, 2618-10): die Formation wartet auf die Umkehrkerze */
  veto?: string;
}

const isFixed = (run: FibRun | FixedRun): run is FixedRun => 'fixed' in run;

/**
 * @param veto true bei TDF, OBO, CDT, LIB, T618, ENC und KEI (Harmoniken und 2618 sind laut Regelbuch Ausnahme)
 * @param run Stand nach dem Einstieg; ohne `run` kein Stand. Mit festen Zielen ohne TP1 entsteht kein Stand (ohne Ziel gibt es kein Ende)
 */
export function withTrade(candidate: Candidate, env: Env, tf: ContextTimeframe, input: TradeInput, veto: boolean, run?: FibRun | FixedRun): Candidate {
  const view = env.views.get(tf);
  // CRV und SIG-29 laufen über TP1 am Einstieg, wenn der Handel einen hat (AB=CD, Harmoniken aus `harmonicTrade`). Sonst mit Fib-Zielen (Cypher) ebenso über TP1 am Einstieg:
  // im Augenblick des Einstiegs liegt D am Einstieg (Ziel-Fib `from → Einstieg`), wie `tp1AtEntry` bei Gartley und Bat; das mitlaufende TP1 (äußerster Docht, auch der
  // Rest der Einstiegskerze) ist spätere Information und änderte die Entscheidung nachträglich
  const gateTp1 = input.tp1AtEntry ?? (run && !isFixed(run) && input.entry !== null ? fibPrice(run.from, input.entry, run.targets.tp1) : input.tp1);
  // SIG-29 misst den direkten Einstieg, auch wenn die Umkehrkerze ihn ersetzt
  const direct = { entry: input.entry, stop: input.stop, tp1: gateTp1 };
  // Einstiegs-Tor (1214-A2.8, A2.2.1, A2.8.1) und zweiter Einstieg (1214-A2.3.1): `openEntry` wie die leichten Kandidaten der Formationen
  let block: TradeBlock | undefined;
  let reversal: Trade['reversal'];
  if (input.entry !== null && input.stop !== null) {
    const fixedRun = run && isFixed(run) ? run : null;
    const second = fixedRun !== null && fixedRun.second !== false && SECOND_ENTRY_FORMS.includes(candidate.code);
    if (run) {
      const o = openEntry(env, tf, candidate.side, { idx: run.entryIdx, by: fixedRun?.entryBy ?? 'touch', entry: input.entry, stop: input.stop, tp1: gateTp1, second, ...(fixedRun?.veto === undefined ? {} : { veto: fixedRun.veto }) });
      if (!o.open) block = o.block;
      else if (o.reversal) {
        // Einstieg mit der Umkehrkerze: Einstieg und Stop der Umkehrkerze, Einstiegskerze = die Formationskerze ihres Schlusses (ATR der Kerze davor), Ziele unverändert
        reversal = o.reversal;
        input = { ...input, entry: o.entry, stop: o.stop };
        run = { entryIdx: o.idx, fixed: true, entryBy: 'touch' };
      }
    } else {
      // vor dem Einstieg: das Tor ohne Spread (der gilt an der Einstiegskerze); mit CRV unter 1 wartet eine Formation mit zweitem Einstieg auf die Umkehrkerze
      const gate = entryGate({ entry: input.entry, stop: input.stop, tp1: gateTp1 }, candidate.side);
      const lowerTf = lowerTfOf(env, tf);
      const waits = gate !== null && SECOND_ENTRY_FORMS.includes(candidate.code);
      if (gate) block = { by: gate, ...(waits ? { wait: true as const, ...(lowerTf ? { tf: lowerTf } : {}) } : {}) };
    }
  }
  // ohne Risiko (1214-A2.8): kein Einstieg; Stop und Ziel bleiben zur Anzeige. Sonst ohne Einstieg: alle Werte bleiben, es gibt keinen Stand
  if (block?.by === 'noRisk' && !block.wait) input = { ...input, entry: null, status: undefined, reason: { ...input.reason, entry: 'noRisk' } };
  else if (block) input = { ...input, status: undefined };
  const fixed = run && isFixed(run) ? run : null;
  // Not-SL: nach dem Einstieg mit der ATR, die beim Einstieg bekannt war (Berührung in der Kerze: die Kerze davor; Einstieg am Schluss: die Einstiegskerze;
  // die Vergangenheit ändert sich nicht), davor mit der ATR der letzten Kerze
  const atrIdx = run && input.entry !== null ? run.entryIdx - (fixed?.entryBy === 'close' ? 0 : 1) : (input.entryAtrIdx ?? (view ? view.bars.length - 1 : -1));
  const atr = view && view.bars.length > 0 && atrIdx >= 0 ? (view.atr[atrIdx] ?? null) : null;
  const sigs = tradeSigChecks(env, tf, candidate.side, direct, reversal !== undefined);
  // Ein Ziel: aus dem Lauf mit festen Zielen ohne TP2, oder vor dem Einstieg von der Formation gemeldet (`input.single`)
  const single = (fixed !== null && input.tp2 === undefined) || input.single === true;
  if (!block && run && input.entry !== null && input.stop !== null && view && (!fixed || input.tp1 !== null)) {
    const common = {
      bars: view.bars,
      entryIdx: run.entryIdx,
      side: candidate.side,
      entry: input.entry,
      stop: input.stop,
      emergencyStop: emergencyStopOf(input.stop, candidate.side, atr),
    };
    input = {
      ...input,
      status: fixed
        ? tradeStatusOf({
            ...common,
            fixed: { tp1: input.tp1!, ...(input.tp2 === undefined ? {} : { tp2: input.tp2 }) },
            ...(fixed.stopException ? { stopException: fixed.stopException } : {}),
          })
        : tradeStatusOf({ ...common, from: (run as FibRun).from, targets: (run as FibRun).targets, ...((run as FibRun).tighten ? { tighten: (run as FibRun).tighten } : {}) }),
    };
  }
  const trade: Trade = {
    entry: input.entry,
    stop: input.stop,
    emergencyStop: emergencyStopOf(input.stop, candidate.side, atr),
    tp1: input.tp1,
    reason: input.reason,
    ...(input.tp1AtEntry === undefined ? {} : { tp1AtEntry: input.tp1AtEntry }),
    ...(input.missed === undefined ? {} : { missed: input.missed }),
    ...(input.tp2 === undefined ? {} : { tp2: input.tp2 }),
    ...(input.tp2AtEntry === undefined ? {} : { tp2AtEntry: input.tp2AtEntry }),
    ...(input.tp3 === undefined ? {} : { tp3: input.tp3 }),
    ...(input.tpBig === undefined ? {} : { tpBig: input.tpBig }),
    ...(input.tpBigAtEntry === undefined ? {} : { tpBigAtEntry: input.tpBigAtEntry }),
    ...(input.tpBigActivation === undefined ? {} : { tpBigActivation: input.tpBigActivation }),
    ...(input.tpBigHarmonicBroken === undefined ? {} : { tpBigHarmonicBroken: input.tpBigHarmonicBroken }),
    ...(input.tp1StrongZone === undefined ? {} : { tp1StrongZone: input.tp1StrongZone }),
    ...(input.status === undefined ? {} : { status: input.status }),
    ...(run && input.status !== undefined ? { entryIdx: run.entryIdx } : {}),
    ...(single ? { single: true as const } : {}),
    ...(input.firstBehind ? { firstBehind: true as const } : {}),
    ...(input.earlyReversal === undefined ? {} : { earlyReversal: input.earlyReversal }),
    ...(input.reentry === undefined ? {} : { reentry: input.reentry }),
    ...(input.reentryTp1Only === undefined ? {} : { reentryTp1Only: input.reentryTp1Only }),
    ...(input.cLeg === undefined ? {} : { cLeg: input.cLeg }),
    sig29: sigs.sig29,
    ...(block ? { blocked: block } : {}),
    ...(reversal ? { reversal } : {}),
  };
  return { ...candidate, checks: veto ? [...candidate.checks, sigs.veto] : candidate.checks, trade };
}

/** Zustand der Harmonik bei der ersten Berührung des D-Levels: Kerze, Einstiegs-Level (nur Gartley, Bat) und Docht der Berührungskerze */
export interface HarmonicFreeze {
  idx: number;
  entryLevel?: number;
  touchEnd: number;
}

/**
 * Friert die Harmonik an der ersten Kerze ein, deren Docht das D-Level erreicht (bis `tol` davor); beginnt wie die D-Suche nach dem Trend-Pivot von C.
 * Ohne Treffer (ein eigenes D liegt nicht auf einem Docht) gilt die Kerze des D. Liegt das Level nicht auf der D-Seite von C, gibt es keine Einfrierung und keinen Handel. `atLevel`: Einstieg am Preis des Levels (Gartley, Bat).
 */
export function harmonicFreeze(
  bars: readonly FormationBar[],
  s: { es: ZoneSide; c: { idx: number; price: number; pivotIdx?: number }; d: { idx: number; price: number } | null },
  level: number,
  tol: number,
  atLevel: boolean,
): HarmonicFreeze | null {
  if (!s.d) return null;
  // Das Level muss auf der D-Seite von C liegen (1125-A1): liegt es zwischen C und der Gegenseite, ist es schon überschritten, die nächste Kerze „berührt“ es sofort und es entsteht ein Scheinhandel
  if (outward(s.es, level) <= outward(s.es, s.c.price)) return null;
  let idx = -1;
  for (let k = Math.max(s.c.idx, s.c.pivotIdx ?? s.c.idx) + 1; k < bars.length; k++) {
    if (outward(s.es, wickEnd(bars[k], s.es)) >= outward(s.es, level) - tol) {
      idx = k;
      break;
    }
  }
  const touchEnd = idx < 0 ? s.d.price : wickEnd(bars[idx], s.es);
  return { idx: idx < 0 ? s.d.idx : idx, touchEnd, ...(atLevel ? { entryLevel: level } : {}) };
}

/** Eingefrorener Stop der Harmonik: 1:1-Stop der Fib `from → Anker`; Anker = Einstiegs-Level (Gartley, Bat) oder Docht der Berührungskerze (Butterfly, Crab) */
export const harmonicStop = (from: { price: number }, freeze: HarmonicFreeze, stopLevel: number): number =>
  fibPrice(from.price, freeze.entryLevel ?? freeze.touchEnd, -stopLevel);

/** Ende der Ziel-Fib `from → D` in der Zeichnung: höchstens am eingefrorenen Stop wie TP1/TP2 im Handel (1121-A14.1); D selbst bleibt bis zum Ende des Handels am äußersten Docht und friert danach ein (1124-A2.1, `evaluateFrozenD`) */
export const harmonicTargetEnd = (from: { price: number }, d: { price: number }, freeze: HarmonicFreeze | null, stopLevel: number): number =>
  freeze ? targetEnd(from.price, d.price, harmonicStop(from, freeze, stopLevel)) : d.price;

/** Einstiegslinie ab der Berührungskerze (blau, wie Stop-Linie gleicher Beginn) und ihre Beschriftung (1124-F2.6); der Preis ist der „Giriş“ des Handelsblocks */
export function frozenEntryDrawings(ids: [string, string], bars: readonly FormationBar[], freeze: HarmonicFreeze, side: Side): Drawing[] {
  const price = freeze.entryLevel ?? freeze.touchEnd;
  return [
    { id: ids[0], tool: 'hline', anchors: [{ time: bars[freeze.idx].time, price }], label: 'entry', rules: TRADE_RULES, side },
    { id: ids[1], tool: 'label', anchors: [{ time: bars[bars.length - 1].time, price }], label: 'entry', rules: TRADE_RULES, side },
  ];
}

/** Stop-Linie ab der Berührungskerze und ihre Beschriftung (wie Z-ABCD-07 und Z-ABCD-08); der Stop läuft nicht mit der Ziel-Fib */
export function frozenStopDrawings(ids: [string, string], bars: readonly FormationBar[], freeze: HarmonicFreeze, stop: number, side: Side): Drawing[] {
  return [
    { id: ids[0], tool: 'hline', anchors: [{ time: bars[freeze.idx].time, price: stop }], rules: TRADE_RULES, side },
    { id: ids[1], tool: 'label', anchors: [{ time: bars[bars.length - 1].time, price: stop }], label: 'stop', rules: TRADE_RULES, side },
  ];
}

/**
 * Handel einer Harmonik: Ziel aus der Ziel-Fib `from → D` (Level in Notation Start = 1, Ende = 0); TP1 läuft mit dem äußersten Docht.
 * Der Stop ist eingefroren (`harmonicStop`). Gartley und Bat steigen am Preis des D-Levels ein, nicht am äußersten Docht;
 * `tp1AtEntry` (Fib `from → Level`) ist dann die Grundlage des CRV (1:1). Butterfly und Crab steigen am Docht der Berührungskerze ein (`touchEnd`, wie der Stop eingefroren) und laufen nicht mit dem äußersten Docht; ohne RSI-Extrem steigen sie am Schluss der Umkehrkerze ein (harmonicEntry.ts).
 * Solange D nicht erreicht ist, fehlen alle drei Werte; `reachedRule` ist die Bedingung, auf die sie warten.
 */
export function harmonicTrade(
  from: { price: number } | null,
  d: { price: number } | null,
  reached: boolean,
  targets: { tp1: number; tp2: number; stop: number },
  reachedRule: string,
  freeze: HarmonicFreeze | null,
): TradeInput {
  if (!from || !d || !reached || !freeze) return { entry: null, stop: null, tp1: null, reason: { entry: reachedRule, stop: reachedRule, tp1: reachedRule } };
  const stop = harmonicStop(from, freeze, targets.stop);
  // Ende der Ziel-Fib höchstens am Stop: ein Docht jenseits des Stops ohne Schluss zieht die Ziele nicht weiter (1121-A14.1)
  const end = targetEnd(from.price, d.price, stop);
  return {
    entry: freeze.entryLevel ?? freeze.touchEnd,
    stop,
    tp1: fibPrice(from.price, end, targets.tp1),
    // am Einstieg eingefroren (Level oder Docht der Berührungskerze); Grundlage des CRV, läuft nicht mit D (1120-A10.2)
    tp1AtEntry: fibPrice(from.price, freeze.entryLevel ?? freeze.touchEnd, targets.tp1),
    // TP2 (Fib 0.618) läuft wie TP1; kein großes Ziel, keine Wiedereinstieg und kein früher Rückkehr bei Harmoniken
    tp2: fibPrice(from.price, end, targets.tp2),
    // am Einstieg eingefroren (Level oder Docht der Berührungskerze), läuft nicht mit dem äußersten Docht D
    tp2AtEntry: fibPrice(from.price, freeze.entryLevel ?? freeze.touchEnd, targets.tp2),
    reason: {},
  };
}

/**
 * Handel von AB=CD (1114-A4.1): Einstieg an Level 1, nicht am äußersten Docht. Der Stop ist der 1:1-Stop der Ziel-Fib `frozenFrom → Level 1`
 * und bleibt stehen, sobald Level 1 (mit Toleranz) erreicht ist; TP1 folgt der Fib `from → äußerster Docht`.
 * TP2 (0.618) läuft wie TP1; TP3 (0.786) nur bei Divergenz und ohne Anteil (1114-A4.2, A4.3).
 * Bei harmonischem D (`big`) kommt das große AB=CD-Ziel als dritter Anteil dazu: `d + offset` (offset = A − X), am Einstieg `level1 + offset` (1114-A4.3).
 * `frozenFrom` ist das `from` der Kerze, die Level 1 zuerst erreicht hat; `tp1AtEntry` (Fib `frozenFrom → Level 1`) ist die Grundlage des CRV (1:1).
 */
export function abcdTrade(o: {
  from: { price: number } | null;
  frozenFrom: { price: number } | null;
  d: { price: number } | null;
  level1: number;
  reached: boolean;
  /** Preisstrecke, die der Docht Level 1 verfehlt (0 bei erreichtem Level 1) */
  missed: number;
  targets: { tp1: number; tp2: number; stop: number; divergence: number };
  /** Divergenz an D: dann zeigt der Handel TP3 (0.786) als Zusatzziel ohne Anteil */
  divergence: boolean;
  /** Harmonisches D mit bekanntem X: `offset` = A − X (Preis), `activation` = A; null sonst */
  big: { offset: number; activation: number } | null;
  /** Sehr starke Zone der Gegenseite am TP1 (nur Hinweis) */
  strongZone: boolean;
  reachedRule: string;
}): TradeInput {
  const { from, frozenFrom, d, level1, targets } = o;
  if (!from || !frozenFrom || !d || !o.reached) {
    return { entry: null, stop: null, tp1: null, reason: { entry: o.reachedRule, stop: o.reachedRule, tp1: o.reachedRule } };
  }
  const stop = fibPrice(frozenFrom.price, level1, -targets.stop);
  // Ende der Ziel-Fib höchstens am Stop: ein Docht jenseits des Stops ohne Schluss zieht die Ziele nicht weiter (1121-A14.1)
  const end = targetEnd(from.price, d.price, stop);
  return {
    entry: level1,
    stop,
    tp1: fibPrice(from.price, end, targets.tp1),
    tp1AtEntry: fibPrice(frozenFrom.price, level1, targets.tp1),
    tp2: fibPrice(from.price, end, targets.tp2),
    tp2AtEntry: fibPrice(frozenFrom.price, level1, targets.tp2),
    ...(o.divergence ? { tp3: fibPrice(from.price, end, targets.divergence) } : {}),
    ...(o.big
      ? { tpBig: end + o.big.offset, tpBigAtEntry: level1 + o.big.offset, tpBigActivation: o.big.activation }
      : {}),
    ...(o.strongZone ? { tp1StrongZone: true } : {}),
    ...(o.missed > 0 ? { missed: o.missed } : {}),
    reason: {},
  };
}
