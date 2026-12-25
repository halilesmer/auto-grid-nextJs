'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useTransition, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { isNavPage, NAV_PAGES, type NavHref } from '@/lib/navPages';
import { useAccountStore } from '@/store/useAccountStore';

interface NavProgressValue {
  /** Angeklickte Menüseite, bis sie da ist; sonst null */
  pendingPage: NavHref | null;
  go: (href: NavHref) => void;
}

const NavProgressContext = createContext<NavProgressValue>({ pendingPage: null, go: () => {} });

/**
 * Merkt sich die angeklickte Menüseite, bis sie da ist (1225-A3.3). Steht im Layout und nicht am Link (`useLinkStatus`):
 * das ☰-Menü schließt mit dem Klick und nähme den Stand mit. Die Transition endet auch, wenn ein anderer Wechsel dazwischenkommt.
 */
export function NavProgress({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [requested, setRequested] = useState<NavHref | null>(null);
  const go = useCallback((href: NavHref) => {
    setRequested(href);
    startTransition(() => router.push(href));
  }, [router]);
  // Eine Seite ohne Kontowahl (Werkzeuge, Benutzer): das wartende Konto verfällt, sonst ginge es beim nächsten Besuch einer Menüseite ohne Klick auf
  const pathname = usePathname();
  useEffect(() => {
    if (!NAV_PAGES.some((p) => isNavPage(p.href, pathname))) useAccountStore.setState({ waitingAccount: null });
  }, [pathname]);
  const pendingPage = isPending ? requested : null;
  const value = useMemo(() => ({ pendingPage, go }), [pendingPage, go]);
  return <NavProgressContext.Provider value={value}>{children}</NavProgressContext.Provider>;
}

export const useNavProgress = () => useContext(NavProgressContext);
