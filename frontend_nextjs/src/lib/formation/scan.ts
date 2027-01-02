/**
 * Suche für die Modus Formation von /chart: alle elf Formationen auf allen vier Zeiteinheiten über einem Kontext.
 * Reine Funktion (kein React, kein Netzwerk). Ein Treffer ist ein Kandidat mit Punkten; ohne Punkte ist nichts gefunden.
 */
import { analyzeAbcd } from './abcdChecks';
import { analyzeBat } from './batChecks';
import { analyzeBut } from './butChecks';
import { analyzeCdt } from './cdtChecks';
import { analyzeCrb } from './crbChecks';
import { analyzeCyp } from './cypChecks';
import { analyze2618 } from './f2618Checks';
import { analyzeGar } from './garChecks';
import { analyzeLib } from './libChecks';
import { analyzeObo } from './oboChecks';
import { analyzeTdf } from './tdfChecks';
import type { FormationContext } from './context';
import { shareEnv } from './reasons';
import { CONTEXT_TIMEFRAMES, NEAR_MISS_MAX_MISSING, WATCH_MIN_REQUIRED_MET, type ContextTimeframe } from './params';
import { checkScore } from './score';
import type { Candidate, CheckState } from './types';
import { isRepeatedRow } from './tdfSubForm';

export const SCAN_FORMATIONS = ['ABCD', 'GAR', 'BAT', 'BUT', 'CRB', 'CYP', 'CDT', 'LIB', 'OBO', 'TDF', '2618'] as const;
export type ScanFormation = (typeof SCAN_FORMATIONS)[number];

/** Höhere Zeiteinheit für die Zone (Entwurf): H1→H4, H4→D1, D1→W1, M15→H1 */
export const UPPER_TIMEFRAME: Record<ContextTimeframe, string> = { D1: 'W1', H4: 'D1', H1: 'H4', M15: 'H1' };

/** Name des letzten Punktes einer Formation: fehlt er, ist die Formation im Aufbau (Libra: K = Berührung der Einstiegskante; Kopf-Schulter und Trendfortsetzung: B = Ausbruch; 2618: K = Berührung von 0.618) */
export const FINAL_POINT: Record<ScanFormation, string> = { ABCD: 'D', GAR: 'D', BAT: 'D', BUT: 'D', CRB: 'D', CYP: 'D', CDT: 'H2', LIB: 'K', OBO: 'B', TDF: 'B', '2618': 'K' };

/**
 * Vorletzter Punkt: ein Treffer im Aufbau zählt erst, wenn er da ist (FRM-18). Hat die Formation Unterformen mit eigenem vorletztem Punkt
 * (Trendfortsetzung), steht jeder in der Liste; ein Kandidat trägt nur die Punkte seiner Unterform, es genügt einer.
 * Libra und Kopf-Schulter setzen ihn auch vor dem fertigen Fraktal; dort zeigt der Zustand einer Bedingung (`unfinished`), dass er noch kein fertiges Fraktal ist.
 */
export const PENULTIMATE_POINT: Record<ScanFormation, { points: readonly string[]; unfinished?: { id: string; state: CheckState } }> = {
  ABCD: { points: ['C'] },
  GAR: { points: ['C'] },
  BAT: { points: ['C'] },
  BUT: { points: ['C'] },
  CRB: { points: ['C'] },
  CYP: { points: ['C'] },
  CDT: { points: ['N'] },
  LIB: { points: ['P3'], unfinished: { id: 'LIB-04', state: 'unmet' } },
  OBO: { points: ['RS'], unfinished: { id: 'OBO-02', state: 'unmeasurable' } },
  // Alle Punkte sind fertige Fraktale; Flagge C2, Dreieck H2, Schale LOW, Rechteck FLOOR
  TDF: { points: ['C2', 'H2', 'LOW', 'FLOOR'] },
  // I (Impulsende) wird auch vor dem fertigen Fraktal gesetzt; dann ist 2618-03 ☐
  '2618': { points: ['I'], unfinished: { id: '2618-03', state: 'unmet' } },
};

export interface ScanHit {
  form: ScanFormation;
  tf: ContextTimeframe;
  candidate: Candidate;
  /** AB=CD: der durch einen laufenden Handel verdeckte Kandidat (1122-A1.3; nur Messung im Verlaufsscan) */
  displaced?: Candidate;
}

type Analysis = { tf: ContextTimeframe; candidate: Candidate; displaced?: Candidate };
/** Ergebnis einer Formation im selben Suchlauf; jede wird höchstens einmal gerechnet */
type Results = (form: ScanFormation) => Analysis[];

