/* ============ 事项追踪 - 详情面板（时间轴 + 底部发布区）============
   M1：时间轴改读顶层扁平 eventLog（按 node_id 过滤，node.deleted 按 parent_id 归入父项）；
   attr.echo 等非 user 事件默认隐藏，chips 区新增「系统回声」审计开关（默认关，全局记忆）。 */
'use strict';

const TL_CATS = [
  { key: 'attr',   label: '属性修改' },
  { key: 'status', label: '状态变更' },
  { key: 'sub',    label: '分项动态' },
  { key: 'file',   label: '节点产物' },
  { key: 'note',   label: '备注' },
];
const evCat = (ev) => Core.evCatOf(ev); // 兼容旧调用形态（传事件对象）
/* 事件可见性：分类开关 + 默认仅 user 事件（attr.echo 等回声需开审计开关） */
const evShowable = (ev) => (ev.origin === 'user' || App.state.settings.tlEcho) && App.tlFilter[Core.evCatOf(ev)];

/* 写冻结守卫：兼容未注入 isWriteLocked/toast 的纯 Node VM 沙箱 */
function detailWriteLocked() { return typeof isWriteLocked === 'function' && isWriteLocked(); }
function detailLockToast(msg) { if (typeof toast === 'function') toast(msg); }

const STATUS_LABELS = { todo: '未开始', doing: '进行中', waiting: '等待外部', done: '已完成', dropped: '已放弃' };

/* 推断状态确认 pill HTML：模板渲染与原位新增共用同一份标记 */
function statusInferHtml(node) {
  const infer = node.status_source === 'backfill' && (node.status === 'todo' || node.status === 'doing');
  return infer ? '<span class="d-status-infer" id="d-status-infer">推断状态，请确认<button type="button" class="d-infer-ok" id="d-status-confirm" title="确认当前状态无误（不修改状态值）">确认</button></span>' : '';
}

/* 推断状态「确认」按钮绑定：Detail.bind 与原位新增共用（onclick 赋值幂等，不叠监听） */
function bindInferConfirmBtn(btn, getNode) {
  if (!btn) return;
  btn.onclick = () => {
    const t = getNode();
    if (!t || t.status_source !== 'backfill') return;
    if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未确认状态'); return; }
    t.status_source = 'user';
    save(); refresh(); Detail.render(t);
  };
}

const Detail = {
  taskId: null,
  _noteDrafts: new Map(), // Map<evid, { taskId, text }>：备注编辑草稿（跨任务可并存）
  _timeDrafts: new Map(), // Map<evid, { taskId, value }>：改时草稿（value 为 datetime-local 串）
  _tagDrafts: new Map(),  // Map<taskId, string>：#d-tag-add 未提交标签草稿
};

