// 家具配置の評価（純粋関数・mm。three.js / DOM に依存しない）
// ルールの一覧は RULES。evaluatePlan が、案の家具を全部調べて「指摘」の配列を返す。
import { pointInPoly, polyBBox } from './geom.js';
import { levelObstacles, checkItem, itemPoly, polysOverlap, sideDirs, SIDES } from './clearance.js';
import { sunPosition, sunTimes, mdToDay } from './sun.js';

export const RULES = {
  overlap: { name: '重なり', text: '壁・設備・ほかの家具と重ならない。開き戸の軌跡に入らない' },
  use: { name: '使うための空き', text: '家具ごとに決めた「使う側」の空き（例: ソファの前 300、ベッドの脇 500、机の椅子側 800、ピアノの椅子側 900、収納の前 700）を確保する' },
  path: { name: '通路', text: '部屋の出入口どうし・家具を使う場所まで、幅 600mm の通路がつながる。出入口どうしは 800mm あると良い' },
  window: { name: '窓', text: '掃き出し窓の前 600mm は空ける。腰窓は、窓台より高い家具でふさがない' },
  kids: { name: '子どもの安全', text: '2階の腰窓の下に、足がかりになる高さ（300mm〜窓台）の家具を置かない' },
  outlet: { name: 'コンセント・端子', text: '電源・TV 端子が要る家具は、端子から 1.5m 以内に置く' },
  aircon: { name: 'エアコン', text: '室内機の下に高さ 1700mm を超える家具を置かない。風を避けたい家具（ピアノ・ベッドの枕元）を吹き出しの正面 3m に置かない' },
  tv: { name: 'テレビの距離', text: 'ソファからテレビまでは、画面の高さの 1.5〜4 倍。ソファはテレビの正面を向く' },
  sun: { name: '直射日光', text: 'ピアノ・テレビには、窓からの直射日光が 1日 30分以上当たらない（春分・夏至・冬至で確認。周りの建物・軒・カーテンは考慮しない）' },
  ratio: { name: '家具の量', text: '床に占める家具の割合は、部屋の広さの 1/3 まで（広々させたい部屋は 30% まで）' },
  entry: { name: '入口の正面', text: 'ドア・出入口を入った正面 1.2m に、腰より高い家具を置かない（0.7m 以内は NG）。入ってすぐ家具に突き当たらず、部屋の奥が見える' },
  closet: { name: '収納の前', text: 'カーテンで仕切る収納・折れ戸の前 700mm は空ける' },
  gap: { name: '半端なすき間', text: '家具と壁の間に、50〜250mm の使えないすき間を作らない（壁に付けるか、人が通れる幅まで離す）' },
  carry: { name: '搬入', text: '2階・ロフトに置く家具は、いちばん短い辺が 800mm 以下（階段の幅 約 800mm）。超えるものは分解か吊り上げを確認する' },
};

const SEV = { ng: 0, warn: 1, info: 2 };
const SIDE_JA = { front: '正面', back: '背面', left: '左', right: '右' };

export const polyArea = (p) => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]); return Math.abs(a) / 2; };

function distPointSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)) : 0;
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}
export function distPointPoly(px, py, poly) {
  if (pointInPoly(px, py, poly)) return 0;
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, distPointSeg(px, py, poly[j], poly[i]));
  return d;
}
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const roomAt = (lm, x, y) => lm.rooms.find((r) => pointInPoly(x, y, r.poly));
const FACE = { '+x': [1, 0], '-x': [-1, 0], '+y': [0, 1], '-y': [0, -1] };