const candidatesOf = (results: Results, ...forms: ScanFormation[]): Candidate[] => forms.flatMap((f) => results(f).map((a) => a.candidate));

/** Die Rechner je Formation; ausgeführt wird die Suche über `scanFormations`, der Export dient dem Test der Weitergabe von Ergebnissen */
export const ANALYZERS: Record<ScanFormation, (ctx: FormationContext, t: number, results: Results) => Analysis[]> = {
  ABCD: (ctx, t) => analyzeAbcd(ctx, t),
  GAR: analyzeGar,
  BAT: analyzeBat,
  BUT: analyzeBut,
  CRB: analyzeCrb,
  // Die Libra in der Cypher (CYP-10) bekommt Gartley und Bat aus diesem Suchlauf, statt sie neu zu rechnen
  CYP: (ctx, t, results) => analyzeCyp(ctx, t, candidatesOf(results, 'GAR', 'BAT')),
  CDT: analyzeCdt,
  OBO: analyzeObo,
  TDF: analyzeTdf,
  '2618': analyze2618,
  // Libra misst LIB-10 an Gartley/Bat und LIB-09 an der Cypher und nimmt deren Ergebnisse aus diesem Suchlauf, statt sie neu zu rechnen
  LIB: (ctx, t, results) => analyzeLib(ctx, t, { harmonics: candidatesOf(results, 'GAR', 'BAT'), cyphers: candidatesOf(results, 'CYP') }),
};

/**
 * Alle Formationen × geladene Zeiteinheiten zum Zeitpunkt t (MT5-Sekunden); nur Kandidaten mit Punkten.
 * `forms`: nur diese Formationen (Verlauf nach einer höheren Regelversion, 1206-A2.1); ihre Abhängigkeiten (ANALYZERS) rechnen mit, liefern aber keine Treffer.
 */
export function scanFormations(ctx: FormationContext, t: number, forms: readonly ScanFormation[] = SCAN_FORMATIONS): ScanHit[] {
  const hits: ScanHit[] = [];
  const found = new Map<ScanFormation, Analysis[]>();
  const results: Results = (form) => {
    const known = found.get(form);
    if (known) return known;
    const computed = ANALYZERS[form](ctx, t, results);
    found.set(form, computed);
    return computed;
  };
  // Alle Formationen rechnen auf derselben Umgebung je Zeiteinheit (Befund 49)
  shareEnv(ctx, () => {
    for (const form of SCAN_FORMATIONS) {
      if (!forms.includes(form)) continue;
      for (const { tf, candidate, displaced } of results(form)) {
        if (Object.keys(candidate.points).length > 0) hits.push({ form, tf, candidate: invalidAtEntry(candidate, form === 'ABCD' && !ctx.entryRule ? ABCD_ENTRY_RULE : undefined), ...(displaced ? { displaced } : {}) });
      }
    }
  });
  return hits;
}

/**
 * Regeln der AB=CD-Einstiegsregel (1126-A20.2.1.2: ABCD-10, ABCD-20, ABCD-22). Schaltet der Test sie aus (`ctx.entryRule = false`, nur mocked e2e), sperrt ihr Fehlen den Handel
 * nicht (`invalidAtEntry`): der Schalter zeigt den Handelsblock ohne die Regel.
 */
const ABCD_ENTRY_RULE: ReadonlySet<string> = new Set(['ABCD-10', 'ABCD-20', 'ABCD-22']);

/**
 * 1214-A2.5.1 = A (Halil 2026-12-15): ein Handel, dessen Formation am Einstieg ungültig war, ist kein Handel. Das Urteil friert mit dem Einstieg ein (1210-A16.1, Harmoniken
 * 1209-A36, AB=CD 1130-A1.1), also ist ein ungültiges Urteil mit Stand das der Einstiegskerze. Der Treffer trägt dann `trade.blocked` (`invalid`, die erste Regel, die nicht
 * hielt, `invalidBy[0]`): der Handelsblock zeigt Einstieg, Stop, Ziel und Verhältnis, aber keinen Stand, sondern „İşlem yok“; wie der Verlauf, der nur Handel mit gültigem Urteil
 * am Einstieg speichert (`historyTrades`, 1202-A3.17). Der Stand selbst bleibt am Treffer: Auswahl, Handelsbuch, Alarm und Zeichnung lesen ihn wie bisher.
 * Ein im Aufbau stehender Kandidat und ein später ungültiger (Urteil am Einstieg gültig) bleiben, wie sie sind.
 */
