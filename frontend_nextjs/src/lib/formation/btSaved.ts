/**
 * Formasyon backtest sekmesinin kayıtlı süzgeçleri (1213-A1.4): kullanıcı tercihi `bt_formation_filters`, hesap kimliği → son uygulanan
 * süzgeçler. Saf ayrıştırma; bozuk alan atılır, varsayılan geçerli olur. Göreli aralık ({preset}) göreli kalır, elle seçilen sabit kalır.
 */
import type { RangeSelection } from '@/hooks/useAnalysisParams';
import { isDayString, isTimeString, RANGE_PRESETS, type DayRange, type RangePreset } from '@/lib/serverTime';
import type { SymbolSel } from './backtestFilter';
import { HISTORY_FORMS, type HistoryForm } from './history';
import { CONTEXT_TIMEFRAMES, TREND_RULES, type ContextTimeframe, type TrendRule } from './params';

export interface BtSaved {
  rule: TrendRule;
  symbol: SymbolSel;
  form: HistoryForm | null;
  tf: ContextTimeframe | null;
  range: RangeSelection;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (list as readonly unknown[]).includes(v) ? (v as T) : null;

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function parseSymbol(v: unknown): SymbolSel {
  if (isRecord(v)) {
    if (v.kind === 'all') return { kind: 'all' };
    if (v.kind === 'one' && typeof v.symbol === 'string' && v.symbol) return { kind: 'one', symbol: v.symbol };
  }
  return { kind: 'fav' };
}

function parseRange(v: unknown): RangeSelection | null {
  if (!isRecord(v)) return null;
  const preset = oneOf<RangePreset>(RANGE_PRESETS, v.preset);
  if (preset) return { preset };
  const c = v.custom;
  if (!isRecord(c)) return null;
  const { from, to, fromTime, toTime } = { from: text(c.from), to: text(c.to), fromTime: text(c.fromTime), toTime: text(c.toTime) };
  if (!isDayString(from) || !isDayString(to) || from > to) return null;
  const custom: DayRange = { from, to };
  if (isTimeString(fromTime)) custom.fromTime = fromTime;
  if (isTimeString(toTime)) custom.toTime = toTime;
  return { custom };
}

export function parseBtSaved(value: unknown): Record<string, BtSaved> {
  const out: Record<string, BtSaved> = {};
  if (!isRecord(value)) return out;
  for (const [accountId, v] of Object.entries(value)) {
    if (!isRecord(v)) continue;
    const rule = oneOf<TrendRule>(TREND_RULES, v.rule);
    const range = parseRange(v.range);
    if (!rule || !range) continue;
    out[accountId] = { rule, symbol: parseSymbol(v.symbol), form: oneOf<HistoryForm>(HISTORY_FORMS, v.form), tf: oneOf<ContextTimeframe>(CONTEXT_TIMEFRAMES, v.tf), range };
  }
  return out;
}
