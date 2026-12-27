import { create } from 'zustand';

interface AccountFormState {
  /** Formular offen: neues Konto oder ein Konto bearbeiten; null = zu */
  mode: 'add' | 'edit' | null;
  /** Bearbeitetes Konto; null = das gewählte */
  accountId: string | null;
  open: (mode: 'add' | 'edit', accountId?: string) => void;
  close: () => void;
}

/** Konto-Formular (AccountFormHost): die Kontowahl der Seiten und die Kontoliste der Einstellungen (ACC-16) öffnen dasselbe Fenster */
export const useAccountFormStore = create<AccountFormState>((set) => ({
  mode: null,
  accountId: null,
  open: (mode, accountId) => set({ mode, accountId: accountId ?? null }),
  close: () => set({ mode: null, accountId: null }),
}));