export function invalidAtEntry(c: Candidate, ignore?: ReadonlySet<string>): Candidate {
  const trade = c.trade;
  if (c.verdict !== 'invalid' || !trade?.status || trade.blocked) return c;
  const by = ignore ? (c.invalidBy ?? []).filter((id) => !ignore.has(id)) : c.invalidBy;
  if (ignore && by?.length === 0) return c;
  const rule = by?.[0];
  return { ...c, trade: { ...trade, blocked: { by: 'invalid', ...(rule ? { rule } : {}) } } };
}

/** Zählt für das Badge: gültig, oder im Aufbau mit fertigem vorletztem Punkt; ungültige zählen nicht */
export function countsAsHit({ form, candidate }: ScanHit): boolean {
  if (candidate.verdict === 'valid') return true;
  if (candidate.verdict === 'invalid') return false;
  const { points, unfinished } = PENULTIMATE_POINT[form];
  if (!points.some((point) => point in candidate.points)) return false;
  if (unfinished === undefined) return true;
  return !candidate.checks.some((c) => c.id === unfinished.id && c.state === unfinished.state);
}

/** Zustand eines Kandidaten in der Formationsreihe (1113-A4): gültig, im Aufbau (zählt), nah dran (≤ Schwelle fehlende Pflichtregeln, keine Ausschlussregel erfüllt) oder sonstige */
export type HitState = 'valid' | 'forming' | 'near' | 'other';

export function hitState(hit: ScanHit): HitState {
  if (hit.candidate.verdict === 'valid') return 'valid';
  if (countsAsHit(hit)) return 'forming';
  if (hit.candidate.verdict !== 'invalid') return 'other';
  const { requiredTotal, requiredMet } = checkScore(hit.candidate);
  if (requiredTotal - requiredMet > NEAR_MISS_MAX_MISSING) return 'other';
  if (hit.candidate.checks.some((c) => c.kind === 'exclusion' && !c.veto && c.state === 'met')) return 'other';
  return 'near';
}

const STATE_RANK: Record<HitState, number> = { valid: 3, forming: 2, near: 1, other: 0 };

/** Bester Zustand der Formation auf `tf` und der Kandidat dazu; ohne Kandidat `null` */
export function formState(hits: readonly ScanHit[], form: ScanFormation, tf: ContextTimeframe): { state: HitState; hit: ScanHit } | null {
  let best: { state: HitState; hit: ScanHit } | null = null;
  for (const hit of hits) {
    if (hit.form !== form || hit.tf !== tf) continue;
    const state = hitState(hit);
    if (!best || STATE_RANK[state] > STATE_RANK[best.state]) best = { state, hit };
  }
  return best;
}

/** Grund im Menü: erste ausgelöste Ausschlussregel, sonst erste fehlende Pflichtregel; leer, wenn keine zu nennen ist. Eine Veto-Zeile warnt nur und ist kein Grund */
export function reasonOf(hit: ScanHit): { kind: 'exclusion' | 'missing'; id: string } | null {
  const checks = hit.candidate.checks.filter((c) => !c.inactive && !c.veto && !isRepeatedRow(c, hit.candidate.checks));
  const ex = checks.find((c) => c.kind === 'exclusion' && c.state === 'met');
  if (ex) return { kind: 'exclusion', id: ex.id };
  const miss = checks.find((c) => c.kind === 'required' && c.state !== 'met');
  return miss ? { kind: 'missing', id: miss.id } : null;
}

export const hitsCount = (hits: readonly ScanHit[], by: { form?: ScanFormation; tf?: ContextTimeframe }): number =>
  hits.filter((h) => countsAsHit(h) && (by.form === undefined || h.form === by.form) && (by.tf === undefined || h.tf === by.tf)).length;

/**
 * Klick auf eine Formation: hat die aktuelle Zeiteinheit einen Treffer, bleibt sie; sonst die erste
 * Zeiteinheit (hoch → tief) mit Treffer; ohne Treffer bleibt alles.
 */
export function timeframeForForm(hits: readonly ScanHit[], form: ScanFormation, current: ContextTimeframe): ContextTimeframe {
  const own = hits.filter((h) => h.form === form && countsAsHit(h));
  if (own.some((h) => h.tf === current)) return current;
  return CONTEXT_TIMEFRAMES.find((tf) => own.some((h) => h.tf === tf)) ?? current;
}

/** Zeitpunkt der Suche: Anfang der laufenden M15-Kerze (alles davor ist geschlossen) */
export const scanTime = (lastM15Time: number, live: boolean): number => (live ? lastM15Time : lastM15Time + 900);

/**
 * Takip (FRM-51, 1202-A1): weder gültig noch ungültig, mindestens `WATCH_MIN_REQUIRED_MET` Pflichtregeln erfüllt und, wenn die Formation
 * einen C-Punkt hat, steht C (wie der vorletzte Punkt von `countsAsHit`). Formationen ohne C (Libra, Kopf-Schulter, …) zählen nur die Regeln (1202-A1.2).
 */
