// 図面データ → 計算用モデル（純粋関数。three.js に依存しない）
// 壁の厚み分の延長、開口による壁の分割、ドアの軌跡などをここで求める。
import { pointInPoly, polyBBox, unionBBox } from './geom.js';

export const TOL = 5; // 開口が壁の線上にあるとみなす誤差(mm)
export const CORNER_TOL = 100; // 壁の端が他の壁の中心線に接しているとみなす誤差(mm)

// 壁1本 → 中心線の軸・座標。軸に平行でない壁は null
export function wallGeometry(w, wallTop) {
  const [ax, ay] = w.a, [bx, by] = w.b;
  let axis, c, m0, m1;
  if (Math.abs(ay - by) <= 1) { axis = 'x'; c = (ay + by) / 2; m0 = Math.min(ax, bx); m1 = Math.max(ax, bx); }
  else if (Math.abs(ax - bx) <= 1) { axis = 'y'; c = (ax + bx) / 2; m0 = Math.min(ay, by); m1 = Math.max(ay, by); }
  else return null;
  const z0 = w.z0 ?? 0;
  const h = w.h ?? (wallTop - z0);
  return { axis, c, m0, m1, s0: m0, s1: m1, t: w.t, z0, z1: z0 + h, material: w.material };
}

// 直交する壁に接する端（中心線から ±CORNER_TOL 以内）は、相手の厚みの半分か、相手の中心線に届く長さだけ延ばす。
// どの壁にも接していない自由端は延ばさない
export function extendWalls(wgs) {
  wgs.forEach((wg, i) => {
    if (!wg) return;
    const ext = (end) => {
      let e = 0;
      wgs.forEach((o, k) => {
        if (k === i || !o || o.axis === wg.axis) return;
        if (Math.abs(o.c - end) <= CORNER_TOL && wg.c >= o.m0 - CORNER_TOL && wg.c <= o.m1 + CORNER_TOL) {
          e = Math.max(e, o.t / 2, Math.abs(o.c - end));
        }
      });
      return e;
    };
    wg.s0 = wg.m0 - ext(wg.m0);
    wg.s1 = wg.m1 + ext(wg.m1);
  });
}

// 開口が壁の中心線の上にあるか。あれば壁に沿った範囲 {o0,o1}
export function matchOpening(op, wg) {
  if (!wg) return null;
  const [ax, ay] = op.a, [bx, by] = op.b;
  const along = wg.axis === 'x' ? [ax, bx] : [ay, by];
  const perp = wg.axis === 'x' ? [ay, by] : [ax, bx];
  if (Math.abs(perp[0] - wg.c) > TOL || Math.abs(perp[1] - wg.c) > TOL) return null;
  const o0 = Math.min(...along), o1 = Math.max(...along);
  if (o0 < wg.m0 - TOL || o1 > wg.m1 + TOL) return null;
  return { o0, o1 };
}

// 壁を開口でくり抜いて、箱の集まり（壁沿い s0..s1、高さ z0..z1）にする。
// ops: [{o0,o1,sill,head}]
export function splitWall(wg, ops) {
  const pieces = [];
  const add = (s0, s1, z0, z1) => { if (s1 - s0 > 0.5 && z1 - z0 > 0.5) pieces.push({ s0, s1, z0, z1 }); };
  const sorted = ops.map((o) => ({ ...o, o0: Math.max(o.o0, wg.s0), o1: Math.min(o.o1, wg.s1) }))
    .filter((o) => o.o1 > o.o0).sort((a, b) => a.o0 - b.o0);
  let cur = wg.s0;
  for (const o of sorted) {
    const o0 = Math.max(o.o0, cur);
    if (o0 > cur) add(cur, o0, wg.z0, wg.z1);
    if (o.o1 > o0) {
      add(o0, o.o1, wg.z0, Math.min(o.sill, wg.z1));   // 下（腰壁・窓下）
      add(o0, o.o1, Math.max(o.head, wg.z0), wg.z1);   // 上（まぐさ）
    }
    cur = Math.max(cur, o.o1);
  }
  add(cur, wg.s1, wg.z0, wg.z1);
  return pieces;
}

// 壁沿い区間 → 平面の矩形 [x0,y0,x1,y1]（厚み方向は中心線から ±t/2）
export function pieceRect(wg, s0, s1) {
  const h = wg.t / 2;
  return wg.axis === 'x' ? [s0, wg.c - h, s1, wg.c + h] : [wg.c - h, s0, wg.c + h, s1];
}

