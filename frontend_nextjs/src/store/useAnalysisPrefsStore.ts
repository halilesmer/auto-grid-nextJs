import { create } from 'zustand';
import { CHART_TIMEFRAMES, type ChartTimeframe } from '@/lib/analysis/candles';
import { createJSONStorage, persist } from 'zustand/middleware';
import { DEFAULT_TREND_SETTINGS, type TrendSettings } from '@/lib/formation/params';
import { sanitizeTrendSettings } from '@/lib/formation/trdPath';
import { encodeTrendTemplates, parseTrendTemplates, type TrendTemplates } from '@/lib/formation/trendTemplates';
import { writeChartPref } from '@/lib/chart-workspace/chartPrefs';
import { DEFAULT_FORMATION_RULES, sanitizeFormationRules, type FormationRules } from '@/lib/formation/rules';
import { DEFAULT_ENTRY_SETTINGS, sanitizeEntrySettings, type EntrySettings } from '@/lib/formation/entrySettings';
import { NO_HIDDEN_LINES, sanitizeHiddenLines, switchLines, type HiddenLines } from '@/lib/formation/lineList';
import type { ScanFormation } from '@/lib/formation/scan';
import { DEFAULT_FORMATION_STYLE, sanitizeFormationStyle, type FormationLineRole, type FormationStyle, type LineStyleSpec } from '@/lib/formation/lineStyle';

/**
 * Anzeige-Schalter der Analyse-Seite (Menü „Ebenen“). Gerätebezogene Vorliebe: nur im localStorage dieses
 * Browsers, nie an den Worker. Menü „Ebenen“ und Chart-Legende schalten dieselben Werte. Datenqualitäts-Hinweise,
 * Datenquelle und Modellgrenzen haben bewusst keinen Schalter (docs/analyse-regeln.md §7).
 */
export interface AnalysisPrefs {
  /** Zonenband: untere/obere Preisgrenze als Linien und Fläche im Chart */
  showZoneLines: boolean;
  /** Karte mit den Einstellungen der Zone über dem Chart */
  showZoneCard: boolean;
  /** Berechnete Grid-Stufen der Zone (Kauf/Verkauf) */
  showLevels: boolean;
  /** Offene Positionen der Zone mit TP/SL (laufender Bot); Schlüssel aus der Zeit, als er auch die Orders schaltete */
  showTrades: boolean;
  /** Pending-Orders der Zone (laufender Bot) */
  showOrders: boolean;
  /** Marktpausen als Trennlinien */
  showPauses: boolean;
  /** Abgeschlossene Trades aus dem Archiv als Pfeile im Chart */
  showHistory: boolean;
  /** Fraktale (nur Fraktal-Zonen) */
  showFractals: boolean;
  /** Schraffur fehlender Daten im Chart; der Hinweis über dem Chart bleibt immer */
  showGaps: boolean;
}

