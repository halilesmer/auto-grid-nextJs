import { useMediaQuery } from './useMediaQuery';

/**
 * Telefon-Anordnung der Seite /chart (UI-39, 1224-A18): unter 640 px Breite oder im Querformat (Höhe bis 480 px, Breite unter 1024 px).
 * Tablet und Desktop behalten ihre Kopfleiste. Dieselbe Bedingung steht als Variante `phone:` in globals.css; beide zusammen ändern.
 */
export const PHONE_LAYOUT_QUERY = '(width < 640px), (height <= 480px) and (width < 1024px)';

export function usePhoneLayout(): boolean {
  return useMediaQuery(PHONE_LAYOUT_QUERY);
}
