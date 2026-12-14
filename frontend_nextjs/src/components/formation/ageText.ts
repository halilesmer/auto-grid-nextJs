import type { useT } from '@/i18n';

/** Alter in Minuten, Stunden oder Tagen („3 sa önce“); Favoriten (1207-A2) und Handelsblock (1213-A30) */
export function ageText(t: ReturnType<typeof useT>, sec: number): string {
  const min = Math.max(0, Math.round(sec / 60));
  if (min < 60) return t('formation.fav.age.min', { n: min });
  if (min < 1440) return t('formation.fav.age.hour', { n: Math.round(min / 60) });
  return t('formation.fav.age.day', { n: Math.round(min / 1440) });
}
