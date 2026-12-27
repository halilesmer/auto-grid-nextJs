'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { claimEscape } from '@/components/ui/modal';
import { InfoHint } from '@/components/ui/tooltip';
import { LOCALE_NAMES, useFormat, useLocale, useT, type MessageKey } from '@/i18n';
import { matchRange, normalizeSearch } from '@/lib/chart-workspace/settingsSearch';
import { effectiveDelayMs } from '@/lib/userPrefs';
import { SETTINGS_INDEX, type SettingsEntry } from '@/lib/settingsIndex';
import { cn } from '@/lib/utils';
import { useChartPrefsStore } from '@/store/useChartPrefsStore';
import { useChartWorkspaceStore } from '@/store/useChartWorkspaceStore';
import { useConnectionStore } from '@/store/useConnectionStore';
import { useCustomColorsStore } from '@/store/useCustomColorsStore';
import { useEnteredPrefsStore } from '@/store/useEnteredPrefsStore';
import { useNewsStore } from '@/store/useNewsStore';
import type { SettingsSection } from '@/store/useSettingsDialogStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useToastSeconds } from '@/store/useToastPrefsStore';
import { useTooltipPrefsStore } from '@/store/useTooltipPrefsStore';

/** Sonuçta yazan güncel değer: yalnız tarayıcıda hazır duran kişisel ayarlar ve bağlantı durumu (1227-A3.1). */
function useValues(): Partial<Record<string, string>> {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const theme = useThemeStore((s) => s.theme);
  const delay = useTooltipPrefsStore((s) => s.delay);
  const hold = useTooltipPrefsStore((s) => s.hold);
  const toast = useToastSeconds();
  const alerts = useNewsStore((s) => s.alerts);
  const tf = useChartPrefsStore((s) => s.tf);
  const colors = useCustomColorsStore((s) => s.colors.length);
  const osc = useChartWorkspaceStore((s) => s.oscScope);
  const ratio = useEnteredPrefsStore((s) => s.ratio);
  const status = useConnectionStore((s) => s.status);
  const seconds = (ms: number) => `${f.number(ms / 1000, { maximumFractionDigits: 2 })} ${t('sdlg.unit.sec')}`;
  const delayMs = effectiveDelayMs(delay);
  const alert = (i: 0 | 1) => (alerts.alerts[i].on ? t('sdlg.find.minutes', { n: alerts.alerts[i].minutes }) : t('sdlg.find.off'));
  return {
    language: LOCALE_NAMES[locale],
    theme: t(`common.theme.${theme}`),
    delay: delayMs === 0 ? t('sdlg.delay.instant') : seconds(delayMs),
    hold: hold.mode === 'pointer' ? t('sdlg.hold.pointer') : seconds(hold.ms),
    toast: toast === 0 ? t('sdlg.toast.until') : t('sdlg.toast.sec', { n: toast }),
    alert1: alert(0),
    alert2: alert(1),
    chartTf: tf,
    chartColors: t('sdlg.find.colors', { n: colors }),
    oscillators: t(`sdlg.osc.${osc}`),
    matchRatio: f.number(ratio),
    connStatus: t(`connection.status.${status}`),
  };
}

export interface SearchResult extends SettingsEntry {
  name: string;
  path: string;
}

/** Görünen bölümlerdeki ayarlardan sorguya uyanlar, menü sırasıyla; adı uyanlar kendi bölümünde öne gelir. */
export function useSettingsResults(query: string, sections: SettingsSection[]): SearchResult[] {
  const t = useT();
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return sections.flatMap((section) =>
    SETTINGS_INDEX.filter((e) => e.section === section)
      .map((e) => {
        const name = t(e.title, e.params);
        const sectionName = t(`sdlg.sec.${e.section}` as MessageKey);
        const tabName = e.tab ? t(`sdlg.tab.${e.tab}` as MessageKey) : '';
        const path = tabName && tabName !== name ? `${sectionName} › ${tabName}` : sectionName;
        const all = normalizeSearch([name, sectionName, tabName, e.desc ? t(e.desc, e.params) : '', t(`sdlg.find.kw.${e.id}` as MessageKey)].join(' '));
        const inName = words.every((w) => normalizeSearch(name).includes(w));
        return { ...e, name, path, rank: inName ? 0 : 1, found: words.every((w) => all.includes(w)) };
      })
      .filter((e) => e.found)
      .sort((a, b) => a.rank - b.rank),
  );
}

function Name({ text, query }: { text: string; query: string }) {
  const range = matchRange(text, normalizeSearch(query).split(/\s+/).filter(Boolean)[0] ?? '');
  if (!range) return text;
  return <>{text.slice(0, range[0])}<mark className="rounded-sm bg-primary/20 text-inherit">{text.slice(...range)}</mark>{text.slice(range[1])}</>;
}

