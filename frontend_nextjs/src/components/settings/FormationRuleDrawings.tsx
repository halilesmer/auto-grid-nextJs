'use client';

import { useFormat, useT } from '@/i18n';
import type { AbcdPerfect, FormationRules, HarmonicEntryMode } from '@/lib/formation/rules';

/**
 * Çizimler (1208-A8 P3): her ayarın seçeneklerini gösterir. Yalnız tema belirteçleri kullanılır (sabit renk yok);
 * seçili olmayan parça `muted-foreground` ile soluk çizilir. Çizim bilgi içindir, kontrol değildir.
 */
const FRAME = 'h-auto w-full rounded-lg border border-border bg-background';
const GRID = 'stroke-muted-foreground/40';
const LEVEL = 'stroke-secondary';
const LABEL = 'fill-muted-foreground';
const PT = 'fill-foreground text-[11px]';

/** `pct` yüzdeyi yerel biçimde yazar (bileşenin dışında yapılır); C derinliği `depth` AB'nin oranıdır (0,728 = %72,8) */
export function AbcdDepthDrawing({ depth, pct }: { depth: number; pct: (n: number) => string }) {
  const t = useT();
  const cY = 60 + depth * 90;
  const dY = cY - 90;
  return (
    <svg viewBox="0 0 300 170" role="img" aria-label={t('sdlg.frules.abcd.aria')} className={FRAME} data-testid="frules-draw-abcd">
      <line x1="20" y1="60" x2="295" y2="60" className={GRID} strokeDasharray="3 3" />
      <line x1="20" y1="94.4" x2="295" y2="94.4" className={GRID} strokeDasharray="2 4" />
      <line x1="20" y1="125.5" x2="295" y2="125.5" className={LEVEL} strokeDasharray="4 3" />
      <line x1="20" y1="150" x2="295" y2="150" className={GRID} strokeDasharray="3 3" />
      <line x1="180" y1="35.5" x2="295" y2="35.5" className={LEVEL} strokeDasharray="4 3" />
      <text x="262" y="91" className={LABEL} fontSize="9">{pct(38.2)}</text>
      <text x="262" y="122" className="fill-secondary" fontSize="9">{pct(72.8)}</text>
      <text x="262" y="147" className={LABEL} fontSize="9">{pct(100)}</text>
      <text x="182" y="31" className="fill-secondary" fontSize="9">{t('sdlg.frules.abcd.draw.minExt')}</text>
      <rect x="20" y="60" width="250" height={depth * 90} className="fill-primary/10" />
      <polyline points={`20,150 100,60 150,${cY} 240,${dY}`} fill="none" className="stroke-foreground" strokeWidth="2" />
      <circle cx="150" cy={cY} r="4" className="fill-primary" />
      <circle cx="240" cy={dY} r="4" className="fill-success" />
      <text x="12" y="163" className={PT}>A</text>
      <text x="96" y="53" className={PT}>B</text>
      <text x="156" y={cY + 14} className="fill-primary" fontSize="11">C</text>
      <text x="246" y={dY + 4} className="fill-success" fontSize="11">D</text>
    </svg>
  );
}

/**
 * Uzayan AB=CD: fiyat Seviye 1 bölgesinin ötesinde kapanır (mum), D bölgesi 1,382’ye, sonra 1,618’e taşınır; 1,618 bölgesinin ötesinde kapanışta aday düşer (fitil yetmez, 1212-A42.1). Kapalıyken
 * aday kapanışta düşer: uzama soluk ve kesik çizilir. Açıkken çizim Seviye 1’de başka bir kuralla elenen adayı gösterir (1212-A22.2): `extendEliminated`
 * ile 1,382’ye uzayıp yeniden ölçülür, onsuz elenmiş kalır (temiz aday yine uzar).
 */
