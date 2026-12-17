/* ============ 事项追踪 - 树形列表 / 状态 / 拖拽 ============ */
'use strict';

const App = {
  state: { v: 2, roots: [] },   // roots: 树形节点数组（每层 children 再嵌套，最深 3 层）
  index: new Map(),             // id -> {node, parent, level}
  view: 'today',
  selectedId: null,
  search: '', pFilter: '', hlOnly: false,
  collapsed: { today: new Set(), active: new Set(), archived: new Set() }, // 各视图折叠互相独立
  digestDate: null,            // 动态视图查看的日期
  archTag: null,               // 归档视图的标签筛选（null = 全部）
  addingChild: null,            // 正在为其创建分项的节点 id
  dragId: null,
  tlFilter: { sub: true, status: true, file: true, attr: true, note: true },
  _cmpDraft: null,              // 时间轴输入框草稿 {id, text}
  _saveTimer: null,
};

/* ---------- 工具 ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad2 = (n) => String(n).padStart(2, '0');
const dstr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayStr = () => dstr(new Date());
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtTs(ts) {
  const d = new Date(ts), t = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const day = dstr(d);
  if (day === todayStr()) return `今天 ${t}`;
  if (day === dstr(new Date(Date.now() - 864e5))) return `昨天 ${t}`;
  return `${day} ${t}`;
}
function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
const PRIORITY = ['高', '中', '低'];

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 1800);
}

/* ---------- 应用内异步确认弹窗 ----------
   替代同步 confirm()：Electron 下同步对话框会阻塞渲染进程，
   关闭后 Windows 原生焦点可能卡死（点击/输入失效），故全部改为不阻塞的应用内弹窗 */