/* ---------- R3 时间工具（datetime-local 本地时间 ↔ 带偏移 ISO）---------- */
function localDatetimeToMs(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, se] = m.map(Number);
  const dt = new Date(y, mo - 1, d, h, mi, se || 0, 0);
  if (!Number.isFinite(dt.getTime())) return null;
  // 严格校验真实日历日期（拒绝 2026-02-31 或 25:00 之类被 Date 自动进位的输入）
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d || dt.getHours() !== h || dt.getMinutes() !== mi) return null;
  return dt.getTime();
}
function toDatetimeLocalValue(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function isValidDayStr(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dstr(dt) === s;
}


Detail.close = function () {
  if (Detail._closeStatusMenu) Detail._closeStatusMenu();
  if (Detail._composerRO) { Detail._composerRO.disconnect(); Detail._composerRO = null; }
  Detail.taskId = null;
  App.selectedId = null;
  document.getElementById('detail').classList.remove('open');
  document.getElementById('detail-empty').classList.remove('hidden');
  document.getElementById('detail-body').classList.add('hidden');
};

Detail.render = function (node) {
  const body = document.getElementById('detail-body');
  Detail._closeStatusMenu?.(); // 重绘前清理上一次菜单的 document 监听
  if (!node) { Detail.close(); return; }
  Detail.taskId = node.id;
  App.selectedId = node.id;
  document.getElementById('detail').classList.add('open');
  document.getElementById('detail-empty').classList.add('hidden');
  body.classList.remove('hidden');

  // 草稿只读：渲染纯投影，绝不向 App._composerDrafts 写空槽
  const cd = App._composerDrafts ? App._composerDrafts.get(node.id) : null;
  const draftText = cd ? (cd.text || '') : '';
  const tagDraft = Detail._tagDrafts.get(node.id) || '';
  if (Detail._lastNodeId !== node.id) { Detail._lastNodeId = node.id; Detail._waitEditId = null; }

  // 面包屑路径
  const path = [];
  let e = App.index.get(node.id);
  while (e && e.parent) { path.unshift(e.parent.title); e = App.index.get(e.parent.id); }
  const crumb = path.length ? `<div class="d-crumb">${path.map(esc).join(' <i>›</i> ')} <i>›</i></div>` : '';

  const all = nodeEvents(node.id).slice().sort((a, b) => Core.tsOf(a) - Core.tsOf(b));
  const visible = all.filter((ev) => !ev.hidden && evShowable(ev));
  const hiddenN = all.filter((ev) => ev.hidden && evShowable(ev)).length;
  const doneKids = node.children.filter((k) => k.status === 'done').length;
  const activeKids = node.children.filter((k) => k.status !== 'dropped').length; // 已放弃不计入分母
  const dropKids = node.children.length - activeKids;
  const info = getInfo(node.id);
  const archLock = App.view === 'archived' || isInArchivedTree(node);
  const dueChips = [[0, '今天'], [1, '明天'], [7, '+7天']];
  // R4 引用胶囊：当前标题 + 当前可见备注文本读时派生（无 ref 时完全不输出容器）
  const visNotes = visible.filter((ev) => ev.type === 'note.added').map((ev) => ev.payload.text || '');
  const refEnts = Core.collectNodeRefs(node.title, visNotes);
  const refChips = refEnts.map((ent) => ({
    url: ent.url, kind: ent.kind, label: Core.shortNamesForRefs([ent], refEnts)[0] || ent.url,
  }));
  const bf = { open: !!(cd && cd.open), value: (cd && cd.backfillAt) || '' };

  body.innerHTML = `
    <div class="d-head">
      ${crumb}
      <div class="d-title-row">
        <div class="d-title ${node.status === 'dropped' ? 'aborted' : ''}" contenteditable="plaintext-only" id="d-title">${esc(node.title)}</div>
        <button class="d-close" id="d-close" title="关闭">✕</button>
      </div>
      <div class="d-props">
        <span class="t-lvl" title="层级">第 ${info.level} 层</span>
        <select id="d-priority"${archLock ? ' disabled' : ''} title="${archLock ? '已归档的事项不能修改优先级，请先移出归档' : '优先级'}">
          ${[0, 1, 2].map((p) => `<option value="${p}" ${node.priority === p ? 'selected' : ''}>${PRIORITY[p]}优先级</option>`).join('')}
        </select>
        <span class="d-due-wrap">
          <input type="date" id="d-due" value="${esc(node.due_at || '')}" title="${archLock ? '已归档的事项不能修改截止日期，请先移出归档' : '截止日期'}"${archLock ? ' disabled' : ''}>
          ${dueChips.map(([off, lb]) => `<button type="button" class="due-chip" data-dueoff="${off}"${archLock ? ' disabled' : ''} title="${archLock ? '已归档的事项不能修改截止日期，请先移出归档' : '快捷设置：' + lb}">${lb}</button>`).join('')}
          <button type="button" class="due-clear ${node.due_at ? '' : 'hidden'}" id="d-due-clear"${archLock ? ' disabled' : ''} title="清除截止日期">✕</button>
        </span>
        <button class="d-star ${node.highlight ? 'on' : ''}" id="d-star"${archLock ? ' disabled' : ''} title="${archLock ? '已归档的事项不能修改高亮，请先移出归档' : '高亮'}">${node.highlight ? '★' : '☆'} 高亮</button>
      </div>
      <div id="d-refs-slot" style="display:contents">${refChipsHtml(refChips)}</div>
      <div class="d-tags">
        <span class="d-tags-label">🏷 标签</span>
        ${(node.tags || []).map((t) => `<span class="tag-chip">${esc(t)}<button data-tagdel="${esc(t)}" title="移除标签">✕</button></span>`).join('')}
        <input id="d-tag-add" type="text" placeholder="添加标签" maxlength="12" value="${esc(tagDraft)}">
      </div>
      <div class="d-actions">
        ${(() => {
          const archLock = App.view === 'archived' || isInArchivedTree(node);
          const lockAttr = archLock ? ' disabled' : '';
          const lockTip = archLock ? ' title="已归档事项不能修改完成状态，请先移出归档"' : '';
          const unfin = !node.archived ? unfinishedDescendants(node).length : 0;
          const archTip = !node.archived && unfin ? ` title="还有 ${unfin} 个分项未完成，全部完成或放弃后才能归档"` : '';
          return `<button class="btn primary" id="d-complete"${lockAttr}${lockTip}>${node.status === 'done' ? '↩ 恢复进行中' : '✓ 标记完成'}</button>
        <button class="btn" id="d-abort" title="${archLock ? '已归档事项不能修改状态，请先移出归档' : '未完成但无需再做，留痕可恢复'}"${lockAttr}>${node.status === 'dropped' ? '↩ 撤销放弃' : '⊘ 标记放弃'}</button>
        ${node.archived
          ? '<button class="btn warn" id="d-archive">↩ 移出归档</button>'
          : node.parentId ? '' : `<button class="btn" id="d-archive"${archTip}>▤ 归档</button>`}`;
        })()}
        ${activeKids > 0 ? `<span class="kids-done"${dropKids ? ` title="不含 ${dropKids} 项已放弃分项（放弃 = 无需完成）"` : ''}>分项 ${doneKids}/${activeKids}</span>` : ''}
        <button class="btn danger" id="d-del" style="margin-left:auto">删除</button>
      </div>
    </div>

    <div class="d-scroll" id="d-scroll">
      <div class="tl-chips">
        <span class="tl-chips-label">时间轴</span>
        <button class="tl-order ${App.state.settings.tlAsc ? 'asc' : ''}" data-act="tl-order"
                title="切换时间轴排列方向">${App.state.settings.tlAsc ? '↑ 正序' : '↓ 逆序'}</button>
        <button class="tl-order ${App.state.settings.tlEcho ? 'on' : ''}" data-act="tl-echo"
                title="系统回声审计：显示结构回声与自动状态转移等非用户事件（attr.echo / 自动 todo→doing）">⚑ 回声</button>
        <span class="tl-count">${visible.length} 条</span>
        <div class="tl-chip-grid">
          ${TL_CATS.map((c) => `<button class="tl-chip ${App.tlFilter[c.key] ? 'on' : ''}" data-cat="${c.key}">${c.label}</button>`).join('')}
        </div>
      </div>
      <div class="timeline">
        ${visible.length ? (App.state.settings.tlAsc ? visible : visible.slice().reverse()).map((ev, i, arr) => Detail.evHtml(ev, i === arr.length - 1)).join('')
          : '<div class="drop-hint" style="padding:20px 0">该分类下暂无动态（试试上方开关）</div>'}
        ${hiddenN ? `<div class="ev-restore">已隐藏 ${hiddenN} 条动态 · <button data-act="unhide-all">显示全部</button></div>` : ''}
      </div>
    </div>

    <div class="d-composer">
      <div class="d-status-row">
        ${(() => {
          const archLock = App.view === 'archived' || isInArchivedTree(node);
          const labels = STATUS_LABELS;
          const curLabel = labels[node.status] || '进行中';
          const terminal = node.status === 'done' || node.status === 'dropped';
          const canMenu = !archLock && !terminal;
          // 极简状态胶囊：完成/放弃只由上方按钮改；菜单提供「进行中 / 等待外部」，当前项高亮
          const title = archLock ? '已归档事项不能修改状态，请先移出归档'
            : terminal ? `${curLabel}：点上方完成/放弃按钮可恢复`
            : '点击切换状态；进行中也可随工作动态自动判断';
          const inner = `<span class="d-status-dot st-${node.status}"></span><span class="d-status-txt">${curLabel}</span>${canMenu ? '<span class="d-status-caret">▾</span>' : ''}`;
          const opt = (st, label) => `<button type="button" role="option" aria-selected="${node.status === st}" class="d-status-opt${node.status === st ? ' on' : ''}" data-st="${st}">${label}${node.status === st ? ' ✓' : ''}</button>`;
          return `<span class="d-status-label">状态</span>
            <div class="d-status-dd" id="d-status-dd">
              ${canMenu
                ? `<button type="button" class="d-status-btn" id="d-status-btn" aria-haspopup="listbox" aria-expanded="false" title="${esc(title)}">${inner}</button>`
                : `<span class="d-status-btn is-static" title="${esc(title)}">${inner}</span>`}
              ${canMenu ? `<div class="d-status-menu" id="d-status-menu" role="listbox" aria-label="状态调整">
                ${opt('doing', '进行中')}
                ${opt('waiting', '等待外部')}
                <div class="d-status-hint">${node.status === 'todo' ? '写备注/产物也会自动转为进行中' : '进行中可手动设置或随工作动态自动判断'}</div>
              </div>` : ''}
            </div>
            ${node.status === 'waiting' ? `<span class="d-wait-field" id="d-wait-field">${waitFieldInnerHtml(node, archLock)}</span>` : ''}
            ${statusInferHtml(node)}`;
        })()}
      </div>
      <textarea id="cmp-text" placeholder="记录备注 / 进展，回车发布到时间轴（Shift+回车换行）">${esc(draftText)}</textarea>
      <div class="cmp-bf-bar">
        <button type="button" class="cmp-bf-toggle ${bf.value ? 'has-val' : ''}" id="cmp-bf-toggle" title="可选：将备注补记到指定发生时间（默认按当前时间）">🕐 ${bf.value ? '补记：' + esc(bf.value.slice(5).replace('T', ' ')) : '补记时间'}</button>
        <div class="cmp-bf-controls ${bf.open ? '' : 'hidden'}" id="cmp-bf-controls">
          <input type="datetime-local" id="cmp-bf-input" value="${esc(bf.value)}">
          <button type="button" class="ev-mini" id="cmp-bf-now" title="清空补记时间，恢复按当前时间发布">现在</button>
        </div>
      </div>
      <div class="cmp-bar">
        <button class="cmp-btn" id="cmp-att" title="选择文件添加节点产物（也可拖拽文件 / Ctrl+V 粘贴截图）">📎 节点产物</button>
        <span class="cmp-hint">回车发布 · 输入后自动清空</span>
        <button class="cmp-btn primary" id="cmp-send">发布 ↵</button>
      </div>
      <input type="file" id="d-file" multiple class="hidden">
    </div>
  `;
  Detail.bind(node.id);
  // 底部 composer 会随补记行展开/换行改变高度：用 ResizeObserver 同步 #d-scroll 底部留白，避免末条时间轴被遮挡
  if (Detail._composerRO) Detail._composerRO.disconnect();
  const syncScrollPad = () => {
    const sc = document.getElementById('d-scroll'), cm = body.querySelector('.d-composer');
    if (sc && cm && cm.isConnected) sc.style.paddingBottom = (cm.offsetHeight + 14) + 'px';
  };
  syncScrollPad();
  if (typeof ResizeObserver !== 'undefined') {
    Detail._composerRO = new ResizeObserver(syncScrollPad);
    const cm = body.querySelector('.d-composer');
    if (cm) Detail._composerRO.observe(cm);
  }
  // 正序模式默认定位到最新（面板每次渲染滚动都会重置，统一落到底部）
  if (App.state.settings.tlAsc) Detail.scrollBottom();
};

/* 状态胶囊原位同步（M1）：上传附件自动推进等路径只局部更新胶囊/菜单/infer pill，
   绝不调用 Detail.render 或 Detail.bind（避免重置 #d-scroll 滚动、抢焦点、丢未 blur 的标题输入）。
   结构不一致（canMenu 翻转、#d-wait-field 增删需求）留给下一次自然 Detail.render 处理。 */
Detail.syncStatusRowLocal = function (node) {
  if (!node || typeof document === 'undefined' || Detail.taskId !== node.id) return;
  const row = document.querySelector('.d-status-row');
  if (!row) return;
  const archLock = App.view === 'archived' || isInArchivedTree(node);
  const terminal = node.status === 'done' || node.status === 'dropped';
  const curLabel = STATUS_LABELS[node.status] || '进行中';
  const title = archLock ? '已归档事项不能修改状态，请先移出归档'
    : terminal ? `${curLabel}：点上方完成/放弃按钮可恢复`
    : '点击切换状态；进行中也可随工作动态自动判断';

  const dot = row.querySelector('.d-status-dot');
  if (dot) dot.className = `d-status-dot st-${node.status}`;
  const txt = row.querySelector('.d-status-txt');
  if (txt) txt.textContent = curLabel;
  const btn = row.querySelector('.d-status-btn');
  if (btn) btn.setAttribute('title', title);
  const opts = row.querySelectorAll('.d-status-opt');
  for (const opt of opts) {
    const st = opt.getAttribute('data-st');
    if (st !== 'doing' && st !== 'waiting') continue;
    const on = node.status === st;
    opt.textContent = (st === 'doing' ? '进行中' : '等待外部') + (on ? ' ✓' : '');
    opt.classList.toggle('on', on);
    opt.setAttribute('aria-selected', String(on));
  }
  const hint = row.querySelector('.d-status-hint');
  if (hint) hint.textContent = node.status === 'todo' ? '写备注/产物也会自动转为进行中' : '进行中可手动设置或随工作动态自动判断';

  // infer 提示 pill 直接原位增删（不与焦点位置挂钩，绝不回退 Detail.render）
  const inferEl = document.getElementById('d-status-infer');
  const shouldInfer = node.status_source === 'backfill' && (node.status === 'todo' || node.status === 'doing');
  if (!shouldInfer && inferEl) {
    if (inferEl.contains(document.activeElement) && btn && btn.focus) btn.focus(); // 焦点在待删按钮上时先移到状态胶囊
    if (inferEl.parentNode) inferEl.parentNode.removeChild(inferEl); else if (inferEl.remove) inferEl.remove();
  } else if (shouldInfer && !inferEl) {
    const html = statusInferHtml(node);
    if (typeof row.insertAdjacentHTML === 'function') {
      row.insertAdjacentHTML('beforeend', html);
    } else {
      // 无 insertAdjacentHTML 的环境（如 VM DOM 桩）：解析到临时容器后仅把 infer 子节点 append 到 row 尾部，不动既有子节点
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const nodes = Array.from(tmp.childNodes || (tmp.firstElementChild ? [tmp.firstElementChild] : []));
      nodes.forEach((n) => row.appendChild(n));
    }
    bindInferConfirmBtn(document.getElementById('d-status-confirm'), () => (typeof getTask === 'function' ? getTask(Detail.taskId) : null));
  }
};

/* 正序模式默认定位到最新：滚到时间轴底部 */
Detail.scrollBottom = function () {
  requestAnimationFrame(() => {
    const sc = document.getElementById('d-scroll');
    if (sc) sc.scrollTop = sc.scrollHeight;
  });
};

/* ---------- 时间轴节点 ---------- */
Detail.attachBodyHtml = function (ev) {
  const p = ev.payload || {};
  if (p.gone || !p.stored_name) { // 附件文件已随节点删除，留痕事件只展示元信息
    return `<div class="ev-acts"><span class="ev-file dim">📄 ${esc(p.name || '节点产物')}（文件已随节点删除）</span></div>`;
  }
  const url = window.api.attachURL(p.stored_name);
  const s = esc(p.stored_name);
  const links = `<span class="ev-link" data-stored="${s}">打开</span><span class="ev-link" data-stored="${s}" data-reveal="1" title="打开文件所在文件夹，可复制/另存">所在文件夹</span>`;
  if ((p.mime || '').startsWith('image/')) {
    return `<div class="ev-imgs"><img src="${url}" data-stored="${s}" draggable="false" title="点击打开原图"></div>
      <div class="ev-meta">${esc(p.name)} · ${fmtSize(p.size || 0)}</div>
      <div class="ev-acts">${links}</div>`;
  }
  return `<div class="ev-acts"><span class="ev-file" data-stored="${s}">📄 ${esc(p.name)} · ${fmtSize(p.size || 0)}</span></div>
    <div class="ev-acts">${links}</div>`;
};

/* 备注编辑卡片内部 HTML：startNoteEdit 局部替换与 evHtml 草稿重绘共用同一结构 */
function noteEditInnerHtml(evid, text) {
  const id = esc(evid);
  return `
    <textarea class="d-note" data-evid="${id}" style="min-height:72px">${esc(text)}</textarea>
    <div class="ev-edit-bar">
      <button class="ev-mini primary" data-act="note-save" data-evid="${id}">保存</button>
      <button class="ev-mini" data-act="note-cancel" data-evid="${id}">取消</button>
    </div>`;
}
/* 改时编辑态 span：只替换 .ev-time 内部，外层 <div class="ev-time" data-evid> 容器原样保留 */
function timeEditInnerHtml(evid, value) {
  const id = esc(evid);
  return `<span class="ev-time-edit">
    <input type="datetime-local" class="ev-time-input" data-evid="${id}" value="${esc(value)}">
    <button type="button" class="ev-mini primary" data-act="time-save" data-evid="${id}">保存</button>
    <button type="button" class="ev-mini" data-act="time-cancel" data-evid="${id}">取消</button>
  </span>`;
}
function timeInnerHtml(ev) {
  const canDel = ev.type === 'note.added' || ev.type === 'attachment.added'; // 备注与产物为用户添加的内容，可删除
  const echoMark = ev.origin !== 'user' ? '<span class="ev-echo-mark" title="非用户事件（回声/自动转移）">⚑</span> ' : '';
  return `${echoMark}<span class="ev-ts" data-act="edit-time" data-evid="${ev.id}" title="点击修改发生时间（occurred_at；录入时间 recorded_at 不变）">${fmtTs(Core.tsOf(ev))}</span><button type="button" class="ev-time-btn" data-act="edit-time" data-evid="${ev.id}" title="修改发生时间（补记/改时）">改时</button><button class="ev-hide" data-act="hide" data-evid="${ev.id}" title="隐藏此条动态">隐藏</button>${canDel ? `<button class="ev-del" data-act="del" data-evid="${ev.id}" title="删除此条动态">删除</button>` : ''}`;
}

Detail.evHtml = function (ev, isLast) {
  const noteDraft = Detail._noteDrafts.get(ev.id);
  const timeDraft = Detail._timeDrafts.get(ev.id);
  let bodyHtml = '';
  if (ev.type === 'note.added') {
    bodyHtml = noteDraft
      ? `<div class="ev-card">${noteEditInnerHtml(ev.id, noteDraft.text)}</div>`
      : `<div class="ev-card"><div class="ev-note-text" data-act="edit-note" data-evid="${ev.id}" title="点击编辑">${esc(ev.payload.text)}</div></div>`;
  } else if (ev.type === 'attachment.added') {
    bodyHtml = Detail.attachBodyHtml(ev);
  } else {
    const parentTitle = ev.parent_id && getTask(ev.parent_id) ? getTask(ev.parent_id).title : ev.payload.parent_title;
    bodyHtml = `<div class="ev-title">${esc(Core.evLabel(ev, parentTitle))}</div>`;
  }
  const timeHtml = timeDraft ? timeEditInnerHtml(ev.id, timeDraft.value) : timeInnerHtml(ev);
  return `<div class="ev ${Core.evCatOf(ev)}${ev.origin !== 'user' ? ' echo' : ''}${isLast ? ' last' : ''}">
    <span class="ev-dot"></span>
    ${bodyHtml}
    <div class="ev-time" data-evid="${ev.id}">${timeHtml}</div>
  </div>`;
};

/* 标题/备注引用胶囊：与 Detail.render 同一计算口径（可见备注 + 标题读时派生） */
function detailRefChips(node) {
  const visNotes = nodeEvents(node.id)
    .filter((ev) => !ev.hidden && evShowable(ev) && ev.type === 'note.added')
    .sort((a, b) => Core.tsOf(a) - Core.tsOf(b))
    .map((ev) => (ev.payload && ev.payload.text) || '');
  const refEnts = Core.collectNodeRefs(node.title, visNotes);
  return refEnts.map((ent) => ({
    url: ent.url, kind: ent.kind, label: Core.shortNamesForRefs([ent], refEnts)[0] || ent.url,
  }));
}
/* 返回引用胶囊 HTML：非空时输出原有完整 <div class="d-refs"> 结构，空时返回 '' */
function refChipsHtml(t) {
  const chips = Array.isArray(t) ? t : (t ? detailRefChips(t) : []);
  return chips.length ? `<div class="d-refs">${chips.map((r) => `<button type="button" class="d-ref-chip ${r.kind}" data-refurl="${esc(r.url)}" title="${esc(r.url)} · 点击用默认浏览器打开">${r.kind === 'pr' ? '⛓' : '🔗'} ${esc(r.label)}</button>`).join('')}</div>` : '';
}
/* R4 引用胶囊点击：初次 bind 与局部刷新 chips 后共用同一绑定 */
function bindRefChips(scope) {
  (scope || document).querySelectorAll(scope ? '.d-ref-chip' : '#detail-body .d-ref-chip').forEach((b) => {
    b.onclick = async () => {
      const url = b.dataset.refurl || '';
      if (!/^https?:\/\//i.test(url)) { toast('仅支持打开 http/https 链接'); return; }
      try {
        const r = await window.api.openExternal(url);
        if (r && r.ok === false) toast('无法打开链接：' + (r.error || '未知原因'));
      } catch (err) { toast('无法打开链接：' + (err.message || err)); }
    };
  });
}
/* 局部更新 #task-list 中该行 .t-wait 徽标（不重建列表 innerHTML，不摘除 mousedown 目标） */
function updateListWaitBadge(t) {
  if (!t || t.status !== 'waiting') return;
  const listBox = document.getElementById('task-list');
  if (!listBox) return;
  let row = null;
  for (const r of listBox.querySelectorAll('.task')) {
    if (r.dataset && r.dataset.id === t.id) { row = r; break; }
  }
  if (!row) return; // 搜索/标签筛选下行不在当前 DOM，待下次列表刷新自然渲染
  const meta = row.querySelector('.t-meta');
  if (!meta) return;
  const title = t.waiting_on ? '等待外部：' + t.waiting_on : '等待外部（未填写等待对象）';
  const text = t.waiting_on ? '⏸ 等待：' + t.waiting_on : '⏸ 等待外部';
  const badge = meta.querySelector('.t-wait');
  if (badge) {
    badge.title = title;
    badge.textContent = text;
  } else {
    const span = document.createElement('span');
    span.className = 't-wait';
    span.title = title;
    span.textContent = text;
    meta.appendChild(span);
  }
}

/* 局部增量同步当前详情时间轴（与 Detail.render 同一筛选/排序口径）：
   复用并原位保留所有已存在的 .ev 节点（不动 innerHTML、不摘除正在编辑或 mousedown 目标），只插入缺失事件、移除已消失事件、
   同步 .tl-count / .last / .drop-hint / .ev-restore。点击事件委托在 #d-scroll 上，新插入节点无需逐个重新绑定。 */
function syncDetailTimelineLocal(node) {
  if (!node || Detail.taskId !== node.id) return;
  const sc = document.getElementById('d-scroll');
  const tl = sc && sc.querySelector('.timeline');
  if (!tl) return;
  const all = nodeEvents(node.id).slice().sort((a, b) => Core.tsOf(a) - Core.tsOf(b));
  const visible = all.filter((ev) => !ev.hidden && evShowable(ev));
  const hiddenN = all.filter((ev) => ev.hidden && evShowable(ev)).length;
  const ordered = App.state.settings.tlAsc ? visible : visible.slice().reverse();

  const evidOf = (el) => {
    const t = el.querySelector && el.querySelector('.ev-time[data-evid]');
    return t ? t.dataset.evid : null;
  };
  const directByClass = (cls) => Array.from(tl.children).filter((el) => el.classList && el.classList.contains(cls));

  // 空态占位：有事件时移除，无事件时保证存在
  for (const hint of directByClass('drop-hint')) hint.remove();
  if (!ordered.length) {
    const hint = document.createElement('div');
    hint.className = 'drop-hint';
    hint.style.padding = '20px 0';
    hint.textContent = '该分类下暂无动态（试试上方开关）';
    tl.insertBefore(hint, tl.firstChild);
  }

  // 按事件 id 建索引（重复 id 的冗余旧节点归入待清理）
  const byId = new Map(), dup = [];
  for (const el of directByClass('ev')) {
    const id = evidOf(el);
    if (!id) { dup.push(el); continue; }
    if (byId.has(id)) dup.push(el); else byId.set(id, el);
  }
  dup.forEach((el) => el.remove());

  const desired = [];
  for (const ev of ordered) {
    let el = byId.get(ev.id) || null;
    if (el) byId.delete(ev.id);
    else {
      const tmp = document.createElement('div');
      tmp.innerHTML = Detail.evHtml(ev, false).trim();
      el = tmp.firstElementChild;
    }
    if (el) desired.push(el);
  }
  for (const el of byId.values()) el.remove(); // 已隐藏/删除/不在可见集合中的旧节点

  // 跳过模板换行产生的空白文本节点，只在元素节点间比较位置：否则已就位的 .ev 会被误判移位而 insertBefore 重插，导致内部输入框 blur 丢焦点
  const nextEl = (n) => { let x = n; while (x && x.nodeType !== 1) x = x.nextSibling; return x || null; };
  // 原位对账：只有位置不对的节点才 insertBefore 移动，已就位的节点完全不被触碰
  let prev = null;
  for (let i = 0; i < desired.length; i++) {
    const el = desired[i];
    const ref = prev ? nextEl(prev.nextSibling) : nextEl(tl.firstChild);
    if (el !== ref) tl.insertBefore(el, ref);
    el.classList.toggle('last', i === desired.length - 1);
    prev = el;
  }

  // 底部「已隐藏 N 条」提示条（unhide-all 由 #d-scroll 委托处理）
  let restore = directByClass('ev-restore')[0] || null;
  if (hiddenN) {
    if (!restore) { restore = document.createElement('div'); restore.className = 'ev-restore'; }
    const html = `已隐藏 ${hiddenN} 条动态 · <button data-act="unhide-all">显示全部</button>`;
    if (restore.innerHTML !== html) restore.innerHTML = html;
    if (restore.parentNode !== tl || restore !== tl.lastElementChild) tl.appendChild(restore);
  } else if (restore) {
    restore.remove();
  }

  const cnt = sc.querySelector('.tl-count');
  if (cnt) cnt.textContent = `${visible.length} 条`;
}

function waitFieldInnerHtml(node, archLock) {
  if (!node || node.status !== 'waiting') return '';
  if (node.waiting_on && Detail._waitEditId !== node.id) {
    return `<span class="d-wait-chip" id="d-wait-chip" tabindex="0" role="button" title="${archLock ? '已归档事项不能修改等待对象' : '点击修改等待对象（Enter 编辑，Esc 还原）'}"><span class="d-wait-chip-txt">⏸ ${esc(node.waiting_on)}</span>${archLock ? '' : '<button type="button" class="d-wait-chip-x" id="d-wait-clear" title="清除等待对象（状态仍为等待外部）">✕</button>'}</span>`;
  }
  return `<input type="text" id="d-waiting-on" value="${esc(node.waiting_on || '')}"
    placeholder="等待谁 / 什么（可选，回车或失焦保存）" maxlength="120"${archLock ? ' disabled' : ''} title="${archLock ? '已归档事项不能修改状态，请先移出归档' : '等待外部的原因或对象，可留空；回车或失焦保存'}">`;
}

/* ---------- 交互绑定 ---------- */
Detail.bind = function (taskId) {
  const get = () => getTask(taskId);
  const findEv = (evid) => App.state.eventLog.find((x) => x.id === evid);

  document.getElementById('d-close').onclick = () => { Detail.close(); renderList(); };

  const titleEl = document.getElementById('d-title');
  titleEl.addEventListener('blur', () => {
    const t = get(); if (!t) return;
    if (detailWriteLocked()) { titleEl.textContent = t.title; detailLockToast('当前处于写保护状态，未修改标题'); return; }
    const v = titleEl.textContent.trim();
    if (!v) { titleEl.textContent = t.title; return; }
    if (v === t.title) { titleEl.textContent = t.title; return; }
    logEvent('node.renamed', t.id, t.parentId || null, { from: t.title, to: v });
    t.title = v; save();
    // M4：局部更新该行标题文本，不调用 refresh()/Detail.render，避免摘除用户 mousedown 目标吞掉首击
    const listBox = document.getElementById('task-list');
    if (listBox) {
      for (const row of listBox.querySelectorAll('.task')) {
        if (row.dataset && row.dataset.id === t.id) {
          const titleText = row.querySelector('.t-title-text');
          if (titleText) titleText.textContent = v;
          break;
        }
      }
      // 搜索/标签筛选下找不到该行时不强行插入，留待下次筛选/列表刷新自然渲染
    }
    const slot = document.getElementById('d-refs-slot');
    if (slot) {
      const nextHtml = refChipsHtml(t);
      if (slot.innerHTML !== nextHtml) {
        slot.innerHTML = nextHtml;
        bindRefChips(slot);
      }
    }
    // 时间轴增量补入 node.renamed 等新事件（复用旧节点，不整棵重建）
    syncDetailTimelineLocal(t);
    // 实体视图（图谱节点标签 / 引用与提及 Tab）：推迟到当前事件循环之后刷新——blur 发生在 mousedown 阶段，
    // setTimeout(...,0) 会在 mouseup/click 派发完毕后才执行，因此即使内部重建面板/选择器 DOM 也不会吞掉触发 blur 的首击。
    if (App.view === 'entity') {
      setTimeout(() => { if (App.view === 'entity') renderList(); }, 0);
    }
  });
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { if (e.isComposing || e.keyCode === 229) return; e.preventDefault(); titleEl.blur(); } });

  document.getElementById('d-priority').onchange = (e) => {
    const t = get(); if (!t) return;
    if (detailWriteLocked()) { if (e && e.target) e.target.value = String(t.priority); detailLockToast('当前处于写保护状态，未修改优先级'); return; }
    if (App.view === 'archived' || isInArchivedTree(t)) {
      toast('已归档的事项不能修改优先级，请先移出归档'); Detail.render(t); return;
    }
    const old = PRIORITY[t.priority], v = Number(e.target.value);
    t.priority = v;
    logEvent('attr.echo', t.id, null, { field: 'priority', from: old, to: PRIORITY[v] }, { origin: 'system' }); // 整理动作：结构回声
    save(); refresh();
  };
  // 截止日期：onchange / 快捷 chip / ✕ 清除统一走 setDueVal（同值不发事件；归档函数层拦截并还原输入）
  const setDueVal = (v) => {
    const t = get(); if (!t) return false;
    if (detailWriteLocked()) {
      const dueEl = document.getElementById('d-due');
      if (dueEl) dueEl.value = t.due_at || '';
      detailLockToast('当前处于写保护状态，未修改截止日期');
      return false;
    }
    if (App.view === 'archived' || isInArchivedTree(t)) {
      toast('已归档的事项不能修改截止日期，请先移出归档'); Detail.render(t); return false;
    }
    v = v || null;
    if (v != null && !isValidDayStr(v)) { toast('截止日期格式无效'); Detail.render(t); return false; }
    if (v === (t.due_at || null)) return false;
    logEvent('due.changed', t.id, null, { from: t.due_at || null, to: v });
    t.due_at = v;
    save(); Detail.render(t); refresh();
    return true;
  };
  Detail.setDue = setDueVal; // 供面板内入口与测试调用（每次 bind 绑定当前 taskId）
  document.getElementById('d-due').onchange = (e) => setDueVal(e.target.value || null);
  document.querySelectorAll('#detail-body .due-chip').forEach((b) => {
    b.onclick = () => {
      const d = new Date(); d.setDate(d.getDate() + Number(b.dataset.dueoff || 0));
      setDueVal(dstr(d));
    };
  });
  const dueClear = document.getElementById('d-due-clear');
  if (dueClear) dueClear.onclick = () => setDueVal(null);
  document.getElementById('d-star').onclick = () => {
    const t = get(); if (!t) return;
    if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未修改高亮'); return; }
    if (App.view === 'archived' || isInArchivedTree(t)) {
      toast('已归档的事项不能修改高亮，请先移出归档'); Detail.render(t); return;
    }
    t.highlight = !t.highlight;
    logEvent('attr.echo', t.id, null, { field: 'highlight', from: !t.highlight, to: t.highlight }, { origin: 'system' });
    save(); Detail.render(t); refresh();
  };

  // R4 引用胶囊：仅用系统默认浏览器打开 http(s) 链接（主进程二次校验协议）
  bindRefChips();

  // 标签：回车添加，✕ 移除（整理动作，不记入事件日志）；输入草稿按 taskId 存 Map
  const tagAdd = document.getElementById('d-tag-add');
  tagAdd.addEventListener('input', () => {
    if (tagAdd.value) Detail._tagDrafts.set(taskId, tagAdd.value);
    else Detail._tagDrafts.delete(taskId);
  });
  tagAdd.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    const t = get(); if (!t) return;
    if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未添加标签'); return; }
    const v = tagAdd.value.trim();
    Detail._tagDrafts.delete(taskId);
    t.tags = t.tags || [];
    if (v && !t.tags.includes(v)) {
      t.tags.push(v);
      save(); refresh(); Detail.render(t);
    }
    const ninput = document.getElementById('d-tag-add');
    if (ninput) { ninput.value = ''; ninput.focus(); }
  });
  document.querySelectorAll('#detail-body [data-tagdel]').forEach((b) => {
    b.onclick = () => {
      const t = get(); if (!t) return;
      if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未移除标签'); return; }
      const v = b.dataset.tagdel;
      t.tags = (t.tags || []).filter((x) => x !== v);
      save(); refresh(); Detail.render(t);
    };
  });
  document.getElementById('d-complete').onclick = () => toggleComplete(taskId);
  document.getElementById('d-abort').onclick = () => toggleAbort(taskId);

  // 极简状态胶囊：菜单提供「进行中 / 等待外部」（当前项高亮，点当前项仅收起菜单），完成/放弃只走上方按钮
  const statusDd = document.getElementById('d-status-dd');
  const statusBtn = document.getElementById('d-status-btn');
  const statusMenu = document.getElementById('d-status-menu');
  if (statusDd && statusBtn && statusMenu) {
    const onMenuDocDown = (e) => { if (!statusDd.contains(e.target)) closeStatusMenu(); };
    const onMenuDocKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeStatusMenu(); statusBtn.focus(); }
    };
    function closeStatusMenu() {
      statusDd.classList.remove('open');
      statusMenu.classList.remove('open');
      statusBtn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', onMenuDocDown, true);
      document.removeEventListener('keydown', onMenuDocKey, true);
      if (Detail._closeStatusMenu === closeStatusMenu) Detail._closeStatusMenu = null;
    }
    Detail._closeStatusMenu = closeStatusMenu; // Detail.render / Detail.close 重绘或关闭时先清理旧监听
    statusBtn.onclick = () => {
      const willOpen = !statusMenu.classList.contains('open');
      closeStatusMenu();
      if (willOpen) {
        statusDd.classList.add('open');
        statusMenu.classList.add('open');
        statusBtn.setAttribute('aria-expanded', 'true');
        document.addEventListener('mousedown', onMenuDocDown, true);
        document.addEventListener('keydown', onMenuDocKey, true);
      }
    };
    statusMenu.querySelectorAll('.d-status-opt').forEach((btn) => {
      btn.onclick = () => {
        const to = btn.dataset.st;
        closeStatusMenu();
        if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未修改状态'); return; }
        const t = get(); if (!t) return;
        if (App.view === 'archived' || isInArchivedTree(t)) { toast('已归档的事项不能修改状态，请先移出归档'); return; }
        if (!Core.STATUSES.includes(to) || to === t.status) return;
        if (!changeStatus(t, to, 'manual', to === 'waiting' ? { waiting_on: t.waiting_on || null } : {})) return;
        save(); refresh(); Detail.render(getTask(taskId));
        if (to === 'waiting') {
          const w = document.getElementById('d-waiting-on');
          if (w) w.focus();
        }
      };
    });
  }
  // 等待对象（waiting_on）：参考 Material Input Chip + Slack 自定义状态——输入框为草稿态，Enter/失焦提交后收口为已提交 chip；
  // 点 chip 文字重编辑（预填选中）、Esc 还原 chip、chip 尾 ✕ 清除。所有更新只局部改 #d-wait-field / 横幅 / 对应时间轴文字，
  // 不整块 Detail.render，避免失焦提交时重建 DOM 抢走用户正要聚焦的备注框（#cmp-text）。
  let suppressWaitBlur = false; // 程序化替换输入框（Esc 取消/chip 重绘）时屏蔽其连带 blur，绝不误提交草稿
  function applyWaitVal(raw, focusMode) {
    const t = get(); if (!t || t.status !== 'waiting') return;
    if (App.view === 'archived' || isInArchivedTree(t)) return;
    if (detailWriteLocked()) {
      detailLockToast('当前处于写保护状态，未修改等待对象');
      Detail._waitEditId = null;
      renderWaitField(focusMode || 'none');
      return;
    }
    const v = String(raw || '').trim() || null;
    if (v === (t.waiting_on || null)) {
      Detail._waitEditId = null;
      renderWaitField(focusMode || 'none');
      return;
    }
    t.waiting_on = v;
    // 同步当前这段等待最近一次「设为等待中」事件的 waiting_on（与 foldStatus 同按 occurred_at 取末次；不新增事件）
    const scs = App.state.eventLog.filter((e) => e.type === 'status.changed' && e.node_id === t.id && e.payload && e.payload.to === 'waiting');
    const last = scs.sort((a, b) => Core.tsOf(a) - Core.tsOf(b)).pop();
    if (last) last.payload.waiting_on = v;
    Detail._waitEditId = null;
    save();
    updateListWaitBadge(t); // M4：只局部改该行 .t-wait 徽标，不重建 #task-list 吞掉失焦后的首击
    if (last) {
      const timeEl = document.querySelector(`.ev-time[data-evid="${last.id}"]`);
      const evTitle = timeEl && timeEl.closest('.ev') && timeEl.closest('.ev').querySelector('.ev-title');
      if (evTitle) evTitle.textContent = Core.evLabel(last);
    }
    renderWaitField(focusMode || (v ? 'chip' : 'input'));
  }
  function renderWaitField(focusTarget) {
    const box = document.getElementById('d-wait-field');
    if (!box) return;
    const t = get();
    suppressWaitBlur = true;
    try { box.innerHTML = t ? waitFieldInnerHtml(t, App.view === 'archived' || isInArchivedTree(t)) : ''; }
    finally { suppressWaitBlur = false; }
    bindWaitField();
    if (focusTarget === 'input') {
      const w = document.getElementById('d-waiting-on');
      if (w && !w.disabled) { w.focus(); try { w.select(); } catch (_) {} }
    } else if (focusTarget === 'chip') {
      const c = document.getElementById('d-wait-chip');
      if (c) c.focus();
    }
  }
  function bindWaitField() {
    const box = document.getElementById('d-wait-field');
    if (!box) return;
    const input = box.querySelector('#d-waiting-on');
    if (input) {
      input.addEventListener('blur', () => {
        if (suppressWaitBlur || !input.isConnected) return;
        // 失焦提交草稿并收成 chip（不主动抢焦点）；只局部刷新字段容器与横幅/对应时间轴文字，不动 #cmp-text 焦点
        applyWaitVal(input.value, 'none');
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          const v = input.value.trim();
          applyWaitVal(v, v ? 'chip' : 'input');
        } else if (e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation();
          Detail._waitEditId = null;
          renderWaitField(null);
          const target = document.getElementById('d-wait-chip') || document.getElementById('d-waiting-on');
          if (target) target.focus();
        }
      });
      return;
    }
    const chip = box.querySelector('#d-wait-chip');
    if (chip) {
      const startEdit = () => {
        const t = get(); if (!t || t.status !== 'waiting') return;
        if (App.view === 'archived' || isInArchivedTree(t)) { toast('已归档的事项不能修改状态，请先移出归档'); return; }
        Detail._waitEditId = t.id;
        renderWaitField('input');
      };
      chip.addEventListener('click', (e) => {
        if (e.target.closest('#d-wait-clear')) return;
        startEdit();
      });
      chip.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target === chip) { e.preventDefault(); startEdit(); }
      });
    }
    const clearBtn = box.querySelector('#d-wait-clear');
    if (clearBtn) clearBtn.onclick = (e) => { e.stopPropagation(); applyWaitVal('', 'input'); };
  }
  bindWaitField();

  bindInferConfirmBtn(document.getElementById('d-status-confirm'), get);
  const archBtn = document.getElementById('d-archive');
  if (archBtn) archBtn.onclick = () => { const t = get(); if (!t) return; if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未修改归档状态'); return; } setArchive(taskId, !t.archived); };
  document.getElementById('d-del').onclick = async () => {
    const t = get(); if (!t) return;
    const n = countDesc(t);
    const ok = await uiConfirm(`确定删除「${t.title}」吗？\n${n ? `其 ${n} 个分项将一并删除。\n` : ''}时间轴与附件（含附件文件）会一并删除。`, { okText: '删除', danger: true });
    if (ok) deleteNode(taskId);
  };

  // 时间轴分类开关 / 正逆序切换 / 系统回声审计开关（均持久化，全局生效）
  // 只绑详情面板内的按钮，避免覆盖「动态」视图同 class 的筛选 chip（否则 onclick + 事件委托双重翻转等于没点）
  document.querySelectorAll('#detail-body .tl-chip').forEach((chip) => {
    chip.onclick = () => {
      const k = chip.dataset.cat;
      App.tlFilter[k] = !App.tlFilter[k];
      Detail.render(get());
    };
  });
  document.querySelector('#detail-body .tl-order[data-act="tl-order"]').onclick = () => {
    if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未修改时间轴设置'); return; }
    App.state.settings.tlAsc = !App.state.settings.tlAsc;
    save();
    Detail.render(get());
    if (App.state.settings.tlAsc) Detail.scrollBottom(); // 切到正序时定位最新
  };
  document.querySelector('#detail-body [data-act="tl-echo"]').onclick = () => {
    if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未修改时间轴设置'); return; }
    App.state.settings.tlEcho = !App.state.settings.tlEcho;
    save();
    Detail.render(get());
  };

  // 时间轴内操作（委托）：编辑备注 / 隐藏 / 恢复 / 打开附件
  // 注：#d-scroll 每次 Detail.render 都随 body.innerHTML 重建，故在此 addEventListener 不会在同一节点上累加
  const scrollEl = document.getElementById('d-scroll');
  scrollEl.addEventListener('click', (e) => {
    const actEl = e.target.closest('[data-act]');
    const t = get(); if (!t) return;
    if (actEl) {
      const a = actEl.dataset.act;
      if (a === 'edit-note') { Detail.startNoteEdit(t, actEl.dataset.evid); return; }
      if (a === 'note-save' || a === 'note-cancel') { Detail.finishNoteEdit(t, a === 'note-save', actEl.dataset.evid); return; }
      if (a === 'edit-time') { Detail.startTimeEdit(taskId, actEl.dataset.evid); return; }
      if (a === 'time-save' || a === 'time-cancel') { Detail.finishTimeEdit(t, a === 'time-save', actEl.dataset.evid); return; }
      if (a === 'hide') {
        if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未修改隐藏状态'); return; }
        const ev = findEv(actEl.dataset.evid);
        if (ev) {
          const hadDraft = !!(Detail._noteDrafts && Detail._noteDrafts.has(ev.id));
          ev.hidden = true; save(); Detail.render(t); // render 只读 _noteDrafts，不清草稿 Map
          if (hadDraft) toast('备注已隐藏，未保存的草稿已保留（点「显示全部」后可继续编辑）');
        }
        return;
      }
      if (a === 'del') {
        const ev = findEv(actEl.dataset.evid);
        if (!ev) return;
        const doDel = () => {
          if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未删除该条记录'); return; }
          const curEv = findEv(ev.id); if (!curEv) return; // L12 幂等：事件已被首次删除时直接返回，不重复删文件/落盘/弹 toast
          const isFile = curEv.type === 'attachment.added' && curEv.payload.stored_name && !curEv.payload.gone;
          let delPromise = null, syncDelFail = false;
          if (isFile) { // 附件文件一并删除（stored_name 全局唯一，无他处引用）
            try {
              const r = window.api.deleteAttachment(curEv.payload.stored_name);
              delPromise = Promise.resolve(r); // 兼容返回非 Promise 的 mock
            } catch (_) { syncDelFail = true; }
          }
          App.state.eventLog = App.state.eventLog.filter((x) => x.id !== ev.id);
          Detail._noteDrafts.delete(ev.id); Detail._timeDrafts.delete(ev.id); // 同步清理该事件草稿
          if (isFile) saveNow(); else save(); // 删物理文件立即落盘状态，防止崩溃留下破图引用
          Detail.render(t); refresh(); // refresh 同步行内 📎/🗎 角标与动态计数
          if (syncDelFail) {
            toast('记录已移除，但附件文件删除失败（可能被占用），文件仍保留在磁盘');
          } else if (isFile && delPromise) {
            toast('已删除');
            delPromise
              .then((ok) => { if (ok === false) toast('记录已移除，但附件文件删除失败（可能被占用），文件仍保留在磁盘'); })
              .catch(() => { toast('记录已移除，但附件文件删除异常（可能被占用），文件仍保留在磁盘'); });
          } else {
            toast('已删除');
          }
        };
        if (ev.type === 'attachment.added' && !ev.payload.gone) {
          uiConfirm(`删除节点产物「${ev.payload.name}」？\n附件文件将一并从磁盘删除。`, { okText: '删除', danger: true })
            .then((ok) => { if (ok) doDel(); });
        } else if (ev.type === 'note.added') {
          uiConfirm('确定删除这条备注吗？删除后不可恢复。\n（若只是想从时间轴收起，可点「隐藏」，之后还能恢复。）', { okText: '删除', danger: true })
            .then((ok) => { if (ok) doDel(); });
        } else doDel();
        return;
      }
      if (a === 'unhide-all') {
        if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，未修改隐藏状态'); return; }
        nodeEvents(taskId).forEach((ev) => { ev.hidden = false; });
        save(); Detail.render(t);
        return;
      }
    }
    const hit = e.target.closest('[data-stored]');
    if (hit) {
      if (hit.hasAttribute('data-reveal')) window.api.revealAttachment(hit.dataset.stored);
      else window.api.openAttachment(hit.dataset.stored);
    }
  });
  // 草稿同步与改时键盘快捷键统一委托：evHtml 重绘生成的编辑框无需逐个重绑，且动态读取当前 taskId
  scrollEl.addEventListener('input', (e) => {
    const el = e.target;
    if (!el || !el.classList || !el.dataset) return;
    const evid = el.dataset.evid;
    if (!evid) return;
    if (el.classList.contains('d-note')) {
      const d = Detail._noteDrafts.get(evid);
      if (d) d.text = el.value;
    } else if (el.classList.contains('ev-time-input')) {
      const d = Detail._timeDrafts.get(evid);
      if (d) d.value = el.value;
    }
  });
  scrollEl.addEventListener('keydown', (e) => {
    const el = e.target;
    if (!el || !el.classList || !el.classList.contains('ev-time-input')) return;
    if (e.isComposing || e.keyCode === 229) return; // 输入法组合中 Enter/Escape 不提交不取消
    const evid = el.dataset.evid;
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault(); e.stopPropagation();
    const ev = findEv(evid);
    const task = (ev && getTask(ev.node_id)) || getTask(Detail.taskId) || null;
    Detail.finishTimeEdit(task, e.key === 'Enter', evid);
  });

  // ---------- 底部发布区 ----------
  // 草稿键控存 App._composerDrafts: Map<taskId, { text, backfillAt, open? }>；render 只读，仅在事件回调里 set/delete
  const composerDrafts = () => App._composerDrafts || (App._composerDrafts = new Map());
  const getCd = (create) => {
    const drafts = composerDrafts();
    let d = drafts.get(taskId);
    if (!d && create) { d = { text: '', backfillAt: '', open: false }; drafts.set(taskId, d); }
    return d || null;
  };
  const pruneCd = () => {
    if (!App._composerDrafts) return;
    const d = App._composerDrafts.get(taskId);
    if (d && !d.text && !d.backfillAt && !d.open) App._composerDrafts.delete(taskId);
  };
  const ta = document.getElementById('cmp-text');
  const bfToggle = document.getElementById('cmp-bf-toggle');
  const bfControls = document.getElementById('cmp-bf-controls');
  const bfInput = document.getElementById('cmp-bf-input');
  const syncBfToggle = () => {
    const cd = App._composerDrafts ? App._composerDrafts.get(taskId) : null;
    const v = (cd && cd.backfillAt) || '';
    const open = !!(cd && cd.open);
    bfToggle.textContent = v ? `🕐 补记：${v.slice(5).replace('T', ' ')}` : '🕐 补记时间';
    bfToggle.classList.toggle('has-val', !!v);
    bfControls.classList.toggle('hidden', !open);
  };
  bfToggle.onclick = () => {
    const cd = getCd(true);
    cd.open = !cd.open;
    bfControls.classList.toggle('hidden', !cd.open);
    pruneCd();
    if (cd.open) bfInput.focus();
  };
  bfInput.addEventListener('input', () => { getCd(true).backfillAt = bfInput.value; pruneCd(); syncBfToggle(); });
  bfInput.addEventListener('change', () => { getCd(true).backfillAt = bfInput.value; pruneCd(); syncBfToggle(); });
  document.getElementById('cmp-bf-now').onclick = () => {
    const cd = getCd(false);
    if (cd) { cd.backfillAt = ''; pruneCd(); }
    bfInput.value = ''; syncBfToggle(); ta.focus();
  };
  const publish = () => {
    if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，备注未发布（输入内容已保留）'); return; }
    const t = get(); if (!t) return;
    const box = document.getElementById('cmp-text');
    const v = box ? box.value.trim() : '';
    if (!v) return;
    // R3 补记：只设置该备注的 occurred_at（recorded_at 仍由 logEvent 写当前真实时间）
    const cd = App._composerDrafts ? App._composerDrafts.get(t.id) : null;
    const rawBf = bfInput ? bfInput.value : ((cd && cd.backfillAt) || '');
    let bfMs = null;
    const opts = {};
    if (rawBf) {
      bfMs = localDatetimeToMs(rawBf);
      if (bfMs == null) { toast('补记时间无效，请检查日期时间'); return; }
      opts.occurred_at = Core.isoFromMs(bfMs);
    }
    logEvent('note.added', t.id, t.parentId || null, { text: v }, opts); // 备注原文逐字存储；logEvent 内统一触发 todo→doing 与祖先链自动推进
    if (App._composerDrafts) App._composerDrafts.delete(t.id); // 发布成功清草稿（收起补记行并恢复当前时间）
    save(); refresh(); Detail.render(t);
    const nbox = document.getElementById('cmp-text');
    if (nbox) nbox.focus();
    if (bfMs != null && Core.dayOf(Core.isoFromMs(bfMs)) !== todayStr()) {
      const d = new Date(bfMs);
      toast(`已补记到 ${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}（可在对应日期动态中查看）`);
    }
  };
  ta.addEventListener('input', () => { getCd(true).text = ta.value; pruneCd(); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (e.isComposing || e.keyCode === 229) return; // 输入法选词回车不发布备注
      e.preventDefault(); publish();
    }
  });
  document.getElementById('cmp-send').onclick = publish;

  const fileEl = document.getElementById('d-file');
  document.getElementById('cmp-att').onclick = () => fileEl.click();
  fileEl.onchange = async () => { await Detail.uploadFiles(taskId, fileEl.files); fileEl.value = ''; };

  // 拖拽文件
  const panel = document.getElementById('detail');
  panel.ondragover = (e) => {
    if (App.dragId) return; // 事项树内部拖拽不在此处理
    e.preventDefault(); panel.classList.add('dragover');
  };
  panel.ondragleave = () => panel.classList.remove('dragover');
  panel.ondrop = async (e) => {
    panel.classList.remove('dragover');
    if (App.dragId) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length) {
      e.preventDefault();
      await Detail.uploadFiles(taskId, e.dataTransfer.files);
    }
  };
};