export function ExtendedDrawing({ on, extendEliminated }: { on: boolean; extendEliminated: boolean }) {
  const t = useT();
  const f = useFormat();
  const k = (n: number) => f.number(n, { maximumFractionDigits: 3 });
  const goes = on && extendEliminated;
  const stays = on && !extendEliminated;
  const zone = goes ? 'fill-success/15' : 'fill-muted-foreground/10';
  const ariaOn = extendEliminated ? 'sdlg.frules.extended.aria.extends' : 'sdlg.frules.extended.aria.stays';
  return (
    <svg viewBox="0 0 300 170" role="img" aria-label={t(on ? ariaOn : 'sdlg.frules.extended.aria')} className={FRAME} data-testid="frules-draw-extended" data-on={on} data-eliminated={extendEliminated ? 'extends' : 'stays'}>
      <rect data-zone x="120" y="70" width="140" height="7" className="fill-success/15" />
      <rect data-zone x="120" y="47" width="140" height="7" className={zone} />
      <rect data-zone x="120" y="33" width="140" height="7" className={zone} />
      <line x1="20" y1="70" x2="260" y2="70" className={LEVEL} strokeDasharray="4 3" />
      <line x1="20" y1="47" x2="260" y2="47" className={goes ? LEVEL : GRID} strokeDasharray="4 3" />
      <line x1="20" y1="33" x2="260" y2="33" className={goes ? LEVEL : GRID} strokeDasharray="4 3" />
      <text x="266" y="74" className="fill-secondary" fontSize="9">{k(1)}</text>
      <text x="266" y="51" className={goes ? 'fill-secondary' : LABEL} fontSize="9">{k(1.382)}</text>
      <text x="266" y="37" className={goes ? 'fill-secondary' : LABEL} fontSize="9">{k(1.618)}</text>
      <polyline points="20,155 80,100 120,130 170,75" fill="none" className="stroke-foreground" strokeWidth="2" />
      {/* Seviye 1’de başka bir kuralla elendi */}
      {on && (
        <>
          <path d="M166 71 L174 79 M174 71 L166 79" className="stroke-destructive" strokeWidth="2" />
          <text x="82" y="64" className="fill-destructive" fontSize="9">{t('sdlg.frules.extended.draw.ended')}</text>
        </>
      )}
      {/* Kapanış Seviye 1 bölgesinin ötesinde */}
      <line x1="178" y1="55" x2="178" y2="80" className="stroke-foreground" />
      <rect x="174" y="60" width="8" height="16" className="fill-foreground" />
      <polyline points="182,60 206,47 222,54 244,33" fill="none" className={goes ? 'stroke-primary' : 'stroke-muted-foreground'} strokeWidth="2" strokeDasharray={goes ? undefined : '4 3'} />
      <circle cx="206" cy="47" r="3.5" className={goes ? 'fill-success' : 'fill-muted-foreground'} />
      <circle cx="244" cy="33" r="3.5" className={goes ? 'fill-success' : 'fill-muted-foreground'} />
      {/* Sağ kenarı 116: 120’de başlayan bölgelere değmez */}
      {goes && <text x="116" y="43" textAnchor="end" className="fill-success" fontSize="9">{t('sdlg.frules.extended.draw.again')}</text>}
      <text x="12" y="165" className={PT}>A</text>
      <text x="74" y="93" className={PT}>B</text>
      <text x="122" y="143" className={PT}>C</text>
      <text x="188" y="96" className={LABEL} fontSize="9">{t('sdlg.frules.extended.draw.close')}</text>
      {!on && <text x="188" y="110" className="fill-warning" fontSize="9">{t('sdlg.frules.extended.draw.drop')}</text>}
      {stays && (
        <>
          <text x="188" y="110" className="fill-warning" fontSize="9">{t('sdlg.frules.extended.draw.stays')}</text>
          <text x="188" y="124" className={LABEL} fontSize="9">{t('sdlg.frules.extended.draw.clean')}</text>
        </>
      )}
      {/* Sağa yaslı: yazı tipi genişliği sisteme göre değişir, uzun dil de çizimin içinde kalır */}
      <text x="296" y="20" textAnchor="end" className={LABEL} fontSize="9">{`${k(1.618)} ${t('sdlg.frules.extended.draw.limit')}`}</text>
    </svg>
  );
}

/**
 * Perfect AB=CD: oben C bei 0,618 (BC × 1,618 = Level 1, Perfect), unten ein anderes AB=CD mit flacherem C. Die Wahl ändert, was mit beiden
 * geschieht: Kapalı = beide gleich; İşaretle = Marke am Perfect; Yalnız Perfect = das andere wird nicht gezeigt.
 */
