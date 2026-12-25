import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface PhoneFrameState {
  /** Tasten rund um den Chart sichtbar; beim ersten Öffnen ja, danach die letzte Wahl in diesem Browser */
  buttons: boolean;
  toggleButtons: () => void;
  /** Die Telefon-Anordnung ist auf dem Bildschirm: die schwebende App-Leiste tritt ihr Menü an sie ab (AppNav). Wird nicht gespeichert */
  mounted: boolean;
  setMounted: (mounted: boolean) => void;
  /** App-Menü (Taste „Menü“) offen */
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  /** Zahl der Warnungen in der Hinweisliste (PhoneNotices); die orange Taste zeigt sie bei ausgeblendeten Tasten */
  warnings: number;
  setWarnings: (warnings: number) => void;
  /** Höhe der Preiszeile des Fadenkreuzes in px, 0 ohne Fadenkreuz: Indikatornamen und Hinweise rücken so weit nach unten */
  crosshairRow: number;
  setCrosshairRow: (px: number) => void;
}

export const usePhoneFrameStore = create<PhoneFrameState>()(
  persist(
    (set) => ({
      buttons: true,
      toggleButtons: () => set((s) => ({ buttons: !s.buttons })),
      mounted: false,
      setMounted: (mounted) => set({ mounted }),
      menuOpen: false,
      setMenuOpen: (menuOpen) => set({ menuOpen }),
      warnings: 0,
      setWarnings: (warnings) => set({ warnings }),
      crosshairRow: 0,
      setCrosshairRow: (crosshairRow) => set({ crosshairRow }),
    }),
    { name: 'grid-robot-phone-buttons', partialize: ({ buttons }) => ({ buttons }) },
  ),
);
