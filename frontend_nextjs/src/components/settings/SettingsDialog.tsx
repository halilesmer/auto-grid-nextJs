'use client';

import { WindowGrip } from '@/components/ui/window-move';
import { useRef, useState, type KeyboardEvent } from 'react';
import { Bell, ChartCandlestick, ListChecks, Wallet, Ruler, ChevronLeft, ChevronRight, ExternalLink, Lock, Palette, Bot, Link2, Server, Users, X, type LucideIcon } from 'lucide-react';
import { VERSION } from '@/app/version';
import SystemModals from '@/components/layout/SystemModals';
import { Modal } from '@/components/ui/modal';
import { StatusDot } from '@/components/ui/status-dot';
import { Tooltip } from '@/components/ui/tooltip';
import { useSystemActions } from '@/hooks/useSystemActions';
import { LOCALE_NAMES, useFormat, useLocale, useT, type MessageKey } from '@/i18n';
import { activeMinutes } from '@/lib/newsAlerts';
import { effectiveDelayMs } from '@/lib/userPrefs';
import { cn } from '@/lib/utils';
import { rulesDiffCount } from '@/lib/formation/rules';
import { useAccountStore } from '@/store';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useAuthStore, useIsAdmin } from '@/store/useAuthStore';
import { useChartPrefsStore } from '@/store/useChartPrefsStore';
import { useConnectionStore, type ConnectionStatus } from '@/store/useConnectionStore';
import { useEnteredPrefsStore } from '@/store/useEnteredPrefsStore';
import { useCustomColorsStore } from '@/store/useCustomColorsStore';
import { useNewsCurrencies } from '@/hooks/useNewsCurrencies';
import { useNewsStore } from '@/store/useNewsStore';
import { useSettingsDialogStore, type SettingsSection } from '@/store/useSettingsDialogStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useTooltipPrefsStore } from '@/store/useTooltipPrefsStore';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';
import AccountsSection from './AccountsSection';
import AppearanceSection from './AppearanceSection';
import ConnectionBanner from './ConnectionBanner';
import { FAULTY_STATUSES } from './parts';
import ChartSection from './ChartSection';
import ConnectionSection from './ConnectionSection';
import SettingsSearch, { useSearchHit, useSettingsResults, type SearchResult } from './SettingsSearch';
import NotificationsSection, { NOTIFICATION_TABS, type NotificationsTab } from './NotificationsSection';
import LinkSection from './LinkSection';
import SystemSection, { SYSTEM_TABS, type SystemTab } from './SystemSection';
import EnteredSection from './EnteredSection';
import FormationRulesSection, { FORMATION_RULES_TABS, type FormationRulesTab } from './FormationRulesSection';

type SectionTab = NotificationsTab | SystemTab | FormationRulesTab;
/** Sekmeli bölümler ve sekme sırası; sekme etiketi `sdlg.tab.<kimlik>`, ipucu `.hint`. */
const SECTION_TABS: Partial<Record<SettingsSection, readonly SectionTab[]>> = {
  notifications: NOTIFICATION_TABS,
  system: SYSTEM_TABS,
  formationRules: FORMATION_RULES_TABS,
};

/** Sekme çubuğunun erişilebilir adı; listede olmayan bölüm (Bildirimler) varsayılanı kullanır */
const TABS_ARIA: Partial<Record<SettingsSection, MessageKey>> = { system: 'sdlg.sys.tabs.aria', formationRules: 'sdlg.frules.tabs.aria' };

interface SectionDef {
  id: SettingsSection;
  icon: LucideIcon;
  /** Sağ üstteki rozet: saklama yerini söyler. */
  badge: 'user' | 'device' | 'vps' | 'account' | 'admin';
  /** Sayfaya götüren bölümler (listede ↗ simgesi). */
  link?: boolean;
}
interface GroupDef {
  id: 'personal' | 'device' | 'account' | 'admin';
  admin?: boolean;
  sections: SectionDef[];
}

const GROUPS: GroupDef[] = [
  {
    id: 'personal',
    sections: [
      { id: 'appearance', icon: Palette, badge: 'user' },
      { id: 'notifications', icon: Bell, badge: 'user' },
      { id: 'chart', icon: ChartCandlestick, badge: 'user' },
      { id: 'formationRules', icon: Ruler, badge: 'user' },
      { id: 'entered', icon: ListChecks, badge: 'user' },
    ],
  },
  { id: 'device', sections: [{ id: 'connection', icon: Link2, badge: 'device' }] },
  {
    id: 'account',
    sections: [
      { id: 'accounts', icon: Wallet, badge: 'vps' },
      { id: 'robot', icon: Bot, badge: 'account', link: true },
    ],
  },
  {
    id: 'admin',
    admin: true,
    sections: [
      { id: 'users', icon: Users, badge: 'admin', link: true },
      { id: 'system', icon: Server, badge: 'admin' },
    ],
  },
];