export function PerfectDrawing({ mode }: { mode: AbcdPerfect }) {
  const t = useT();
  const f = useFormat();
  const hidden = mode === 'only';
  return (
    <svg viewBox="0 0 300 190" role="img" aria-label={t('sdlg.frules.perfect.aria')} className={FRAME} data-testid="frules-draw-perfect" data-mode={mode}>
      <line x1="20" y1="20" x2="295" y2="20" className={LEVEL} strokeDasharray="4 3" />
      <line x1="20" y1="70.9" x2="220" y2="70.9" className={GRID} strokeDasharray="2 4" />
      <text x="222" y="15" className="fill-secondary" fontSize="9">{t('sdlg.frules.perfect.draw.d', { k: f.number(1.618, { maximumFractionDigits: 3 }) })}</text>
      <text x="172" y="78" className={LABEL} fontSize="9">{t('sdlg.frules.perfect.draw.c', { pct: t('sdlg.frules.pct', { n: f.number(61.8) }) })}</text>
      <polyline points="20,90 80,40 120,70.9 205,20" fill="none" className={mode === 'off' ? 'stroke-foreground' : 'stroke-primary'} strokeWidth="2" />
      <circle cx="120" cy="70.9" r="4" className="fill-primary" />
      <circle cx="205" cy="20" r="4" className="fill-success" />
      <text x="212" y="38" className={mode === 'off' ? LABEL : 'fill-primary'} fontSize="10">{t('sdlg.frules.perfect.draw.perfect')}</text>
      <text x="212" y="52" className={mode === 'mark' ? 'fill-warning' : 'fill-transparent'} fontSize="9">{t('sdlg.frules.perfect.draw.tag')}</text>
      <line x1="10" y1="112" x2="290" y2="112" className="stroke-border" />
      <g className={hidden ? 'opacity-30' : undefined}>
        <polyline points="20,176 80,141 125,156.8 195,121.8" fill="none" className="stroke-foreground" strokeWidth="2" strokeDasharray={hidden ? '4 3' : undefined} />
        <circle cx="125" cy="156.8" r="4" className="fill-primary" />
        <circle cx="195" cy="121.8" r="4" className="fill-success" />
      </g>
      <text x="212" y="140" className={LABEL} fontSize="10">{t('sdlg.frules.perfect.draw.other')}</text>
      {hidden && <text x="212" y="156" className="fill-warning" fontSize="9">{t('sdlg.frules.perfect.draw.hidden')}</text>}
    </svg>
  );
}

export function GartleyDrawing({ follow, abcdDepth, pct }: { follow: boolean; abcdDepth: number; pct: (n: number) => string }) {
  const t = useT();
  const limitDepth = Math.min(abcdDepth, 0.886);
  const abcdY = Math.round((114 - limitDepth * 74) * 10) / 10;
  const sameAs886 = limitDepth >= 0.886; // AB=CD çizgisi %88,6 çizgisinin üstüne düşer: ikinci çizgi ve etiket çizilmez
  const limY = follow ? abcdY : 48.4;
  return (
    <svg viewBox="0 0 300 170" role="img" aria-label={t('sdlg.frules.gar.aria')} className={FRAME} data-testid="frules-draw-gar">
      <rect x="105" y={limY} width="165" height={68.3 - limY} className="fill-success/15" />
      <line x1="105" y1="68.3" x2="295" y2="68.3" className={LEVEL} strokeDasharray="4 3" />
      {!sameAs886 && <line x1="105" y1={abcdY} x2="295" y2={abcdY} className={follow ? 'stroke-primary' : GRID} strokeDasharray="4 3" />}
      <line x1="105" y1="48.4" x2="295" y2="48.4" className={follow ? GRID : LEVEL} strokeDasharray="4 3" />
      <text x="256" y="72" className="fill-secondary" fontSize="9">{pct(61.8)}</text>
      {!sameAs886 && <text x="190" y={abcdY - 2} className={follow ? 'fill-primary' : LABEL} fontSize="9">{t('sdlg.frules.gar.draw.abcd', { pct: pct(Math.round(limitDepth * 1000) / 10) })}</text>}
      <text x="256" y="46" className={follow ? LABEL : 'fill-secondary'} fontSize="9">{pct(88.6)}</text>
      <polyline points="20,160 80,40 130,114 180,64 270,134" fill="none" className="stroke-foreground" strokeWidth="2" />
      <circle cx="180" cy="64" r="4" className="fill-primary" />
      <text x="12" y="166" className={PT}>X</text>
      <text x="76" y="33" className={PT}>A</text>
      <text x="126" y="128" className={PT}>B</text>
      {/* C solda: sağında „AB=CD %…“ etiketi durur (1212-A19) */}
      <text x="167" y="60" className="fill-primary" fontSize="11">C</text>
      <text x="276" y="140" className="fill-success" fontSize="11">D</text>
    </svg>
  );
}

