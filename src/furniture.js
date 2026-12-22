// 家具のカタログと形（箱・円柱の組み合わせ）。寸法 w=幅(局所x) d=奥行(局所z) h=高さ。正面は +z（図面の下向き）
import * as THREE from 'three';

const MM = 0.001;
const unit = new THREE.BoxGeometry(1, 1, 1);
const cyl = new THREE.CylinderGeometry(1, 1, 1, 24);
const sph = new THREE.SphereGeometry(1, 16, 12);
const mats = new Map();
const mat = (c) => { if (!mats.has(c)) mats.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0 })); return mats.get(c); };
export function shade(hex, k) {
  const c = new THREE.Color(hex);
  if (k > 1) c.lerp(new THREE.Color('#ffffff'), k - 1); else c.multiplyScalar(k);
  return '#' + c.getHexString();
}
const WOOD = '#b08d62';

// 箱: 中心 (cx, cz)、下端 y0、大きさ sx × sy(高さ) × sz
function B(g, cx, y0, cz, sx, sy, sz, color) {
  const m = new THREE.Mesh(unit, mat(color));
  m.scale.set(Math.max(sx, 1) * MM, Math.max(sy, 1) * MM, Math.max(sz, 1) * MM);
  m.position.set(cx * MM, (y0 + sy / 2) * MM, cz * MM);
  m.castShadow = m.receiveShadow = true; g.add(m); return m;
}
// 円柱（軸は鉛直、axis='z' で奥行き方向）
function C(g, cx, y0, cz, r, hgt, color, axis = 'y') {
  const m = new THREE.Mesh(cyl, mat(color));
  if (axis === 'y') { m.scale.set(r * MM, hgt * MM, r * MM); m.position.set(cx * MM, (y0 + hgt / 2) * MM, cz * MM); }
  else { m.rotation.x = Math.PI / 2; m.scale.set(r * MM, hgt * MM, r * MM); m.position.set(cx * MM, y0 * MM, cz * MM); }
  m.castShadow = m.receiveShadow = true; g.add(m); return m;
}
function S(g, cx, cy, cz, rx, ry, rz, color) {
  const m = new THREE.Mesh(sph, mat(color));
  m.scale.set(rx * MM, ry * MM, rz * MM); m.position.set(cx * MM, cy * MM, cz * MM);
  m.castShadow = m.receiveShadow = true; g.add(m); return m;
}