// ───────── 通路（格子の上で、障害物から r 以上離れた場所だけを歩けるとして、つながりを調べる）
export const CELL = 50;
export function buildGrid(lm, items, widen = 0) {
  const b = lm.bbox, nx = Math.ceil((b.x1 - b.x0) / CELL) + 2, ny = Math.ceil((b.y1 - b.y0) / CELL) + 2;
  const ox = b.x0 - CELL, oy = b.y0 - CELL;
  const block = new Uint8Array(nx * ny);
  const fill = (poly, keepDoor) => {
    const bb = polyBBox(poly);
    const i0 = Math.max(0, Math.floor((bb.x0 - ox) / CELL)), i1 = Math.min(nx - 1, Math.ceil((bb.x1 - ox) / CELL));
    const j0 = Math.max(0, Math.floor((bb.y0 - oy) / CELL)), j1 = Math.min(ny - 1, Math.ceil((bb.y1 - oy) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = ox + (i + 0.5) * CELL, y = oy + (j + 0.5) * CELL;
      if (pointInPoly(x, y, poly) && !(keepDoor && block[j * nx + i] === 3)) block[j * nx + i] = 1;
    }
  };
  // 歩ける場所は室内の部屋と、その間の出入口（壁の切れ目）だけ
  const indoor = lm.rooms.filter((r) => !r.outdoor && !r.void);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = ox + (i + 0.5) * CELL, y = oy + (j + 0.5) * CELL;
    let ok = false;
    for (const r of indoor) if (pointInPoly(x, y, r.poly)) { ok = true; break; }
    if (!ok) block[j * nx + i] = 2;   // 2 = 部屋の外（あとで出入口だけ開ける）
  }
  for (const o of lm.openings) {
    if (o.type === 'window') continue;
    const h = o.wall.t / 2 + CELL, a = o.wall.axis === 'x';
    const z = a ? rect(o.o0 - widen, o.wall.c - h, o.o1 + widen, o.wall.c + h) : rect(o.wall.c - h, o.o0 - widen, o.wall.c + h, o.o1 + widen);
    const bb = polyBBox(z);
    for (let j = Math.floor((bb.y0 - oy) / CELL); j <= Math.ceil((bb.y1 - oy) / CELL); j++)
      for (let i = Math.floor((bb.x0 - ox) / CELL); i <= Math.ceil((bb.x1 - ox) / CELL); i++) {
        const x = ox + (i + 0.5) * CELL, y = oy + (j + 0.5) * CELL;
        if (i >= 0 && j >= 0 && i < nx && j < ny && pointInPoly(x, y, z) && (block[j * nx + i] === 2 || widen)) block[j * nx + i] = 3;
      }
  }
  for (const s of levelObstacles(lm)) {
    if (s.kind === 'stair') continue;
    if (s.z1 > 100 && s.z0 < 1500) fill(s.poly, true);
  }
  for (const it of items) if (!it.flat) fill(itemPoly(it));
  for (let k = 0; k < block.length; k++) if (block[k] === 3) block[k] = 0;
  // 障害物までの距離（チャンファー 2パス。単位 mm）
  const dist = new Float32Array(nx * ny).fill(1e9);
  for (let k = 0; k < dist.length; k++) if (block[k]) dist[k] = 0;
  const D1 = CELL, D2 = CELL * 1.4142;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; let d = dist[k];
    if (i > 0) d = Math.min(d, dist[k - 1] + D1);
    if (j > 0) { d = Math.min(d, dist[k - nx] + D1); if (i > 0) d = Math.min(d, dist[k - nx - 1] + D2); if (i < nx - 1) d = Math.min(d, dist[k - nx + 1] + D2); }
    dist[k] = d;
  }
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i; let d = dist[k];
    if (i < nx - 1) d = Math.min(d, dist[k + 1] + D1);
    if (j < ny - 1) { d = Math.min(d, dist[k + nx] + D1); if (i < nx - 1) d = Math.min(d, dist[k + nx + 1] + D2); if (i > 0) d = Math.min(d, dist[k + nx - 1] + D2); }
    dist[k] = d;
  }
  return { nx, ny, ox, oy, block, dist };
}

// 半径 r の人が歩ける場所の、つながりの番号（0 = 歩けない）
export function components(g, r) {
  const { nx, ny, dist } = g, comp = new Int32Array(nx * ny); let n = 0;
  const lim = r - CELL / 2, st = [];
  for (let s = 0; s < comp.length; s++) {
    if (comp[s] || dist[s] < lim) continue;
    n++; comp[s] = n; st.push(s);
    while (st.length) {
      const k = st.pop(), i = k % nx, j = (k - i) / nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const q = b * nx + a; if (!comp[q] && dist[q] >= lim) { comp[q] = n; st.push(q); }
      }
    }
  }
  return comp;
}
// 点 (x,y) から reach 以内で、歩ける場所の番号（無ければ 0）
function compNear(g, comp, x, y, reach = 300) {
  const ci = Math.floor((x - g.ox) / CELL), cj = Math.floor((y - g.oy) / CELL), R = Math.ceil(reach / CELL);
  let best = 0, bd = Infinity;
  for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
    const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue;
    const c = comp[j * g.nx + i], d = di * di + dj * dj;
    if (c && d < bd) { bd = d; best = c; }
  }
  return best;
}

