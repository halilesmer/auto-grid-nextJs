'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { SESSION_OPENED_KEY } from '@/lib/firstOpen';

/**
 * UI-35 (1219-A1.1, Halil 2026-12-19): uygulama bir sekmede ilk kez açılınca Grafik sayfası (/chart) gelir.
 * Yalnız ilk sayfa `/` ise ve adreste sorgu ya da `#…` yoksa yönlendirir; sonra Dashboard menüsü normal açılır.
 * Başka bir sayfayla (link, yer imi) açılan oturum o sayfada kalır.
 */
export default function FirstOpenRedirect() {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    let opened = true;
    try {
      opened = sessionStorage.getItem(SESSION_OPENED_KEY) !== null;
      if (!opened) sessionStorage.setItem(SESSION_OPENED_KEY, '1');
    } catch {
      // sessionStorage yok (gizli kip kısıtı): yönlendirme yok, Dashboard kalır
    }
    if (!opened && pathname === '/' && !window.location.search && !window.location.hash) router.replace('/chart');
    // Yalnız ilk yüklemede: sonraki gezinmeler bu bileşeni yeniden bağlamaz
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
