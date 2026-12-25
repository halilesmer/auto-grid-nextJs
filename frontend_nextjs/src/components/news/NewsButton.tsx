'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLocale, useT } from '@/i18n';
import { useNewsCurrencies } from '@/hooks/useNewsCurrencies';
import { isSoon, minutesUntil, nextEvent } from '@/lib/news';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/store/useConnectionStore';
import { PhoneSheetHeader, PhoneSheetProvider, useSheetFocus } from '@/components/ui/phone-sheet';
import { useNewsStore } from '@/store/useNewsStore';
import NewsCard from './NewsCard';
import { useDuration } from './NewsRow';

/** Yönetim sayfaları: işlem sayfası değil, düğme gösterilmez (S0.5). */
const HIDDEN_PATHS = ['/vps', '/users'];
const POLL_MS = 60_000;
const PANEL_WIDTH = 332;
/** Hesap değişiminde ayarların ve süzgecin oturması için bekleme; tek istek */
const SETTLE_MS = 700;

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function NewsButtonInner({ inline }: { /** Telefon (UI-39): Zeile im App-Menü; die Karte ist ein Blatt von unten */ inline: boolean }) {
  const t = useT();
  const locale = useLocale();
  const dur = useDuration();
  const nowMs = useNow(30_000);
  const [open, setOpen] = useState(() => useNewsStore.getState().focusRequest !== null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const connected = useConnectionStore((s) => s.status === 'connected');
  const { filter, events, available, stale, failed, accountId } = useNewsStore();
  const { selectedAccount, accountsSettled, derived, currenciesKey: ccyKey } = useNewsCurrencies();
  // Kontolar gelmeden istek gitmez (hesap seçimi birkaç yüz ms sonra oturur)
  const ready = connected && accountsSettled && accountId === selectedAccount;
  // Süzgeç içeriği: kimlik değil değer değişince yeniden istenir (hesap değişiminde GET yanıtı aynı süzgeci yazınca çift istek olmasın)
  const filterKey = JSON.stringify(filter);

  const refresh = useCallback(() => useNewsStore.getState().fetchEvents({ lang: locale, currencies: ccyKey ? ccyKey.split(',') : [] }), [locale, ccyKey]);

  // Hesap değişince önce Para birimleri (ayarlar) ve süzgeç oturur, sonra tek istek gider
  useEffect(() => {
    if (!ready) return;
    const first = setTimeout(() => void refresh(), SETTLE_MS);
    const id = setInterval(() => void refresh(), POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [ready, refresh, filterKey]);

  // Bildirime tıklanınca kart açılır
  useEffect(
    () =>
      useNewsStore.subscribe((state, prev) => {
        if (state.focusRequest && state.focusRequest !== prev.focusRequest) setOpen(true);
      }),
    [],
  );
  useEffect(() => {
    if (!open) useNewsStore.getState().clearFocus();
  }, [open]);

  // Kart: üst-katman (popover) + sabit konum; nav'daki backdrop-filter fixed çocukları kendine bağlar
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const anchor = wrapRef.current;
    if (!open || !panel || !anchor) return;
    const place = () => {
      try {
        if (!panel.matches(':popover-open')) panel.showPopover();
      } catch {
        /* popover API yok: fixed kalır */
      }
      if (inline) {
        panel.style.cssText = `left:0;right:0;bottom:0;top:auto;width:100%;max-width:100%;max-height:min(35rem,${window.innerHeight - 52}px)`;
        return;
      }
      const a = anchor.getBoundingClientRect();
      const width = Math.min(PANEL_WIDTH, window.innerWidth - 16);
      const left = Math.max(8, Math.min(a.right - width, window.innerWidth - width - 8));
      const top = a.bottom + 8;
      panel.style.width = `${width}px`;
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.maxHeight = `${Math.max(160, Math.min(560, window.innerHeight - top - 8))}px`;
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, inline]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!wrapRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="tooltip"]')) return;
      e.preventDefault();
      setOpen(false);
      wrapRef.current?.querySelector('button')?.focus();
    };
    const press = inline ? 'pointerdown' : 'mousedown';
    document.addEventListener(press, onDown, inline);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener(press, onDown, inline);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, inline]);

  useSheetFocus(open && inline, panelRef, () => wrapRef.current?.querySelector('button'));

  const next = connected && available && !failed ? nextEvent(events, nowMs) : null;
  const soon = !!next && isSoon(next, nowMs) && !stale;
  const dim = !connected || !available || failed || stale;
  const label = next ? `${next.currency ?? ''} ${dur(minutesUntil(next, nowMs))}` : t('news.button');

  return (
    <div className={cn('relative', inline ? 'min-w-0' : 'shrink-0')} ref={wrapRef} data-testid="news-wrap">
      <Button
        variant="outline"
        size="sm"
        wrapperClassName={inline ? 'w-full' : undefined}
        hint={t('news.button.hint')}
        aria-label={t('news.button')}
        aria-expanded={open}
        data-testid="news-button"
        data-soon={soon ? 'true' : undefined}
        data-dim={dim ? 'true' : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'relative px-2 text-[11px] tabular-nums',
          inline ? 'h-11 w-full justify-start gap-2 text-sm' : 'max-sm:size-7 max-sm:px-0 sm:px-2.5',
          soon && 'border-warning/55 bg-warning/15 text-warning hover:bg-warning/20',
          dim && 'text-muted-foreground opacity-70',
        )}
      >
        <CalendarClock size={15} aria-hidden="true" />
        {/* lg–xl: nur Symbol, sonst drängt die Geri-sayım (z. B. „USD 19 sa 45 dk“) die Menüpunkte zusammen (UI-23, 1024 px) */}
        <span className={inline ? 'truncate' : 'hidden sm:inline lg:hidden xl:inline'} data-testid="news-button-label">{label}</span>
        {soon && <span data-testid="news-dot" className="absolute -right-0.5 -top-0.5 size-2 rounded-full border-2 border-background bg-warning" />}
      </Button>
      {open && (
        <div
          ref={panelRef}
          popover="manual"
          role="dialog"
          aria-label={t('news.title')}
          data-testid="news-card"
          data-phone-sheet={inline ? '' : undefined}
          tabIndex={inline ? -1 : undefined}
          className={cn(inline && '[&]:rounded-b-none [&]:rounded-t-2xl', 'fixed inset-auto m-0 flex flex-col overflow-hidden rounded-xl border border-border bg-popover p-0 text-[11px] leading-snug text-popover-foreground shadow-[0_22px_56px_rgb(0_0_0/.42),0_4px_14px_rgb(0_0_0/.28)]')}
        >
          {inline && <PhoneSheetHeader title={t('news.title')} onClose={() => setOpen(false)} />}
          {/* Blatt: alles unter dem Kopf rollt (quer ist es niedrig) */}
          <div className={inline ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]' : 'contents'} data-testid="news-scroll">
            <PhoneSheetProvider value={inline}><NewsCard nowMs={nowMs} connected={connected} derivedCurrencies={derived} onRetry={() => void refresh()} /></PhoneSheetProvider>
          </div>
        </div>
      )}
    </div>
  );
}

export default function NewsButton({ inline = false }: { inline?: boolean } = {}) {
  const pathname = usePathname();
  if (HIDDEN_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  return <NewsButtonInner inline={inline} />;
}
