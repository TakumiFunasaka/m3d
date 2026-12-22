// 画面（ツールバー・右のパネル・ガイド表示）
import * as THREE from 'three';
import { sunPosition, sunTimes, dayToMD, mdToDay, azName, hhmm } from './sun.js';
import { SIDES } from './clearance.js';
import { gapClass } from './editor.js';
import { RULES, summarize } from './evaluate.js';

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in e) e[k] = v; else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
const $ = (s) => document.querySelector(s);
const SIDE_NAMES = { front: '正面', back: '背面', left: '左', right: '右' };
const yen = (n) => n.toLocaleString('ja-JP') + '円';

function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function initUI(app) {
  const s = app.state;
  let toastT;
  app.toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); };

  // ---- ツールバー ----
  const levelBtns = [...app.model.levels.map((l) => [l.id, l.name]), ['all', '全部']].map(([id, name]) =>
    h('button', { class: 'seg', 'data-level': id, onclick: () => app.setLevel(id) }, name));
  const viewBtns = [['orbit', '俯瞰'], ['top', '真上'], ['walk', '歩く']].map(([v, name]) =>
    h('button', { class: 'seg', 'data-view': v, onclick: () => app.setView(v) }, name));
  const lowBtn = h('button', { class: 'seg tog', onclick: () => app.toggle('lowWalls') }, '壁を低く');
  const measBtn = h('button', { class: 'seg tog', onclick: () => app.setMeasuring(!s.measuring) }, 'メジャー');
  const arrBtn = h('button', { class: 'seg tog', onclick: () => app.setArrange(!s.arrange) }, '家具を動かす');
  const sunBtn = h('button', { class: 'seg tog', onclick: () => app.setSun({ on: !s.sun }) }, '日当たり');
  const lampBtn = h('button', { class: 'seg tog', onclick: () => app.toggle('lamps') }, '照明');
  const panelBtn = h('button', { class: 'seg', onclick: () => document.body.classList.toggle('collapsed') }, 'パネル');
  $('#toolbar').append(h('div', { class: 'grp' }, levelBtns), h('div', { class: 'grp' }, viewBtns), h('div', { class: 'grp' }, lowBtn, arrBtn, measBtn, sunBtn, lampBtn, panelBtn));

  // ---- 歩くときのバー・案内 ----
  const eyeVal = h('span', { class: 'eyeval' });
  $('#walkbar').append(
    h('button', { class: 'eyepreset', 'data-eye': 1470, onclick: () => app.setEye(1470) }, '158cmの人'), h('button', { class: 'eyepreset', 'data-eye': 1630, onclick: () => app.setEye(1630) }, '175cmの人'),
    h('button', { onclick: () => app.setEye(s.eye - 50) }, '目線 −'), eyeVal, h('button', { onclick: () => app.setEye(s.eye + 50) }, '目線 ＋'),
    h('button', { class: 'eyepreset widebtn', onclick: () => app.setWide(!s.wide) }, '広角'),
    h('button', { onclick: () => app.walker.toggleNearest() }, 'ドア開閉'),
    h('button', { onclick: () => app.startPick() }, '場所を選ぶ'));
  const bannerText = h('span');
  $('#banner').append(bannerText, h('button', { onclick: () => (s.picking ? app.cancelPick() : app.setMeasuring(false)) }, s.picking ? 'やめる' : '終わる'));
  const bannerBtn = $('#banner button');

  // ---- パネル ----
  const body = $('#panelbody');
  const sec = (title, ...kids) => h('details', { class: 'sec', open: true }, h('summary', {}, title), h('div', { class: 'secbody' }, ...kids));

  // 家具を置く
  const tabs = h('div', { class: 'chips' }), grid = h('div', { class: 'catgrid' });
  const renderCatalog = () => {
    tabs.replaceChildren(...app.catalog.categories.map((c) => h('button', { class: 'chip' + (s.catTab === c.id ? ' on' : ''), onclick: () => { s.catTab = c.id; renderCatalog(); } }, c.name)));
    grid.replaceChildren(...app.catalog.items.filter((i) => i.cat === s.catTab).map((i) =>
      h('button', { class: 'cat', onclick: () => { const it = app.addItem(i.id); if (it) { app.setArrange(true); app.toast(`${i.name} を置きました。ドラッグで動かせます`); } } },
        h('b', {}, i.name), h('small', {}, `${i.w} × ${i.d} × ${i.h}` + (i.price ? `　${yen(i.price)}` : '')))));
  };
  renderCatalog();

  // 選択中の家具
  const selBox = h('div'); let fields = {}, gapBox = null;
  const num = (it, key, label, min) => {
    const inp = h('input', { type: 'number', step: 10, min, value: Math.round(it[key] * 10) / 10, inputMode: 'decimal',
      onchange: (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) app.updateItem(it.id, { [key]: min != null ? Math.max(min, v) : v }); } });
    fields[key] = inp;
    return h('label', { class: 'fld' }, h('span', {}, label), inp);
  };
  const renderSel = () => {
    fields = {}; gapBox = null;
    const it = app.item(s.selectedId);
    if (!it) { selBox.replaceChildren(h('p', { class: 'hint' }, '家具をタップして選ぶと、ここで寸法・色・向きを変えられます。ドラッグで動かすには、上の「家具を動かす」を入れてください。')); return; }
    const lvName = app.model.byId.get(it.level)?.name || it.level;
    gapBox = h('div', { class: 'gaps' });
    selBox.replaceChildren(
      h('label', { class: 'fld wide' }, h('span', {}, '名前'), h('input', { type: 'text', value: it.name, onchange: (e) => app.updateItem(it.id, { name: e.target.value }) })),
      h('label', { class: 'fld wide' }, h('span', {}, '色'), h('input', { type: 'color', value: it.color, onchange: (e) => app.updateItem(it.id, { color: e.target.value }) })),
      h('div', { class: 'flds' }, num(it, 'w', '幅 mm', 10), num(it, 'd', '奥行き mm', 10), num(it, 'h', '高さ mm', 10), num(it, 'elev', '床から mm', 0), num(it, 'x', '位置 x mm'), num(it, 'y', '位置 y mm')),
      h('div', { class: 'rot' }, h('span', {}, '向き'),
        h('button', { onclick: () => app.rotateItem(it.id, -90) }, '↺ 90°'), h('button', { onclick: () => app.rotateItem(it.id, -15) }, '−15°'),
        h('button', { onclick: () => app.rotateItem(it.id, 15) }, '+15°'), h('button', { onclick: () => app.rotateItem(it.id, 90) }, '↻ 90°'),
        h('span', { class: 'rotval' }, `${Math.round(it.rot || 0)}°`)),
      h('div', { class: 'btnrow' }, h('button', { onclick: () => app.duplicateItem(it.id) }, '複製'), h('button', { class: 'danger', onclick: () => app.removeItem(it.id) }, '削除')),
      h('p', { class: 'hint' }, `${lvName}の家具。ドラッグとキー操作は「家具を動かす」が入のときだけ。壁際は80mm以内で吸着（Shiftで一時的に無効）。キー: R 回転 / D 複製 / Delete 削除`),
      h('h4', {}, 'まわりのすき間（mm）'), gapBox, productInfo(it));
    updateGaps();
  };
  const productInfo = (it) => {
    const c = app.spec(it); if (!c.brand && !c.note && !c.url) return null;
    return h('div', { class: 'prod' }, h('h4', {}, '商品'),
      h('p', { class: 'hint' }, [c.brand, c.price ? yen(c.price) + '（税込・2026-12-22 時点）' : null].filter(Boolean).join('　')),
      c.note ? h('p', { class: 'hint' }, c.note) : null,
      c.sure === false ? h('p', { class: 'warnmsg warn' }, '寸法は仮の値です（商品ページ・実物で未確認）') : null,
      c.url ? h('p', { class: 'hint' }, h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, '商品ページを開く')) : null);
  };
  const updateGaps = () => {
    const it = app.item(s.selectedId), c = it && app.checks.get(it.id);
    if (!gapBox || !c) return;
    const rows = SIDES.map((k) => {
      const d = c.gaps?.[k];
      const txt = d == null || !isFinite(d) || d > 12000 ? '—' : String(Math.round(d));
      return h('div', { class: 'gap ' + (txt === '—' ? '' : gapClass(d)) }, h('span', {}, SIDE_NAMES[k]), h('b', {}, txt));
    });
    const warns = [];
    if (c.overlap) warns.push(h('div', { class: 'warnmsg bad' }, `${[...c.kinds].map((k) => ({ wall: '壁', fixture: '設備', furn: '他の家具', stair: '階段' }[k])).join('・')}と重なっています`));
    if (c.doorHit) warns.push(h('div', { class: 'warnmsg warn' }, 'ドアの開く範囲と重なっています'));
    gapBox.replaceChildren(h('div', { class: 'gapgrid' }, rows), h('p', { class: 'hint' }, '正面を下にして上から見たときの左右。600未満は赤、800未満は黄。'), ...warns);
    if (it) { for (const k of ['x', 'y']) if (fields[k] && document.activeElement !== fields[k]) fields[k].value = Math.round(it[k] * 10) / 10; }
  };

  // 表示
  const checks = {};
  const trow = (label, name) => {
    const inp = h('input', { type: 'checkbox', onchange: () => app.toggle(name, inp.checked) }); checks[name] = inp;
    return h('label', { class: 'row' }, inp, h('span', {}, label));
  };
  const eye = h('input', { type: 'range', min: 1000, max: 1700, step: 10, oninput: (e) => app.setEye(Number(e.target.value)) });
  const eyeRow = h('label', { class: 'row col' }, h('span', {}, '歩くときの目線の高さ ', h('b', { class: 'eyeval' })), eye);

  // 日当たり（同じ操作部品を、画面下のバーとパネルの2か所に出す）
  let sunTimer = null;
  const sunSyncs = [];
  const playLabel = () => (sunTimer ? '止める' : '1日を再生');
  const togglePlay = () => {
    if (sunTimer) { clearInterval(sunTimer); sunTimer = null; syncSun(); return; }
    const site = app.site(), t = sunTimes(site.lat, site.lon, s.sunDay, site.tz);
    app.setSun({ on: true, min: t.rise });
    sunTimer = setInterval(() => {
      if (s.sunMin >= t.set) { clearInterval(sunTimer); sunTimer = null; syncSun(); return; }
      app.setSun({ min: Math.min(t.set, s.sunMin + 10) });
    }, 120);
    syncSun();
  };
  const makeSunControls = () => {
    const day = h('input', { type: 'range', min: 1, max: 365, step: 1, oninput: (e) => app.setSun({ on: true, day: Number(e.target.value) }) });
    const min = h('input', { type: 'range', min: 240, max: 1200, step: 5, oninput: (e) => app.setSun({ on: true, min: Number(e.target.value) }) });
    const dayLabel = h('b'), minLabel = h('b'), info = h('p', { class: 'hint' });
    const presets = [['春分', 3, 20], ['夏至', 6, 21], ['秋分', 9, 23], ['冬至', 12, 22]].map(([t, m, d]) =>
      h('button', { class: 'chip', 'data-day': mdToDay(m, d), onclick: () => app.setSun({ on: true, day: mdToDay(m, d) }) }, t));
    const play = h('button', { onclick: togglePlay }, '1日を再生');
    sunSyncs.push((m, d, t, p) => {
      day.value = s.sunDay; min.value = s.sunMin;
      dayLabel.textContent = `${m}月${d}日`; minLabel.textContent = hhmm(s.sunMin);
      for (const b of presets) b.classList.toggle('on', Number(b.dataset.day) === s.sunDay);
      play.textContent = playLabel();
      info.textContent = (p.alt > 0 ? `太陽は ${azName(p.az)}（方位 ${Math.round(p.az)}°）、高さ ${p.alt.toFixed(1)}°。` : '太陽は地平線の下です。')
        + ` 日の出 ${hhmm(t.rise)}、南中 ${hhmm(t.noon)}（高さ ${t.maxAlt.toFixed(1)}°）、日の入り ${hhmm(t.set)}。`;
    });
    return { day, min, dayLabel, minLabel, info, presets, play };
  };
  const sunOn = h('input', { type: 'checkbox', onchange: () => app.setSun({ on: sunOn.checked }) });
  const sp = makeSunControls(), sb = makeSunControls();
  $('#sunbar').append(
    h('div', { class: 'sunrow' }, h('span', { class: 'sunlab' }, '日付 ', sb.dayLabel), sb.day, h('div', { class: 'chips' }, sb.presets)),
    h('div', { class: 'sunrow' }, h('span', { class: 'sunlab' }, '時刻 ', sb.minLabel), sb.min, sb.play, h('button', { onclick: () => app.setSun({ on: false }) }, '閉じる')),
    sb.info);
  const syncSun = () => {
    const site = app.site(), [m, d] = dayToMD(s.sunDay), t = sunTimes(site.lat, site.lon, s.sunDay, site.tz), p = sunPosition(site.lat, site.lon, s.sunDay, s.sunMin, site.tz);
    sunBtn.classList.toggle('on', !!s.sun); sunOn.checked = !!s.sun; $('#sunbar').hidden = !s.sun;
    for (const f of sunSyncs) f(m, d, t, p);
  };
  app.on('toggle', (n) => { if (n === 'sun') syncSun(); });

  // 測る
  const measList = h('div', { class: 'meaList' });
  const measBtn2 = h('button', { onclick: () => app.setMeasuring(!s.measuring) });
  const renderMeasures = () => {
    const list = app.store.plan.measures || [];
    measList.replaceChildren(...list.map((m) => h('div', { class: 'mea' }, h('span', {}, `${app.model.byId.get(m.level)?.name || m.level}  ${Math.round(Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]))} mm`), h('button', { onclick: () => app.measure.remove(m.id) }, '消す'))));
    measBtn2.textContent = s.measuring ? 'メジャーを終わる' : 'メジャーで測る';
  };

  // 評価（重いので、操作が止まってから計算する）
  const evalBox = h('div', { class: 'evalbox' }), shopBox = h('div', { class: 'shopbox' }), noteBox = h('p', { class: 'hint' });
  let evalT = null;
  const SEVJ = { ng: 'NG', warn: '注意', info: '参考' };
  const renderEval = () => {
    const list = app.evaluate(), sm = summarize(list);
    const row = (f) => h('button', { class: 'evalrow ' + f.sev, onclick: () => {
      if (s.view !== 'walk' && s.level !== 'all' && s.level !== f.level) app.setLevel(f.level);
      if (f.ids[0]) app.select(f.ids[0]);
    } }, h('b', {}, SEVJ[f.sev]), h('span', {}, `${f.room ? f.room + '　' : ''}${f.text}`), h('small', {}, RULES[f.rule]?.name || ''));
    const main = list.filter((f) => f.sev !== 'info'), info = list.filter((f) => f.sev === 'info');
    evalBox.replaceChildren(
      h('p', { class: 'evalsum' }, h('b', { class: 'ng' }, `NG ${sm.ng}`), h('b', { class: 'warn' }, `注意 ${sm.warn}`), h('b', { class: 'info' }, `参考 ${sm.info}`)),
      ...(main.length ? main.map(row) : [h('p', { class: 'hint' }, 'NG・注意はありません。')]),
      info.length ? h('details', {}, h('summary', {}, `参考（${info.length}件）`), ...info.map(row)) : null,
      h('details', {}, h('summary', {}, '評価のルール'), ...Object.values(RULES).map((r) => h('p', { class: 'hint' }, h('b', {}, r.name + '：'), r.text))));
    // 買い物リスト（価格の分かる候補）
    const cnt = new Map();
    for (const it of app.items()) { const c = app.spec(it); if (c.cat === 'pick' || c.cat === 'own') cnt.set(c.id, (cnt.get(c.id) || 0) + 1); }
    let total = 0; const rows = [];
    for (const [id, n] of cnt) {
      const c = app.catById.get(id); if (c.cat !== 'pick') continue;
      if (c.price) total += c.price * n;
      rows.push(h('div', { class: 'shoprow' }, c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, c.name) : h('span', {}, c.name),
        h('small', {}, (n > 1 ? `×${n}　` : '') + (c.price ? yen(c.price * n) : '価格は未確認'))));
    }
    shopBox.replaceChildren(...rows, rows.length ? h('p', { class: 'evalsum' }, `価格の分かるものの合計 ${yen(total)}（税込）`) : h('p', { class: 'hint' }, '候補の家具を置くと、ここに一覧が出ます。'));
    noteBox.textContent = app.store.plan.note || '';
  };
  const queueEval = () => { clearTimeout(evalT); evalT = setTimeout(renderEval, 350); };

  // 案
  const planSel = h('select', { onchange: (e) => { app.store.switchTo(e.target.value); app.planChanged(); } });
  const renderPlans = () => {
    planSel.replaceChildren(...app.store.list().map((p) => h('option', { value: p.id, selected: p.id === app.store.plan.id }, p.name)));
  };
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const n = app.store.importObject(JSON.parse(await f.text())); app.planChanged(); app.toast(`${n}件の案を読み込みました`); } catch (err) { app.toast('読み込めませんでした: ' + err.message); }
  } });
  const stamp = () => new Date().toISOString().slice(0, 10);

  body.append(
    sec('評価', noteBox, evalBox),
    sec('買い物リスト', shopBox, h('p', { class: 'hint' }, '価格は 2026-12-22 に調べた税込価格。買う前に商品ページで確かめてください。')),
    sec('家具を置く', tabs, grid),
    sec('選択中の家具', selBox),
    sec('表示', trow('壁を低く（1200mm）', 'lowWalls'), trow('部屋名・寸法を出す', 'labels'), trow('家具の名前を出す', 'furnLabels'), trow('910mm グリッド', 'grid'), trow('壁・設備に吸着する', 'snap'), trow('照明を点ける（夜の見え方）', 'lamps'), eyeRow),
    sec('日当たり',
      h('label', { class: 'row' }, sunOn, h('span', {}, '太陽の光と影を出す')),
      h('div', { class: 'chips' }, sp.presets),
      h('label', { class: 'row col' }, h('span', {}, '日付 ', sp.dayLabel), sp.day),
      h('label', { class: 'row col' }, h('span', {}, '時刻 ', sp.minLabel), sp.min),
      h('div', { class: 'btnrow' }, sp.play), sp.info,
      h('p', { class: 'hint' }, `場所: ${app.site().name || ''}（北緯 ${app.site().lat}°、東経 ${app.site().lon}°）。周りの建物・軒の出・カーテンは入っていません。`)),
    sec('測る', measBtn2, measList, h('button', { onclick: () => app.measure.clearAll() }, 'すべて消す'),
      h('p', { class: 'hint' }, '壁・設備・家具の角に近づけると吸着します。数字の × でその線だけ消せます。')),
    sec('案と保存',
      h('p', { class: 'hint' }, '配置はこの端末に自動で保存されます。端末間で移すときは書き出し／読み込み。'),
      planSel,
      h('div', { class: 'btnrow' },
        h('button', { onclick: () => { app.store.newPlan(); app.planChanged(); } }, '新しい案'),
        h('button', { onclick: () => { app.store.duplicate(); app.planChanged(); } }, '複製'),
        h('button', { onclick: () => { const n = prompt('案の名前', app.store.plan.name); if (n) { app.store.rename(n); renderPlans(); } } }, '名前を変える'),
        h('button', { class: 'danger', onclick: () => { if (confirm(`「${app.store.plan.name}」を削除しますか？`)) { if (!app.store.remove()) app.toast('最後の1つは削除できません'); else app.planChanged(); } } }, '削除')),
      h('div', { class: 'btnrow' },
        h('button', { onclick: () => download(new Blob([JSON.stringify(app.store.exportObject(false, app.model.meta.name), null, 1)], { type: 'application/json' }), `配置_${app.store.plan.name}_${stamp()}.json`) }, '書き出し（この案）'),
        h('button', { onclick: () => download(new Blob([JSON.stringify(app.store.exportObject(true, app.model.meta.name), null, 1)], { type: 'application/json' }), `配置_全案_${stamp()}.json`) }, '書き出し（全部）'),
        h('button', { onclick: () => fileIn.click() }, '読み込み'), fileIn)),
    sec('図面として保存',
      h('button', { onclick: async () => { app.toast('画像を作っています…'); const lvl = s.level === 'all' ? '全階' : app.model.byId.get(s.level).name; const t = app.store.plan.name; const b = await app.views.exportPng(`${app.model.meta.name || ''} ${lvl} ${t}`); download(b, `平面図_${lvl}_${t}.png`); } }, '真上の図を PNG で保存'),
      h('p', { class: 'hint' }, '現在表示中の階を、部屋名・寸法・家具名つきの平面図にします。')),
    sec('データ', h('p', { class: 'hint' }, `図面データ: ${app.source}`, app.model.meta.name ? `（${app.model.meta.name}）` : ''), ...app.model.warnings.map((w) => h('p', { class: 'warnmsg warn' }, w))),
  );
  $('#panelhead button').addEventListener('click', () => document.body.classList.add('collapsed'));

  // ---- 状態の反映 ----
  const sync = () => {
    syncSun();
    for (const b of levelBtns) b.classList.toggle('on', b.dataset.level === s.level);
    for (const b of viewBtns) b.classList.toggle('on', b.dataset.view === (s.picking ? 'walk' : s.view));
    lampBtn.classList.toggle('on', !!s.lamps);
    lowBtn.classList.toggle('on', s.lowWalls); measBtn.classList.toggle('on', s.measuring);
    lowBtn.style.display = s.view === 'orbit' ? '' : 'none';
    measBtn.style.display = s.view === 'walk' ? 'none' : '';
    arrBtn.style.display = s.view === 'walk' ? 'none' : ''; arrBtn.classList.toggle('on', !!s.arrange);
    $('#stage').dataset.arrange = s.arrange ? '1' : '';
    for (const [k, inp] of Object.entries(checks)) inp.checked = !!s[k];
    eye.value = s.eye;
    for (const e of document.querySelectorAll('.eyeval')) e.textContent = s.eye + ' mm';
    for (const e of document.querySelectorAll('.eyepreset')) e.classList.toggle('on', e.classList.contains('widebtn') ? !!s.wide : Number(e.dataset.eye) === s.eye);
    const walk = s.view === 'walk';
    $('#stick').hidden = !walk; $('#walkbar').hidden = !walk;
    const ban = $('#banner');
    ban.hidden = !(s.picking || s.measuring);
    bannerText.textContent = s.picking ? '立ちたい場所を平面図でタップしてください' : '測りたい2点を順にタップ（角に吸着します）';
    bannerBtn.textContent = s.picking ? 'やめる' : '終わる';
    measBtn2.textContent = s.measuring ? 'メジャーを終わる' : 'メジャーで測る';
    $('#stage').dataset.view = s.view;
  };
  for (const ev of ['level', 'view', 'toggle']) app.on(ev, sync);
  app.on('selection', () => { renderSel(); });
  app.on('checks', updateGaps);
  app.on('itemmoved', () => { updateGaps(); });
  app.on('measure', renderMeasures);
  app.on('plan', () => { renderPlans(); renderMeasures(); queueEval(); });
  app.on('itemmoved', queueEval);
  app.on('selection', renderMeasures);

  // 北の印: +x（北）が画面のどちらを向くか
  const arrow = $('#compass .arrow'), v = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  app.on('frame', () => {
    const cam = app.views.camera; cam.updateMatrixWorld();
    right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
    v.set(1, 0, 0);
    const a = Math.atan2(v.dot(up), v.dot(right));
    arrow.style.transform = `rotate(${(-a * 180) / Math.PI}deg)`;
  });

  renderPlans(); renderMeasures(); renderSel(); sync(); queueEval();
}
