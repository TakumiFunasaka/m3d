// 起動と状態。データを読み、各部品をつなぐ
import * as THREE from 'three';
import { buildModel } from './model.js';
import { levelObstacles, checkItem } from './clearance.js';
import { unionBBox, polyBBox, snapTo } from './geom.js';
import { snapToObstacles } from './clearance.js';
import { FurnView, makeItem, newId } from './furniture.js';
import { mdToDay } from './sun.js';
import { loadVault } from './vault.js';
import { Views } from './views.js';
import { Labels } from './labels.js';
import { Store } from './store.js';
import { Editor } from './editor.js';
import { Measure } from './measure.js';
import { Walker } from './walk.js';
import { initUI } from './ui.js';
import { evaluatePlan } from './evaluate.js';
import { expandPlan } from './proposals.js';

const MM = 0.001;
const params = new URLSearchParams(location.search);
const SKEY = 'house3d.settings.v1';

async function loadJson(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

class App {
  constructor(house, catalog, source) {
    this.handlers = {}; this.house = house; this.source = source;
    // 図面データに同梱した候補の家具（商品）を、カタログの先頭に足す
    const extra = house.catalog || {};
    this.catalog = catalog = { categories: [...(extra.categories || []), ...catalog.categories], items: [...(extra.items || []), ...catalog.items] };
    this.model = buildModel(house);
    this.catById = new Map(catalog.items.map((c) => [c.id, c]));
    this.store = new Store({ persist: !params.has('demo') });
    seedInitial(this);
    seedProposals(this);
    const saved = (() => { try { return JSON.parse(localStorage.getItem(SKEY)) || {}; } catch { return {}; } })();
    const first = this.model.levels[0]?.id;
    this.state = {
      level: first, lastLevel: first, view: 'orbit', lowWalls: false, labels: true, furnLabels: true, grid: false, snap: true,
      measuring: false, arrange: false, picking: false, selectedId: null, eye: 1500, wide: false, lamps: false, sun: false, sunDay: 80, sunMin: 720, walkLevel: first, catTab: catalog.categories[0].id,
      ...saved,
    };
    this.state.selectedId = null; this.state.measuring = false; this.state.arrange = false; this.state.picking = false; this.state.view = 'orbit';
    this.checks = new Map();
    this._statics = new Map(this.model.levels.map((l) => [l.id, levelObstacles(l)]));

    const stage = document.getElementById('stage');
    this.views = new Views(this, stage);
    this.labels = new Labels(document.getElementById('labels'));
    this.furn = new FurnView(this.views.furnRoot);
    this.walker = new Walker(this);
    this.editor = new Editor(this);
    this.measure = new Measure(this);
    this.views.fitLight();
    this.views.rebuildHouse();
  }

  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
  emit(ev, a) { for (const f of this.handlers[ev] || []) f(a); }

  saveSettings() {
    const { lowWalls, labels, furnLabels, grid, snap, eye, sun, sunDay, sunMin, lamps } = this.state;
    try { localStorage.setItem(SKEY, JSON.stringify({ lowWalls, labels, furnLabels, grid, snap, eye, sun, sunDay, sunMin, lamps, wide: this.state.wide })); } catch { /* 無視 */ }
  }

  // --- 階・範囲 ---
  visibleLevels() {
    if (this.state.view === 'walk') return this.walker?.visible?.length ? this.walker.visible : [this.state.walkLevel];
    return this.state.level === 'all' ? this.model.levels.map((l) => l.id) : [this.state.level];
  }
  pickLevel() { return this.state.level === 'all' ? this.state.lastLevel : this.state.level; }
  bounds(ids) {
    let b = null; for (const id of ids) b = unionBBox(b, this.model.byId.get(id).bbox);
    return b || { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  }
  levelTop() { return Math.max(...this.visibleLevels().map((id) => { const l = this.model.byId.get(id); return (l.z + l.wallTop) * MM; })); }
  statics(id) { return this._statics.get(id) || []; }

  // --- 表示の切り替え ---
  setLevel(id) {
    this.state.level = id;
    if (id !== 'all') this.state.lastLevel = id;
    if (this.state.view === 'walk') {
      if (id === 'all') { this.state.level = this.state.walkLevel; return; }
      this.startPick(); return;
    }
    this.refreshAll(true);
    this.emit('level');
  }

  setView(v) {
    if (v === 'walk') {
      if (this.walker.level == null) { this.startPick(); return; }
      if (this.state.level !== 'all' && this.state.level !== this.walker.level) { this.startPick(); return; }
    }
    const prev = this.state.view;
    this.state.picking = false; this.state.measuring = false; this.measure.cancel();
    if (v === 'walk') this.state.arrange = false;
    this.state.view = v;
    if (v === 'walk') this.state.walkLevel = this.walker.level;
    this.views.setView(v, prev);
    this.refreshAll(false);
    this.emit('view');
  }

  startPick() {
    this.prevView = this.state.view === 'walk' ? 'walk' : this.state.view;
    this.state.measuring = false; this.state.arrange = false; this.state.picking = true;
    const keepLevel = this.state.level;
    this.state.view = 'top';
    if (this.state.level === 'all') this.state.level = this.state.lastLevel;
    this.views.setView('top', 'orbit');
    this.refreshAll(false); this.emit('view'); this.emit('level');
    void keepLevel;
  }
  finishPick(x, y, yaw = 0) {
    const level = this.pickLevel();
    this.state.picking = false;
    this.walker.start(x, y, yaw, level);
    this.state.view = 'orbit'; // setView が前の視点を見て保存するため
    this.state.level = level; this.state.walkLevel = level;
    this.setView('walk');
    this.emit('level');
  }
  cancelPick() {
    this.state.picking = false;
    const v = this.prevView === 'walk' ? (this.walker.level != null ? 'walk' : 'orbit') : this.prevView || 'orbit';
    this.state.view = 'top'; this.setView(v === 'top' ? 'top' : v);
  }

  toggle(name, val) {
    this.state[name] = val ?? !this.state[name];
    this.saveSettings();
    if (name === 'lowWalls') this.views.applyVisibility();
    if (name === 'lamps') this.views.applySun();
    this.refreshAll(false);
    this.emit('toggle', name);
  }
  // 敷地の位置（house.json の meta.site）。無ければ東京
  site() { return { lat: 35.68, lon: 139.77, tz: 9, northOffset: 0, ...(this.house.meta?.site || {}) }; }
  setSun(o) {
    const s = this.state;
    if (o.on != null) s.sun = !!o.on;
    if (o.day != null) s.sunDay = Math.max(1, Math.min(365, Math.round(o.day)));
    if (o.min != null) s.sunMin = Math.max(0, Math.min(1439, Math.round(o.min)));
    this.saveSettings(); this.views.applySun(); this.emit('toggle', 'sun');
  }
  setEye(mm) { this.state.eye = Math.max(1000, Math.min(1700, mm)); this.saveSettings(); this.views.requestRender(); this.emit('toggle', 'eye'); }
  // 歩くときの画角。標準（縦 70度）と広角（縦 95度）
  setWide(on) { this.state.wide = !!on; this.saveSettings(); this.views.applyFov(); this.emit('toggle', 'wide'); }
  setMeasuring(on) {
    this.state.measuring = on; if (on) { this.state.picking = false; this.state.arrange = false; this.select(null); } else this.measure.cancel();
    this.emit('toggle', 'measuring'); this.measure.draw();
  }

  // 家具を動かすモード。切のあいだは、家具の上をドラッグしても視点だけが動く
  setArrange(on) {
    if (on && this.state.view === 'walk') return;
    this.state.arrange = !!on;
    if (on && this.state.measuring) { this.state.measuring = false; this.measure.cancel(); this.measure.draw(); }
    this.emit('toggle', 'arrange');
  }

  refreshAll(refit) {
    this.views.applyVisibility();
    if (refit) { if (this.state.view === 'top') this.views.fitTop(); else if (this.state.view === 'orbit') this.views.fitOrbit(); }
    this.refreshLabels(); this.recheck(); this.measure.draw();
  }

  // --- ラベル ---
  refreshLabels(only) {
    const { state: s } = this, walk = s.view === 'walk', vis = this.visibleLevels();
    if (!only || only === 'rooms') {
      const rooms = [], fixtures = [];
      for (const id of vis) {
        const lm = this.model.byId.get(id);
        for (const r of lm.rooms) {
          const bb = polyBBox(r.poly), lab = r.label || [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2];
          rooms.push({ text: `${r.name}\n${Math.round(bb.x1 - bb.x0)} × ${Math.round(bb.y1 - bb.y0)}`, cls: 'room', pos: new THREE.Vector3(lab[0] * MM, (lm.z + (r.floorZ || 0)) * MM + 0.02, lab[1] * MM) });
        }
        for (const f of lm.fixtures) {
          const [x0, y0, x1, y1] = f.box;
          fixtures.push({ text: f.name || '', cls: 'fix', pos: new THREE.Vector3(((x0 + x1) / 2) * MM, (lm.z + (f.z0 ?? 0) + f.h) * MM + 0.02, ((y0 + y1) / 2) * MM) });
        }
      }
      this.labels.set('rooms', rooms); this.labels.set('fixtures', fixtures);
    }
    if (!only || only === 'furn') {
      const list = [];
      for (const it of this.items()) {
        if (!vis.includes(it.level) || it.tuckUnder) continue;
        const lm = this.model.byId.get(it.level); if (!lm) continue;
        list.push({ text: it.name, cls: 'furn', pos: new THREE.Vector3(it.x * MM, (lm.z + lm.floorAt(it.x, it.y) + (it.elev || 0) + it.h) * MM + 0.03, it.y * MM) });
      }
      this.labels.set('furn', list);
    }
    this.labels.setHidden('rooms', walk || !s.labels); this.labels.setHidden('fixtures', walk || !s.labels);
    this.labels.setHidden('furn', walk || !s.furnLabels); this.labels.setHidden('gaps', walk); this.labels.setHidden('measure', walk);
    this.views.requestRender();
  }

  // --- 家具 ---
  items() { return this.store.plan.furniture; }
  item(id) { return this.items().find((i) => i.id === id); }
  placeLevel() { return this.state.view === 'walk' ? this.state.walkLevel : this.pickLevel(); }

  ctx(levelId) {
    const lm = this.model.byId.get(levelId);
    return { statics: this.statics(levelId), doors: lm.doors, others: this.items().filter((i) => i.level === levelId), floorAt: lm.floorAt };
  }
  recheck() {
    this.checks = new Map();
    const ctxs = new Map();
    for (const it of this.items()) {
      if (!this.model.byId.has(it.level)) continue;
      if (!ctxs.has(it.level)) ctxs.set(it.level, this.ctx(it.level));
      this.checks.set(it.id, checkItem(it, ctxs.get(it.level), it.id === this.state.selectedId));
    }
    this.furn.sync(this.items(), new Set(this.visibleLevels()), this.model, this.checks);
    this.editor.draw();
    this.emit('checks');
  }
  itemChanged(id, moving) {
    this.recheck();
    if (this.state.furnLabels) this.refreshLabels('furn');
    if (!moving) this.store.save();
    this.emit('itemmoved', id);
  }
  select(id) {
    if (this.state.selectedId === id) return;
    this.state.selectedId = id; this.recheck(); this.emit('selection');
  }
  addItem(catId) {
    const cat = this.catById.get(catId); if (!cat) return;
    const lvl = this.placeLevel(), lm = this.model.byId.get(lvl);
    let x, y;
    const c = this.views.camera;
    if (this.state.view !== 'walk') {
      const rc = this.views.canvas.getBoundingClientRect();
      const p = this.views.screenToPlane(rc.left + rc.width / 2, rc.top + rc.height / 2, lm.z * MM);
      const b = lm.bbox;
      if (p && p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1) { x = p.x; y = p.y; }
    } else { x = this.walker.x + Math.cos(this.walker.yaw) * 1200; y = this.walker.y + Math.sin(this.walker.yaw) * 1200; }
    void c;
    if (x == null) { x = (lm.bbox.x0 + lm.bbox.x1) / 2; y = (lm.bbox.y0 + lm.bbox.y1) / 2; }
    const it = makeItem(cat, lvl, snapTo(x), snapTo(y));
    this.items().push(it);
    this.state.selectedId = it.id;
    this.itemChanged(it.id); this.emit('selection');
    return it;
  }
  updateItem(id, patch) { const it = this.item(id); if (!it) return; Object.assign(it, patch); this.itemChanged(id); this.emit('selection'); }
  rotateItem(id, deg) { const it = this.item(id); if (it) this.updateItem(id, { rot: (((it.rot || 0) + deg) % 360 + 360) % 360 }); }
  removeItem(id) {
    const list = this.items(), i = list.findIndex((x) => x.id === id); if (i < 0) return;
    list.splice(i, 1); if (this.state.selectedId === id) this.state.selectedId = null;
    this.itemChanged(id); this.emit('selection');
  }
  duplicateItem(id) {
    const it = this.item(id); if (!it) return;
    const c = { ...JSON.parse(JSON.stringify(it)), id: newId(), x: it.x + 200, y: it.y + 200 };
    this.items().push(c); this.state.selectedId = c.id; this.itemChanged(c.id); this.emit('selection');
  }

  // この案の評価（src/evaluate.js）
  spec(it) { return this.catById.get(it.kind) || {}; }
  evaluate() {
    return evaluatePlan(this.model, this.items(), { spec: (it) => this.spec(it), site: this.site(), ...(this.house.evaluation || {}) });
  }

  // 案の切り替え後などに全体を作り直す
  planChanged() {
    this.state.selectedId = null; this.measure.cancel();
    this.refreshAll(false); this.refreshLabels(); this.emit('plan'); this.emit('selection');
  }
}

// 図面に置き場所が書かれている家具（house.json の initialFurniture）を、最初の1回だけ空の案に置く
function seedInitial(app) {
  const list = app.house.initialFurniture, FLAG = 'house3d.seeded.v1';
  if (!Array.isArray(list) || !list.length || params.has('demo')) return;
  try { if (localStorage.getItem(FLAG)) return; } catch { return; }
  if (app.store.plan.furniture.length) return;
  for (const f of list) {
    const cat = app.catById.get(f.kind); if (!cat) continue;
    const it = makeItem(cat, f.level, f.x, f.y);
    for (const k of ['rot', 'w', 'd', 'h', 'name', 'color']) if (f[k] != null) it[k] = f[k];
    app.store.plan.furniture.push(it);
  }
  app.store.rename('図面の配置');
  try { localStorage.setItem(FLAG, '1'); } catch { /* 無視 */ }
}

// 図面データに同梱した提案（house.json の proposals）を、案として入れる。提案の中身が変わったら、同じ提案の案だけを入れ直す
function seedProposals(app) {
  const list = app.house.proposals, FLAG = 'house3d.proposals.v1';
  if (!Array.isArray(list) || !list.length || params.has('demo')) return;
  const sig = String(JSON.stringify(list).length) + ':' + list.map((p) => p.id + p.furniture.length).join(',') + ':' + hash(JSON.stringify(list));
  let old = null; try { old = localStorage.getItem(FLAG); } catch { return; }
  let defSet = true; try { defSet = !!localStorage.getItem('house3d.defaultPlan.v1'); } catch { /* 無視 */ }
  if (old === sig && defSet && !params.has('plan')) return;
  const st = app.store, keep = st.data.current, wasEmpty = st.data.order.length === 1 && !st.plan.furniture.length;
  for (const p of list) {
    const furniture = expandPlan(p, app.catById);
    const have = st.list().find((x) => x.pid === p.id);
    if (have) { have.name = p.name; have.note = p.note; have.furniture = furniture; }
    else { const np = st.newPlan(p.name); np.pid = p.id; np.note = p.note; np.furniture = furniture; }
  }
  // 最初に開いたときは提案1 を選ぶ（一度だけ。そのあとは本人が選んだ案のまま）。「図面の配置」などほかの案は、一覧から選べば出る
  const DEF = 'house3d.defaultPlan.v1', first = st.list().find((x) => x.pid === list[0].id);
  let defDone = false; try { defDone = !!localStorage.getItem(DEF); } catch { /* 無視 */ }
  if (first && (!defDone || wasEmpty || !st.data.plans[keep])) st.data.current = first.id;
  else if (st.data.plans[keep]) st.data.current = keep;
  st.save();
  try { localStorage.setItem(FLAG, sig); localStorage.setItem(DEF, '1'); } catch { /* 無視 */ }
}
function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

// ?demo=1 用の見本配置。部屋の大きさに対する割合で置くので、図面の数値には依存しない
function demoLayout(app) {
  const put = (catId, level, room, fx, fy, rot = 0) => {
    const bb = polyBBox(room.poly), cat = app.catById.get(catId);
    const it = makeItem(cat, level, snapTo(bb.x0 + (bb.x1 - bb.x0) * fx), snapTo(bb.y0 + (bb.y1 - bb.y0) * fy));
    it.rot = rot;
    const lm = app.model.byId.get(level);
    const r = snapToObstacles(it, it.x, it.y, app.statics(level), lm.floorAt(it.x, it.y), 400);
    it.x = r.x; it.y = r.y; app.items().push(it); return it;
  };
  const big = (lm) => [...lm.rooms].filter((r) => !r.outdoor).sort((a, b) => { const A = polyBBox(a.poly), B = polyBBox(b.poly); return (B.x1 - B.x0) * (B.y1 - B.y0) - (A.x1 - A.x0) * (A.y1 - A.y0); })[0];
  const l1 = app.model.levels[0], r1 = big(l1);
  put('rug', l1.id, r1, 0.5, 0.5);
  put('sofa3', l1.id, r1, 0.5, 0.78, 180);
  put('lowtable', l1.id, r1, 0.5, 0.52);
  put('tvboard200', l1.id, r1, 0.5, 0.0);
  const tv = put('tv55', l1.id, r1, 0.5, 0.0), bd = app.items().find((i) => i.kind === 'tvboard200'); tv.x = bd.x; tv.y = bd.y;
  put('dining4', l1.id, r1, 0.2, 0.3);
  for (const [fx, fy, rot] of [[0.2, 0.21, 0], [0.2, 0.39, 180], [0.11, 0.3, 90], [0.29, 0.3, 270]]) put('dchair', l1.id, r1, fx, fy, rot);
  put('plant', l1.id, r1, 0.95, 0.05);
  const l2 = app.model.levels[1];
  if (l2) {
    const r2 = big(l2);
    put('bed3', l2.id, r2, 0.5, 0.0); put('nightstand', l2.id, r2, 0.85, 0.0);
    put('desk120', l2.id, r2, 0.2, 0.95, 180); put('ochair', l2.id, r2, 0.2, 0.8);
    put('shelf', l2.id, r2, 0.95, 0.6, 270); put('chest', l2.id, r2, 0.1, 0.0);
  }
}

function applyParams(app) {
  const s = app.state, num = (k) => (params.has(k) ? Number(params.get(k)) : null);
  if (params.has('level') && (params.get('level') === 'all' || app.model.byId.has(params.get('level')))) {
    s.level = params.get('level'); if (s.level !== 'all') s.lastLevel = s.level;
  }
  for (const [k, name] of [['low', 'lowWalls'], ['labels', 'labels'], ['names', 'furnLabels'], ['grid', 'grid'], ['snap', 'snap'], ['lamps', 'lamps']]) if (params.has(k)) s[name] = params.get(k) === '1';
  if (num('eye') != null) s.eye = num('eye');
  if (params.get('wide') != null) s.wide = params.get('wide') === '1';
  if (params.has('sun')) { const [mo, da, hh, mi] = params.get('sun').split(/[-:.,]/).map(Number); if (mo && da) { s.sun = true; s.sunDay = mdToDay(mo, da); s.sunMin = (hh || 12) * 60 + (mi || 0); } else s.sun = params.get('sun') !== '0'; }
  if (params.has('demo')) demoLayout(app);
  if (params.has('plan')) { const pl = app.store.list().find((x) => x.pid === params.get('plan')); if (pl) app.store.switchTo(pl.id); }
  const sel = num('select'); if (sel != null && app.items()[sel]) s.selectedId = app.items()[sel].id;
  if (params.has('m')) {
    const [a, b, c, d] = params.get('m').split(',').map(Number);
    app.store.plan.measures = [{ id: 'mu', level: app.pickLevel(), a: [a, b], b: [c, d] }];
  }
  const view = params.get('view') || 'orbit';
  if (view === 'walk') {
    const x = num('x'), y = num('y'), lvl = app.pickLevel(), lm = app.model.byId.get(lvl);
    const cx = x ?? (lm.bbox.x0 + lm.bbox.x1) / 2, cy = y ?? (lm.bbox.y0 + lm.bbox.y1) / 2;
    app.walker.start(cx, cy, num('dir') ?? 0, lvl); s.walkLevel = lvl;
    s.view = 'orbit'; app.setView('walk');
    if (num('pitch') != null) app.walker.pitch = (num('pitch') * Math.PI) / 180;
  } else if (view === 'top') app.setView('top');
  else app.setView('orbit');
  if (params.get('pick') === '1') app.startPick();
  app.refreshAll(false);
  // スマホの幅では、家具のパネルは閉じた状態から始める（上の「パネル」で開く）
  if (params.get('panel') === '0' || (params.get('panel') == null && Math.min(innerWidth, innerHeight) < 600)) document.body.classList.add('collapsed');
}

async function boot() {
  let house, source = 'data/house.json';
  try { if (params.get('data') === 'sample') throw new Error('sample'); house = await loadJson('data/house.json'); } catch {
    // 公開用（暗号化した図面データ）→ それも無ければ見本
    try { if (params.get('data') === 'sample') throw new Error('sample'); house = await loadVault('data/house.enc'); source = '暗号化データ'; }
    catch (e) { if (/https/.test(e.message)) throw e; source = 'data/house.sample.json'; house = await loadJson(source); }
  }
  const catalog = await loadJson('data/catalog.json');
  const app = new App(house, catalog, source);
  window.__app = app;
  initUI(app);
  applyParams(app);
  app.views.resize();
  document.body.dataset.ready = '1';
  if (params.get('selftest') === '1') import('../tools/selftest.js').then((m) => m.run(app));
}
boot().catch((e) => {
  console.error(e);
  document.getElementById('stage').insertAdjacentHTML('beforeend', `<div class="fatal">読み込みに失敗しました: ${e.message}</div>`);
});
