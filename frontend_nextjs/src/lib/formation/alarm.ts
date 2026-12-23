/**
 * Formationsalarm: vergleicht den Suchlauf mit dem gemerkten Stand und liefert Meldungen.
 * Reine Funktion (kein React, kein Speicher). Gemeldet wird nur der Übergang „wird gültig“ und „Zielpunkt erreicht“,
 * nie ein Zustand, der weiter besteht. Ein Treffer ist durch Symbol, Formation, Zeiteinheit, Richtung und die
 * Zeiten seiner Punkte ohne den Zielpunkt bestimmt; der Zielpunkt gehört nicht zum Schlüssel, weil er erst später erscheint.
 * Dritter Übergang „Takip“ (FRM-51): die Formation tritt in Takip ein (`watchesHit`) und ist noch nicht gültig.
 * Vierter Übergang „Stop“ (FRM-85): der eingegangene Handel einer gültigen Formation endet am Stop (`stoppedOut`).
 */
import { FINAL_POINT, watchesHit, type ScanFormation, type ScanHit } from './scan';
import type { Side } from './types';

/** Stufen einer Formation: gelten für jeden Treffer, ob der Nutzer eingegangen ist oder nicht */
export type StageEvent = 'watch' | 'valid' | 'target' | 'stop';
export const STAGE_EVENTS: readonly StageEvent[] = ['watch', 'valid', 'target', 'stop'];
/** „İşlemdekiler“ (FRM-86, 1222-A2): nur Handel, die der Nutzer als eingegangen gekennzeichnet hat (enteredAlarm.ts) */
export type MyEvent = 'myTp1' | 'myTp2' | 'myStop';
export const MY_EVENTS: readonly MyEvent[] = ['myTp1', 'myTp2', 'myStop'];
export type AlarmEvent = StageEvent | MyEvent;
export const ALARM_EVENTS: readonly AlarmEvent[] = [...STAGE_EVENTS, ...MY_EVENTS];
export const NO_EVENTS: Record<AlarmEvent, boolean> = { watch: false, valid: false, target: false, stop: false, myTp1: false, myTp2: false, myStop: false };

/**
 * Kanäle einer Meldung: Systemmeldung des Browsers und Ton (die Karte in der App gibt es immer).
 * `telegram` (FRM-82): nur der Worker liefert dorthin; der Browser ignoriert das Feld.
 */
export interface AlarmChannels {
  system: boolean;
  sound: boolean;
  telegram: boolean;
}
export const NO_CHANNELS: AlarmChannels = { system: false, sound: false, telegram: false };

/** Eine Zeile der Alarm-Matrix: Stufen und Kanäle eines Kapitels („Alle Favoriten“ oder ein Produkt) */
export interface AlarmRule extends AlarmChannels {
  events: Record<AlarmEvent, boolean>;
  /** Zeiteinheiten (1215-A1) */
  tfs: Record<AlarmTf, boolean>;
}

/** Zeiteinheiten der Matrix (1215-A1), in der Reihenfolge der Spalten; dieselben vier, die der Suchlauf liest (`CONTEXT_TIMEFRAMES`) */
export const ALARM_TFS = ['M15', 'H1', 'H4', 'D1'] as const;
export type AlarmTf = (typeof ALARM_TFS)[number];
export const ALL_TFS: Record<AlarmTf, boolean> = { M15: true, H1: true, H4: true, D1: true };

export interface AlarmSettings {
  events: Record<AlarmEvent, boolean>;
  /** Zeiteinheiten, deren Treffer gemeldet werden; fehlt = alle vier. Ein Treffer in einer abgewählten wird gemerkt, aber nicht gemeldet. */
  tfs?: Record<AlarmTf, boolean>;
  forms: readonly ScanFormation[];
  /** Kanäle der Meldungen dieses Aufrufs; fehlt = keine Zusatzkanäle */
  channels?: AlarmChannels;
}