export function EntryDrawing({ mode }: { mode: HarmonicEntryMode }) {
  const t = useT();
  const touch = mode !== 'reversal';
  const candle = mode === 'rsiOrReversal' || mode === 'reversal';
  const rsi = mode === 'rsiOrReversal' || mode === 'rsi';
  return (
    <svg viewBox="0 0 300 200" role="img" aria-label={t('sdlg.frules.entry.aria')} className={FRAME} data-testid="frules-draw-entry">
      <polyline points="20,20 70,70 100,50 150,110" fill="none" className="stroke-foreground" strokeWidth="2" />
      <circle cx="150" cy="110" r="4" className="fill-success" />
      <text x="138" y="128" className="fill-success" fontSize="11">D</text>
      <line x1="150" y1="110" x2="290" y2="110" className={touch ? 'stroke-success' : GRID} strokeWidth="1.5" />
      <text x="200" y="104" className={touch ? 'fill-success' : LABEL} fontSize="9">{t('sdlg.frules.entry.draw.touch')}</text>
      <rect x="190" y="118" width="6" height="18" className="fill-danger" />
      <rect x="200" y="122" width="6" height="16" className="fill-danger" />
      <rect x="210" y="112" width="8" height="26" className={candle ? 'fill-success' : 'fill-muted-foreground/40'} />
      <text x="150" y="150" className={candle ? 'fill-success' : LABEL} fontSize="9">{t('sdlg.frules.entry.draw.candle')}</text>
      <line x1="20" y1="158" x2="290" y2="158" className={GRID} />
      <line x1="20" y1="190" x2="290" y2="190" className="stroke-danger/60" strokeDasharray="3 3" />
      <polyline points="20,166 70,182 100,174 150,196 190,184 230,172" fill="none" className={rsi ? 'stroke-info' : GRID} strokeWidth="1.5" />
      <text x="24" y="156" className={LABEL} fontSize="9">RSI(7)</text>
      <text x="270" y="186" className="fill-danger" fontSize="9">20</text>
    </svg>
  );
}

export function LibraDrawing({ m15, h4 }: { m15: boolean; h4: boolean }) {
  const t = useT();
  const f = useFormat();
  const need = m15 && h4;
  return (
    <svg viewBox="0 0 300 150" role="img" aria-label={t('sdlg.frules.lib.aria')} className={FRAME} data-testid="frules-draw-lib">
      <rect x="10" y="10" width="90" height="130" rx="6" fill="none" className="stroke-border" />
      <text x="18" y="26" className={need ? 'fill-success' : LABEL} fontSize="10">{t('sdlg.frules.lib.draw.h4')}</text>
      <polyline points="20,120 45,95 60,105 90,45" fill="none" className={need ? 'stroke-success' : GRID} strokeWidth="2" />
      <text x="16" y="136" className={need ? 'fill-success' : LABEL} fontSize="9">{t(need ? 'sdlg.frules.lib.draw.h4on' : 'sdlg.frules.lib.draw.h4off')}</text>
      <rect x="110" y="10" width="180" height="130" rx="6" fill="none" className="stroke-border" />
      <text x="118" y="26" className={m15 ? 'fill-foreground' : LABEL} fontSize="10">M15</text>
      <polyline points="125,110 160,50 195,95 230,40 265,82" fill="none" className={m15 ? 'stroke-foreground' : GRID} strokeWidth="2" />
      <line x1="195" y1="72" x2="285" y2="72" className={LEVEL} strokeDasharray="4 3" />
      <text x="250" y="68" className="fill-secondary" fontSize="9">{f.number(78.6)}</text>
      <text x="154" y="44" className={LABEL} fontSize="9">P1</text>
      <text x="224" y="34" className={LABEL} fontSize="9">P2</text>
      <text x="188" y="108" className={LABEL} fontSize="9">P3</text>
    </svg>
  );
}

export function OboDrawing({ rules }: { rules: Pick<FormationRules, 'oboM15' | 'tdfM15'> }) {
  const t = useT();
  return (
    <svg viewBox="0 0 300 150" role="img" aria-label={t('sdlg.frules.obo.aria')} className={FRAME} data-testid="frules-draw-obo">
      <text x="14" y="22" className={rules.oboM15 ? 'fill-foreground' : LABEL} fontSize="10">{t('sdlg.frules.obo.draw.obo')}</text>
      <polyline points="14,120 40,80 60,100 85,40 110,100 130,82 150,125" fill="none" className={rules.oboM15 ? 'stroke-foreground' : GRID} strokeWidth="2" />
      <line x1="40" y1="100" x2="140" y2="100" className={LEVEL} strokeDasharray="4 3" />
      <text x="164" y="22" className={rules.tdfM15 ? 'fill-foreground' : LABEL} fontSize="10">{t('sdlg.frules.obo.draw.tdf')}</text>
      <polyline points="164,130 200,40 215,60 225,50 240,70 252,62" fill="none" className={rules.tdfM15 ? 'stroke-foreground' : GRID} strokeWidth="2" />
      <polyline points="252,62 290,20" fill="none" className={rules.tdfM15 ? 'stroke-foreground' : GRID} strokeWidth="2" strokeDasharray="4 3" />
    </svg>
  );
}
