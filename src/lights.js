// 照明器具（house.json の各階の lights）。器具の形と、点灯したときの光を作る。
// 座標は mm（x→X, y→Z, 高さ→Y）。影は落とさない（壁や床を通り抜けるので、広がりは目安）
import * as THREE from 'three';

const MM = 0.001;
const K = 0.007;   // ルーメン → three の明るさ（この画面の露出に合わせた係数）
const TEMP = { 2700: '#ffd3a1', 3500: '#ffe6c8', 5000: '#f6f7ff' };
const tempColor = (k) => TEMP[k] || TEMP[2700];

function glow(color) { return new THREE.MeshStandardMaterial({ color: '#f4f1ea', emissive: color, emissiveIntensity: 0, roughness: 0.6 }); }
const solid = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0.1 });

function spot(g, x, y, z, color, lm, angle, tx = x, ty = y, tz = 0, dist = 7) {
  const l = new THREE.SpotLight(color, lm * K / (2 * Math.PI * (1 - Math.cos(angle))) * 6.28, dist, angle, 0.7, 2);
  l.position.set(x * MM, z * MM, y * MM); l.target.position.set(tx * MM, tz * MM, ty * MM);
  l.visible = false; g.add(l, l.target);
  return l;
}
function point(g, x, y, z, color, lm, dist = 4) {
  const l = new THREE.PointLight(color, lm * K * 0.5, dist, 2);
  l.position.set(x * MM, z * MM, y * MM); l.visible = false; g.add(l);
  return l;
}
function cyl(g, x, y, z, r, h, mat) {   // z = 下端
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r * MM, r * MM, h * MM, 24), mat);
  m.position.set(x * MM, (z + h / 2) * MM, y * MM); g.add(m); return m;
}
function box(g, x0, y0, x1, y1, z0, z1, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry((x1 - x0) * MM, (z1 - z0) * MM, (y1 - y0) * MM), mat);
  m.position.set(((x0 + x1) / 2) * MM, ((z0 + z1) / 2) * MM, ((y0 + y1) / 2) * MM); g.add(m); return m;
}

/** 1つの階の照明。戻り値 { group, lamps:[{ lights:[], mats:[] }] } */
export function buildLamps(lm) {
  const group = new THREE.Group(); group.name = 'lamps';
  const lamps = [];
  for (const L of lm.lights || []) {
    const col = tempColor(L.k), lights = [], mats = [];
    const gm = () => { const m = glow(col); mats.push(m); return m; };
    const { x, y, z } = L;
    if (L.type === 'down') {            // ダウンライト（埋込 φ75）
      cyl(group, x, y, z - 6, 52, 6, solid(L.trim || '#f2f2f0'));
      cyl(group, x, y, z - 8, 36, 3, gm());
      lights.push(spot(group, x, y, z - 10, col, L.lm || 400, 0.6));
    } else if (L.type === 'ceiling') {  // シーリングライト（直径 d、厚み h、枠の色 ring）
      const d = L.d || 500, hh = L.h || 100;
      if (L.ring) cyl(group, x, y, z - hh, d / 2, hh, solid(L.ring));
      cyl(group, x, y, z - hh - (L.ring ? 12 : 0), d / 2 - (L.ring ? 25 : 0), L.ring ? 12 : hh, gm());
      lights.push(spot(group, x, y, z - hh - 20, col, L.lm || 3000, 1.25));
    } else if (L.type === 'pendant') {  // ペンダント。drop: 天井から灯具の下端まで
      const drop = L.drop || 900, d = L.d || 155, hh = L.h || 129;
      cyl(group, x, y, z - drop + hh, 3, drop - hh, solid('#222222'));
      cyl(group, x, y, z - drop + hh * 0.35, d / 2, hh * 0.65, solid(L.shade || '#6f6f6f'));
      cyl(group, x, y, z - drop, d / 2 - 15, hh * 0.35, gm());
      lights.push(spot(group, x, y, z - drop, col, L.lm || 450, 0.9));
      lights.push(point(group, x, y, z - drop + 30, col, (L.lm || 450) * 0.25, 2.5));
    } else if (L.type === 'spot') {     // スポットライト（レール・壁付け）。to: 照らす点 [x,y,z]
      const [tx, ty, tz] = L.to || [x, y, 0];
      cyl(group, x, y, z - 110, 32, 110, solid(L.body || '#1e1e1e'));
      cyl(group, x, y, z - 113, 26, 3, gm());
      lights.push(spot(group, x, y, z - 115, col, L.lm || 600, L.angle || 0.45, tx, ty, tz));
    } else if (L.type === 'line') {     // ライン照明（間接照明・手元灯）。a-b の線、up: 上向きに光る
      const [ax, ay] = L.a, [bx, by] = L.b, w = 14;
      box(group, Math.min(ax, bx) - w, Math.min(ay, by) - w, Math.max(ax, bx) + w, Math.max(ay, by) + w, z - 12, z + 12, gm());
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 1500));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n, px = ax + (bx - ax) * t, py = ay + (by - ay) * t;
        lights.push(point(group, px + (L.off?.[0] || 0), py + (L.off?.[1] || 0), z + (L.up ? 120 : -120), col, (L.lm || 1500) / n * (L.up ? 1.4 : 1), 3.5));
      }
    } else if (L.type === 'bracket') {  // 壁付けのブラケット（球）
      const m = new THREE.Mesh(new THREE.SphereGeometry((L.d || 115) / 2 * MM, 20, 14), gm());
      m.position.set(x * MM, z * MM, y * MM); group.add(m);
      lights.push(point(group, x, y, z, col, L.lm || 500, 3));
    } else if (L.type === 'rail') {     // ライティングレール（光らない）
      const [ax, ay] = L.a, [bx, by] = L.b;
      box(group, Math.min(ax, bx) - 17, Math.min(ay, by) - 17, Math.max(ax, bx) + 17, Math.max(ay, by) + 17, z - 4, z, solid('#1b1b1b'));
    }
    if (lights.length || mats.length) lamps.push({ lights, mats, def: L });
  }
  return { group, lamps };
}

export function setLamps(lamps, on) {
  for (const l of lamps) {
    for (const x of l.lights) x.visible = on;
    for (const m of l.mats) m.emissiveIntensity = on ? 1.6 : 0;
  }
}
