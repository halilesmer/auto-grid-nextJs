import { create } from 'zustand';

/** Bitte, das Alarm-Menü der Glocke auf den Einstellungen zu öffnen (FRM-89); die sichtbare Glocke nimmt sie an */
export const useAlarmMenuStore = create<{ requestedAt: number | null; request: () => void; clear: () => void }>((set) => ({
  requestedAt: null,
  request: () => set({ requestedAt: Date.now() }),
  clear: () => set({ requestedAt: null }),
}));
