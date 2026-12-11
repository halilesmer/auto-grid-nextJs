/**
 * Umgebung und Gründe G1 bis G11 (SIG-41). FIB-23 und SIG-40/41 zählen dieselben Gründe; die Zählung steht deshalb hier.
 * Ein Grund ist wahr, falsch oder (null) nicht messbar; nur wahre Gründe werden gezählt, jeder höchstens einmal.
 */
import type { FormationContext, TimeframeView } from './context';
import { buildFib, breakoutOf, bandOf, levelPrice, type FibModel } from './fib';
import { analyzeFrz, type FrzAnalysis, type FrzOptions } from './frzChecks';
import type { Rect } from './frz';
import type { FormationRules } from './rules';
import { CONTEXT_TIMEFRAMES, FIB_PARAMS, LOWER_ONLY_TF, type CandleTimeframe, type ContextTimeframe, type TrendTimeframe } from './params';
import { divergenceOf, engulfAt, engulfZones, rsiExtreme, zoneSideOf } from './sig';
import type { TrendDir, TrendModel } from './trd';
import { formationTrend, seriesTape, withTrendDirMemo } from './trdFormation';
import type { FormationBar, Side } from './types';

export interface Env {
  t: number;
  tf: ContextTimeframe;
  views: Map<TrendTimeframe, TimeframeView>;
  trends: Map<TrendTimeframe, TrendModel>;
  fibs: Map<ContextTimeframe, FibModel>;
  frz: FrzAnalysis;
  /** Einstellbare Formationsregeln (1208-A8) des Kontexts */
  rules: Readonly<FormationRules>;
  /** Nur in einer Umgebung ohne Zonen (`buildEnvWithoutZones`): rechnet dieselbe Umgebung mit Zonen, für die Regel, die eine Zone liest (SIG-38-Ausnahme GAR-10, 1209-E-6) */
  withZones?: () => Env | null;
  /** Kontext der Umgebung: für Rechnungen, die frühere Schlüsse brauchen (Einstieg über die Umkehrkerze) */
  ctx?: FormationContext;
}

/** Fibonacci-Ziele für FRZ-24: Ränder der Korrekturzone (0.382 und 0.618, FIB-10) und Ausdehnungen (FIB-18) aller Impulse des laufenden Trends jeder geladenen Zeiteinheit (wie CDT-10) */
export function fibTargetsOf(fibs: ReadonlyMap<ContextTimeframe, FibModel>): number[] {
  const out: number[] = [];
  for (const model of fibs.values()) {
    for (const leg of model.legs) {
      for (const level of [FIB_PARAMS.retrace[0], FIB_PARAMS.retrace[2], ...FIB_PARAMS.extensions.map((e) => -e)]) out.push(levelPrice(leg, level));
    }
  }
  return out;
}

/** Bereich von `shareEnv`: die schon gebauten Umgebungen eines Kontexts, je Zeitpunkt und Zeiteinheit */
let shared: { ctx: FormationContext; envs: Map<string, Env | null> } | null = null;

/**
 * Führt `fn` so aus, dass `buildEnv` für diesen Kontext je Zeitpunkt und Zeiteinheit nur einmal rechnet (Befund 49):
 * die Suche ruft elf Analyzer, jeder baute sonst Trends, Fibs und Zonen neu. Gilt nur ohne `frzOptions`.
 * Im selben Bereich rechnet auch die Trendrichtung bis zu einer früheren Kerze (`formationTrendDir`) je Ansicht und Kerze nur einmal.
 * Ein geteiltes Env darf niemand verändern. Ein innerer Bereich für denselben Kontext nutzt den äußeren weiter.
 * Nur für synchrones `fn`: nach dem ersten `await` ist der Bereich schon zu (Ergebnis gleich, aber ohne Teilung).
 */
export function shareEnv<T>(ctx: FormationContext, fn: () => T): T {
  if (shared?.ctx === ctx) return fn();
  const outer = shared;
  shared = { ctx, envs: new Map() };
  try {
    return withTrendDirMemo(fn);
  } finally {
    shared = outer;
  }
}

/** Umgebung zum Zeitpunkt t; null, wenn die Zeiteinheit nicht geladen ist */
export function buildEnv(ctx: FormationContext, t: number, tf: ContextTimeframe, frzOptions: FrzOptions = {}): Env | null {
  const scope = shared?.ctx === ctx && Object.keys(frzOptions).length === 0 ? shared : null;
  if (!scope) return computeEnv(ctx, t, tf, frzOptions);
  const key = `${t}|${tf}`;
  if (!scope.envs.has(key)) scope.envs.set(key, computeEnv(ctx, t, tf, frzOptions));
  return scope.envs.get(key) ?? null;
}

