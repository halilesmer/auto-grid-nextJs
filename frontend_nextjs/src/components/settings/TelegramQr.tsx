'use client';

import { useMemo } from 'react';
import { QRCodeMinimal } from '@liquid-js/qrcode-generator';

const QUIET = 4;

/**
 * QR-Code einer Adresse (FRM-83). Gezeichnet wird nur im Browser (`QRCodeMinimal`, keine Abhängigkeiten); die Adresse geht an keinen Dienst.
 * Immer schwarz auf weiß mit Ruhezone, auch im dunklen Thema: nur so lesen Kameras ihn sicher.
 */
export function TelegramQr({ url, label, dim = false }: { url: string; label: string; dim?: boolean }) {
  const { path, size } = useMemo(() => {
    const qr = new QRCodeMinimal(0, 'M');
    qr.addData(url);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) d += `M${c + QUIET},${r + QUIET}h1v1h-1z`;
    return { path: d, size: n + QUIET * 2 };
  }, [url]);
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      data-testid="telegram-qr"
      data-dim={dim || undefined}
      shapeRendering="crispEdges"
      className="size-36 shrink-0 rounded-lg border border-border bg-white transition-opacity"
      style={{ opacity: dim ? 0.22 : 1 }}
    >
      <path d={path} fill="#111" />
    </svg>
  );
}
