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
  _ccLLM: null,                // 自动检测到的 CC-Switch / Claude Code 模型配置
  sums: {},                    // 当日总结缓存 {'YYYY-MM-DD': 正文}，持久化为 summaries\YYYY-MM-DD.md
  _sumState: null,             // 当日总结生成状态 {day, status: loading|noconf|error, msg}
  _sumTried: new Set(),        // 已自动尝试过生成的日期（防失败重试风暴）
  _sumFold: false,             // 总结悬浮框是否收起
  _sumEdit: null,              // 正在手动编辑总结的日期（null = 非编辑态）
  _todayMark: null,            // 跨天检测
  tagFilter: { today: null, active: null, archived: null }, // 各视图的标签筛选（null = 全部；与折叠状态一样互相独立、仅内存不落盘）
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
  App._saveTimer = setTimeout(() => { App._saveTimer = null; window.api.saveData(App.state); }, 250);
}
// 卸载/刷新前把还挂在防抖上的改动立刻落盘（尽力而为的兜底）
window.addEventListener('beforeunload', () => {
  if (App._saveTimer) { clearTimeout(App._saveTimer); App._saveTimer = null; window.api.saveData(App.state); }
});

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
    status: 'active', completed: false, completedAt: null, aborted: false, abortedAt: null, archivedAt: null,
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
  if (t.completed) { t.aborted = false; t.abortedAt = null; } // 完成与放弃互斥
  addEvent(t, t.completed ? 'complete' : 'reopen', t.completed ? '标记完成' : '恢复进行中');
  save(); refresh(); Detail.render(t);
}

/* 放弃：未完成但综合考虑后无需再做，留痕可恢复（与完成互斥） */
function toggleAbort(id) {
  const t = getTask(id); if (!t) return;
  t.aborted = !t.aborted;
  t.abortedAt = t.aborted ? Date.now() : null;
  if (t.aborted) { t.completed = false; t.completedAt = null; }
  addEvent(t, t.aborted ? 'abort' : 'reopen', t.aborted ? '标记放弃（无需完成）' : '恢复进行中');
  save(); refresh(); Detail.render(t);
  toast(t.aborted ? '已标记放弃（留痕，可随时恢复）' : '已恢复进行中');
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
  // 整棵子树时间轴里引用的附件文件一并清理（storedName 全局唯一，无他处引用）
  const files = [];
  (function collect(n) {
    (n.events || []).forEach((ev) => { if (ev.file && ev.file.storedName) files.push(ev.file.storedName); });
    (n.children || []).forEach(collect);
  })(e.node);
  const arr = siblingArr(e.parent);
  const i = arr.findIndex((x) => x.id === id);
  // 删除分项在父项时间轴留痕（子树自身的记录随节点移除，父项是唯一记录点）；顶层主项无父项，整树移除
  if (e.parent) {
    const desc = countDesc(e.node);
    addEvent(e.parent, 'subtask-del', `删除分项：${esc(e.node.title)}${desc ? `（含 ${desc} 个子分项）` : ''}`);
  }
  if (i >= 0) arr.splice(i, 1);
  files.forEach((f) => window.api.deleteAttachment(f));
  if (App.selectedId === id) { App.selectedId = null; Detail.close(); renderList(); }
  buildIndex(); save(); refresh(); toast('已删除');
}

/* ---------- 今日视图：移出 / 加入 ---------- */
/* todaySkip 记"移出当日"的日期串（YYYY-MM-DD）：仅当天生效，隔天自动回到今日视图；
   旧数据的 true/false 布尔值与任何日期串都不相等，自然视为"非今日移出"，无需迁移 */
function todaySkip(id) {
  const n = getTask(id); if (!n) return;
  n.todaySkip = todayStr();
  save(); refresh();
  toast('已移出今日视图（仅今天，明天自动回来），也可在「进行中」右键重新加入');
}

function todayAdd(id) {
  const n = getTask(id); if (!n) return;
  if (n.completed && !doneToday(n)) { toast('已完成的事项不会显示在今日视图'); return; }
  if (n.aborted && !abortedToday(n)) { toast('已放弃的事项不会显示在今日视图'); return; }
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
    const s = ancSkip || n.todaySkip === todayStr();
    App._todayAncSkip.set(n.id, s);
    for (const c of n.children) walk(c, s);
  }
  for (const r of App.state.roots) walk(r, false);
}
/* 当日完成/当日放弃：今天标记的仍保留在今日视图（划线），隔天自动不再显示 */
function doneToday(n) {
  return n.status === 'active' && n.completed && !!n.completedAt
    && dstr(new Date(n.completedAt)) === todayStr();
}
function abortedToday(n) {
  return n.status === 'active' && n.aborted && !!n.abortedAt
    && dstr(new Date(n.abortedAt)) === todayStr();
}
/* 属于今日集合：进行中、未完成未放弃（或当日完成/当日放弃）、自身及祖先今天均未“今日不做” */
function inTodaySet(n) {
  return n.status === 'active' && n.todaySkip !== todayStr() && !App._todayAncSkip.get(n.id)
    && ((!n.completed && !n.aborted) || doneToday(n) || abortedToday(n));
}
/* 是否渲染：自身或子孙在今日集合（已完成父项作为上下文展示） */
function todayShow(n) { return inTodaySet(n) || n.children.some(todayShow); }
/* 自身或子孙含指定标签 */
function subtreeHasTag(n, tag) {
  return (n.tags || []).includes(tag) || n.children.some((c) => subtreeHasTag(c, tag));
}
/* 当前视图生效中的标签筛选（动态视图无标签筛选，恒为 null） */
const viewTag = () => App.tagFilter[App.view] || null;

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
    const base = App.tagFilter.archived ? out.filter((n) => subtreeHasTag(n, App.tagFilter.archived)) : out;
    return noFilter() ? base : base.filter(nodeMatches);
  }
  const tag = viewTag(); // 标签筛选与搜索/优先级/高亮可叠加（今日视图再叠加今日集合）
  return App.state.roots.filter((r) => {
    if (r.status !== 'active') return false;
    if (tag && !subtreeHasTag(r, tag)) return false;
    if (App.view === 'today') return todayShow(r) && (noFilter() || subtreeHasMatch(r));
    return noFilter() || subtreeHasMatch(r);
  });
}