export function watchesHit(hit: ScanHit): boolean {
  if (hit.candidate.verdict !== 'forming') return false;
  if (PENULTIMATE_POINT[hit.form].points.includes('C') && !countsAsHit(hit)) return false;
  return checkScore(hit.candidate).requiredMet >= WATCH_MIN_REQUIRED_MET;
}

/** Was die Favoriten-Suche je Produkt behält: Formation und Zeitraum eines gezählten Treffers (wie `countsAsHit`) oder eines Takip-Treffers, je Paar einmal */
export interface FormedHit {
  form: ScanFormation;
  tf: ContextTimeframe;
  /** Im Aufbau: zählt wie das Badge der Einzelansicht, aber nicht alle Pflichtregeln sind erfüllt. Fehlt bei gültigen Treffern, damit ältere Stände (nur gültige) gleich bleiben. */
  forming?: true;
  /** Ein Treffer dieses Paars gehört zu Takip (`watchesHit`) */
  watch?: true;
  /** Nur Takip: das Paar hat keinen gezählten Treffer (Formation ohne C, deren vorletzter Punkt fehlt) */
  watchOnly?: true;
  /** 1207-A2.1: Moment „gültig“ (MT5-Sekunden) des offenen Handels aus der Aufzeichnung; fehlt, solange die Aufzeichnung den Handel noch nicht kennt */
  validAt?: number;
}

/** Offener Handel der Aufzeichnung (Geçmiş, FRM-54), so viel die Favoriten brauchen */
export interface OpenTrade {
  symbol: string;
  form: ScanFormation;
  tf: ContextTimeframe;
  valid_at: number;
}

/**
 * 1207-A2.1: Ein gültiger Treffer bleibt in „Zorunlu şartlar“, bis sein Handel endet (Stop, Rest am Einstieg, TP2 ohne offenes TP3, TP3, Ziel), nicht nur
 * solange die Suche ihn zeigt. Offene Handel der Aufzeichnung kommen als gültige Paare dazu; ein Paar, das die Suche schon hat, wird gültig und bekommt den Moment.
 */
export function withOpenTrades(results: FormedBySymbol, open: readonly OpenTrade[]): FormedBySymbol {
  if (open.length === 0) return results;
  const out: Record<string, FormedHit[]> = Object.fromEntries(Object.entries(results).map(([s, hits]) => [s, [...hits]]));
  for (const trade of open) {
    const hits = (out[trade.symbol] ??= []);
    const i = hits.findIndex((h) => h.form === trade.form && h.tf === trade.tf);
    if (i < 0) {
      hits.push({ form: trade.form, tf: trade.tf, validAt: trade.valid_at });
      continue;
    }
    const known = hits[i];
    const next: FormedHit = { form: known.form, tf: known.tf, ...(known.watch ? { watch: true as const } : {}), validAt: Math.max(known.validAt ?? 0, trade.valid_at) };
    hits[i] = next;
  }
  return out;
}

/** Gezählte und Takip-Treffer, je Formation und Zeitraum einmal; hat ein Paar einen gültigen und einen Treffer im Aufbau, gilt der gültige */
export function formedHits(hits: readonly ScanHit[]): FormedHit[] {
  const byKey = new Map<string, { form: ScanFormation; tf: ContextTimeframe; valid: boolean; counted: boolean; watch: boolean }>();
  for (const h of hits) {
    const counted = countsAsHit(h);
    const watch = watchesHit(h);
    if (!counted && !watch) continue;
    const key = `${h.form}|${h.tf}`;
    const known = byKey.get(key) ?? { form: h.form, tf: h.tf, valid: false, counted: false, watch: false };
    known.valid ||= h.candidate.verdict === 'valid';
    known.counted ||= counted;
    known.watch ||= watch;
    byKey.set(key, known);
  }
  return [...byKey.values()].map(({ form, tf, valid, counted, watch }) => ({
    form,
    tf,
    ...(valid ? {} : { forming: true as const }),
    ...(watch ? { watch: true as const } : {}),
    ...(counted ? {} : { watchOnly: true as const }),
  }));
}

/** Ergebnisse der Favoriten-Suche je Produkt (Schlüssel = Produktname) */
export type FormedBySymbol = Readonly<Record<string, readonly FormedHit[]>>;

/** Zeitraum der Favoriten: eine Zeiteinheit oder alle vier (Knopf „Hepsi“) */
export type FavoritesTf = ContextTimeframe | 'ALL';

