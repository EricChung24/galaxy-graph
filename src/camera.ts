// 鏡頭：平移、縮放、飛行動畫。純數學，不碰畫面。

export interface Cam { x: number; y: number; k: number } // 畫面中心對到的世界座標、縮放倍率

export const MIN_K = 0.03;
export const MAX_K = 8;

export const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

export function worldToScreen(c: Cam, w: number, h: number, x: number, y: number): [number, number] {
  return [(x - c.x) * c.k + w / 2, (y - c.y) * c.k + h / 2];
}

export function screenToWorld(c: Cam, w: number, h: number, sx: number, sy: number): [number, number] {
  return [(sx - w / 2) / c.k + c.x, (sy - h / 2) / c.k + c.y];
}

/** 以螢幕上某一點為中心縮放，那一點底下的東西保持不動 */
export function zoomAt(c: Cam, w: number, h: number, sx: number, sy: number, k2: number): Cam {
  const k = clampK(k2);
  const [wx, wy] = screenToWorld(c, w, h, sx, sy);
  return { k, x: wx - (sx - w / 2) / k, y: wy - (sy - h / 2) / k };
}

export function fitBounds(
  b: { minX: number; minY: number; maxX: number; maxY: number }, w: number, h: number, pad = 0.9,
): Cam {
  const bw = Math.max(1, b.maxX - b.minX), bh = Math.max(1, b.maxY - b.minY);
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, k: clampK(Math.min(w / bw, h / bh) * pad) };
}

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
/** CSS 那種 cubic-bezier 曲線（x 方向用牛頓法反求），讓鏡頭和介面用同一種手感 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const bx = (t: number) => 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3;
  const by = (t: number) => 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3;
  const dx = (t: number) => 3 * x1 * (1 - t) ** 2 + 6 * (x2 - x1) * t * (1 - t) + 3 * (1 - x2) * t * t;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= (bx(t) - x) / d;
      t = Math.min(1, Math.max(0, t));
    }
    return by(t);
  };
}
/** 鏡頭飛行：起步溫和、中段加速、最後很長一段慢慢停下 */
export const easeFly = cubicBezier(0.45, 0, 0.15, 1);

export const easeOutBack = (t: number) => {
  const c1 = 1.4, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/**
 * 飛行：先拉遠再推近（像太空船跳躍），縮放在對數空間插值，看起來等速。
 * 回傳 0..1 進度對應的鏡頭。
 */
export function flyPath(a: Cam, b: Cam, w: number, h: number): (t: number) => Cam {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  // 兩點都要能放進畫面時的倍率，當作中途最遠的那一刻
  const viewK = Math.min(w, h) / Math.max(1, dist * 1.4);
  const midK = clampK(Math.min(a.k, b.k, viewK));
  const la = Math.log(a.k), lb = Math.log(b.k), lm = Math.log(midK);
  return (t: number) => {
    const e = easeFly(Math.min(1, Math.max(0, t)));
    // 拋物線：t=0 → a.k，t=0.5 附近 → midK，t=1 → b.k
    const lin = la + (lb - la) * e;
    const bump = (lm - Math.min(la, lb)) * 4 * e * (1 - e);
    const k = Math.exp(Math.min(lin, lin + bump));
    return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, k };
  };
}

export function flyDuration(a: Cam, b: Cam, reduced: boolean): number {
  if (reduced) return 0;
  const d = Math.hypot(b.x - a.x, b.y - a.y) * Math.max(a.k, b.k);
  return Math.min(1800, 650 + Math.sqrt(d) * 18 + Math.abs(Math.log(b.k / a.k)) * 140);
}