/* ---------- 备注节点编辑 ---------- */
Detail.startNoteEdit = function (task, evid) {
  const ev = App.state.eventLog.find((x) => x.id === evid); if (!ev) return;
  // 已处于编辑态：只聚焦，绝不冲掉正在输入的草稿
  const existing = document.querySelector(`#d-scroll textarea.d-note[data-evid="${CSS.escape(String(evid))}"]`);
  if (existing) { existing.focus(); return; }
  const textEl = document.querySelector(`#d-scroll .ev-note-text[data-evid="${CSS.escape(String(evid))}"]`);
  if (!textEl) return;
  const card = textEl.closest('.ev-card');
  if (!card) return;
  let draft = Detail._noteDrafts.get(evid);
  if (!draft) {
    draft = { taskId: ev.node_id || (task && task.id), text: ev.payload.text || '' };
    Detail._noteDrafts.set(evid, draft);
  }
  card.innerHTML = noteEditInnerHtml(evid, draft.text);
  const ta = card.querySelector('textarea.d-note');
  if (ta) {
    ta.focus();
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {}
  }
};

Detail.finishNoteEdit = function (task, doSave, evid) {
  // 按被点击按钮所属事件的 evid 精确定位它所在卡片的文本框：多条备注同时编辑互不影响（不用重复 id 全局查找）
  const ta = evid
    ? document.querySelector(`#d-scroll textarea.d-note[data-evid="${CSS.escape(String(evid))}"]`)
    : document.querySelector('#d-scroll textarea.d-note');
  const id = ta ? (ta.dataset.evid || evid) : evid;
  if (id) {
    if (doSave) {
      if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，备注修改未保存'); return; }
      const ev = App.state.eventLog.find((x) => x.id === id);
      const draft = Detail._noteDrafts.get(id);
      const val = ta ? ta.value : (draft ? draft.text : '');
      if (ev && val.trim()) ev.payload.text = val.trim(); // 静默更新，不额外记录事件
    }
    Detail._noteDrafts.delete(id); // 保存关闭或取消时清理该条草稿；其余并行草稿由 render 从 Map 恢复
  }
  save(); Detail.render(task);
};

