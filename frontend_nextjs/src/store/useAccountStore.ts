import { create } from 'zustand';
import { Account } from './types';

interface AccountState {
  accounts: Account[];
  /** Die Kontoliste kam mindestens einmal vom Worker (auch leer) */
  accountsLoaded: boolean;
  selectedAccount: string | null;
  activeAccount: Account | null;
  /** Die Kontowahl (AccountPicker) steht auf der Seite: noch keine Seite ist offen, das Menü markiert keinen Punkt */
  pickerShown: boolean;
  /** Angeklickte Menüseite, bis sie da ist (AppNav, `useLinkStatus`): die Kontowahl nennt sie sofort als Ziel (1225-A3.3) */
  pendingPage: string | null;
  /** Konto, das gewählt wurde, während `pendingPage` noch lädt: die Kontowahl der neuen Seite öffnet es */
  waitingAccount: string | null;

  setAccounts: (accounts: Account[]) => void;
  setSelectedAccount: (accountId: string) => void;
  setActiveAccount: (account: Account | null) => void;
  resetAccount: () => void;
}

const initialState = {
  accounts: [],
  accountsLoaded: false,
  selectedAccount: null,
  activeAccount: null as Account | null,
  pickerShown: false,
  pendingPage: null,
  waitingAccount: null,
};

export const useAccountStore = create<AccountState>((set) => ({
  ...initialState,

  // activeAccount (LIVE/DEMO, Bearbeiten) aus der neuen Liste ableiten: das Konto kann vor der Liste
  // gewählt worden sein (Analyse-Seite mit ?account=) oder sich geändert haben (Bearbeiten)
  // Gibt es genau ein Konto und noch keine Wahl, wird es von selbst gewählt: keine Seite fragt danach (ACC-14)
  setAccounts: (accounts) =>
    set((state) => {
      const selectedAccount = state.selectedAccount ?? (accounts.length === 1 ? String(accounts[0].id) : null);
      return {
        accounts,
        accountsLoaded: true,
        selectedAccount,
        activeAccount: selectedAccount
          ? (accounts.find((a) => String(a.id) === String(selectedAccount)) ?? null)
          : state.activeAccount,
      };
    }),

  setSelectedAccount: (accountId) => {
    set((state) => ({
      selectedAccount: accountId,
      activeAccount:
        state.accounts.find((a) => String(a.id) === String(accountId)) || null,
    }));
  },

  setActiveAccount: (account) => set({ activeAccount: account }),

  resetAccount: () => set((s) => ({ ...initialState, pickerShown: s.pickerShown })),
}));