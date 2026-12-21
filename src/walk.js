// 「歩く」: 一人称の移動・見回し・壁の当たり判定・階段の昇り降り・扉の開け閉め
import * as THREE from 'three';
import { pointInPoly } from './geom.js';
const MM = 0.001, RADIUS = 200;
const STEP_UP = 420, STEP_DOWN = 600;   // 1歩で上がれる・下りられる段差（これより大きい段差の先へは進めない）

export class Walker {
  constructor(app) {
    this.app = app; this.x = 0; this.y = 0; this.yaw = 0; this.pitch = 0;
    this.keys = new Set(); this.stick = [0, 0]; this.curY = null; this.rects = []; this.level = null;
    window.addEventListener('keydown', (e) => {
      if (!this.on() || this.typing(e)) return;
      this.keys.add(e.code);
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
      if ((e.code === 'KeyF' || e.code === 'Space') && !e.repeat) this.toggleNearest();
    });
    this.visible = []; this.hideCeil = null; this.foot = 0;
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    this.bindLook(app.views.canvas);
    this.bindStick(document.getElementById('stick'));
  }
  on() { return this.app.state.view === 'walk'; }
  typing(e) { return /INPUT|SELECT|TEXTAREA/.test(e.target.tagName); }

  start(x, y, yawDeg, levelId) {
    this.x = x; this.y = y; this.yaw = (yawDeg * Math.PI) / 180; this.pitch = 0; this.level = levelId; this.curY = null;
    const lm = this.app.model.byId.get(levelId);
    // 当たり判定の箱は全部の階ぶん（高さは 1階の床からの通し）。階段は箱にせず、床として上り下りする
    this.rects = [];
    for (const l of this.app.model.levels) {
      for (const p of l.pieces) this.rects.push({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, z0: l.z + p.z0, z1: l.z + p.z1 });
      for (const f of l.fixtures) this.rects.push({ ...f.bbox, z0: l.z + (f.z0 ?? 0), z1: l.z + (f.z0 ?? 0) + f.h });
    }
    this.foot = lm.z + lm.floorAt(x, y);
    this.setSurface({ level: levelId, stair: false, z: this.foot });
  }

  // (x, y) で、いまの足の高さから乗れる床（部屋の床か階段の踏み板）。無ければ null
  surface(x, y) {
    let best = null;
    for (const l of this.app.model.levels) {
      for (const r of l.rooms) {
        if (r.void) continue;
        const z = l.z + (r.floorZ || 0);
        if (z > this.foot + STEP_UP || (best && z <= best.z) || !pointInPoly(x, y, r.poly)) continue;
        best = { z, level: l.id, stair: false };
      }
      for (const st of l.stairs) {
        const z = l.z + st.z, b = st.bbox;
        if (z > this.foot + STEP_UP || (best && z <= best.z) || x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1 || !pointInPoly(x, y, st.poly)) continue;
        best = { z, level: l.id, stair: true };
      }
    }
    if (best && best.z >= this.foot - STEP_DOWN) return best;
    // 乗れる床が見つからない所。階段の途中と吹き抜けでは進めない。それ以外（扉の敷居・壁の厚みの中・敷地の外）は今の高さのまま進む
    if (this.onStair) return null;
    for (const l of this.app.model.levels) for (const r of l.rooms) if (r.void && Math.abs(l.z - this.foot) < STEP_DOWN && pointInPoly(x, y, r.poly)) return null;
    return { z: this.foot, level: this.level, stair: false };
  }

