/* ============ 事项追踪 - 树形列表 / 状态 / 拖拽 ============ */
'use strict';

const App = {
  state: { v: 2, roots: [] },   // roots: 树形节点数组（每层 children 再嵌套，最深 3 层）
  index: new Map(),             // id -> {node, parent, level}
  view: 'today',
  selectedId: null,
  search: '', pFilter: '', hlOnly: false,
  collapsed: { today: new Set(), active: new Set(), archived: new Set() }, // 各视图折叠互相独立
  addingChild: null,            // 正在为其创建分项的节点 id
  dragId: null,
  tlFilter: { sub: true, status: true, file: true, attr: true, struct: true, note: true },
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
    addEvent(node, 'move', `移至「${esc(tE.node.title)}」之下`);
  } else {
    node.parentId = tE.parent ? tE.parent.id : null;
    arr = siblingArr(tE.parent);
    idx = arr.findIndex((x) => x.id === targetId);
    if (idx < 0) return false;
    if (mode === 'after') idx++;
    addEvent(node, 'move', `调整顺序（${tE.parent ? `「${esc(tE.parent.title)}」内` : '顶层'}）`);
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
    children: [], events: [],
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
  if (arch) { t.status = 'archived'; t.archivedAt = Date.now(); addEvent(t, 'archive', `归档${countDesc(t) ? '（含分项）' : ''}`); }
  else { t.status = 'active'; t.archivedAt = null; addEvent(t, 'restore', '从归档恢复'); }
  save(); refresh(); Detail.render(t);
  toast(arch ? '已归档' : '已恢复进行中');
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
  if (n.completed) { toast('已完成的事项不会显示在今日视图'); return; }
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
/* 属于今日集合：进行中、未完成、自身及祖先均未“今日不做” */
function inTodaySet(n) {
  return n.status === 'active' && !n.completed && !n.todaySkip && !App._todayAncSkip.get(n.id);
}
/* 是否渲染：自身或子孙在今日集合（已完成父项作为上下文展示） */
function todayShow(n) { return inTodaySet(n) || n.children.some(todayShow); }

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
    return noFilter() ? out : out.filter(nodeMatches);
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
  if (level < 3) acts.push(`<button class="t-ico" data-act="addchild" data-id="${n.id}" title="添加分项">＋</button>`);
  acts.push(App.view === 'archived'
    ? `<button class="t-ico" data-act="restore" data-id="${n.id}" title="移出归档">↩</button>`
    : `<button class="t-ico" data-act="archive" data-id="${n.id}" title="归档">▤</button>`);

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

function renderList() {
  const box = document.getElementById('task-list');
  const roots = visibleRoots();
  if (!roots.length) {
    box.innerHTML = `<div class="empty-hint">${
      App.view === 'archived' ? '还没有归档的事项'
      : App.view === 'today' ? '今日暂无待办 — 所有未完成事项都会显示在这里，也可在「进行中」右键加入'
      : (noFilter() ? '暂无事项，用上方输入框添加一个吧' : '没有符合筛选条件的事项')}</div>`;
    return;
  }
  let html = '';
  const groups = App.view === 'today'
    ? [['今日相关', roots]]
    : App.view === 'archived' ? [['已归档', roots]] : [['进行中', roots]];
  for (const [name, list] of groups) {
    html += `<div class="group-title">${esc(name)} · ${list.length}</div>`;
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
  const todayN = act.filter(inTodaySet).length;
  const roots = App.state.roots.filter((r) => r.status === 'active').length;
  document.getElementById('count-today').textContent = todayN;
  document.getElementById('count-active').textContent = roots;
  document.getElementById('count-archived').textContent = all.filter((n) => n.status === 'archived').length;
  document.getElementById('stats').innerHTML =
    `今日待办 <b>${todayN}</b> 项<br>逾期 <b>${overdue}</b> 项<br>进行中主项 <b>${roots}</b> · 分项 <b>${act.length - roots}</b>`;
}
function refresh() { computeTodayFlags(); renderList(); renderSidebar(); }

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
        addEvent(n, 'move', '移至顶层');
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
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('view-title').textContent =
      { today: '今日', active: '进行中', archived: '已归档' }[App.view];
    document.getElementById('quickadd').classList.toggle('hidden', App.view === 'archived');
    refresh();
  });

  document.getElementById('task-list').addEventListener('click', (e) => {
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

  document.getElementById('search').addEventListener('input', (e) => { App.search = e.target.value.trim(); renderList(); });
  document.getElementById('filter-priority').addEventListener('change', (e) => { App.pFilter = e.target.value; renderList(); });
  document.getElementById('filter-highlight').addEventListener('click', (e) => {
    App.hlOnly = !App.hlOnly;
    e.currentTarget.classList.toggle('on', App.hlOnly);
    renderList();
  });

  const qaTitle = document.getElementById('qa-title');
  const qaAdd = () => {
    const title = qaTitle.value.trim();
    if (!title) return;
    createTask(title, document.getElementById('qa-priority').value, document.getElementById('qa-due').value);
    qaTitle.value = ''; document.getElementById('qa-due').value = '';
    toast('已添加');
  };
  document.getElementById('qa-btn').addEventListener('click', qaAdd);
  qaTitle.addEventListener('keydown', (e) => { if (e.key === 'Enter') qaAdd(); });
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
  migrateLegacyNotes(App.state.roots);
  buildIndex();
  bindEvents(); bindDnd(); bindContextMenu(); refresh();
});