const DOT_TONE: Record<ConnectionStatus, 'success' | 'danger' | 'warning' | 'neutral'> = {
  unconfigured: 'neutral',
  checking: 'neutral',
  connected: 'success',
  unauthorized: 'warning',
  unreachable: 'danger',
  insecure: 'danger',
};

const BADGE_TONE: Record<SectionDef['badge'], string> = {
  user: 'border-secondary/60 text-secondary',
  device: 'border-border text-muted-foreground',
  account: 'border-border text-muted-foreground',
  vps: 'border-secondary/60 text-secondary',
  admin: 'border-warning/50 text-warning',
};

function useSummary(): Record<SettingsSection, string | null> {
  const t = useT();
  const locale = useLocale();
  const theme = useThemeStore((s) => s.theme);
  const delay = useTooltipPrefsStore((s) => s.delay);
  const status = useConnectionStore((s) => s.status);
  const alerts = useNewsStore((s) => s.alerts);
  const { currencies } = useNewsCurrencies();
  const chartTf = useChartPrefsStore((s) => s.tf);
  const colorCount = useCustomColorsStore((s) => s.colors.length);
  const delayMs = effectiveDelayMs(delay);
  const enteredRatio = useFormat().number(useEnteredPrefsStore((s) => s.ratio));
  const accountCount = useAccountStore((s) => s.accounts.length);
  const ruleDiff = useAnalysisPrefsStore((s) => rulesDiffCount(s.formationRules));
  return {
    appearance: t('sdlg.sum.appearance', {
      lang: LOCALE_NAMES[locale],
      theme: t(`common.theme.${theme}`),
      delay: delayMs === 0 ? t('sdlg.sum.delay.instant') : t('sdlg.sum.delay.ms', { ms: delayMs }),
    }),
    notifications: t('sdlg.sum.notifications', { n: activeMinutes(alerts).length, list: currencies.join(', ') || '–' }),
    chart: t('sdlg.sum.chart', { tf: chartTf, n: colorCount }),
    entered: t('sdlg.sec.entered.summary', { ratio: enteredRatio }),
    formationRules: ruleDiff > 0 ? t('sdlg.frules.diff', { count: ruleDiff }) : t('sdlg.sum.formationRules.same'),
    connection: t(`connection.status.${status}`),
    accounts: t('sdlg.sum.accounts', { n: accountCount }),
    robot: t('sdlg.robot.summary'),
    users: null,
    system: VERSION,
  };
}

function footState(values: (string | undefined)[]): 'failed' | 'saving' | 'ok' {
  if (values.includes('failed')) return 'failed';
  return values.includes('saving') ? 'saving' : 'ok';
}

const FOOT_TONE = { failed: 'danger', saving: 'neutral', ok: 'success' } as const;

function CloseButton({ className }: { className?: string }) {
  const t = useT();
  const hide = useSettingsDialogStore((s) => s.hide);
  return (
    <Tooltip content={t('ui.close.hint')} className={className}>
      <button
        type="button"
        onClick={hide}
        aria-label={t('sdlg.close')}
        className="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:size-9"
      >
        <X className="size-5 md:size-4" />
      </button>
    </Tooltip>
  );
}

/**
 * Kapsamlı ayar penceresi (plan 1114-A4, S1). Solda gruplu menü, sağda bölüm; telefonda tam ekran: önce bölüm listesi
 * (altında mevcut değerin özeti), dokununca bölüm, "‹ Ayarlar" geri götürür. Kişisel ayarlar anında kaydedilir (USR-09).
 */
