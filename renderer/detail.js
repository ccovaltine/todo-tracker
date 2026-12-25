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

const Detail = { taskId: null };

Detail.close = function () {
  if (Detail._closeStatusMenu) Detail._closeStatusMenu();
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

  if (!App._cmpDraft || App._cmpDraft.id !== node.id) App._cmpDraft = { id: node.id, text: '' };

  // 面包屑路径
  const path = [];
  let e = App.index.get(node.id);
  while (e && e.parent) { path.unshift(e.parent.title); e = App.index.get(e.parent.id); }
  const crumb = path.length ? `<div class="d-crumb">${path.map(esc).join(' <i>›</i> ')} <i>›</i></div>` : '';

  const all = nodeEvents(node.id).slice().sort((a, b) => Core.tsOf(a) - Core.tsOf(b));
  const visible = all.filter((ev) => !ev.hidden && evShowable(ev));
  const hiddenN = all.filter((ev) => ev.hidden && evShowable(ev)).length;
  const doneKids = node.children.filter((k) => k.status === 'done').length;
  const info = getInfo(node.id);

  body.innerHTML = `
    <div class="d-head">
      ${crumb}
      <div class="d-title-row">
        <div class="d-title ${node.status === 'dropped' ? 'aborted' : ''}" contenteditable="plaintext-only" id="d-title">${esc(node.title)}</div>
        <button class="d-close" id="d-close" title="关闭">✕</button>
      </div>
      <div class="d-props">
        <span class="t-lvl" title="层级">第 ${info.level} 层</span>
        <select id="d-priority">
          ${[0, 1, 2].map((p) => `<option value="${p}" ${node.priority === p ? 'selected' : ''}>${PRIORITY[p]}优先级</option>`).join('')}
        </select>
        <input type="date" id="d-due" value="${node.due_at || ''}" title="截止日期">
        <button class="d-star ${node.highlight ? 'on' : ''}" id="d-star">${node.highlight ? '★' : '☆'} 高亮</button>
      </div>
      <div class="d-tags">
        <span class="d-tags-label">🏷 标签</span>
        ${(node.tags || []).map((t) => `<span class="tag-chip">${esc(t)}<button data-tagdel="${esc(t)}" title="移除标签">✕</button></span>`).join('')}
        <input id="d-tag-add" type="text" placeholder="添加标签" maxlength="12">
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
        ${node.children.length ? `<span class="kids-done">分项 ${doneKids}/${node.children.length}</span>` : ''}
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
          const infer = node.status_source === 'backfill' && (node.status === 'todo' || node.status === 'doing');
          const labels = { todo: '未开始', doing: '进行中', waiting: '等待外部', done: '已完成', dropped: '已放弃' };
          const curLabel = labels[node.status] || '进行中';
          const terminal = node.status === 'done' || node.status === 'dropped';
          const canMenu = !archLock && !terminal;
          // 极简状态胶囊：完成/放弃只由上方按钮改；菜单提供「进行中 / 等待外部」，当前项高亮
          const title = archLock ? '已归档事项不能修改状态，请先移出归档'
            : terminal ? `${curLabel}：点上方完成/放弃按钮可恢复`
            : '点击切换状态；进行中也可随工作动态自动判断';
          const inner = `<span class="d-status-dot st-${node.status}"></span><span>${curLabel}</span>${canMenu ? '<span class="d-status-caret">▾</span>' : ''}`;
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
            <input type="text" id="d-waiting-on" class="${node.status === 'waiting' ? '' : 'hidden'}" value="${esc(node.waiting_on || '')}"
                   placeholder="等待谁 / 什么（可选，回车或失焦保存）" maxlength="120"${archLock ? ' disabled' : ''} title="${archLock ? esc(title) : '等待外部的原因或对象，可留空；回车或失焦保存'}">
            ${infer ? '<span class="d-status-infer" id="d-status-infer">推断状态，请确认<button type="button" class="d-infer-ok" id="d-status-confirm" title="确认当前状态无误（不修改状态值）">确认</button></span>' : ''}`;
        })()}
      </div>
      <textarea id="cmp-text" placeholder="记录备注 / 进展，回车发布到时间轴（Shift+回车换行）">${esc(App._cmpDraft.text)}</textarea>
      <div class="cmp-bar">
        <button class="cmp-btn" id="cmp-att" title="选择文件添加节点产物（也可拖拽文件 / Ctrl+V 粘贴截图）">📎 节点产物</button>
        <span class="cmp-hint">回车发布 · 输入后自动清空</span>
        <button class="cmp-btn primary" id="cmp-send">发布 ↵</button>
      </div>
      <input type="file" id="d-file" multiple class="hidden">
    </div>
  `;
  Detail.bind(node.id);
  // 正序模式默认定位到最新（面板每次渲染滚动都会重置，统一落到底部）
  if (App.state.settings.tlAsc) Detail.scrollBottom();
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

Detail.evHtml = function (ev, isLast) {
  let bodyHtml = '';
  if (ev.type === 'note.added') {
    bodyHtml = `<div class="ev-card"><div class="ev-note-text" data-act="edit-note" data-evid="${ev.id}" title="点击编辑">${esc(ev.payload.text)}</div></div>`;
  } else if (ev.type === 'attachment.added') {
    bodyHtml = Detail.attachBodyHtml(ev);
  } else {
    const parentTitle = ev.parent_id && getTask(ev.parent_id) ? getTask(ev.parent_id).title : ev.payload.parent_title;
    bodyHtml = `<div class="ev-title">${esc(Core.evLabel(ev, parentTitle))}</div>`;
  }
  const canDel = ev.type === 'note.added' || ev.type === 'attachment.added'; // 备注与产物为用户添加的内容，可删除
  const echoMark = ev.origin !== 'user' ? '<span class="ev-echo-mark" title="非用户事件（回声/自动转移）">⚑</span> ' : '';
  return `<div class="ev ${Core.evCatOf(ev)}${ev.origin !== 'user' ? ' echo' : ''}${isLast ? ' last' : ''}">
    <span class="ev-dot"></span>
    ${bodyHtml}
    <div class="ev-time">${echoMark}${fmtTs(Core.tsOf(ev))}<button class="ev-hide" data-act="hide" data-evid="${ev.id}" title="隐藏此条动态">隐藏</button>${canDel ? `<button class="ev-del" data-act="del" data-evid="${ev.id}" title="删除此条动态">删除</button>` : ''}</div>
  </div>`;
};

/* ---------- 交互绑定 ---------- */
Detail.bind = function (taskId) {
  const get = () => getTask(taskId);
  const findEv = (evid) => App.state.eventLog.find((x) => x.id === evid);

  document.getElementById('d-close').onclick = () => { Detail.close(); renderList(); };

  const titleEl = document.getElementById('d-title');
  titleEl.addEventListener('blur', () => {
    const t = get(); if (!t) return;
    const v = titleEl.textContent.trim();
    if (v && v !== t.title) {
      logEvent('node.renamed', t.id, t.parentId || null, { from: t.title, to: v });
      t.title = v; save(); refresh();
    }
  });
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { if (e.isComposing || e.keyCode === 229) return; e.preventDefault(); titleEl.blur(); } });

  document.getElementById('d-priority').onchange = (e) => {
    const t = get(); if (!t) return;
    const old = PRIORITY[t.priority], v = Number(e.target.value);
    t.priority = v;
    logEvent('attr.echo', t.id, null, { field: 'priority', from: old, to: PRIORITY[v] }, { origin: 'system' }); // 整理动作：结构回声
    save(); refresh();
  };
  document.getElementById('d-due').onchange = (e) => {
    const t = get(); if (!t) return;
    const v = e.target.value || null;
    logEvent('due.changed', t.id, null, { from: t.due_at || null, to: v });
    t.due_at = v; save(); Detail.render(t); refresh();
  };
  document.getElementById('d-star').onclick = () => {
    const t = get(); if (!t) return;
    t.highlight = !t.highlight;
    logEvent('attr.echo', t.id, null, { field: 'highlight', from: !t.highlight, to: t.highlight }, { origin: 'system' });
    save(); Detail.render(t); refresh();
  };

  // 标签：回车添加，✕ 移除（整理动作，不记入事件日志）
  const tagAdd = document.getElementById('d-tag-add');
  tagAdd.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    const t = get(); if (!t) return;
    const v = tagAdd.value.trim();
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
  const waitInput = document.getElementById('d-waiting-on');
  const commitWaitingOn = () => {
    const t = get(); if (!t || t.status !== 'waiting') return;
    if (App.view === 'archived' || isInArchivedTree(t)) return;
    const v = waitInput.value.trim() || null;
    if (v === (t.waiting_on || null)) return;
    t.waiting_on = v;
    // 同步当前这段等待最近一次 status.changed 的 waiting_on，避免快照/折叠仍读到旧文本（不新增事件）
    const scs = App.state.eventLog.filter((e) => e.type === 'status.changed' && e.node_id === t.id);
    const last = scs.sort((a, b) => Core.tsOf(a) - Core.tsOf(b)).pop();
    if (last && last.payload && last.payload.to === 'waiting') last.payload.waiting_on = v;
    waitInput.value = v || '';
    save(); refresh();
  };
  waitInput.addEventListener('blur', commitWaitingOn);
  waitInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault(); commitWaitingOn(); waitInput.blur();
    } else if (e.key === 'Escape') { const t = get(); waitInput.value = (t && t.waiting_on) || ''; waitInput.blur(); }
  });

  const inferOk = document.getElementById('d-status-confirm');
  if (inferOk) inferOk.onclick = () => {
    const t = get(); if (!t || t.status_source !== 'backfill') return;
    t.status_source = 'user';
    save(); refresh(); Detail.render(t);
  };
  const archBtn = document.getElementById('d-archive');
  if (archBtn) archBtn.onclick = () => setArchive(taskId, !getTask(taskId).archived);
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
    App.state.settings.tlAsc = !App.state.settings.tlAsc;
    save();
    Detail.render(get());
    if (App.state.settings.tlAsc) Detail.scrollBottom(); // 切到正序时定位最新
  };
  document.querySelector('#detail-body [data-act="tl-echo"]').onclick = () => {
    App.state.settings.tlEcho = !App.state.settings.tlEcho;
    save();
    Detail.render(get());
  };

  // 时间轴内操作（委托）：编辑备注 / 隐藏 / 恢复 / 打开附件
  document.getElementById('d-scroll').addEventListener('click', (e) => {
    const actEl = e.target.closest('[data-act]');
    const t = get(); if (!t) return;
    if (actEl) {
      const a = actEl.dataset.act;
      if (a === 'edit-note') { Detail.startNoteEdit(t, actEl.dataset.evid); return; }
      if (a === 'note-save' || a === 'note-cancel') { Detail.finishNoteEdit(t, a === 'note-save', actEl.dataset.evid); return; }
      if (a === 'hide') {
        const ev = findEv(actEl.dataset.evid);
        if (ev) { ev.hidden = true; save(); Detail.render(t); }
        return;
      }
      if (a === 'del') {
        const ev = findEv(actEl.dataset.evid);
        if (!ev) return;
        const doDel = () => {
          const isFile = ev.type === 'attachment.added' && ev.payload.stored_name && !ev.payload.gone;
          if (isFile) window.api.deleteAttachment(ev.payload.stored_name); // 附件文件一并删除（stored_name 全局唯一，无他处引用）
          App.state.eventLog = App.state.eventLog.filter((x) => x.id !== ev.id);
          if (isFile) saveNow(); else save(); // 删物理文件立即落盘状态，防止崩溃留下破图引用
          Detail.render(t); refresh(); // refresh 同步行内 📎/🗎 角标与动态计数
          toast('已删除');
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

  // ---------- 底部发布区 ----------
  const ta = document.getElementById('cmp-text');
  const publish = () => {
    const t = get(); if (!t) return;
    const box = document.getElementById('cmp-text');
    const v = box ? box.value.trim() : '';
    if (!v) return;
    logEvent('note.added', t.id, t.parentId || null, { text: v }); // 备注原文逐字存储；logEvent 内统一触发 todo→doing 与祖先链自动推进
    App._cmpDraft = { id: t.id, text: '' };
    save(); refresh(); Detail.render(t);
    const nbox = document.getElementById('cmp-text');
    if (nbox) nbox.focus();
  };
  ta.addEventListener('input', () => { App._cmpDraft.text = ta.value; });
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
  const textEl = document.querySelector(`#d-scroll .ev-note-text[data-evid="${evid}"]`);
  if (!textEl) return;
  // 若该条备注已处于编辑态，不重复替换（避免点两次“编辑”把正在改的草稿冲掉）
  const oldCard = document.querySelector(`#d-scroll textarea.d-note[data-evid="${evid}"]`);
  if (oldCard) { oldCard.focus(); return; }
  const card = textEl.closest('.ev-card');
  card.innerHTML = `
    <textarea class="d-note" data-evid="${esc(evid)}" style="min-height:72px">${esc(ev.payload.text)}</textarea>
    <div class="ev-edit-bar">
      <button class="ev-mini primary" data-act="note-save" data-evid="${esc(evid)}">保存</button>
      <button class="ev-mini" data-act="note-cancel" data-evid="${esc(evid)}">取消</button>
    </div>`;
  const ta = card.querySelector('textarea.d-note');
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
};

