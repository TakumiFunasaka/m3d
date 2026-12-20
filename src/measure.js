// メジャー: 平面上の2点をタップして距離を測る（壁・設備・家具の角に吸着）
import * as THREE from 'three';
import { rectCorners } from './geom.js';
import { seg, dot, clearGroup } from './overlay.js';

const MM = 0.001, SNAP_PX = 22, COL = 0xd9480f;

export class Measure {
  constructor(app) {
    this.app = app; this.pending = null; this.hoverPt = null;
    this.g = new THREE.Group(); app.views.overlay.add(this.g);
  }

  cancel() { this.pending = null; this.hoverPt = null; this.draw(); }

  // 吸着の候補点（表示中の階の壁の角・部屋の角・設備・階段・家具の角）
  candidates(levelId) {
    const { app } = this, lm = app.model.byId.get(levelId), out = [];
    for (const p of lm.pieces) out.push([p.x0, p.y0], [p.x1, p.y0], [p.x1, p.y1], [p.x0, p.y1]);
    for (const r of lm.rooms) for (const q of r.poly) out.push(q);
    for (const f of lm.fixtures) for (const q of f.poly) out.push(q);
    for (const s of lm.stairs) for (const q of s.poly) out.push(q);
    for (const it of app.items()) if (it.level === levelId) for (const q of rectCorners(it.x, it.y, it.w, it.d, it.rot || 0)) out.push(q);
    return out;
  }

  pointAt(e) {
    const { app } = this, v = app.views, lvl = app.pickLevel(), lm = app.model.byId.get(lvl);
    const raw = v.screenToPlane(e.clientX, e.clientY, lm.z * MM);
    if (!raw) return null;
    let best = null;
    for (const c of this.candidates(lvl)) {
      const s = v.projectToScreen(c[0], c[1], (lm.z + lm.floorAt(c[0], c[1])) * MM);
      if (s.behind) continue;
      const d = Math.hypot(s.x - e.clientX, s.y - e.clientY);
      if (d < SNAP_PX && (!best || d < best.d)) best = { d, p: c };
    }
    const p = best ? [best.p[0], best.p[1]] : [Math.round(raw.x / 10) * 10, Math.round(raw.y / 10) * 10];
    return { p, level: lvl, snapped: !!best };
  }

  tap(e) {
    const hit = this.pointAt(e); if (!hit) return;
    if (!this.pending) { this.pending = hit; this.draw(); return; }
    const plan = this.app.store.plan; plan.measures = plan.measures || [];
    plan.measures.push({ id: 'm' + Date.now().toString(36), level: hit.level, a: this.pending.p, b: hit.p });
    this.pending = null; this.hoverPt = null;
    this.app.store.save(); this.app.emit('measure'); this.draw();
  }

  hover(e) {
    if (!this.pending) return;
    const h = this.pointAt(e); this.hoverPt = h ? h.p : null; this.draw();
  }

  remove(id) {
    const plan = this.app.store.plan; plan.measures = (plan.measures || []).filter((m) => m.id !== id);
    this.app.store.save(); this.app.emit('measure'); this.draw();
  }
  clearAll() { this.app.store.plan.measures = []; this.app.store.save(); this.app.emit('measure'); this.draw(); }

  draw() {
    const { app } = this; clearGroup(this.g); app.labels.clear('measure');
    if (app.state.view === 'walk') { app.views.requestRender(); return; }
    const vis = app.visibleLevels(), labels = [];
    const one = (a, b, lvl, id) => {
      const lm = app.model.byId.get(lvl), y = (lm.z + lm.floorAt(a[0], a[1])) * MM + 0.05;
      seg(this.g, a, b, y, 14, COL); dot(this.g, a, y, 32, COL); dot(this.g, b, y, 32, COL);
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      labels.push({ text: `${Math.round(d)} mm${id ? '  ×' : ''}`, cls: 'meas', onclick: id ? () => this.remove(id) : null,
        pos: new THREE.Vector3(((a[0] + b[0]) / 2) * MM, y + 0.1, ((a[1] + b[1]) / 2) * MM) });
    };
    for (const m of app.store.plan.measures || []) if (vis.includes(m.level)) one(m.a, m.b, m.level, m.id);
    if (this.pending) {
      const lm = app.model.byId.get(this.pending.level);
      dot(this.g, this.pending.p, (lm.z + lm.floorAt(...this.pending.p)) * MM + 0.05, 36, COL);
      if (this.hoverPt) one(this.pending.p, this.hoverPt, this.pending.level, null);
    }
    app.labels.set('measure', labels);
    app.views.requestRender();
  }
}