const SHAPES = {
  box(g, { w, d, h, color }) { B(g, 0, 0, 0, w, h, d, color); },

  sofa(g, { w, d, h, color }) {
    const lg = Math.min(70, h * 0.09), ft = h * 0.42, arm = Math.min(160, w * 0.11), bk = d * 0.26;
    B(g, 0, lg, 0, w, ft - lg, d, color);
    const iw = w - 2 * arm;
    B(g, 0, ft, -d / 2 + bk + (d - bk) / 2, iw, h * 0.14, d - bk, shade(color, 1.1));          // 座面
    B(g, 0, ft, -d / 2 + bk / 2, iw, h - ft, bk, color);                                       // 背もたれ
    for (const s of [-1, 1]) B(g, s * (w / 2 - arm / 2), ft, 0, arm, h * 0.28, d, color);      // 肘
    const n = Math.max(1, Math.round(iw / 650));
    for (let i = 1; i < n; i++) B(g, -iw / 2 + (i * iw) / n, ft, -d / 2 + bk + (d - bk) / 2, 5, h * 0.14 + 2, d - bk, shade(color, 0.7));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(g, sx * (w / 2 - 50), 0, sz * (d / 2 - 50), 40, lg, 40, '#3a3a3a');
  },

  couch(g, { w, d, h, color }) {
    const lg = Math.min(70, h * 0.09), ft = h * 0.42, arm = 140, bk = 220;
    const dm = Math.min(950, d * 0.6), cw = Math.min(850, w * 0.36);
    B(g, 0, lg, -d / 2 + dm / 2, w, ft - lg, dm, color);                                        // 本体
    B(g, w / 2 - cw / 2, lg, -d / 2 + dm + (d - dm) / 2, cw, ft - lg, d - dm, color);           // 寝そべる部分
    B(g, arm / 2, ft, -d / 2 + bk + (dm - bk) / 2, w - arm, h * 0.14, dm - bk, shade(color, 1.1));
    B(g, w / 2 - cw / 2, ft, -d / 2 + dm + (d - dm) / 2, cw, h * 0.14, d - dm, shade(color, 1.1));
    B(g, arm / 2, ft, -d / 2 + bk / 2, w - arm, h - ft, bk, color);                             // 背もたれ
    B(g, -w / 2 + arm / 2, ft, -d / 2 + dm / 2, arm, h * 0.28, dm, color);                      // 左の肘
  },

  table(g, { w, d, h, color, opts }) {
    const top = opts?.top ?? 35, leg = opts?.leg ?? 55, inset = Math.min(70, w * 0.08);
    B(g, 0, h - top, 0, w, top, d, color);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      B(g, sx * (w / 2 - inset - leg / 2), 0, sz * (d / 2 - inset - leg / 2), leg, h - top, leg, shade(color, 0.72));
  },

  chair(g, { w, d, h, color, opts }) {
    const st = opts?.style, sh = Math.min(430, h * 0.55);
    if (st === 'office') {
      B(g, 0, sh - 55, 0.05 * d, w * 0.9, 55, d * 0.9, color);
      B(g, 0, sh, -d / 2 + 40, w * 0.85, h - sh, 50, color);
      C(g, 0, 40, 0, 22, sh - 95, '#555');
      B(g, 0, 20, 0, w * 0.9, 25, 45, '#444'); B(g, 0, 20, 0, 45, 25, d * 0.9, '#444');
    } else if (st === 'stool') {
      B(g, 0, h - 50, 0, w, 50, d, color);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(g, sx * (w / 2 - 30), 0, sz * (d / 2 - 30), 25, h - 50, 25, '#333');
    } else {
      B(g, 0, sh - 35, d * 0.05, w, 35, d * 0.9, color);
      B(g, 0, sh, -d / 2 + 15, w, h - sh, 25, color);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(g, sx * (w / 2 - 25), 0, sz * (d / 2 - 25), 32, sh - 35, 32, shade(color, 0.7));
    }
  },

  // 扉(doors)・引き出し(drawers) の筋を正面に入れた箱
  cabinet(g, { w, d, h, color, opts }) {
    B(g, 0, 0, 0, w, h, d, color);
    B(g, 0, h - 18, 0, w + 14, 18, d + 14, shade(color, 0.9));
    const line = shade(color, 0.55), z = d / 2 + 1;
    const nd = opts?.doors || 0, nr = opts?.drawers || 0;
    for (let i = 1; i < nd; i++) B(g, -w / 2 + (i * w) / nd, 30, z, 4, h - 60, 2, line);
    for (let i = 1; i < nr; i++) B(g, 0, 30 + (i * (h - 60)) / nr, z, w - 40, 4, 2, line);
    if (nd) for (let i = 0; i < nd; i++) B(g, -w / 2 + ((i + 0.5) * w) / nd + (i % 2 ? -w / nd / 2 + 40 : w / nd / 2 - 40), Math.min(h * 0.5, 1000), z + 6, 14, Math.min(160, h * 0.2), 12, '#777');
    if (nr) for (let i = 0; i < nr; i++) B(g, 0, 30 + ((i + 0.55) * (h - 60)) / nr, z + 6, Math.min(120, w * 0.25), 14, 12, '#777');
  },

  tv(g, { w, d, h, color }) {
    B(g, 0, 0, 0, w * 0.35, 14, d, '#222');
    B(g, 0, 14, 0, 90, 56, 40, '#222');
    B(g, 0, 70, 0, w, h - 70, 38, color);
    B(g, 0, 78, 19.5, w - 24, h - 92, 1, '#0c1626');
  },

  bed(g, { w, d, h, color }) {
    const fh = Math.min(300, h * 0.42), hb = 40;
    B(g, 0, 40, 0, w, fh - 40, d, WOOD);
    B(g, 0, 40, -d / 2 + hb / 2, w, h - 40, hb, shade(WOOD, 0.85));            // ヘッドボード
    B(g, 0, fh, hb / 2 + 5, w - 40, 200, d - hb - 30, '#f1efe9');              // マットレス
    B(g, 0, fh + 200, d * 0.1, w - 30, 45, d * 0.62, color);                   // 掛け布団
    const n = w >= 1300 ? 2 : 1, pw = Math.min(520, (w - 100) / n - 20);
    for (let i = 0; i < n; i++) B(g, (i - (n - 1) / 2) * (pw + 30), fh + 200, -d / 2 + hb + 190, pw, 110, 320, '#fbfaf7');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(g, sx * (w / 2 - 40), 0, sz * (d / 2 - 40), 50, 40, 50, '#333');
  },

  desk(g, { w, d, h, color }) {
    const pw = Math.min(400, w * 0.32);
    B(g, 0, h - 30, 0, w, 30, d, color);
    B(g, w / 2 - pw / 2 - 10, 0, 0, pw, h - 30, d - 40, shade(color, 0.85));
    for (let i = 1; i < 3; i++) B(g, w / 2 - pw / 2 - 10, (i * (h - 30)) / 3, d / 2 - 19, pw - 30, 4, 2, shade(color, 0.5));
    B(g, -w / 2 + 25, 0, 0, 40, h - 30, d - 60, shade(color, 0.85));
    B(g, 0, h * 0.62, -d / 2 + 15, w - 100, h * 0.2, 18, shade(color, 0.9));   // 幕板
  },

  shelf(g, { w, d, h, color }) {
    const t = 18, dark = shade(color, 0.85);
    for (const s of [-1, 1]) B(g, s * (w / 2 - t / 2), 0, 0, t, h, d, color);
    B(g, 0, 0, -d / 2 + 3, w, h, 6, dark);
    B(g, 0, h - t, 0, w, t, d, color);
    B(g, 0, 0, 0, w, 30, d, color);
    const n = Math.max(1, Math.round(h / 330) - 1), pal = ['#8c4a4a', '#4a6a8c', '#d6c9a8', '#5a7a5a', '#c08a4a', '#6a5a7a', '#e4e0d6'];
    const gap = (h - 30 - t) / (n + 1);
    for (let i = 0; i <= n; i++) {
      if (i > 0) B(g, 0, 30 + i * gap - t / 2, 0, w - 2 * t, t, d - 6, color);
      let x = -w / 2 + t + 15; const xe = w / 2 - t - 15 - (w * 0.2);
      for (let k = 0; x < xe && k < 6; k++) {
        const bw = 60 + ((i * 37 + k * 53) % 90), bh = (gap - t - 30) * (0.6 + ((i * 11 + k * 29) % 35) / 100);
        B(g, x + bw / 2, 30 + i * gap + (i ? t / 2 : 0), 0, bw, bh, d * 0.7, pal[(i * 3 + k) % pal.length]);
        x += bw + 4;
      }
    }
  },

  piano(g, { w, d, h, color }) {
    const lg = 60, kb = 140;
    B(g, 0, lg, -kb / 2, w, h - lg, d - kb, color);                                  // 本体（背面側）
    B(g, 0, lg, d / 2 - kb / 2 + 0, w, 720 - lg, kb, color);                          // 鍵盤の下
    B(g, 0, 720, d / 2 - kb / 2, w - 70, 30, kb, shade(color, 1.4));                  // 鍵盤の台
    B(g, 0, 750, d / 2 - 55, w - 90, 18, 110, '#f4f1e8');                             // 白鍵
    B(g, 0, 768, d / 2 - 85, w - 90, 12, 50, '#111');                                 // 黒鍵
    B(g, 0, h - 25, -kb / 2, w + 20, 25, d - kb + 20, shade(color, 1.3));             // 天板
    for (const s of [-1, 1]) B(g, s * (w / 2 - 40), 0, d / 2 - 60, 50, lg, 50, '#222');
  },

  fridge(g, { w, d, h, color }) {
    B(g, 0, 0, 0, w, h, d, color);
    const z = d / 2 + 1, ln = shade(color, 0.6);
    B(g, 0, h * 0.64, z, w, 5, 2, ln); B(g, 0, h * 0.3, z, w, 5, 2, ln);
    B(g, w / 2 - 50, h * 0.68, z + 10, 14, h * 0.18, 20, '#888');
    B(g, w / 2 - 50, h * 0.35, z + 10, 14, h * 0.18, 20, '#888');
  },

  washer(g, { w, d, h, color }) {
    B(g, 0, 0, 0, w, h, d, color);
    B(g, 0, h - 90, d / 2 + 1, w, 90, 2, shade(color, 0.8));
    C(g, 0, h * 0.42, d / 2 + 4, Math.min(w, h) * 0.3, 8, '#444a50', 'z');
    C(g, 0, h * 0.42, d / 2 + 8, Math.min(w, h) * 0.24, 6, '#8fb3c9', 'z');
  },

  rug(g, { w, d, h, color }) {
    B(g, 0, 0, 0, w, h, d, color);
    B(g, 0, h, 0, w - 120, 2, d - 120, shade(color, 0.92));
  },

  // 敷いた布団（敷き＋掛け＋枕）。枕は奥（-z）側
  futon(g, { w, d, h, color }) {
    B(g, 0, 0, 0, w, h * 0.55, d, shade(color, 0.96));
    B(g, 0, h * 0.55, d * 0.14, w + 60, h * 0.45, d * 0.72, color);
    B(g, 0, h * 0.55, -d / 2 + 230, Math.min(520, w * 0.55), 90, 330, '#fbfaf7');
  },

  // 電子ドラム（ラック・パッド・シンバル・椅子）。椅子は手前（+z）側
  drum(g, { w, d, h, color }) {
    const rk = '#8d9096', pad = '#2a2a2e', cy = '#3a3a3d', rh = h * 0.62;
    for (const sx of [-1, 1]) { C(g, sx * w * 0.36, 0, -d * 0.28, 19, rh, rk); B(g, sx * w * 0.36, 0, -d * 0.12, 30, 30, d * 0.5, rk); }
    B(g, 0, rh - 30, -d * 0.28, w * 0.74, 34, 34, rk);
    B(g, 0, rh - 110, -d * 0.36, 230, 260, 60, color);                                     // 音源
    C(g, -w * 0.13, rh - 20, -d * 0.2, 115, 60, pad); C(g, w * 0.13, rh - 20, -d * 0.2, 115, 60, pad);   // タム
    C(g, w * 0.36, h * 0.5, -d * 0.02, 130, 60, pad);                                       // フロアタム
    C(g, -w * 0.3, h * 0.5, d * 0.02, 140, 65, pad);                                        // スネア
    C(g, -w * 0.42, h * 0.72, -d * 0.2, 150, 16, cy); C(g, -w * 0.3, h * 0.96, -d * 0.4, 170, 14, cy); C(g, w * 0.33, h * 0.98, -d * 0.38, 190, 14, cy);
    for (const [x, z] of [[-w * 0.42, -d * 0.2], [-w * 0.3, -d * 0.4], [w * 0.33, -d * 0.38]]) C(g, x, 0, z, 9, h * 0.95, rk);
    B(g, 0, 0, -d * 0.08, 160, 300, 190, pad);                                              // キックパッド
    B(g, 0, 0, d * 0.1, 90, 60, 280, rk); B(g, -w * 0.33, 0, d * 0.12, 90, 60, 280, rk);     // ペダル
    C(g, 0, 0, d * 0.34, 14, 470, rk); C(g, 0, 470, d * 0.34, 165, 75, '#15151a');          // 椅子
    B(g, 0, 0, d * 0.34, 380, 16, 30, rk); B(g, 0, 0, d * 0.34, 30, 16, 380, rk);
  },

  lamp(g, { w, d, h, color }) {
    const r = Math.min(w, d) / 2;
    C(g, 0, 0, 0, r * 0.75, 20, color); C(g, 0, 20, 0, 12, h - 280, color);
    C(g, 0, h - 260, 0, r, 260, '#efe7d6');
  },

  round(g, { w, d, h, color, opts }) {
    const r = Math.min(w, d) / 2, top = opts?.top ?? 25;
    C(g, 0, h - top, 0, r, top, color); C(g, 0, 18, 0, 22, h - top - 18, shade(color, 0.72)); C(g, 0, 0, 0, r * 0.6, 18, shade(color, 0.72));
  },

  plant(g, { w, d, h, color }) {
    const r = Math.min(w, d) / 2, pot = Math.min(h * 0.3, 420);
    C(g, 0, 0, 0, r * 0.7, pot, '#b6a58f');
    C(g, 0, pot, 0, 14, h * 0.35, '#6b5640');
    S(g, 0, pot + (h - pot) * 0.62, 0, r, (h - pot) * 0.4, r, color);
    S(g, r * 0.3, pot + (h - pot) * 0.4, r * 0.2, r * 0.7, (h - pot) * 0.28, r * 0.7, shade(color, 0.85));
  },
};

