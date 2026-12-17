'use client';

import { useFormat, useT } from '@/i18n';

/** Beispiel-Positionen der Zeichnung: Abstand zum Einstieg in Vielfachen des Stop-Abstands */
const SAMPLES = [0.4, 0.9] as const;

/**
 * Çizim (1216-A9.10.1, A910 seçeneği B): giriş çizgisi, stop ve girişin çevresinde ±eşik × stop mesafesi bandı. İki örnek pozisyon: bandın içindeki "bağlanır",
 * dışındaki "bağlanmaz". Seçili orana göre bant genişler. Yalnız tema belirteçleri; çizim bilgi içindir, kontrol değildir.
 */
export function EnteredRatioDrawing({ ratio }: { ratio: number }) {
  const t = useT();
  const f = useFormat();
  const entryY = 62;
  const risk = 80; // stop mesafesi (px)
  const stopY = entryY + risk;
  const half = ratio * risk;
  return (
    <svg viewBox="0 0 300 170" role="img" aria-label={t('entered.settings.draw.aria', { ratio: f.number(ratio) })} className="h-auto w-full rounded-lg border border-border bg-background" data-testid="entered-draw-ratio" data-ratio={ratio}>
      <rect x="20" y={entryY - half} width="260" height={half * 2} className="fill-primary/10" data-testid="entered-draw-band" data-half={half} />
      <line x1="20" y1={entryY - half} x2="280" y2={entryY - half} className="stroke-primary/60" strokeDasharray="3 3" />
      <line x1="20" y1={entryY + half} x2="280" y2={entryY + half} className="stroke-primary/60" strokeDasharray="3 3" />
      <line x1="20" y1={entryY} x2="280" y2={entryY} className="stroke-secondary" strokeWidth="1.5" />
      <line x1="20" y1={stopY} x2="280" y2={stopY} className="stroke-danger" strokeDasharray="4 3" />
      <text x="24" y={entryY - 4} className="fill-secondary" fontSize="10">{t('entered.settings.draw.entry')}</text>
      <text x="24" y={stopY - 4} className="fill-danger" fontSize="10">{t('entered.settings.draw.stop')}</text>
      <text x="276" y={Math.max(10, entryY - half - 4)} textAnchor="end" className="fill-primary" fontSize="10">±{f.number(ratio)} × {t('entered.settings.draw.risk')}</text>
      {SAMPLES.map((k, i) => {
        const y = entryY + k * risk;
        const inside = k <= ratio + 1e-9;
        const x = 110 + i * 90;
        return (
          <g key={k} data-testid="entered-draw-sample" data-inside={inside}>
            <circle cx={x} cy={y} r="4.5" className={inside ? 'fill-success' : 'fill-muted-foreground'} />
            <text x={x} y={y + 16} textAnchor="middle" className={inside ? 'fill-success' : 'fill-muted-foreground'} fontSize="10">
              {inside ? '✓ ' : '✕ '}{t(inside ? 'entered.settings.draw.links' : 'entered.settings.draw.noLink')}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
