/**
 * „Beim Einstieg gezeigt“: gemeinsame Bausteine der Suchen mit Handel (AB=CD und Harmoniken; 1122-A1.4, 1122-A3.2 bis A3.4).
 *
 * - Identität eines eingegangenen Handels: Seite, Einstiegskerze, Einstieg (`tradeKey`). Ohne Wendepunkte: rückt der Trend einen Punkt nach dem
 *   Einstieg und bleibt der Einstieg gleich, ist es derselbe Handel.
 * - „Gezeigt“ ist das Ergebnis der Suche zum Schluss einer Kerze (nach Auslassen und Vorrang). Die Suche merkt sich ihren gezeigten Handel je Schluss
 *   (`recordShown`); `tradeAtOf` rechnet einen früheren Schluss bei Bedarf einmal je Kontext nach (rekursiv, nur Kerzen bis dahin).
 * - Ein eingegangener Handel, der zum Schluss seiner Einstiegskerze nicht gezeigt war, ist verborgen (`hiddenOf`, Regel B); ein Einstieg in der
 *   letzten Kerze gilt zu ihrem Schluss nicht als verborgen.
 * - Das Verlaufsfenster gilt für einen laufenden Handel ab seinem Einstieg (`entryInHistory`, 1122-A1.4 a).
 * - Mit dem Handel merkt sich die Suche seine Punkte X, A, B, C (`pointsKey`): tragen mehrere Basen denselben Handel, gelten die beim Einstieg gezeigten
 *   Punkte (`frozenOf`; Basis und Einstieg frieren am Einstieg ein, 1121-A2.1, 1122-A28.1).
 */
import type { FormationContext } from './context';
import { crvGate } from './trade';
import { CONTEXT_TIMEFRAMES, HISTORY_DAYS, LOWER_ONLY_TF, type ContextTimeframe } from './params';
import { DAY_SEC } from '@/lib/serverTime';
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { buildEnvWithoutZones, type Env } from './reasons';
import type { Candidate, FormationBar, Verdict } from './types';

type Bars = readonly FormationBar[];
/** Gezeigter Handel (Schlüssel) und seine Punkte zu einem Schluss */
export interface Shown {
  key: string | null;
  points: string | null;
  /**
   * Urteil des gezeigten Kandidaten, so wie die Suche es zu diesem Schluss rechnete (Formationsverlauf, 1202-A3.17); `null` ohne Kandidat oder wenn die
   * Suche kein Urteil rechnete (AB=CD zu einem früheren Schluss: nur der Handel)
   */
  verdict: Verdict | null;
  /** 1214-A2.2: gezeigte Basis ohne Handel mit direktem Einstieg (`blockedKey`); null sonst. Regel B der wartenden Basis liest ihn (tradeSelect.ts) */
  blocked?: string | null;
}
/** `${tf}|${Schlusszeit}` → gezeigter Handel und Punkte */
export type ShownKeys = Map<string, Shown>;
const NONE: Shown = { key: null, points: null, verdict: null };

/** Handel eingegangen (Einstieg mit Stand und Einstiegskerze) */
export const enteredTrade = (c: Candidate): boolean => c.trade?.entry != null && c.trade.status !== undefined && c.trade.entryIdx !== undefined;

/**
 * Eingegangener Handel, der vor der Kerze `last` endete (`status.endIdx`: Stop, Rest am Einstieg, TP2 bzw. großes Ziel; 1202-A3.1). `open` und `tp1`
 * haben kein Ende (der Rest ist offen), ebenso TP2 mit großem AB=CD-Ziel. Ein Ende in der letzten Kerze zählt nicht: es zeigt sich einmal (1120-A42.1).
 */
export const finishedBefore = (c: Candidate, last: number): boolean => {
  const endIdx = c.trade?.status?.endIdx;
  return enteredTrade(c) && endIdx !== undefined && endIdx < last;
};

/**
 * 1214-A2.2: Basis ohne Handel, deren direkter Einstieg am Tor scheiterte (CRV unter 1, wartet auf die Umkehrkerze), als Schlüssel wie `tradeKey`: Seite, Kerze des direkten
 * Einstiegs, Einstieg. Sonst `null` (auch ohne Einstiegspreis, `noRisk`).
 */