/**
 * Umgebung zum Zeitpunkt t ohne Fraktal- und Engulf-Zonen (`frz` leer): Trends, Fibs und Ansichten wie bei `buildEnv`. Nur für Rechnungen, deren
 * Ergebnis keine Zone liest; die Zonen sind der größte Teil der Kosten einer Umgebung (1122-A41.1). Ohne Zonen hängt die Umgebung nicht von der
 * Einstiegs-Zeiteinheit ab: im Bereich von `shareEnv` einmal je Zeitpunkt gerechnet.
 */
export function buildEnvWithoutZones(ctx: FormationContext, t: number, tf: ContextTimeframe): Env | null {
  if (!ctx.timeframes().includes(tf)) return null;
  const scope = shared?.ctx === ctx ? shared : null;
  const key = `${t}|ohne Zonen`;
  let env = scope?.envs.get(key);
  if (env === undefined) {
    env = computeEnv(ctx, t, tf, {}, false);
    if (env) env.withZones = () => buildEnv(ctx, t, tf);
    scope?.envs.set(key, env);
  }
  return env && (env.tf === tf ? env : { ...env, tf, withZones: () => buildEnv(ctx, t, tf) });
}

/**
 * Map mit festen Schlüsseln, deren Werte erst beim ersten Lesen gerechnet werden (danach gemerkt). Für die Umgebung ohne Zonen: ein Trend, den
 * niemand liest (oft der lange M15-Trend bei einem H4- oder H1-Einstieg), kostet nichts. Ergebnis gleich wie bei sofortiger Rechnung.
 */