  // いる階と、見せる階を決める。階段の途中では上の階も見せ、頭が抜ける高さでは下の階の天井を隠す
  setSurface(sf) {
    const { app } = this, levels = app.model.levels, i = levels.findIndex((l) => l.id === sf.level), lm = levels[i];
    const vis = [sf.level]; let hide = null;
    if (sf.stair && levels[i + 1]) { vis.push(levels[i + 1].id); if (sf.z - lm.z > 500) hide = sf.level; }
    const changed = vis.join() !== this.visible.join() || hide !== this.hideCeil || sf.level !== this.level;
    this.level = sf.level; this.visible = vis; this.hideCeil = hide; this.onStair = sf.stair;
    if (changed && this.on()) {
      app.state.walkLevel = sf.level; app.state.level = sf.level; app.state.lastLevel = sf.level;
      app.views.applyVisibility(); app.emit('level');
    }
  }

  // 扉（見えている階のもの）
  doors() {
    const out = [];
    for (const id of this.visible) out.push(...(this.app.views.levelGroups.get(id)?.userData.doors || []));
    return out;
  }
  toggle(d) { d.target = d.target > 0.5 ? 0 : 1; this.app.views.requestRender(); }
  // いちばん近い扉（2m 以内）を開け閉めする
  toggleNearest() {
    let best = null, bd = 2000;
    for (const d of this.doors()) {
      const lz = this.app.model.byId.get(d.level).z;
      if (lz + d.rect.z1 < this.foot || lz + d.rect.z0 > this.foot + 1700) continue;
      const dist = Math.hypot(d.center[0] - this.x, d.center[1] - this.y);
      if (dist < bd) { bd = dist; best = d; }
    }
    if (best) this.toggle(best); else this.app.toast?.('近くに扉がありません');
  }
  // 画面をタップした先の扉（4m 以内）を開け閉めする
  tap(e) {
    const cv = this.app.views.canvas, r = cv.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.app.views.camera);
    ray.far = 4;
    const hit = ray.intersectObjects(this.doors().map((d) => d.group), true)[0];
    if (!hit) return;
    let o = hit.object; while (o && !o.userData.leaf) o = o.parent;
    if (o) this.toggle(o.userData.leaf);
  }

  look(dx, dy) {
    // ストリートビューと同じく、指・マウスの動きに合わせて景色が動く向き
    this.yaw -= dx * 0.005; this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch + dy * 0.005));
    this.app.views.requestRender();
  }

  bindLook(canvas) {
    let id = null, lx = 0, ly = 0;
    let sx = 0, sy = 0, st = 0;
    canvas.addEventListener('pointerdown', (e) => { if (!this.on() || id !== null) return; id = e.pointerId; lx = sx = e.clientX; ly = sy = e.clientY; st = performance.now(); canvas.setPointerCapture(id); });
    canvas.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; this.look(e.clientX - lx, e.clientY - ly); lx = e.clientX; ly = e.clientY; });
    const end = (e) => { if (e.pointerId === id) id = null; };
    // ほとんど動かさずに離したらタップ（扉の開け閉め）
    canvas.addEventListener('pointerup', (e) => { const mine = e.pointerId === id; end(e); if (mine && this.on() && Math.hypot(e.clientX - sx, e.clientY - sy) < 8 && performance.now() - st < 400) this.tap(e); });
    canvas.addEventListener('pointercancel', end);
  }

  bindStick(el) {
    const knob = el.firstElementChild; let id = null;
    const set = (e) => {
      const r = el.getBoundingClientRect(), R = r.width / 2;
      let dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R);
      const l = Math.hypot(dx, dy); if (l > R * 0.8) { dx *= (R * 0.8) / l; dy *= (R * 0.8) / l; }
      knob.style.transform = `translate(${dx}px,${dy}px)`;
      this.stick = [dx / (R * 0.8), dy / (R * 0.8)];
    };
    el.addEventListener('pointerdown', (e) => { id = e.pointerId; el.setPointerCapture(id); set(e); e.stopPropagation(); });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; this.stick = [0, 0]; knob.style.transform = ''; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }

  floorAt(lm) { return lm.z + lm.floorAt(this.x, this.y); }

  // 1フレーム進める。動いた・向きが変わったら true
  update(dt) {
    const { app } = this, lm = app.model.byId.get(this.level);
    if (!lm) return false;
    const k = this.keys;
    let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let str = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const turn = (k.has('ArrowRight') || k.has('KeyE') ? 1 : 0) - (k.has('ArrowLeft') || k.has('KeyQ') ? 1 : 0);
    fwd += -this.stick[1]; str += this.stick[0];
    const mag = Math.hypot(fwd, str); if (mag > 1) { fwd /= mag; str /= mag; }
    let changed = false;
    if (turn) { this.yaw += turn * 1.8 * dt; changed = true; }
    // 扉の動き
    for (const d of this.doors()) if (d.t !== d.target) {
      const stp = dt * 2.2; d.t = Math.abs(d.target - d.t) <= stp ? d.target : d.t + Math.sign(d.target - d.t) * stp;
      d.set(d.t); changed = true;
    }
    if (fwd || str) {
      const sp = (k.has('ShiftLeft') || k.has('ShiftRight') ? 3200 : 1300) * dt;
      const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
      const px = this.x, py = this.y;
      this.x += (c * fwd - s * str) * sp; this.y += (s * fwd + c * str) * sp;
      this.collide();
      // 乗れる床が無い（段差が大きい・吹き抜け）なら、x だけ・y だけの動きを試して、だめなら戻す
      let sf = this.surface(this.x, this.y);
      if (!sf) { const nx = this.x, ny = this.y; sf = this.surface(nx, py); if (sf) this.y = py; else { sf = this.surface(px, ny); if (sf) this.x = px; else { this.x = px; this.y = py; } } }
      if (sf) { this.foot = sf.z; this.setSurface(sf); }
      changed = true;
    }
    const target = (this.foot + app.state.eye) * MM;
    if (this.curY === null) this.curY = target;
    if (Math.abs(this.curY - target) > 1e-4) { this.curY += (target - this.curY) * Math.min(1, dt * 10); changed = true; }
    const cam = app.views.camera, cp = Math.cos(this.pitch);
    const before = cam.position.x + cam.position.y + cam.position.z + cam.rotation.y;
    cam.position.set(this.x * MM, this.curY, this.y * MM);
    cam.lookAt(this.x * MM + Math.cos(this.yaw) * cp, this.curY + Math.sin(this.pitch), this.y * MM + Math.sin(this.yaw) * cp);
    if (cam.position.x + cam.position.y + cam.position.z + cam.rotation.y !== before) changed = true;
    if (changed) app.emit('walkmoved');
    return changed || this.forceRender;
  }

  collide() {
    const bottom = this.foot + 300, top = this.foot + 1700;
    const rs = this.rects.filter((r) => r.z1 > bottom && r.z0 < top);
    // 閉じている扉は通れない
    for (const d of this.doors()) if (d.t < 0.4) { const lz = this.app.model.byId.get(d.level).z; if (lz + d.rect.z1 > bottom && lz + d.rect.z0 < top) rs.push(d.rect); }
    for (let it = 0; it < 3; it++) {
      for (const r of rs) {
        const cx = Math.max(r.x0, Math.min(this.x, r.x1)), cy = Math.max(r.y0, Math.min(this.y, r.y1));
        const dx = this.x - cx, dy = this.y - cy, d2 = dx * dx + dy * dy;
        if (d2 >= RADIUS * RADIUS) continue;
        if (d2 > 1e-6) { const d = Math.sqrt(d2), f = (RADIUS - d) / d; this.x += dx * f; this.y += dy * f; }
        else {
          const o = [[this.x - r.x0 + RADIUS, -1, 0], [r.x1 - this.x + RADIUS, 1, 0], [this.y - r.y0 + RADIUS, 0, -1], [r.y1 - this.y + RADIUS, 0, 1]].sort((a, b) => a[0] - b[0])[0];
          this.x += o[1] * o[0]; this.y += o[2] * o[0];
        }
      }
    }
  }
}