export const blockedKey = (c: Candidate, bars: Bars): string | null => {
  const t = c.trade;
  const b = t?.blocked;
  if (!t || !b || b.by === 'invalid' || b.idx === undefined || t.status !== undefined || t.entry == null || b.idx >= bars.length) return null;
  return `${c.side}|${bars[b.idx].time}|${t.entry}`;
};

/** Eingegangener Handel als Schlüssel: Seite, Einstiegskerze, Einstieg; der Preis trennt Basen mit einem Einstieg in derselben Kerze. Sonst `null`. */
export const tradeKey = (c: Candidate, bars: Bars): string | null => (enteredTrade(c) ? `${c.side}|${bars[c.trade!.entryIdx!].time}|${c.trade!.entry}` : null);

/** Punkte der Identität der Harmoniken und AB=CD */
export const XABC = ['X', 'A', 'B', 'C'] as const;

/**
 * Punkte eines Kandidaten (Kerze und Preis; fehlt einer: `-`): trennt Basen mit demselben Handel. `names`: die Punkte der Identität, ohne Punkte, die nach
 * dem Einstieg wandern (1203-P1, Messung „Open“: CDT `H2`); Standard X, A, B, C.
 */
export const pointsKey = (c: Candidate, names: readonly string[] = XABC): string =>
  names.map((k) => (c.points[k] ? `${c.points[k].time}@${c.points[k].price}` : '-')).join('|');

const store = new WeakMap<FormationContext, WeakMap<object, ShownKeys>>();

/**
 * Gezeigte Handel früherer Schlüsse über Kontexte hinweg (1204-A3.2): die Seite baut zu jeder neuen Kerze einen neuen Kontext, und die Regel B rechnete dann alle
 * früheren Schlüsse neu. Ein früherer Schluss `e` hängt nur von den Kerzen bis `e` (alle Zeiteinheiten, ohne Zonen) und den Einstellungen des Kontexts ab (`settingsKey`: Symbol,
 * Trend, Einstiegsregel und abweichende Formationsregeln, dazu die CRV-Sperre `crvGate`; die Suche liest keine anderen Einstellungen) (`tradeAtOf`; Indikatoren kausal ab der ersten Kerze, Trend als Präfix, `prefixTrend`). Je Reihe merkt sich darum `SeriesMemo` die Schlüsse,
 * die `tradeAtOf` ohne Zonen rechnete; ein neuer Kontext mit derselben Reihe bis vor eine Kerze übernimmt die Schlüsse davor, eine neue Kerze rechnet nur den Rest.
 * Nicht gemerkt: der Schluss der Suche selbst (mit Zonen, `recordShown` nach `shownAt`): ein neuer Kontext rechnet ihn ohne Zonen, wie ohne Merkzettel.
 */
interface SeriesMemo {
  /** Alle Einstellungen der Suche außer den Kerzen (`FormationContext.settingsKey`: Symbol, Trend, Einstiegsregel und jede weitere Option) */
  sig: string;
  /** Kerzen je Zeiteinheit (mit W1) des Kontexts, der den Merkzettel schrieb */
  series: Map<string, readonly FormationBar[]>;
  /** Schlüssel je Suche (`scope`), nur die ohne Zonen gerechneten */
  keys: WeakMap<object, ShownKeys>;
  /** Ablesungen am Einstieg (1210-A16.1, `entryMemoOf`): `…|${Schluss}` → Wert */
  entries: Map<string, unknown>;
}
/** Kontext ↔ Merkzettel: `own` schreibt der Kontext, aus `seed` übernimmt er die Schlüsse mit Schluss vor `limit`; `null`: abgeschirmt (`isolateShown`) */
interface MemoLink {
  own: SeriesMemo;
  seed: SeriesMemo | null;
  limit: number;
}
/** Zähler für Tests (Arbeit statt Zeit): `computed` = frühere Schlüsse, die `tradeAtOf` rechnete; `reused` = aus dem Merkzettel übernommene Schlüssel */
export const shownWork = { computed: 0, reused: 0 };
/** Höchstens so viele Reihen (Symbol, Einstellungen, Kerzen); die zuletzt geschriebene zuerst */
const MAX_SERIES = 8;
const memos: SeriesMemo[] = [];
const links = new WeakMap<FormationContext, MemoLink | null>();
/** Merkzettel des Kontexts je Schlüsselraum (`ShownKeys` des Kontexts → Schlüssel ohne Zonen, die er rechnete oder übernahm) */
const ownKeys = new WeakMap<ShownKeys, ShownKeys>();

