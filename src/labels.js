// HTML の文字ラベルを3D位置に重ねる
import * as THREE from 'three';

export class Labels {
  constructor(layer) { this.layer = layer; this.groups = new Map(); this.hidden = {}; this.v = new THREE.Vector3(); }
  // items: [{text, pos:Vector3, cls, onclick}]
  set(group, items) {
    this.clear(group);
    const list = items.map((it) => {
      const el = document.createElement('div');
      el.className = 'lbl ' + (it.cls || '');
      el.textContent = it.text;
      if (it.onclick) { el.classList.add('click'); el.addEventListener('pointerup', (e) => { e.stopPropagation(); it.onclick(); }); }
      this.layer.appendChild(el);
      return { ...it, el, group };
    });
    this.groups.set(group, list);
  }
  clear(group) { for (const l of this.groups.get(group) || []) l.el.remove(); this.groups.delete(group); }
  setHidden(group, hidden) { this.hidden[group] = hidden; }
  all(groupNames) { return groupNames.flatMap((g) => this.groups.get(g) || []); }
  update(camera, w, h) {
    for (const [g, list] of this.groups) {
      for (const l of list) {
        if (this.hidden[g]) { l.el.style.display = 'none'; continue; }
        this.v.copy(l.pos).project(camera);
        const ok = this.v.z < 1 && this.v.z > -1 && Math.abs(this.v.x) < 1.2 && Math.abs(this.v.y) < 1.2;
        l.el.style.display = ok ? '' : 'none';
        if (ok) l.el.style.transform = `translate(${((this.v.x + 1) / 2) * w}px,${((1 - this.v.y) / 2) * h}px) translate(-50%,-50%)`;
      }
    }
  }
}
