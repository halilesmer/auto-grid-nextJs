import { create } from 'zustand';
import type { ScanFormation } from '@/lib/formation/scan';

/** Abschnitte des Reiters „Genel“ (Anker) */
export const HELP_SECTIONS = ['types', 'result', 'marks', 'measure', 'settings'] as const;
export type HelpSection = (typeof HELP_SECTIONS)[number];
export type HelpTab = 'general' | 'form';

interface State {
  open: boolean;
  tab: HelpTab;
  /** Abschnitt, zu dem das Fenster springt; null = Anfang */
  section: HelpSection | null;
  /** zählt jedes Öffnen: derselbe Abschnitt wird erneut angesprungen */
  request: number;
  /** Formation des zuletzt gewählten Kandidaten */
  form: ScanFormation | null;
  openHelp: (section?: HelpSection) => void;
  setTab: (tab: HelpTab) => void;
  follow: (form: ScanFormation) => void;
  close: () => void;
}

/** Fenster „Formasyon kuralları nedir?“ (1208-A7): nur Sitzungsstand, die Position merkt sich `windowId` */
export const useFormationRulesHelpStore = create<State>()((set) => ({
  open: false,
  tab: 'general',
  section: null,
  request: 0,
  form: null,
  openHelp: (section) => set((s) => ({ open: true, tab: 'general', section: section ?? null, request: s.request + 1 })),
  setTab: (tab) => set({ tab }),
  follow: (form) => set({ form }),
  close: () => set({ open: false }),
}));
