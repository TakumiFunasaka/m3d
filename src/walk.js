// 「歩く」: 一人称の移動・見回し・壁の当たり判定
const MM = 0.001, RADIUS = 200;

export class Walker {
  constructor(app) {
    this.app = app; this.x = 0; this.y = 0; this.yaw = 0; this.pitch = 0;
    this.keys = new Set(); this.stick = [0, 0]; this.curY = null; this.rects = []; this.level = null;
    window.addEventListener('keydown', (e) => { if (this.on() && !this.typing(e)) { this.keys.add(e.code); if (e.code.startsWith('Arrow')) e.preventDefault(); } });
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
    this.rects = [];
    for (const p of lm.pieces) this.rects.push({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, z0: p.z0, z1: p.z1 });
    for (const f of lm.fixtures) this.rects.push({ ...f.bbox, z0: f.z0 ?? 0, z1: (f.z0 ?? 0) + f.h });
    for (const s of lm.stairs) this.rects.push({ ...s.bbox, z0: s.t != null ? s.z - s.t : 0, z1: s.z });
  }

  look(dx, dy) {
    // ストリートビューと同じく、指・マウスの動きに合わせて景色が動く向き
    this.yaw -= dx * 0.005; this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch + dy * 0.005));
    this.app.views.requestRender();
  }

  bindLook(canvas) {
    let id = null, lx = 0, ly = 0;
    canvas.addEventListener('pointerdown', (e) => { if (!this.on() || id !== null) return; id = e.pointerId; lx = e.clientX; ly = e.clientY; canvas.setPointerCapture(id); });
    canvas.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; this.look(e.clientX - lx, e.clientY - ly); lx = e.clientX; ly = e.clientY; });
    const end = (e) => { if (e.pointerId === id) id = null; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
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
    if (fwd || str) {
      const sp = (k.has('ShiftLeft') || k.has('ShiftRight') ? 3200 : 1300) * dt;
      const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
      this.x += (c * fwd - s * str) * sp; this.y += (s * fwd + c * str) * sp;
      this.collide(lm); changed = true;
    }
    const target = (lm.z + lm.floorAt(this.x, this.y) + app.state.eye) * MM;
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

  collide(lm) {
    const fz = lm.floorAt(this.x, this.y), bottom = fz + 300, top = fz + 1700;
    const rs = this.rects.filter((r) => r.z1 > bottom && r.z0 < top);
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
