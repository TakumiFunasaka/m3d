// 重ね描きの小道具（選択枠・すき間線・メジャー）。座標は平面mm、y は高さm
import * as THREE from 'three';

const MM = 0.001;
const unit = new THREE.BoxGeometry(1, 1, 1);
const sph = new THREE.SphereGeometry(1, 12, 8);
const mats = new Map();
const mat = (color) => {
  if (!mats.has(color)) mats.set(color, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }));
  return mats.get(color);
};

export function clearGroup(g) { while (g.children.length) g.remove(g.children[0]); }

// 2点を結ぶ細い帯
export function seg(g, a, b, y, thick, color) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  if (len < 1) return;
  const m = new THREE.Mesh(unit, mat(color));
  m.scale.set(len * MM, thick * MM, thick * MM);
  m.position.set(((a[0] + b[0]) / 2) * MM, y, ((a[1] + b[1]) / 2) * MM);
  m.rotation.y = -Math.atan2(dy, dx);
  m.renderOrder = 10; g.add(m);
}

export function dot(g, p, y, rMm, color) {
  const m = new THREE.Mesh(sph, mat(color));
  m.scale.setScalar(rMm * MM); m.position.set(p[0] * MM, y, p[1] * MM);
  m.renderOrder = 11; g.add(m);
}
