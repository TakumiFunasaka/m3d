// 提案（図面データに同梱した配置案）を、保存用の家具データに展開する
// 提案の家具は { kind, level, x, y, rot, ...上書き }。kind はカタログの id
export function expandItem(f, cat, id) {
  return {
    id, level: f.level, kind: cat.id, name: f.name || cat.short || cat.name, shape: cat.shape,
    x: f.x, y: f.y, rot: f.rot || 0, w: f.w ?? cat.w, d: f.d ?? cat.d, h: f.h ?? cat.h, elev: f.elev ?? cat.elev ?? 0, color: f.color || cat.color,
    flat: !!cat.flat, tuckable: !!cat.tuckable, tuckUnder: !!cat.tuckUnder, opts: f.opts || cat.opts || undefined,
    accept: f.accept || undefined,   // 本人が「これで良い」と決めた指摘（評価のルール名の配列）
  };
}
export function expandPlan(p, byId) {
  const out = [];
  (p.furniture || []).forEach((f, i) => { const cat = byId.get(f.kind); if (cat) out.push(expandItem(f, cat, `${p.id || 'p'}_${i}`)); });
  return out;
}
