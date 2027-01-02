/**
 * Pencere konumu (plan 1201-A2): konum, pencerenin ekranın ortasındaki yerine göre kayma (dx, dy) olarak tutulur.
 * Bu tarayıcıda, pencere kimliğiyle (başlık metniyle değil) hatırlanır; kullanıcı tercihine (worker) yazılmaz.
 */
export interface WindowOffset { dx: number; dy: number }

export const STORAGE_KEY = 'chartfo-window-positions';
/** Başlığın yatayda ekranda kalması gereken en az genişlik (A2.5). */
export const MIN_VISIBLE = 140;

function readAll(): Record<string, WindowOffset> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function loadWindowOffset(id: string): WindowOffset | null {
  const v = readAll()[id];
  return v && Number.isFinite(v.dx) && Number.isFinite(v.dy) ? { dx: v.dx, dy: v.dy } : null;
}

export function saveWindowOffset(id: string, offset: WindowOffset | null) {
  if (typeof localStorage === 'undefined') return;
  const all = readAll();
  if (offset) all[id] = { dx: Math.round(offset.dx), dy: Math.round(offset.dy) };
  else delete all[id];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* depolama dolu ya da kapalı: konum yalnız bu açılışta geçerli */
  }
}

/** Kenarda bırakılan boşluk (px): düğmeye bağlı pencere açılırken */
export const EDGE_GAP = 8;

/**
 * Düğmeye bağlı pencere (zil) açılırken yatayda tamamen ekranda durur (1222-A1.5): sağdan taşan kısım kadar sola kayar. Ekrandan genişse sol
 * kenar görünür kalır. Yalnız açılış ve geri getirme içindir; sürüklerken pencere kenardan taşabilir (`clampOffset`, `header`).
 */
export function fitOffsetX(dx: number, c: { vw: number; w: number; baseLeft: number }): number {
  const max = c.vw - EDGE_GAP - c.w - c.baseLeft;
  return Math.round(Math.max(EDGE_GAP - c.baseLeft, Math.min(dx, max)));
}

export interface ClampInput {
  /** Görünür alan (px) */
  vw: number; vh: number;
  /** Pencere boyutu (px) */
  w: number; h: number;
  /** Başlık satırının alt kenarı, pencere üstünden (px) */
  headerBottom: number;
  /** `header`: yalnız başlık ekranda kalmalı (A2.5); `full`: pencerenin tamamı ekranda kalmalı (soru pencereleri, A2.7) */
  mode: 'header' | 'full';
  /** Sol üst köşe kayma sıfırken (verilmezse ekranın ortası). Zile bağlı açılır paneller kendi yerini verir (1215-A1). */
  baseLeft?: number; baseTop?: number;
  /** Oberste erlaubte Kante (px); ein Fenster auf der Chartseite darf nicht unter die App-Leiste (UI-45) */
  minTop?: number;
}

/** Kaymayı kuralın içine çeker. Pencere ortalanmışken sol üst köşe ((vw − w) / 2, (vh − h) / 2) noktasındadır. */
export function clampOffset(o: WindowOffset, c: ClampInput): WindowOffset {
  const baseLeft = c.baseLeft ?? (c.vw - c.w) / 2;
  const baseTop = c.baseTop ?? (c.vh - c.h) / 2;
  let minX: number, maxX: number, minY: number, maxY: number;
  if (c.mode === 'full') {
    minX = -baseLeft;
    maxX = c.vw - c.w - baseLeft;
    minY = -baseTop;
    maxY = c.vh - c.h - baseTop;
    // Ekrandan büyükse sol/üst kenar görünür kalır
    if (maxX < minX) maxX = minX;
    if (maxY < minY) maxY = minY;
  } else {
    const need = Math.min(MIN_VISIBLE, c.w);
    minX = need - (baseLeft + c.w);
    maxX = c.vw - need - baseLeft;
    // Üst kenar hiçbir zaman ekranın üstünden çıkmaz (onaylı tasarım); yalnız alt ve yanlarda gövde taşabilir
    minY = (c.minTop ?? 0) - baseTop;
    maxY = c.vh - (baseTop + c.headerBottom);
  }
  return { dx: Math.min(Math.max(o.dx, minX), Math.max(minX, maxX)), dy: Math.min(Math.max(o.dy, minY), Math.max(minY, maxY)) };
}
