import { useFormat, useT, type MessageKey } from '@/i18n';
import type { HistoryForm } from '@/lib/formation/history';
import { INTL_TAGS } from '@/i18n/config';
import type { BacktestStats, Confidence, ProfitFactor } from '@/lib/formation/backtestStats';

/** Sonuç yazımı: R işaretli, tek hane; yüzde tam sayı. Kısaltma yok: formasyon adı i18n'deki tam ad. */
export function useBtText() {
  const t = useT();
  const fmt = useFormat();
  const signed = (x: number, digits: number) => fmt.number(x, { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: 'exceptZero' });
  return {
    t,
    /** Pencereyi açan öğenin ipucu: kendi açıklaması + tıklayınca ne açıldığı */
    opens: (hint: string) => `${hint} ${t('btf.trade.opens')}`,
    total: (x: number) => `${signed(x, 1)} R`,
    avg: (x: number) => signed(x, 2),
    /** Ay hücresi: tam sayı R, işaretli */
    whole: (x: number) => signed(x, 0),
    pct: (x: number) => `${fmt.number(Math.round(x * 100))} %`,
    /** Kâr faktörü: iki hane; kayıp yoksa yazıyla, işlem yoksa çizgi */
    pf: (p: ProfitFactor) => {
      if (p === null) return '—';
      return p === 'noLoss' ? t('btf.pf.noLoss') : fmt.number(p, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },
    /** En büyük düşüş: işaretli R (eksi) */
    dd: (v: number) => signed(-v, 1) + ' R',
    score: (v: number) => fmt.number(v, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    /** „3/4 ay“ */
    months: (s: Pick<BacktestStats, 'positiveMonths' | 'months'>) => t('btf.months.pos', { pos: s.positiveMonths, act: s.months.length }),
    /** `YYYY-MM` → kısa ay adı ve yıl (UTC ayı, çünkü aylar UTC'ye göre hesaplanır) */
    month: (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(INTL_TAGS[fmt.locale], { month: 'short', year: '2-digit', timeZone: 'UTC' }),
    form: (f: HistoryForm | string) => t(`formation.form.${f}` as MessageKey),
    conf: (c: Confidence) => ({ label: t(`btf.conf.${c}` as MessageKey), hint: t(`btf.conf.${c}.hint` as MessageKey) }),
  };
}

export const TF_ORDER = ['D1', 'H4', 'H1', 'M15'] as const;

/** İşaretin rengi: artı yeşil, eksi kırmızı, sıfır nötr (renk tek başına anlam taşımaz: R işaretli yazılır) */
export function tone(x: number): string {
  if (x > 0) return 'text-success';
  return x < 0 ? 'text-danger' : 'text-muted-foreground';
}

/** Isı/hücre rengi: işaret yeşil/kırmızı, yoğunluk |puan| ile artar (en çok %85); işlemsiz hücre nötr */
export function scoreColor(score: number, n: number): string {
  if (n === 0) return 'var(--muted)';
  const alpha = Math.round(Math.min(0.85, Math.abs(score) / 3 + 0.1) * 100);
  return `color-mix(in srgb, var(${score >= 0 ? '--success' : '--danger'}) ${alpha}%, transparent)`;
}

/** Ay hücresinin rengi: |toplam R| büyüdükçe yoğunlaşır (en çok %85); o ayda işlem yoksa nötr */
export function monthColor(total: number, n: number): string {
  if (n === 0) return 'var(--muted)';
  const alpha = Math.round(Math.min(0.85, Math.abs(total) / 6 + 0.12) * 100);
  return `color-mix(in srgb, var(${total >= 0 ? '--success' : '--danger'}) ${alpha}%, transparent)`;
}
