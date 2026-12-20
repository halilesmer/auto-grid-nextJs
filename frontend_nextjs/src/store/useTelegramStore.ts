import { create } from 'zustand';
import { toast } from '@/components/ui/animated-toast';
import { t } from '@/i18n';
import { getApiErrorMessage } from '@/lib/apiError';
import { telegramApi, type TelegramInfo } from '@/services/telegramApi';

/** Das offene Bindungs-Angebot: die Adresse und der Zeitpunkt (Uhr dieses Geräts), zu dem der Code abläuft */
export interface PendingLink {
  url: string;
  expiresAtMs: number;
  /** Gültigkeit des Codes in Sekunden (die Restzeit ist nie größer, auch wenn die Uhr der Registerkarte noch nicht getickt hat) */
  ttlSec: number;
}

interface TelegramStore {
  info: TelegramInfo | null;
  /** Lesen schlug fehl (Worker nicht erreichbar o. Ä.) */
  failed: boolean;
  link: PendingLink | null;
  busy: 'link' | 'test' | 'unlink' | null;
  refresh: () => Promise<void>;
  makeLink: () => Promise<void>;
  cancelLink: () => void;
  sendTest: () => Promise<boolean>;
  unlink: () => Promise<void>;
}

/**
 * Zustand der Telegram-Bindung (FRM-83). Der Server hält vom Code nur den Hash: Adresse und Ablaufzeit gibt es nur hier, solange die Seite offen ist.
 * Die Alarm-Matrix liest daraus „verbunden?“ für die Sperre der Spalte; die Telegram-Registerkarte steuert die Bindung.
 */
export const useTelegramStore = create<TelegramStore>()((set, get) => ({
  info: null,
  failed: false,
  link: null,
  busy: null,
  async refresh() {
    try {
      const info = await telegramApi.get();
      set((s) => ({ info, failed: false, link: info.linked ? null : s.link }));
    } catch {
      set({ failed: true });
    }
  },
  async makeLink() {
    set({ busy: 'link' });
    try {
      const made = await telegramApi.link();
      set({ link: { url: made.url, expiresAtMs: Date.now() + made.expires_in * 1000, ttlSec: made.expires_in } });
    } catch (err) {
      toast.error(await getApiErrorMessage(err, t('sdlg.tg.error.link')));
    } finally {
      set({ busy: null });
    }
  },
  cancelLink: () => set({ link: null }),
  async sendTest() {
    set({ busy: 'test' });
    try {
      await telegramApi.test();
      return true;
    } catch (err) {
      toast.error(await getApiErrorMessage(err, t('sdlg.tg.error.test')));
      return false;
    } finally {
      set({ busy: null });
    }
  },
  async unlink() {
    set({ busy: 'unlink' });
    try {
      await telegramApi.unlink();
      set({ link: null });
      await get().refresh();
    } catch (err) {
      toast.error(await getApiErrorMessage(err, t('sdlg.tg.error.unlink')));
    } finally {
      set({ busy: null });
    }
  },
}));
