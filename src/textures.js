// 仕上げの質感（木目・タイル・クロスなど）を、画像ファイルなしでその場で描く。
// 材料の定義（house.json の materials）: { color, tex, ...寸法 }。tex が無ければ単色。
import * as THREE from 'three';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const shade = (hex, k) => '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();
const mix = (a, b, t) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();

// 全体に細かい粒（明暗）をのせる
function grainNoise(ctx, w, h, amt, R) {
  const im = ctx.getImageData(0, 0, w, h), d = im.data;
  for (let i = 0; i < d.length; i += 4) { const n = (R() - 0.5) * 2 * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  ctx.putImageData(im, 0, 0);
}
// ぼんやりしたむら
function blotches(ctx, w, h, n, R, rMin, rMax, alpha) {
  for (let i = 0; i < n; i++) {
    const x = R() * w, y = R() * h, r = rMin + R() * (rMax - rMin);
    for (const [dx, dy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      const c = R() < 0.5 ? '255,255,255' : '0,0,0';
      g.addColorStop(0, `rgba(${c},${alpha})`); g.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = g; ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    }
  }
}

// 各関数は { canvas, size:[横mm, 縦mm] } を返す。横＝キャンバスの x
const GEN = {
  // フローリング。strip: 1枚の見かけの幅、per: 何枚で1つの板か（2P・3P）、len: 板の長さ
  wood(m, R) {
    const strip = m.strip || 100, per = m.per || 1, len = m.len || 1818, rows = per * 4;
    const W = 1024, H = 512, c = mk(W, H), x = c.getContext('2d'), rh = H / rows, v = m.vary ?? 0.1;
    for (let i = 0; i < rows; i++) {
      let px = -R() * W * 0.5;
      const pieces = per > 1 ? 2 + Math.floor(R() * 2) : 1;   // 1列の中の継ぎ目の数
      while (px < W) {
        const pw = (W / pieces) * (0.7 + R() * 0.6);
        const col = shade(mix(m.color, m.color2 || m.color, R()), 1 - v + R() * v * 2);
        x.fillStyle = col; x.fillRect(px, i * rh, pw + 1, rh + 1);
        for (let k = 0; k < 26; k++) {   // 木目のすじ
          const gy = i * rh + R() * rh, a = 0.03 + R() * (m.grain ?? 0.07);
          x.strokeStyle = R() < 0.7 ? `rgba(60,35,10,${a})` : `rgba(255,245,225,${a})`;
          x.lineWidth = 0.6 + R() * 1.6; x.beginPath(); x.moveTo(px, gy);
          x.bezierCurveTo(px + pw * 0.3, gy + (R() - 0.5) * 5, px + pw * 0.7, gy + (R() - 0.5) * 5, px + pw, gy + (R() - 0.5) * 3); x.stroke();
        }
        if (m.figure) {   // 板目（山形の木目）と、色の濃淡の帯
          x.save(); x.beginPath(); x.rect(px, i * rh, pw, rh); x.clip();
          for (let k = 0; k < 5; k++) {
            x.strokeStyle = `rgba(120,62,14,${(0.05 + R() * 0.09) * m.figure})`; x.lineWidth = 3 + R() * rh * 0.18;
            const gy = i * rh + R() * rh; x.beginPath(); x.moveTo(px, gy);
            x.bezierCurveTo(px + pw * 0.3, gy + (R() - 0.5) * rh * 0.5, px + pw * 0.7, gy + (R() - 0.5) * rh * 0.5, px + pw, gy + (R() - 0.5) * rh * 0.3); x.stroke();
          }
          for (let k = 0; k < 2; k++) {
            const cx = px + R() * pw, cy = i * rh + rh * (0.3 + R() * 0.4), n = 4 + Math.floor(R() * 4);
            for (let q = 1; q <= n; q++) {
              x.strokeStyle = `rgba(110,55,12,${(0.1 + R() * 0.08) * m.figure})`; x.lineWidth = 0.8 + R() * 1.2;
              x.beginPath(); x.ellipse(cx, cy, q * (30 + R() * 14), q * rh * 0.07, 0, 0, Math.PI * 2); x.stroke();
            }
          }
          x.restore();
        }
        x.fillStyle = 'rgba(40,25,10,0.28)'; x.fillRect(px + pw - 1, i * rh, 1.2, rh);
        px += pw;
      }
      x.fillStyle = i % per === 0 ? 'rgba(30,18,8,0.45)' : 'rgba(40,25,10,0.2)'; x.fillRect(0, i * rh, W, i % per === 0 ? 1.6 : 1);
    }
    grainNoise(x, W, H, 5, R);
    return { canvas: c, size: [len, rows * strip] };
  },
  // 正方形・長方形のタイル。size: 1枚の寸法（mm か [横,縦]）、grout: 目地色、joint: 目地幅
  tile(m, R) {
    const [tw, th] = Array.isArray(m.size) ? m.size : [m.size || 300, m.size || 300], nx = m.nx || 2, ny = m.ny || 2;
    const W = 512, H = Math.round((512 * (th * ny)) / (tw * nx)), c = mk(W, Math.max(64, H)), x = c.getContext('2d');
    const cw = W / nx, ch = c.height / ny, j = Math.max(1, ((m.joint ?? 3) / tw) * cw), v = m.vary ?? 0.04;
    x.fillStyle = m.grout || shade(m.color, 0.75); x.fillRect(0, 0, W, c.height);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      x.fillStyle = shade(m.color, 1 - v + R() * v * 2);
      x.fillRect(ix * cw + j / 2, iy * ch + j / 2, cw - j, ch - j);
    }
    if (m.mottle) {
      const t = mk(W, c.height), tx = t.getContext('2d');
      blotches(tx, W, c.height, 70, R, 20, 110, m.mottle);
      x.globalCompositeOperation = 'source-atop'; x.drawImage(t, 0, 0); x.globalCompositeOperation = 'source-over';
      x.fillStyle = m.grout || shade(m.color, 0.75);
      for (let ix = 0; ix <= nx; ix++) x.fillRect(ix * cw - j / 2, 0, j, c.height);
      for (let iy = 0; iy <= ny; iy++) x.fillRect(0, iy * ch - j / 2, W, j);
    }
    grainNoise(x, W, c.height, m.noise ?? 4, R);
    return { canvas: c, size: [tw * nx, th * ny] };
  },
  // 織物調（ファブリック調の床タイル、織物調クロス）。size: タイルの寸法（目地つき）、無ければ目地なし
  weave(m, R) {
    const W = 256, c = mk(W, W), x = c.getContext('2d'), p = m.pitch || 4;
    x.fillStyle = m.color; x.fillRect(0, 0, W, W);
    for (let y = 0; y < W; y += p) for (let xx = 0; xx < W; xx += p) {
      const on = ((xx / p) + (y / p)) % 2 === 0;
      x.fillStyle = on ? `rgba(255,255,255,${0.05 + R() * 0.08})` : `rgba(0,0,0,${0.05 + R() * 0.08})`;
      x.fillRect(xx, y, p, p);
    }
    if (m.size) { x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(0, 0, W, 1); x.fillRect(0, 0, 1, W); }
    grainNoise(x, W, W, 5, R);
    const s = m.size || 240;
    return { canvas: c, size: [s, s] };
  },
  // 横に細いすじの走る織物調クロス
  hweave(m, R) {
    const W = 256, c = mk(W, W), x = c.getContext('2d');
    x.fillStyle = m.color; x.fillRect(0, 0, W, W);
    for (let y = 0; y < W; y++) {
      const a = 0.02 + R() * (m.streak ?? 0.07);
      x.fillStyle = R() < 0.5 ? `rgba(120,95,70,${a})` : `rgba(255,255,255,${a})`;
      let px = 0; while (px < W) { const l = 20 + R() * 120; if (R() < 0.75) x.fillRect(px, y, l, 1); px += l; }
    }
    grainNoise(x, W, W, 4, R);
    return { canvas: c, size: [m.size || 500, m.size || 500] };
  },
  // まだらの石目（キッチンの面材など）
  marble(m, R) {
    const W = 512, c = mk(W, W), x = c.getContext('2d');
    x.fillStyle = m.color; x.fillRect(0, 0, W, W);
    blotches(x, W, W, 220, R, 6, 34, m.mottle ?? 0.06);
    blotches(x, W, W, 700, R, 2, 9, 0.06);
    for (let i = 0; i < 14; i++) {
      x.strokeStyle = `rgba(${R() < 0.5 ? '255,245,230' : '50,40,30'},${0.05 + R() * 0.08})`; x.lineWidth = 0.6 + R() * 1.4;
      let px = R() * W, py = R() * W; x.beginPath(); x.moveTo(px, py);
      for (let k = 0; k < 8; k++) { px += (R() - 0.3) * 70; py += (R() - 0.5) * 60; x.lineTo(px, py); }
      x.stroke();
    }
    grainNoise(x, W, W, 7, R);
    return { canvas: c, size: [m.size || 900, m.size || 900] };
  },
  // 無地に近いクロス（塗り壁調・石目調）。むらと粒だけ
  cloth(m, R) {
    const W = 256, c = mk(W, W), x = c.getContext('2d');
    x.fillStyle = m.color; x.fillRect(0, 0, W, W);
    blotches(x, W, W, 24, R, 20, 80, m.mottle ?? 0.012);
    grainNoise(x, W, W, m.noise ?? 5, R);
    return { canvas: c, size: [m.size || 700, m.size || 700] };
  },
  // 木目（板張り調のクロス）。strip: 板幅。横＝板の長手
  planks(m, R) { return GEN.wood({ per: 1, len: 2400, vary: 0.06, ...m }, R); },
  // 縦リブ（木目リブ調）。pitch: リブの間隔
  // 外壁のサイディング（石目のむら＋横の目地）
  siding(m, R) {
    const W = 512, c = mk(W, W), x = c.getContext('2d'), rows = 2;
    x.fillStyle = m.color; x.fillRect(0, 0, W, W);
    blotches(x, W, W, 900, R, 2, 9, 0.09);
    blotches(x, W, W, 120, R, 8, 40, 0.05);
    grainNoise(x, W, W, 16, R);
    for (let i = 0; i < rows; i++) {
      const y = (i * W) / rows;
      x.fillStyle = 'rgba(0,0,0,0.5)'; x.fillRect(0, y, W, 2.5);
      x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(0, y + 2.5, W, 1.5);
      const vx = R() * W; x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(vx, y, 2, W / rows);
    }
    const p = m.pitch || 455;
    return { canvas: c, size: [p * 6.66, p * rows] };
  },
  rib(m, R) {
    const n = 8, W = 256, H = 256, c = mk(W, H), x = c.getContext('2d'), rw = W / n;
    for (let i = 0; i < n; i++) {
      const g = x.createLinearGradient(i * rw, 0, (i + 1) * rw, 0), b = shade(m.color, 0.94 + R() * 0.12);
      g.addColorStop(0, shade(b, 0.55)); g.addColorStop(0.18, b); g.addColorStop(0.8, shade(b, 0.92)); g.addColorStop(1, shade(b, 0.5));
      x.fillStyle = g; x.fillRect(i * rw, 0, rw + 1, H);
      for (let k = 0; k < 10; k++) { x.strokeStyle = `rgba(50,30,10,${0.04 + R() * 0.07})`; x.lineWidth = 0.6 + R(); const gx = i * rw + R() * rw; x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx + (R() - 0.5) * 3, H); x.stroke(); }
    }
    grainNoise(x, W, H, 4, R);
    return { canvas: c, size: [n * (m.pitch || 30), 600] };
  },
  // 大柄の花鳥柄の「雰囲気」だけ（実物の絵柄ではない）
  floral(m, R) {
    const W = 512, c = mk(W, W), x = c.getContext('2d'), cols = m.motif || ['#b9483a', '#7d9a6a', '#d9cfae', '#5f7f8f'];
    x.fillStyle = m.color; x.fillRect(0, 0, W, W);
    for (let i = 0; i < 150; i++) {
      const px = R() * W, py = R() * W, r = 6 + R() * 16, col = cols[Math.floor(R() * cols.length)], rot = R() * Math.PI;
      for (const [dx, dy] of [[0, 0], [W, 0], [-W, 0], [0, W], [0, -W]]) {
        x.save(); x.translate(px + dx, py + dy); x.rotate(rot); x.globalAlpha = 0.75; x.fillStyle = col;
        x.beginPath(); x.ellipse(0, 0, r, r * (0.3 + R() * 0.3), 0, 0, Math.PI * 2); x.fill(); x.restore();
      }
    }
    grainNoise(x, W, W, 5, R);
    return { canvas: c, size: [m.size || 700, m.size || 700] };
  },
};