Detail.finishNoteEdit = function (task, doSave, evid) {
  // 按被点击按钮所属事件的 evid 精确定位它所在卡片的文本框：多条备注同时编辑互不影响（不用重复 id 全局查找）
  const ta = evid
    ? document.querySelector(`#d-scroll textarea.d-note[data-evid="${CSS.escape(String(evid))}"]`)
    : document.querySelector('#d-scroll textarea.d-note');
  if (ta && doSave) {
    const ev = App.state.eventLog.find((x) => x.id === ta.dataset.evid);
    if (ev && ta.value.trim()) ev.payload.text = ta.value.trim(); // 静默更新，不额外记录事件
  }
  save(); Detail.render(task);
};

/* ---------- 上传附件 ---------- */
Detail.uploadFiles = async function (taskId, fileList) {
  const t = getTask(taskId); if (!t || !fileList || !fileList.length) return;
  for (const f of fileList) {
    try {
      const buf = await f.arrayBuffer();
      const meta = await window.api.saveAttachment(f.name || '剪贴板图片.png', f.type || 'application/octet-stream', buf);
      logEvent('attachment.added', t.id, t.parentId || null, {
        name: meta.name, stored_name: meta.storedName, mime: meta.mime, size: meta.size,
      });
      save();
    } catch (err) {
      toast('附件保存失败：' + (err.message || err));
    }
  }
  Detail.render(getTask(taskId)); refresh();
  const ta = document.getElementById('cmp-text'); // 粘贴/选图后焦点回到输入框，便于连续操作
  if (ta) ta.focus();
  toast(`已添加 ${fileList.length} 个节点产物`);
};
