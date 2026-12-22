// 家具の選択・ドラッグ・壁吸着・すき間の表示、および平面タップ（メジャー・歩く位置の指定）
import * as THREE from 'three';
import { snapTo, rectCorners } from './geom.js';
import { snapToObstacles, sideDirs, SIDES } from './clearance.js';
import { seg, dot, clearGroup } from './overlay.js';

const MM = 0.001;
export const GAP_BAD = 600, GAP_WARN = 800;
export const gapClass = (d) => (d < GAP_BAD ? 'bad' : d < GAP_WARN ? 'warn' : 'ok');
const GAP_COL = { bad: 0xe5484d, warn: 0xe5a50a, ok: 0x3b4a5a };

export class Editor {
  constructor(app) {
    this.app = app; this.drag = null; this.down = null; this.pointers = new Set();
    this.sel = new THREE.Group(); app.views.overlay.add(this.sel);
    const c = app.views.canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e), true);
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', (e) => this.onUp(e, true));
    window.addEventListener('keydown', (e) => this.onKey(e));
  }

  onKey(e) {
    const { app } = this;
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || app.state.view === 'walk') return;
    if (e.code === 'Escape') { app.select(null); app.setMeasuring(false); app.setArrange(false); return; }
    if (!app.state.arrange) return;   // 回転・複製・削除のキーは「家具を動かす」のあいだだけ
    if (e.code === 'KeyR' && app.state.selectedId) { app.rotateItem(app.state.selectedId, e.shiftKey ? -90 : 90); e.preventDefault(); }
    else if ((e.code === 'Delete' || e.code === 'Backspace') && app.state.selectedId) { app.removeItem(app.state.selectedId); e.preventDefault(); }
    else if (e.code === 'KeyD' && app.state.selectedId) { app.duplicateItem(app.state.selectedId); e.preventDefault(); }
  }

  onDown(e) {
    const { app } = this, s = app.state, v = app.views;
    if (s.view === 'walk') return;
    this.pointers.add(e.pointerId);
    if (this.pointers.size > 1) { this.endDrag(); this.down = null; return; }   // 2本指は拡大縮小に任せる
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.down = { x: e.clientX, y: e.clientY, moved: false };
    if (s.measuring || s.picking || !s.arrange) return;   // 「家具を動かす」が切なら、視点の操作に任せる
    const id = v.pickFurniture(e.clientX, e.clientY);
    if (!id) return;
    const it = app.item(id), lm = app.model.byId.get(it.level);
    if (!it || !lm) return;
    app.select(id);
    const planeY = (lm.z + lm.floorAt(it.x, it.y)) * MM;
    const p = v.screenToPlane(e.clientX, e.clientY, planeY);
    if (!p) return;
    this.drag = { id, pointer: e.pointerId, off: { x: it.x - p.x, y: it.y - p.y }, planeY, lm, moved: false };
    this.down = null;
    v.setControlsEnabled(false);
    try { v.canvas.setPointerCapture(e.pointerId); } catch { /* 無視 */ }
  }

  onMove(e) {
    const { app } = this, v = app.views;
    if (this.drag && e.pointerId === this.drag.pointer) {
      const d = this.drag, it = app.item(d.id); if (!it) return;
      const p = v.screenToPlane(e.clientX, e.clientY, d.planeY); if (!p) return;
      let x = snapTo(p.x + d.off.x, 10), y = snapTo(p.y + d.off.y, 10);
      if (app.state.snap && !e.shiftKey) {
        const r = snapToObstacles(it, x, y, app.statics(it.level), d.lm.floorAt(x, y));
        x = Math.round(r.x * 10) / 10; y = Math.round(r.y * 10) / 10;
      }
      if (x !== it.x || y !== it.y) { it.x = x; it.y = y; d.moved = true; app.itemChanged(it.id, true); }
      return;
    }
    if (this.down) {
      if (Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6) this.down.moved = true;
    }
    if (app.state.measuring) app.measure.hover(e);
  }

  endDrag() {
    if (!this.drag) return;
    this.drag = null; this.app.views.setControlsEnabled(true); this.app.store.save(); this.app.emit('selection');
  }

  onUp(e, cancel) {
    const { app } = this;
    this.pointers.delete(e.pointerId);
    if (this.drag && e.pointerId === this.drag.pointer) { this.endDrag(); return; }
    const d = this.down; this.down = null;
    if (cancel || !d || d.moved || this.pointers.size) return;
    if (app.state.picking) {
      const lm = app.model.byId.get(app.pickLevel());
      const p = app.views.screenToPlane(e.clientX, e.clientY, lm.z * MM);
      if (p) app.finishPick(p.x, p.y);
    } else if (app.state.measuring) app.measure.tap(e);
    else app.select(app.views.pickFurniture(e.clientX, e.clientY) || null);   // タップは選ぶだけ（動かさない）
  }

  // 選択枠とすき間の線・数字
  draw() {
    const { app } = this, g = this.sel;
    clearGroup(g); app.labels.clear('gaps');
    const it = app.item(app.state.selectedId);
    if (!it || app.state.view === 'walk') { app.views.requestRender(); return; }
    const lm = app.model.byId.get(it.level);
    if (!lm || !app.visibleLevels().includes(it.level)) return;
    const y = (lm.z + lm.floorAt(it.x, it.y) + (it.elev || 0)) * MM + 0.03;
    const c = rectCorners(it.x, it.y, it.w, it.d, it.rot || 0);
    for (let i = 0; i < 4; i++) seg(g, c[i], c[(i + 1) % 4], y, 14, 0x2f7de1);
    // 正面の向きの印
    const dirs = sideDirs(it.rot || 0), f = dirs.front;
    seg(g, [it.x, it.y], [it.x + f[0] * it.d * 0.3, it.y + f[1] * it.d * 0.3], y, 10, 0x2f7de1);
    const chk = app.checks.get(it.id);
    const labels = [];
    if (chk?.gaps) {
      const half = { front: it.d / 2, back: it.d / 2, left: it.w / 2, right: it.w / 2 };
      for (const k of SIDES) {
        const d = chk.gaps[k]; if (!isFinite(d) || d > 12000) continue;
        const u = dirs[k], a = [it.x + u[0] * half[k], it.y + u[1] * half[k]], b = [a[0] + u[0] * d, a[1] + u[1] * d];
        const cls = gapClass(d);
        seg(g, a, b, y + 0.01, 12, GAP_COL[cls]);
        dot(g, b, y + 0.01, 25, GAP_COL[cls]);
        labels.push({ text: String(Math.round(d)), cls: 'gap ' + cls, pos: new THREE.Vector3(((a[0] + b[0]) / 2) * MM, y + 0.05, ((a[1] + b[1]) / 2) * MM) });
      }
    }
    app.labels.set('gaps', labels);
    app.views.requestRender();
  }
}