/** Dauer einer Kerze; W1 wie `W1_SEC` (calendarBars.ts), hier ohne Import: die Regel-Dateien der Formationen (RULE_FILES) bleiben dieselben */
const durationOf = (tf: string): number => (tf === 'W1' ? 7 * DAY_SEC : TIMEFRAME_SEC[tf as ContextTimeframe]);
const sameBar = (a: FormationBar, b: FormationBar): boolean =>
  a === b || (a.time === b.time && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && !a.gapBefore === !b.gapBefore);

/**
 * Erster Schluss, ab dem die Ansichten zweier Reihen verschieden sein können: die Ansicht zu `e` hält die Kerzen mit Schluss bis `e`; an der ersten verschiedenen
 * Kerze (in einer der beiden Reihen) beginnt der Unterschied. Fehlt eine Zeiteinheit in nur einer Reihe, gibt es keinen gemeinsamen Schluss.
 */
function commonLimit(a: Map<string, readonly FormationBar[]>, b: Map<string, readonly FormationBar[]>): number {
  let limit = Infinity;
  for (const tf of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(tf);
    const y = b.get(tf);
    if (!x || !y) return -Infinity;
    const n = Math.min(x.length, y.length);
    let i = 0;
    while (i < n && sameBar(x[i], y[i])) i++;
    const dur = durationOf(tf);
    if (i < x.length) limit = Math.min(limit, x[i].time + dur);
    if (i < y.length) limit = Math.min(limit, y[i].time + dur);
  }
  return limit;
}

/** Merkzettel des Kontexts: beim ersten Gebrauch angelegt (ein abgeschirmter Kontext hat keinen) */
function linkOf(ctx: FormationContext): MemoLink | null {
  if (links.has(ctx)) return links.get(ctx)!;
  const series = new Map<string, readonly FormationBar[]>();
  // M5 gehört dazu: CDT-13 einer M15-Formation liest es, also auch die gemerkte Ablesung am Einstieg
  for (const tf of [...CONTEXT_TIMEFRAMES, 'W1', LOWER_ONLY_TF] as const) {
    const view = ctx.series(tf);
    if (view) series.set(tf, view.bars);
  }
  // Die CRV-Sperre (`crvGate`, nur Tests schalten sie aus) ändert die gezeigten Handel: Ablesungen ohne Sperre gehören nicht zu Kontexten mit Sperre
  const sig = crvGate.on ? ctx.settingsKey : `${ctx.settingsKey}|crvGate:off`;
  let seed: SeriesMemo | null = null;
  let limit = -Infinity;
  for (const m of memos) {
    if (m.sig !== sig) continue;
    const l = commonLimit(m.series, series);
    if (l > limit) [seed, limit] = [m, l];
  }
  const entries = new Map<string, unknown>(seed ? [...seed.entries].filter(([id]) => lastCloseOf(id) < limit) : []);
  const link: MemoLink = { own: { sig, series, keys: new WeakMap(), entries }, seed, limit };
  memos.unshift(link.own);
  if (memos.length > MAX_SERIES) memos.length = MAX_SERIES;
  links.set(ctx, link);
  return link;
}

/** Schlusszeit eines Schlüssels `${tf}|${Schluss}` */
const closeOf = (id: string): number => Number(id.slice(id.indexOf('|') + 1));
/** Schlusszeit einer Ablesung am Einstieg: das letzte Feld ihres Schlüssels */
const lastCloseOf = (id: string): number => Number(id.slice(id.lastIndexOf('|') + 1));
/** Höchstens so viele Ablesungen je Reihe; die älteste fällt zuerst */
export const MAX_ENTRIES = 400;