/** Name der Meldung für Texte: ein Stop geht vor (der Handel ist zu Ende); beide Stufen „gültig“ und „Zielpunkt“ → both, sonst die wichtigste Stufe */
export function eventName(events: readonly AlarmEvent[]): 'both' | AlarmEvent {
  // Meldung eines eigenen Handels (FRM-86): das Ende geht vor, dann das weitere Ziel
  for (const mine of ['myStop', 'myTp2', 'myTp1'] as const) if (events.includes(mine)) return mine;
  if (events.includes('stop')) return 'stop';
  if (events.includes('valid') && events.includes('target')) return 'both';
  if (events.includes('target')) return 'target';
  if (events.includes('valid')) return 'valid';
  return 'watch';
}

/** Was zu einem Treffer schon bekannt oder gemeldet ist: gültig gewesen, Zielpunkt gesehen */
export interface Seen {
  valid: boolean;
  target: boolean;
  /** In Takip gewesen. Fehlt in Ständen von vor FRM-51: dann gilt der Stand der nächsten Suche still als bekannt (keine Meldungsflut) */
  watch?: boolean;
  /** Am Stop geendet. Fehlt in Ständen von vor FRM-85: dann gilt der Stand der nächsten Suche still als bekannt */
  stop?: boolean;
}

export type AlarmMemory = Record<string, Seen>;

export interface AlarmNotice {
  key: string;
  symbol: string;
  form: ScanFormation;
  tf: ScanHit['tf'];
  side: Side;
  events: AlarmEvent[];
  channels: AlarmChannels;
}

/** Höchstzahl gemerkter Treffer je Symbol; ältere fallen heraus */
export const MEMORY_LIMIT = 200;

/**
 * Punkte, die zu keiner Identität gehören, obwohl sie nicht der Zielpunkt sind: der Einstieg E der Libra steht vor der Berührung an der laufenden
 * Kerze (libChecks.ts) und wandert mit jeder neuen; im Schlüssel meldete er dieselbe Libra jede Kerze neu (1223-A1.2).
 */
const MOVING_POINTS: Partial<Record<ScanFormation, readonly string[]>> = { LIB: ['E'] };

export function hitKey(symbol: string, hit: ScanHit): string {
  const last = FINAL_POINT[hit.form];
  const moving = MOVING_POINTS[hit.form] ?? [];
  const anchors = Object.entries(hit.candidate.points)
    .filter(([name]) => name !== last && !moving.includes(name))
    .map(([, anchor]) => anchor.time);
  return [symbol, hit.form, hit.tf, hit.candidate.side, anchors.join('-')].join('|');
}

/** Alte Schlüssel desselben Treffers aus der Zeit, als der wandernde Punkt noch dazugehörte (er stand am Ende: `<Schlüssel>-<Zeit>`) */
const legacyKeys = (key: string, hit: ScanHit, memory: AlarmMemory): string[] => (MOVING_POINTS[hit.form] ? Object.keys(memory).filter((k) => k.startsWith(`${key}-`)) : []);

/** Mehrere gemerkte Stände desselben Treffers zu einem: was einer schon kennt, gilt als bekannt */
function mergeSeen(all: readonly Seen[]): Seen | undefined {
  if (all.length === 0) return undefined;
  const any = (field: 'watch' | 'stop') => (all.every((x) => x[field] === undefined) ? undefined : all.some((x) => x[field] === true));
  return { valid: all.some((x) => x.valid), target: all.some((x) => x.target), watch: any('watch'), stop: any('stop') };
}

/**
 * Zielpunkt erreicht: der letzte Punkt steht. Beim Doppeltop/-boden steht H2 (äußerster Docht seit N) schon mit der ersten Kerze nach N;
 * erreicht ist er erst, wenn H2 die Zone von H1 berührt (CDT-05 ☑, 1218-A7).
 */
