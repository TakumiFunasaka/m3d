// 配置の保存（localStorage）と、案の管理・JSON の書き出し／読み込み
const KEY = 'house3d.layouts.v1';
const uid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export class Store {
  constructor({ persist = true } = {}) {
    this.persist = persist;
    this.data = { current: null, order: [], plans: {} };
    if (persist) {
      try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.plans && d.order?.length) this.data = d; } catch { /* 壊れていたら新規 */ }
    }
    if (!this.data.order.length) this.newPlan('案A');
    if (!this.data.plans[this.data.current]) this.data.current = this.data.order[0];
  }
  get plan() { return this.data.plans[this.data.current]; }
  list() { return this.data.order.map((id) => this.data.plans[id]); }
  save() {
    if (!this.persist) return;
    clearTimeout(this._t);
    this._t = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { console.warn('保存できませんでした', e); } }, 150);
  }
  _add(plan) { this.data.plans[plan.id] = plan; this.data.order.push(plan.id); this.data.current = plan.id; this.save(); return plan; }
  newPlan(name) {
    const letter = String.fromCharCode(65 + this.data.order.length);
    return this._add({ id: uid(), name: name || `案${letter}`, furniture: [], measures: [] });
  }
  duplicate() {
    const p = this.plan;
    return this._add({ id: uid(), name: p.name + ' のコピー', furniture: JSON.parse(JSON.stringify(p.furniture)), measures: JSON.parse(JSON.stringify(p.measures || [])) });
  }
  rename(name) { if (name && name.trim()) { this.plan.name = name.trim(); this.save(); } }
  remove() {
    if (this.data.order.length <= 1) return false;
    const id = this.data.current;
    this.data.order = this.data.order.filter((x) => x !== id);
    delete this.data.plans[id];
    this.data.current = this.data.order[0];
    this.save(); return true;
  }
  switchTo(id) { if (this.data.plans[id]) { this.data.current = id; this.save(); } }

  exportObject(all, houseName) {
    const plans = (all ? this.list() : [this.plan]).map(({ name, furniture, measures }) => ({ name, furniture, measures: measures || [] }));
    return { app: 'house-3d', version: 1, exportedAt: new Date().toISOString(), house: houseName || '', plans };
  }
  // 既存の案は消さず、新しい案として追加。追加した数を返す
  importObject(obj) {
    const plans = Array.isArray(obj?.plans) ? obj.plans : (obj?.furniture ? [obj] : null);
    if (!plans) throw new Error('このアプリの書き出しファイルではありません');
    let n = 0;
    for (const p of plans) {
      if (!Array.isArray(p.furniture)) continue;
      this._add({ id: uid(), name: p.name || '読み込んだ案', furniture: p.furniture, measures: p.measures || [] });
      n++;
    }
    if (!n) throw new Error('読み込める案がありませんでした');
    return n;
  }
}
