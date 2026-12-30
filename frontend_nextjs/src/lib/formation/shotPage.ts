/**
 * Bildseite `/shot` (FRM-93, 1229-A2.2): Eingabe und Ausschnitt des Formationsbilds für Telegram. Reine Daten, ohne React.
 * Der Worker öffnet die Seite in einem unsichtbaren Browser und ruft `window.chartfoShot(eingabe)`; die Seite selbst fragt nichts ab.
 */
import { TIMEFRAME_SEC, type Bar } from '@/lib/analysis/candles';
import { mergePages, type RatesPage } from '@/lib/analysis/rateColumns';
import { isLocale, DEFAULT_LOCALE, type Locale } from '@/i18n/config';
import type { ResolvedTheme } from '@/lib/theme';
import { FormationContext } from './context';
import { expectedD } from './drawingLayout';
import { sanitizeEntrySettings, type EntrySettings } from './entrySettings';
import { sanitizeFormationStyle, type FormationStyle } from './lineStyle';
import { sanitizeHiddenLines, type HiddenLines } from './lineList';
import { CONTEXT_TIMEFRAMES } from './params';
import type { ScanHit } from './scan';
import { splitDaily } from './weekly';

export interface ShotInput {
  symbol: string;
  /** Zeit der Suche (MT5-Sekunden): Kerzen, die dann noch laufen, sind nur Anzeige */
  at: number;
  hit: ScanHit;
  /** Antworten von get_rates für den Zeitrahmen des Treffers */
  pages: RatesPage[];
  /** Einstellungen des Benutzers, wie sie gespeichert sind */
  theme?: string;
  locale?: string;
  formation_style?: { style?: unknown; entry?: unknown; hidden?: unknown };
}

export interface ShotClip { x: number; y: number; width: number; height: number }
export type ShotResult = { ok: true; clip: ShotClip } | { ok: false; error: string };

export interface ShotScene {
  symbol: string;
  at: number;
  hit: ScanHit;
  context: FormationContext;
  running: Bar | null;
  digits: number | null;
  theme: ResolvedTheme;
  locale: Locale;
  style: FormationStyle;
  entry: EntrySettings;
  /** Vom Benutzer ausgeblendete Linien (1230-A1.2): sie fehlen auch im Bild */
  hidden: HiddenLines;
}

/** Größe des Bilds in CSS-Pixeln (Entwurf 1229-A2.1); die Leiste links vom Chart (52 px) liegt außerhalb des Ausschnitts */
export const SHOT_SIZE = { width: 738, height: 503, rail: 52 } as const;

/** Prüft die Eingabe und baut daraus die Szene; wirft bei unbrauchbarer Eingabe */
export function shotScene(raw: unknown): ShotScene {
  const input = (raw ?? {}) as Partial<ShotInput>;
  const { hit, symbol, at, pages } = input;
  if (typeof symbol !== 'string' || !symbol || typeof at !== 'number' || !Number.isFinite(at)) throw new Error('bad input: symbol or time');
  if (!hit?.candidate?.drawings || !(CONTEXT_TIMEFRAMES as readonly string[]).includes(hit.tf)) throw new Error('bad input: hit');
  if (!Array.isArray(pages) || pages.length === 0) throw new Error('bad input: candles');
  const { bars, missing, digits } = mergePages(pages, TIMEFRAME_SEC[hit.tf]);
  const series = hit.tf === 'D1' ? splitDaily(bars, missing).d1 : { bars, missing };
  const context = new FormationContext(symbol, { [hit.tf]: series });
  if (context.closedCount(hit.tf, at) === 0) throw new Error('bad input: no closed candle');
  const last = bars[bars.length - 1];
  const saved = input.formation_style ?? {};
  const style = sanitizeFormationStyle(saved.style);
  return {
    symbol,
    at,
    hit,
    context,
    running: last.time + TIMEFRAME_SEC[hit.tf] > at ? last : null,
    digits,
    theme: input.theme === 'light' || input.theme === 'system' ? 'light' : 'dark',
    locale: isLocale(input.locale) ? input.locale : DEFAULT_LOCALE,
    style,
    // Standbild: kein Blinken; das Verhältnis neben „Giriş“ gehört nicht ins Bild (1229-A2.1.2), die Preise am Rand immer
    entry: { ...sanitizeEntrySettings(saved.entry), source: false, dGrey: false, pulse: false, axis: true },
    hidden: sanitizeHiddenLines(saved.hidden),
  };
}

/** Mindestens so viele Kerzen im Bild (kurze Formationen stünden sonst mit riesigen Kerzen da) */
const MIN_BARS = 45;

/**
 * Sichtbarer Bereich (logischer Index): vom ersten Punkt der Formation bis zur letzten Kerze, dazu Platz rechts für Karte, Pfeil und
 * erwartetes D. `times` sind die Punkte des Charts (Kerzen und Leerstellen).
 */
export function shotRange(times: readonly number[], hit: ScanHit): { from: number; to: number } {
  const last = times.length - 1;
  const points = Object.values(hit.candidate.points).map((p) => p.time);
  const start = Math.min(...points, times[last]);
  const found = times.findIndex((t) => t >= start);
  const first = Math.max(0, found < 0 ? last : found);
  const expected = hit.candidate.verdict === 'forming' ? expectedD(hit.candidate, hit.form) : null;
  const ahead = expected ? Math.max(0, (expected.time - times[last]) / TIMEFRAME_SEC[hit.tf]) : 0;
  const span = Math.max(MIN_BARS, last - first);
  return { from: last - span - span * 0.1, to: last + Math.min(Math.max(span * 0.38, ahead + span * 0.12), span * 0.8) };
}