/* ---------- 时间轴事件发生时间（occurred_at）内联改时（R3）----------
   只改 e.occurred_at，绝不改 recorded_at，也不新增任何事件；归档下允许改时间戳（属记录修正，不触发状态变更）。 */
Detail.startTimeEdit = function (taskId, evid) {
  const ev = App.state.eventLog.find((x) => x.id === evid); if (!ev) return;
  const row = document.querySelector(`#d-scroll .ev-time[data-evid="${CSS.escape(String(evid))}"]`);
  if (!row) return;
  const existing = row.querySelector('.ev-time-input');
  if (existing) { existing.focus(); return; } // 重复点击不冲掉正在输入的草稿
  let draft = Detail._timeDrafts.get(evid);
  if (!draft) {
    draft = { taskId: ev.node_id || taskId, value: toDatetimeLocalValue(ev.occurred_at) };
    Detail._timeDrafts.set(evid, draft);
  }
  // 保留外层 <div class="ev-time" data-evid> 容器；keydown（Enter/Escape）由 #d-scroll 统一委托处理
  row.innerHTML = timeEditInnerHtml(evid, draft.value);
  const inp = row.querySelector('.ev-time-input');
  if (inp) inp.focus();
};

Detail.finishTimeEdit = function (task, doSave, evid) {
  const inp = evid
    ? document.querySelector(`#d-scroll .ev-time-input[data-evid="${CSS.escape(String(evid))}"]`)
    : document.querySelector('#d-scroll .ev-time-input');
  const id = (inp && (inp.dataset.evid || evid)) || evid;
  if (doSave) {
    if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，时间修改未保存'); return; }
    const ev = App.state.eventLog.find((x) => x.id === id);
    const draft = id ? Detail._timeDrafts.get(id) : null;
    const value = inp ? inp.value : (draft ? draft.value : '');
    const ms = localDatetimeToMs(value);
    if (!ev || ms == null) { toast('发生时间无效，未保存'); return; } // 时间无效：保留草稿键与编辑框
    if (Core.tsOf(ev) !== ms) {
      ev.occurred_at = Core.isoFromMs(ms); // recorded_at 保持不变
      save(); refresh();
    }
  }
  if (id) Detail._timeDrafts.delete(id);
  // 防御外部传入残缺 { id }：只渲染带 children 且在索引/roots 中可查到的完整节点
  const lookupFullTask = (tid) => {
    if (!tid) return null;
    if (typeof getTask === 'function') {
      const t = getTask(tid);
      if (t && Array.isArray(t.children)) return t;
    }
    if (App.state && Array.isArray(App.state.roots)) {
      const stack = App.state.roots.slice();
      while (stack.length) {
        const n = stack.pop();
        if (n && n.id === tid) return Array.isArray(n.children) ? n : null;
        if (n && Array.isArray(n.children)) stack.push(...n.children);
      }
    }
    return null;
  };
  let target = (task && task.id && Array.isArray(task.children)) ? lookupFullTask(task.id) : null;
  if (!target) target = lookupFullTask(Detail.taskId);
  if (target) Detail.render(target);
  else {
    Detail.close();
    toast('事项已不存在，已关闭详情，未重绘残缺对象');
  }
};

