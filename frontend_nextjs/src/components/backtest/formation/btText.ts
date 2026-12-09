import { useFormat, useT, type MessageKey } from '@/i18n';
import type { HistoryForm } from '@/lib/formation/history';
import type { Confidence } from '@/lib/formation/backtestStats';

/** Sonuç yazımı: R işaretli, tek hane; yüzde tam sayı. Kısaltma yok: formasyon adı i18n'deki tam ad. */
export function useBtText() {
  const t = useT();
  const fmt = useFormat();
  const signed = (x: number, digits: number) => fmt.number(x, { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: 'exceptZero' });
  return {
    t,
    total: (x: number) => `${signed(x, 1)} R`,
    avg: (x: number) => signed(x, 2),
    pct: (x: number) => `${fmt.number(Math.round(x * 100))} %`,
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