function uiConfirm(msg, opts = {}) {
  return new Promise((resolve) => {
    let ov = document.getElementById('confirm-ov');
    if (!ov) { ov = document.createElement('div'); ov.id = 'confirm-ov'; document.body.appendChild(ov); }
    ov.innerHTML = `
      <div class="cf-box">
        <div class="cf-msg">${esc(msg)}</div>
        <div class="cf-bar">
          <button class="cf-btn" data-r="0">取消</button>
          <button class="cf-btn ${opts.danger ? 'danger' : 'primary'}" data-r="1">${esc(opts.okText || '确定')}</button>
        </div>
      </div>`;
    ov.classList.add('show');
    const done = (v) => {
      ov.classList.remove('show');
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', onKey);
    ov.querySelectorAll('.cf-btn').forEach((b) => { b.onclick = () => done(b.dataset.r === '1'); });
    ov.onclick = (e) => { if (e.target === ov) done(false); };
    const ok = ov.querySelector('.cf-btn.primary, .cf-btn.danger');
    if (ok) ok.focus(); // 回车即确认
  });
}

/* ---------- 持久化 ---------- */
function save() {
  clearTimeout(App._saveTimer);
  App._saveTimer = setTimeout(() => window.api.saveData(App.state), 250);
}

/* ---------- 事件日志 ---------- */
function addEvent(node, type, text, file) {
  node.events.push({ id: uid(), ts: Date.now(), type, text, file: file || null });
  node.updatedAt = Date.now();
}

/* ---------- 树操作 ---------- */
function buildIndex() {
  App.index.clear();
  (function walk(list, parent, level) {
    for (const n of list) {
      n.children = n.children || [];
      App.index.set(n.id, { node: n, parent, level });
      walk(n.children, n, level + 1);
    }
  })(App.state.roots, null, 1);
}
const getInfo = (id) => App.index.get(id);
const getTask = (id) => { const e = App.index.get(id); return e ? e.node : null; };

function depthOf(n) {
  let d = 1;
  for (const c of n.children) d = Math.max(d, 1 + depthOf(c));
  return d;
}
function countDesc(n) {
  let c = n.children.length;
  for (const k of n.children) c += countDesc(k);
  return c;
}
function isDescendant(ancId, id) {
  let e = App.index.get(id);
  while (e && e.parent) { if (e.parent.id === ancId) return true; e = App.index.get(e.parent.id); }
  return false;
}
function siblingArr(parent) { return parent ? parent.children : App.state.roots; }

/* 拖拽移动：mode = into | before | after */
function moveNode(dragId, targetId, mode) {
  const dE = App.index.get(dragId), tE = App.index.get(targetId);
  if (!dE || !tE || dragId === targetId || isDescendant(dragId, targetId)) return false;
  const d = depthOf(dE.node);
  if (mode === 'into') { if (tE.level + d > 3) return false; }
  else if (tE.level + d - 1 > 3) return false;
  const node = detach(dragId);
  if (!node) return false;
  let arr, idx;
  if (mode === 'into') {
    node.parentId = tE.node.id;
    arr = tE.node.children; idx = arr.length;
  } else {
    node.parentId = tE.parent ? tE.parent.id : null;
    arr = siblingArr(tE.parent);
    idx = arr.findIndex((x) => x.id === targetId);
    if (idx < 0) return false;
    if (mode === 'after') idx++;
  }
  arr.splice(Math.min(idx, arr.length), 0, node);
  buildIndex(); save(); refresh(); Detail.render(node);
  return true;
}
function detach(id) {
  const e = App.index.get(id); if (!e) return null;
  const arr = siblingArr(e.parent);
  const i = arr.findIndex((x) => x.id === id);
  if (i >= 0) arr.splice(i, 1);
  return e.node;
}

/* ---------- 节点增删改 ---------- */
function makeNode(title, priority, dueDate) {
  return {
    id: uid(), title, note: '', priority: Number(priority) || 1,
    status: 'active', completed: false, completedAt: null, archivedAt: null,
    highlight: false, dueDate: dueDate || '', parentId: null,
    createdAt: Date.now(), updatedAt: Date.now(),
    children: [], events: [], tags: [],
  };
}

function createTask(title, priority, dueDate) {
  const t = makeNode(title, priority, dueDate);
  addEvent(t, 'created', '创建事项' + (dueDate ? `，截止 ${dueDate}` : ''));
  App.state.roots.unshift(t);
  buildIndex();
  App.selectedId = t.id;
  save(); refresh(); Detail.render(t);
  return t;
}

function createChild(parentId, title) {
  const pE = App.index.get(parentId);
  if (!pE || pE.level >= 3 || !title.trim()) return null;
  const p = pE.node;
  const c = makeNode(title.trim(), p.priority, '');
  c.parentId = p.id;
  addEvent(c, 'created', `创建为「${esc(p.title)}」的分项`);
  addEvent(p, 'subtask-add', `添加分项：${esc(title.trim())}`);
  p.children.push(c);
  buildIndex(); save(); refresh();
  return c;
}

function toggleComplete(id) {
  const t = getTask(id); if (!t) return;
  t.completed = !t.completed;
  t.completedAt = t.completed ? Date.now() : null;
  addEvent(t, t.completed ? 'complete' : 'reopen', t.completed ? '标记完成' : '恢复进行中');
  save(); refresh(); Detail.render(t);
}

function setArchive(id, arch) {
  const t = getTask(id); if (!t) return;
  if (arch && t.parentId) { toast('仅主项可归档（归档主项会连同其全部分项）'); return; }
  const apply = () => {
    if (arch) { t.status = 'archived'; t.archivedAt = Date.now(); addEvent(t, 'archive', `归档${countDesc(t) ? '（含分项）' : ''}`); }
    else { t.status = 'active'; t.archivedAt = null; addEvent(t, 'restore', '从归档恢复'); }
    save(); refresh(); Detail.render(t);
    toast(arch ? '已归档' : '已恢复进行中');
  };
  if (arch && !t.completed) {
    uiConfirm(`「${t.title}」尚未标记完成，确定要归档吗？`, { okText: '归档' }).then((ok) => { if (ok) apply(); });
  } else apply();
}

function deleteNode(id) {
  const e = App.index.get(id); if (!e) return;
  const arr = siblingArr(e.parent);
  const i = arr.findIndex((x) => x.id === id);
  if (i >= 0) arr.splice(i, 1);
  if (App.selectedId === id) { App.selectedId = null; Detail.close(); renderList(); }
  buildIndex(); save(); refresh(); toast('已删除');
}

/* ---------- 今日视图：移出 / 加入 ---------- */
function todaySkip(id) {
  const n = getTask(id); if (!n) return;
  n.todaySkip = true;
  save(); refresh();
  toast('已移出今日视图，可在「进行中」右键重新加入');
}

function todayAdd(id) {
  const n = getTask(id); if (!n) return;
  if (n.completed && !doneToday(n)) { toast('已完成的事项不会显示在今日视图'); return; }
  if (inTodaySet(n)) { toast('已在今日事项中'); return; }
  // 清除自身及祖先链上的“今日不做”标记，使整条路径恢复显示
  n.todaySkip = false;
  let e = App.index.get(id);
  while (e && e.parent) { e.parent.todaySkip = false; e = App.index.get(e.parent.id); }
  save(); refresh();
  toast('已加入今日事项');
}

/* ---------- 右键菜单 ---------- */
function closeCtxMenu() {
  document.getElementById('ctx-menu').classList.add('hidden');
}

function bindContextMenu() {
  const ctx = document.getElementById('ctx-menu');
  document.getElementById('task-list').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    closeCtxMenu();
    const row = e.target.closest('.task');
    if (!row || !row.dataset.id) return;
    const n = getTask(row.dataset.id); if (!n) return;
    const items = [];
    if (App.view === 'today' && inTodaySet(n)) items.push({ act: 'today-skip', label: '🚫 今日不做（移出今日视图）' });
    if (App.view === 'active') items.push({ act: 'today-add', label: '☀ 加入今日事项' });
    if (!items.length) return;
    ctx.innerHTML = items.map((i) =>
      `<button data-ctx="${i.act}" data-id="${n.id}">${i.label}</button>`).join('');
    ctx.classList.remove('hidden');
    const x = Math.min(e.clientX, window.innerWidth - 230);
    const y = Math.min(e.clientY, window.innerHeight - items.length * 38 - 12);
    ctx.style.left = x + 'px'; ctx.style.top = y + 'px';
  });
  ctx.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ctx]'); if (!btn) return;
    const id = btn.dataset.id;
    closeCtxMenu();
    if (btn.dataset.ctx === 'today-skip') todaySkip(id);
    else if (btn.dataset.ctx === 'today-add') todayAdd(id);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#ctx-menu')) closeCtxMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCtxMenu(); });
  window.addEventListener('blur', closeCtxMenu);
}