const canvases = new Map(), mats = new Map();

/**
 * 材料 key の描画用マテリアル。rot: 模様の向き（度。0=模様の横が u 方向）。
 * opts: three のマテリアル設定の上書き（side など）。brighten: 天井用に自分で少し光らせる
 */
export function finishMat(materials, key, { rot = 0, side, brighten = false, fallback = '#cccccc' } = {}) {
  const m = materials[key] || { color: fallback };
  const id = `${key}|${rot}|${side ?? ''}|${brighten}`;
  if (mats.has(id)) return mats.get(id);
  const o = { color: m.color || fallback, roughness: m.rough ?? 0.9, metalness: 0 };
  if (side != null) o.side = side;
  if (m.tex && GEN[m.tex] && typeof document !== 'undefined') {
    if (!canvases.has(key)) canvases.set(key, GEN[m.tex](m, rng(hash(key))));
    const { canvas, size } = canvases.get(key);
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    t.repeat.set(1000 / size[0], 1000 / size[1]); t.rotation = (rot * Math.PI) / 180;
    o.map = t; o.color = '#ffffff';
    if (brighten) { o.emissive = '#8c8c8c'; o.emissiveMap = t; }
  } else if (brighten) o.emissive = shade(o.color, 0.35);
  const mat = new THREE.MeshStandardMaterial(o);
  mats.set(id, mat);
  return mat;
}
export const hasTexture = (materials, key) => !!(materials[key]?.tex && GEN[materials[key].tex]);