/** Welche Treffer die Favoriten zählen: nur gültige (Knopf „Zorunlu şartlar“, FRM-29), nur Takip (Knopf „Takip“, FRM-51) oder alle gezählten (beide losgelassen) */
export type FavoritesMode = 'valid' | 'watch' | 'all';

/** Was die Favoriten zählen: Zeitraum und Art der Treffer */
export interface FavoritesScope {
  tf: FavoritesTf;
  mode: FavoritesMode;
}

const IN_MODE: Record<FavoritesMode, (h: FormedHit) => boolean> = {
  valid: (h) => !h.forming,
  watch: (h) => h.watch === true,
  all: (h) => h.watchOnly !== true,
};
const inMode = (h: FormedHit, mode: FavoritesMode): boolean => IN_MODE[mode](h);
const inScope = (h: FormedHit, scope: FavoritesScope): boolean => (scope.tf === 'ALL' || h.tf === scope.tf) && inMode(h, scope.mode);

/** Formationen mit mindestens einem Treffer im Umfang, mit ihren Produkten (ein Produkt je Formation einmal) */
export function formedSummary(results: FormedBySymbol, scope: FavoritesScope): { form: ScanFormation; symbols: string[] }[] {
  return SCAN_FORMATIONS.map((form) => ({
    form,
    symbols: Object.keys(results).filter((symbol) => results[symbol].some((h) => h.form === form && inScope(h, scope))),
  })).filter((x) => x.symbols.length > 0);
}

/** Zahl der Produkte mit mindestens einer Formation im Umfang (mit `form` nur dieser Formation) */
export const timeframeCount = (results: FormedBySymbol, scope: FavoritesScope, form: ScanFormation | null = null): number =>
  Object.keys(results).filter((symbol) => results[symbol].some((h) => inScope(h, scope) && (form === null || h.form === form))).length;

/**
 * Jüngster Moment „gültig“ eines Produkts im Umfang (1207-A2): ein gültiger Treffer, den die Aufzeichnung noch nicht kennt, ist der jüngste (`Infinity`);
 * ohne gültigen Treffer `null`.
 */
export function newestValidAt(hits: readonly FormedHit[] | undefined, scope: FavoritesScope, form: ScanFormation | null): number | null {
  let newest: number | null = null;
  for (const h of hits ?? []) {
    if (h.forming || !inScope(h, scope) || (form !== null && h.form !== form)) continue;
    const at = h.validAt ?? Infinity;
    if (newest === null || at > newest) newest = at;
  }
  return newest;
}

/**
 * Favoriten der Tabelle: mit der Formation im Umfang; ohne Formation alle Favoriten. Mit „Zorunlu şartlar“ (1207-A2) zuerst die Produkte mit gültiger Formation,
 * jüngste zuerst; die übrigen danach in der Reihenfolge der Favoritenliste.
 */
export function favoriteSymbols(favorites: readonly string[], results: FormedBySymbol, scope: FavoritesScope, form: ScanFormation | null): string[] {
  const list = form === null ? [...favorites] : favorites.filter((s) => results[s]?.some((h) => h.form === form && inScope(h, scope)));
  if (scope.mode !== 'valid') return list;
  const at = new Map(list.map((s) => [s, newestValidAt(results[s], scope, form)]));
  // Array.sort ist stabil: gleiche Momente und Produkte ohne gültige Formation behalten die Reihenfolge der Liste
  return list.sort((a, b) => (at.get(b) ?? -Infinity) - (at.get(a) ?? -Infinity) || 0);
}

/**
 * Klick auf einen Favoriten: Formation und Zeitraum, die der Chart öffnet. Mit `form` nur diese Formation, sonst die erste im Umfang.
 * Mit gewähltem Zeitraum (1207-A2: ein Filter, der Chart folgt ihm erst beim Klick) dieser Zeitraum. Ohne Zeitraum bleibt der Chart-Zeitraum, wenn die
 * Formation dort steht; sonst der höchste Zeitraum mit Formation. Ohne Formation `null`.
 */
export function favoriteTarget(hits: readonly FormedHit[] | undefined, scope: FavoritesScope, form: ScanFormation | null, chartTf: ContextTimeframe | null): FormedHit | null {
  const own = (hits ?? []).filter((h) => inScope(h, scope) && (form === null || h.form === form));
  const tf = chartTf !== null && own.some((h) => h.tf === chartTf) ? chartTf : CONTEXT_TIMEFRAMES.find((x) => own.some((h) => h.tf === x));
  const hit = own.find((h) => h.tf === tf);
  return hit ? { form: hit.form, tf: hit.tf } : null;
}
