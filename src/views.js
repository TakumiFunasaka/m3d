// 描画（シーン・光・カメラ・3つの視点）
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/controls/OrbitControls.js';
import { buildLevelGroup, polySlab, addBox } from './house.js';
import { sunPosition } from './sun.js';
import { buildLamps, setLamps } from './lights.js';
import { RoomEnvironment } from '../vendor/three/environments/RoomEnvironment.js';

const MM = 0.001;

export class Views {
  constructor(app, stage) {
    this.app = app; this.stage = stage;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true });
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    // 写真に近い調子（明るい所が白飛びしにくく、全体に温かい）
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.95;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.canvas = r.domElement; this.canvas.style.touchAction = 'none';
    stage.prepend(this.canvas);

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color('#e6e9ec');
    this.hemi = new THREE.HemisphereLight(0xfff6ea, 0xc7b295, 1.05);
    // やわらかい映り込み用の環境（室内の箱。画像ファイルは使わない）
    scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.35;
    this.sun = new THREE.DirectionalLight(0xfff3e2, 1.25);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.02;
    scene.add(this.hemi, this.sun, this.sun.target);
    this.houseRoot = new THREE.Group(); this.furnRoot = new THREE.Group(); this.overlay = new THREE.Group();
    this.shadeRoot = new THREE.Group(); // 日当たり用：影だけを落とす建物全体（見えない）
    scene.add(this.houseRoot, this.furnRoot, this.overlay, this.shadeRoot);

    this.persp = new THREE.PerspectiveCamera(50, 1, 0.05, 400);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
    this.ortho.up.set(0, 0, -1); this.ortho.position.set(0, 60, 0); this.ortho.lookAt(0, 0, 0);
    this.persp.position.set(5, 8, 10);
    this.camera = this.persp;

    this.orbit = new OrbitControls(this.persp, this.canvas);
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.02; this.orbit.screenSpacePanning = true;
    this.top = new OrbitControls(this.ortho, this.canvas);
    this.top.enableRotate = false; this.top.screenSpacePanning = true;
    this.top.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.top.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    for (const c of [this.orbit, this.top]) c.addEventListener('change', () => this.requestRender());
    this.dirty = true; this.levelGroups = new Map(); this.orbitInit = false;

    new ResizeObserver(() => this.resize()).observe(stage);
    this.resize();
    let last = performance.now();
    const loop = (t) => {
      requestAnimationFrame(loop);
      const dt = Math.min(0.1, (t - last) / 1000); last = t;
      if (app.state.view === 'walk' && app.walker.update(dt)) this.dirty = true;
      if (!this.dirty) return;
      this.dirty = false;
      app.labels.update(this.camera, this.w, this.h);
      this.renderer.render(scene, this.camera);
      app.emit('frame');
    };
    requestAnimationFrame(loop);
  }

  requestRender() { this.dirty = true; }
  applyFov() { if (this.app.state.view !== 'walk') return; this.persp.fov = this.app.state.wide ? 95 : 70; this.persp.updateProjectionMatrix(); this.requestRender(); }

  resize() {
    this.w = Math.max(1, this.stage.clientWidth); this.h = Math.max(1, this.stage.clientHeight);
    this.renderer.setSize(this.w, this.h, false);
    this.canvas.style.width = this.w + 'px'; this.canvas.style.height = this.h + 'px';
    this.persp.aspect = this.w / this.h; this.persp.updateProjectionMatrix();
    if (this.topFit) this.setOrthoFrustum();
    this.requestRender();
  }

  // 階ごとのメッシュを作り直す（壁の高さの切り替え時など）
  rebuildHouse() {
    const { app } = this;
    for (const c of [...this.houseRoot.children]) {
      this.houseRoot.remove(c);
      c.traverse((o) => { if (o.geometry && o.geometry.type !== 'BoxGeometry') o.geometry.dispose(); /* 共有の単位箱だけ残す（TexBox は捨てる） */ });
    }
    this.levelGroups.clear(); this.lamps = [];
    const cut = app.state.lowWalls && app.state.view !== 'walk' ? 1200 : null;
    for (const lm of app.model.levels) {
      const g = buildLevelGroup(lm, app.model.materials, app.model.meta.grid || 910, cut);
      const lp = buildLamps(lm); g.add(lp.group); this.lamps.push(...lp.lamps);
      this.levelGroups.set(lm.id, g); this.houseRoot.add(g);
    }
    this.cutApplied = cut;
    this.buildShade();
    this.applyVisibility();
  }

  applyVisibility() {
    const { app } = this, s = app.state, vis = new Set(app.visibleLevels());
    const walk = s.view === 'walk';
    const wantCut = s.lowWalls && !walk ? 1200 : null;
    if (wantCut !== this.cutApplied) { this.rebuildHouse(); return; }
    for (const [id, g] of this.levelGroups) {
      g.visible = vis.has(id);
      g.getObjectByName('ceil').visible = walk && app.walker?.hideCeil !== id;
      // 扉: 歩くときは閉じた状態から（タップで開閉）。ほかの視点では開いた状態
      for (const d of g.userData.doors || []) if (d.mode !== walk) { d.mode = walk; d.t = d.target = walk ? 0 : d.planT; d.set(d.t); }
      g.getObjectByName('doors').visible = !walk;
      g.getObjectByName('below').visible = walk;   // 下の階からの階段は、歩くときだけ見せる
      g.getObjectByName('grid').visible = s.grid;
      const sm = g.getObjectByName('svcmarks'); if (sm) sm.visible = !walk;
    }
    this.furnRoot.visible = true;
    this.applySun();
    this.requestRender();
  }

  // 影だけを落とす建物全体を作る。見ている階に関係なく、上の階・天井・屋根代わりの面が日を遮る
  buildShade() {
    const { app } = this, root = this.shadeRoot;
    for (const c of [...root.children]) root.remove(c);
    const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
    for (const lm of app.model.levels) {
      const g = buildLevelGroup(lm, app.model.materials, app.model.meta.grid || 910, null);
      for (const n of ['doors', 'grid', 'svcmarks']) { const o = g.getObjectByName(n); if (o) o.parent.remove(o); }
      const drop = [];
      g.traverse((o) => {
        if (!o.isMesh && !o.isLine && !o.isLineSegments) return;
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!o.isMesh || m.transparent) { drop.push(o); return; }
        o.material = mat; o.castShadow = true; o.receiveShadow = false;
      });
      for (const o of drop) o.parent.remove(o);
      g.traverse((o) => { o.visible = true; });
      const raw = app.house.levels.find((l) => l.id === lm.id) || {};
      // 屋根・吹抜の上など、部屋の天井が無い所をふさぐ面
      for (const s of raw.shades || []) g.add(polySlab(s.poly, s.z, 20, mat, true));
      // ドア・引き戸は閉じた状態で日を遮る（ガラス戸は glass: true で除く）
      for (const o of raw.openings || []) {
        if ((o.type !== 'door' && o.type !== 'sliding' && o.type !== 'fold') || o.glass) continue;
        const x0 = Math.min(o.a[0], o.b[0]), x1 = Math.max(o.a[0], o.b[0]), y0 = Math.min(o.a[1], o.b[1]), y1 = Math.max(o.a[1], o.b[1]);
        addBox(g, x0 - (x0 === x1 ? 15 : 0), y0 - (y0 === y1 ? 15 : 0), x1 + (x0 === x1 ? 15 : 0), y1 + (y0 === y1 ? 15 : 0), o.sill, o.head, mat, true).receiveShadow = false;
      }
      root.add(g);
    }
  }

  // 太陽の向きと明るさを状態に合わせる
  applySun() {
    const s = this.app.state, site = this.app.site();
    this.shadeRoot.visible = !!s.sun;
    setLamps(this.lamps || [], !!s.lamps);
    // 照明だけを点けたときは夜の室内として、外の光を落とす
    if (!s.sun) { this.sun.intensity = s.lamps ? 0.06 : 1.25; this.hemi.intensity = s.lamps ? 0.38 : 1.05; this.scene.environmentIntensity = s.lamps ? 0.12 : 0.35; this.sun.color.set(0xfff3e2); this.fitLight(); this.sunNow = null; this.requestRender(); return; }
    const p = this.sunNow = sunPosition(site.lat, site.lon, s.sunDay, s.sunMin, site.tz);
    const b = this.app.bounds(this.app.model.levels.map((l) => l.id));
    const cx = ((b.x0 + b.x1) / 2) * MM, cz = ((b.y0 + b.y1) / 2) * MM;
    const R = Math.max(b.x1 - b.x0, b.y1 - b.y0) * MM * 0.75 + 4;
    // 方位は真北から東回り。図面の +x が北、+y が東。northOffset は「+x が真北から東へ何度ずれているか」
    const alt = Math.max(p.alt, 0.5) * Math.PI / 180, az = (p.az - (site.northOffset || 0)) * Math.PI / 180;
    const dir = new THREE.Vector3(Math.cos(alt) * Math.cos(az), Math.sin(alt), Math.cos(alt) * Math.sin(az));
    this.sun.target.position.set(cx, 3, cz); this.sun.position.copy(this.sun.target.position).addScaledVector(dir, R * 2.5);
    const sc = this.sun.shadow.camera; sc.left = -R * 1.3; sc.right = R * 1.3; sc.top = R * 1.3; sc.bottom = -R * 1.3; sc.near = 0.5; sc.far = R * 5.5;
    sc.updateProjectionMatrix(); this.sun.target.updateMatrixWorld();
    const up = p.alt > 0, low = Math.max(0, Math.min(1, p.alt / 12));
    this.sun.intensity = up ? 1.2 + 2.0 * low : 0;
    this.sun.color.set(up && p.alt < 12 ? 0xffd2a0 : 0xfff3e2);
    this.hemi.intensity = up ? 0.55 + 0.25 * low : 0.3;
    this.requestRender();
  }

  // 光の当たる範囲を建物に合わせる
  fitLight() {
    const b = this.app.bounds(this.app.model.levels.map((l) => l.id));
    const cx = ((b.x0 + b.x1) / 2) * MM, cz = ((b.y0 + b.y1) / 2) * MM;
    const R = Math.max(b.x1 - b.x0, b.y1 - b.y0) * MM * 0.75 + 4;
    this.sun.position.set(cx - R * 0.12, R * 2.2, cz + R * 0.3); this.sun.target.position.set(cx, 0, cz);
    const sc = this.sun.shadow.camera; sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R; sc.near = 0.5; sc.far = R * 5;
    sc.updateProjectionMatrix(); this.sun.target.updateMatrixWorld();
  }

  setControlsEnabled(on) { this.orbit.enabled = on && this.app.state.view === 'orbit'; this.top.enabled = on && this.app.state.view === 'top'; }

  setView(v, prev) {
    const { app } = this;
    this.orbit.enabled = this.top.enabled = false;
    this.topFit = false;
    if (v === 'top') {
      this.camera = this.ortho; this.top.enabled = true; this.fitTop();
    } else if (v === 'orbit') {
      this.camera = this.persp; this.orbit.enabled = true;
      if (this.savedOrbit) { this.persp.position.copy(this.savedOrbit.p); this.orbit.target.copy(this.savedOrbit.t); this.persp.fov = 50; this.persp.updateProjectionMatrix(); this.orbit.update(); }
      else this.fitOrbit();
    } else {
      if (prev === 'orbit' && this.orbitInit) this.savedOrbit = { p: this.persp.position.clone(), t: this.orbit.target.clone() };
      this.camera = this.persp; this.applyFov();
    }
    this.requestRender();
  }

  fitOrbit() {
    const b = this.app.bounds(this.app.visibleLevels());
    const cx = ((b.x0 + b.x1) / 2) * MM, cz = ((b.y0 + b.y1) / 2) * MM;
    const R = Math.max(b.x1 - b.x0, b.y1 - b.y0) * MM;
    const ly = this.app.levelTop();
    this.orbit.target.set(cx, ly * 0.3, cz);
    this.persp.position.set(cx - R * 0.25, R * 0.95 + ly, cz + R * 0.9);
    this.persp.fov = 50; this.persp.updateProjectionMatrix();
    this.orbit.update(); this.orbitInit = true; this.savedOrbit = null;
    this.requestRender();
  }

  fitTop() {
    const b = this.app.bounds(this.app.visibleLevels());
    this.topFit = b; this.setOrthoFrustum(true);
  }
  setOrthoFrustum(reset) {
    const b = this.topFit, a = this.w / this.h;
    const bw = (b.x1 - b.x0) * MM, bh = (b.y1 - b.y0) * MM;
    const hh = Math.max((bh / 2) * 1.12, (bw / 2) * 1.12 / a);
    const o = this.ortho; o.left = -hh * a; o.right = hh * a; o.top = hh; o.bottom = -hh; o.updateProjectionMatrix();
    if (reset) {
      const cx = ((b.x0 + b.x1) / 2) * MM, cz = ((b.y0 + b.y1) / 2) * MM;
      o.zoom = 1; o.updateProjectionMatrix();
      this.top.target.set(cx, 0, cz); o.position.set(cx, 60, cz); this.top.update();
    }
  }

  // 画面の点 → 高さ y(m) の水平面との交点（平面mm）
  screenToPlane(cx, cy, yM) {
    const rc = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - rc.left) / rc.width) * 2 - 1, -((cy - rc.top) / rc.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -yM), p)) return null;
    return { x: p.x / MM, y: p.z / MM };
  }

  pickFurniture(cx, cy) {
    const rc = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - rc.left) / rc.width) * 2 - 1, -((cy - rc.top) / rc.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.camera);
    let best = null;
    for (const g of this.furnRoot.children) {
      if (!g.visible) continue;
      const hit = ray.intersectObject(g, true).find((h) => h.object.name !== 'warn') || ray.intersectObject(g, true)[0];
      if (hit && (!best || hit.distance < best.d)) best = { d: hit.distance, id: g.userData.id };
    }
    return best ? best.id : null;
  }

  projectToScreen(x, y, yM) {
    const v = new THREE.Vector3(x * MM, yM, y * MM).project(this.camera);
    const rc = this.canvas.getBoundingClientRect();
    return { x: rc.left + ((v.x + 1) / 2) * rc.width, y: rc.top + ((1 - v.y) / 2) * rc.height, behind: v.z > 1 };
  }

  // 真上の図を PNG にする（部屋名・家具名・寸法つき）
  async exportPng(title) {
    const { app } = this, R = this.renderer;
    const b = app.bounds(app.visibleLevels());
    const bw = (b.x1 - b.x0) * MM, bh = (b.y1 - b.y0) * MM, pad = 0.12 * Math.max(bw, bh) + 0.3;
    const W = 2400, H = Math.round((W * (bh + pad * 2 + 0.5)) / (bw + pad * 2));
    const cam = new THREE.OrthographicCamera(-(bw / 2 + pad), bw / 2 + pad, (bh + 0.5) / 2 + pad, -((bh + 0.5) / 2 + pad), 0.1, 400);
    cam.up.set(0, 0, -1);
    const cx = ((b.x0 + b.x1) / 2) * MM, cz = ((b.y0 + b.y1) / 2) * MM + 0.25;
    cam.position.set(cx, 60, cz); cam.lookAt(cx, 0, cz); cam.updateMatrixWorld();
    const prev = { bg: this.scene.background, ov: this.overlay.visible, pr: R.getPixelRatio() };
    this.scene.background = new THREE.Color('#ffffff'); this.overlay.visible = false;
    const hiddenCeil = []; for (const g of this.levelGroups.values()) { const c = g.getObjectByName('ceil'); hiddenCeil.push(c.visible); c.visible = false; }
    R.setPixelRatio(1); R.setSize(W, H, false);
    R.render(this.scene, cam);
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const ctx = out.getContext('2d'); ctx.drawImage(R.domElement, 0, 0);
    // ラベル
    const fs = Math.round(W / 115); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const v = new THREE.Vector3();
    for (const l of app.labels.all(['rooms', 'fixtures', 'furn'])) {
      if (app.labels.hidden[l.group]) continue;
      v.copy(l.pos).project(cam);
      const x = ((v.x + 1) / 2) * W, y = ((1 - v.y) / 2) * H;
      const lines = l.text.split('\n');
      ctx.font = `${l.cls?.includes('room') ? 600 : 400} ${l.cls?.includes('furn') ? fs * 0.8 : fs}px sans-serif`;
      lines.forEach((t, i) => {
        const yy = y + (i - (lines.length - 1) / 2) * fs * 1.15;
        ctx.lineWidth = fs * 0.3; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.strokeText(t, x, yy);
        ctx.fillStyle = l.cls?.includes('furn') ? '#1d4e89' : '#222'; ctx.fillText(t, x, yy);
      });
    }
    // 題・縮尺バー・北
    ctx.textAlign = 'left'; ctx.fillStyle = '#222'; ctx.font = `600 ${fs * 1.2}px sans-serif`;
    ctx.fillText(title, fs, fs * 1.4);
    const pxPerM = W / (bw + pad * 2);
    ctx.fillStyle = '#222'; ctx.fillRect(fs, H - fs * 2.2, pxPerM * 1, fs * 0.25);
    ctx.font = `${fs * 0.9}px sans-serif`; ctx.fillText('1 m', fs, H - fs * 0.9);
    const nx = W - fs * 3, ny = fs * 3;
    ctx.beginPath(); ctx.moveTo(nx + fs * 1.6, ny); ctx.lineTo(nx, ny - fs * 0.6); ctx.lineTo(nx, ny + fs * 0.6); ctx.closePath(); ctx.fill();
    ctx.textAlign = 'center'; ctx.fillText('北', nx + fs * 0.4, ny + fs * 1.5);
    // 元に戻す
    this.scene.background = prev.bg; this.overlay.visible = prev.ov;
    let i = 0; for (const g of this.levelGroups.values()) g.getObjectByName('ceil').visible = hiddenCeil[i++];
    R.setPixelRatio(prev.pr); this.resize();
    return new Promise((res) => out.toBlob(res, 'image/png'));
  }
}