/* ---------- 视图过滤 ---------- */
const noFilter = () => !App.search && App.pFilter === '' && !App.hlOnly;
function nodeMatches(n) {
  if (App.pFilter !== '' && String(n.priority) !== App.pFilter) return false;
  if (App.hlOnly && !n.highlight) return false;
  if (App.search) {
    const q = App.search.toLowerCase();
    const hay = (n.title + ' ' + n.note).toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}
function subtreeHasMatch(n) { return nodeMatches(n) || n.children.some(subtreeHasMatch); }
/* ---------- 今日视图：默认所有未完成事项，可用「今日不做」移出 ---------- */
function computeTodayFlags() {
  App._todayAncSkip = new Map(); // id -> 祖先链上是否有“今日不做”标记
  function walk(n, ancSkip) {
    const s = ancSkip || !!n.todaySkip;
    App._todayAncSkip.set(n.id, s);
    for (const c of n.children) walk(c, s);
  }
  for (const r of App.state.roots) walk(r, false);
}
/* 当日完成：今天标记完成的仍保留在今日视图（划线），隔天自动不再显示 */
function doneToday(n) {
  return n.status === 'active' && n.completed && !!n.completedAt
    && dstr(new Date(n.completedAt)) === todayStr();
}
/* 属于今日集合：进行中、未完成（或当日完成）、自身及祖先均未“今日不做” */
function inTodaySet(n) {
  return n.status === 'active' && !n.todaySkip && !App._todayAncSkip.get(n.id)
    && (!n.completed || doneToday(n));
}
/* 是否渲染：自身或子孙在今日集合（已完成父项作为上下文展示） */
function todayShow(n) { return inTodaySet(n) || n.children.some(todayShow); }
/* 自身或子孙含指定标签 */
function subtreeHasTag(n, tag) {
  return (n.tags || []).includes(tag) || n.children.some((c) => subtreeHasTag(c, tag));
}

/* 各视图下，节点 n 的可见子节点 */
function visibleKids(n) {
  return n.children.filter((c) => {
    if (c.status === 'archived') return false;
    if (App.view === 'archived') return true;
    if (App.view === 'today') return todayShow(c) && (noFilter() || subtreeHasMatch(c));
    return noFilter() || subtreeHasMatch(c);
  });
}

function visibleRoots() {
  if (App.view === 'archived') {
    const out = [];
    (function walk(list) { for (const n of list) { if (n.status === 'archived') out.push(n); else walk(n.children); } })(App.state.roots);
    const base = App.archTag ? out.filter((n) => subtreeHasTag(n, App.archTag)) : out;
    return noFilter() ? base : base.filter(nodeMatches);
  }
  return App.state.roots.filter((r) => {
    if (r.status !== 'active') return false;
    if (App.view === 'today') return todayShow(r) && (noFilter() || subtreeHasMatch(r));
    return noFilter() || subtreeHasMatch(r);
  });
}

/* ---------- 列表渲染 ---------- */
function dueBadge(n) {
  if (!n.dueDate) return '';
  const today = todayStr();
  let cls = 'future', label = n.dueDate;
  if (n.dueDate < today) {
    cls = 'over';
    const days = Math.round((new Date(today) - new Date(n.dueDate)) / 864e5);
    label = `逾期 ${days} 天`;
  } else if (n.dueDate === today) { cls = 'today'; label = '今天截止'; }
  return `<span class="t-due ${cls}">${label}</span>`;
}

function rowHtml(n, level) {
  const kids = visibleKids(n);
  const collapsed = App.collapsed[App.view].has(n.id);
  const doneKids = n.children.filter((k) => k.completed).length;
  const prog = n.children.length
    ? `<span class="t-prog"><span class="bar"><i style="width:${(doneKids / n.children.length) * 100}%"></i></span>${doneKids}/${n.children.length}</span>` : '';
  const atts = n.events.filter((e) => e.type === 'attachment').length;
  const hasNote = n.events.some((e) => e.type === 'note');
  const sub = n.parentId ? `<span class="t-lvl">L${level}</span>` : '';
  const acts = [];
  if (level < 3 && App.view !== 'archived') acts.push(`<button class="t-ico" data-act="addchild" data-id="${n.id}" title="添加分项">＋</button>`);
  if (App.view === 'archived') acts.push(`<button class="t-ico" data-act="restore" data-id="${n.id}" title="移出归档">↩</button>`);

  let html = `
  <div class="task p${n.priority} lvl${level} ${n.completed ? 'done' : ''} ${n.highlight ? 'hl' : ''} ${App.selectedId === n.id ? 'sel' : ''}"
       data-id="${n.id}" draggable="true" style="--ind:${(level - 1) * 22}px">
    ${kids.length ? `<button class="caret ${collapsed ? '' : 'open'}" data-act="fold" data-id="${n.id}">▸</button>` : '<span class="caret none"></span>'}
    <button class="tick ${n.completed ? 'ok' : ''}" data-act="tick" data-id="${n.id}" title="完成/恢复">${n.completed ? '✓' : ''}</button>
    <div class="t-main" data-act="open" data-id="${n.id}">
      <div class="t-title">${esc(n.title)}</div>
      <div class="t-meta">${sub}${prog}${dueBadge(n)}
        ${hasNote ? '<span title="有备注">🗎</span>' : ''}
        ${atts ? `<span title="节点产物 ${atts} 个">📎 ${atts}</span>` : ''}
        <span>${n.status === 'archived' ? `归档于 ${fmtTs(n.archivedAt)}` : `更新于 ${fmtTs(n.updatedAt)}`}</span>
      </div>
    </div>
    ${n.highlight ? '<span class="t-star" title="高亮">★</span>' : ''}
    ${acts.join('')}
  </div>`;
  if (App.addingChild === n.id) html += addChildInputHtml(level);
  if (!collapsed) for (const c of kids) html += rowHtml(c, level + 1);
  return html;
}

function addChildInputHtml(level) {
  return `<div class="task addchild-row lvl${level + 1}" style="--ind:${level * 22}px">
    <span class="caret none"></span>
    <input id="child-input" data-parent="${App.addingChild}" type="text" placeholder="输入分项名称，回车确认（Esc 取消）…">
  </div>`;
}

/* 归档视图：按归档月份分组（新 → 旧），无归档时间的归入“更早” */
function archiveGroups(roots) {
  const map = new Map(); // key → {label, list}
  for (const r of roots) {
    const d = r.archivedAt ? new Date(r.archivedAt) : null;
    const key = d && !isNaN(d) ? `${d.getFullYear()}-${d.getMonth() + 1}` : 'unknown';
    if (!map.has(key)) {
      const label = key === 'unknown' ? '更早（无归档时间）'
        : `${Number(key.split('-')[0])}年${Number(key.split('-')[1])}月归档`;
      map.set(key, { label, list: [] });
    }
    map.get(key).list.push(r);
  }
  const num = (k) => { const [y, m] = k.split('-').map(Number); return y * 12 + m; };
  const keys = [...map.keys()].sort((a, b) =>
    a === 'unknown' ? 1 : b === 'unknown' ? -1 : num(b) - num(a));
  return keys.map((k) => { const g = map.get(k); return [g.label, g.list, 'grp:' + k]; });
}

/* 归档视图标签筛选栏：统计全部已归档主项（不受搜索/标签筛选影响，保持计数稳定） */
function archivedTagBar() {
  const nodes = [];
  (function walk(list) { for (const n of list) { if (n.status === 'archived') nodes.push(n); else walk(n.children); } })(App.state.roots);
  const names = new Set();
  for (const n of nodes) for (const t of n.tags || []) names.add(t);
  if (!names.size) return '';
  const entries = [...names].map((t) => [t, nodes.filter((n) => subtreeHasTag(n, t)).length])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
  const chips = entries.map(([t, c]) =>
    `<button class="atag ${App.archTag === t ? 'on' : ''}" data-atag="${esc(t)}">${esc(t)}<i>${c}</i></button>`).join('');
  return `<div class="atag-bar"><span class="atag-label">🏷 标签</span><button class="atag ${App.archTag ? '' : 'on'}" data-atag="">全部</button>${chips}</div>`;
}

function renderList() {
  const box = document.getElementById('task-list');
  const roots = visibleRoots();
  const tagBar = App.view === 'archived' ? archivedTagBar() : '';
  if (!roots.length) {
    box.innerHTML = tagBar + `<div class="empty-hint">${
      App.view === 'archived' ? (noFilter() && !App.archTag ? '还没有归档的事项' : '没有符合筛选条件的归档事项')
      : App.view === 'today' ? '今日暂无待办 — 所有未完成事项都会显示在这里，也可在「进行中」右键加入'
      : (noFilter() ? '暂无事项，用上方输入框添加一个吧' : '没有符合筛选条件的事项')}</div>`;
    return;
  }
  let html = tagBar;
  const groups = App.view === 'today'
    ? [['今日相关', roots, null]]
    : App.view === 'archived' ? archiveGroups(roots) : [['进行中', roots, null]];
  for (const [name, list, key] of groups) {
    if (key) { // 可折叠的归档分组头
      const closed = App.collapsed.archived.has(key);
      html += `<div class="group-title grp" data-grp="${key}"><span class="g-caret ${closed ? '' : 'open'}">▸</span>${esc(name)} · ${list.length}</div>`;
      if (closed) continue;
    } else {
      html += `<div class="group-title">${esc(name)} · ${list.length}</div>`;
    }
    for (const r of list) html += rowHtml(r, 1);
  }
  box.innerHTML = html;
  const inp = document.getElementById('child-input');
  if (inp) { inp.focus(); }
}

function renderSidebar() {
  const today = todayStr();
  const act = [], all = [];
  (function walk(list) {
    for (const n of list) { all.push(n); if (n.status === 'active') act.push(n); walk(n.children); }
  })(App.state.roots);
  const overdue = act.filter((n) => n.dueDate && n.dueDate < today && !n.completed).length;
  const roots = App.state.roots.filter((r) => r.status === 'active').length;
  const todayN = App.state.roots.filter(todayShow).length; // 统一口径：只数顶层主项（今日视图实际展示的主项行数）
  document.getElementById('count-today').textContent = todayN;
  document.getElementById('count-active').textContent = roots;
  document.getElementById('count-archived').textContent = App.state.roots.filter((r) => r.status === 'archived').length;
  const digestN = all.reduce((acc, n) =>
    acc + n.events.filter((ev) => ev.type !== 'today' && !ev.hidden && dstr(new Date(ev.ts)) === App.digestDate).length, 0);
  document.getElementById('count-digest').textContent = digestN;
  document.getElementById('stats').innerHTML =
    `今日待办主项 <b>${todayN}</b> 项<br>逾期 <b>${overdue}</b> 项<br>进行中主项 <b>${roots}</b> · 分项 <b>${act.length - roots}</b>`;
}
function refresh() {
  computeTodayFlags();
  if (App.view === 'digest') renderDigest(); else renderList();
  renderPinboard();
  renderSidebar();
}

/* ---------- 置顶区（仅今日视图）：文字便签 / 粘贴图片 ---------- */
function pinHtml(p) {
  if (p.type === 'image' && p.file) {
    const sized = p.w ? ` class="sized" style="width:${p.w}px"` : '';
    return `<div class="pin img">
      <img src="${window.api.attachURL(p.file.storedName)}" data-stored="${esc(p.file.storedName)}"${sized}
        title="${esc(p.file.name)} · 点击打开；拖右下角手柄调整大小">
      <span class="pin-rs" data-rs="${p.id}" title="拖动调整大小"></span>
      <button class="pin-del" data-del="${p.id}" title="删除">✕</button>
    </div>`;
  }
  if (p.type === 'file' && p.file) {
    return `<div class="pin file" data-stored="${esc(p.file.storedName)}" title="点击打开：${esc(p.file.name)}">📄 ${esc(p.file.name)}
      <button class="pin-del" data-del="${p.id}" title="删除">✕</button>
    </div>`;
  }
  return `<div class="pin text"><span class="pin-text">${esc(p.text)}</span>
    <button class="pin-del" data-del="${p.id}" title="删除">✕</button>
  </div>`;
}

function renderPinboard() {
  const wrap = document.getElementById('pinboard');
  wrap.classList.toggle('hidden', App.view !== 'today');
  if (App.view !== 'today') return;
  const prev = document.getElementById('pin-input');
  const draft = prev ? prev.value : (App._pinDraft || '');
  const hadFocus = prev && document.activeElement === prev;
  const pins = App.state.pinboard || [];
  wrap.innerHTML = `
    <div class="pin-head">
      <span class="pin-title">📌 置顶</span>
      <button class="pin-add" id="pin-img-btn" title="选择图片（也可直接 Ctrl+V 粘贴或拖拽到此处）">＋ 图片</button>
    </div>
    ${pins.length ? `<div class="pin-list">${pins.map(pinHtml).join('')}</div>` : ''}
    <input id="pin-input" type="text" value="${esc(draft)}"
      placeholder="写点备忘，回车保存；Ctrl+V 粘贴截图 / 拖入图片">
    <input type="file" id="pin-file" multiple class="hidden">`;
  const inp = document.getElementById('pin-input');
  if (inp && hadFocus) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
}

async function addPinFiles(files) {
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer();
      const meta = await window.api.saveAttachment(f.name || '剪贴板图片.png', f.type || 'application/octet-stream', buf);
      App.state.pinboard.push({
        id: uid(), ts: Date.now(),
        type: (meta.mime || '').startsWith('image/') ? 'image' : 'file',
        file: { storedName: meta.storedName, name: meta.name, mime: meta.mime, size: meta.size },
      });
    } catch (err) { toast('图片保存失败：' + (err.message || err)); }
  }
  save(); renderPinboard();
  toast(`置顶区已添加 ${files.length} 项`);
}