// ───────── 直射日光（家具の上の点から太陽へ向けて線を伸ばし、壁・天井に当たらなければ日が当たる）
function sunlit(lm, p, dir) {
  // p: [x, y, z]（z は階の床から）、dir: 太陽への単位ベクトル
  const b = lm.bbox, step = 40;
  let [x, y, z] = p;
  for (let n = 0; n < 600; n++) {
    x += dir[0] * step; y += dir[1] * step; z += dir[2] * step;
    if (x < b.x0 - 600 || x > b.x1 + 600 || y < b.y0 - 600 || y > b.y1 + 600 || z > lm.wallTop + 1500) return true;
    for (const w of lm.pieces) if (x >= w.x0 && x <= w.x1 && y >= w.y0 && y <= w.y1 && z >= w.z0 && z <= w.z1) return false;
    const r = roomAt(lm, x, y);
    if (r && !r.outdoor && !r.void && z >= (r.floorZ || 0) + (r.ceil || lm.wallTop)) return false;   // 天井（上の階の床）
    for (const s of lm.shades || []) if (z >= s.z && pointInPoly(x, y, s.poly)) return false;
  }
  return true;
}
export function sunMinutes(lm, pts, site, day) {
  const t = sunTimes(site.lat, site.lon, day, site.tz);
  let min = 0;
  for (let m = t.rise + 20; m < t.set - 20; m += 10) {
    const s = sunPosition(site.lat, site.lon, day, m, site.tz);
    if (s.alt < 3) continue;
    const az = ((s.az - (site.northOffset || 0)) * Math.PI) / 180, al = (s.alt * Math.PI) / 180;
    const dir = [Math.cos(al) * Math.cos(az), Math.cos(al) * Math.sin(az), Math.sin(al)];   // +x が北、+y が東
    if (pts.some((p) => sunlit(lm, p, dir))) min += 10;
  }
  return min;
}

/**
 * 案を評価する。
 * model: buildModel の結果。items: 家具の配列。
 * 家具に accept: ['window'] のようにルール名を付けると、その家具のそのルールの指摘は「参考」になる。
 * opts: { spec(item)→カタログの項目（use・needs・seat・screen・avoid・knockdown）, site, roomTargets:{部屋id: 割合}, kidRooms:[部屋id] }
 * 返り値: [{ sev:'ng'|'warn'|'info', rule, level, room, text, ids }]
 */