/* ---------- 列表渲染 ---------- */
function dueBadge(n) {
  if (!n.dueDate) return '';
  const today = todayStr();
  // 已完成：按完成日对照截止日，显示提前/按期/逾期完成（不再随时间增长"逾期 x 天"）
  if (n.completed) {
    let doneAt = n.completedAt;
    if (!doneAt) { // 旧数据无 completedAt：退回时间轴里最后一次"标记完成"
      for (let i = n.events.length - 1; i >= 0; i--) if (n.events[i].type === 'complete') { doneAt = n.events[i].ts; break; }
    }
    if (doneAt) {
      const diff = Math.round((new Date(n.dueDate) - new Date(dstr(new Date(doneAt)))) / 864e5);
      if (diff > 0) return `<span class="t-due future">已提前 ${diff} 天完成</span>`;
      if (diff === 0) return `<span class="t-due future">已按期完成</span>`;
      return `<span class="t-due over">逾期 ${-diff} 天完成</span>`;
    }
  }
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
  <div class="task p${n.priority} lvl${level} ${n.completed ? 'done' : ''} ${n.aborted ? 'aborted' : ''} ${n.highlight ? 'hl' : ''} ${App.selectedId === n.id ? 'sel' : ''}"
       data-id="${n.id}" draggable="true" style="--ind:${(level - 1) * 22}px">
    ${kids.length ? `<button class="caret ${collapsed ? '' : 'open'}" data-act="fold" data-id="${n.id}">▸</button>` : '<span class="caret none"></span>'}
    <button class="tick ${n.completed ? 'ok' : ''} ${n.aborted ? 'abort' : ''}" data-act="tick" data-id="${n.id}" title="${n.aborted ? '已放弃 · 点击标记完成' : '完成/恢复'}">${n.completed ? '✓' : (n.aborted ? '⊘' : '')}</button>
    <div class="t-main" data-act="open" data-id="${n.id}">
      <div class="t-title"><span class="t-title-text">${esc(n.title)}</span>${(n.tags || []).length ? `<span class="t-tags" title="${esc(n.tags.join('、'))}">${n.tags.map((t) => `<i>${esc(t)}</i>`).join('')}</span>` : ''}</div>
      <div class="t-meta">${sub}${prog}${dueBadge(n)}
        ${hasNote ? '<span title="有备注">🗎</span>' : ''}
        ${atts ? `<span title="节点产物 ${atts} 个">📎 ${atts}</span>` : ''}
        <span>${n.status === 'archived' ? `归档于 ${fmtTs(n.archivedAt)}` : n.aborted ? `⊘ 放弃于 ${fmtTs(n.abortedAt)}` : `更新于 ${fmtTs(n.updatedAt)}`}</span>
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

/* 标签筛选栏（今日 / 进行中 / 归档三视图通用）：
   统计当前视图全部主项（顶层粒度，分项的标签归入其主项）；
   计数不受搜索/优先级/高亮/标签筛选影响，保持稳定（与归档视图原行为一致） */
function viewTagNodes() {
  if (App.view === 'archived') {
    const out = [];
    (function walk(list) { for (const n of list) { if (n.status === 'archived') out.push(n); else walk(n.children); } })(App.state.roots);
    return out;
  }
  const roots = App.state.roots.filter((r) => r.status === 'active');
  return App.view === 'today' ? roots.filter(todayShow) : roots;
}
/* mode: 'bar' = 归档独立标签栏（带「🏷 标签」字样与「全部」按钮）；
   'inline' = 今日/进行中并入分组标题行（与「今日相关/进行中 · N」同行，无标签字样） */
function tagBarHtml(mode) {
  if (!(App.view in App.tagFilter)) return ''; // 动态视图无标签筛选栏
  const nodes = viewTagNodes();
  const names = new Set();
  const collect = (n) => { for (const t of n.tags || []) names.add(t); n.children.forEach(collect); };
  nodes.forEach(collect); // 分项打的标签也收入（与筛选的子树口径一致）
  if (!names.size) return '';
  const cur = viewTag();
  const entries = [...names].map((t) => [t, nodes.filter((n) => subtreeHasTag(n, t)).length])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
  const chips = entries.map(([t, c]) =>
    `<button class="atag ${cur === t ? 'on' : ''}" data-atag="${esc(t)}">${esc(t)}<i>${c}</i></button>`).join('');
  if (mode === 'inline') return chips; // 点已选中的标签即取消，无需「全部」
  return `<div class="atag-bar"><span class="atag-label">🏷 标签</span><button class="atag ${cur ? '' : 'on'}" data-atag="">全部</button>${chips}</div>`;
}

function renderList() {
  const box = document.getElementById('task-list');
  const roots = visibleRoots();
  const tag = viewTag();
  const tagBar = App.view === 'archived' ? tagBarHtml('bar') : '';
  const inlineTags = (App.view === 'today' || App.view === 'active') ? tagBarHtml('inline') : '';
  if (!roots.length) {
    box.innerHTML = tagBar
      + (inlineTags ? `<div class="group-title atag-inline">${inlineTags}</div>` : '') // 保留取消筛选的入口
      + `<div class="empty-hint">${
      App.view === 'archived' ? (noFilter() && !tag ? '还没有归档的事项' : '没有符合筛选条件的归档事项')
      : App.view === 'today' ? (noFilter() && !tag ? '今日暂无待办 — 所有未完成事项都会显示在这里，也可在「进行中」右键加入' : '没有符合筛选条件的今日事项')
      : (noFilter() && !tag ? '暂无事项，用上方输入框添加一个吧' : '没有符合筛选条件的事项')}</div>`;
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
      html += `<div class="group-title atag-inline"><span>${esc(name)} · ${list.length}</span>${inlineTags}</div>`;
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
  const overdue = act.filter((n) => n.dueDate && n.dueDate < today && !n.completed && !n.aborted).length;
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
let _sumSyncKey = '';
function refresh() {
  computeTodayFlags();
  if (App.view === 'digest') {
    renderDigest();
    const k = App.view + '|' + App.digestDate; // 进入动态视图或换日期时，以磁盘文件为准重读总结
    if (k !== _sumSyncKey) { _sumSyncKey = k; syncSums(); }
  }
  else { renderList(); document.getElementById('dg-sum-wrap').classList.add('hidden'); }
  renderPinboard();
  renderSidebar();
}

/* 从磁盘重读全部总结（summaries\*.md）：外部删除/编辑文件后，回到应用即生效 */
async function syncSums() {
  const fresh = await window.api.summaryList().catch(() => null);
  if (!fresh) return;
  const day = App.digestDate;
  const changed = App.sums[day] !== fresh[day];
  App.sums = fresh;
  if (changed && App.view === 'digest') renderDigest(); // 仅当日内容有变化才重绘，避免多余刷新
}

/* ---------- 置顶区（仅今日视图）：文字便签 / 粘贴图片 ---------- */
/* 便签时间戳：今天 → HH:MM；往年 → YYYY年M月D日；今年非今天 → M月D日 */
function pinTime(ts) {
  const d = new Date(ts), n = new Date();
  if (d.toDateString() === n.toDateString()) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  const md = (d.getMonth() + 1) + '月' + d.getDate() + '日';
  return d.getFullYear() === n.getFullYear() ? md : d.getFullYear() + '年' + md;
}
function pinHtml(p) {
  if (p.type === 'image' && p.file) {
    const sz = ['l', 'm', 's'].includes(p.size) ? p.size : 'l'; // 默认大＝满列宽（与文字便签等宽）
    return `<div class="pin img${sz === 'l' ? '' : ' ' + sz}" data-pid="${p.id}">
      <img src="${window.api.attachURL(p.file.storedName)}" data-stored="${esc(p.file.storedName)}" draggable="false"
        title="${esc(p.file.name)} · 点击打开 · 悬停可选尺寸">
      <span class="pin-isz" title="图片尺寸">${['l', 'm', 's'].map((k) =>
        `<button type="button" class="isz${k === sz ? ' on' : ''}" data-isz="${k}" data-pid="${p.id}">${{ l: '大', m: '中', s: '小' }[k]}</button>`).join('')}</span>
      <button type="button" class="pin-drag" data-pid="${p.id}" title="拖动调整位置">⠿</button>
      <button class="pin-del" data-del="${p.id}" title="删除">✕</button>
    </div>`;
  }
  if (p.type === 'file' && p.file) {
    return `<div class="pin file" data-pid="${p.id}" data-stored="${esc(p.file.storedName)}" title="点击打开：${esc(p.file.name)}">📄 ${esc(p.file.name)}
      <button type="button" class="pin-drag" data-pid="${p.id}" title="拖动调整位置">⠿</button>
      <button class="pin-del" data-del="${p.id}" title="删除">✕</button>
    </div>`;
  }
  const c = Math.max(0, Math.min(5, p.color | 0)); // 便签纸色（5=默认灰）
  return `<div class="pin text c${c}" data-pid="${p.id}">
    <div class="pin-text" title="双击编辑">${esc(p.text)}</div>
    <div class="pin-foot">
      <span class="pin-pal" title="换个颜色">${[5, 0, 1, 2, 3, 4].map((i) =>
        `<button type="button" class="pdot p${i}${i === c ? ' on' : ''}" data-pcolor="${i}" data-pid="${p.id}" title="换这个颜色"></button>`).join('')}</span>
      <span class="pin-meta" title="内容最后更新时间">${pinTime(p.ts)}</span>
    </div>
    <button type="button" class="pin-drag" data-pid="${p.id}" title="拖动调整位置">⠿</button>
    <button class="pin-del" data-del="${p.id}" title="删除">✕</button>
  </div>`;
}

// 便签输入框随内容自动长高（textarea：快速记录 / 双击就地编辑共用）；超过上限后在框内滚动
function pinAutoGrow(el) {
  if (!el) return;
  const ph = el.placeholder; // 空框时 placeholder 换行也会计入 scrollHeight，测量时先摘掉
  if (ph) el.placeholder = '';
  el.style.height = 'auto';
  const h = Math.min(el.scrollHeight, 160); // 上限约 7 行，再长框内滚动
  if (ph) el.placeholder = ph;
  el.style.height = h + 'px';
}

function renderPinboard() {
  const wrap = document.getElementById('pinboard');
  wrap.classList.toggle('hidden', App.view !== 'today');
  if (App.view !== 'today') return;
  const prev = document.getElementById('pin-input');
  const draft = App._pinDraft || '';
  const hadFocus = prev && document.activeElement === prev;
  const pins = App.state.pinboard || [];
  // 输入框＝瀑布流第一张卡（Keep/Things 式“在哪输入就在哪落地”）：敲回车后新便签正好占住此位
  const inputCard = App._pinOpen ? `
    <div class="pin-input-wrap" title="回车保存 · Shift+Enter 换行 · Esc 收起 · Ctrl+V 可粘贴截图">
      <span class="pin-input-ico">✎</span>
      <textarea id="pin-input" rows="1" placeholder="记一条备忘 · 回车保存">${esc(draft)}</textarea>
    </div>` : '';
  wrap.innerHTML = `
    <div class="pin-head">
      <span class="pin-title">📌 置顶备忘</span>
      ${pins.length ? `<span class="pin-count">${pins.length}</span>` : ''}
      <button class="pin-add${draft ? ' draft' : ''}" id="pin-add-btn"
        title="记一条文字便签（新便签沿用上次使用的颜色）">${draft ? '✎ 继续写草稿' : '＋ 备忘'}</button>
      <button class="pin-add" id="pin-img-btn" title="选择图片（也可直接 Ctrl+V 粘贴或拖拽到此处）">＋ 图片</button>
    </div>
    ${(pins.length || App._pinOpen) ? `<div class="pin-list">${inputCard}${pins.map(pinHtml).join('')}</div>` : ''}
    <input type="file" id="pin-file" multiple class="hidden">`;
  const inp = document.getElementById('pin-input');
  if (inp) {
    pinAutoGrow(inp); // 回填草稿时也按内容撑高
    if (hadFocus) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }
  layoutPinCols();
}

// Keep/Pinterest 式定宽列：列宽恒为 240px，列数按容器宽度离散取整，左对齐。
// 多列布局默认会把剩余宽度平摊到各列（拉伸窗口时卡片忽宽忽窄），这里把列表宽度
// 钉在列数的整数倍上，使卡片宽度与窗口宽度无关；左对齐让左缘恒定，
// 拉伸时新列只从右侧生长，不发生整墙平移（居中则每次变列都平移约半列宽）。
const PIN_COL_W = 240, PIN_COL_GAP = 12;
function layoutPinCols() {
  const wrap = document.getElementById('pinboard');
  const list = wrap && wrap.querySelector('.pin-list');
  if (!list) return;
  const avail = wrap.clientWidth - 28; // 左右 padding 各 14
  const n = Math.max(1, Math.floor((avail + PIN_COL_GAP) / (PIN_COL_W + PIN_COL_GAP)));
  let w = n * PIN_COL_W + (n - 1) * PIN_COL_GAP;
  if (w > avail) w = avail; // 极窄兜底：单列拉伸填满（minWidth 980 下通常不触发）
  list.style.width = w + 'px';
}

async function addPinFiles(files) {
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer();
      const meta = await window.api.saveAttachment(f.name || '剪贴板图片.png', f.type || 'application/octet-stream', buf);
      App.state.pinboard.unshift({ // 新便签排最前（左上角）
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
  // 窗口/侧栏宽度变化 → 重新计算列数（定宽列 + 居中）。wrap 本身不重建，观察者长期有效
  new ResizeObserver(layoutPinCols).observe(wrap);

  wrap.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const pin = App.state.pinboard.find((x) => x.id === del.dataset.del);
      if (pin && pin.file) window.api.deleteAttachment(pin.file.storedName); // 附件文件一并删除（storedName 唯一，无他处引用）
      App.state.pinboard = App.state.pinboard.filter((p) => p.id !== del.dataset.del);
      save(); renderPinboard();
      return;
    }
    const dot = e.target.closest('[data-pcolor]');
    if (dot) { // 换便签纸色（并记住，供新便签沿用）
      const p = App.state.pinboard.find((x) => x.id === dot.dataset.pid);
      if (p) { p.color = Number(dot.dataset.pcolor); App._pinColor = p.color; save(); renderPinboard(); }
      return;
    }
    if (e.target.closest('#pin-add-btn')) { App._pinOpen = true; renderPinboard(); const i = document.getElementById('pin-input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); i.scrollIntoView({ block: 'nearest' }); } return; } // renderPinboard 内已按草稿撑高
    if (e.target.closest('#pin-img-btn')) { document.getElementById('pin-file').click(); return; }
    const isz = e.target.closest('[data-isz]');
    if (isz) { // 图片三档尺寸（大＝满列宽）
      const p = App.state.pinboard.find((x) => x.id === isz.dataset.pid);
      if (p) { p.size = isz.dataset.isz; save(); renderPinboard(); }
      return;
    }
    const open = e.target.closest('[data-stored]');
    if (open) { window.api.openAttachment(open.dataset.stored); }
  });
  wrap.addEventListener('change', async (e) => {
    if (e.target.id === 'pin-file') { await addPinFiles(e.target.files); e.target.value = ''; }
  });
  wrap.addEventListener('input', (e) => {
    if (e.target.id === 'pin-input') { App._pinDraft = e.target.value; pinAutoGrow(e.target); }
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.target.id !== 'pin-input') return;
    // Shift+Enter 换行（多行便签）；输入法选词回车（isComposing）不误触发保存
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      const v = e.target.value.trim();
      if (v) {
        App.state.pinboard.unshift({ id: uid(), ts: Date.now(), type: 'text', text: v, color: App._pinColor == null ? 5 : App._pinColor }); // 新便签排最前（左上角），默认灰
        App._pinDraft = '';
        App._pinOpen = false; // 提交后收起，保持置顶区 footprint 最小
        e.target.value = '';
        save(); renderPinboard();
      }
    } else if (e.key === 'Escape') { // 收起但保留草稿，标题行显示「继续写草稿」
      e.preventDefault();
      App._pinDraft = e.target.value;
      App._pinOpen = false;
      renderPinboard();
    }
  });
  // 双击文字便签就地编辑：回车/失焦保存并刷新时间戳（＝内容最后更新时间），Esc 取消
  // textarea 按原内容自动撑高，多行便签不会塌成单行；Shift+Enter 换行
  wrap.addEventListener('dblclick', (e) => {
    const txt = e.target.closest('.pin-text');
    if (!txt) return;
    e.preventDefault();
    const card = txt.closest('.pin');
    const p = App.state.pinboard.find((x) => x.id === card.dataset.pid);
    if (!p) return;
    const inp = document.createElement('textarea');
    inp.rows = 1; inp.value = p.text; inp.className = 'pin-edit';
    txt.replaceWith(inp);
    pinAutoGrow(inp);
    inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
    let closed = false;
    const done = (commit) => {
      if (closed) return; closed = true;
      if (commit) {
        const v = inp.value.trim();
        if (v && v !== p.text) { p.text = v; p.ts = Date.now(); save(); }
      }
      renderPinboard();
    };
    inp.addEventListener('input', () => pinAutoGrow(inp));
    inp.addEventListener('keydown', (ev2) => {
      if (ev2.key === 'Enter' && !ev2.shiftKey && !ev2.isComposing) { ev2.preventDefault(); done(true); }
      else if (ev2.key === 'Escape') { ev2.preventDefault(); done(false); }
    });
    inp.addEventListener('blur', () => done(true));
  });

  wrap.addEventListener('focusout', (e) => {
    // 输入框空着且焦点离开置顶区时自动收起；有草稿则保持展开，避免误触丢上下文。
    // 延迟到下一拍：点了区内的圆点/按钮时焦点仍在 wrap 内，不收起，也避免重渲染吞掉那次点击
    if (e.target.id !== 'pin-input' || e.target.value.trim()) return;
    setTimeout(() => {
      const ae = document.activeElement;
      if (ae && wrap.contains(ae)) return;
      if (document.getElementById('pin-input') !== e.target) return; // 已被 Enter/Esc 重渲染
      App._pinDraft = '';
      App._pinOpen = false;
      renderPinboard();
    });
  });
  // 拖拽调整便签位置：按住 ⠿ 手柄拖动，悬停到其他卡片上实时换位（ghost 跟随，Esc 取消）
  let drag = null; // {id, ghost, offX, offY, from}
  wrap.addEventListener('mousedown', (e) => {
    const h = e.target.closest('.pin-drag');
    if (!h || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const card = h.closest('.pin');
    const r = card.getBoundingClientRect();
    const ghost = card.cloneNode(true);
    ghost.classList.add('pin-ghost');
    ghost.style.width = r.width + 'px';
    document.body.appendChild(ghost);
    drag = { id: h.dataset.pid, ghost, offX: e.clientX - r.left, offY: e.clientY - r.top, from: App.state.pinboard.slice() };
    ghost.style.left = (e.clientX - drag.offX) + 'px';
    ghost.style.top = (e.clientY - drag.offY) + 'px';
    card.classList.add('dragging');
    document.body.classList.add('pin-dragging');
  });
  document.addEventListener('mousemove', (e) => {
    if (!drag) return;
    drag.ghost.style.left = (e.clientX - drag.offX) + 'px';
    drag.ghost.style.top = (e.clientY - drag.offY) + 'px';
    // 拖到置顶区上下边缘时自动滚动（配合高度上限，够得着滚出视野的位置）
    const pb = document.getElementById('pinboard');
    if (pb) {
      const pr = pb.getBoundingClientRect();
      if (e.clientY < pr.top + 36 && pb.scrollTop > 0) pb.scrollTop -= 14;
      else if (e.clientY > pr.bottom - 36) pb.scrollTop += 14;
    }
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const card = under && under.closest('.pin');
    if (!card || !wrap.contains(card) || card.dataset.pid === drag.id) return;
    const list = App.state.pinboard;
    const from = list.findIndex((p) => p.id === drag.id);
    const to = list.findIndex((p) => p.id === card.dataset.pid);
    if (from < 0 || to < 0 || from === to) return;
    list.splice(to, 0, list.splice(from, 1)[0]); // 挪到目标卡当前位置
    renderPinboard(); // ghost 独立于列表，重渲染不受影响
    const mine = wrap.querySelector(`.pin[data-pid="${drag.id}"]`);
    if (mine) mine.classList.add('dragging');
  });
  const endDrag = (commit) => {
    if (!drag) return;
    drag.ghost.remove();
    document.body.classList.remove('pin-dragging');
    if (!commit) App.state.pinboard = drag.from; // Esc：还原拖动前顺序
    drag = null;
    if (commit) save();
    renderPinboard();
  };
  document.addEventListener('mouseup', () => endDrag(true));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag) { e.preventDefault(); endDrag(false); } });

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

function digestItems(day = App.digestDate, raw = false) {
  const q = raw ? '' : App.search.toLowerCase();
  const items = [];
  function walk(n, path, root) {
    const p = path.concat(n.title);
    for (const ev of n.events) {
      // 标签增删属整理动作而非工作动态，不进动态视图（任务自身时间轴仍保留）
      if (ev.type === 'today' || ev.type === 'move' || ev.type === 'tag' || ev.hidden) continue;
      if (dstr(new Date(ev.ts)) !== day) continue;
      items.push({ ev, node: n, path: p, root }); // root＝顶层主任务（按主任务分列时的分组键）
    }
    n.children.forEach((c) => walk(c, p, root));
  }
  App.state.roots.forEach((r) => walk(r, [], r));
  return items.filter((it) => {
    if (!raw && !App.tlFilter[evCat(it.ev.type)]) return false;
    if (q && !(it.node.title + ' ' + (it.ev.text || '')).toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => a.ev.ts - b.ev.ts);
}

function digestRowHtml(item, lane) { // lane＝落位到哪一列，其余列此行留空
  const { ev, node, path } = item;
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
  // 分组模式（按分类三泳道 / 按主任务分列）与列序，全局记忆；默认按主任务 + 最近活跃优先
  const layout = App.state.settings.dgLayout === 'cat' ? 'cat' : 'task';
  const order = App.state.settings.dgColOrder === 'list' ? 'list' : 'recent';
  let cols = null, colIdx = null;
  if (layout === 'task') {
    const byRoot = new Map();
    all.forEach((it) => {
      let c = byRoot.get(it.root.id);
      if (!c) { c = { root: it.root, items: [], last: 0 }; byRoot.set(it.root.id, c); }
      c.items.push(it);
      if (it.ev.ts > c.last) c.last = it.ev.ts;
    });
    cols = [...byRoot.values()];
    if (order === 'recent') cols.sort((a, b) => b.last - a.last); // list 序＝事项树顺序（roots 首见序）
    colIdx = new Map(cols.map((c, i) => [c.root.id, i]));
  }
  const N = Math.max(1, layout === 'task' ? cols.length : 3);
  const laneOf = (it) => (layout === 'task' ? colIdx.get(it.root.id) : dgColOf(it.ev));
  const heads = layout === 'task'
    ? cols.map((c) => `<span data-act="open" data-id="${c.root.id}" title="${esc(c.root.title)} · ${c.items.length} 条动态，点击打开该主任务">${esc(c.root.title)}<i>${c.items.length}</i></span>`).join('')
    : DG_COLS.map((label, i) => `<span>${label}<i>${counts[i]}</i></span>`).join('');
  const rails = Array.from({ length: N }, (_, k) => `<i style="left: calc((100% - 10px) * ${k} / ${N} + 22.5px)"></i>`).join('');
  const seg = (attr, opts, cur) => `<span class="dg-seg">${opts.map(([v, t]) =>
    `<button data-${attr}="${v}" class="${cur === v ? 'on' : ''}">${t}</button>`).join('')}</span>`;
  box.innerHTML = `
    <div class="dg-bar">
      <button class="dg-nav" data-dg="prev" title="前一天">‹</button>
      <input type="date" id="dg-date" value="${App.digestDate}">
      <button class="dg-nav" data-dg="next" title="后一天" ${App.digestDate >= today ? 'disabled' : ''}>›</button>
      <button class="chip ${App.digestDate === yesterday ? 'on' : ''}" data-dg="yesterday">昨天</button>
      <button class="chip ${App.digestDate === today ? 'on' : ''}" data-dg="today">今天</button>
      ${seg('dgl', [['cat', '按分类'], ['task', '按主任务']], layout)}
      ${layout === 'task' ? seg('dgo', [['recent', '最近活跃'], ['list', '列表顺序']], order) : ''}
      <span class="dg-stats">${stats}</span>
    </div>
    <div class="tl-chips dg-chips">
      ${TL_CATS.map((c) => `<button class="tl-chip ${App.tlFilter[c.key] ? 'on' : ''}" data-cat="${c.key}">${c.label}</button>`).join('')}
    </div>
    <div class="dg-board"><div class="dg-inner" style="--cols: repeat(${N}, minmax(170px, 1fr)); min-width: ${N * 170}px">
      <div class="dg-heads${layout === 'task' ? ' by-task' : ''}">${heads}</div>
      <div class="timeline dg-rail">
        ${all.length ? `<div class="dg-rails">${rails}</div>` + all.map((it) => digestRowHtml(it, laneOf(it))).join('')
          : '<div class="dg-empty">这一天没有动态（可切换日期，或检查上方分类开关）</div>'}
      </div>
    </div></div>
    <div class="dg-sum-spacer"></div>`;
  const wrap = document.getElementById('dg-sum-wrap');
  wrap.innerHTML = summaryBoxHtml(all.length > 0);
  wrap.classList.toggle('hidden', !wrap.innerHTML); // 无动态的日子不显示悬浮框
  // 已结束的日期：首次查看且尚无总结 → 后台自动生成一次
  if (all.length && App.digestDate < today && App.sums[App.digestDate] == null
      && !App._sumTried.has(App.digestDate)) {
    App._sumTried.add(App.digestDate);
    generateSummary(App.digestDate);
  }
}

/* ---------- LLM 当日总结（动态视图底部悬浮框）---------- */
/* 应用固定段：语境 + 日期 + 分类语义（"新建分项 ≠ 已完成"等关键判断的根基，不开放修改）。
   弹层中以灰色只读形式展示（日期位显示「（当天）」） */
function sumPromptFixedLines(day) {
  return [
    '以下是一名用户在待办事项应用「迹序」中某一天的全部工作动态记录，格式为「时间 [分类] 事项路径：内容」。',
    `日期：${day}`,
    '',
    '分类语义（总结时必须严格遵守）：',
    '- [分项动态] 新建/删除了子待办：仅表示「计划要做这件事」，绝不代表已经做了（例：「添加分项：推送到xx」= 计划稍后推送，实际尚未推送）',
    '- [状态变更] 事项状态翻转：只有其中的「标记完成」才代表该项工作实际做完；「标记放弃」= 综合考虑后决定不做（未完成），属于决策记录，不算完成；「恢复进行中」表示重新打开',
    '- [属性修改] 创建事项或调整标题/优先级/截止日期/标签等，属于规划与整理动作，不是执行',
    '- [节点产物] 留存的截图/文件等工作产出',
    '- [备注] 工作过程中写下的文字记录',
  ];
}
/* 模式一默认指令尾：三段式输出结构 + "新建≠完成"铁律 */
const SUM_PROMPT_DEFAULT = [
  '请用中文按以下固定结构输出总结（正文直接以【当日主线】开头；某段没有内容就整段省略，不要写「无」凑数）：',
  '【当日主线】一句话概括当天工作主线。',
  '【已完成 / 进展】实际完成的事项与取得的进展——仅限有「标记完成」事件或有明确产出记录的，每条一行以 - 开头。',
  '【待完成 / 跟进】尚未完成、需要后续跟进的事项——当天新建的计划、进行中的工作、遗留问题，每条一行以 - 开头。',
  '严禁把「新建待办」或「调整属性」表述为「完成了某事」：一项工作只有存在对应的「标记完成」事件才算完成；只有计划没有完成记录的事项，只能放在【待完成 / 跟进】段。',
  '不要复述动态原文，不要客套话。',
];
/* 模式二示例模板 */
const SUM_PROMPT_TPL_EXAMPLE = [
  '你是我的工作助理。以下是 {日期} 我在待办应用「迹序」里的全部动态：',
  '{记录}',
  '注意：其中「分项动态」表示新建/删除子待办，只是计划而非完成；只有「标记完成」才算做完；「标记放弃」是决定不做。',
  '请用中文输出三段：【主线】【已完成】【待跟进】，每条以 - 开头，不复述原文、不客套。',
].join('\n');
/* 提示词组装。settings.sumPrompt 两种形态：
   对象 { mode: 'tail'|'tpl', tail, tpl }（两模式草稿各自保留）；字符串为旧格式兼容（含 {记录} 视为模板）。
   模式一（tail）：固定段 + 当天动态 + 指令尾（空 = 默认三段式）；
   模式二（tpl）：用户全文即完整提示词，{记录}/{日期} 占位替换，应用不附加任何内容 */
function buildSumPrompt(day, lines) {
  const sp = App.state.settings.sumPrompt;
  const cfg = typeof sp === 'string'
    ? (sp.includes('{记录}') ? { mode: 'tpl', tpl: sp } : { mode: 'tail', tail: sp })
    : (sp && typeof sp === 'object' ? sp : {});
  const tpl = (cfg.tpl || '').trim(), tail = (cfg.tail || '').trim();
  if (cfg.mode === 'tpl' && tpl) {
    return tpl.replace(/\{记录\}/g, lines.join('\n')).replace(/\{日期\}/g, day);
  }
  return [...sumPromptFixedLines(day), '', ...lines, '', tail || SUM_PROMPT_DEFAULT.join('\n')].join('\n');
}
function llmCfg() {
  // 配置统一由主进程 llm:detect 给出：手动 settings.json 优先，其次 CC-Switch / Claude Code
  return App._ccLLM || null;
}

async function generateSummary(day, force = false) {
  const rerender = () => { if (App.view === 'digest' && App.digestDate === day) renderDigest(); };
  // 铁律：磁盘上已有该日的 md 文件时不访问 API（以文件为准回填内存）；
  // 仅手动「↻ 重新生成 / 立即生成 / 总结今天」（force）允许覆盖
  if (!force) {
    const fresh = await window.api.summaryList().catch(() => null);
    if (fresh) {
      if (fresh[day] != null) { App.sums = fresh; rerender(); return; }
      App.sums = Object.assign(App.sums, fresh); // 磁盘确认没有，顺带对齐内存后再生成
    }
  }
  const cfg = llmCfg();
  if (!cfg) { App._sumState = { day, status: 'noconf' }; rerender(); return; }
  const items = digestItems(day, true);
  if (!items.length) { App._sumState = { day, status: 'empty' }; rerender(); return; }
  App._sumState = { day, status: 'loading' };
  rerender();
  const lines = items.slice(0, 300).map((it) => {
    const d = new Date(it.ev.ts);
    const cat = (TL_CATS.find((c) => c.key === evCat(it.ev.type)) || {}).label || it.ev.type;
    const body = it.ev.type === 'attachment' ? `添加节点产物 ${(it.ev.file && it.ev.file.name) || ''}` : (it.ev.text || '');
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())} [${cat}] ${it.path.join(' › ')}：${body}`;
  });
  let prompt = buildSumPrompt(day, lines);
  if (prompt.length > 24000) prompt = prompt.slice(0, 24000) + '\n…（内容过长已截断）';
  let r;
  try { r = await window.api.llmSummarize({ base: cfg.base, key: cfg.key || '', model: cfg.model, prompt }); }
  catch (e) { r = { error: e.message || String(e) }; }
  if (r && r.text) {
    await window.api.summaryWrite(day, r.text).catch(() => {}); // 先落盘再更新内存，保证文件为准
    App.sums[day] = r.text;
    App._sumState = null;
    App._sumEdit = null; // 重新生成的内容直接展示，退出编辑态
  } else {
    App._sumState = { day, status: 'error', msg: (r && r.error) || '调用失败' };
  }
  rerender();
}

function summaryBoxHtml(hasEvents) {
  if (!hasEvents) return '';
  const day = App.digestDate, today = todayStr();
  const cfg = llmCfg();
  const sum = App.sums[day];
  const st = App._sumState && App._sumState.day === day ? App._sumState : null;
  const head = `
    <div class="dg-sum-head">
      <span>✨</span><b>当日总结</b>
      ${cfg ? `<span class="dg-sum-src">· ${esc(cfg.source)}${cfg.model ? ' · ' + esc(cfg.model) : ''}</span>` : '<span class="dg-sum-src warn">· 未配置模型</span>'}
      <span style="flex:1"></span>
      <button class="dg-sum-btn" data-sum="cfg" title="配置模型 API">⚙</button>
      ${sum != null ? `<button class="dg-sum-btn${App._sumEdit === day ? ' on' : ''}" data-sum="edit" title="手动编辑总结">✎</button>` : ''}
      ${sum != null ? '<button class="dg-sum-btn" data-sum="gen" title="重新生成">↻</button>' : ''}
      <button class="dg-sum-btn" data-sum="file" title="查看本地总结文件（summaries\日期.md）">📂</button>
      <button class="dg-sum-btn" data-sum="fold" title="${App._sumFold ? '展开' : '收起'}">${App._sumFold ? '▴' : '▾'}</button>
    </div>`;
  let body = '';
  if (!App._sumFold) {
    if (App._sumEdit === day && sum != null) {
      body = `<div class="dg-sum-edit">
        <textarea class="dg-sum-ta" spellcheck="false">${esc(sum)}</textarea>
        <div class="dg-sum-ebar">
          <span class="dg-sum-hint">Ctrl+Enter 保存 · Esc 取消</span>
          <button class="dg-sum-btn" data-sum="edit-cancel">取消</button>
          <button class="dg-sum-btn primary" data-sum="edit-save">保存</button>
        </div>
      </div>`;
    }
    else if (st && st.status === 'loading') body = `<div class="dg-sum-body dim">正在生成当日总结…</div>`;
    else if (st && st.status === 'noconf') body = `<div class="dg-sum-body dim">尚未配置模型 API。电脑上装有 CC-Switch 时会自动使用其当前配置的模型；也可点右侧 ⚙ 手动配置。<br><button class="dg-sum-btn primary" data-sum="cfg">⚙ 去配置</button></div>`;
    else if (st && st.status === 'error') body = `<div class="dg-sum-body dim">生成失败：${esc(st.msg || '')}<br><button class="dg-sum-btn primary" data-sum="gen">重试</button></div>`;
    else if (sum != null) body = `<div class="dg-sum-body">${esc(sum)}</div>`;
    else if (day < today) body = `<div class="dg-sum-body dim">尚未生成当日总结。<button class="dg-sum-btn primary" data-sum="gen">立即生成</button></div>`;
    else body = `<div class="dg-sum-body dim">今天结束后将自动生成当日总结，也可现在生成：<button class="dg-sum-btn primary" data-sum="gen">总结今天</button></div>`;
  }
  return `<div class="dg-sum">${head}${body}</div>`;
}

/* 模型 API 配置弹层：锚定触发按钮（默认自上方弹出、右缘对齐，空间不足自动翻下方） */
let _llmKeyHandler = null;
function openLLMPop(trigger) {
  let pop = document.getElementById('llm-pop');
  if (!pop) { pop = document.createElement('div'); pop.id = 'llm-pop'; document.body.appendChild(pop); }
  const det = App._ccLLM;
  const v = (k) => (det ? det[k] : '') || '';
  // 归一化总结提示词配置：对象（{ mode, tail, tpl }）为现行格式；字符串为旧格式兼容（含 {记录} 视为模板）
  const spRaw = App.state.settings.sumPrompt;
  const cfg = typeof spRaw === 'string'
    ? (spRaw.includes('{记录}') ? { mode: 'tpl', tail: '', tpl: spRaw } : { mode: 'tail', tail: spRaw, tpl: '' })
    : (spRaw || { mode: 'tail', tail: '', tpl: '' });
  pop.innerHTML = `
    <div class="llm-title">模型 API（用于当日总结）</div>
    <div class="llm-note">${det
      ? `当前使用 <b>${esc(det.source)}</b> 的配置（${esc(det.model || det.base)}）。保存后写入本应用的 <b>settings.json</b>（与 Claude Code 配置同构）并优先生效；全部清空保存则删除该文件、恢复自动检测。`
      : '未检测到 CC-Switch / Claude Code 配置，可填写任意 Anthropic 兼容接口（保存到本应用的 settings.json，data.json 不含 API Key）。'}</div>
    <label>接口地址 Base URL<input id="llm-base" type="text" placeholder="https://… " value="${esc(v('base'))}"></label>
    <label>API Key<input id="llm-key" type="password" placeholder="sk-…" value="${esc(v('key'))}"></label>
    <label>模型<input id="llm-model" type="text" placeholder="如 glm-5.3" value="${esc(v('model'))}"></label>
    <label>总结提示词</label>
    <div class="dg-seg sum-pmode">
      <button type="button" data-pmode="tail">模式一 · 只改输出要求</button>
      <button type="button" data-pmode="tpl">模式二 · 完全自定义</button>
    </div>
    <div class="sum-pane" data-pane="tail">
      <div class="sum-note">以下灰色内容由应用自动提供（含当天全部动态记录），不可修改：</div>
      <div class="sum-fixed-view">${esc(sumPromptFixedLines('（当天）').join('\n') + '\n…（此处自动拼入当天全部动态记录）')}</div>
      <textarea id="llm-sum-tail" placeholder="自定义输出要求，追加在动态记录之后；留空使用内置默认三段式（当日主线 / 已完成·进展 / 待完成·跟进）">${esc(cfg.tail || '')}</textarea>
    </div>
    <div class="sum-pane hidden" data-pane="tpl">
      <div class="sum-note">你的全文即完整提示词：{记录}＝当天全部动态、{日期}＝日期。应用不再附加分类语义等任何说明（如「新建分项只是计划、非完成」），需要请自行写明。</div>
      <textarea id="llm-sum-tpl" placeholder="提示词全文，可点击下方「填入示例」参考">${esc(cfg.tpl || '')}</textarea>
    </div>
    <div class="llm-prompt-bar">
      <button class="cf-btn" id="llm-prompt-fill">填入默认</button>
      <button class="cf-btn" id="llm-prompt-clear">清空</button>
    </div>
    <div class="llm-bar">
      <button class="cf-btn primary" id="llm-save">保存</button>
      <button class="cf-btn" id="llm-cancel">取消</button>
    </div>`;
  pop.classList.remove('hidden');
  // 锚定定位：参照触发按钮，优先上方弹出（触发器贴近视口底部），右缘对齐并夹在视口内
  if (trigger && trigger.getBoundingClientRect) {
    const r = trigger.getBoundingClientRect();
    const gap = 8, w = pop.offsetWidth, h = pop.offsetHeight;
    let top;
    if (r.top - h - gap >= 8) top = r.top - h - gap;               // 上方空间足够 → 上弹
    else if (r.bottom + h + gap <= innerHeight - 8) top = r.bottom + gap; // 否则下方
    else top = Math.max(8, r.top - h - gap);                       // 都紧张 → 贴上方
    const left = Math.min(Math.max(8, r.right - w), innerWidth - w - 8);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }
  if (_llmKeyHandler) document.removeEventListener('keydown', _llmKeyHandler);
  _llmKeyHandler = (e) => { if (e.key === 'Escape') closeLLMPop(); };
  document.addEventListener('keydown', _llmKeyHandler);
  const firstInput = pop.querySelector('#llm-base');
  if (firstInput) firstInput.focus();
  pop.querySelector('#llm-save').onclick = async () => {
    const nv = {
      base: pop.querySelector('#llm-base').value.trim(),
      key: pop.querySelector('#llm-key').value.trim(),
      model: pop.querySelector('#llm-model').value.trim(),
    };
    if ((nv.base && nv.key) || (!nv.base && !nv.key)) { // 成对填写 / 成对清空（清空 = 恢复自动检测）
      const r = await window.api.llmWriteConfig(nv.base, nv.key, nv.model).catch((e) => ({ error: e.message || String(e) }));
      if (!r || r.error) { toast('保存失败：' + ((r && r.error) || '未知错误')); return; }
      App._ccLLM = await window.api.llmDetect().catch(() => null); // 立即生效
      // 总结提示词：随 data.json 保存（偏好，非密钥）；两模式草稿各自保留，都为空 = 用内置默认
      const tail = pop.querySelector('#llm-sum-tail').value.replace(/\s+$/, '');
      const tpl = pop.querySelector('#llm-sum-tpl').value.replace(/\s+$/, '');
      App.state.settings.sumPrompt = (tail || tpl) ? { mode: sumMode(), tail, tpl } : null;
      save();
      closeLLMPop();
      if (App.view === 'digest') { App._sumTried.delete(App.digestDate); renderDigest(); }
      toast(nv.base ? '已保存到 settings.json' : '已恢复自动检测');
    } else {
      toast('Base URL 与 API Key 需同时填写（或同时清空）');
    }
  };
  // 模式切换：分段控件高亮 + 面板显隐 + 「填入」按钮文案跟随
  const sumMode = () => {
    const on = pop.querySelector('.sum-pmode button.on');
    return on ? on.dataset.pmode : 'tail';
  };
  const setSumMode = (mode) => {
    pop.querySelectorAll('.sum-pmode button').forEach((b) => b.classList.toggle('on', b.dataset.pmode === mode));
    pop.querySelectorAll('.sum-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== mode));
    pop.querySelector('#llm-prompt-fill').textContent = mode === 'tail' ? '填入默认' : '填入示例';
  };
  pop.querySelectorAll('.sum-pmode button').forEach((b) => { b.onclick = () => setSumMode(b.dataset.pmode); });
  setSumMode(cfg.mode === 'tpl' ? 'tpl' : 'tail');
  pop.querySelector('#llm-prompt-fill').onclick = () => {
    const active = pop.querySelector('.sum-pane:not(.hidden) textarea');
    if (active) active.value = active.id === 'llm-sum-tail' ? SUM_PROMPT_DEFAULT.join('\n') : SUM_PROMPT_TPL_EXAMPLE;
  };
  pop.querySelector('#llm-prompt-clear').onclick = () => {
    const active = pop.querySelector('.sum-pane:not(.hidden) textarea');
    if (active) active.value = '';
  };
  pop.querySelector('#llm-cancel').onclick = closeLLMPop;
}
function closeLLMPop() {
  const p = document.getElementById('llm-pop');
  if (p) p.classList.add('hidden');
  if (_llmKeyHandler) { document.removeEventListener('keydown', _llmKeyHandler); _llmKeyHandler = null; }
}

/* 保存手动编辑的总结：写回 md 文件（文件为准），再更新内存并退出编辑态 */
async function saveSumEdit(day) {
  const ta = document.querySelector('#dg-sum-wrap .dg-sum-ta');
  if (!ta) return;
  const text = ta.value.replace(/\s+$/, ''); // 去尾部空白，保留内部换行
  if (!text.trim()) { toast('内容为空，未保存（想删除总结可直接删除对应 md 文件）'); return; }
  const ok = await window.api.summaryWrite(day, text).catch(() => false);
  if (ok === false) { toast('保存失败：无法写入 summaries 目录'); return; }
  App.sums[day] = text;
  App._sumEdit = null;
  renderDigest();
  toast('已保存到 ' + day + '.md');
}

function bindDigest() {
  const list = document.getElementById('task-list');
  // 底部总结悬浮框（不在滚动区内，单独委托）
  document.getElementById('dg-sum-wrap').addEventListener('click', (e) => {
    const sb = e.target.closest('[data-sum]');
    if (!sb) return;
    const a = sb.dataset.sum;
    if (a === 'fold') { App._sumFold = !App._sumFold; renderDigest(); }
    else if (a === 'gen') { App._sumTried.add(App.digestDate); generateSummary(App.digestDate, true); }
    else if (a === 'cfg') openLLMPop(sb);
    else if (a === 'file') window.api.summaryReveal(App.digestDate).catch(() => {});
    else if (a === 'edit') { App._sumEdit = App.digestDate; renderDigest(); setTimeout(() => { const ta = document.querySelector('#dg-sum-wrap .dg-sum-ta'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }); }
    else if (a === 'edit-save') saveSumEdit(App.digestDate);
    else if (a === 'edit-cancel') { App._sumEdit = null; renderDigest(); }
  });
  // 编辑态键盘：Ctrl+Enter 保存，Esc 取消
  document.getElementById('dg-sum-wrap').addEventListener('keydown', (e) => {
    if (!e.target.closest || !e.target.closest('.dg-sum-ta')) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveSumEdit(App.digestDate); }
    else if (e.key === 'Escape') { e.preventDefault(); App._sumEdit = null; renderDigest(); }
  });
  document.addEventListener('click', (e) => { // 配置弹层外部点击关闭
    const p = document.getElementById('llm-pop');
    if (!p || p.classList.contains('hidden')) return;
    if (!e.target.isConnected) return;
    if (!p.contains(e.target) && !e.target.closest('[data-sum="cfg"]')) closeLLMPop();
  });
  list.addEventListener('click', (e) => {
    if (App.view !== 'digest') return;
    const att = e.target.closest('[data-stored]');
    if (att) { window.api.openAttachment(att.dataset.stored); return; }
    const chip = e.target.closest('.tl-chip[data-cat]');
    if (chip) { const k = chip.dataset.cat; App.tlFilter[k] = !App.tlFilter[k]; renderDigest(); renderSidebar(); return; }
    const dgl = e.target.closest('[data-dgl]');
    if (dgl) { App.state.settings.dgLayout = dgl.dataset.dgl; save(); renderDigest(); return; }
    const dgo = e.target.closest('[data-dgo]');
    if (dgo) { App.state.settings.dgColOrder = dgo.dataset.dgo; save(); renderDigest(); return; }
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
    const tagBtn = e.target.closest('[data-atag]'); // 标签筛选（今日 / 进行中 / 归档视图通用）
    if (tagBtn) {
      const t = tagBtn.dataset.atag || null;
      App.tagFilter[App.view] = t && App.tagFilter[App.view] === t ? null : t; // 再点一次已选中的标签 = 取消筛选
      renderList(); return;
    }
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
      aborted: !!t.aborted, abortedAt: t.abortedAt || null,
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
  for (const p of App.state.pinboard) {
  p.color = Math.max(0, Math.min(5, p.color | 0)); // 便签纸色（5=默认灰）
  if (p.type === 'image') { // 图片三档尺寸；旧版手动拖宽（p.w 像素）就近换算
    if (p.w) { p.size = p.w < 100 ? 's' : p.w < 190 ? 'm' : 'l'; delete p.w; }
    if (!p.size) p.size = 'l';
  }
}
  (function normTags(list) { for (const n of list) { if (!Array.isArray(n.tags)) n.tags = []; n.aborted = !!n.aborted; n.abortedAt = n.abortedAt || null;
    if (n.events && n.events.some((e) => e.type === 'tag')) n.events = n.events.filter((e) => e.type !== 'tag'); // 标签增删不再记录：清掉历史遗留
    normTags(n.children); } })(App.state.roots);
  if (!App.state.settings || typeof App.state.settings !== 'object') App.state.settings = {};
  if (!Array.isArray(App.state.settings.themes)) App.state.settings.themes = [];
  if (!App.state.settings.pinGrayDef) { // 一次性：默认纸色由主题纸色改为灰，历史便签跟随
    for (const p of App.state.pinboard) if (!p.color) p.color = 5;
    App.state.settings.pinGrayDef = true; save();
  }
  if (!App.state.settings.pinOrderV2) { // 一次性：存储序改为显示序（新在前），配合拖拽自由排序
    App.state.pinboard.reverse();
    App.state.settings.pinOrderV2 = true; save();
  }
  // 当日总结改为按日期存独立本地文件（summaries\YYYY-MM-DD.md）；顺带迁移 data.json 里的旧缓存
  App.sums = (await window.api.summaryList().catch(() => null)) || {};
  const oldSums = App.state.digestSums;
  if (oldSums && typeof oldSums === 'object' && Object.keys(oldSums).length) {
    for (const [d, t] of Object.entries(oldSums)) {
      if (t && App.sums[d] == null) { App.sums[d] = t; window.api.summaryWrite(d, t).catch(() => {}); }
    }
    delete App.state.digestSums;
    save();
  }
  if (App.state.settings.llm) { delete App.state.settings.llm; save(); } // 旧版遗留的 LLM 配置已独立为 settings.json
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
  // 启动清扫孤儿附件：删除不再被任何便签 / 时间轴（含归档）引用的残留文件
  (() => {
    const keep = new Set();
    for (const p of App.state.pinboard) if (p.file && p.file.storedName) keep.add(p.file.storedName);
    (function walk(list) {
      for (const n of list) {
        (n.events || []).forEach((ev) => { if (ev.file && ev.file.storedName) keep.add(ev.file.storedName); });
        walk(n.children || []);
      }
    })(App.state.roots);
    window.api.sweepAttachments([...keep]).then((n) => { if (n > 0) toast(`已清理 ${n} 个失效附件文件`); }).catch(() => {});
  })();

  // 自动检测 CC-Switch / Claude Code 的模型配置（用户未手动配置时使用）
  window.api.llmDetect().then((d) => {
    App._ccLLM = d;
    if (App.view === 'digest') renderDigest();
  }).catch(() => {});
  // 回到应用窗口时以磁盘为准重读总结（覆盖在资源管理器里删除/编辑 md 的场景）
  window.addEventListener('focus', () => { if (App.view === 'digest') syncSums(); });
  // 跨天时自动为刚结束的一天生成总结（应用保持打开的场景）
  App._todayMark = todayStr();
  setInterval(() => {
    const t = todayStr();
    if (t === App._todayMark) return;
    const yest = shiftDay(App._todayMark, -1);
    App._todayMark = t;
    if (App.sums[yest] == null && digestItems(yest, true).length) {
      App._sumTried.add(yest);
      generateSummary(yest);
    }
    refresh();
  }, 30000);
});
