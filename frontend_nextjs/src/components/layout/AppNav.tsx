'use client';

import Link, { useLinkStatus } from 'next/link';
import { usePathname } from 'next/navigation';
import { useLayoutEffect } from 'react';
import { motion } from 'motion/react';
import { BarChart3, CandlestickChart, FlaskConical, Grid3x3, LayoutDashboard, LoaderCircle, Menu, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { DropdownMenu, DropdownMenuGroup, useDropdownClose } from '@/components/ui/dropdown-menu';
import { NavAlarmBell } from '@/components/formation/AlarmBell';
import NewsButton from '@/components/news/NewsButton';
import HeaderMenu from './HeaderMenu';
import SettingsButton from '@/components/settings/SettingsButton';
import ToolsNav from './ToolsNav';
import { VERSION } from '@/app/version';
import { APP_NAME } from '@/lib/appName';
import { isNavPage, NAV_PAGES, type NavHref } from '@/lib/navPages';
import { useAccountStore } from '@/store/useAccountStore';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';
import { PHONE_SHEET_BODY, PhoneSheetHeader } from '@/components/ui/phone-sheet';

const ICONS: Record<NavHref, LucideIcon> = { '/': LayoutDashboard, '/chart': CandlestickChart, '/stats': BarChart3, '/backtest': FlaskConical };

/** VPS und Benutzer stehen nicht in der Kopfzeile: beide sind in den Einstellungen („VPS und System“, „Benutzer“). */

/**
 * Symbol eines Seitenlinks. Auf der Kontowahl (1225-A3.3) trägt der Link der Seite, die nach der Wahl aufgeht, einen Rahmen: die offene Seite ist
 * gefüllt, das Ziel nur umrandet. Kommt die Seite nach dem Klick nicht sofort, meldet der Link sie als Ziel (`pendingPage`) und dreht statt des Symbols einen Ring.
 */
function NavTarget({ href, target }: { href: NavHref; target: boolean }) {
  const { pending } = useLinkStatus();
  useLayoutEffect(() => {
    if (!pending) return;
    useAccountStore.setState({ pendingPage: href });
    return () => useAccountStore.setState((s) => (s.pendingPage === href ? { pendingPage: null } : s));
  }, [pending, href]);
  const Icon = ICONS[href];
  return (
    <>
      {target && <span aria-hidden="true" data-testid="nav-target" className="absolute inset-0 rounded-lg border border-primary" />}
      {target && pending ? <LoaderCircle size={15} aria-hidden="true" className="relative z-10 shrink-0 animate-spin text-primary motion-reduce:animate-none" /> : <Icon size={15} className="relative z-10 shrink-0" />}
    </>
  );
}

/**
 * Seitenlinks. `row` = in der Kopfzeile (ab lg) mit gleitender Markierung, `panel` = untereinander im
 * ☰-Menü (unter lg); dort schließt ein Klick das Menü.
 */
function NavLinks({ layout }: { layout: 'row' | 'panel' }) {
  const pathname = usePathname();
  const t = useT();
  const close = useDropdownClose();
  const inPanel = layout === 'panel';
  // Kontowahl (ACC-15): solange kein Konto gewählt ist, ist keine der Seiten offen; die Seite der Adresse ist nur das Ziel
  const pickerShown = useAccountStore((s) => s.pickerShown);
  const pendingPage = useAccountStore((s) => s.pendingPage);

  return NAV_PAGES.map(({ href, labelKey, hintKey }) => {
    const label = t(labelKey);
    const active = !pickerShown && isNavPage(href, pathname);
    const target = pickerShown && isNavPage(href, pendingPage ?? pathname);
    return (
      <Tooltip key={href} content={t(hintKey)} className={inPanel ? 'w-full' : undefined}>
        <Link
          href={href}
          aria-current={active ? 'page' : undefined}
          aria-label={label}
          onClick={inPanel ? close : undefined}
          className={cn(
            'relative flex min-h-10 items-center gap-2 whitespace-nowrap rounded-lg py-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            // Kopfzeile eine Stufe kleiner; im ☰-Menü wie die übrigen Menüeinträge (text-sm)
            // Kopfzeile zwischen lg und xl etwas enger: mit „Statistik“ (UI-23) passen sonst bei 1024 px nicht alle Admin-Links in die Zeile
            inPanel ? 'w-full px-3 text-sm' : 'px-2.5 text-xs xl:px-3',
            inPanel && active && 'bg-accent',
            active || target ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            inPanel && !active && 'hover:bg-accent',
          )}
        >
          {active && !inPanel && (
            <motion.span
              layoutId="app-nav-active"
              className="absolute inset-0 rounded-lg border border-border bg-accent/70"
              transition={{ type: 'spring', bounce: 0.1, duration: 0.3 }}
            />
          )}
          <NavTarget href={href} target={target} />
          <span className="relative z-10">{label}</span>
        </Link>
      </Tooltip>
    );
  });
}

/**
 * App-Menü der Telefon-Anordnung von /chart (UI-39), als Blatt wie im Entwurf: Verbindungsstatus, Seiten in zwei Spalten, Werkzeuge,
 * Nachrichten und Einstellungen, dann Verbindung und Bot stoppen. Derselbe Inhalt wie App-Leiste und ☰-Menü; Kopf mit Logo und Version.
 * Steht im Seitenelement des Charts, damit es auch im Vollbild da ist. Nur im Browser gezeichnet, deshalb darf die Version hier aus dem JS-Paket kommen.
 */
export function AppMenuPanel({ onNavigate, onClose }: { onNavigate: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <nav data-testid="app-nav" tabIndex={-1} aria-label={t('phone.menu')} className="flex min-h-0 flex-col outline-none">
      <PhoneSheetHeader title={<HomeLink version={VERSION} />} onClose={onClose} />
      <div data-testid="nav-menu-panel" className={cn(PHONE_SHEET_BODY, 'space-y-1')} onClick={(e) => { if ((e.target as Element).closest('a')) onNavigate(); }}>
        <HeaderMenu inline>
          <div className="grid grid-cols-2 gap-0.5 [&_a]:min-h-11">
            <NavLinks layout="panel" />
          </div>
          <div className="[&_a]:min-h-11"><ToolsNav layout="panel" /></div>
          <div className="grid grid-cols-2 gap-1.5 border-t border-border pt-1.5">
            <NewsButton inline />
            <SettingsButton inline />
          </div>
        </HeaderMenu>
      </div>
    </nav>
  );
}

function HomeLink({ version }: { version: string }) {
  const t = useT();
  return (
    <Tooltip content={t('nav.home.hint', { version })}>
      <Link href="/" className="flex shrink-0 items-center gap-2 sm:gap-2.5">
        <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-[0_0_24px_-6px_var(--primary)]">
          <Grid3x3 size={16} strokeWidth={2.5} />
        </span>
        <span className="flex flex-col leading-none">
          <span className="whitespace-nowrap text-sm font-semibold tracking-tight text-foreground">{APP_NAME}</span>
          <span data-testid="app-nav-version" className="mt-0.5 font-mono text-[10px] text-muted-foreground">{version}</span>
        </span>
      </Link>
    </Tooltip>
  );
}

/**
 * Auf /chart schwebt die Navigation nur unter lg; ab lg gilt überall die Desktop-Kopfzeile.
 * `version` kommt vom Root-Layout (Server), nicht aus dem JS-Paket: läuft im Browser älteres oder neueres JS als auf dem
 * Server (Dev-Server, während main vorgespult wird), stimmt die Hydration trotzdem (1215-A1.1, UI-33).
 */
export default function AppNav({ version }: { version: string }) {
  const t = useT();
  const chartWorkspace = usePathname() === '/chart';
  // Telefon-Anordnung (UI-39): das Menü steht als AppMenuPanel im Chart
  const phoneFrame = usePhoneFrameStore((s) => s.mounted);
  const pickerShown = useAccountStore((s) => s.pickerShown);
  if (chartWorkspace && phoneFrame) return null;

  return (
    <nav data-testid="app-nav" className={cn(
      'sticky top-0 z-50 h-(--nav-height) border-b border-border bg-background/75 backdrop-blur-xl',
      chartWorkspace && 'max-lg:fixed max-lg:left-3 max-lg:right-3 max-lg:top-3 max-lg:h-12 max-lg:rounded-xl max-lg:border max-lg:bg-background/90 max-lg:shadow-lg sm:max-lg:left-1/2 sm:max-lg:right-auto sm:max-lg:w-max sm:max-lg:max-w-[calc(100%-6rem)] sm:max-lg:-translate-x-1/2',
    )}>
      <div className={cn('mx-auto flex h-full max-w-[1400px] items-center gap-4', chartWorkspace ? 'px-3 lg:px-8' : 'px-4 md:px-8')}>
        <HomeLink version={version} />

        {chartWorkspace && !pickerShown && <span className="hidden text-sm font-medium sm:block lg:hidden">{t('nav.chart')}</span>}
        <div className="hidden min-w-0 flex-1 items-center justify-center gap-1 lg:flex">
          <NavLinks layout="row" />
          <ToolsNav layout="row" />
        </div>

        <div className="ml-auto flex min-w-0 items-center gap-2 lg:ml-0">
          <NavAlarmBell />
          <NewsButton />
          <SettingsButton />
          <HeaderMenu />
          <DropdownMenu
            label={t('nav.menu')}
            hint={t('nav.menu.hint')}
            icon={<Menu size={16} />}
            size="icon-sm"
            className="lg:hidden"
            panelClassName="w-60"
            triggerProps={{ 'data-testid': 'nav-menu' }}
          >
            <div data-testid="nav-menu-panel">
              <DropdownMenuGroup className="space-y-0.5">
                <NavLinks layout="panel" />
                <ToolsNav layout="panel" />
              </DropdownMenuGroup>
            </div>
          </DropdownMenu>
        </div>
      </div>
    </nav>
  );
}