/**
 * Merkzettel für Ablesungen am Einstieg (1210-A16.1): was die Suche zum Schluss `at` ergab, hängt wie die gezeigten Schlüssel nur an den Kerzen bis `at` und den
 * Einstellungen. Ein neuer Kontext derselben Reihe übernimmt die Einträge mit Schluss vor der ersten abweichenden Kerze (`commonLimit`), ein anderes Symbol, andere
 * Einstellungen oder andere Kerzen (auch ein verschobener Anfang des Fensters) rechnen neu. `id` endet auf `|${at}`. Ein abgeschirmter Kontext (`isolateShown`,
 * der Formationsverlauf) merkt nichts.
 */
export function entryMemoOf(ctx: FormationContext): Pick<Map<string, unknown>, 'get' | 'set' | 'has'> {
  const own = linkOf(ctx)?.own.entries;
  if (!own) return new Map<string, unknown>();
  return {
    get: (id) => own.get(id),
    has: (id) => own.has(id),
    set(id, value) {
      own.set(id, value);
      if (own.size > MAX_ENTRIES) own.delete(own.keys().next().value!);
      return own;
    },
  };
}

/**
 * Schirmt einen Kontext vom Merkzettel ab (vor seiner ersten Suche): er übernimmt und schreibt keine Schlüssel. Für den Formationsverlauf (`history.ts`): sein
 * Handelsbuch notiert jede Messung der Suchen, auch der früheren Schlüsse, und übernommene Schlüssel rechnet niemand.
 */
export function isolateShown(ctx: FormationContext): void {
  if (!links.has(ctx)) links.set(ctx, null);
}

/** Kontext vom Merkzettel abgeschirmt (`isolateShown`): sein Handelsbuch liest der Formationsverlauf, also notiert jede Suche gleich (1205-A2.5) */
export function isolatedShown(ctx: FormationContext): boolean {
  return links.has(ctx) && links.get(ctx) === null;
}

/** Leert den Merkzettel aller Reihen (Messung und Tests: Lauf ohne übernommene Schlüssel) */
export function clearShownMemo(): void {
  memos.length = 0;
}

/** Schlüssel je Kontext und Suche (`scope`, z. B. die Prüffunktion): hängen nur von den Kerzen bis zur Zeit ab */
export function shownKeysOf(ctx: FormationContext, scope: object): ShownKeys {
  let byScope = store.get(ctx);
  if (!byScope) store.set(ctx, (byScope = new WeakMap()));
  let keys = byScope.get(scope);
  if (!keys) {
    byScope.set(scope, (keys = new Map()));
    const link = linkOf(ctx);
    if (link) {
      const own: ShownKeys = new Map();
      const old = link.seed?.keys.get(scope);
      if (old) {
        for (const [id, shown] of old) {
          if (closeOf(id) >= link.limit) continue;
          keys.set(id, shown);
          own.set(id, shown);
          shownWork.reused++;
        }
      }
      link.own.keys.set(scope, own);
      ownKeys.set(keys, own);
    }
  }
  return keys;
}

/** Merkt den gezeigten Handel zum Schluss der letzten Kerze; `verdict` überschreibt das Urteil des Kandidaten (`null`: nicht gerechnet) */
export function recordShown(keys: ShownKeys, tf: ContextTimeframe, bars: Bars, shown: Candidate | null, verdict?: Verdict | null, names: readonly string[] = XABC): void {
  if (bars.length === 0) return;
  const id = `${tf}|${bars[bars.length - 1].time + TIMEFRAME_SEC[tf]}`;
  keys.set(id, shown ? { key: tradeKey(shown, bars), points: pointsKey(shown, names), verdict: verdict === undefined ? shown.verdict : verdict, blocked: blockedKey(shown, bars) } : NONE);
}

/**
 * Handel und Punkte, die die Suche zum Schluss `at` zeigte. `shownAt(env, tf, at)` ist die Suche selbst und ruft `recordShown`; ein früherer Schluss wird einmal
 * je Kontext aus den Kerzen bis dahin gerechnet, ohne Zonen (`buildEnvWithoutZones`, 1122-A41.1): welcher Handel gezeigt ist, liest keine Zone
 * (Harmoniken: Form-Bedingungen, Punkt-Ausschlüsse, Variante, Einstieg, Stand; AB=CD: Einstieg, Stop und Stand nach Level 1).
 * AB=CD liest seit 1126-A20.2.1.2 doch Zonen (Einstiegsregel: ABCD-10, ABCD-22, ABCD-20); die Regel baut die Umgebung mit Zonen selbst (`entryRuleOf`), die Suche hier bleibt zonenfrei.
 */