// 片開きドアの軌跡（ヒンジ側を中心にした扇形）。swing の "+" は壁に垂直な向きの +側（x軸の壁なら +y、y軸の壁なら +x）
export function doorSector(op, wg) {
  const H = op.hinge === 'b' ? op.b : op.a, E = op.hinge === 'b' ? op.a : op.b;
  const w = Math.hypot(E[0] - H[0], E[1] - H[1]);
  const u = [(E[0] - H[0]) / w, (E[1] - H[1]) / w];
  const sg = op.swing === '-' ? -1 : 1;
  const n = wg.axis === 'x' ? [0, sg] : [sg, 0];
  const poly = [[H[0], H[1]]];
  for (let i = 0; i <= 12; i++) {
    const t = (i / 12) * (Math.PI / 2), c = Math.cos(t), s = Math.sin(t);
    poly.push([H[0] + w * (c * u[0] + s * n[0]), H[1] + w * (c * u[1] + s * n[1])]);
  }
  return { H, E, u, n, w, poly };
}

// 部屋ごとの壁の仕上げ（部屋全体のクロス r.wall と、面ごとのアクセント r.accents）を、
// 壁の室内側の面に貼る薄い板（パネル）の一覧にする。開口はくり抜く。
// accents: [{ a:[x,y], b:[x,y], material, z0?, z1? }]  a-b は部屋の輪郭の辺の上。z は部屋の床から
export const PANEL_T = 4;
export function buildPanels(rooms, wgs, byWall, wallTop) {
  const out = [];
  for (const r of rooms) {
    const accents = r.accents || [];
    if (r.outdoor) continue;
    const fz = r.floorZ || 0, zc = fz + (r.ceil || wallTop), n = r.poly.length;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = r.poly[i], [bx, by] = r.poly[(i + 1) % n];
      let axis;
      if (Math.abs(ay - by) <= 1) axis = 'x'; else if (Math.abs(ax - bx) <= 1) axis = 'y'; else continue;
      const c = axis === 'x' ? ay : ax;
      const e0 = axis === 'x' ? Math.min(ax, bx) : Math.min(ay, by), e1 = axis === 'x' ? Math.max(ax, bx) : Math.max(ay, by);
      const mid = (e0 + e1) / 2;
      const dir = (axis === 'x' ? pointInPoly(mid, c + 10, r.poly) : pointInPoly(c + 10, mid, r.poly)) ? 1 : -1;
      // この辺に乗るアクセント
      const acc = [];
      for (const a of accents) {
        const aAxis = Math.abs(a.a[1] - a.b[1]) <= 1 ? 'x' : 'y';
        if (aAxis !== axis) continue;
        const ac = axis === 'x' ? a.a[1] : a.a[0];
        if (Math.abs(ac - c) > TOL) continue;
        const s0 = Math.max(e0, Math.min(axis === 'x' ? a.a[0] : a.a[1], axis === 'x' ? a.b[0] : a.b[1]));
        const s1 = Math.min(e1, Math.max(axis === 'x' ? a.a[0] : a.a[1], axis === 'x' ? a.b[0] : a.b[1]));
        if (s1 - s0 > 1) acc.push({ s0, s1, z0: fz + (a.z0 ?? 0), z1: a.z1 != null ? fz + a.z1 : zc, material: a.material, lift: 1 });
      }
      const segs = [...acc];
      segs.push({ s0: e0, s1: e1, z0: fz, z1: zc, material: r.wall || 'wall_base', lift: 0 });
      if (r.baseboard !== false) segs.push({ s0: e0, s1: e1, z0: fz, z1: fz + 60, material: r.baseboard || 'baseboard', lift: 2 });   // 巾木
      for (const sg of segs) {
        wgs.forEach((wg, j) => {
          if (!wg || wg.axis !== axis || Math.abs(wg.c + dir * wg.t / 2 - c) > 12) return;
          const s0 = Math.max(sg.s0, wg.s0), s1 = Math.min(sg.s1, wg.s1);
          const z0 = Math.max(sg.z0, wg.z0), z1 = Math.min(sg.z1, wg.z1);
          if (s1 - s0 < 1 || z1 - z0 < 1) return;
          for (const p of splitWall({ s0, s1, z0, z1 }, byWall[j])) {
            // アクセントは部屋全体のクロスの上に重ねる（lift で少し手前に出す）
            const n0 = c + dir * sg.lift * PANEL_T, n1 = c + dir * (sg.lift + 1) * PANEL_T;
            const [x0, y0, x1, y1] = axis === 'x' ? [p.s0, Math.min(n0, n1), p.s1, Math.max(n0, n1)] : [Math.min(n0, n1), p.s0, Math.max(n0, n1), p.s1];
            out.push({ x0, y0, x1, y1, z0: p.z0, z1: p.z1, material: sg.material, room: r.id });
          }
        });
      }
    }
  }
  return out;
}

