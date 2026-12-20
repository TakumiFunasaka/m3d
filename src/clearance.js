// すき間・重なり・壁吸着の計算（純粋関数・mm）。家具と障害物はどちらも凸多角形 [[x,y],...]
import { rectCorners, rectHalfExtents, polyBBox } from './geom.js';

const vOverlap = (a0, a1, b0, b1) => a0 < b1 - 1 && a1 > b0 + 1;

// 食い込み（めり込み）が eps より大きいときだけ重なりとみなす（接しているだけは重ならない）
export function polysOverlap(A, B, eps = 1) {
  for (const P of [A, B]) {
    for (let i = 0; i < P.length; i++) {
      const p = P[i], q = P[(i + 1) % P.length];
      let nx = q[1] - p[1], ny = p[0] - q[0];
      const l = Math.hypot(nx, ny); if (l === 0) continue;
      nx /= l; ny /= l;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of A) { const d = v[0] * nx + v[1] * ny; if (d < a0) a0 = d; if (d > a1) a1 = d; }
      for (const v of B) { const d = v[0] * nx + v[1] * ny; if (d < b0) b0 = d; if (d > b1) b1 = d; }
      if (Math.min(a1, b1) - Math.max(a0, b0) <= eps) return false;
    }
  }
  return true;
}

function rayHit(o, d, a, b) {
  const ex = b[0] - a[0], ey = b[1] - a[1];
  const den = d[0] * ey - d[1] * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const wx = a[0] - o[0], wy = a[1] - o[1];
  const t = (wx * ey - wy * ex) / den;
  const u = (wx * d[1] - wy * d[0]) / den;
  if (u < -1e-9 || u > 1 + 1e-9 || t < -0.5) return Infinity;
  return Math.max(t, 0);
}

// 凸多角形 A を方向 dir（単位ベクトル）に動かしたとき、B にぶつかるまでの距離。ぶつからなければ Infinity
export function sweepDistance(A, dir, B) {
  const nx = -dir[1], ny = dir[0];
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const v of A) { const d = v[0] * nx + v[1] * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
  for (const v of B) { const d = v[0] * nx + v[1] * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
  if (Math.min(a1, b1) - Math.max(a0, b0) <= 0.5) return Infinity; // 進路の横にずれている（接するだけ）
  let best = Infinity;
  const back = [-dir[0], -dir[1]];
  for (const p of A) for (let i = 0; i < B.length; i++) best = Math.min(best, rayHit(p, dir, B[i], B[(i + 1) % B.length]));
  for (const q of B) for (let i = 0; i < A.length; i++) best = Math.min(best, rayHit(q, back, A[i], A[(i + 1) % A.length]));
  return best;
}

// 階の固定障害物（壁・設備・階段）。z は階の床からの高さ
export function levelObstacles(lm) {
  const out = [];
  for (const p of lm.pieces) out.push({ poly: [[p.x0, p.y0], [p.x1, p.y0], [p.x1, p.y1], [p.x0, p.y1]], z0: p.z0, z1: p.z1, kind: 'wall' });
  for (const f of lm.fixtures) out.push({ poly: f.poly, z0: f.z0 ?? 0, z1: (f.z0 ?? 0) + f.h, kind: 'fixture', name: f.name });
  for (const s of lm.stairs) out.push({ poly: s.poly, z0: s.t != null ? s.z - s.t : 0, z1: s.z, kind: 'stair' });
  return out;
}

export const itemPoly = (it) => rectCorners(it.x, it.y, it.w, it.d, it.rot || 0);

// この2つは重なっていても・すき間を測る対象にもしない（敷物、机に入れた椅子）
export function ignorePair(a, b) {
  if (a.flat || b.flat) return true;
  return (a.tuckUnder && b.tuckable) || (b.tuckUnder && a.tuckable);
}

export const SIDES = ['front', 'back', 'left', 'right'];

// 家具の向き（局所 +y が正面）から 4辺の外向き単位ベクトル
export function sideDirs(rot = 0) {
  const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { front: [-s, c], back: [s, -c], right: [c, s], left: [-c, -s] };
}

/**
 * 家具1つの検査。
 * ctx: { statics, doors, others(同じ階の家具), floorAt(x,y)→階の床からの床高 }
 * 返り値: { overlap, kinds, doorHit, gaps:{front,back,left,right} }（gaps は withGaps のときだけ）
 */
export function checkItem(item, ctx, withGaps = false) {
  const poly = itemPoly(item);
  const fz = ctx.floorAt(item.x, item.y);
  const z0 = fz + (item.elev || 0), z1 = z0 + item.h;
  const obs = [];
  for (const s of ctx.statics) if (!item.flat && vOverlap(z0, z1, s.z0, s.z1)) obs.push(s);
  for (const o of ctx.others) {
    if (o.id === item.id || ignorePair(item, o)) continue;
    const oz0 = ctx.floorAt(o.x, o.y) + (o.elev || 0);
    if (vOverlap(z0, z1, oz0, oz0 + o.h)) obs.push({ poly: itemPoly(o), kind: 'furn', id: o.id });
  }
  const kinds = new Set();
  const free = [];
  for (const o of obs) {
    if (polysOverlap(poly, o.poly)) kinds.add(o.kind); else free.push(o);
  }
  let doorHit = false;
  if (!item.flat) {
    for (const d of ctx.doors) {
      if (vOverlap(z0, z1, d.sill ?? 0, d.head ?? 2000) && polysOverlap(poly, d.sector.poly)) { doorHit = true; break; }
    }
  }
  const res = { overlap: kinds.size > 0, kinds, doorHit };
  if (withGaps) {
    const dirs = sideDirs(item.rot || 0);
    res.gaps = {};
    for (const k of SIDES) {
      let best = Infinity;
      for (const o of free) best = Math.min(best, sweepDistance(poly, dirs[k], o.poly));
      res.gaps[k] = best;
    }
  }
  return res;
}

// 壁・設備の面に吸着。item の中心を (x,y) に置こうとしたときの補正後の位置
export function snapToObstacles(item, x, y, statics, floorZ, range = 80) {
  const { ex, ey } = rectHalfExtents(item.w, item.d, item.rot || 0);
  const z0 = floorZ + (item.elev || 0), z1 = z0 + item.h;
  const rel = statics.filter((o) => vOverlap(z0, z1, o.z0, o.z1)).map((o) => polyBBox(o.poly));
  let bx = null;
  for (const bb of rel) {
    if (!(y + ey > bb.y0 && y - ey < bb.y1)) continue;
    for (const v of [bb.x0 - ex, bb.x1 + ex]) { const d = Math.abs(v - x); if (d <= range && (!bx || d < bx.d)) bx = { d, v }; }
  }
  const nx = bx ? bx.v : x;
  let by = null;
  for (const bb of rel) {
    if (!(nx + ex > bb.x0 && nx - ex < bb.x1)) continue;
    for (const v of [bb.y0 - ey, bb.y1 + ey]) { const d = Math.abs(v - y); if (d <= range && (!by || d < by.d)) by = { d, v }; }
  }
  return { x: nx, y: by ? by.v : y, sx: !!bx, sy: !!by };
}
