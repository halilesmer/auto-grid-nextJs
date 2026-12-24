'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Plätze, in die der Chart-Arbeitsbereich seine Tasten stellt (er liegt tiefer im Baum als die Leisten) */
export type PhoneSlotName = 'left' | 'right' | 'bottom';
export type PhoneSlots = Record<PhoneSlotName, HTMLElement | null>;

const PhoneFrameContext = createContext<PhoneSlots | null>(null);
export const PhoneFrameProvider = PhoneFrameContext.Provider;

/** Steht das Bauteil in der Telefon-Anordnung? Dann zeichnet es seinen Auslöser als Telefontaste (PhoneButton); Menüs und Funktionen bleiben dieselben */
export function useInPhoneFrame(): boolean {
  return useContext(PhoneFrameContext) !== null;
}

/** Stellt Tasten in eine Leiste. `inert`: der Chart ist noch nicht bereit, wie `inert` am Arbeitsbereich selbst */
export function PhoneSlot({ slot, inert = false, children }: { slot: PhoneSlotName; inert?: boolean; children: ReactNode }) {
  const target = useContext(PhoneFrameContext)?.[slot];
  if (!target) return null;
  return createPortal(<div className="contents" inert={inert}>{children}</div>, target);
}
