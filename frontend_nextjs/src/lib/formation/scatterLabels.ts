/**
 * Saçılım görünümünün etiket yerleşimi (BKT-36, 1208-B1 adım 5 düzeltmesi). Saf fonksiyon: React ve DOM yok, ölçüler piksel.
 *
 * Kural: etiketler öncelik sırasıyla yerleşir (önce en sağlam beşin etiketleri, sonra işlem sayısı çok olandan aza). Her etiket için sırayla
 * üst, alt, sağ, sol denenir; ilk boş yer alınır. Dördü de başka bir etikete, başka bir noktaya ya da çerçeve dışına çarpıyorsa etiket gizlenir
 * (nokta kalır, adı ipucunda görünür).
 */
export interface LabelInput {
  key: string;
  /** Noktanın merkezi ve yarıçapı */
  cx: number;
  cy: number;
  r: number;
  /** Etiket kutusunun ölçüsü */
  w: number;
  h: number;
  /** En sağlam beş içindeki sıra (0–4); değilse null. Bunlar önce yerleşir. */
  rank: number | null;
  /** İşlem sayısı: öteki etiketler büyükten küçüğe yerleşir */
  n: number;
}

export type LabelSide = 'top' | 'bottom' | 'right' | 'left';

export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
  side: LabelSide;
}

export interface LabelBounds {
  width: number;
  height: number;
}

/** Etiket ile nokta/etiket arasındaki boşluk (px) */
export const LABEL_GAP = 2;

const SIDES: readonly LabelSide[] = ['top', 'bottom', 'right', 'left'];

type Rect = { x: number; y: number; w: number; h: number };

const hit = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function boxFor(p: LabelInput, side: LabelSide): Rect {
  const near = p.r + LABEL_GAP;
  switch (side) {
    case 'top':
      return { x: p.cx - p.w / 2, y: p.cy - near - p.h, w: p.w, h: p.h };
    case 'bottom':
      return { x: p.cx - p.w / 2, y: p.cy + near, w: p.w, h: p.h };
    case 'right':
      return { x: p.cx + near, y: p.cy - p.h / 2, w: p.w, h: p.h };
    default:
      return { x: p.cx - near - p.w, y: p.cy - p.h / 2, w: p.w, h: p.h };
  }
}

const inside = (b: Rect, bounds: LabelBounds): boolean => b.x >= 0 && b.y >= 0 && b.x + b.w <= bounds.width && b.y + b.h <= bounds.height;

/** Anahtar → yerleşen kutu; gizlenen etiketin değeri null */
export function placeLabels(points: readonly LabelInput[], bounds: LabelBounds): Map<string, LabelBox | null> {
  const order = [...points].sort((a, b) => {
    if (a.rank !== null || b.rank !== null) return (a.rank ?? Infinity) - (b.rank ?? Infinity) || b.n - a.n || a.key.localeCompare(b.key);
    return b.n - a.n || a.key.localeCompare(b.key);
  });
  const dots = points.map((p) => ({ key: p.key, rect: { x: p.cx - p.r, y: p.cy - p.r, w: p.r * 2, h: p.r * 2 } }));
  const placed: Rect[] = [];
  const out = new Map<string, LabelBox | null>();
  for (const p of order) {
    const side = SIDES.find((s) => {
      const b = boxFor(p, s);
      return inside(b, bounds) && !placed.some((o) => hit(b, o)) && !dots.some((d) => d.key !== p.key && hit(b, d.rect));
    });
    if (side) {
      const b = boxFor(p, side);
      placed.push(b);
      out.set(p.key, { ...b, side });
    } else {
      out.set(p.key, null);
    }
  }
  return out;
}