function bindPinboard() {
  const wrap = document.getElementById('pinboard');
  // 手动调整图片大小：拖动右下角手柄
  let rs = null; // {id, img, startX, startW, moved}
  wrap.addEventListener('mousedown', (e) => {
    const h = e.target.closest('.pin-rs');
    if (!h) return;
    e.preventDefault(); e.stopPropagation();
    const img = h.closest('.pin.img').querySelector('img');
    rs = { id: h.dataset.rs, img, startX: e.clientX, startW: img.getBoundingClientRect().width, moved: false };
  });
  document.addEventListener('mousemove', (e) => {
    if (!rs) return;
    const dx = e.clientX - rs.startX;
    if (Math.abs(dx) > 2) rs.moved = true;
    const max = (wrap.querySelector('.pin-list') || wrap).clientWidth;
    rs.img.style.width = Math.max(48, Math.min(rs.startW + dx, max)) + 'px';
  });
  document.addEventListener('mouseup', () => {
    if (!rs) return;
    if (rs.moved) {
      const p = App.state.pinboard.find((x) => x.id === rs.id);
      if (p) { p.w = Math.round(rs.img.getBoundingClientRect().width); save(); }
      App._pinDragged = true; // 拖完的 click 不再触发“打开图片”
    }
    rs = null;
  });

  wrap.addEventListener('click', async (e) => {
    if (App._pinDragged) { App._pinDragged = false; return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      App.state.pinboard = App.state.pinboard.filter((p) => p.id !== del.dataset.del);
      save(); renderPinboard();
      return;
    }
    if (e.target.closest('#pin-img-btn')) { document.getElementById('pin-file').click(); return; }
    const open = e.target.closest('[data-stored]');
    if (open) { window.api.openAttachment(open.dataset.stored); }
  });
  wrap.addEventListener('change', async (e) => {
    if (e.target.id === 'pin-file') { await addPinFiles(e.target.files); e.target.value = ''; }
  });
  wrap.addEventListener('input', (e) => {
    if (e.target.id === 'pin-input') App._pinDraft = e.target.value;
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.target.id === 'pin-input' && e.key === 'Enter') {
      e.preventDefault();
      const v = e.target.value.trim();
      if (v) {
        App.state.pinboard.push({ id: uid(), ts: Date.now(), type: 'text', text: v });
        App._pinDraft = '';
        save(); renderPinboard();
        document.getElementById('pin-input').focus();
      }
    }
  });
  // 拖拽文件到置顶区
  wrap.addEventListener('dragover', (e) => { if (!App.dragId) { e.preventDefault(); wrap.classList.add('dragover'); } });
  wrap.addEventListener('dragleave', () => wrap.classList.remove('dragover'));
  wrap.addEventListener('drop', async (e) => {
    wrap.classList.remove('dragover');
    if (App.dragId) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); await addPinFiles(e.dataTransfer.files); }
  });
}