/** Arama kutusu ve sonuç listesi; sorgu varken liste, bölüm menüsünün yerine geçer. Yalnız masaüstünde görünür. */
export default function SettingsSearch({ query, onQuery, results, onPick }: { query: string; onQuery: (q: string) => void; results: SearchResult[]; onPick: (e: SearchResult) => void }) {
  const t = useT();
  const values = useValues();
  const listId = useId();
  const [selected, setSelected] = useState(0);
  const current = Math.min(selected, results.length - 1);
  const list = useRef<HTMLDivElement>(null);
  const change = (q: string) => {
    setSelected(0);
    list.current?.scrollTo({ top: 0 });
    onQuery(q);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      // İlk Escape yalnız aramayı siler; pencereyi ikincisi kapatır
      if (!query) return;
      claimEscape(e);
      change('');
      return;
    }
    if (!results.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = (current + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
      setSelected(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onPick(results[current]);
    }
  };

  return (
    <>
      <div data-tooltip-scope className="relative mx-4 mt-1 flex shrink-0 items-center max-md:hidden">
        <Search className="pointer-events-none absolute left-3 size-4 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          role="combobox"
          aria-expanded={results.length > 0}
          aria-controls={results.length ? listId : undefined}
          aria-activedescendant={results.length ? `${listId}-${current}` : undefined}
          aria-label={t('sdlg.find.label')}
          placeholder={t('sdlg.find.placeholder')}
          data-testid="settings-search-input"
          value={query}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKey}
          className="h-10 w-full min-w-0 rounded-lg border border-border bg-background pl-9 pr-10 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
        />
        {query ? (
          <Button size="icon-sm" variant="ghost" wrapperClassName="absolute right-1" hint={t('sdlg.find.clear.hint')} aria-label={t('sdlg.find.clear')} data-testid="settings-search-clear" onClick={() => change('')}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        ) : (
          <span className="absolute right-3 flex">
            <InfoHint hint={t('sdlg.find.hint')} />
          </span>
        )}
      </div>
      {query.trim() !== '' && (
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 max-md:hidden" data-testid="settings-results">
          {results.length === 0 ? (
            <p className="px-2 py-4 text-[13px] leading-relaxed text-muted-foreground" role="status" data-testid="settings-search-empty">{t('sdlg.find.none', { q: query.trim() })}</p>
          ) : (
            <>
              <p className="px-2 pt-3 text-xs text-muted-foreground" role="status">{t('sdlg.find.count', { n: results.length })}</p>
              <div id={listId} role="listbox" aria-label={t('sdlg.find.label')} className="flex flex-col gap-0.5">
                {results.map((r, i) => (
                  <div key={r.id} role="presentation" className="flex flex-col">
                    {r.section !== results[i - 1]?.section && (
                      <span className="mx-2 mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground" aria-hidden="true">
                        {t(`sdlg.sec.${r.section}` as MessageKey)}
                      </span>
                    )}
                    <Button
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === current}
                      tabIndex={-1}
                      // Odak kutuda kalır: tıklamadan sonra da ↑↓ ve ilk Escape çalışır
                      onMouseDown={(e) => e.preventDefault()}
                      variant="ghost"
                      wrapperClassName="w-full"
                      hint={t('sdlg.find.go.hint')}
                      data-testid={`settings-result-${r.id}`}
                      onClick={() => {
                        setSelected(i);
                        onPick(r);
                      }}
                      className={cn('h-auto w-full flex-col items-start gap-0.5 whitespace-normal px-3 py-2 text-left sm:h-auto sm:gap-0.5 sm:px-3', i === current && 'bg-primary/15')}
                    >
                      <span className="text-sm font-normal text-foreground"><Name text={r.name} query={query} /></span>
                      <span className="text-xs font-normal text-muted-foreground">{values[r.id] ? `${r.path} · ${values[r.id]}` : r.path}</span>
                    </Button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Seçilen ayarı bölümde işaretler (`data-search-hit`) ve görünür yere getirir. Satır sonradan çizilebilir
 * (durum okunurken) ya da yeniden kurulabilir; bu yüzden bölüm izlenir.
 */
export function useSearchHit(body: RefObject<HTMLElement | null>, hit: { anchor: string; n: number } | null) {
  useEffect(() => {
    const root = body.current;
    if (!hit || !root) return;
    let marked: HTMLElement | null = null;
    let scrolled = false;
    const mark = () => {
      const el = root.querySelector<HTMLElement>(hit.anchor);
      if (!el || el === marked) return;
      marked = el;
      el.dataset.searchHit = 'true';
      if (!scrolled) el.scrollIntoView({ block: 'center' });
      scrolled = true;
    };
    mark();
    const observer = new MutationObserver(mark);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (marked) delete marked.dataset.searchHit;
    };
  }, [body, hit]);
}