export function tradeAtOf(
  ctx: FormationContext,
  keys: ShownKeys,
  shownAt: (env: Env, tf: ContextTimeframe, at: number) => unknown,
): (tf: ContextTimeframe, at: number) => Shown {
  const own = ownKeys.get(keys);
  return (tf, at) => {
    const id = `${tf}|${at}`;
    if (!keys.has(id)) {
      shownWork.computed++;
      const e = buildEnvWithoutZones(ctx, at, tf);
      if (e) shownAt(e, tf, at);
      if (!keys.has(id)) keys.set(id, NONE);
      // ohne Zonen gerechnet: gilt für jeden Kontext mit denselben Kerzen bis `at` (Merkzettel der Reihe, 1204-A3.2)
      own?.set(id, keys.get(id)!);
    }
    return keys.get(id)!;
  };
}

/** Eingegangener Handel, der zum Schluss seiner Einstiegskerze nicht gezeigt war (Regel B); Einstieg in der letzten Kerze: nicht verborgen */
export function hiddenOf(tf: ContextTimeframe, bars: Bars, tradeAt: (tf: ContextTimeframe, at: number) => Shown): (c: Candidate) => boolean {
  const last = bars.length - 1;
  const dur = TIMEFRAME_SEC[tf];
  return (c) => enteredTrade(c) && c.trade!.entryIdx! < last && tradeAt(tf, bars[c.trade!.entryIdx!].time + dur).key !== tradeKey(c, bars);
}

/** Eingegangener Handel mit den Punkten, die zum Schluss seiner Einstiegskerze gezeigt waren */
export function frozenOf(tf: ContextTimeframe, bars: Bars, tradeAt: (tf: ContextTimeframe, at: number) => Shown, names: readonly string[] = XABC): (c: Candidate) => boolean {
  const dur = TIMEFRAME_SEC[tf];
  return (c) => enteredTrade(c) && tradeAt(tf, bars[c.trade!.entryIdx!].time + dur).points === pointsKey(c, names);
}

/** Beginn des Verlaufsfensters der Zeiteinheit zur Zeit `at` (`HISTORY_DAYS`) */
export const historyStart = (tf: ContextTimeframe, at: number): number => at - HISTORY_DAYS[tf] * DAY_SEC;

/** Einstieg eines eingegangenen Handels im Verlaufsfenster (1122-A1.4 a: das Fenster gilt ab dem Einstieg, nicht ab einem Wendepunkt) */
export const entryInHistory = (tf: ContextTimeframe, bars: Bars, c: Candidate, at: number): boolean =>
  enteredTrade(c) && bars[c.trade!.entryIdx!].time >= historyStart(tf, at);

/**
 * Handelsbuch der eingegangenen Handel (Formationsverlauf, 1202-A3): jede Suche notiert jeden eingegangenen Handel, den sie misst (Basis, Tripel), mit
 * Zeiteinheit, Einstiegs- und Endkerze. Ein Handel ist Formation, Zeiteinheit, Handels-Schlüssel und Punkte; es bleibt die jüngste Messung. Die Suche liest
 * den Handelsbuch nicht: ihr Ergebnis bleibt gleich. `history.ts` liest daraus, welche Einstiegsschlüsse zu prüfen sind.
 */
export interface LedgerTrade {
  tf: ContextTimeframe;
  /** Kandidat der jüngsten Messung */
  candidate: Candidate;
  /** `tradeKey` */
  key: string;
  /** `pointsKey` */
  points: string;
  /** Öffnungszeit der Einstiegskerze */
  entryTime: number;
  /** Öffnungszeit der Endkerze; `null`, solange der Handel zur Messung lief */
  endTime: number | null;
  /** Öffnungszeit der letzten Kerze der Messung */
  measuredTo: number;
}

/** Handelsbuch einer Formation in einem Kontext: Handel und die Suche früherer Schlüsse (`tradeAt`) des letzten Laufs */
export interface TradeLedger {
  /** Handel je `tf|Schlüssel|Punkte`; das Lesen notiert zuerst die zurückgestellten Messungen (`deferNotes`) */
  readonly trades: Map<string, LedgerTrade>;
  tradeAt: ((tf: ContextTimeframe, at: number) => Shown) | null;
}