/* ---------- Ctrl+V 粘贴截图的统一路由 ----------
   焦点在哪个输入区，截图就进哪里：
   1. 备注输入框（cmp-text）→ 当前事项时间轴（节点产物）
   2. 置顶备忘输入框（pin-input）→ 置顶区
   3. 无焦点输入：详情面板打开 → 时间轴；今日视图 → 置顶区
   其他输入框（搜索/标签/标题…）不接管；纯文本粘贴交给浏览器默认行为 */
function bindPaste() {
  document.addEventListener('paste', async (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    const files = [];
    for (const it of items) if (it.kind === 'file') { const f = it.getAsFile(); if (f) files.push(f); }
    if (!files.length) return; // 无文件（纯文本）→ 默认行为
    const ae = document.activeElement;
    const inComposer = !!ae && ae.id === 'cmp-text';
    const inPin = !!ae && ae.id === 'pin-input';
    const inTextTarget = inComposer || inPin; // 图片的候选落点是文本输入框
    if (!inTextTarget && ae && (/INPUT|TEXTAREA/.test(ae.tagName) || ae.isContentEditable)) return;
    // 混合剪贴板（文字 + 图片）落在文本框内：按普通文本粘贴
    if (inTextTarget && e.clipboardData.getData('text/plain')) return;
    const target = inPin ? 'pin' : Detail.taskId ? 'detail' : App.view === 'today' ? 'pin' : null;
    if (!target) return;
    e.preventDefault();
    if (target === 'detail') await Detail.uploadFiles(Detail.taskId, files);
    else await addPinFiles(files);
  });
}