class LazyMap<K, V> extends Map<K, V> {
  private readonly pending: Map<K, () => V>;
  /** Schlüssel in der Reihenfolge des Baus: so liest die Map sich in derselben Reihenfolge wie eine sofort gefüllte, auch wenn einzelne Werte früher gelesen wurden */
  private readonly order: K[];
  constructor(pending: Map<K, () => V>) {
    super();
    this.pending = pending;
    this.order = [...pending.keys()];
  }
  private load(key: K): void {
    const make = this.pending.get(key);
    if (!make) return;
    this.pending.delete(key);
    super.set(key, make());
  }
  private loadAll(): void {
    if (this.pending.size === 0) return;
    for (const key of [...this.pending.keys()]) this.load(key);
    const entries: [K, V][] = [];
    for (const key of this.order) if (super.has(key)) entries.push([key, super.get(key)!]);
    super.clear();
    for (const [key, value] of entries) super.set(key, value);
  }
  override get(key: K): V | undefined {
    this.load(key);
    return super.get(key);
  }
  override has(key: K): boolean {
    return this.pending.has(key) || super.has(key);
  }
  override get size(): number {
    return this.pending.size + super.size;
  }
  override keys(): MapIterator<K> {
    this.loadAll();
    return super.keys();
  }
  override values(): MapIterator<V> {
    this.loadAll();
    return super.values();
  }
  override entries(): MapIterator<[K, V]> {
    this.loadAll();
    return super.entries();
  }
  override [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
  override forEach(fn: (value: V, key: K, map: Map<K, V>) => void, thisArg?: unknown): void {
    this.loadAll();
    super.forEach(fn, thisArg);
  }
}

/**
 * Trendzug je Kontext, Zeiteinheit und Kerzenzahl nur einmal gebaut: die Ansicht ist die Vorderseite derselben Reihe (`FormationContext.view`),
 * also gleicht dieselbe Kerzenzahl demselben Trend. Die Suchen früherer Schlüsse und die Umgebungen am Einstieg fragen ihn oft wieder an.
 * Ein Trendmodell ist nach dem Bau unveränderlich (wie das geteilte Env).
 */
const trendStore = new WeakMap<FormationContext, Map<string, TrendModel>>();
function trendOf(ctx: FormationContext, tf: TrendTimeframe, view: TimeframeView): TrendModel {
  let byKey = trendStore.get(ctx);
  if (!byKey) trendStore.set(ctx, (byKey = new Map()));
  const key = `${tf}|${view.bars.length}`;
  let trend = byKey.get(key);
  if (!trend) byKey.set(key, (trend = prefixTrend(ctx, tf, view) ?? formationTrend(view)));
  return trend;
}

/**
 * Trend über den vorderen Teil der ganzen Reihe aus dem Lauf mit Bildern der Reihe (`seriesTape`, 1205-A2): gleich `formationTrend(view)`. Vorher hielt ein Kontext
 * bis zu vier angehaltene Läufe; eine Kerzenzahl vor allen Läufen öffnete einen neuen Lauf ab Kerze 0, und die Regel B fragt die Einstiegsschlüsse rückwärts an
 * (M15-Seite: etwa 130 neue Läufe je Suche). null, wenn die Ansicht nicht der vordere Teil der Reihe des Kontexts ist.
 */
function prefixTrend(ctx: FormationContext, tf: TrendTimeframe, view: TimeframeView): TrendModel | null {
  const full = ctx.series(tf);
  const n = view.bars.length;
  if (!full || n === 0 || n > full.bars.length || view.bars[n - 1] !== full.bars[n - 1] || view.trend !== full.trend) return null;
  return seriesTape(full).snapshot(n, view.bars, view.wave);
}

function computeEnv(ctx: FormationContext, t: number, tf: ContextTimeframe, frzOptions: FrzOptions, zones = true): Env | null {
  if (!ctx.timeframes().includes(tf)) return null;
  const makeView = new Map<TrendTimeframe, () => TimeframeView>();
  const makeTrend = new Map<TrendTimeframe, () => TrendModel>();
  const makeFib = new Map<ContextTimeframe, () => FibModel>();
  // geladene Zeiteinheiten (`view` ist dann nie null); W1 (aus D1 gebildet) liefert nur Trend, RSI und Divergenz, M5 nur die tiefere Zeiteinheit von M15
  // (1208-A6.3.3): keine Fib, keine Zonen
  const extra: TrendTimeframe[] = (['W1', LOWER_ONLY_TF] as const).filter((x) => ctx.series(x));
  const loaded: TrendTimeframe[] = [...ctx.timeframes(), ...extra];
  for (const x of loaded) makeView.set(x, () => ctx.view(x, t)!);
  // mit Zonen sofort gerechnet (die Zonen lesen alle Fibs); ohne Zonen erst beim ersten Lesen, auch die Ansichten (eine Suche der Regel B liest selten alle Zeiteinheiten).
  // M5 immer erst beim ersten Lesen: nur Regeln einer M15-Formation lesen sie, und ihre Reihe ist die längste
  const eager = (x: TrendTimeframe) => zones && x !== LOWER_ONLY_TF;
  const views: Map<TrendTimeframe, TimeframeView> = new LazyMap(makeView);
  for (const x of loaded) if (eager(x)) views.get(x);
  for (const x of loaded) makeTrend.set(x, () => trendOf(ctx, x, views.get(x)!));
  const trends: Map<TrendTimeframe, TrendModel> = new LazyMap(makeTrend);
  for (const x of loaded) if (eager(x)) trends.get(x);
  for (const x of ctx.timeframes()) if (views.has(x)) makeFib.set(x, () => buildFib(trends.get(x)!));
  const fibs: Map<ContextTimeframe, FibModel> = zones ? new Map([...makeFib].map(([x, make]) => [x, make()])) : new LazyMap(makeFib);
  const frz = zones ? analyzeFrz(ctx, t, { entryTf: tf, fibTargets: fibTargetsOf(fibs), ...frzOptions }) : { zones: [], reversed: [] };
  return { t, tf, views, trends, fibs, frz, rules: ctx.rules, ctx };
}

/** Umgebung für eine andere Einstiegs-Zeiteinheit: nur M15-Zonen hängen davon ab (FRZ-27), sonst wird die Rechnung geteilt */
export function envFor(base: Env, ctx: FormationContext, t: number, tf: ContextTimeframe): Env {
  if (tf === base.tf) return base;
  if (tf === 'M15') return buildEnv(ctx, t, tf) ?? { ...base, tf };
  return { ...base, tf };
}

export const neighborTf = (env: Env, tf: ContextTimeframe, step: -1 | 1): ContextTimeframe | undefined => {
  const next = CONTEXT_TIMEFRAMES[CONTEXT_TIMEFRAMES.indexOf(tf) + step];
  return next && env.views.has(next) ? next : undefined;
};

/**
 * Nächsttiefere geladene Zeiteinheit für Regeln, die Kerzen oder den Trend der tieferen Zeiteinheit lesen (Umkehrkerze, Engulf, Trendrichtung): wie
 * `neighborTf(env, tf, 1)`, unter M15 aber M5 (1208-A6.3.3, Halil: B; Regelbuch „Formations-ZE oder tiefer“, Halil 2026-11-19: eine ZE tiefer). Nicht für
 * Fib und Zonen: M5 hat keine, dafür bleibt `neighborTf`.
 */
export const lowerTfOf = (env: Env, tf: ContextTimeframe): CandleTimeframe | undefined => {
  if (tf !== CONTEXT_TIMEFRAMES[CONTEXT_TIMEFRAMES.length - 1]) return neighborTf(env, tf, 1);
  return env.views.has(LOWER_ONLY_TF) ? LOWER_ONLY_TF : undefined;
};

/** Höhere Zeiteinheit für den Trend: wie `neighborTf`, über D1 aber W1 (aus D1 gebildet), wenn geladen. Nur für Regeln, die W1 ausdrücklich lesen (CYP-02); GAR-19 liest `env.trends.get('W1')` selbst. */
export const higherTrendTf = (env: Env, tf: ContextTimeframe): TrendTimeframe | undefined => {
  if (tf !== CONTEXT_TIMEFRAMES[0]) return neighborTf(env, tf, -1);
  return env.views.has('W1') ? 'W1' : undefined;
};

export const lastBarOf = (env: Env, tf: ContextTimeframe = env.tf): FormationBar | undefined => {
  const bars = env.views.get(tf)?.bars;
  return bars && bars.length > 0 ? bars[bars.length - 1] : undefined;
};

export const dirSide = (dir: TrendDir): Side => (dir === 'up' ? 'buy' : 'sell');

/** Docht der Kerze liegt im Rechteck */
export const touches = (rect: Rect, bar: FormationBar): boolean => bar.high >= rect.bottom && bar.low <= rect.top;

export interface Reason {
  id: string;
  /** null: nicht messbar */
  met: boolean | null;
}

export interface ReasonOptions {
  /** G9: Der Ort ist ein Formationspunkt (kommt von der Formation selbst) */
  formationPoint?: boolean;
}

const orNull = (list: (boolean | null)[]): boolean | null => {
  if (list.some((x) => x === true)) return true;
  return list.some((x) => x === null) ? null : false;
};

/** Gründe G1 bis G11 für einen Trade der Seite `side` an der letzten geschlossenen Kerze der Zeiteinheit */
export function computeReasons(env: Env, side: Side, options: ReasonOptions = {}): Reason[] {
  const view = env.views.get(env.tf);
  const bar = lastBarOf(env);
  if (!view || !bar) return [];
  const last = view.bars.length - 1;
  const zoneSide = zoneSideOf(side);
  const higherTfs = CONTEXT_TIMEFRAMES.filter((x) => CONTEXT_TIMEFRAMES.indexOf(x) < CONTEXT_TIMEFRAMES.indexOf(env.tf) && env.views.has(x));
  const lowerTf = lowerTfOf(env, env.tf);
  const trend = env.trends.get(env.tf)!;
  const fib = env.fibs.get(env.tf)!;
  const out: Reason[] = [];
  const add = (id: string, met: boolean | null) => out.push({ id, met });

  const higher = neighborTf(env, env.tf, -1);
  const higherDir = higher ? env.trends.get(higher)?.dir : null;
  add('G1', higherDir ? dirSide(higherDir) === side : null);

  const zonesAt = (tfs: ContextTimeframe[]) =>
    [...env.frz.zones, ...env.frz.reversed].filter((z) => tfs.includes(z.tf) && z.side === zoneSide && touches(z.rect, bar));
  add('G2', zonesAt([env.tf]).length > 0);
  add('G3', engulfZones(view.bars, view.wide).some((z) => z.idx !== last && z.side === side && z.holds && touches(z.rect, bar)));

  const st = fib.state;
  if (!st) {
    add('G4', null);
    add('G5', null);
  } else {
    const withLeg = dirSide(st.leg.dir) === side;
    const reached = st.depth >= FIB_PARAMS.retrace[0] || touches(bandOf(st.leg), bar);
    add('G4', withLeg && reached && !st.ended);
    const b = breakoutOf(fib);
    add('G5', !withLeg && b !== null && b.reach >= FIB_PARAMS.extensions[0]);
  }

  add('G6', rsiExtreme(view.rsi[last], side));
  const div = divergenceOf(trend, zoneSide);
  add('G7', div ? div.tie : null);

  const own = engulfAt(view.bars, view.wide, last, side) !== null;
  const lowerView = lowerTf ? env.views.get(lowerTf) : undefined;
  const lower = lowerView && lowerView.bars.length > 0 ? engulfAt(lowerView.bars, lowerView.wide, lowerView.bars.length - 1, side) !== null : null;
  add('G8', orNull([own, lower]));

  add('G9', options.formationPoint ?? null);
  add('G10', higherTfs.length === 0 ? null : zonesAt(higherTfs).length > 0);
  add('G11', zonesAt([env.tf]).some((z) => z.tests >= 1));
  return out;
}

export const countReasons = (reasons: readonly Reason[], skip: readonly string[] = []): number =>
  reasons.filter((r) => r.met === true && !skip.includes(r.id)).length;