interface AnalysisPrefsState extends AnalysisPrefs {
  /** Trendzug im Chart (ANA-21), nicht Teil der Vorschau des Einstellungsdialogs */
  showTrend: boolean;
  /** Angewendete Einstellungen: Formationen, Seitensuche und Alarm rechnen damit (FRM-42) */
  trend: TrendSettings;
  /** Entwurf der Regler (nicht gespeichert): die Trendlinie im Chart zeigt ihn; bis zur Bestätigung ändert er nur die Linie */
  trendDraft: TrendSettings;
  setShowTrend: (value: boolean) => void;
  setTrend: (patch: Partial<TrendSettings>) => void;
  /** Änderung außerhalb von Formation (Setup, Frei): gilt sofort für die angewendeten Einstellungen. Ein offener Entwurf behält seine Änderungen und übernimmt nur diese Felder, damit er nichts zurückdreht (R1-03) */
  setAppliedTrend: (patch: Partial<TrendSettings>) => void;
  /** Kullanıcının trend şablonları (1201-T1): worker'da `analysis_trend_templates`; hazır şablon yok */
  trendTemplates: TrendTemplates;
  /** Adla kaydeder (var olan ad üzerine yazılır); `settings` panelde görünen taslaktır */
  saveTrendTemplate: (name: string, settings: TrendSettings) => void;
  deleteTrendTemplate: (name: string) => void;
  /** Şablonu taslağa koyar (FRM-42: çizgi değişir, formasyonlar "Yeniden ara" ile); `applyTrend` çağrılmaz */
  applyTrendTemplate: (name: string) => void;
  resetTrend: () => void;
  /** Entwurf übernehmen: Formationen, Suche und Alarm rechnen neu */
  applyTrend: () => void;
  /** Entwurf auf die angewendeten Einstellungen zurücksetzen */
  revertTrend: () => void;
  /** Einstellbare Formationsregeln (1208-A8, P2): angewendeter Stand; Suche, Verlauf, Alarm und Backtest rechnen damit. Worker-Tercih `formation_rules`; wie `trend` */
  formationRules: FormationRules;
  /** Entwurf der Regeln (nicht gespeichert); die Oberfläche kommt mit P3 */
  formationRulesDraft: FormationRules;
  setFormationRules: (patch: Partial<FormationRules>) => void;
  applyFormationRules: () => void;
  revertFormationRules: () => void;
  resetFormationRules: () => void;
  /** Stil der Formationslinien je Rolle (A7.1), einer je Browser (A7.2); die Rollen trendUp/trendDown tragen den Trendzug (`trendStyle`) */
  formationStyle: FormationStyle;
  setFormationStyle: (role: FormationLineRole, patch: Partial<LineStyleSpec>) => void;
  /** Eine Rolle (oder alle) auf die Vorgabe zurücksetzen */
  resetFormationStyle: (role?: FormationLineRole) => void;
  /** Giriş çizgisi ve D oku seçenekleri (D oku 1201-A1.8): `formation_style` tercihinin içinde `{ style, entry }` */
  entrySettings: EntrySettings;
  setEntrySettings: (patch: Partial<EntrySettings>) => void;
  /** Seçeneklerin hepsini ve dört yeni çizgi rolünü varsayılana döndürür; `keys` verilirse yalnız o seçenekleri */
  resetEntrySettings: (keys?: (keyof EntrySettings)[], roles?: FormationLineRole[]) => void;
  /** Formasyon başına kapatılan çizgiler (1230-A1.2): `formation_style` tercihinin içinde `hidden` */
  hiddenLines: HiddenLines;
  /** Çizgileri açar ya da kapatır; işlem çizgileri bütün formasyonlarda ortaktır (`switchLines`) */
  switchFormationLines: (form: ScanFormation, ids: readonly string[], on: boolean) => void;
  /** S7: kullanıcı tercihlerinden (worker) gelen değeri uygular; kullanıcı eylemleri `writeChartPref` yolunu kullanır. */
  applyPrefs: (patch: { layers?: Partial<AnalysisPrefs> & { showTrend?: boolean }; trend?: unknown; formationRules?: unknown; trendTemplates?: unknown; formationStyle?: unknown; entrySettings?: unknown; hiddenLines?: unknown }) => void;
  /** Favoriten der Zeiteinheiten (UI-44): stehen in der Leiste des Charts, die übrigen im Menü; Reihenfolge tief → hoch, je Gerät */
  tfFavorites: readonly ChartTimeframe[];
  toggleTfFavorite: (tf: ChartTimeframe) => void;
  previewBackup: AnalysisPrefs | null;
  /** Stil der Formationslinien beim Öffnen der Chart-Einstellungen: Abbrechen stellt ihn wieder her */
  styleBackup: FormationStyle | null;
  entryBackup: EntrySettings | null;
  hiddenBackup: HiddenLines | null;
  beginPreview: () => void;
  finishPreview: (commit: boolean) => void;
  setPref: <K extends keyof AnalysisPrefs>(key: K, value: AnalysisPrefs[K]) => void;
}

/** Alle Felder gleich (nicht nur die, die die Linie rechnet): so bleibt ein Objekt oder ein Entwurf nur stehen, wenn nichts abweicht */
const sameSettings = (a: TrendSettings, b: TrendSettings) => (Object.keys(DEFAULT_TREND_SETTINGS) as (keyof TrendSettings)[]).every((key) => a[key] === b[key]);

// Jeder Wert zählt, nicht nur der Fingerabdruck: eine gerade wirkungslose Wahl (Ausgeschiedene verlängern ohne Uzayan AB=CD) muss das Laden überleben
const sameRules = (a: FormationRules, b: FormationRules) => (Object.keys(a) as (keyof FormationRules)[]).every((k) => a[k] === b[k]);