/* ---------- 动态视图：按日聚合所有事项的事件 ---------- */
function shiftDay(day, delta) {
  const d = new Date(day + 'T00:00:00');
  d.setDate(d.getDate() + delta);
  return dstr(d);
}

function digestItems() {
  const day = App.digestDate, q = App.search.toLowerCase();
  const items = [];
  function walk(n, path) {
    const p = path.concat(n.title);
    for (const ev of n.events) {
      if (ev.type === 'today' || ev.type === 'move' || ev.hidden) continue;
      if (dstr(new Date(ev.ts)) !== day) continue;
      items.push({ ev, node: n, path: p });
    }
    n.children.forEach((c) => walk(c, p));
  }
  App.state.roots.forEach((r) => walk(r, []));
  return items.filter((it) => {
    if (!App.tlFilter[evCat(it.ev.type)]) return false;
    if (q && !(it.node.title + ' ' + (it.ev.text || '')).toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => a.ev.ts - b.ev.ts);
}

function digestRowHtml({ ev, node, path }) {
  let body;
  if (ev.type === 'note') {
    body = `<div class="ev-card"><div class="ev-note-text">${esc(ev.text)}</div></div>`;
  } else if (ev.type === 'attachment' && ev.file) {
    body = Detail.attachBodyHtml(ev);
  } else {
    body = `<div class="ev-title">${ev.text}</div>`;
  }
  const parentPath = path.slice(0, -1).map(esc).join(' <i>›</i> ');
  const hhmm = (ts) => { const d = new Date(ts); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const lane = dgColOf(ev); // 落位到哪条泳道（0..2），其余泳道此行留空
  return `<div class="ev ${evCat(ev.type)}">
    <div class="dg-cell" style="grid-column:${lane + 1}">
      <span class="ev-dot"></span>
      <div class="dg-task" data-act="open" data-id="${node.id}" title="点击打开该事项">${parentPath ? parentPath + ' <i>›</i> ' : ''}<b>${esc(node.title)}</b></div>
      ${body}
      <div class="ev-time">${hhmm(ev.ts)}</div>
    </div>
  </div>`;
}

/* 动态泳道归类：0 任务变动（新建/属性） 1 记录沉淀（备注/节点产物） 2 状态（完成/恢复/归档） */
function dgColOf(ev) {
  const c = evCat(ev.type);
  if (c === 'note' || c === 'file') return 1;
  if (c === 'status') return 2;
  return 0;
}
const DG_COLS = ['新建 / 属性', '备注 / 节点产物', '完成 / 状态变更'];

function renderDigest() {
  const box = document.getElementById('task-list');
  const today = todayStr(), yesterday = shiftDay(today, -1);
  const all = digestItems();
  const cnt = (fn) => all.filter(fn).length;
  const stats = `共 ${all.length} 条 · 备注 ${cnt((i) => i.ev.type === 'note')} · 产物 ${cnt((i) => i.ev.type === 'attachment')} · 完成 ${cnt((i) => ['complete', 'subtask-done'].includes(i.ev.type))} · 新建 ${cnt((i) => i.ev.type === 'created')}`;
  const counts = DG_COLS.map((_, i) => all.filter((it) => dgColOf(it.ev) === i).length);
  box.innerHTML = `
    <div class="dg-bar">
      <button class="dg-nav" data-dg="prev" title="前一天">‹</button>
      <input type="date" id="dg-date" value="${App.digestDate}">
      <button class="dg-nav" data-dg="next" title="后一天" ${App.digestDate >= today ? 'disabled' : ''}>›</button>
      <button class="chip ${App.digestDate === today ? 'on' : ''}" data-dg="today">今天</button>
      <button class="chip ${App.digestDate === yesterday ? 'on' : ''}" data-dg="yesterday">昨天</button>
      <span class="dg-stats">${stats}</span>
    </div>
    <div class="tl-chips dg-chips">
      ${TL_CATS.map((c) => `<button class="tl-chip ${App.tlFilter[c.key] ? 'on' : ''}" data-cat="${c.key}">${c.label}</button>`).join('')}
    </div>
    <div class="dg-heads">
      ${DG_COLS.map((label, i) => `<span>${label}<i>${counts[i]}</i></span>`).join('')}
    </div>
    <div class="timeline dg-rail">
      ${all.length ? '<div class="dg-rails"><i></i><i></i><i></i></div>' + all.map(digestRowHtml).join('')
        : '<div class="dg-empty">这一天没有动态（可切换日期，或检查上方分类开关）</div>'}
    </div>`;
}

function bindDigest() {
  const list = document.getElementById('task-list');
  list.addEventListener('click', (e) => {
    if (App.view !== 'digest') return;
    const att = e.target.closest('[data-stored]');
    if (att) { window.api.openAttachment(att.dataset.stored); return; }
    const chip = e.target.closest('.tl-chip[data-cat]');
    if (chip) { const k = chip.dataset.cat; App.tlFilter[k] = !App.tlFilter[k]; renderDigest(); renderSidebar(); return; }
    const nav = e.target.closest('[data-dg]');
    if (nav) {
      const a = nav.dataset.dg, today = todayStr();
      if (a === 'prev') App.digestDate = shiftDay(App.digestDate, -1);
      else if (a === 'next') { const n = shiftDay(App.digestDate, 1); if (n <= today) App.digestDate = n; }
      else if (a === 'today') App.digestDate = today;
      else if (a === 'yesterday') App.digestDate = shiftDay(today, -1);
      renderDigest(); renderSidebar();
      return;
    }
    const open = e.target.closest('[data-act="open"]');
    if (open) { App.selectedId = open.dataset.id; Detail.render(getTask(open.dataset.id)); }
  });
  list.addEventListener('change', (e) => {
    if (e.target.id === 'dg-date' && App.view === 'digest') {
      App.digestDate = e.target.value || todayStr();
      renderDigest(); renderSidebar();
    }
  });
}

/* ---------- 拖拽 ---------- */
function clearDropHint() {
  document.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach((el) =>
    el.classList.remove('drop-before', 'drop-after', 'drop-into'));
}
function bindDnd() {
  const list = document.getElementById('task-list');
  list.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.task'); if (!row || row.classList.contains('addchild-row')) return;
    App.dragId = row.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', App.dragId);
  });
  list.addEventListener('dragover', (e) => {
    e.preventDefault();
    clearDropHint();
    App.dropTarget = null;
    if (!App.dragId) return;
    const row = e.target.closest('.task');
    if (!row || row.classList.contains('addchild-row') || row.dataset.id === App.dragId) return;
    const dE = App.index.get(App.dragId), tE = App.index.get(row.dataset.id);
    if (!dE || !tE || isDescendant(App.dragId, row.dataset.id)) return;
    const d = depthOf(dE.node), h = row.offsetHeight;
    const rel = (e.clientY - row.getBoundingClientRect().top) / h;
    let mode = rel < 0.3 ? 'before' : rel > 0.7 ? 'after' : 'into';
    if (mode === 'into' && tE.level + d > 3) mode = rel < 0.5 ? 'before' : 'after';
    if (mode !== 'into' && tE.level + d - 1 > 3) return; // 整棵子树放不下
    row.classList.add('drop-' + mode);
    App.dropTarget = { id: row.dataset.id, mode }; // 状态存这里，不依赖 DOM 属性
    e.dataTransfer.dropEffect = 'move';
  });
  list.addEventListener('drop', (e) => {
    e.preventDefault();
    const target = App.dropTarget;
    App.dropTarget = null;
    clearDropHint();
    if (!App.dragId) return;
    if (target) {
      const ok = moveNode(App.dragId, target.id, target.mode);
      if (!ok) toast('无法移动到该位置（超过 3 层）');
    } else if (!e.target.closest('.task')) { // 空白处 → 移至顶层末尾
      const n = detach(App.dragId);
      if (n) {
        n.parentId = null;
        App.state.roots.push(n);
        buildIndex(); save(); refresh(); Detail.render(n);
      }
    }
    App.dragId = null;
  });
  list.addEventListener('dragend', () => { App.dragId = null; App.dropTarget = null; clearDropHint(); });
}

/* ---------- 初始化 ---------- */
function bindEvents() {
  document.getElementById('nav').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item'); if (!btn) return;
    App.view = btn.dataset.view;
    if (Detail.taskId) Detail.close(); // 切换视图时收起详情面板
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('view-title').textContent =
      { today: '今日', active: '进行中', archived: '已归档', digest: '动态' }[App.view];
    document.getElementById('fab-wrap').classList.toggle('hidden',
      App.view === 'archived' || App.view === 'digest');
    document.getElementById('fab-panel').classList.add('hidden');
    const isDigest = App.view === 'digest';
    document.getElementById('filter-priority').classList.toggle('hidden', isDigest);
    document.getElementById('filter-highlight').classList.toggle('hidden', isDigest);
    refresh();
  });

  document.getElementById('task-list').addEventListener('click', (e) => {
    const tagBtn = e.target.closest('[data-atag]'); // 归档视图标签筛选
    if (tagBtn) { App.archTag = tagBtn.dataset.atag || null; renderList(); return; }
    const grp = e.target.closest('[data-grp]'); // 归档分组头：折叠/展开
    if (grp) {
      const set = App.collapsed.archived;
      set.has(grp.dataset.grp) ? set.delete(grp.dataset.grp) : set.add(grp.dataset.grp);
      renderList();
      return;
    }
    const row = e.target.closest('.task');
    if (!row || !row.dataset.id) return;
    const el = e.target.closest('[data-act]');
    if (!el) { // 点在行内空白处 → 同样打开详情
      App.selectedId = row.dataset.id;
      renderList();
      Detail.render(getTask(row.dataset.id));
      return;
    }
    const { act, id } = el.dataset;
    if (act === 'tick') toggleComplete(id);
    else if (act === 'archive') setArchive(id, true);
    else if (act === 'restore') setArchive(id, false);
    else if (act === 'fold') {
      const set = App.collapsed[App.view];
      set.has(id) ? set.delete(id) : set.add(id);
      renderList();
    } else if (act === 'addchild') {
      App.collapsed[App.view].delete(id);
      App.addingChild = id;
      renderList();
    } else if (act === 'open') {
      App.selectedId = id;
      renderList();
      Detail.render(getTask(id));
    }
  });

  // 分项快速输入（Enter 创建并收起 / Esc 取消 / 失焦提交）
  document.getElementById('task-list').addEventListener('keydown', (e) => {
    if (e.target.id !== 'child-input') return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const parentId = e.target.dataset.parent;
      const v = e.target.value.trim();
      App.addingChild = null; // 先收起输入行，杜绝重渲染触发的 focusout 重复创建
      if (v) createChild(parentId, v); // 内部会 refresh（无输入行）
    } else if (e.key === 'Escape') { App.addingChild = null; renderList(); }
  });
  document.getElementById('task-list').addEventListener('focusout', (e) => {
    if (e.target.id !== 'child-input' || !e.target.isConnected || !App.addingChild) return;
    const v = e.target.value.trim();
    const parentId = e.target.dataset.parent;
    App.addingChild = null;
    if (v) createChild(parentId, v);
    renderList();
  });

  document.getElementById('search').addEventListener('input', (e) => { App.search = e.target.value.trim(); refresh(); });
  document.getElementById('filter-priority').addEventListener('change', (e) => { App.pFilter = e.target.value; refresh(); });
  document.getElementById('filter-highlight').addEventListener('click', (e) => {
    App.hlOnly = !App.hlOnly;
    e.currentTarget.classList.toggle('on', App.hlOnly);
    renderList();
  });

  // 右下角悬浮按钮：展开/收起新事项输入
  const fabPanel = document.getElementById('fab-panel');
  const qaTitle = document.getElementById('qa-title');
  const closeFab = () => fabPanel.classList.add('hidden');
  const qaAdd = () => {
    const title = qaTitle.value.trim();
    if (!title) { qaTitle.focus(); return; }
    createTask(title, document.getElementById('qa-priority').value, document.getElementById('qa-due').value);
    qaTitle.value = ''; document.getElementById('qa-due').value = '';
    closeFab();
    toast('已添加');
  };
  document.getElementById('fab').addEventListener('click', (e) => {
    e.stopPropagation();
    const nowHidden = fabPanel.classList.toggle('hidden');
    if (!nowHidden) qaTitle.focus();
  });
  document.getElementById('qa-btn').addEventListener('click', qaAdd);
  qaTitle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); qaAdd(); }
    else if (e.key === 'Escape') closeFab();
  });
  document.addEventListener('click', (e) => {
    if (!fabPanel.classList.contains('hidden') && !e.target.closest('#fab-wrap')) closeFab();
  });
}

