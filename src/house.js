// モデル → three.js のメッシュ。座標は mm → m（x→X, y→Z, 高さ→Y）
import * as THREE from 'three';
import { scanSegments, polyBBox, pointInPoly } from './geom.js';
import { finishMat, hasTexture } from './textures.js';

const MM = 0.001;
const unit = new THREE.BoxGeometry(1, 1, 1);
const mats = new Map();
export function stdMat(color, o = {}) {
  const key = color + JSON.stringify(o);
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...o }));
  return mats.get(key);
}
const glassMat = new THREE.MeshStandardMaterial({ color: 0x9fd0e8, roughness: 0.1, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
const TOP = '#4a4c50';

// 平面の矩形 [x0,y0]-[x1,y1] を z0..z1 の箱にする
export function addBox(g, x0, y0, x1, y1, z0, z1, mat, shadow = true) {
  const m = new THREE.Mesh(unit, mat);
  m.scale.set((x1 - x0) * MM, (z1 - z0) * MM, (y1 - y0) * MM);
  m.position.set(((x0 + x1) / 2) * MM, ((z0 + z1) / 2) * MM, ((y0 + y1) / 2) * MM);
  m.castShadow = shadow; m.receiveShadow = true;
  g.add(m);
  return m;
}

// addBox と同じ箱だが、模様が実寸で出るように UV を mm 基準にする（1 = 1m）
export function texBox(g, x0, y0, x1, y1, z0, z1, mat, shadow = true) {
  const w = (x1 - x0) * MM, h = (z1 - z0) * MM, d = (y1 - y0) * MM;
  const geo = new THREE.BoxGeometry(w, h, d); geo.type = 'TexBox';
  const uv = geo.attributes.uv;
  // 面の順: +x, -x, +y, -y, +z, -z（各4頂点）
  const dims = [[d, h, y0, z0], [d, h, y0, z0], [w, d, x0, y0], [w, d, x0, y0], [w, h, x0, z0], [w, h, x0, z0]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k, [su, sv, ou, ov] = dims[f];
    uv.setXY(i, uv.getX(i) * su + ou * MM, uv.getY(i) * sv + ov * MM);
  }
  const m = new THREE.Mesh(geo, mat);
  m.position.set(((x0 + x1) / 2) * MM, ((z0 + z1) / 2) * MM, ((y0 + y1) / 2) * MM);
  m.castShadow = shadow; m.receiveShadow = true;
  g.add(m);
  return m;
}

// 多角形を上面 zTop・厚み thick の板（柱）にする
export function polySlab(poly, zTop, thick, mat, shadow = true) {
  const shape = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x * MM, -y * MM)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thick * MM, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.position.y = (zTop - thick) * MM;
  m.castShadow = shadow; m.receiveShadow = true;
  return m;
}

const shadeHex = (hex, k) => '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();
const clip = (z0, z1, cut) => (cut == null ? [z0, z1] : (z0 >= cut ? null : [z0, Math.min(z1, cut)]));
const isWood = (key, m) => /wood|ash|oak|walnut|birch|maple|teak/i.test(key) || /木/.test(m?.name || '');

function lines(g, pts, color, opacity) {
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  g.add(l); return l;
}

/**
 * 1つの階を組み立てる。opts.cut: 壁を切る高さ(mm, 階の床から)。null なら切らない。
 * 子グループ: ceil（天井）, doors（ドアの軌跡）, grid（910グリッド）
 */
export function buildLevelGroup(lm, materials, grid, cut) {
  const root = new THREE.Group();
  root.position.y = lm.z * MM;
  const wallColor = materials.wall_base?.color || '#f4f2ee';
  const colorOf = (k) => materials[k]?.color || wallColor;

  // 床（厚み100mmの板）・木目の目地
  for (const r of lm.rooms) {
    if (r.void) continue;   // 吹き抜け（床なし）
    const fz = r.floorZ || 0;
    const mat = materials[r.floor];
    const col = mat?.color || '#cccccc';
    const bbr = polyBBox(r.poly), grainX = r.grain ? r.grain === 'x' : bbr.x1 - bbr.x0 >= bbr.y1 - bbr.y0;
    const top = hasTexture(materials, r.floor) ? finishMat(materials, r.floor, { rot: grainX ? 0 : 90, side: THREE.DoubleSide }) : stdMat(col, { side: THREE.DoubleSide });
    const m = polySlab(r.poly, fz, 100, [top, stdMat(shadeHex(col, 0.7))], false);
    m.receiveShadow = true;
    root.add(m);
    if (isWood(r.floor, mat) && !hasTexture(materials, r.floor)) {
      const bb = polyBBox(r.poly), alongX = bb.x1 - bb.x0 >= bb.y1 - bb.y0, pts = [];
      const y = (fz + 2) * MM, step = 150;
      // 板の目地は長手方向に走らせる
      const fixed = alongX ? 'y' : 'x';
      const lo = alongX ? bb.y0 : bb.x0, hi = alongX ? bb.y1 : bb.x1;
      for (let c = Math.ceil(lo / step) * step; c < hi; c += step) {
        for (const [a, b] of scanSegments(r.poly, fixed, c)) {
          if (alongX) pts.push(a * MM, y, c * MM, b * MM, y, c * MM); else pts.push(c * MM, y, a * MM, c * MM, y, b * MM);
        }
      }
      if (pts.length) lines(root, pts, shadeHex(col, 0.6), 0.35);
    }
  }

  // 壁（開口でくり抜き済みの箱）
  for (const p of lm.pieces) {
    const c = clip(p.z0, p.z1, cut); if (!c) continue;
    if (p.material === 'wall_ext' && hasTexture(materials, p.material)) {
      // 外壁。壁の本体は室内の色のままにして、屋外に面した面にだけ外装材を貼る（室内側に外装の色が出ないように）
      const indoor = (x, y) => lm.rooms.some((r) => !r.outdoor && pointInPoly(x, y, r.poly));
      const alongX = p.x1 - p.x0 >= p.y1 - p.y0, mx = (p.x0 + p.x1) / 2, my = (p.y0 + p.y1) / 2, D = 150, T = 8;
      const atOpening = (v) => lm.openings.some((o) => (o.wall.axis === 'x') === alongX && Math.abs(o.wall.c - (alongX ? my : mx)) < 60 && (Math.abs(o.o0 - v) < 3 || Math.abs(o.o1 - v) < 3));
      // [外側の確認点, 貼る板の箱, 短い面か]
      const faces = alongX
        ? [[[mx, p.y0 - D], [p.x0, p.y0 - T, p.x1, p.y0], 0], [[mx, p.y1 + D], [p.x0, p.y1, p.x1, p.y1 + T], 0], [[p.x0 - D, my], [p.x0 - T, p.y0, p.x0, p.y1], p.x0], [[p.x1 + D, my], [p.x1, p.y0, p.x1 + T, p.y1], p.x1]]
        : [[[p.x0 - D, my], [p.x0 - T, p.y0, p.x0, p.y1], 0], [[p.x1 + D, my], [p.x1, p.y0, p.x1 + T, p.y1], 0], [[mx, p.y0 - D], [p.x0, p.y0 - T, p.x1, p.y0], p.y0], [[mx, p.y1 + D], [p.x0, p.y1, p.x1, p.y1 + T], p.y1]];
      const sidingMat = finishMat(materials, p.material), inner = stdMat(wallColor);
      addBox(root, p.x0, p.y0, p.x1, p.y1, c[0], c[1], [inner, inner, stdMat(TOP), inner, inner, inner]);
      // 面に沿って何点か調べ、1点でも室内に面していれば室内側の面（間仕切りの厚みの所に当たっても見落とさないように）
      const facesIndoor = (pt, b) => {
        const horiz = b[2] - b[0] > b[3] - b[1], lo = horiz ? b[0] : b[1], hi = horiz ? b[2] : b[3];
        for (let k = 0; k <= 12; k++) { const v = lo + ((hi - lo) * (k + 0.5)) / 13; for (const e of [0, 300]) {
          const q = horiz ? [v, pt[1] + Math.sign(pt[1] - my) * e] : [pt[0] + Math.sign(pt[0] - mx) * e, v];
          if (indoor(q[0], q[1])) return true;
        } }
        return false;
      };
      for (const [pt, b, end] of faces) {
        if (indoor(pt[0], pt[1]) || facesIndoor(pt, b) || (end && atOpening(end))) continue;
        texBox(root, b[0], b[1], b[2], b[3], c[0], c[1], sidingMat);
      }
    } else if (hasTexture(materials, p.material)) {
      const side = finishMat(materials, p.material);
      texBox(root, p.x0, p.y0, p.x1, p.y1, c[0], c[1], [side, side, stdMat(TOP), side, side, side]);
    } else {
      const side = stdMat(colorOf(p.material));
      addBox(root, p.x0, p.y0, p.x1, p.y1, c[0], c[1], [side, side, stdMat(TOP), side, side, side]);
    }
  }

  // 壁の仕上げ（部屋ごとのクロス・アクセント面）。壁の室内側に貼る薄い板
  for (const p of lm.panels || []) {
    const c = clip(p.z0, p.z1, cut); if (!c) continue;
    texBox(root, p.x0, p.y0, p.x1, p.y1, c[0], c[1], finishMat(materials, p.material, { fallback: wallColor }), false);
  }

  // 開口の建具
  const frameWh = stdMat(materials.door_wh?.color || '#e9e6df'), leafWh = stdMat(materials.door_wh?.color || '#e9e6df'), slideWh = stdMat(shadeHex(materials.door_wh?.color || '#e9e6df', 0.96));
  const doorsG = new THREE.Group(); doorsG.name = 'doors';
  const leaves = [];   // 動く建具（開け閉めできる扉）
  for (const o of lm.openings) {
    const wg = o.wall, sill = o.sill ?? 0, head = o.head ?? lm.wallTop;
    // 枠・扉の色。frame / leaf に色か材料名を書くと既定（白）から変えられる
    const pick = (v, d) => (v ? stdMat(materials[v]?.color || v) : d);
    const frame = pick(o.frame, frameWh), leafMat = pick(o.leaf, leafWh), slideMat = pick(o.leaf, slideWh);
    const wbox = (s0, s1, p0, p1, z0, z1, mat, shadow = true) => {
      const c = clip(z0, z1, cut); if (!c) return;
      if (wg.axis === 'x') addBox(root, s0, wg.c + p0, s1, wg.c + p1, c[0], c[1], mat, shadow);
      else addBox(root, wg.c + p0, s0, wg.c + p1, s1, c[0], c[1], mat, shadow);
    };
    const fw = 45, dep = Math.min(wg.t, 90), w = o.o1 - o.o0;
    const frameAll = (withBottom) => {
      wbox(o.o0, o.o0 + fw, -dep / 2, dep / 2, sill, head, frame);
      wbox(o.o1 - fw, o.o1, -dep / 2, dep / 2, sill, head, frame);
      wbox(o.o0, o.o1, -dep / 2, dep / 2, head - fw, head, frame);
      if (withBottom) wbox(o.o0, o.o1, -dep / 2, dep / 2, sill, sill + fw, frame);
    };
    if (o.type === 'window') {
      const ext = lm.pieces.find((p) => p.material === 'wall_ext') && wg.t >= 150;
      if (ext) {
        // 外壁の窓。屋外側は黒いサッシ、室内側は部屋の枠の色。壁の厚みいっぱいに回して、開口の小口も隠す
        const mid = (o.o0 + o.o1) / 2, d = wg.t / 2 + 120;
        const inside = (sg) => lm.rooms.some((r) => !r.outdoor && (wg.axis === 'x' ? pointInPoly(mid, wg.c + sg * d, r.poly) : pointInPoly(wg.c + sg * d, mid, r.poly)));
        const inSg = inside(1) ? 1 : inside(-1) ? -1 : 0, sash = stdMat(materials.sash_black?.color || '#26272a');
        const ring = (p0, p1, mat, f) => {
          wbox(o.o0, o.o0 + f, p0, p1, sill, head, mat); wbox(o.o1 - f, o.o1, p0, p1, sill, head, mat);
          wbox(o.o0, o.o1, p0, p1, head - f, head, mat); wbox(o.o0, o.o1, p0, p1, sill, sill + f, mat);
          if (w > 1500) wbox(mid - 22, mid + 22, p0, p1, sill, head, mat);
        };
        const h2 = wg.t / 2 + 6;
        if (inSg === 0) ring(-h2, h2, sash, fw);
        else { ring(inSg > 0 ? -h2 : 0, inSg > 0 ? 0 : h2, sash, fw + 12); ring(inSg > 0 ? 8 : -h2, inSg > 0 ? h2 : -8, frame, 26); }
      } else {
      frameAll(true);
      if (w > 1500) wbox((o.o0 + o.o1) / 2 - 20, (o.o0 + o.o1) / 2 + 20, -dep / 2, dep / 2, sill, head, frame);
      }
      const c = clip(sill, head, cut);
      if (c) {
        const gz = c, a = wg.axis === 'x';
        const mesh = a ? addBox(root, o.o0, wg.c - 6, o.o1, wg.c + 6, gz[0], gz[1], glassMat, false)
          : addBox(root, wg.c - 6, o.o0, wg.c + 6, o.o1, gz[0], gz[1], glassMat, false);
        mesh.renderOrder = 2;
      }
    } else if (o.type === 'door' || o.type === 'sliding' || o.type === 'fold') {
      frameAll(false);
      const z0 = sill, z1 = head - (o.type === 'door' ? 30 : fw), c = clip(z0, z1, cut);
      if (!c) continue;
      const hh = c[1] - c[0], ym = ((c[0] + c[1]) / 2) * MM;
      // 板1枚（ローカルの +X 方向に幅 pw。原点は板の端）
      const panel = (pw, mat) => { const m = new THREE.Mesh(unit, mat); m.scale.set(pw * MM, hh * MM, 36 * MM); m.position.set((pw / 2) * MM, ym, 0); m.castShadow = true; m.receiveShadow = true; return m; };
      const ang = (d) => Math.atan2(-d[1], d[0]);
      const turn = (a0, a1) => { let d = a1 - a0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
      const along = wg.axis === 'x' ? [1, 0] : [0, 1];
      const P0 = wg.axis === 'x' ? [o.o0, wg.c] : [wg.c, o.o0], P1 = wg.axis === 'x' ? [o.o1, wg.c] : [wg.c, o.o1];
      const leaf = { o, level: lm.id, t: 1, target: 1, planT: 1, group: new THREE.Group(),
        rect: wg.axis === 'x' ? { x0: o.o0, x1: o.o1, y0: wg.c - 30, y1: wg.c + 30, z0, z1 } : { x0: wg.c - 30, x1: wg.c + 30, y0: o.o0, y1: o.o1, z0, z1 },
        center: [(P0[0] + P1[0]) / 2, (P0[1] + P1[1]) / 2] };
      leaf.group.userData.leaf = leaf;
      if (o.type === 'door') {
        const sc = lm.doors.find((d) => d.wallIndex === o.wallIndex && d.a === o.a), s = sc?.sector;
        if (!s) continue;
        // 片開き。ヒンジ H を軸に、閉じた向き u から開いた向き n へ 90度
        const pivot = new THREE.Group(); pivot.position.set(s.H[0] * MM, 0, s.H[1] * MM);
        pivot.add(panel(s.w, leafMat)); leaf.group.add(pivot);
        const a0 = ang(s.u), da = turn(a0, ang(s.n));
        leaf.set = (t) => { pivot.rotation.y = a0 + da * t; };
        const fz = sc.floorZ + 4;
        const fan = polySlab(s.poly, fz, 2, new THREE.MeshBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.2, depthWrite: false }), false);
        fan.renderOrder = 1; doorsG.add(fan);
        const pts = []; for (const [x, y] of s.poly) pts.push(x * MM, fz * MM + 0.004, y * MM);
        pts.push(s.poly[0][0] * MM, fz * MM + 0.004, s.poly[0][1] * MM);
        doorsG.add(new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)), new THREE.LineBasicMaterial({ color: 0x2563eb })));
      } else if (o.type === 'sliding') {
        // 片引き戸。slide: 開けるときに動く向き（壁に沿って +/-）。side: 壁の外に付く戸（アウトセット）ならその側（+/-）
        const sd = o.slide === '-' ? -1 : 1, off = o.side ? (o.side === '-' ? -1 : 1) * (wg.t / 2 + 24) : 0;
        const pg = new THREE.Group(); pg.rotation.y = ang(along);
        if (o.glass) {
          const f = 38, bar = (x0, x1, y0, y1) => { const m = new THREE.Mesh(unit, leafMat); m.scale.set((x1 - x0) * MM, (y1 - y0) * MM, 36 * MM); m.position.set(((x0 + x1) / 2) * MM, ((y0 + y1) / 2) * MM, 0); m.castShadow = true; pg.add(m); };
          bar(0, f, c[0], c[1]); bar(w - f, w, c[0], c[1]); bar(f, w - f, c[1] - f, c[1]); bar(f, w - f, c[0], c[0] + f);
          const g = new THREE.Mesh(unit, glassMat); g.scale.set((w - 2 * f) * MM, (hh - 2 * f) * MM, 8 * MM); g.position.set((w / 2) * MM, ym, 0); g.renderOrder = 2; pg.add(g);
        } else pg.add(panel(w, slideMat));
        leaf.group.add(pg);
        const base = wg.axis === 'x' ? [P0[0], P0[1] + off] : [P0[0] + off, P0[1]];
        leaf.set = (t) => { pg.position.set((base[0] + along[0] * sd * t * w) * MM, 0, (base[1] + along[1] * sd * t * w) * MM); };
        if (off) { const k = wg.axis === 'x' ? 'y' : 'x'; leaf.rect[k + '0'] += off; leaf.rect[k + '1'] += off; }
      } else {
        // 折れ戸（2枚折れ×左右）。swing の側へ畳む
        const q = w / 4, n = wg.axis === 'x' ? [0, o.swing === '-' ? -1 : 1] : [o.swing === '-' ? -1 : 1, 0], sets = [];
        for (const [P, d] of [[P0, along], [P1, [-along[0], -along[1]]]]) {
          const g1 = new THREE.Group(); g1.position.set(P[0] * MM, 0, P[1] * MM); g1.add(panel(q, leafMat));
          const g2 = new THREE.Group(); g2.position.set(q * MM, 0, 0); g2.add(panel(q, leafMat)); g1.add(g2);
          leaf.group.add(g1);
          const a0 = ang(d), da = turn(a0, ang(n)) * 0.93;
          sets.push((t) => { g1.rotation.y = a0 + da * t; g2.rotation.y = -2 * da * t; });
        }
        leaf.set = (t) => { for (const f of sets) f(t); };
      }
      leaf.set(leaf.t);
      root.add(leaf.group); leaves.push(leaf);
    }
  }
  root.userData.doors = leaves;
  root.add(doorsG);

  // 設備・階段
  for (const f of lm.fixtures) {
    const c = clip(f.z0 ?? 0, (f.z0 ?? 0) + f.h, cut); if (!c) continue;
    if (f.material && hasTexture(materials, f.material)) {
      // 側面は模様つき、上面は top の色（天板）
      const side = finishMat(materials, f.material), top = f.top ? stdMat(f.top, { roughness: 0.45 }) : side;
      texBox(root, f.box[0], f.box[1], f.box[2], f.box[3], c[0], c[1], [side, side, top, side, side, side]);
    } else addBox(root, f.box[0], f.box[1], f.box[2], f.box[3], c[0], c[1], stdMat(f.color || '#999999'));
  }
  // 造作（格子・ふかし壁など）。当たり判定や名前の表示には使わない、見た目だけの箱
  for (const d of lm.details || []) {
    const c = clip(d.z0, d.z1, cut); if (!c) continue;
    const [x0, y0, x1, y1] = d.box;
    if (hasTexture(materials, d.material)) texBox(root, x0, y0, x1, y1, c[0], c[1], finishMat(materials, d.material));
    else addBox(root, x0, y0, x1, y1, c[0], c[1], stdMat(materials[d.material]?.color || d.color || wallColor));
  }
  // 電気・空調・カーテン（コンセント、エアコン、レール）。平面で場所が分かるよう、床にも色つきの印を置く（歩くときは隠す）
  const marks = new THREE.Group(); marks.name = 'svcmarks';
  const FACE = { '+x': [1, 0], '-x': [-1, 0], '+y': [0, 1], '-y': [0, -1] };
  for (const sv of lm.services || []) {
    if (sv.type === 'outlet') {
      const [nx, ny] = FACE[sv.face] || [0, 1], fz = sv.z ?? 200;
      const hw = sv.n > 3 ? 105 : 35, c = clip(fz - 60, fz + 60, cut);
      if (c) {
        const [x0, x1] = nx ? [Math.min(sv.x, sv.x + nx * 8), Math.max(sv.x, sv.x + nx * 8)] : [sv.x - hw, sv.x + hw];
        const [y0, y1] = ny ? [Math.min(sv.y, sv.y + ny * 8), Math.max(sv.y, sv.y + ny * 8)] : [sv.y - hw, sv.y + hw];
        addBox(root, x0, y0, x1, y1, c[0], c[1], stdMat('#f4f3ef', { roughness: 0.6 }), false);
      }
      const col = sv.tags?.includes('tv') ? 0x2563eb : sv.tags?.includes('lan') ? 0x16a34a : 0xd97706;
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.055, 20), new THREE.MeshBasicMaterial({ color: col }));
      const mz = lm.floorAt(sv.x + nx * 90, sv.y + ny * 90);
      dot.rotation.x = -Math.PI / 2; dot.position.set((sv.x + nx * 90) * MM, (mz + 6) * MM, (sv.y + ny * 90) * MM);
      marks.add(dot);
    } else if (sv.type === 'ac') {
      const c = clip(sv.z0, sv.z0 + sv.h, cut); if (!c) continue;
      const m = addBox(root, sv.box[0], sv.box[1], sv.box[2], sv.box[3], c[0], c[1], sv.future
        ? new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }) : stdMat('#f6f6f4', { roughness: 0.5 }), !sv.future);
      if (sv.future) m.renderOrder = 2;
    } else if (sv.type === 'rail') {
      const c = clip(sv.z - 22, sv.z, cut); if (!c) continue;
      const [ax, ay] = sv.a, [bx, by] = sv.b, t = sv.kind === 'blind' || sv.kind === 'roll' ? 30 : 12;
      addBox(root, Math.min(ax, bx) - (ax === bx ? t : 0), Math.min(ay, by) - (ay === by ? t : 0), Math.max(ax, bx) + (ax === bx ? t : 0), Math.max(ay, by) + (ay === by ? t : 0),
        c[0] - (sv.kind === 'blind' || sv.kind === 'roll' ? 40 : 0), c[1], stdMat(sv.kind === 'blind' ? '#a98560' : '#f1f0ec', { roughness: 0.5 }), false);
    }
  }
  root.add(marks);
  const stairMat = stdMat(colorOf(materials.stair ? 'stair' : 'wood'));
  for (const s of lm.stairs) root.add(polySlab(s.poly, s.z, s.t ?? s.z, stairMat));
  // 下の階から上がってくる階段（この階から見下ろしたときに見える分）
  const belowG = new THREE.Group(); belowG.name = 'below';
  if (cut == null) for (const s of lm.stairsBelow || []) belowG.add(polySlab(s.poly, s.z, s.t, stairMat));
  root.add(belowG);

  // 天井（歩くときだけ見せる）
  const ceil = new THREE.Group(); ceil.name = 'ceil';
  for (const r of lm.rooms) {
    if (r.outdoor || r.void) continue;
    const cm = r.ceilMat ? finishMat(materials, r.ceilMat, { side: THREE.DoubleSide, brighten: true, rot: r.ceilRot || 0 }) : stdMat(materials.ceil_base?.color || '#fbfaf7', { side: THREE.DoubleSide, emissive: '#5c5a56' });
    const m = polySlab(r.poly, (r.floorZ || 0) + (r.ceil || lm.wallTop) + 20, 20, cm, false);
    ceil.add(m);
  }
  // 下がり天井（z: 床からの高さ、top: もとの天井の高さ）
  for (const d of lm.ceilDrops || []) {
    const cm = finishMat(materials, d.material, { side: THREE.DoubleSide, brighten: true, rot: d.rot || 0 });
    ceil.add(polySlab(d.poly, d.top, d.top - d.z, cm, false));
  }
  root.add(ceil);

  // 910mm グリッド（部屋の床の上、多角形の内側だけ）
  const gridG = new THREE.Group(); gridG.name = 'grid';
  const pts = [];
  for (const r of lm.rooms) {
    const bb = polyBBox(r.poly), y = ((r.floorZ || 0) + 3) * MM;
    for (let c = Math.ceil(bb.x0 / grid) * grid; c < bb.x1; c += grid)
      for (const [a, b] of scanSegments(r.poly, 'x', c)) pts.push(c * MM, y, a * MM, c * MM, y, b * MM);
    for (let c = Math.ceil(bb.y0 / grid) * grid; c < bb.y1; c += grid)
      for (const [a, b] of scanSegments(r.poly, 'y', c)) pts.push(a * MM, y, c * MM, b * MM, y, c * MM);
  }
  if (pts.length) lines(gridG, pts, '#000000', 0.16);
  root.add(gridG);

  return root;
}