// 壁の下端を、隣接する床下がり部屋（玄関など）の深さまで延ばす量（負の値）
function pitDepth(piece, wg, pits) {
  if (!pits.length) return 0;
  const half = wg.t / 2 + 60;
  const n = Math.max(1, Math.ceil((piece.s1 - piece.s0) / 200));
  let min = 0;
  for (let i = 0; i <= n; i++) {
    const s = piece.s0 + ((piece.s1 - piece.s0) * i) / n;
    for (const off of [0, -half, half]) {
      const [x, y] = wg.axis === 'x' ? [s, wg.c + off] : [wg.c + off, s];
      for (const r of pits) if (pointInPoly(x, y, r.poly)) min = Math.min(min, r.floorZ);
    }
  }
  return min;
}

export function buildLevel(lv, warnings) {
  const rooms = lv.rooms || [];
  const wgs = (lv.walls || []).map((w, i) => {
    const g = wallGeometry(w, lv.wallTop);
    if (!g) warnings.push(`${lv.id}: 壁${i}は x軸・y軸に平行でないため無視しました`);
    return g;
  });
  extendWalls(wgs);

  const openings = [];
  const byWall = wgs.map(() => []);
  (lv.openings || []).forEach((op, i) => {
    let found = false;
    wgs.forEach((wg, j) => {
      const m = matchOpening(op, wg);
      if (!m) return;
      found = true;
      const o = { ...op, wall: wg, wallIndex: j, o0: m.o0, o1: m.o1 };
      openings.push(o);
      byWall[j].push({ o0: m.o0, o1: m.o1, sill: op.sill ?? 0, head: op.head ?? lv.wallTop });
    });
    if (!found) warnings.push(`${lv.id}: 開口${i}(${op.label || op.type}) がどの壁の線上にも乗っていません`);
  });

  const pits = rooms.filter((r) => (r.floorZ || 0) < 0);
  const pieces = [];
  wgs.forEach((wg, j) => {
    if (!wg) return;
    for (const p of splitWall(wg, byWall[j])) {
      let z0 = p.z0;
      if (p.z0 === wg.z0 && wg.z0 <= 0) z0 = Math.min(z0, pitDepth(p, wg, pits));
      const [x0, y0, x1, y1] = pieceRect(wg, p.s0, p.s1);
      pieces.push({ x0, y0, x1, y1, z0, z1: p.z1, material: wg.material, wallIndex: j });
    }
  });

  const panels = buildPanels(rooms, wgs, byWall, lv.wallTop);

  const floorAt = (x, y) => {
    for (const r of rooms) if (pointInPoly(x, y, r.poly)) return r.floorZ || 0;
    return 0;
  };

  const doors = openings.filter((o) => o.type === 'door').map((o) => ({
    ...o, sector: doorSector(o, o.wall), floorZ: floorAt(...(o.hinge === 'b' ? o.b : o.a)),
  }));
  const fixtures = (lv.fixtures || []).map((f) => {
    const [x0, y0, x1, y1] = f.box;
    return { ...f, poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], bbox: { x0, y0, x1, y1 } };
  });
  const stairs = (lv.stairs || []).map((s) => ({ ...s, bbox: polyBBox(s.poly) }));

  let bbox = null;
  for (const p of pieces) bbox = unionBBox(bbox, { x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1 });
  for (const r of rooms) bbox = unionBBox(bbox, polyBBox(r.poly));
  if (!bbox) bbox = { x0: 0, y0: 0, x1: 1000, y1: 1000 };

  return { id: lv.id, name: lv.name || lv.id, z: lv.z || 0, wallTop: lv.wallTop, rooms, pieces, panels, ceilDrops: lv.ceilDrops || [], details: lv.details || [], stairsBelow: lv.stairsBelow || [], lights: lv.lights || [], services: lv.services || [], shades: lv.shades || [], openings, doors, fixtures, stairs, bbox, floorAt };
}

export function buildModel(data) {
  const warnings = [];
  const levels = (data.levels || []).map((lv) => buildLevel(lv, warnings));
  const byId = new Map(levels.map((l) => [l.id, l]));
  return { meta: data.meta || {}, materials: data.materials || {}, levels, byId, warnings };
}