export const SHAPE_NAMES = Object.keys(SHAPES);

// 家具1つ → three のグループ（原点は平面中心・床面。回転と位置は呼び出し側）
export function buildFurniture(item) {
  const g = new THREE.Group();
  (SHAPES[item.shape] || SHAPES.box)(g, item);
  // 重なり警告用の半透明の箱（普段は非表示）
  const warn = new THREE.Mesh(unit, new THREE.MeshBasicMaterial({ color: 0xe5484d, transparent: true, opacity: 0.4, depthWrite: false }));
  warn.scale.set(item.w * MM * 1.01, Math.max(item.h, 30) * MM * 1.01, item.d * MM * 1.01);
  warn.position.y = (Math.max(item.h, 30) * MM) / 2;
  warn.name = 'warn'; warn.visible = false; warn.renderOrder = 3;
  g.add(warn);
  return g;
}

export const furnSignature = (it) => [it.shape, it.w, it.d, it.h, it.color, JSON.stringify(it.opts || '')].join('|');

let seq = 0;
export const newId = () => 'f' + Date.now().toString(36) + (seq++).toString(36);

export function makeItem(cat, levelId, x, y) {
  return {
    id: newId(), level: levelId, kind: cat.id, name: cat.name, shape: cat.shape,
    x, y, rot: 0, w: cat.w, d: cat.d, h: cat.h, elev: cat.elev || 0, color: cat.color,
    flat: !!cat.flat, tuckable: !!cat.tuckable, tuckUnder: !!cat.tuckUnder, opts: cat.opts || undefined,
  };
}