/* ---------- 旧数据迁移 v1(tasks+subtasks) -> v2(树) ---------- */
function migrateV1(data) {
  const roots = (data.tasks || []).map((t) => {
    const node = {
      id: t.id, title: t.title, note: t.note || '', priority: t.priority ?? 1,
      status: t.status || 'active', completed: !!t.completed, completedAt: t.completedAt || null,
      archivedAt: t.archivedAt || null, highlight: !!t.highlight, dueDate: t.dueDate || '',
      parentId: null, createdAt: t.createdAt || Date.now(), updatedAt: t.updatedAt || Date.now(),
      children: [], events: t.events || [],
    };
    for (const s of t.subtasks || []) {
      node.children.push({
        id: s.id, title: s.title, note: '', priority: t.priority ?? 1, status: 'active',
        completed: !!s.done, completedAt: s.doneAt || null, archivedAt: null, highlight: false,
        dueDate: '', parentId: t.id, createdAt: t.createdAt || Date.now(),
        updatedAt: s.doneAt || t.updatedAt || Date.now(), children: [],
        events: [{ id: uid(), ts: t.createdAt || Date.now(), type: 'created', text: '分项（自旧版迁移）', file: null },
                 ...(s.done ? [{ id: uid(), ts: s.doneAt || Date.now(), type: 'complete', text: '完成（迁移自旧记录）', file: null }] : [])],
      });
    }
    return node;
  });
  return { v: 2, roots };
}