export function evaluatePlan(model, items, opts = {}) {
  const spec = opts.spec || (() => ({})), out = [];
  const add = (sev, rule, lm, it, text, extra = {}) => {
    const r = it ? roomAt(lm, it.x, it.y) : extra.roomObj;
    if (it?.accept?.includes(rule) && sev !== 'info') { sev = 'info'; text += '（許容済み）'; }   // 本人が良しとした指摘は、参考に下げる
    out.push({ sev, rule, level: lm.id, room: r?.name || '', roomId: r?.id || '', text, ids: it ? [it.id, ...(extra.ids || [])] : extra.ids || [] });
  };
  const first = model.levels[0]?.id;

  for (const lm of model.levels) {
    const here = items.filter((i) => i.level === lm.id);
    if (!here.length) continue;
    const statics = levelObstacles(lm);
    const ctx = { statics, doors: lm.doors, others: here, floorAt: lm.floorAt };
    const svc = lm.services || [], outlets = svc.filter((s) => s.type === 'outlet'), acs = svc.filter((s) => s.type === 'ac');
    const windows = lm.openings.filter((o) => o.type === 'window');
    const solid = here.filter((i) => !spec(i).night && !i.tuckUnder);   // 夜だけ敷く布団と、机に入れる椅子は、通路の判定では無いものとする
    const grid = buildGrid(lm, solid), c600 = components(grid, 300), gridW = buildGrid(lm, solid, 150), c800 = components(gridW, 400);
    const targets = [];   // 通路で届くべき場所

    for (const it of here) {
      const sp = spec(it), poly = itemPoly(it), top = (it.elev || 0) + it.h, dirs = sideDirs(it.rot || 0);
      const chk = checkItem(it, ctx, false);
      // 使う側のすき間。壁にぴったり付けた面を正しく 0mm と測るため、ひと回り（6mm）小さくして測る。脇に置く小物（aux）は数えない
      const gctx = { ...ctx, others: here.filter((o) => !spec(o).aux && (sp.night || !spec(o).night)) };   // 夜だけ敷く布団は、ほかの家具の空きを測るときは数えない
      chk.gaps = {};
      { const raw = checkItem({ ...it, w: it.w - 12, d: it.d - 12 }, gctx, true).gaps; for (const k of SIDES) chk.gaps[k] = Math.max(0, raw[k] - 6); }
      // 1. 重なり
      if (chk.overlap) add('ng', 'overlap', lm, it, `${it.name}: ${[...chk.kinds].map((k) => ({ wall: '壁', fixture: '設備', furn: 'ほかの家具', stair: '階段' }[k])).join('・')}と重なっています`);
      if (chk.doorHit) add('ng', 'overlap', lm, it, `${it.name}: 開き戸の軌跡に入っています`);
      // 2. 使うための空き
      const half = { front: it.d / 2, back: it.d / 2, left: it.w / 2, right: it.w / 2 };
      if (sp.use?.side) {   // 左右どちらか片側が空いていればよい（ベッド・布団）
        const k = chk.gaps.left >= chk.gaps.right ? 'left' : 'right', gap = chk.gaps[k], need = sp.use.side;
        if (gap < need - 5) add(gap < need * 0.6 ? 'ng' : 'warn', 'use', lm, it, `${it.name}: 脇の空きが ${Math.round(gap)}mm（目安 ${need}mm）`);
        const u = dirs[k], dd = half[k] + Math.min(need, Math.max(gap, 0)) / 2 + 50;
        targets.push({ it, x: it.x + u[0] * dd, y: it.y + u[1] * dd, what: `${it.name}の脇`, ok: gap >= need - 5 });
      }
      for (const k of SIDES) {
        const need = sp.use?.[k]; if (!need) continue;
        const gap = chk.gaps[k];
        if (gap < need - 5) add(gap < need * 0.6 ? 'ng' : 'warn', 'use', lm, it, `${it.name}: ${SIDE_JA[k]}の空きが ${Math.round(gap)}mm（目安 ${need}mm）`);
        const u = dirs[k], dd = half[k] + Math.min(need, Math.max(gap, 0)) / 2 + 50;
        if (need >= 500) targets.push({ it, x: it.x + u[0] * dd, y: it.y + u[1] * dd, what: `${it.name}の${SIDE_JA[k]}`, ok: gap >= need - 5 });
      }
      // 4. 窓
      if (!it.flat && !sp.night) for (const o of windows) {
        const a = o.wall.axis === 'x', h = o.wall.t / 2;
        const zone = (dep) => (a ? rect(o.o0 + 100, o.wall.c - h - dep, o.o1 - 100, o.wall.c + h + dep) : rect(o.wall.c - h - dep, o.o0 + 100, o.wall.c + h + dep, o.o1 - 100));
        const sill = o.sill ?? 0, label = (o.label || '窓').split(' ').slice(0, 2).join(' ');
        if (sill <= 300) {
          if (polysOverlap(poly, zone(600))) add(polysOverlap(poly, zone(300)) ? 'ng' : 'warn', 'window', lm, it, `${it.name}: 掃き出し窓（${label}）の前 600mm にかかっています`);
        } else if (polysOverlap(poly, zone(150))) {
          if (top > sill + 50) add('warn', 'window', lm, it, `${it.name}: 窓（${label}、窓台 ${sill}mm）を高さ ${Math.round(top)}mm でふさぎます`);
          const r = roomAt(lm, it.x, it.y);
          if (lm.id !== first && sill < 1200 && top >= 300 && top <= sill && (opts.kidRooms || []).includes(r?.id))
            add('warn', 'kids', lm, it, `${it.name}: 2階の窓（${label}、窓台 ${sill}mm）の下で足がかりになります（高さ ${Math.round(top)}mm）`);
        }
      }
      // 5. コンセント・端子
      for (const need of sp.needs || []) {
        const list = outlets.filter((s) => need === 'power' || s.tags?.includes(need));
        let best = Infinity;
        for (const s of list) best = Math.min(best, distPointPoly(s.x, s.y, poly));
        const nm = { power: '電源', tv: 'TV 端子', lan: 'LAN' }[need];
        if (!list.length) add('warn', 'outlet', lm, it, `${it.name}: この階に${nm}の位置が登録されていません`);
        else if (best > 1500) add('warn', 'outlet', lm, it, `${it.name}: いちばん近い${nm}まで ${Math.round(best / 100) / 10}m（目安 1.5m 以内）`);
      }
      if (!it.flat && !(sp.needs || []).length) for (const s of outlets) {
        const [nx, ny] = FACE[s.face] || [0, 1];
        if (pointInPoly(s.x + nx * 40, s.y + ny * 40, poly) && (s.z ?? 200) < top && (s.z ?? 200) > (it.elev || 0))
          add('info', 'outlet', lm, it, `${it.name}: 「${s.name}」が家具の裏に隠れます`);
      }
      // 6. エアコン
      for (const ac of acs) {
        const [x0, y0, x1, y1] = ac.box, alongX = x1 - x0 > y1 - y0;
        const mid = [(x0 + x1) / 2, (y0 + y1) / 2];
        const n = alongX ? [0, roomAt(lm, mid[0], y1 + 300) ? 1 : -1] : [roomAt(lm, x1 + 300, mid[1]) ? 1 : -1, 0];   // 吹き出す向き
        const under = alongX ? rect(x0 - 100, Math.min(y0, y0 + n[1] * 500), x1 + 100, Math.max(y1, y1 + n[1] * 500)) : rect(Math.min(x0, x0 + n[0] * 500), y0 - 100, Math.max(x1, x1 + n[0] * 500), y1 + 100);
        if (top > 1700 && top > ac.z0 - 300 && polysOverlap(poly, under)) add('ng', 'aircon', lm, it, `${it.name}: ${ac.name}の下に高さ ${Math.round(top)}mm の家具があります`);
        if ((sp.avoid || []).includes('air') && !ac.future) {
          const beam = alongX ? rect(x0 - 150, Math.min(y0, y0 + n[1] * 3000), x1 + 150, Math.max(y1, y1 + n[1] * 3000)) : rect(Math.min(x0, x0 + n[0] * 3000), y0 - 150, Math.max(x1, x1 + n[0] * 3000), y1 + 150);
          if (polysOverlap(poly, beam)) add('warn', 'aircon', lm, it, `${it.name}: ${ac.name}の吹き出しの正面 3m 以内にあります`);
        }
      }
      // 7. テレビ
      if (sp.screen) {
        const f = dirs.front, H = it.h * 0.9;
        const seats = here.filter((o) => spec(o).seat).map((o) => {
          const vx = o.x - it.x, vy = o.y - it.y, d = Math.hypot(vx, vy);
          return { o, d, cos: d ? (vx * f[0] + vy * f[1]) / d : 0 };
        }).filter((s) => s.cos > 0.75 && s.d < 7000).sort((a, b) => a.d - b.d);
        if (!seats.length) add('info', 'tv', lm, it, `${it.name}: 正面にソファ・椅子がありません`);
        else {
          const s = seats[0], k = s.d / H;
          const txt = `${it.name}: ${s.o.name}まで ${Math.round(s.d / 100) / 10}m（画面の高さの ${k.toFixed(1)} 倍）`;
          if (k < 1.5) add('warn', 'tv', lm, it, txt + '。近すぎます'); else if (k > 4) add('warn', 'tv', lm, it, txt + '。遠いので、もう一回り大きい画面が合います'); else add('info', 'tv', lm, it, txt);
          const sf = sideDirs(s.o.rot || 0).front;
          if (-(sf[0] * (s.o.x - it.x) + sf[1] * (s.o.y - it.y)) / s.d < 0.7) add('warn', 'tv', lm, it, `${s.o.name}: テレビの正面を向いていません`, { ids: [s.o.id] });
        }
      }
      // 9. 直射日光
      if ((sp.avoid || []).includes('sun') && opts.site) {
        const fz = lm.floorAt(it.x, it.y), z = fz + top - 50, f = dirs.front, r = dirs.right;
        const pts = [-0.35, 0, 0.35].map((t) => [it.x + r[0] * it.w * t + f[0] * it.d * 0.3, it.y + r[1] * it.w * t + f[1] * it.d * 0.3, sp.screen ? fz + (it.elev || 0) + it.h * 0.5 : z]);
        const days = [['春分', mdToDay(3, 20)], ['夏至', mdToDay(6, 21)], ['冬至', mdToDay(12, 22)]].map(([n, d]) => [n, sunMinutes(lm, pts, opts.site, d)]);
        const hit = days.filter(([, m]) => m >= 30);
        if (hit.length) add('warn', 'sun', lm, it, `${it.name}: 直射日光が当たります（${hit.map(([n, m]) => `${n} 約${m}分`).join('、')}）`);
        else add('info', 'sun', lm, it, `${it.name}: 直射日光はほぼ当たりません（春分・夏至・冬至）`);
      }
      // 10. 搬入
      if (lm.id !== first && !sp.knockdown && !it.flat) {
        const m = Math.min(it.w, it.d, it.h);
        if (m > 800) add('warn', 'carry', lm, it, `${it.name}: いちばん短い辺が ${Math.round(m)}mm。階段（幅 約800mm）を通るか、分解・吊り上げを確認してください`);
      }
    }

    // 3. 通路
    const doorPts = [];
    for (const o of lm.openings) {
      if (o.type === 'window') continue;
      const a = o.wall.axis === 'x', m = (o.o0 + o.o1) / 2, off = o.wall.t / 2 + 450;
      for (const s of [-1, 1]) {
        const x = a ? m : o.wall.c + s * off, y = a ? o.wall.c + s * off : m, r = roomAt(lm, x, y);
        if (r && !r.outdoor && !r.void) doorPts.push({ x, y, o, r });
      }
    }
    // 家具のある部屋につながる出入口だけを調べる
    const used = new Set(here.map((i) => roomAt(lm, i.x, i.y)?.id).filter(Boolean));
    const stat = (comp, g = grid) => { const cnt = new Map(); for (const p of doorPts) { const c = compNear(g, comp, p.x, p.y); if (c) cnt.set(c, (cnt.get(c) || 0) + 1); } let best = 0, bn = 0; for (const [c, n] of cnt) if (n > bn) { bn = n; best = c; } return best; };
    const main6 = stat(c600), main8 = stat(c800, gridW);
    const seen = new Set();
    for (const p of doorPts) {
      if (!used.has(p.r.id)) continue;
      const key = (p.o.label || '') + p.r.id; if (seen.has(key)) continue; seen.add(key);
      const nm = `${p.r.name}側の「${(p.o.label || '出入口').split('（')[0]}」`;
      if (compNear(grid, c600, p.x, p.y) !== main6) out.push({ sev: 'ng', rule: 'path', level: lm.id, room: p.r.name, roomId: p.r.id, text: `${nm}まで、幅 600mm の通路がつながっていません`, ids: [] });
      else if (compNear(gridW, c800, p.x, p.y) !== main8) out.push({ sev: 'warn', rule: 'path', level: lm.id, room: p.r.name, roomId: p.r.id, text: `${nm}までの通路が 800mm に足りない所があります`, ids: [] });
    }
    for (const t of targets) {
      if (t.ok && compNear(grid, c600, t.x, t.y, 650) !== main6) add('warn', 'path', lm, t.it, `${t.what}まで、幅 600mm の通路がつながっていません`);
    }

    // 11. 入口の正面・収納の前
    const bulky = solid.filter((i) => !i.flat && (i.elev || 0) + i.h >= 400 && Math.min(i.w, i.d) >= 150);   // 壁に立てかける薄いもの（姿見）は除く
    const zoneHit = (zone, room) => bulky.filter((i) => (!room || roomAt(lm, i.x, i.y)?.id === room.id) && polysOverlap(itemPoly(i), zone));
    for (const p of doorPts) {
      if (/折れ戸|収納|物入/.test(p.o.label || '')) continue;
      const a = p.o.wall.axis === 'x', s = a ? Math.sign(p.y - p.o.wall.c) : Math.sign(p.x - p.o.wall.c), h = p.o.wall.t / 2;
      const zone = (dep) => (a ? rect(p.o.o0, p.o.wall.c + s * h, p.o.o1, p.o.wall.c + s * (h + dep)) : rect(p.o.wall.c + s * h, p.o.o0, p.o.wall.c + s * (h + dep), p.o.o1));
      const norm = (z) => { const xs = z.map((q) => q[0]), ys = z.map((q) => q[1]); return rect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)); };
      const near = zoneHit(norm(zone(700)), p.r), far = zoneHit(norm(zone(1200)), p.r);
      const nm = (p.o.label || '出入口').split('（')[0];
      for (const it of far) add(near.includes(it) ? 'ng' : 'warn', 'entry', lm, it, `${it.name}: 「${nm}」を入った正面 ${near.includes(it) ? '0.7' : '1.2'}m 以内にあります`);
    }
    for (const sv of svc) {
      if (sv.type !== 'rail' || !/収納/.test(sv.name || '')) continue;
      const alongX = Math.abs(sv.b[0] - sv.a[0]) > Math.abs(sv.b[1] - sv.a[1]);
      const x0 = Math.min(sv.a[0], sv.b[0]), x1 = Math.max(sv.a[0], sv.b[0]), y0 = Math.min(sv.a[1], sv.b[1]), y1 = Math.max(sv.a[1], sv.b[1]);
      // 収納の中（枕棚のある側）と反対の側が「前」
      const inside = (lm.fixtures || []).some((f) => f.box && (alongX ? f.box[1] >= y0 - 50 : f.box[0] >= x0 - 50) && (alongX ? f.box[0] < x1 && f.box[2] > x0 : f.box[1] < y1 && f.box[3] > y0) && (alongX ? f.box[1] - y0 < 300 : f.box[0] - x0 < 300));
      const sgn = inside ? -1 : 1;
      const zone = alongX ? rect(x0, Math.min(y0, y0 + sgn * 700), x1, Math.max(y0, y0 + sgn * 700)) : rect(Math.min(x0, x0 + sgn * 700), y0, Math.max(x0, x0 + sgn * 700), y1);
      for (const it of zoneHit(zone)) add('warn', 'closet', lm, it, `${it.name}: 収納（${sv.name.split('：')[0]}）の前 700mm にかかっています`);
    }
    // 12. 半端なすき間（使う側は別のルールで見るので除く）
    for (const it of solid) {
      const sp = spec(it); if (it.flat || sp.aux || sp.seat || sp.night || sp.screen || sp.offWall || it.h < 300) continue;
      // 壁に付けた面を 0mm と測るため、ひと回り（6mm）小さくして測る
      const raw = checkItem({ ...it, w: it.w - 12, d: it.d - 12 }, { ...ctx, others: [] }, true).gaps, g = {};
      for (const k of SIDES) g[k] = raw[k] - 6;
      const OPP = { front: 'back', back: 'front', left: 'right', right: 'left' };
      for (const k of SIDES) {
        if (sp.use?.[k] || (sp.use?.side && (k === 'left' || k === 'right'))) continue;
        if (g[OPP[k]] <= 300 && g[OPP[k]] >= 50) continue;   // 壁と壁の間にほぼ収まっている（中央に置いた）場合は数えない
        if (g[k] >= 50 && g[k] <= 250) add('warn', 'gap', lm, it, `${it.name}: ${SIDE_JA[k]}に壁との半端なすき間 ${Math.round(g[k])}mm`);
      }
    }

    // 8. 家具の量
    for (const r of lm.rooms) {
      if (r.outdoor || r.void) continue;
      const inRoom = here.filter((i) => !i.flat && !i.tuckUnder && !spec(i).night && pointInPoly(i.x, i.y, r.poly));
      if (!inRoom.length) continue;
      const ratio = inRoom.reduce((s, i) => s + i.w * i.d, 0) / polyArea(r.poly), target = opts.roomTargets?.[r.id] ?? 1 / 3;
      const txt = `${r.name}: 家具が床の ${Math.round(ratio * 100)}%（目安 ${Math.round(target * 100)}% まで）`;
      out.push({ sev: ratio > target + 0.1 ? 'ng' : ratio > target ? 'warn' : 'info', rule: 'ratio', level: lm.id, room: r.name, roomId: r.id, text: txt, ids: [] });
    }
  }
  return out.sort((a, b) => SEV[a.sev] - SEV[b.sev]);
}

export const summarize = (list) => ({ ng: list.filter((f) => f.sev === 'ng').length, warn: list.filter((f) => f.sev === 'warn').length, info: list.filter((f) => f.sev === 'info').length });
