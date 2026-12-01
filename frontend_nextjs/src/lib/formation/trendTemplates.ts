import { ruleHasNoSize, type TrendSettings } from './params';
import { legSummary, sanitizeTrendSettings, trendFingerprint } from './trdPath';

/**
 * Trend şablonları (1201-T1): adla saklanan trend ayar setleri. Kullanıcıya aittir, worker'da `user_prefs` anahtarı
 * `analysis_trend_templates` altında durur: `{ templates: { ad: TrendSettings } }`. Hazır şablon yoktur (1201-T1.1).
 */
export type TrendTemplates = Record<string, TrendSettings>;

/** Ad sınırı SaveTemplateModal ile aynı (80). Asıl sınır worker'ın değer başına 8 KB'ı: aşılırsa `change` kaydı reddeder ve kullanıcıya söyler. */
export const TREND_TEMPLATE_NAME_MAX = 80;
export const TREND_TEMPLATE_MAX = 100;

export const encodeTrendTemplates = (t: TrendTemplates): Record<string, unknown> => ({ templates: t });

/** Bozuk girdi atılır, her kayıt `sanitizeTrendSettings` ile aralıklara çekilir. */
export function parseTrendTemplates(raw: unknown): TrendTemplates {
  const src = (raw as { templates?: unknown } | null)?.templates;
  const out: TrendTemplates = {};
  if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
  for (const [name, value] of Object.entries(src as Record<string, unknown>).slice(0, TREND_TEMPLATE_MAX)) {
    const n = name.trim();
    if (!n || n.length > TREND_TEMPLATE_NAME_MAX || !value || typeof value !== 'object') continue;
    out[n] = sanitizeTrendSettings(value);
  }
  return out;
}

/** Değerleri `s` ile birebir aynı olan ilk şablonun adı (panel açılırken ✓ için); yoksa ''. */
export function templateEqualTo(templates: TrendTemplates, s: TrendSettings): string {
  const fp = trendFingerprint(s);
  return Object.keys(templates).find((n) => trendFingerprint(templates[n]) === fp) ?? '';
}

/** Özet satırı için parçalar: sırayla kural, asgari boyut, EWO, ATR, renk değişimi, uzun bacak. */
export interface TrendSummaryParts {
  rule: TrendSettings['rule'];
  minSize: number | null;
  ewo: { fast: number; slow: number; source: TrendSettings['ewoSource'] } | null;
  atrPeriod: number;
  changeCloses: number;
  leg: ReturnType<typeof legSummary>;
}
export function trendSummaryParts(s: TrendSettings): TrendSummaryParts {
  return {
    rule: s.rule,
    minSize: ruleHasNoSize(s.rule) ? null : s.minSize,
    ewo: s.rule === 'groesse' ? null : { fast: s.ewoFast, slow: s.ewoSlow, source: s.ewoSource },
    atrPeriod: s.atrPeriod,
    changeCloses: s.changeCloses,
    leg: legSummary(s),
  };
}
