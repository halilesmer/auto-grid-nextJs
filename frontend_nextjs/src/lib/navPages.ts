import type { MessageKey } from '@/i18n';

/** Die vier Seiten des Menüs. Die Kontowahl (ACC-15) nennt mit demselben Namen die Seite, die nach der Wahl aufgeht (1225-A3.3) */
export const NAV_PAGES = [
  { href: '/', labelKey: 'nav.dashboard', hintKey: 'nav.dashboard.hint' },
  { href: '/chart', labelKey: 'nav.chart', hintKey: 'nav.chart.hint' },
  { href: '/stats', labelKey: 'nav.stats', hintKey: 'nav.stats.hint' },
  { href: '/backtest', labelKey: 'nav.backtest', hintKey: 'nav.backtest.hint' },
] as const satisfies readonly { href: string; labelKey: MessageKey; hintKey: MessageKey }[];

export type NavHref = (typeof NAV_PAGES)[number]['href'];

export const isNavPage = (href: string, pathname: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