/* ---------- 删除任务时批量清理草稿（app.js deleteNode 契约） ---------- */
Detail.pruneDraftsForTasks = function (idSet) {
  if (!idSet) return;
  const ids = idSet instanceof Set ? idSet : new Set(idSet);
  if (App._composerDrafts) {
    for (const id of ids) App._composerDrafts.delete(id);
  }
  for (const id of ids) Detail._tagDrafts.delete(id);
  for (const [evid, d] of Detail._noteDrafts) {
    if (d && ids.has(d.taskId)) Detail._noteDrafts.delete(evid);
  }
  for (const [evid, d] of Detail._timeDrafts) {
    if (d && ids.has(d.taskId)) Detail._timeDrafts.delete(evid);
  }
};

/* ---------- 上传附件 ---------- */
Detail.uploadFiles = async function (taskId, fileList) {
  const t = getTask(taskId); if (!t || !fileList || !fileList.length) return;
  if (detailWriteLocked()) { detailLockToast('当前处于写保护状态，附件未上传'); return; }
  let ok = 0, fail = 0, firstErr = '', abortedDeleted = false, abortedLocked = false;
  const taskGone = () => !getTask(taskId) || !App.index.has(taskId);
  for (const f of fileList) {
    if (detailWriteLocked()) { abortedLocked = true; break; }
    try {
      const buf = await f.arrayBuffer();
      if (taskGone()) { abortedDeleted = true; break; } // 写盘前守卫：任务已删，停止后续文件
      if (detailWriteLocked()) { abortedLocked = true; break; }
      const meta = await window.api.saveAttachment(f.name || '剪贴板图片.png', f.type || 'application/octet-stream', buf);
      const goneAfterSave = taskGone(), lockedAfterSave = detailWriteLocked();
      if (goneAfterSave || lockedAfterSave) {
        // 写盘窗口内任务被删或开启写锁：回滚刚落盘的物理文件，不记 attachment.added 事件
        try { await window.api.deleteAttachment(meta.storedName); } catch (_) { /* 回滚失败忽略，绝不产生 unhandledrejection */ }
        if (goneAfterSave) abortedDeleted = true; else abortedLocked = true;
        break;
      }
      const cur = getTask(taskId);
      logEvent('attachment.added', cur.id, cur.parentId || null, {
        name: meta.name, stored_name: meta.storedName, mime: meta.mime, size: meta.size,
      });
      save();
      ok++;
    } catch (err) {
      fail++;
      if (fail === 1) {
        const msg = err && (err.message || err);
        firstErr = msg != null && msg !== '' ? String(msg) : '未知错误';
      }
    }
  }
  refresh();
  // 仅当用户仍停留在该上传任务详情时才局部同步时间轴；切走/已删时绝不 Detail.render 抢占或关闭别人的详情
  const cur = getTask(taskId);
  if (Detail.taskId === taskId && cur) {
    syncDetailTimelineLocal(cur);
    // 焦点保守规则：仅原焦点在 body 或 #cmp-text 本身时才放回 #cmp-text，绝不抢输入框/按钮/contenteditable 焦点；写锁中止时不抢遮罩/弹窗焦点
    const ae = document.activeElement;
    if (!abortedLocked && (!ae || ae === document.body || ae.id === 'cmp-text')) {
      const ta = document.getElementById('cmp-text'); // 粘贴/选图后焦点回到输入框，便于连续操作
      if (ta) ta.focus();
    }
  }
  // M1：同步当前打开详情的状态胶囊/菜单/infer pill（纯原位幂等，也覆盖子项上传期间父项被自动推进而当前正打开父项的场景）
  const openNode = typeof getTask === 'function' ? getTask(Detail.taskId) : null;
  if (openNode) Detail.syncStatusRowLocal(openNode);
  if (abortedDeleted) {
    const extra = ok || fail ? `（已写入 ${ok} 个${fail ? `，${fail} 个失败` : ''}）` : '';
    toast(`任务已删除，已停止上传剩余附件${extra}`);
  } else if (abortedLocked) {
    const extra = ok || fail ? `（此前已处理 ${ok} 个${fail ? `，${fail} 个失败` : ''}）` : '';
    toast(`写保护已开启，已中止剩余附件上传${extra}`);
  } else if (fail) {
    if (ok > 0) toast(`已添加 ${ok} 个节点产物，${fail} 个失败：${firstErr}`);
    else toast(`附件保存失败（${fail} 个）：${firstErr}`);
  } else {
    toast(`已添加 ${ok} 个节点产物`);
  }
};