// 家具メッシュの管理（作る・動かす・警告の色）
export class FurnView {
  constructor(root) { this.root = root; this.map = new Map(); }
  sync(items, visible, model, checks) {
    const seen = new Set();
    for (const it of items) {
      const lm = model.byId.get(it.level);
      if (!lm) continue;
      let e = this.map.get(it.id);
      const sig = furnSignature(it);
      if (!e || e.sig !== sig) {
        if (e) this.root.remove(e.g);
        const g = buildFurniture(it); g.userData.id = it.id;
        this.root.add(g); e = { g, sig }; this.map.set(it.id, e);
      }
      const g = e.g;
      g.visible = visible.has(it.level);
      g.position.set(it.x * MM, (lm.z + lm.floorAt(it.x, it.y) + (it.elev || 0)) * MM, it.y * MM);
      g.rotation.y = (-(it.rot || 0) * Math.PI) / 180;
      const warn = g.getObjectByName('warn'), c = checks.get(it.id);
      warn.visible = !!(c && (c.overlap || c.doorHit));
      if (warn.visible) warn.material.color.set(c.overlap ? 0xe5484d : 0xf59e0b);
      seen.add(it.id);
    }
    for (const [id, e] of this.map) if (!seen.has(id)) { this.root.remove(e.g); this.map.delete(id); }
  }
}