export default function SettingsDialog() {
  const t = useT();
  const open = useSettingsDialogStore((s) => s.open);
  const section = useSettingsDialogStore((s) => s.section);
  const hide = useSettingsDialogStore((s) => s.hide);
  const setSection = useSettingsDialogStore((s) => s.setSection);
  const isAdmin = useIsAdmin();
  const summary = useSummary();
  const connStatus = useConnectionStore((s) => s.status);
  const connHydrated = useConnectionStore((s) => s.hydrated);
  const system = useSystemActions();
  const prefStatus = useUserPrefsStore((s) => s.status);
  const [tabState, setTab] = useState<{ section: string; tab: SectionTab }>({ section: '', tab: 'general' });
  // Kurzweg aus der Formationskarte: sein Tab gilt einmal (Zustand beim Zeichnen angleichen statt in einem Effekt)
  const ruleTarget = useSettingsDialogStore((s) => s.ruleTarget);
  const [seenTarget, setSeenTarget] = useState(ruleTarget);
  if (ruleTarget !== seenTarget) {
    setSeenTarget(ruleTarget);
    if (ruleTarget) setTab({ section: 'formationRules', tab: ruleTarget.tab });
  }
  // FRM-83: Sprung in eine Registerkarte (z. B. von der gesperrten Telegram-Spalte); gilt einmal pro Aufruf
  const tabTarget = useSettingsDialogStore((s) => s.tabTarget);
  const [seenTabTarget, setSeenTabTarget] = useState(tabTarget);
  if (tabTarget !== seenTabTarget) {
    setSeenTabTarget(tabTarget);
    if (tabTarget) setTab({ section: tabTarget.section, tab: tabTarget.tab as SectionTab });
  }

  // Kimlik bilinmiyorsa (worker kapalı ya da bağlı değil) yalnız „VPS ve sistem“ açılabilir: ölü worker'ı SSH ile
  // ayağa kaldırmak için eski /vps sayfası gibi. Gerçek yetkiyi worker (403) ve yerel SSH rotası denetler.
  const identityUnknown = useAuthStore((st) => st.me === null);
  const systemOnly = !isAdmin && identityUnknown && section === 'system';
  const groups = GROUPS.flatMap((g) => {
    if (!g.admin || isAdmin) return [g];
    return systemOnly ? [{ ...g, sections: g.sections.filter((x) => x.id === 'system') }] : [];
  });
  const all = groups.flatMap((g) => g.sections);
  // Masaüstünde ilk bölüm açık gelir; yetkisiz bölüm (admin değil) asla gösterilmez
  const active = all.find((s) => s.id === section) ?? all[0];

  // Arama (UI-42): yalnız menüde görünen bölümler aranır; pencere yeniden açılınca kutu boştur
  const [query, setQuery] = useState('');
  const [hit, setHit] = useState<{ section: SettingsSection; tab?: string; anchor: string; n: number } | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setQuery('');
    setHit(null);
  }
  const results = useSettingsResults(query, all.map((s) => s.id));
  const body = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== '';
  const changeQuery = (q: string) => {
    setQuery(q);
    setHit(null);
  };
  const pick = (r: SearchResult) => {
    if (r.tab) setTab({ section: r.section, tab: r.tab as SectionTab });
    setSection(r.section);
    setHit((h) => ({ section: r.section, tab: r.tab, anchor: r.anchor, n: (h?.n ?? 0) + 1 }));
  };

  // Sekme bölüm değişince başa döner
  const sectionTabs = SECTION_TABS[active.id] ?? [];
  const tab: SectionTab = tabState.section === active.id ? tabState.tab : (sectionTabs[0] ?? 'general');
  useSearchHit(body, hit && hit.section === active.id && (!hit.tab || hit.tab === tab) ? hit : null);
  const foot = footState(Object.values(prefStatus));
  // Formasyon kuralları değişikliği anında değil „Uygula“ ile kaydeder: „anında kaydedilir“ satırı orada yanlış olurdu
  const footKey = foot === 'ok' && active.id === 'formationRules' ? 'sdlg.foot.ok.formationRules' : (`sdlg.foot.${foot}` as const);

  // Sekmeler (WAI-ARIA): ← → döner, Home/End uçlara gider; odak ve seçim birlikte taşınır
  const tabId = (id: SectionTab) => `settings-tab-${id}`;
  // Sistem bölümünde tek panel var (yalnız seçili sekme görünür); sekmeler hep aynı panele işaret eder
  const panelId = (id: SectionTab) => ((SYSTEM_TABS as readonly string[]).includes(id) ? 'settings-tabpanel-system' : `settings-tabpanel-${id}`);
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return; // tarayıcı kısayollarını yutma
    const last = sectionTabs.length - 1;
    const n = sectionTabs.length;
    const targets: Record<string, number> = { ArrowRight: (index + 1) % n, ArrowLeft: (index - 1 + n) % n, Home: 0, End: last };
    const next = targets[e.key] ?? -1;
    if (next < 0) return;
    e.preventDefault();
    setTab({ section: active.id, tab: sectionTabs[next] });
    document.getElementById(tabId(sectionTabs[next]))?.focus();
  };

  return (
    <>
      <Modal
        windowId="app-settings"
        open={open}
        onClose={hide}
        chrome={false}
        mobileFull
        label={t('sdlg.title')}
        className="flex h-[min(780px,calc(100dvh-2rem))] max-w-5xl overflow-hidden p-0"
      >
        <div className="flex min-h-0 w-full flex-col bg-background md:flex-row" data-testid="settings-dialog">
          <aside
            className={cn(
              'flex min-h-0 shrink-0 flex-col bg-card md:w-72 md:border-r md:border-border',
              section ? 'max-md:hidden' : 'max-md:flex-1',
            )}
          >
            <div data-window-header className="flex items-center justify-between border-b border-border py-3 pl-5 pr-3 md:border-0 md:px-4 md:pb-2 md:pt-6">
              <div className="flex items-center gap-2"><WindowGrip className="-ml-1" /><h2 className="text-[22px] font-bold md:text-xl">{t('sdlg.title')}</h2></div>
              <CloseButton className="md:hidden" />
            </div>
            <SettingsSearch query={query} onQuery={changeQuery} results={results} onPick={pick} />
            <nav aria-label={t('sdlg.nav.aria')} className={cn('min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-4 pb-6 pt-2', searching ? 'hidden max-md:flex' : 'flex')} data-testid="settings-nav">
              {groups.map((g) => (
                <div key={g.id} className="flex flex-col gap-1" data-testid={`settings-group-${g.id}`}>
                  <div className="mx-1 mb-1 mt-4 flex items-center justify-between gap-2">
                    <span className={cn('text-[11px] font-semibold tracking-wider', g.admin ? 'text-warning' : 'text-muted-foreground')}>
                      {t(`sdlg.group.${g.id}`)}
                    </span>
                    {g.id === 'personal' && (
                      <span className="text-[11px] text-secondary md:hidden">{t('sdlg.group.personal.owner')}</span>
                    )}
                  </div>
                  <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card max-md:divide-y max-md:divide-border/60 md:gap-0.5 md:border-0 md:bg-transparent">
                    {g.sections.map((s) => {
                      const Icon = s.icon;
                      const current = s.id === active.id;
                      const sum = summary[s.id];
                      return (
                        <Tooltip key={s.id} content={t(`sdlg.sec.${s.id}.hint`)} className="w-full">
                          <button
                            type="button"
                            aria-current={current ? 'page' : undefined}
                            data-testid={`settings-nav-${s.id}`}
                            onClick={() => setSection(s.id)}
                            className={cn(
                              'flex min-h-14 w-full cursor-pointer items-center gap-3.5 px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-10 md:rounded-lg md:px-3',
                              current ? 'md:bg-primary/15 md:font-semibold md:text-primary' : 'text-foreground md:hover:bg-accent',
                            )}
                          >
                            <Icon size={18} className="shrink-0 text-muted-foreground md:text-current" aria-hidden="true" />
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate">{t(`sdlg.sec.${s.id}` as MessageKey)}</span>
                              {sum && (
                                <span className="truncate text-[13px] font-normal text-muted-foreground md:hidden" data-testid={`settings-sum-${s.id}`}>
                                  {sum}
                                </span>
                              )}
                            </span>
                            {s.badge === 'user' && (FAULTY_STATUSES.includes(connStatus) || (connStatus === 'unconfigured' && connHydrated && s.id !== 'appearance')) && (
                              <Tooltip content={t('sdlg.nav.lock.hint')}>
                                <span data-testid={`settings-nav-lock-${s.id}`} className="shrink-0 text-muted-foreground">
                                  <Lock size={14} aria-hidden="true" />
                                  <span className="sr-only">{t('sdlg.ro')}</span>
                                </span>
                              </Tooltip>
                            )}
                            {s.id === 'connection' && connHydrated && (
                              <Tooltip content={t(`connection.status.${connStatus}`)}>
                                <span data-testid="settings-nav-dot" data-status={connStatus} className="shrink-0">
                                  <StatusDot tone={DOT_TONE[connStatus]} pulse={connStatus === 'checking'} />
                                  <span className="sr-only">{t(`connection.status.${connStatus}`)}</span>
                                </span>
                              </Tooltip>
                            )}
                            {s.link ? (
                              <ExternalLink size={16} className="shrink-0 text-muted-foreground md:hidden" aria-hidden="true" />
                            ) : (
                              <ChevronRight size={18} className="shrink-0 text-muted-foreground md:hidden" aria-hidden="true" />
                            )}
                          </button>
                        </Tooltip>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </aside>

          <div className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col', !section && 'max-md:hidden')} data-testid="settings-pane" data-section={active.id}>
            <div className="shrink-0 border-b border-border px-5 pb-4 md:px-10 md:pb-5 md:pt-7">
              <div className="flex items-center justify-between py-2 md:hidden">
                <Tooltip content={t('sdlg.back.hint')}>
                  <button
                    type="button"
                    onClick={() => setSection(null)}
                    data-testid="settings-back"
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1 pr-2 text-[15px] text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronLeft size={20} aria-hidden="true" />
                    {t('sdlg.back')}
                  </button>
                </Tooltip>
                <CloseButton />
              </div>
              <CloseButton className="absolute right-5 top-5 max-md:hidden" />
              <h3 className="text-2xl font-bold md:text-[22px] md:font-semibold" data-testid="settings-title">{t(`sdlg.sec.${active.id}` as MessageKey)}</h3>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{t(`sdlg.desc.${active.id}` as MessageKey)}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className={cn('rounded-full border px-2.5 py-0.5 text-xs', BADGE_TONE[active.badge])} data-testid="settings-badge">
                  {t(`sdlg.badge.${active.badge}`)}
                </span>
              </div>
              {sectionTabs.length > 0 && (
                <div role="tablist" aria-label={t(TABS_ARIA[active.id] ?? 'sdlg.tabs.aria')} className="-mb-4 mt-4 flex gap-6 overflow-x-auto md:-mb-5" data-testid="settings-tabs">
                  {sectionTabs.map((id, index) => (
                    <Tooltip key={id} content={t(`sdlg.tab.${id}.hint` as MessageKey)}>
                      <button
                        type="button"
                        role="tab"
                        id={tabId(id)}
                        aria-selected={tab === id}
                        aria-controls={panelId(id)}
                        tabIndex={tab === id ? 0 : -1}
                        data-testid={`settings-tab-${id}`}
                        onClick={() => setTab({ section: active.id, tab: id })}
                        onKeyDown={(e) => onTabKey(e, index)}
                        className={cn(
                          '-mb-px min-h-11 shrink-0 cursor-pointer whitespace-nowrap border-b-2 pb-3 pt-2 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          tab === id ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {t(`sdlg.tab.${id}` as MessageKey)}
                      </button>
                    </Tooltip>
                  ))}
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2 md:px-10" data-testid="settings-body" ref={body}>
              {active.badge === 'user' && <ConnectionBanner />}
              {active.id === 'appearance' && <AppearanceSection />}
              {active.id === 'notifications' &&
                NOTIFICATION_TABS.map((id) => (
                  <div key={id} role="tabpanel" id={panelId(id)} aria-labelledby={tabId(id)} hidden={tab !== id}>
                    {tab === id && <NotificationsSection tab={id} />}
                  </div>
                ))}
              {active.id === 'chart' && <ChartSection />}
              {active.id === 'formationRules' && (
                <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)}>
                  <FormationRulesSection tab={tab as FormationRulesTab} />
                </div>
              )}
              {active.id === 'entered' && <EnteredSection />}
              {active.id === 'connection' && <ConnectionSection />}
              {active.id === 'accounts' && <AccountsSection />}
              {active.id === 'robot' && <LinkSection href="/" textKey="sdlg.robot.text" openKey="sdlg.robot.open" testId="settings-robot" />}
              {active.id === 'users' && isAdmin && <LinkSection href="/users" textKey="sdlg.users.text" openKey="sdlg.users.open" testId="settings-users" />}
              {active.id === 'system' && (isAdmin || systemOnly) && (
                <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)}>
                  <SystemSection tab={tab as SystemTab} system={system} />
                </div>
              )}
            </div>

            <div
              className="flex shrink-0 items-center gap-2.5 border-t border-border px-5 py-3.5 text-[13px] text-muted-foreground md:px-10 md:py-4"
              role="status"
              data-testid="settings-foot"
              data-state={foot}
            >
              <StatusDot tone={FOOT_TONE[foot]} pulse={foot === 'saving'} />
              <span data-testid="settings-foot-text">{t(footKey)}</span>
            </div>
          </div>
        </div>
      </Modal>
      <SystemModals system={system} />
    </>
  );
}
