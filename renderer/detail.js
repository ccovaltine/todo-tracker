/* ============ 事项追踪 - 详情面板（时间轴 + 底部发布区）============ */
'use strict';

const TL_CATS = [
  { key: 'attr',   label: '属性修改' },
  { key: 'status', label: '状态变更' },
  { key: 'sub',    label: '分项动态' },
  { key: 'file',   label: '节点产物' },
  { key: 'note',   label: '备注' },
];
function evCat(type) {
  if (type === 'note') return 'note';
  if (type.startsWith('subtask')) return 'sub';
  if (['complete', 'reopen', 'archive', 'restore', 'abort'].includes(type)) return 'status';
  if (type === 'attachment') return 'file';
  return 'attr'; // created/title/priority/due/highlight-*/tag/update
}

const Detail = { taskId: null };

Detail.close = function () {
  Detail.taskId = null;
  App.selectedId = null;
  document.getElementById('detail').classList.remove('open');
  document.getElementById('detail-empty').classList.remove('hidden');
  document.getElementById('detail-body').classList.add('hidden');
};

Detail.render = function (node) {
  const body = document.getElementById('detail-body');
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

  const visible = node.events.filter((ev) => ev.type !== 'today' && ev.type !== 'move' && !ev.hidden && App.tlFilter[evCat(ev.type)]);
  const hiddenN = node.events.filter((ev) => ev.hidden && App.tlFilter[evCat(ev.type)]).length;
  const doneKids = node.children.filter((k) => k.completed).length;
  const info = getInfo(node.id);

  body.innerHTML = `
    <div class="d-head">
      ${crumb}
      <div class="d-title-row">
        <div class="d-title ${node.aborted ? 'aborted' : ''}" contenteditable="plaintext-only" id="d-title">${esc(node.title)}</div>
        <button class="d-close" id="d-close" title="关闭">✕</button>
      </div>
      <div class="d-props">
        <span class="t-lvl" title="层级">第 ${info.level} 层</span>
        <select id="d-priority">
          ${[0, 1, 2].map((p) => `<option value="${p}" ${node.priority === p ? 'selected' : ''}>${PRIORITY[p]}优先级</option>`).join('')}
        </select>
        <input type="date" id="d-due" value="${node.dueDate}" title="截止日期">
        <button class="d-star ${node.highlight ? 'on' : ''}" id="d-star">${node.highlight ? '★' : '☆'} 高亮</button>
      </div>
      <div class="d-tags">
        <span class="d-tags-label">🏷 标签</span>
        ${(node.tags || []).map((t) => `<span class="tag-chip">${esc(t)}<button data-tagdel="${esc(t)}" title="移除标签">✕</button></span>`).join('')}
        <input id="d-tag-add" type="text" placeholder="添加标签" maxlength="12">
      </div>
      <div class="d-actions">
        <button class="btn primary" id="d-complete">${node.completed ? '↩ 恢复进行中' : '✓ 标记完成'}</button>
        <button class="btn" id="d-abort" title="未完成但无需再做，留痕可恢复">${node.aborted ? '↩ 撤销放弃' : '⊘ 标记放弃'}</button>
        ${node.status === 'archived'
          ? '<button class="btn warn" id="d-archive">↩ 移出归档</button>'
          : node.parentId ? '' : '<button class="btn" id="d-archive">▤ 归档</button>'}
        ${node.children.length ? `<span class="kids-done">分项 ${doneKids}/${node.children.length}</span>` : ''}
        <button class="btn danger" id="d-del" style="margin-left:auto">删除</button>
      </div>
    </div>

    <div class="d-scroll" id="d-scroll">
      <div class="tl-chips">
        <span class="tl-chips-label">时间轴</span>
        <button class="tl-order ${App.state.settings.tlAsc ? 'asc' : ''}" data-act="tl-order"
                title="切换时间轴排列方向">${App.state.settings.tlAsc ? '↑ 正序' : '↓ 逆序'}</button>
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
  const url = window.api.attachURL(ev.file.storedName);
  const s = esc(ev.file.storedName);
  const links = `<span class="ev-link" data-stored="${s}">打开</span><span class="ev-link" data-stored="${s}" data-reveal="1" title="打开文件所在文件夹，可复制/另存">所在文件夹</span>`;
  if ((ev.file.mime || '').startsWith('image/')) {
    return `<div class="ev-imgs"><img src="${url}" data-stored="${s}" draggable="false" title="点击打开原图"></div>
      <div class="ev-meta">${esc(ev.file.name)} · ${fmtSize(ev.file.size || 0)}</div>
      <div class="ev-acts">${links}</div>`;
  }
  return `<div class="ev-acts"><span class="ev-file" data-stored="${s}">📄 ${esc(ev.file.name)} · ${fmtSize(ev.file.size || 0)}</span></div>
    <div class="ev-acts">${links}</div>`;
};

Detail.evHtml = function (ev, isLast) {
  let bodyHtml = '';
  if (ev.type === 'note') {
    bodyHtml = `<div class="ev-card"><div class="ev-note-text" data-act="edit-note" data-evid="${ev.id}" title="点击编辑">${esc(ev.text)}</div></div>`;
  } else if (ev.type === 'attachment' && ev.file) {
    bodyHtml = Detail.attachBodyHtml(ev);
  } else {
    bodyHtml = `<div class="ev-title">${ev.text}</div>`;
  }
  const canDel = ev.type === 'note' || ev.type === 'attachment'; // 备注与产物为用户添加的内容，可删除
  return `<div class="ev ${evCat(ev.type)}${isLast ? ' last' : ''}">
    <span class="ev-dot"></span>
    ${bodyHtml}
    <div class="ev-time">${fmtTs(ev.ts)}<button class="ev-hide" data-act="hide" data-evid="${ev.id}" title="隐藏此条动态">隐藏</button>${canDel ? `<button class="ev-del" data-act="del" data-evid="${ev.id}" title="删除此条动态">删除</button>` : ''}</div>
  </div>`;
};

/* ---------- 交互绑定 ---------- */
Detail.bind = function (taskId) {
  const get = () => getTask(taskId);

  document.getElementById('d-close').onclick = () => { Detail.close(); renderList(); };

  const titleEl = document.getElementById('d-title');
  titleEl.addEventListener('blur', () => {
    const t = get(); if (!t) return;
    const v = titleEl.textContent.trim();
    if (v && v !== t.title) {
      addEvent(t, 'title', `修改标题：「${esc(t.title)}」→「${esc(v)}」`);
      t.title = v; save(); refresh();
    }
  });
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); titleEl.blur(); } });

  document.getElementById('d-priority').onchange = (e) => {
    const t = get(); if (!t) return;
    const old = PRIORITY[t.priority], v = Number(e.target.value);
    t.priority = v;
    addEvent(t, 'priority', `优先级：${old} → ${PRIORITY[v]}`);
    save(); refresh();
  };
  document.getElementById('d-due').onchange = (e) => {
    const t = get(); if (!t) return;
    const v = e.target.value;
    addEvent(t, 'due', v ? `设置截止日期：${v}` : `清除截止日期（原 ${t.dueDate || '无'}）`);
    t.dueDate = v; save(); Detail.render(t); refresh();
  };
  document.getElementById('d-star').onclick = () => {
    const t = get(); if (!t) return;
    t.highlight = !t.highlight;
    addEvent(t, t.highlight ? 'highlight-on' : 'highlight-off', t.highlight ? '设为高亮' : '取消高亮');
    save(); Detail.render(t); refresh();
  };

  // 标签：回车添加，✕ 移除（记入时间轴“属性修改”类）
  const tagAdd = document.getElementById('d-tag-add');
  tagAdd.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const t = get(); if (!t) return;
    const v = tagAdd.value.trim();
    t.tags = t.tags || [];
    if (v && !t.tags.includes(v)) {
      t.tags.push(v);
      addEvent(t, 'tag', `添加标签「${esc(v)}」`);
      save(); refresh(); Detail.render(t);
    }
    const ninput = document.getElementById('d-tag-add');
    if (ninput) { ninput.value = ''; ninput.focus(); }
  });
  document.querySelectorAll('[data-tagdel]').forEach((b) => {
    b.onclick = () => {
      const t = get(); if (!t) return;
      const v = b.dataset.tagdel;
      t.tags = (t.tags || []).filter((x) => x !== v);
      addEvent(t, 'tag', `移除标签「${esc(v)}」`);
      save(); refresh(); Detail.render(t);
    };
  });
  document.getElementById('d-complete').onclick = () => toggleComplete(taskId);
  document.getElementById('d-abort').onclick = () => toggleAbort(taskId);
  const archBtn = document.getElementById('d-archive');
  if (archBtn) archBtn.onclick = () => setArchive(taskId, getTask(taskId).status !== 'archived');
  document.getElementById('d-del').onclick = async () => {
    const t = get(); if (!t) return;
    const n = countDesc(t);
    const ok = await uiConfirm(`确定删除「${t.title}」吗？\n${n ? `其 ${n} 个分项将一并删除。\n` : ''}时间轴与附件（含附件文件）会一并删除。`, { okText: '删除', danger: true });
    if (ok) deleteNode(taskId);
  };

  // 时间轴分类开关 / 正逆序切换（持久化，全局生效）
  document.querySelectorAll('.tl-chip').forEach((chip) => {
    chip.onclick = () => {
      const k = chip.dataset.cat;
      App.tlFilter[k] = !App.tlFilter[k];
      Detail.render(get());
    };
  });
  document.querySelector('.tl-order').onclick = () => {
    App.state.settings.tlAsc = !App.state.settings.tlAsc;
    save();
    Detail.render(get());
    if (App.state.settings.tlAsc) Detail.scrollBottom(); // 切到正序时定位最新
  };

  // 时间轴内操作（委托）：编辑备注 / 隐藏 / 恢复 / 打开附件
  document.getElementById('d-scroll').addEventListener('click', (e) => {
    const actEl = e.target.closest('[data-act]');
    const t = get(); if (!t) return;
    if (actEl) {
      const a = actEl.dataset.act;
      if (a === 'edit-note') { Detail.startNoteEdit(t, actEl.dataset.evid); return; }
      if (a === 'note-save' || a === 'note-cancel') { Detail.finishNoteEdit(t, a === 'note-save'); return; }
      if (a === 'hide') {
        const ev = t.events.find((x) => x.id === actEl.dataset.evid);
        if (ev) { ev.hidden = true; save(); Detail.render(t); }
        return;
      }
      if (a === 'del') {
        const ev = t.events.find((x) => x.id === actEl.dataset.evid);
        if (!ev) return;
        const doDel = () => {
          if (ev.file && ev.file.storedName) {
            window.api.deleteAttachment(ev.file.storedName); // 附件文件一并删除（storedName 全局唯一，无他处引用）
          }
          t.events = t.events.filter((x) => x.id !== ev.id);
          save(); Detail.render(t); refresh(); // refresh 同步行内 📎/🗎 角标与动态计数
          toast('已删除');
        };
        if (ev.type === 'attachment' && ev.file) {
          uiConfirm(`删除节点产物「${ev.file.name}」？\n附件文件将一并从磁盘删除。`, { okText: '删除', danger: true })
            .then((ok) => { if (ok) doDel(); });
        } else doDel();
        return;
      }
      if (a === 'unhide-all') {
        t.events.forEach((ev) => { ev.hidden = false; });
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
    addEvent(t, 'note', v); // 备注作为时间轴节点（原文存储，渲染时转义）
    App._cmpDraft = { id: t.id, text: '' };
    save(); refresh(); Detail.render(t);
    const nbox = document.getElementById('cmp-text');
    if (nbox) nbox.focus();
  };
  ta.addEventListener('input', () => { App._cmpDraft.text = ta.value; });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); publish(); }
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
  const ev = task.events.find((x) => x.id === evid); if (!ev) return;
  const textEl = document.querySelector(`.ev-note-text[data-evid="${evid}"]`);
  if (!textEl) return;
  const card = textEl.closest('.ev-card');
  card.innerHTML = `
    <textarea class="d-note" id="ev-edit-area" data-evid="${evid}" style="min-height:72px">${esc(ev.text)}</textarea>
    <div class="ev-edit-bar">
      <button class="ev-mini primary" data-act="note-save" data-evid="${evid}">保存</button>
      <button class="ev-mini" data-act="note-cancel" data-evid="${evid}">取消</button>
    </div>`;
  const ta = document.getElementById('ev-edit-area');
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
};

Detail.finishNoteEdit = function (task, doSave) {
  const ta = document.getElementById('ev-edit-area');
  if (ta && doSave) {
    const ev = task.events.find((x) => x.id === ta.dataset.evid);
    if (ev && ta.value.trim()) ev.text = ta.value.trim(); // 静默更新，不额外记录事件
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
      addEvent(t, 'attachment', `添加节点产物：${meta.name}`, {
        storedName: meta.storedName, name: meta.name, mime: meta.mime, size: meta.size,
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