/** Zurückgestellte Messung (`deferNotes`): Kandidaten einer Suche mit ihren Kerzen */
export interface DeferredNote {
  tf: ContextTimeframe;
  bars: Bars;
  list: readonly Candidate[];
  names: readonly string[];
}

/** Zurückgestellte Nachmessung (`deferMeasured`): liefert beim Lesen die Messungen einer früheren Suche, in ihrer Reihenfolge */
interface DeferredRerun {
  rerun: () => DeferredNote[];
}

/** Zurückgestellte Messungen eines Handelsbuchs; `read`: jemand hat den Handelsbuch gelesen, ab dann wird sofort notiert; `held`: Einträge mit Listen (`MAX_DEFERRED`) */
interface Deferred {
  pending: (DeferredNote | DeferredRerun)[];
  held: number;
  read: boolean;
  flush: () => void;
}

const ledgers = new WeakMap<FormationContext, Map<string, TradeLedger>>();
const deferred = new WeakMap<TradeLedger, Deferred>();

/** Handelsbuch je Kontext und Formation (`scope` = Code der Formation, z. B. `GAR`) */
export function tradeLedgerOf(ctx: FormationContext, scope: string): TradeLedger {
  let byForm = ledgers.get(ctx);
  if (!byForm) ledgers.set(ctx, (byForm = new Map()));
  let ledger = byForm.get(scope);
  if (!ledger) {
    const trades = new Map<string, LedgerTrade>();
    const state: Deferred = {
      pending: [],
      held: 0,
      read: false,
      // in der Reihenfolge der Messungen, wie `noteTrade` sie einzeln notiert hätte
      flush: () => {
        const { pending } = state;
        for (let i = 0; i < pending.length; i++) {
          const entry = pending[i];
          for (const note of 'rerun' in entry ? entry.rerun() : [entry]) for (const c of note.list) noteInto(trades, note.tf, note.bars, c, note.names);
        }
        pending.length = 0;
        state.held = 0;
      },
    };
    ledger = {
      get trades() {
        state.flush();
        state.read = true;
        return trades;
      },
      tradeAt: null,
    };
    deferred.set(ledger, state);
    byForm.set(scope, ledger);
  }
  return ledger;
}

/** Notiert einen gemessenen Kandidaten, wenn er einen eingegangenen Handel trägt; eine ältere Messung ersetzt keine jüngere */
export function noteTrade(ledger: TradeLedger, tf: ContextTimeframe, bars: Bars, c: Candidate, names: readonly string[] = XABC): void {
  noteInto(ledger.trades, tf, bars, c, names);
}

/**
 * Wie `noteTrade` für jeden Kandidaten von `list`, aber erst, wenn jemand den Handelsbuch liest (1204-A2.5): die Suche liest ihn nie, nur der Formationsverlauf
 * (`history.ts`). Die Regel B ruft die Suche zu jedem früheren Einstiegsschluss auf; ohne Aufschub kostete jede Suche Schlüssel für alle früheren Basen, auch auf der
 * Seite, die den Handelsbuch nie liest. Das Ergebnis ist dasselbe: die Messungen werden in derselben Reihenfolge notiert, vor jeder späteren `noteTrade`.
 * Nach dem ersten Lesen wird sofort notiert: `history.ts` geht den Handelsbuch mit einem lebenden Iterator durch und rechnet dabei frühere Schlüsse nach (`tradeAt`);
 * deren neue Handel muss die Schleife wie vorher noch sehen.
 */
export function deferNotes(ledger: TradeLedger, tf: ContextTimeframe, bars: Bars, list: readonly Candidate[], names: readonly string[] = XABC): void {
  if (list.length === 0) return;
  const state = deferred.get(ledger)!;
  if (state.read) {
    for (const c of list) noteTrade(ledger, tf, bars, c, names);
    return;
  }
  state.pending.push({ tf, bars, list, names });
  // Obergrenze: dann notieren wie vorher (dieselbe Reihenfolge, dasselbe Ergebnis); die Listen halten ihre Kerzen und Umgebungen fest
  if (++state.held >= MAX_DEFERRED) state.flush();
}