/* 旧版备注字段 → 时间轴备注节点；旧版“更新备注”占位事件改类型 */
function migrateLegacyNotes(roots) {
  function walk(n) {
    n.children = n.children || [];
    for (const ev of n.events) {
      if (ev.type === 'note' && ev.text === '更新备注') { ev.type = 'update'; ev.text = '更新了备注（旧版记录）'; }
    }
    if (n.note) {
      n.events.push({ id: uid(), ts: n.updatedAt || Date.now(), type: 'note', text: n.note, file: null });
      n.note = '';
    }
    n.children.forEach(walk);
  }
  roots.forEach(walk);
}

window.addEventListener('load', async () => {
  const data = await window.api.loadData();
  App.state = (data && Array.isArray(data.roots)) ? data : migrateV1(data || {});
  if (!Array.isArray(App.state.pinboard)) App.state.pinboard = [];
  (function normTags(list) { for (const n of list) { if (!Array.isArray(n.tags)) n.tags = []; normTags(n.children); } })(App.state.roots);
  if (!App.state.settings || typeof App.state.settings !== 'object') App.state.settings = {};
  if (!Array.isArray(App.state.settings.themes)) App.state.settings.themes = [];
  if (!Theme.byId(App.state.settings.theme)) App.state.settings.theme = 'light';
  migrateLegacyNotes(App.state.roots);
  (function stripMoveEvents(list) { // 调整顺序不再记入时间轴，顺带清掉历史遗留
    for (const n of list) {
      n.events = (n.events || []).filter((ev) => ev.type !== 'move');
      stripMoveEvents(n.children || []);
    }
  })(App.state.roots);
  if (!App.digestDate) App.digestDate = todayStr();
  buildIndex();
  Theme.applyById(App.state.settings.theme); Theme.init();
  bindEvents(); bindDnd(); bindContextMenu(); bindDigest(); bindPinboard(); bindPaste(); refresh();
});
