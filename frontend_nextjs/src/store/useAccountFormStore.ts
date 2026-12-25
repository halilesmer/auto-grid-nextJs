import { create } from 'zustand';

interface AccountFormState {
  /** Formular offen: neues Konto oder das gewählte Konto bearbeiten; null = zu */
  mode: 'add' | 'edit' | null;
  open: (mode: 'add' | 'edit') => void;
  close: () => void;
}

/** Konto-Formular (AccountFormHost): die Kontowahl der Seiten und das Kontomenü des Dashboards öffnen dasselbe Fenster */
export const useAccountFormStore = create<AccountFormState>((set) => ({
  mode: null,
  open: (mode) => set({ mode }),
  close: () => set({ mode: null }),
}));