export function finalPointReached(hit: ScanHit): boolean {
  if (!(FINAL_POINT[hit.form] in hit.candidate.points)) return false;
  if (hit.form !== 'CDT') return true;
  return hit.candidate.checks.some((c) => c.id === 'CDT-05' && c.state === 'met');
}

/**
 * Der Handel endete am Stop (FRM-85). Nur ein Handel einer gültigen Formation; „İşlem yok“ (`blocked`) ist kein Handel. Rest am Einstieg nach TP1
 * (`breakeven`) ist kein Verlust und zählt nicht. Die Suche zeigt einen beendeten Handel genau bis zum Schluss der nächsten Kerze seiner Zeiteinheit (1120-A42.1).
 */
export function stoppedOut(hit: ScanHit): boolean {
  const { verdict, trade } = hit.candidate;
  return verdict === 'valid' && !trade?.blocked && trade?.status?.kind === 'stopped';
}

/**
 * `baseline` true (Produkt ohne gemerkten Stand, z. B. gerade eingeschaltet) merkt den Stand still.
 * Abgewählte Ereignisse und Formationen werden ebenfalls gemerkt, damit späteres Einschalten nichts nachmeldet.
 * Ungültige Treffer lösen nichts aus; ein Treffer, der verschwindet, bleibt im Speicher (ein Flackern meldet nicht erneut).
 */
export function evaluateAlarm(
  symbol: string,
  hits: readonly ScanHit[],
  memory: AlarmMemory,
  settings: AlarmSettings,
  baseline: boolean,
): { notices: AlarmNotice[]; memory: AlarmMemory } {
  const notices: AlarmNotice[] = [];
  const touched: AlarmMemory = {};
  const replaced = new Set<string>();
  for (const hit of hits) {
    if (hit.candidate.verdict === 'invalid') continue;
    const key = hitKey(symbol, hit);
    const legacy = legacyKeys(key, hit, memory);
    for (const k of legacy) replaced.add(k);
    const known = touched[key] ?? memory[key] ?? mergeSeen(legacy.map((k) => memory[k]));
    const before = known ?? { valid: false, target: false };
    const watching = watchesHit(hit);
    // Alter Stand ohne `watch`: der heutige Zustand gilt als schon bekannt; erst ein späterer Eintritt in Takip meldet
    const beforeWatch = known ? (known.watch ?? watching) : false;
    const stopped = stoppedOut(hit);
    const beforeStop = known ? (known.stop ?? stopped) : false;
    const now: Seen = {
      valid: before.valid || hit.candidate.verdict === 'valid',
      target: before.target || finalPointReached(hit),
      watch: beforeWatch || watching,
      stop: beforeStop || stopped,
    };
    touched[key] = now;
    // Abgewählte Formation oder Zeiteinheit: der Treffer ist gemerkt (oben), wird aber nicht gemeldet; spätere Auswahl meldet nichts nach
    if (baseline || !settings.forms.includes(hit.form) || settings.tfs?.[hit.tf] === false) continue;
    const events: AlarmEvent[] = [];
    if (watching && !beforeWatch && !before.valid && settings.events.watch) events.push('watch');
    if (now.valid && !before.valid && settings.events.valid) events.push('valid');
    if (now.target && !before.target && settings.events.target) events.push('target');
    if (stopped && !beforeStop && settings.events.stop) events.push('stop');
    if (events.length > 0) notices.push({ key, symbol, form: hit.form, tf: hit.tf, side: hit.candidate.side, events, channels: settings.channels ?? NO_CHANNELS });
  }
  // Berührte Schlüssel wandern ans Ende, so bleiben beim Kürzen die jüngsten
  const merged: AlarmMemory = { ...memory };
  for (const key of [...Object.keys(touched), ...replaced]) delete merged[key];
  Object.assign(merged, touched);
  const keys = Object.keys(merged);
  const kept = keys.length > MEMORY_LIMIT ? keys.slice(keys.length - MEMORY_LIMIT) : keys;
  return { notices, memory: Object.fromEntries(kept.map((key) => [key, merged[key]])) };
}