/** Katman anahtarları (kullanıcı tercihi `analysis_layers`): dokuz katman + trend çizgisi */
export const layersOf = (s: AnalysisPrefs & { showTrend: boolean }): Record<string, boolean> => {
  const out: Record<string, boolean> = { showTrend: s.showTrend };
  for (const key of Object.keys(DEFAULTS_KEYS) as (keyof AnalysisPrefs)[]) out[key] = s[key];
  return out;
};
const DEFAULTS_KEYS: AnalysisPrefs = { showZoneLines: true, showZoneCard: true, showLevels: true, showTrades: true, showOrders: true, showPauses: true, showHistory: true, showFractals: true, showGaps: true };

export const ANALYSIS_PREFS_KEY = 'chartfo-analysis-prefs';
/** Vorgabe: die vier Zeiteinheiten mit Formationssuche */
const DEFAULT_TF_FAVORITES: readonly ChartTimeframe[] = ['M15', 'H1', 'H4', 'D1'];
const DEFAULTS: AnalysisPrefs = {
  showZoneLines: true,
  showZoneCard: true,
  showLevels: true,
  showTrades: true,
  showOrders: true,
  showPauses: true,
  showHistory: true,
  showFractals: true,
  showGaps: true,
};

export const useAnalysisPrefsStore = create<AnalysisPrefsState>()(
  persist(
    (set, get) => {
      /** Formasyon çizgi stili: önizleme açıkken yerel (onayda yazılır), değilse hemen kullanıcı tercihine */
      const commitStyle = (formationStyle: FormationStyle, entrySettings: EntrySettings = get().entrySettings, hiddenLines: HiddenLines = get().hiddenLines) => {
        if (get().styleBackup) { set({ formationStyle, entrySettings, hiddenLines }); return; }
        writeChartPref('formation_style', { style: formationStyle, entry: entrySettings, hidden: hiddenLines }, () => set({ formationStyle, entrySettings, hiddenLines }));
      };
      return {
      ...DEFAULTS,
      showTrend: false,
      trend: DEFAULT_TREND_SETTINGS,
      trendDraft: DEFAULT_TREND_SETTINGS,
      setShowTrend: value => writeChartPref('analysis_layers', { ...layersOf(get()), showTrend: value }, () => set({ showTrend: value })),
      setTrend: patch => set({ trendDraft: sanitizeTrendSettings({ ...get().trendDraft, ...patch }) }),
      setAppliedTrend: patch => {
        const trend = sanitizeTrendSettings({ ...get().trend, ...patch });
        const draft = sanitizeTrendSettings({ ...get().trendDraft, ...patch });
        writeChartPref('analysis_trend', { trend }, () => set({ trend }));
        // Yazma reddedildiyse (tercihler yüklenmedi) çizgi de entwurfu de değişmez
        if (sameSettings(get().trend, trend)) set({ trend: get().trend, trendDraft: sameSettings(draft, get().trend) ? get().trend : draft });
      },
      formationRules: DEFAULT_FORMATION_RULES,
      formationRulesDraft: DEFAULT_FORMATION_RULES,
      setFormationRules: patch => set({ formationRulesDraft: sanitizeFormationRules({ ...get().formationRulesDraft, ...patch }) }),
      applyFormationRules: () => { const rules = get().formationRulesDraft; writeChartPref('formation_rules', { rules }, () => set({ formationRules: rules })); },
      revertFormationRules: () => set({ formationRulesDraft: get().formationRules }),
      resetFormationRules: () => set({ formationRulesDraft: DEFAULT_FORMATION_RULES }),
      trendTemplates: {},
      saveTrendTemplate: (name, settings) => {
        const n = name.trim();
        if (!n) return;
        const next = { ...get().trendTemplates, [n]: sanitizeTrendSettings(settings) };
        writeChartPref('analysis_trend_templates', encodeTrendTemplates(next), () => set({ trendTemplates: next }));
      },
      deleteTrendTemplate: name => {
        const next = { ...get().trendTemplates };
        delete next[name];
        writeChartPref('analysis_trend_templates', encodeTrendTemplates(next), () => set({ trendTemplates: next }));
      },
      applyTrendTemplate: name => {
        const template = get().trendTemplates[name];
        if (template) set({ trendDraft: sanitizeTrendSettings(template) });
      },
      resetTrend: () => set({ trendDraft: DEFAULT_TREND_SETTINGS }),
      applyTrend: () => { const trend = get().trendDraft; writeChartPref('analysis_trend', { trend }, () => set({ trend })); },
      revertTrend: () => set({ trendDraft: get().trend }),
      formationStyle: DEFAULT_FORMATION_STYLE,
      setFormationStyle: (role, patch) => commitStyle(sanitizeFormationStyle({ ...get().formationStyle, [role]: { ...get().formationStyle[role], ...patch } })),
      resetFormationStyle: role => commitStyle(role ? { ...get().formationStyle, [role]: DEFAULT_FORMATION_STYLE[role] } : DEFAULT_FORMATION_STYLE),
      entrySettings: DEFAULT_ENTRY_SETTINGS,
      setEntrySettings: patch => commitStyle(get().formationStyle, sanitizeEntrySettings({ ...get().entrySettings, ...patch })),
      resetEntrySettings: (keys, roles) => {
        const base = keys ? { ...get().entrySettings, ...Object.fromEntries(keys.map(k => [k, DEFAULT_ENTRY_SETTINGS[k]])) } : DEFAULT_ENTRY_SETTINGS;
        const style = { ...get().formationStyle };
        for (const role of roles ?? (keys ? [] : (['entry', 'distance', 'stop', 'takeProfit'] as const))) style[role] = DEFAULT_FORMATION_STYLE[role];
        commitStyle(style, sanitizeEntrySettings(base));
      },
      hiddenLines: NO_HIDDEN_LINES,
      switchFormationLines: (form, ids, on) => {
        const next = switchLines({ style: get().formationStyle, entry: get().entrySettings, hidden: get().hiddenLines }, form, ids, on);
        commitStyle(next.style, next.entry, next.hidden);
      },
      tfFavorites: DEFAULT_TF_FAVORITES,
      toggleTfFavorite: (tf) => set((s) => ({ tfFavorites: CHART_TIMEFRAMES.filter((x) => (x === tf) !== s.tfFavorites.includes(x)) })),
      previewBackup: null,
      styleBackup: null,
      entryBackup: null,
      hiddenBackup: null,
      beginPreview: () => {
        const state = get(), backup = { ...DEFAULTS };
        if (state.previewBackup) return;
        for (const key of Object.keys(DEFAULTS) as (keyof AnalysisPrefs)[]) backup[key] = state[key];
        set({ previewBackup: backup, styleBackup: state.formationStyle, entryBackup: state.entrySettings, hiddenBackup: state.hiddenLines });
      },
      finishPreview: commit => {
        const backup = get().previewBackup;
        if (!backup) return;
        const style = get().styleBackup, entry = get().entryBackup, hidden = get().hiddenBackup;
        const restore = { ...(style ? { formationStyle: style } : {}), ...(entry ? { entrySettings: entry } : {}), ...(hidden ? { hiddenLines: hidden } : {}) };
        if (commit) {
          const state = get();
          set({ previewBackup: null, styleBackup: null, entryBackup: null, hiddenBackup: null });
          // Önizleme yerelde kalmıştı: onayda tek yazım (kabul edilmezse eski değere döner)
          const layers = layersOf(state), live = { ...state.formationStyle }, liveEntry = state.entrySettings, liveHidden = state.hiddenLines;
          const layersChanged = (Object.keys(DEFAULTS_KEYS) as (keyof AnalysisPrefs)[]).some(k => backup[k] !== state[k]);
          const styleChanged = (!!style && JSON.stringify(style) !== JSON.stringify(live)) || (!!entry && JSON.stringify(entry) !== JSON.stringify(liveEntry)) || (!!hidden && JSON.stringify(hidden) !== JSON.stringify(liveHidden));
          set({ ...backup, ...restore });
          if (layersChanged) writeChartPref('analysis_layers', layers, () => set(layers));
          if (styleChanged) writeChartPref('formation_style', { style: live, entry: liveEntry, hidden: liveHidden }, () => set({ formationStyle: live, entrySettings: liveEntry, hiddenLines: liveHidden }));
        } else set({ ...backup, previewBackup: null, styleBackup: null, entryBackup: null, hiddenBackup: null, ...restore });
      },
      setPref: (key, value) => {
        if (get().previewBackup) { set({ [key]: value } as Pick<AnalysisPrefs, typeof key>); return; } // Önizleme: yerel, onayda yazılır
        writeChartPref('analysis_layers', { ...layersOf(get()), [key]: value }, () => set({ [key]: value } as Pick<AnalysisPrefs, typeof key>));
      },
      applyPrefs: patch => {
        const cur = get(), next: Partial<AnalysisPrefsState> = {};
        const l = patch.layers;
        if (l) {
          if (typeof l.showTrend === 'boolean') next.showTrend = l.showTrend;
          for (const key of Object.keys(DEFAULTS) as (keyof AnalysisPrefs)[]) if (typeof l[key] === 'boolean') next[key] = l[key] as boolean;
        }
        if (patch.trend !== undefined) {
          const stored = sanitizeTrendSettings(patch.trend);
          next.trend = sameSettings(stored, cur.trend) ? cur.trend : stored;
          next.trendDraft = sameSettings(cur.trendDraft, cur.trend) ? next.trend : cur.trendDraft;
        }
        if (patch.formationRules !== undefined) {
          const stored = sanitizeFormationRules(patch.formationRules);
          next.formationRules = sameRules(stored, cur.formationRules) ? cur.formationRules : stored;
          next.formationRulesDraft = sameRules(cur.formationRulesDraft, cur.formationRules) ? next.formationRules : cur.formationRulesDraft;
        }
        if (patch.trendTemplates !== undefined) next.trendTemplates = parseTrendTemplates(patch.trendTemplates);
        if (patch.formationStyle !== undefined) next.formationStyle = sanitizeFormationStyle(patch.formationStyle);
        if (patch.entrySettings !== undefined) next.entrySettings = sanitizeEntrySettings(patch.entrySettings);
        if (patch.hiddenLines !== undefined) next.hiddenLines = sanitizeHiddenLines(patch.hiddenLines);
        set(next);
      },
    };
    },
    {
      name: ANALYSIS_PREFS_KEY,
      // Version 1: Stilfelder dazugekommen; ein älterer Speicherstand trägt keine und fällt in `merge` auf die Vorgabe
      version: 1,
      migrate: persisted => {
        const rest = { ...(persisted as object) } as Record<string, unknown>;
        delete rest.formationStyle;
        return rest;
      },
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => {
        const out = { ...DEFAULTS };
        for (const key of Object.keys(DEFAULTS) as (keyof AnalysisPrefs)[]) out[key] = (s.previewBackup ?? s)[key];
        return { ...out, tfFavorites: s.tfFavorites, showTrend: s.showTrend, trend: s.trend, formationRules: s.formationRules, trendTemplates: s.trendTemplates, formationStyle: s.styleBackup ?? s.formationStyle, entrySettings: s.entryBackup ?? s.entrySettings, hiddenLines: s.hiddenBackup ?? s.hiddenLines };
      },
      // Wie ThemeSync: erst nach der Hydration lesen (rehydrate() in OneChart und FormationScanRunner), sonst SSR-Abweichung
      skipHydration: true,
      // Nur bekannte boolesche Felder übernehmen (alter/kaputter Speicherstand)
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Record<keyof AnalysisPrefs | 'tfFavorites' | 'showTrend' | 'trend' | 'formationRules' | 'trendTemplates' | 'formationStyle' | 'entrySettings' | 'hiddenLines', unknown>>;
        const next = { ...current };
        if (typeof p.showTrend === 'boolean') next.showTrend = p.showTrend;
        const favorites = p.tfFavorites;
        if (Array.isArray(favorites)) next.tfFavorites = CHART_TIMEFRAMES.filter((tf) => favorites.includes(tf));
        // Gleiche Werte: das Objekt bleibt, sonst startet jede Auswahlprüfung der Seite die Suche neu (R1-05)
        const stored = sanitizeTrendSettings(p.trend);
        next.trend = sameSettings(stored, current.trend) ? current.trend : stored;
        // Ein ungespeicherter Entwurf überlebt das erneute Lesen (anderer Tab schreibt, Ansicht öffnet): sonst verschwindet die Bestätigungsleiste ohne Zutun des Nutzers (R1-04)
        const dirty = !sameSettings(current.trendDraft, current.trend);
        next.trendDraft = dirty ? current.trendDraft : next.trend;
        const storedRules = sanitizeFormationRules(p.formationRules);
        next.formationRules = sameRules(storedRules, current.formationRules) ? current.formationRules : storedRules;
        next.formationRulesDraft = sameRules(current.formationRulesDraft, current.formationRules) ? next.formationRules : current.formationRulesDraft;
        next.trendTemplates = parseTrendTemplates({ templates: p.trendTemplates });
        next.formationStyle = sanitizeFormationStyle(p.formationStyle);
        next.entrySettings = sanitizeEntrySettings(p.entrySettings);
        next.hiddenLines = sanitizeHiddenLines(p.hiddenLines);
        for (const key of Object.keys(DEFAULTS) as (keyof AnalysisPrefs)[]) {
          if (typeof p[key] === 'boolean') next[key] = p[key] as boolean;
        }
        return next;
      },
    },
  ),
);