/**
 * Messung einer Suche für den Handelsbuch (1205-A2.5): die heutigen Kandidaten und alle früheren (`earlier`: die volle Liste, erst hier gebaut). Wie `deferNotes` für beide
 * Listen; mit `rerun` (frühere Suche eines Kontexts, dessen Handelsbuch noch niemand las) statt der Listen nur die Nachmessung: die volle Liste baut die Suche dann nur für
 * Hayalet, und die Seite, die den Handelsbuch nie liest, misst die beendeten früheren Basen nicht. Die Nachmessung hält keine Kerzen und Umgebungen fest (keine Obergrenze).
 */
export function deferMeasured(
  ledger: TradeLedger,
  tf: ContextTimeframe,
  bars: Bars,
  recent: readonly Candidate[],
  earlier: () => readonly Candidate[],
  rerun: (() => DeferredNote[]) | null,
  names: readonly string[] = XABC,
): void {
  const state = deferred.get(ledger)!;
  if (rerun === null || state.read) {
    deferNotes(ledger, tf, bars, recent, names);
    deferNotes(ledger, tf, bars, earlier(), names);
    return;
  }
  state.pending.push({ rerun });
}

/** Höchstens so viele zurückgestellte Messungen je Handelsbuch (eine Formation einer Seite hat etwa 70 Suchen) */
const MAX_DEFERRED = 256;

/** Kennung eines notierten Kandidaten (`noteInto`), je Kandidat-Objekt einmal gebaut */
interface NoteId {
  tf: ContextTimeframe;
  names: readonly string[];
  key: string;
  points: string;
  id: string;
  entryTime: number;
  endTime: number | null;
}
/**
 * Die Kennung hängt nur von Feldern ab, die nach dem Bau eines Kandidaten niemand mehr ändert (Seite, Einstieg, Einstiegskerze, Endkerze des Stands, Punkte) und von den Kerzen derselben Reihe
 * (jede Messung eines Kontexts sieht einen vorderen Teil derselben Reihe, die Einstiegs- und Endkerze liegen darin). Eine Formation misst denselben Kandidaten oft wieder (frühere Basen mit
 * beendetem Handel, jede Suche der Regel B); die Zeichenketten baute `noteInto` dann jedes Mal neu. Gilt nur für dieselbe Zeiteinheit und dieselben Punktnamen, sonst neu gebaut.
 */
const noteIds = new WeakMap<Candidate, NoteId>();
/** Nur für Tests: jede gemerkte Kennung neu bauen und vergleichen (wirft bei einem Unterschied) */
export const noteIdCheck = { on: false };

function noteIdOf(tf: ContextTimeframe, bars: Bars, c: Candidate, names: readonly string[]): NoteId {
  const known = noteIds.get(c);
  if (known && known.tf === tf && known.names === names) {
    if (noteIdCheck.on) {
      const fresh = buildNoteId(tf, bars, c, names);
      if (fresh.id !== known.id || fresh.entryTime !== known.entryTime || fresh.endTime !== known.endTime) throw new Error(`noteInto: gemerkte Kennung ${known.id} ≠ ${fresh.id}`);
    }
    return known;
  }
  const built = buildNoteId(tf, bars, c, names);
  noteIds.set(c, built);
  return built;
}

function buildNoteId(tf: ContextTimeframe, bars: Bars, c: Candidate, names: readonly string[]): NoteId {
  const key = tradeKey(c, bars)!;
  const points = pointsKey(c, names);
  const endIdx = c.trade!.status!.endIdx;
  return { tf, names, key, points, id: `${tf}|${key}|${points}`, entryTime: bars[c.trade!.entryIdx!].time, endTime: endIdx === undefined ? null : bars[endIdx].time };
}

function noteInto(trades: Map<string, LedgerTrade>, tf: ContextTimeframe, bars: Bars, c: Candidate, names: readonly string[]): void {
  if (!enteredTrade(c) || bars.length === 0) return;
  const { key, points, id, entryTime, endTime } = noteIdOf(tf, bars, c, names);
  const measuredTo = bars[bars.length - 1].time;
  const known = trades.get(id);
  if (known && known.measuredTo >= measuredTo) return;
  trades.set(id, { tf, candidate: c, key, points, entryTime, endTime, measuredTo });
}
