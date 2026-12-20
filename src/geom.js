// 平面幾何の小道具（純粋関数・単位mm・DOM/three 不使用）

export function pointInPoly(x, y, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function polyBBox(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

export function unionBBox(a, b) {
  if (!a) return b; if (!b) return a;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

// 中心(cx,cy)・幅w(局所x)・奥行d(局所y)・回転rot(度, 図面上で時計回りが正) の四隅
export function rectCorners(cx, cy, w, d, rot = 0) {
  const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
    .map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

// 回転した矩形を囲む軸平行の半幅
export function rectHalfExtents(w, d, rot = 0) {
  const r = (rot * Math.PI) / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  return { ex: (w * c + d * s) / 2, ey: (w * s + d * c) / 2 };
}

export const snapTo = (v, step = 10) => Math.round(v / step) * step;

// 多角形の内側にある、固定座標 c の直線上の区間。
// fixed='x' なら x=c の直線の y 区間、'y' なら y=c の直線の x 区間を [[a,b],...] で返す。
export function scanSegments(poly, fixed, c) {
  const k = fixed === 'x' ? 0 : 1, o = 1 - k, hits = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[j], q = poly[i];
    if ((p[k] <= c && q[k] > c) || (q[k] <= c && p[k] > c)) {
      hits.push(p[o] + ((c - p[k]) / (q[k] - p[k])) * (q[o] - p[o]));
    }
  }
  hits.sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < hits.length; i += 2) out.push([hits[i], hits[i + 1]]);
  return out;
}
