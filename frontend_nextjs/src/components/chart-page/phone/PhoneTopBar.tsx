'use client';

import type { ReactNode } from 'react';
import { Menu, Star } from 'lucide-react';
import { useT } from '@/i18n';
import { APP_NAME } from '@/lib/appName';
import { cn } from '@/lib/utils';
import { usePhoneFrameStore } from '@/store/usePhoneFrameStore';
import { PhoneButton } from './PhoneButton';

export interface PhoneTopBarProps {
  account: ReactNode;
  symbol?: ReactNode;
  favorite?: ReactNode;
  alarm: ReactNode;
  /** Zeile 2: Zeiteinheiten mit „Diğer“, Suche, Tabelle */
  timeframes?: ReactNode;
  /** Zeile 3: Formationen (rollen waagerecht) und Bedingungen */
  forms?: ReactNode;
  conditions?: ReactNode;
  /** Zeile 4: Zeitraum, Zeitpunkt, Bild, Lizenz */
  range: ReactNode;
  moment?: ReactNode;
}

/**
 * Obere Tasten des Telefons (UI-39): vier Zeilen im Hochformat; im Querformat ab 640 px stehen je zwei nebeneinander, damit dem Chart Höhe bleibt.
 * Die erste Bildschirmzeile lässt rechts Platz für die orange Taste (PhoneToggle).
 */
export function PhoneTopBar({ account, symbol, favorite, alarm, timeframes, forms, conditions, range, moment }: PhoneTopBarProps) {
  const row = 'flex h-[34px] min-w-0 items-stretch gap-1.5';
  return (
    <div className="grid grid-cols-1 gap-1.5 border-b border-border bg-card p-2 [&>*:first-child]:pr-[50px] short:min-[640px]:grid-cols-2 short:min-[640px]:[&>*:first-child]:pr-0 short:min-[640px]:[&>*:nth-child(2)]:pr-[50px]" data-testid="chart-topbar">
      <div className={row} data-testid="chart-topbar-row1"><MenuButton />{symbol}{favorite}{account}{alarm}</div>
      {timeframes && <div className={row}>{timeframes}</div>}
      {(forms || conditions) && (
        <div className={row}>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="formation-forms">{forms}</div>
          {conditions}
        </div>
      )}
      <div className={row}>{range}{moment}</div>
    </div>
  );
}

/** Kopfleiste der Kontowahl (ACC-15): nur Menü und Name der App; die übrigen Tasten brauchen ein Konto */
export function PhoneStartBar() {
  return (
    <div className="flex items-center gap-2.5 border-b border-border bg-card p-2" data-testid="phone-start-bar">
      <MenuButton />
      <span className="truncate text-sm font-semibold tracking-tight">{APP_NAME}</span>
    </div>
  );
}

function MenuButton() {
  const t = useT();
  const { menuOpen, setMenuOpen } = usePhoneFrameStore();
  return (
    <PhoneButton kind="top" id="menu" icon={<Menu aria-hidden="true" />} active={menuOpen} hint={t('phone.menu.hint')} aria-expanded={menuOpen} data-testid="phone-menu" onClick={() => setMenuOpen(!menuOpen)}>
      {/* Die Punkte der Tasten im Menü (Verbindung, baldige Nachricht) scheinen hier durch, solange es zu ist */}
      <span aria-hidden="true" className={cn('absolute right-1.5 top-1 hidden size-2 rounded-full bg-warning', '[[data-chart-page]:has([data-testid=news-dot])_&]:block [[data-chart-page]:has([data-testid=connection-chip-dot])_&]:block')} />
    </PhoneButton>
  );
}

/** Stern neben dem Produkt: Favorit setzen oder entfernen (am Desktop die Fahne im Produktfeld) */
export function PhoneFavorite({ symbol, active, onToggle }: { symbol: string | null; active: boolean; onToggle: () => void }) {
  const t = useT();
  const hint = active ? 'formation.favorite.remove.hint' : 'formation.favorite.add.hint';
  return (
    <PhoneButton kind="top" id="favorite" icon={<Star aria-hidden="true" className={cn(active && 'fill-primary text-primary')} />} active={active} disabled={!symbol} hint={t(symbol ? hint : 'phone.favorite.off.hint')} aria-label={symbol ? t(active ? 'formation.favorite.remove' : 'formation.favorite.add', { symbol }) : t('phone.favorite')} aria-pressed={active} data-testid="phone-favorite" onClick={onToggle} />
  );
}
