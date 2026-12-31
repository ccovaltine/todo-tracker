/* ============ 事项追踪 - 树形列表 / 状态 / 拖拽 ============ */
'use strict';

const App = {
  state: { v: 3, roots: [], eventLog: [] },   // roots: 树形节点数组（每层 children 再嵌套，最深 3 层）；eventLog: 扁平事件日志（M1）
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
  _sumDrafts: new Map(),       // 动态手动总结草稿 Map<day, text>，按日缓存，保存成功/重新生成才清对应键
  _todayMark: null,            // 跨天检测
  tagFilter: { today: null, active: null, archived: null }, // 各视图的标签筛选（null = 全部；与折叠状态一样互相独立、仅内存不落盘）
  addingChild: null,            // 正在为其创建分项的节点 id
  dragId: null,
  tlFilter: { sub: true, status: true, file: true, attr: true, note: true },
  _composerDrafts: new Map(),  // 时间轴输入框草稿 Map<taskId, { text, backfillAt, open? }>（detail.js 读写）
  _saveTimer: null,
  _saveDirty: false,           // 自上次成功落盘以来是否有未写入 data.json 的修改
  _saveRev: 0,                 // 保存代数：异步写盘完成时仅当代数未变才清 _saveDirty
  _saveRetryTimer: null,       // 防抖写失败后的有限重试定时器
  _dataBlocked: false,          // 启动/重读数据门禁未通过时为 true：冻结一切渲染端落盘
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

/* ---------- 备份与恢复中心（每月独立全量快照，主进程复制到 userData/backups/YYYY-MM） ---------- */
function fmtBackupTime(iso) {
  try {
    const d = new Date(iso), p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch (e) { return ''; }
}
async function fetchBackupStatus() {
  try { return await window.api.backupStatus(); } catch (e) { return null; }
}

const BK_ICONS = {
  db: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/></svg>',
  close: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  folder: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
  cal: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  shield: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>',
  warn: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
};

let _backupTrapBound = false;
function ensureBackupTrap() {
  if (_backupTrapBound) return;
  _backupTrapBound = true;
  document.addEventListener('keydown', onBackupTrapKeydown); // 故意不传 true（bubble 阶段），与 :99 Esc 监听一致
}
function onBackupTrapKeydown(e) {
  if (!e || e.key !== 'Tab' || e.isComposing) return;
  const ov = document.getElementById('backup-ov');
  if (!ov || !ov.classList || !ov.classList.contains('show')) return;
  const cf = document.getElementById('confirm-ov');
  if (cf && cf.classList && cf.classList.contains('show')) return;
  const lp = document.getElementById('llm-pop');
  if (lp && lp.classList && !lp.classList.contains('hidden')) return;
  const btns = Array.from(ov.querySelectorAll('button')).filter((b) => !b.disabled);
  if (!btns.length) return;
  e.preventDefault();
  const active = document.activeElement;
  const idx = btns.indexOf(active);
  if (idx === -1) { const f = e.shiftKey ? btns[btns.length - 1] : btns[0]; if (f && f.focus) f.focus(); return; }
  const next = e.shiftKey ? (idx === 0 ? btns[btns.length - 1] : btns[idx - 1]) : (idx === btns.length - 1 ? btns[0] : btns[idx + 1]);
  if (next && next.focus) next.focus();
}

function closeBackupModal() {
  if (App._bkBusy) return; // 备份/恢复进行中不允许误关
  if (App._restoring) { toast('写保护尚未解除，请先点击「重新加载磁盘数据」'); return; } // 恢复后写锁未解除前不允许误关
  const ov = document.getElementById('backup-ov');
  if (ov) ov.classList.remove('show');
}

function renderBackupModal(st) {
  ensureBackupTrap();
  if (st) App._bkStatus = st;
  st = App._bkStatus;
  let ov = document.getElementById('backup-ov');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'backup-ov';
    ov.innerHTML = '<div class="bk-modal" role="dialog" aria-modal="true"></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', onBackupModalClick);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const cf = document.getElementById('confirm-ov');
      if (cf && cf.classList.contains('show')) return; // 上层确认框打开时不抢关备份弹窗
      if (ov.classList.contains('show')) closeBackupModal();
    });
  }
  ov.classList.add('show');
  const box = ov.querySelector('.bk-modal');
  const tab = App._bkTab || 'backup';
  const busy = !!App._bkBusy;

  const mInfo = st && st.monthInfo;
  const infoRows = st ? `
    <div class="bk-ov-row">
      <span class="bk-ov-label">本月备份（${esc(st.month)}）</span>
      <div class="bk-status-box">
        ${st.monthDone
          ? `<span class="bk-pill ok">✓ 已备份</span><span class="bk-ov-time">更新于 ${esc(fmtBackupTime(mInfo && mInfo.at))}</span>`
          : '<span class="bk-pill todo">待备份</span>'}
      </div>
    </div>
    <div class="bk-ov-row">
      <span class="bk-ov-label">自动备份</span>
      <span class="bk-ov-val">已开启 · 每月一次 · 历史月份永久保留</span>
    </div>
    <div class="bk-ov-row">
      <span class="bk-ov-label">存储位置</span>
      <span class="bk-path-txt" title="${esc(st.dir)}">${esc(st.dir)}</span>
      <button class="bk-open-btn" data-bk-act="open-dir" title="在资源管理器中打开">${BK_ICONS.folder}打开</button>
    </div>` : '<div class="bk-muted">正在读取备份信息…</div>';

  const reloadBannerHtml = App._bkErrNeedReload ? `<div style="margin:10px 0 4px;padding:10px 12px;border:1px solid #d97706;border-radius:8px;background:rgba(217,119,6,.08)">
    <div style="margin-bottom:8px;font-size:13px;line-height:1.6">自动保存与卸载保存已持续锁定（不会用当前内存覆盖磁盘）。磁盘数据真实状态需重新载入后才能确认。</div>
    <button class="bk-btn primary" data-bk-act="reload-from-disk">放弃当前内存，重新加载磁盘数据</button>
  </div>` : '';

  let bodyHtml = '', footHint = '', footBtns = '';
  if (tab === 'backup') {
    bodyHtml = `
      ${reloadBannerHtml}
      ${App._bkErr ? `<div class="bk-banner err">${esc(App._bkErr)}</div>` : ''}
      <div class="bk-sec-h">
        <span class="bk-sec-t">本月完整快照</span>
        <span class="bk-tag-note">独立物理副本，可直接拷贝使用</span>
      </div>
      <div class="bk-chips">
        <span class="bk-chip">事项与事件记录</span><span class="bk-chip">便签与图片</span>
        <span class="bk-chip">全部附件文件</span><span class="bk-chip">当日总结</span><span class="bk-chip">模型配置</span>
      </div>
      <p class="bk-desc">${st && st.monthDone
        ? `本月（${esc(st.month)}）已有一份完整备份。立即备份会先把当前最新修改保存到磁盘，再重新完整复制并替换本月备份文件夹；其他月份的历史备份不受影响。`
        : '点击右侧按钮立即创建本月的完整备份。月内再次手动备份会更新该月快照；进入下个月后会自动生成新的月度备份。'}</p>`;
    footHint = busy ? '正在备份中，请稍候…' : '备份文件保存在本地，所有历史快照永不自动删除';
    footBtns = `
      <button class="bk-btn" data-bk-act="close" ${busy || App._restoring ? 'disabled' : ''}>取消</button>
      <button class="bk-btn primary" data-bk-act="do-backup" ${busy || App._restoring || !st ? 'disabled' : ''}>${busy ? '<span class="bk-spin"></span>正在备份…' : (st && st.monthDone ? '立即备份（更新本月）' : '立即备份（新建）')}</button>`;
  } else {
    const list = (st && st.backups) || [];
    bodyHtml = `
      <div class="bk-banner warn">${BK_ICONS.warn}<div>恢复会将数据还原到所选备份的状态。开始前会<b>自动为当前数据创建一份「恢复前保险存档」</b>（下方带盾牌图标的条目），即使恢复错了也能随时还原回来。</div></div>
      ${App._bkErr ? `<div class="bk-banner err">${esc(App._bkErr)}</div>` : ''}
      ${reloadBannerHtml}
      ${busy ? '<div class="bk-banner info"><span class="bk-spin" style="border-color:rgba(127,127,127,.3);border-top-color:currentColor;margin-top:4px"></span><div>正在恢复数据并建立保险存档，完成后将自动重新载入界面…</div></div>' : ''}
      <div class="bk-list">
        ${list.length ? list.map((b) => `
          <div class="bk-item">
            <div class="bk-item-ico ${b.kind === 'pre-restore' ? 'shield' : ''}">${b.kind === 'pre-restore' ? BK_ICONS.shield : BK_ICONS.cal}</div>
            <div class="bk-item-l">
              <div class="bk-item-t">${esc(b.label)}</div>
              <div class="bk-item-meta">${esc(fmtBackupTime(b.at))} · 附件 ${b.attachmentCount} 个 · ${fmtSize(b.totalBytes)}</div>
            </div>
            <button class="bk-btn sm" data-bk-act="do-restore" data-id="${esc(b.id)}" ${busy || App._restoring ? 'disabled' : ''}>恢复</button>
          </div>`).join('') : '<div class="bk-empty">暂无可恢复的备份</div>'}
      </div>`;
    footHint = `共 ${list.length} 份可用备份存档`;
    footBtns = `<button class="bk-btn" data-bk-act="close" ${busy || App._restoring ? 'disabled' : ''}>关闭</button>`;
  }

  box.innerHTML = `
    <div class="bk-head">
      <div class="bk-ico">${BK_ICONS.db}</div>
      <div>
        <div class="bk-title">备份与恢复</div>
        <div class="bk-sub">完整独立的数据快照，安全守护事项、附件与总结</div>
      </div>
      <button class="bk-close" data-bk-act="close" title="关闭" ${busy || App._restoring ? 'disabled' : ''}>${BK_ICONS.close}</button>
    </div>
    <div class="bk-overview">${infoRows}</div>
    <div class="bk-tabs">
      <button class="bk-tab ${tab === 'backup' ? 'on' : ''}" data-bk-act="tab-backup">备份数据</button>
      <button class="bk-tab ${tab === 'restore' ? 'on' : ''}" data-bk-act="tab-restore">从备份恢复</button>
    </div>
    <div class="bk-body">${bodyHtml}</div>
    <div class="bk-foot">
      <span class="bk-foot-hint">${esc(footHint)}</span>
      <div class="bk-foot-btns">${footBtns}</div>
    </div>`;
}

async function onBackupModalClick(e) {
  const t = e.target.closest('[data-bk-act],[data-bkact]');
  if (!t) { if (e.target.id === 'backup-ov') closeBackupModal(); return; }
  const act = t.dataset.bkAct || t.dataset.bkact;
  if (act === 'reload-from-disk') { location.reload(); return; } // _restoring 保持 true，beforeunload 不写旧内存
  if (act === 'close') { closeBackupModal(); return; }
  if (act === 'open-dir') { if (window.api.backupOpenFolder) window.api.backupOpenFolder(); return; }
  if (App._bkBusy) return;
  if (act === 'tab-backup' || act === 'tab-restore') {
    App._bkTab = act === 'tab-backup' ? 'backup' : 'restore';
    App._bkErr = null; if (!App._restoring) App._bkErrNeedReload = false;
    renderBackupModal();
    const st = await fetchBackupStatus();
    if (st && document.getElementById('backup-ov')?.classList.contains('show')) renderBackupModal(st);
    return;
  }
  if (act === 'do-backup') {
    if (App._restoring) { toast('写保护尚未解除，请先点击「重新加载磁盘数据」'); return; }
    const st = App._bkStatus || {};
    const overwrite = !!st.monthDone;
    App._bkBusy = true; // 确认期间重入令牌（不调 renderBackupModal，避免假执行横幅与按钮被替换丢焦点）
    const yes = await uiConfirm(
      overwrite
        ? `确定要用当前最新数据更新本月备份（${st.month}）吗？\n\n将完整重新复制全部事项、附件图片、总结与配置，覆盖该月现有备份；其他历史月份保持不变。`
        : `确定要立即新建本月备份（${st.month}）吗？\n\n将完整复制全部事项、附件图片、总结与配置，生成一份独立的物理副本。`,
      { okText: overwrite ? '确认更新备份' : '开始备份' }
    );
    if (!yes) { App._bkBusy = false; return; }
    App._bkBusy = true; App._bkErr = null; if (!App._restoring) App._bkErrNeedReload = false; renderBackupModal();
    try {
      const saved = await saveNow(); // 先把防抖中的最新改动落盘
      if (saved !== true) {
        // 落盘失败或写冻结时绝不备份：否则会把未落盘的最新改动丢掉、甚至把旧盘数据当成最新数据备份
        App._bkErr = isWriteLocked()
          ? '当前处于写保护状态，已取消备份（避免把旧盘数据当成最新数据备份）'
          : '当前修改未能落盘（data.json 保存失败），已取消备份以防备份旧数据。请先处理磁盘写入问题后重试';
        toast(App._bkErr);
      } else {
        const r = await window.api.backupNow();
        if (r && r.ok) toast(`已完整备份到 backups\\${r.info.month}（附件 ${r.info.attachmentCount} 个）`);
        else App._bkErr = '备份未完成：' + ((r && r.error) || '未知原因');
      }
    } catch (err) { App._bkErr = '备份失败：' + (err.message || err); }
    App._bkBusy = false;
    const st2 = await fetchBackupStatus();
    renderBackupModal(st2);
    return;
  }
  if (act === 'do-restore') {
    if (App._restoring) { toast('写保护尚未解除，请先点击「重新加载磁盘数据」'); return; }
    let abandonedUnsaved = false;
    const id = t.dataset.id;
    const item = ((App._bkStatus && App._bkStatus.backups) || []).find((b) => b.id === id);
    const label = item ? item.label : id;
    App._bkBusy = true; // 确认期间重入令牌（不改 Tab/文案，不重绘）
    const yes = await uiConfirm(
      `确定要从「${label}」恢复数据吗？\n\n当前事项与模型配置将还原为该备份的内容（附件只补充/覆盖同名文件，不额外删除磁盘文件）。\n恢复前会自动为当前数据生成一份「恢复前保险存档」。\n\n恢复完成后应用将自动重新载入。`,
      { okText: '确认恢复', danger: true }
    );
    if (!yes) { App._bkBusy = false; return; }
    App._bkTab = 'restore'; App._bkBusy = true; App._bkErr = null; if (!App._restoring) App._bkErrNeedReload = false; renderBackupModal();
    // 恢复前先把防抖中的最新改动落盘，使主进程 pre-restore 保险存档包含最新状态；
    // 若当前处于 _dataBlocked 写冻结，saveNow 会因 isWriteLocked() 安全跳过（安全设计而非写失败），直接进恢复。
    if (!isWriteLocked()) {
      let saved = false;
      try { saved = await saveNow(); } catch (_) { saved = false; }
      if (saved !== true) {
        const goOn = await uiConfirm(
          '当前有未成功写入磁盘的修改（data.json 保存失败）。继续恢复会丢失这些未落盘的内存修改，且恢复前保险存档也无法包含它们。\n\n确定要放弃这部分未落盘修改并继续恢复吗？',
          { okText: '放弃未落盘修改并继续', danger: true }
        );
        if (!goOn) { App._bkBusy = false; renderBackupModal(App._bkStatus); return; } // 不置 _restoring、不调 backupRestore
        abandonedUnsaved = true;
      }
    }
    // 关键：恢复期间冻结渲染进程的自动/卸载落盘，防止内存旧状态把刚恢复的 data.json 覆盖回去
    App._restoring = true;
    clearTimeout(App._saveTimer); App._saveTimer = null;
    clearTimeout(App._saveRetryTimer); App._saveRetryTimer = null; App._saveDirty = false;
    try {
      const r = await window.api.backupRestore(id);
      if (r && r.ok) {
        toast('恢复成功，正在重新载入…');
        setTimeout(() => { location.reload(); }, 500);
        return; // 保持 App._restoring = true 直到 reload，阻止 beforeunload 保存旧内存
      }
      if (r && r.untouched === true) {
        App._bkBusy = false;
        if (!abandonedUnsaved) {
          App._restoring = false;
          App._bkErr = '恢复未完成：' + ((r && r.error) || '未知原因') + '。本次恢复未改动当前磁盘数据，可关闭窗口继续工作或另选备份。';
          App._bkErrNeedReload = false;
          toast('恢复未完成，当前数据未被改动');
        } else {
          App._restoring = true;
          App._bkErrNeedReload = true;
          App._bkErr = '恢复未完成：' + ((r && r.error) || '未知原因') + '。本次恢复未改动当前磁盘数据，但您已确认放弃未落盘修改；为安全起见仍保持写保护，请点击下方按钮重新加载磁盘数据后再继续工作。';
          toast('写保护未解除，请点击「重新加载磁盘数据」');
        }
        renderBackupModal();
        return;
      }
      if (r && r.rolledBack === true) {
        // 线上已回滚到恢复前快照，但当前内存仍是恢复前编辑态：保持写锁与显式重读设计，文案准确说明回滚状态。
        App._bkBusy = false;
        App._bkErr = '恢复未完成：' + ((r && r.error) || '未知原因') + '。线上数据已回滚到恢复前快照，当前内存仍为恢复前的编辑状态；请点击下方按钮重新加载磁盘数据，不要继续保存旧内存。';
        App._bkErrNeedReload = true;
        toast('恢复未完成，已保护原数据（详见弹窗说明）');
        renderBackupModal();
        return;
      }
      // 回滚未完成（或返回结果异常）：线上可能是半恢复混合态，绝不解除写锁，交用户显式重读磁盘
      App._bkErr = '恢复失败且自动回滚未完成：' + ((r && r.error) || '未知原因') + ((r && r.rollbackError) ? '（回滚未完成项：' + r.rollbackError + '）' : '') + '。已保持写保护，不会自动保存覆盖磁盘。';
      App._bkErrNeedReload = true;
    } catch (err) {
      // IPC 异常时无法确认主进程是否已执行 rename：按「未知结果」保守保持写冻结
      App._bkErr = '恢复过程通信异常，恢复结果未知：' + ((err && err.message) || err) + '。已保持写保护，请重新加载磁盘数据确认。';
      App._bkErrNeedReload = true;
    }
    App._bkBusy = false;
    renderBackupModal();
  }
}

function openBackupModal() {
  App._bkTab = 'backup';
  App._bkErr = null;
  if (!App._restoring) App._bkErrNeedReload = false;
  App._bkBusy = false;
  App._bkStatus = null;
  renderBackupModal();
  fetchBackupStatus().then((st) => { if (st && document.getElementById('backup-ov')?.classList.contains('show')) renderBackupModal(st); });
}

function bindBackupUI() {
  const btn = document.getElementById('backup-btn');
  if (btn) btn.addEventListener('click', openBackupModal);
}

/* ---------- 应用内异步确认弹窗 ----------
   替代同步 confirm()：Electron 下同步对话框会阻塞渲染进程，
   关闭后 Windows 原生焦点可能卡死（点击/输入失效），故全部改为不阻塞的应用内弹窗 */
let _activeConfirmDone = null;
function uiConfirm(msg, opts = {}) {
  if (_activeConfirmDone) { const prev = _activeConfirmDone; _activeConfirmDone = null; prev(false); }
  return new Promise((resolve) => {
    let ov = document.getElementById('confirm-ov');
    if (!ov) { ov = document.createElement('div'); ov.id = 'confirm-ov'; document.body.appendChild(ov); }
    const prevFocus = (document.activeElement && document.activeElement !== document.body && !ov.contains(document.activeElement))
      ? document.activeElement : null;
    ov.innerHTML = `
      <div class="cf-box">
        <div class="cf-msg">${esc(msg)}</div>
        <div class="cf-bar">
          <button class="cf-btn" data-r="0">取消</button>
          <button class="cf-btn ${opts.danger ? 'danger' : 'primary'}" data-r="1">${esc(opts.okText || '确定')}</button>
        </div>
      </div>`;
    ov.classList.add('show');
    let settled = false;
    const btnList = () => Array.from(ov.querySelectorAll('.cf-btn')).filter((b) => !b.disabled);
    const done = (v) => {
      if (settled) return;
      settled = true;
      if (_activeConfirmDone === done) _activeConfirmDone = null;
      ov.classList.remove('show');
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn, true);
      if (prevFocus && prevFocus !== document.body && prevFocus.isConnected !== false && !prevFocus.disabled && !ov.contains(prevFocus) && typeof prevFocus.focus === 'function') {
        try { prevFocus.focus(); } catch (_) {}
      }
      resolve(v);
    };
    const onKey = (e) => {
      if (settled) return;
      if (e.key === 'Tab') {
        const b = btnList();
        if (!b.length) return;
        e.preventDefault();
        e.stopPropagation();
        const idx = b.indexOf(document.activeElement);
        const next = idx === -1 ? (e.shiftKey ? b[b.length - 1] : b[0])
          : (e.shiftKey ? (idx === 0 ? b[b.length - 1] : b[idx - 1]) : (idx === b.length - 1 ? b[0] : b[idx + 1]));
        if (next && next.focus) next.focus();
        return;
      }
      if (e.key !== 'Escape') return;
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      done(false);
    };
    const onFocusIn = (e) => {
      if (settled || !ov.classList.contains('show')) return;
      if (!e || !e.target || ov.contains(e.target)) return;
      const ok = ov.querySelector('.cf-btn.primary, .cf-btn.danger') || btnList()[0];
      if (ok && ok.focus) ok.focus();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    ov.querySelectorAll('.cf-btn').forEach((b) => { b.onclick = () => done(b.dataset.r === '1'); });
    ov.onclick = (e) => { if (e.target === ov) done(false); };
    _activeConfirmDone = done;
    const ok = ov.querySelector('.cf-btn.primary, .cf-btn.danger');
    if (ok) ok.focus();
  });
}

/* ---------- 持久化 ---------- */
let _lastSaveErrAt = 0;
function onSaveFail(err) {
  console.error('[迹序] data.json 保存失败：', err);
  const now = Date.now();
  if (now - _lastSaveErrAt > 5000) {
    _lastSaveErrAt = now;
    toast('保存失败：无法写入 data.json（' + ((err && err.message) || String(err)) + '）。修改仍在内存中，后续保存或解除写保护后关窗时会再次尝试写入');
  }
  return false;
}
function isWriteLocked() { return !!(App._restoring || App._dataBlocked); }
function saveNow() { // 立即落盘（物理删除附件文件等不可撤销动作后调用，避免先删文件后落盘的窗口期）
  clearTimeout(App._saveTimer);
  App._saveTimer = null;
  App._noteTextCache = null;
  if (isWriteLocked()) return Promise.resolve(false);
  clearTimeout(App._saveRetryTimer); App._saveRetryTimer = null;
  App._saveDirty = true;
  const rev = App._saveRev = (App._saveRev || 0) + 1;
  let p;
  try { p = window.api.saveData(App.state); } catch (e) { p = Promise.reject(e); }
  return Promise.resolve(p).then((r) => {
    if (r === false) { onSaveFail(new Error('saveData returned false')); return false; }
    if (App._saveRev === rev) App._saveDirty = false;
    return true;
  }).catch((e) => { onSaveFail(e); return false; });
}
function save() {
  App._noteTextCache = null;
  if (isWriteLocked()) return;
  App._saveDirty = true;
  const rev = App._saveRev = (App._saveRev || 0) + 1;
  App._saveRetryLeft = 2;
  clearTimeout(App._saveRetryTimer);
  App._saveRetryTimer = null;
  clearTimeout(App._saveTimer);
  App._saveTimer = setTimeout(() => {
    App._saveTimer = null;
    if (isWriteLocked()) return;
    let p;
    try { p = window.api.saveData(App.state); } catch (e) { p = Promise.reject(e); }
    Promise.resolve(p).then((r) => {
      if (r === false) throw new Error('saveData returned false');
      if (App._saveRev === rev) App._saveDirty = false;
      clearTimeout(App._saveRetryTimer);
      App._saveRetryTimer = null;
    }).catch((e) => { onSaveFail(e); scheduleSaveRetry(); });
  }, 250);
}
// 仅防抖写失败后的有限重试（最多 2 次，2000ms 间隔）；绝不挂在 onSaveFail 或 saveNow 失败分支
function scheduleSaveRetry() {
  if (App._saveRetryTimer || !App._saveDirty || isWriteLocked() || !(App._saveRetryLeft > 0)) return;
  App._saveRetryLeft -= 1;
  App._saveRetryTimer = setTimeout(() => {
    App._saveRetryTimer = null;
    if (!App._saveDirty || isWriteLocked()) return;
    const rev = App._saveRev;
    let p;
    try { p = window.api.saveData(App.state); } catch (e) { p = Promise.reject(e); }
    Promise.resolve(p).then((r) => {
      if (r === false) throw new Error('saveData returned false');
      if (App._saveRev === rev) App._saveDirty = false;
    }).catch(() => { if (App._saveDirty) scheduleSaveRetry(); });
  }, 2000);
}
// 卸载/刷新前把还挂在防抖或写失败待重试的改动立刻落盘（尽力而为的兜底）
window.addEventListener('beforeunload', () => {
  if (isWriteLocked()) return;
  if (!App._saveTimer && !App._saveDirty) return;
  App._noteTextCache = null;
  if (window.api && typeof window.api.saveDataSync === 'function') {
    clearTimeout(App._saveTimer);
    App._saveTimer = null;
    clearTimeout(App._saveRetryTimer);
    App._saveRetryTimer = null;
    try {
      const ok = window.api.saveDataSync(App.state);
      if (ok === false) console.error('[迹序] beforeunload 同步保存失败：返回 false');
      else App._saveDirty = false;
    } catch (e) {
      console.error('[迹序] beforeunload 同步保存异常：', e);
    }
  } else {
    saveNow();
  }
});

/* ---------- 事件日志（M1：扁平 eventLog，spec §2.3）----------
   一个用户动作 = 恰好一条 origin=user 事件；结构回声（priority/highlight 等）一律
   attr.echo + origin=system，默认不出现在动态流、统计与总结输入。动态流排序与
   coverage 一律使用 occurred_at（occurred_at 支持补记/改时，recorded_at 写入后不可变，R3）。 */
function logEvent(type, nodeId, parentId, payload, opts = {}) {
  const e = {
    id: uid(), type,
    origin: opts.origin || 'user',
    occurred_at: opts.occurred_at || Core.isoNow(),
    recorded_at: Core.isoNow(),
    node_id: nodeId,
    parent_id: parentId != null ? parentId : null,
    payload: payload || {},
  };
  App.state.eventLog.push(e);
  const n = getTask(nodeId);
  if (n) n.updatedAt = Date.now();
  // 工作痕迹驱动状态（用户已确认规则）：写备注 / 添加节点产物 → 自身 todo→doing 并沿祖先链向上推进。
  // 只挂钩这两类事件，changeStatus 产生的 status.changed 不会再次触发，递归安全。
  if (!isWriteLocked() && (type === 'note.added' || type === 'attachment.added')) {
    autoStartByActivity(n, type === 'note.added' ? 'auto_first_note' : 'auto_activity');
  }
  return e;
}

/* 节点在事件日志中的全部事件（含挂在被删子树根上、按 parent_id 归入本节点时间轴的 node.deleted） */
function nodeEvents(id) {
  return App.state.eventLog.filter((e) => e.node_id === id || (e.type === 'node.deleted' && e.parent_id === id));
}

/* 某日可见 user 事件（回声与手动隐藏的默认不可见口径，供动态视图/统计/总结） */
const dayEvents = (day) => Core.dayUserEvents(App.state.eventLog, day);

/* 状态流转（R2）：字段 + 事件一起写。自动转移只发生在非终态之间（origin=auto）：
   有备注/节点产物 → todo→doing（含沿祖先链向上推进）；done / dropped 只能由用户显式设置 */
function changeStatus(t, to, trigger, opts = {}) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未修改状态'); return false; }
  if (!t || App.view === 'archived' || isInArchivedTree(t)) { // 函数层同样锁定归档事项状态
    toast('已归档的事项不能修改状态，请先移出归档');
    return false;
  }
  const from = t.status;
  t.status = to;
  t.status_source = opts.origin === 'auto' ? 'auto' : 'user';
  t.completedAt = to === 'done' ? Date.now() : null;
  t.abortedAt = to === 'dropped' ? Date.now() : null;
  const payload = { from, to, trigger };
  if (to === 'waiting') {
    const w = opts.waiting_on !== undefined ? opts.waiting_on : t.waiting_on;
    t.waiting_on = (w == null || String(w).trim() === '') ? null : String(w).trim();
    payload.waiting_on = t.waiting_on;
  } else t.waiting_on = null;
  logEvent('status.changed', t.id, t.parentId || null, payload, opts);
  // 手动开始 / 完成子项同样说明父项已在推进，沿祖先链向上推进未开始的父项
  if (trigger === 'manual' && (to === 'doing' || to === 'done')) autoStartAncestors(t);
  return true;
}

/* 沿祖先链向上自动推进：遇到已完成/放弃、已手动设为等待中或手动设为未开始的父项即停；
   只改 status='todo' 的祖先（等待中/终态绝不自动覆盖），自动写入 origin='auto' 不进动态流与统计 */
function autoStartAncestors(node) {
  if (!node || App._restoring || App.view === 'archived') return;
  let e = App.index.get(node.id);
  const seen = new Set([node.id]);
  while (e && e.parent) {
    const p = e.parent;
    if (seen.has(p.id)) break;
    seen.add(p.id);
    if (p.archived || isInArchivedTree(p) || Core.isTerminal(p.status) || p.status === 'waiting') break;
    if (p.status === 'todo') {
      if (p.status_source === 'user') break; // 用户显式设为「未开始」的父项是边界
      changeStatus(p, 'doing', 'auto_activity', { origin: 'auto' });
    }
    e = App.index.get(p.id);
  }
}

/* 备注 / 节点产物落日志后的自动开始：首条备注保持 R2 原语义（自身 todo 必转 doing）；
   产物使自身 todo→doing 仅限非手动锁定的 todo；随后统一向上推进祖先链 */
function autoStartByActivity(node, ownTrigger) {
  if (!node || App._restoring || App.view === 'archived' || isInArchivedTree(node)) return;
  if (node.status === 'todo' && (ownTrigger === 'auto_first_note' || node.status_source !== 'user')) {
    changeStatus(node, 'doing', ownTrigger, { origin: 'auto' });
  }
  autoStartAncestors(node);
}

/* 幂等补齐：非归档、非手动锁定为未开始的 todo 父项，若已有进行中或已完成的后代子项，
   说明工作早已推进（例如子项在本功能上线前已完成），加载时自动推进为 doing 并写 origin=auto 回声事件。
   返回本次推进的父项个数。 */
function reconcileAutoStartParents() {
  if (App._restoring || App.view === 'archived') return 0;
  let changed = 0;
  const hasStartedDesc = (n) => (n.children || []).some((c) => !!c && (c.status === 'doing' || c.status === 'done' || hasStartedDesc(c)));
  (function walk(list) {
    for (const n of list || []) {
      if (n.status === 'todo' && n.status_source !== 'user' && !isInArchivedTree(n) && hasStartedDesc(n)) {
        if (changeStatus(n, 'doing', 'auto_activity', { origin: 'auto' })) changed++;
      }
      walk(n.children);
    }
  })(App.state.roots || []);
  return changed;
}

/* ---------- 树操作 ---------- */

function buildIndex() {
  App.index.clear();
  (function walk(list, parent, level, anc) {
    for (const n of (Array.isArray(list) ? list : [])) {
      if (!n || typeof n !== 'object' || anc.has(n)) continue;
      if (!Array.isArray(n.children)) n.children = [];
      App.index.set(n.id, { node: n, parent, level });
      const next = new Set(anc); next.add(n);
      walk(n.children, n, level + 1, next);
    }
  })(App.state.roots, null, 1, new Set());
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
/* 节点自身或祖先链上是否存在已归档主项（归档只标主项，子项需要按祖先判定归档约束） */
function isInArchivedTree(n) {
  if (!n) return false;
  if (n.archived) return true;
  let e = App.index.get(n.id);
  while (e && e.parent) { if (e.parent.archived) return true; e = App.index.get(e.parent.id); }
  return false;
}
/* 非终态（非 done/dropped）后代列表：用于「有未完成子项不能归档」判定 */
function unfinishedDescendants(n) {
  const out = [];
  (function walk(list) { for (const c of list || []) { if (!Core.isTerminal(c.status)) out.push(c); walk(c.children); } })(n.children || []);
  return out;
}

/* 拖拽移动合法性统一判定：UI 提示与业务层 moveNode 共用同一口径。
   领域不变量：archived === true 只属于顶层主项（parentId === null）；非顶层子项的归档表现由祖先派生。
   因此允许「未归档子项（!n.archived）从归档树内移出到非归档父容器/顶层空白处」作为脱离归档的恢复通道，
   但自身 archived=true 的节点、已归档视图、以及移入归档树均拒绝。 */
function canMoveNode(dragId, targetId, mode) {
  if (isWriteLocked()) return { ok: false, reason: '当前处于写保护状态，未移动事项' };
  const dE = App.index.get(dragId), tE = App.index.get(targetId);
  if (!dE || !tE || dragId === targetId) return { ok: false, reason: '无效的目标位置' };
  if (isDescendant(dragId, targetId)) return { ok: false, reason: '不能移动到自身或自己的子项下' };
  if (mode !== 'into' && mode !== 'before' && mode !== 'after') return { ok: false, reason: '无效的移动方式' };
  const d = depthOf(dE.node);
  if (mode === 'into') {
    if (tE.level + d > 3) return { ok: false, reason: '超过 3 层限制，无法移入' };
  } else if (tE.level + d - 1 > 3) {
    return { ok: false, reason: '超过 3 层限制，无法移动到此位置' };
  }
  if (App.view === 'archived') return { ok: false, reason: '已归档视图不支持拖拽调整；如需恢复请点行尾「移出归档」' };
  if (dE.node.archived) return { ok: false, reason: '已归档事项不支持拖拽改变归属；如需移动请先移出归档' };
  const destParent = mode === 'into' ? tE.node : tE.parent;
  if (destParent && isInArchivedTree(destParent)) return { ok: false, reason: '不能移入已归档的事项下' };
  if (destParent && Core.isTerminal(destParent.status)) {
    return { ok: false, reason: '已完成或已放弃的事项下不能放入未完成任务，可拖到其同级或先恢复该事项' };
  }
  return { ok: true, reason: '' };
}

/* 拖拽移动：mode = into | before | after */
function moveNode(dragId, targetId, mode) {
  if (isWriteLocked()) return false;
  const chk = canMoveNode(dragId, targetId, mode);
  if (!chk.ok) return false;
  const dE = App.index.get(dragId), tE = App.index.get(targetId);
  if (!dE || !tE || dragId === targetId || isDescendant(dragId, targetId)) return false;
  const d = depthOf(dE.node);
  if (mode === 'into') { if (tE.level + d > 3) return false; }
  else if (tE.level + d - 1 > 3) return false;
  const oldParentId = dE.parent ? dE.parent.id : null;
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
  buildIndex();
  const newParentId = node.parentId || null;
  if (oldParentId !== newParentId) {
    logEvent('node.moved', node.id, newParentId, { from: oldParentId, to: newParentId }, { origin: 'system' });
  }
  save(); refresh(); if (Detail.taskId === node.id) Detail.render(node);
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
  // 注意高优先级是 0，不能用 Number(priority) || 1（会把 0 吃掉成 1）；空串/null/undefined 回落默认中优先级 1
  const np = (priority === '' || priority == null) ? NaN : Number(priority);
  return {
    id: uid(), title, note: '', priority: (np === 0 || np === 1 || np === 2) ? np : 1,
    status: 'todo', status_source: 'auto',           // 初始未开始是自动默认态；status_source='user' 仅表示用户显式改过状态
    waiting_on: null,                                 // 等待外部对象/原因（可选），仅 status=waiting 时展示与输出
    archived: false,                                  // 与工作流状态正交的归档位
    completedAt: null, abortedAt: null, archivedAt: null,
    highlight: false, due_at: dueDate || null, parentId: null,
    createdAt: Date.now(), updatedAt: Date.now(),
    children: [], events: [], tags: [],               // node.events 为旧版只读遗留，新事件一律进 eventLog
  };
}

function createTask(title, priority, dueDate) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未添加事项'); return null; }
  const t = makeNode(title, priority, dueDate);
  logEvent('node.created', t.id, null, { title, ...(dueDate ? { due_at: dueDate } : {}) }); // R1：创建只发一条 user 事件
  App.state.roots.unshift(t);
  buildIndex();
  const shown = visibleRoots().some((r) => r && r.id === t.id);
  if (shown) App.selectedId = t.id;
  save(); refresh();
  if (shown) Detail.render(t);
  return t;
}

function createChild(parentId, title) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未添加分项'); return null; }
  const pE = App.index.get(parentId);
  if (!pE || pE.level >= 3 || !title.trim()) return null;
  const p = pE.node;
  if (App.view === 'archived' || isInArchivedTree(p) || Core.isTerminal(p.status)) {
    toast('已完成、已放弃或已归档的事项下不能添加未完成分项，请先恢复该事项或移出归档');
    return null;
  }
  const c = makeNode(title.trim(), p.priority, '');
  c.parentId = p.id;
  logEvent('node.created', c.id, p.id, { title: c.title }); // R1：不再向父项发结构回声
  p.children.push(c);
  buildIndex(); save(); refresh();
  const rowVisible = Array.isArray(p.children) && visibleKids(p).some((k) => k && k.id === c.id);
  if (!rowVisible) {
    toast('已添加分项，当前筛选/今日视图暂不显示（可清除筛选或调整今日不做设置查看）');
  }
  return c;
}

function toggleComplete(id) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未修改状态'); return; }
  const t = getTask(id); if (!t) return;
  if (App.view === 'archived' || isInArchivedTree(t)) { toast('已归档的事项不能修改完成状态，请先移出归档'); return; }
  changeStatus(t, t.status === 'done' ? 'doing' : 'done', 'manual');
  save(); refresh(); if (Detail.taskId === t.id) Detail.render(t);
}

/* 放弃：未完成但综合考虑后无需再做，留痕可恢复（与完成互斥） */
function toggleAbort(id) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未修改状态'); return; }
  const t = getTask(id); if (!t) return;
  if (App.view === 'archived' || isInArchivedTree(t)) { toast('已归档的事项不能修改状态，请先移出归档'); return; }
  changeStatus(t, t.status === 'dropped' ? 'doing' : 'dropped', 'manual');
  save(); refresh(); if (Detail.taskId === t.id) Detail.render(t);
  toast(t.status === 'dropped' ? '已标记放弃（留痕，可随时恢复）' : '已恢复进行中');
}

/* 归档位翻转（archived 与工作流状态正交，spec §2.1）；仅主项可归档，且全部分项须已达终态（完成/放弃） */
function setArchive(id, arch) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未修改归档状态'); return; }
  const t = getTask(id); if (!t) return;
  if (arch && t.parentId) { toast('仅主项可归档（归档主项会连同其全部分项）'); return; }
  const unfinished = arch ? unfinishedDescendants(t) : [];
  if (arch && unfinished.length) {
    toast(`还有 ${unfinished.length} 个分项未完成，全部完成或放弃后才能归档`);
    return;
  }
  const apply = () => {
    if (isWriteLocked()) { toast('当前处于写保护状态，未修改归档状态'); return; }
    if (arch && unfinishedDescendants(t).length) { toast('分项状态已变化，请确认全部完成后再归档'); return; }
    const prevArch = !!t.archived;
    if (!arch && t.parentId != null) {
      // 在归档视图点嵌套子项的「移出归档」：提升为顶层主项，解除原归档树归属死锁
      const node = detach(t.id) || t;
      if (!App.state.roots.some((r) => r.id === t.id)) App.state.roots.push(node);
      t.parentId = null;
      buildIndex();
    }
    t.archived = arch;
    t.archivedAt = arch ? Date.now() : null;
    if (!arch) {
      // 子树归档脏位规范化：清掉历史遗留的嵌套 archived=true（不发事件，避免污染时间线）
      (function clearArch(list, anc) {
        for (const c of (Array.isArray(list) ? list : [])) {
          if (!c || typeof c !== 'object' || anc.has(c)) continue;
          c.archived = false;
          const next = new Set(anc); next.add(c);
          clearArch(c.children, next);
        }
      })(t.children, new Set([t]));
    }
    logEvent('archived.changed', t.id, null, { from: prevArch, to: arch, ...(arch && countDesc(t) ? { with_descendants: true } : {}) });
    save(); refresh(); if (Detail.taskId === t.id) Detail.render(t);
    toast(arch ? '已归档' : '已移出归档');
  };
  if (arch && t.status !== 'done') {
    const msg = t.status === 'dropped' ? `「${t.title}」已标记放弃，确定要归档吗？` : `「${t.title}」尚未标记完成，确定要归档吗？`;
    uiConfirm(msg, { okText: '归档' }).then((ok) => { if (ok) apply(); });
  } else apply();
}

function deleteNode(id) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未删除事项'); return; }
  const e = App.index.get(id); if (!e) return;
  // 整棵子树在事件日志里的产物事件：附件文件一并清理（stored_name 全局唯一，无他处引用）；
  // 事件本体按 spec 保留在日志中（payload.gone 标记文件已随节点删除）
  const ids = new Set();
  (function collect(n) { ids.add(n.id); (n.children || []).forEach(collect); })(e.node);
  if (typeof Detail !== 'undefined' && typeof Detail.pruneDraftsForTasks === 'function') Detail.pruneDraftsForTasks(ids);
  const desc = countDesc(e.node);
  const attEvs = [];
  App.state.eventLog.forEach((ev) => {
    if (ev.type === 'attachment.added' && ids.has(ev.node_id) && ev.payload.stored_name && !ev.payload.gone) {
      attEvs.push(ev);
    }
  });
  const arr = siblingArr(e.parent);
  const i = arr.findIndex((x) => x.id === id);
  // 删除留痕：node.deleted 挂被删子树根（node_id=根、parent_id=父），父项时间轴按 parent_id 聚合展示
  logEvent('node.deleted', id, e.parent ? e.parent.id : null, { title: e.node.title, descendant_count: desc });
  if (i >= 0) arr.splice(i, 1);
  if (App.selectedId === id) { App.selectedId = null; Detail.close(); renderList(); }
  buildIndex(); saveNow(); refresh(); toast('已删除');
  if (attEvs.length) {
    // 同步发起 deleteAttachment（兼容 mock 立即记录与真实异步 IPC），按真实结果回填 payload.gone
    const tasks = attEvs.map((ev) => {
      if (!window.api || typeof window.api.deleteAttachment !== 'function') return Promise.resolve({ ev, ok: false });
      try {
        return Promise.resolve(window.api.deleteAttachment(ev.payload.stored_name))
          .then((r) => ({ ev, ok: r !== false }), () => ({ ev, ok: false }));
      } catch (_) {
        return Promise.resolve({ ev, ok: false });
      }
    });
    Promise.all(tasks).then((results) => {
      let failCount = 0;
      results.forEach((r) => {
        if (r.ok) r.ev.payload.gone = true;
        else failCount++;
      });
      save();
      if (failCount > 0) toast(`事项已删除，其中 ${failCount} 个附件文件未能删除（可能被占用），文件仍保留在磁盘`);
    }).catch(() => {});
  }
}

/* ---------- 今日视图：移出 / 加入 ---------- */
/* todaySkip 记"移出当日"的日期串（YYYY-MM-DD）：仅当天生效，隔天自动回到今日视图；
   旧数据的 true/false 布尔值与任何日期串都不相等，自然视为"非今日移出"，无需迁移 */
function todaySkip(id) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未修改今日设置'); return; }
  const n = getTask(id); if (!n) return;
  n.todaySkip = todayStr();
  save(); refresh();
  toast(todayShow(n)
    ? '已设为今日不做；因仍含显示中的子项，作为上下文保留在今日视图'
    : '已移出今日视图（仅今天，明天自动回来），也可在「进行中」右键重新加入');
}

function todayAdd(id) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未修改今日设置'); return; }
  const n = getTask(id); if (!n) return;
  if (n.status === 'done' && !doneToday(n)) { toast('已完成的事项不会显示在今日视图'); return; }
  if (n.status === 'dropped' && !abortedToday(n)) { toast('已放弃的事项不会显示在今日视图'); return; }
  if (inTodaySet(n)) { toast('已在今日事项中'); return; }
  // 只标记自身当日显式加入（todayPin 豁免祖先“今日不做”，不清祖先 skip、不连带拉回兄弟，隔天自动失效）
  n.todaySkip = false;
  n.todayPin = todayStr();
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
    if (App.view === 'today' && !inTodaySet(n) && todayShow(n)) items.push({ act: 'today-add', label: n.todaySkip === todayStr() ? '☀ 取消「今日不做」' : '☀ 加入今日事项' });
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
    if (!App._noteTextCache) {
      App._noteTextCache = new Map();
      for (const e of App.state.eventLog || []) {
        if (e.type !== 'note.added' || e.hidden || !e.payload || !e.payload.text) continue;
        const prev = App._noteTextCache.get(e.node_id);
        App._noteTextCache.set(e.node_id, prev ? prev + '\n' + e.payload.text : e.payload.text);
      }
    }
    const q = App.search.toLowerCase();
    const hay = (n.title + '\n' + (n.note || '') + '\n' + (App._noteTextCache.get(n.id) || '') + '\n' + (n.tags || []).join(' ')).toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}
function subtreeHasMatch(n) { return nodeMatches(n) || n.children.some(subtreeHasMatch); }
/* 今日视图专用匹配：只把「当前在今日树里实际会显示出来的节点」算作匹配。
   避免几天前已完成、不在今日显示的旧子项含关键词，导致只剩一个空壳主项出现在结果里 */
function todaySearchMatch(n) {
  return (todayShow(n) && nodeMatches(n))
    || n.children.some((c) => !c.archived && todayShow(c) && todaySearchMatch(c));
}
/* ---------- 今日视图：默认所有未完成事项，可用「今日不做」移出 ---------- */
function computeTodayFlags() {
  const day = todayStr();
  App._todayFlagsDay = day;
  App._todayAncSkip = new Map(); // id -> 今日不做有效判定（自身或祖先 skip，且未被自身当日 pin 豁免）
  function walk(n, ancSkip) {
    const ownSkip = n.todaySkip === day;
    const s = ownSkip || (ancSkip && n.todayPin !== day);
    App._todayAncSkip.set(n.id, s);
    // 祖先 skip 链不因中间节点的 pin 而中断：todayPin 只豁免自身，子项需各自 pin，兄弟也不受影响
    for (const c of n.children) walk(c, ancSkip || ownSkip);
  }
  for (const r of App.state.roots) walk(r, false);
}
/* 当日完成/当日放弃：今天标记的仍保留在今日视图（划线），隔天自动不再显示 */
function doneToday(n) {
  return n.status === 'done' && !!n.completedAt && dstr(new Date(n.completedAt)) === todayStr();
}
function abortedToday(n) {
  return n.status === 'dropped' && !!n.abortedAt && dstr(new Date(n.abortedAt)) === todayStr();
}
/* 属于今日集合：未归档、未完成未放弃（或当日完成/当日放弃）、自身及祖先今天均未“今日不做” */
function inTodaySet(n) {
  if (!n) return false;
  const d = todayStr();
  if (!App._todayAncSkip || App._todayFlagsDay !== d) computeTodayFlags();
  return !isInArchivedTree(n) && n.todaySkip !== d && !App._todayAncSkip.get(n.id)
    && (n.status === 'todo' || n.status === 'doing' || n.status === 'waiting' || doneToday(n) || abortedToday(n));
}
/* 是否渲染：自身或子孙在今日集合（已完成父项作为上下文展示） */
function todayShow(n) { return inTodaySet(n) || n.children.some(todayShow); }
/* 标签收集/匹配子级口径与当前视图可见子树对齐：非归档跳过 archived 子树，今日跳过 !todayShow 子树 */
function tagChildInView(c) { if (!c) return false; if (App.view === 'archived') return true; if (c.archived) return false; return App.view === 'today' ? todayShow(c) : true; }
/* 自身或子孙含指定标签 */
function subtreeHasTag(n, tag) {
  return (n.tags || []).includes(tag) || (n.children || []).some((c) => tagChildInView(c) && subtreeHasTag(c, tag));
}
/* 当前视图生效中的标签筛选（动态视图无标签筛选，恒为 null） */
const viewTag = () => App.tagFilter[App.view] || null;

/* 各视图下，节点 n 的可见子节点 */
function visibleKids(n) {
  return (Array.isArray(n.children) ? n.children : []).filter((c) => {
    if (App.view === 'archived') return true; // 异常嵌套的 archived=true 子项在归档视图也须可见，才能被「移出归档」
    if (c.archived) return false;
    if (App.view === 'today') return todayShow(c) && (noFilter() || todaySearchMatch(c));
    return noFilter() || subtreeHasMatch(c);
  });
}

function visibleRoots() {
  if (App.view === 'archived') {
    const out = [];
    (function walk(list) { for (const n of list) { if (n.archived) out.push(n); else walk(n.children); } })(App.state.roots);
    const base = App.tagFilter.archived ? out.filter((n) => subtreeHasTag(n, App.tagFilter.archived)) : out;
    return noFilter() ? base : base.filter(subtreeHasMatch);
  }
  const tag = viewTag(); // 标签筛选与搜索/优先级/高亮可叠加（今日视图再叠加今日集合）
  return App.state.roots.filter((r) => {
    if (r.archived) return false;
    if (tag && !subtreeHasTag(r, tag)) return false;
    if (App.view === 'today') return todayShow(r) && (noFilter() || todaySearchMatch(r));
    return noFilter() || subtreeHasMatch(r);
  });
}

/* ---------- 列表渲染 ---------- */
function dueBadge(n) {
  if (!n.due_at) return '';
  const today = todayStr();
  // 已完成：按完成日对照截止日，显示提前/按期/逾期完成（不再随时间增长"逾期 x 天"）
  if (n.status === 'done') {
    let doneAt = n.completedAt;
    if (!doneAt) { // 兜底：节点无 completedAt 时退回事件日志里最后一次转入 done 的 status.changed
      for (let i = App.state.eventLog.length - 1; i >= 0; i--) {
        const ev = App.state.eventLog[i];
        if (ev.type === 'status.changed' && ev.node_id === n.id && ev.payload.to === 'done') { doneAt = Date.parse(ev.occurred_at); break; }
      }
    }
    if (doneAt) {
      const diff = Math.round((new Date(n.due_at) - new Date(dstr(new Date(doneAt)))) / 864e5);
      if (diff > 0) return `<span class="t-due future">已提前 ${diff} 天完成</span>`;
      if (diff === 0) return `<span class="t-due future">已按期完成</span>`;
      return `<span class="t-due over">逾期 ${-diff} 天完成</span>`;
    }
  }
  let cls = 'future', label = n.due_at;
  if (n.due_at < today) {
    cls = 'over';
    const days = Math.round((new Date(today) - new Date(n.due_at)) / 864e5);
    label = `逾期 ${days} 天`;
  } else if (n.due_at === today) { cls = 'today'; label = '今天截止'; }
  return `<span class="t-due ${cls}">${label}</span>`;
}

function rowHtml(n, level) {
  const kids = visibleKids(n);
  const collapsed = App.collapsed[App.view].has(n.id) && noFilter() && !viewTag();
  const doneKids = n.children.filter((k) => k.status === 'done').length;
  const activeKids = n.children.filter((k) => k.status !== 'dropped').length; // 已放弃 = 无需完成，不计入进度分母
  const dropKids = n.children.length - activeKids;
  const progTitle = dropKids ? `title="已完成 ${doneKids}/${activeKids}（不含 ${dropKids} 项已放弃分项）"` : '';
  const prog = activeKids > 0
    ? `<span class="t-prog" ${progTitle}><span class="bar"><i style="width:${(doneKids / activeKids) * 100}%"></i></span>${doneKids}/${activeKids}</span>` : '';
  const nEvs = nodeEvents(n.id);
  const atts = nEvs.filter((e) => e.type === 'attachment.added' && !e.payload.gone).length;
  const hasNote = nEvs.some((e) => e.type === 'note.added');
  const sub = n.parentId ? `<span class="t-lvl">L${level}</span>` : '';
  const archLock = App.view === 'archived' || isInArchivedTree(n);
  const tickTitle = archLock ? '已归档（移出归档后才能修改完成状态）' : (n.status === 'dropped' ? '已放弃 · 点击标记完成' : '完成/恢复');
  const acts = [];
  if (level < 3 && !archLock && !Core.isTerminal(n.status)) acts.push(`<button class="t-ico" data-act="addchild" data-id="${n.id}" title="添加分项">＋</button>`);
  if (App.view === 'archived') acts.push(`<button class="t-ico" data-act="restore" data-id="${n.id}" title="移出归档">↩</button>`);

  let html = `
  <div class="task p${n.priority} lvl${level} ${n.status === 'done' ? 'done' : ''} ${n.status === 'dropped' ? 'aborted' : ''} ${n.highlight ? 'hl' : ''} ${App.selectedId === n.id ? 'sel' : ''}"
       data-id="${n.id}" draggable="${App.view !== 'archived'}" style="--ind:${(level - 1) * 22}px">
    ${kids.length ? `<button class="caret ${collapsed ? '' : 'open'}" data-act="fold" data-id="${n.id}">▸</button>` : '<span class="caret none"></span>'}
    <button class="tick ${n.status === 'done' ? 'ok' : ''} ${n.status === 'dropped' ? 'abort' : ''}" ${archLock ? 'disabled' : `data-act="tick" data-id="${n.id}"`} title="${tickTitle}">${n.status === 'done' ? '✓' : (n.status === 'dropped' ? '⊘' : '')}</button>
    <div class="t-main" data-act="open" data-id="${n.id}">
      <div class="t-title"><span class="t-title-text">${esc(n.title)}</span>${(n.tags || []).length ? `<span class="t-tags" title="${esc(n.tags.join('、'))}">${n.tags.map((t) => `<i>${esc(t)}</i>`).join('')}</span>` : ''}</div>
      <div class="t-meta">${sub}${prog}${dueBadge(n)}${n.status === 'waiting' ? `<span class="t-wait" title="${esc(n.waiting_on ? '等待外部：' + n.waiting_on : '等待外部（未填写等待对象）')}">⏸ ${n.waiting_on ? '等待：' + esc(n.waiting_on) : '等待外部'}</span>` : ''}
        ${hasNote ? '<span title="有备注">🗎</span>' : ''}
        ${atts ? `<span title="节点产物 ${atts} 个">📎 ${atts}</span>` : ''}
        <span>${n.archived ? `归档于 ${fmtTs(n.archivedAt)}` : n.status === 'dropped' ? `⊘ 放弃于 ${fmtTs(n.abortedAt)}` : `更新于 ${fmtTs(n.updatedAt)}`}</span>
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
    (function walk(list) { for (const n of list) { if (n.archived) out.push(n); else walk(n.children); } })(App.state.roots);
    return out;
  }
  const roots = App.state.roots.filter((r) => !r.archived);
  return App.view === 'today' ? roots.filter(todayShow) : roots;
}
/* mode: 'bar' = 归档独立标签栏（带「🏷 标签」字样与「全部」按钮）；
   'inline' = 今日/进行中并入分组标题行（与「今日相关/进行中 · N」同行，无标签字样） */
function collectTagNames(nodes) {
  const names = new Set();
  const collect = (n) => { for (const t of n.tags || []) names.add(t); (n.children || []).filter(tagChildInView).forEach(collect); };
  nodes.forEach(collect); // 分项打的标签也收入（与筛选的子树口径一致）
  return names;
}
/* 标签筛选前置归一化：当前选中的标签已不在可选集合中时清掉失效筛选（替代 tagBarHtml 渲染期写状态） */
function normalizeTagFilter() {
  if (!(App.view in App.tagFilter)) return;
  const cur = App.tagFilter[App.view];
  if (cur && !collectTagNames(viewTagNodes()).has(cur)) App.tagFilter[App.view] = null;
}
function tagBarHtml(mode) {
  if (!(App.view in App.tagFilter)) return ''; // 动态视图无标签筛选栏
  const nodes = viewTagNodes();
  const names = collectTagNames(nodes);
  const cur = viewTag();
  if (!names.size) return '';
  const entries = [...names].map((t) => [t, nodes.filter((n) => subtreeHasTag(n, t)).length])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
  const chips = entries.map(([t, c]) =>
    `<button class="atag ${cur === t ? 'on' : ''}" data-atag="${esc(t)}">${esc(t)}<i>${c}</i></button>`).join('');
  if (mode === 'inline') return chips; // 点已选中的标签即取消，无需「全部」
  return `<div class="atag-bar"><span class="atag-label">🏷 标签</span><button class="atag ${cur ? '' : 'on'}" data-atag="">全部</button>${chips}</div>`;
}

function renderList() {
  normalizeTagFilter();
  const box = document.getElementById('task-list');
  if (App.view === 'messages') {
    destroyEntityGraph(); // 先销毁图谱 RAF/监听/DOM
    box.classList.remove('tl-graph');
    box.classList.add('msg-view');
    const _dgsw = document.getElementById('dg-sum-wrap');
    if (_dgsw) _dgsw.classList.add('hidden');
    if (typeof window !== 'undefined' && window.PersonUI && window.PersonUI.renderMessagesInto) {
      window.PersonUI.renderMessagesInto(box);
    } else {
      box.innerHTML = '<div class="empty-hint">消息库模块未加载</div>';
    }
    return;
  }
  box.classList.remove('msg-view', 'comms-view');
  const _mdw0 = document.getElementById('msg-draft-wrap');
  if (_mdw0) _mdw0.classList.add('hidden');
  if (App.view === 'entity') {
    // 图谱 Tab 已运行时只做数据增量刷新：避免详情面板收起/标题编辑触发的 renderList 销毁画布、丢失视角与选中状态
    if (entityTab() === 'graph' && App._egActiveCtl && !App._egActiveCtl._cy.destroyed() && document.getElementById('eg-root')) {
      const refsNow = Core.collectRefIndex(App.state.roots, App.state.eventLog);
      const menNow = Core.collectMentionIndex(App.state.roots, App.state.eventLog);
      document.querySelectorAll('[data-ent-tab]').forEach((b) => {
        const cnt = b.querySelector('i');
        if (cnt && b.dataset.entTab === 'refs') cnt.textContent = refsNow.length;
        if (cnt && b.dataset.entTab === 'mentions') cnt.textContent = menNow.length;
      });
      App._egActiveCtl.refreshData(refsNow, menNow);
      return;
    }
    renderEntityView(); return;
  }
  destroyEntityGraph();
  box.classList.remove('tl-graph');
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
  const act = [];
  (function walk(list) {
    for (const n of list) { if (n.archived) continue; act.push(n); walk(n.children); }
  })(App.state.roots);
  const overdue = act.filter((n) => n.due_at && n.due_at < today && !Core.isTerminal(n.status)).length;
  const roots = App.state.roots.filter((r) => !r.archived).length;
  const todayN = App.state.roots.filter(todayShow).length; // 统一口径：只数顶层主项（今日视图实际展示的主项行数）
  document.getElementById('count-today').textContent = todayN;
  document.getElementById('count-active').textContent = roots;
  document.getElementById('count-archived').textContent = App.state.roots.filter((r) => r.archived).length;
  document.getElementById('stats').innerHTML =
    `今日待办主项 <b>${todayN}</b> 项<br>逾期 <b>${overdue}</b> 项<br>进行中主项 <b>${roots}</b> · 分项 <b>${act.length - roots}</b>`;
  const _cmEl = document.getElementById('count-messages');
  if (_cmEl) {
    const _pes = Array.isArray(App.state && App.state.personEntries) ? App.state.personEntries : [];
    let _dc = 0;
    for (const _e of _pes) { if (_e && _e.kind === 'dialogue') _dc++; }
    _cmEl.textContent = _dc ? String(_dc) : '';
  }
}
let _sumSyncKey = '';
/* 工具栏随视图同步（不依赖只能从侧边栏进入）：实体视图有自己的筛选栏，隐藏全局搜索/级别/高亮/FAB */
function syncToolbarForView() {
  document.getElementById('view-title').textContent =
    { today: '今日', active: '进行中', archived: '已归档', entity: '实体', digest: '动态', messages: '通讯记录' }[App.view] || '';
  const isMessages = App.view === 'messages';
  const special = App.view === 'archived' || App.view === 'digest' || App.view === 'entity' || isMessages;
  document.getElementById('fab-wrap').classList.toggle('hidden', special);
  document.getElementById('fab-panel').classList.add('hidden');
  const isDigest = App.view === 'digest';
  const isEntity = App.view === 'entity';
  document.getElementById('filter-priority').classList.toggle('hidden', isDigest || isEntity || isMessages);
  document.getElementById('filter-highlight').classList.toggle('hidden', isDigest || isEntity || isMessages);
  document.getElementById('search').classList.toggle('hidden', isEntity || isMessages);
}
function refresh() {
  computeTodayFlags();
  syncToolbarForView();
  if (App.view === 'digest') {
    renderDigest();
    const k = App.view + '|' + App.digestDate; // 进入动态视图或换日期时，以磁盘文件为准重读总结
    if (k !== _sumSyncKey) { _sumSyncKey = k; syncSums(); }
  }
  else { renderList(); document.getElementById('dg-sum-wrap').classList.add('hidden'); }
  renderPinboard();
  renderSidebar();
  if (typeof window !== 'undefined' && window.PersonUI && window.PersonUI.syncForView) window.PersonUI.syncForView(App.view);
}

/* ---------- 「实体」视图（引用 #URL / 提及 @token / 图谱 三个 Tab） ---------- */
function entityTab() {
  const t = App.state.settings.entityTab;
  return t === 'mentions' || t === 'graph' ? t : 'refs';
}
function openNodeDetailById(nodeId) {
  const t = getTask(nodeId);
  if (!t) { toast('该事项已不存在'); return; }
  App.selectedId = nodeId;
  Detail.render(t);
}
function entitySourceHtml(s, i, compact) {
  const path = (s.pathTitles || []).slice(0, -1).map(esc).join(' <i>›</i> ');
  // 出处徽标只表达来源类型（标题 / 备注 / 等待对象），不写时间：跨天汇集时零碎 HH:MM 噪音大；
  // 备注的具体发生时间放到行悬停 tooltip 里按需查看（Notion / Linear 反向链接列表的克制做法）
  const tipTime = s.field === 'note' && s.occurred_at ? ` · 记录于 ${s.occurred_at.slice(0, 10)} ${Core.hhmmOf(s.occurred_at)}` : '';
  const badge = s.field === 'title'
    ? '<span class="es-badge title">标题</span>'
    : s.field === 'waiting_on'
      ? '<span class="es-badge wait">等待对象</span>'
      : '<span class="es-badge note">备注</span>';
  const snipText = s.snippet.length > (compact ? 64 : 120) ? s.snippet.slice(0, compact ? 64 : 120) + '…' : s.snippet;
  // 紧凑模式（图谱出处浮层）：标题命中的 snippet 就是标题本身，不再重复显示一遍
  const snip = compact && s.field === 'title' ? '' : `<div class="es-snip">${esc(snipText)}</div>`;
  return `<div class="es-row" data-es-idx="${i}" role="button" tabindex="0" title="打开该事项详情${s.nodeArchived ? '（已归档）' : ''}${tipTime}">
    <div class="es-head">${badge}${path ? `<span class="es-path">${path} <i>›</i></span>` : ''}<b class="es-node">${esc(s.nodeTitle)}</b>
      ${s.nodeArchived ? '<span class="es-arch">已归档</span>' : ''}
      <span class="es-open">详情 ›</span></div>
    ${snip}
  </div>`;
}
function renderEntityView() {
  const box = document.getElementById('task-list');
  destroyEntityGraph();
  const tab = entityTab();
  const refs = Core.collectRefIndex(App.state.roots, App.state.eventLog);
  const mentions = Core.collectMentionIndex(App.state.roots, App.state.eventLog);
  const kind = App._entityKind || 'all';
  box.classList.toggle('tl-graph', tab === 'graph');
  box.innerHTML = `
    <div class="entity-wrap">
      <div class="entity-bar">
        <div class="entity-tabs" role="tablist">
          <button class="entity-tab ${tab === 'refs' ? 'on' : ''}" data-ent-tab="refs" role="tab" aria-selected="${tab === 'refs'}">⛓ 引用 <i>${refs.length}</i></button>
          <button class="entity-tab ${tab === 'mentions' ? 'on' : ''}" data-ent-tab="mentions" role="tab" aria-selected="${tab === 'mentions'}">@ 提及 <i>${mentions.length}</i></button>
          <button class="entity-tab ${tab === 'graph' ? 'on' : ''}" data-ent-tab="graph" role="tab" aria-selected="${tab === 'graph'}">◉ 图谱</button>
        </div>
        ${tab === 'refs' ? `<div class="entity-kinds">
          <button class="atag ${kind === 'all' ? 'on' : ''}" data-ent-kind="all">全部</button>
          <button class="atag ${kind === 'pr' ? 'on' : ''}" data-ent-kind="pr">PR</button>
          <button class="atag ${kind === 'link' ? 'on' : ''}" data-ent-kind="link">链接</button>
        </div>` : ''}
        <input type="search" id="entity-search" class="entity-search" placeholder="${tab === 'refs' ? '筛选链接 / 短名 / 来源事项…' : tab === 'mentions' ? '筛选 @人名 / 来源事项…' : '在图谱中定位事项 / PR / @人名…'}" value="${esc(App._entityQuery || '')}">
      </div>
      <div class="entity-hint" title="${tab === 'graph' ? '事项节点连接其标题、备注、等待对象里出现的 #链接 与 @人名；点事项原位查看详情，点实体在节点旁查看出处；「任务列表」可勾选展示事项。' : ''}">${tab === 'refs'
        ? '在标题、备注或等待对象中写 <b>#https://…</b> 即自动收录引用；同一链接多次出现自动合并，跨仓库同编号 PR 自动带 org/repo 前缀。'
        : tab === 'mentions'
          ? '在标题、备注或等待对象（waiting_on）中写 <b>@人名</b> 即自动收录提及；邮箱里的 @域名（如 name@huawei.com）不计入。'
          : '事项节点连接其标题、备注、等待对象里出现的 #链接 与 @人名；<b>点事项原位查看详情</b>，点实体在节点旁查看出处；「任务列表」可勾选展示事项。'}${tab === 'mentions' ? '<button type="button" class="ec-btn" data-ent-open-comms="">前往「通讯记录」查看人物 ›</button>' : ''}</div>
      ${tab === 'graph' ? '<div id="eg-root"></div>' : '<div id="entity-cards"></div><div id="mentionless-sec"></div>'}
    </div>`;
  const cardsBox = document.getElementById('entity-cards');
  const drawCards = () => {
    const q = (App._entityQuery || '').toLowerCase();
    const k = App._entityKind || 'all';
    let list;
    if (tab === 'refs') {
      list = refs.filter((r) => (k === 'all' || r.kind === k) && (!q || [r.url, r.label, r.org || '', r.repo || '', ...r.sources.map((s) => s.nodeTitle + ' ' + s.snippet)].join(' ').toLowerCase().includes(q)));
      cardsBox.innerHTML = list.length ? list.map((r) => `
        <div class="entity-card">
          <div class="ec-head">
            <span class="ec-kind ${r.kind}">${r.kind === 'pr' ? '⛓' : '🔗'}</span>
            <span class="ec-label" title="${esc(r.label)}">${esc(r.label)}</span>
            <span class="ec-count" title="出现 ${r.count} 处">${r.count} 处</span>
            <span class="ec-actions">
              <button class="ec-btn" data-ent-act="open" data-url="${esc(r.url)}">打开</button>
              <button class="ec-btn" data-ent-act="copy" data-url="${esc(r.url)}">复制链接</button>
            </span>
          </div>
          <div class="ec-url" title="${esc(r.url)}">${esc(r.url)}</div>
          <div class="es-list">${r.sources.map((s, i) => entitySourceHtml(s, i)).join('')}</div>
        </div>`).join('')
        : `<div class="empty-hint">${q || k !== 'all' ? '没有符合筛选条件的引用实体' : '暂无引用实体 — 在事项标题或备注里写 #https://… 即可收录'}</div>`;
    } else {
      list = mentions.filter((m) => !q || [m.token, ...m.sources.map((s) => s.nodeTitle + ' ' + s.snippet)].join(' ').toLowerCase().includes(q));
      cardsBox.innerHTML = list.length ? list.map((m) => `
        <div class="entity-card mention">
          <div class="ec-head">
            <span class="ec-mention-pill">${esc(m.label)}</span>
            <span class="ec-count" title="提及 ${m.count} 处">提及 ${m.count} 处</span>
            <span class="ec-time">${m.lastAt ? '最近 ' + fmtTs(m.lastAt) : ''}</span>
            <button type="button" class="ec-btn" data-ent-open-comms="${esc(m.token)}">通讯记录 ›</button>
          </div>
          <div class="es-list">${m.sources.map((s, i) => entitySourceHtml(s, i)).join('')}</div>
        </div>`).join('')
        : `<div class="empty-hint">${q ? '没有符合筛选条件的提及实体' : '暂无提及实体 — 在事项标题或备注里写 @人名 即可收录（邮箱域名不计入）'}</div>`;
    }
    cardsBox.querySelectorAll('.entity-card').forEach((card, ci) => { card.__sources = list[ci].sources; });
    cardsBox.querySelectorAll('[data-ent-act]').forEach((btn) => {
      btn.onclick = async () => {
        const url = btn.dataset.url || '';
        if (!/^https?:\/\//i.test(url)) { toast('仅允许打开 http/https 链接'); return; }
        if (btn.dataset.entAct === 'copy') {
          try { await navigator.clipboard.writeText(url); toast('已复制链接'); }
          catch (err) { toast('复制失败，请手动复制'); }
        } else {
          try {
            const res = await window.api.openExternal(url);
            if (res && res.ok === false) toast(res.error || '打开链接失败');
          } catch (err) { toast('打开链接失败'); }
        }
      };
    });
    cardsBox.querySelectorAll('.es-row').forEach((row) => {
      const card = row.closest('.entity-card');
      const openSrc = () => {
        const s = card && card.__sources && card.__sources[Number(row.dataset.esIdx)];
        if (s) openNodeDetailById(s.nodeId);
      };
      row.onclick = openSrc;
      row.onkeydown = (ev) => { if (ev.key === 'Enter' && ev.target === row) { ev.preventDefault(); openSrc(); } };
    });
    // 纯档案人物卡已迁入「通讯记录」左栏；#mentionless-sec 保持空占位（不使用 .entity-card 类）
    const ms = document.getElementById('mentionless-sec');
    if (ms) ms.innerHTML = '';
  };
  const openCommsConversation = (token) => {
    const navBtn = document.querySelector('.nav-item[data-view="messages"]');
    if (navBtn) navBtn.click();
    else { App.view = 'messages'; refresh(); }
    try {
      document.dispatchEvent(new CustomEvent('personui:select-conversation', { detail: { token: String(token || '') } }));
    } catch (err) {
      if (window.PersonUI && window.PersonUI.renderMessagesInto) {
        window.PersonUI.renderMessagesInto(document.getElementById('task-list'));
      }
    }
  };
  if (!box.__pmEntCommsJumpBound) {
    box.__pmEntCommsJumpBound = true;
    box.addEventListener('click', (ev) => {
      if (!ev || !ev.target || typeof ev.target.closest !== 'function') return;
      const btn = ev.target.closest('[data-ent-open-comms]');
      if (!btn || !box.contains(btn)) return;
      ev.stopPropagation();
      openCommsConversation(btn.getAttribute('data-ent-open-comms') || '');
    });
  }
  let egCtl = null;
  if (tab === 'graph') {
    egCtl = renderEntityGraph(document.getElementById('eg-root'), refs, mentions);
  } else {
    drawCards();
  }
  box.querySelectorAll('[data-ent-tab]').forEach((btn) => {
    btn.onclick = () => {
      const raw = btn.dataset.entTab;
      const next = raw === 'mentions' || raw === 'graph' ? raw : 'refs';
      if (next === entityTab()) return;
      App.state.settings.entityTab = next;
      App._entityQuery = '';
      save();
      renderEntityView();
    };
  });
  box.querySelectorAll('[data-ent-kind]').forEach((btn) => {
    btn.onclick = () => { App._entityKind = btn.dataset.entKind; renderEntityView(); };
  });
  const esInput = document.getElementById('entity-search');
  esInput.addEventListener('input', () => {
    App._entityQuery = esInput.value.trim();
    if (egCtl) egCtl.setQuery(App._entityQuery); // 图谱只改样式类，不重建节点/输入框
    else drawCards(); // 只重绘卡片容器，保留搜索框焦点与光标
  });
}

/* 图谱 Tab：基于 Cytoscape.js + fCoSE（本地 vendor，无网络依赖）。
   - 绘图、命中检测、滚轮缩放/平移、节点拖拽全部由 Cytoscape 引擎负责（不再手写 SVG 力导向与指针捕获）；
   - 布局用 fCoSE（避免重叠 + 标签宽度计入占位 + 连通分量打包）或内置 breadthfirst 左右分层（减少二部图交叉）；
   - 三类节点颜色/形状强区分：事项 = 主题色卡片（小圆角矩形），引用(PR/链接) = 中性灰胶囊，@人名 = 暖琥珀橙胶囊；
     悬停/选中只改描边宽度与颜色，不改节点透明度；搜索 dim 仅作用于搜索过滤；
   - 配色通过 getComputedStyle 读取主题变量并混色成具体 rgb()（Cytoscape 画布不解析 CSS var()），主题切换自动重应用。 */
function destroyEntityGraph() {
  if (App._egActiveCtl) {
    try { App._egActiveCtl.destroy(); } catch (e) {}
    App._egActiveCtl = null;
  }
}

/* 图谱家族自动勾选纯判定：新关联家族、或孤点开关开启时新出现的孤点家族 */
function shouldAutoIncludeEgFamily({ famHasRel, newFamily, newOrphanFamily, orphanOn }) {
  return !!((famHasRel && newFamily) || (!famHasRel && orphanOn && newOrphanFamily));
}
/* 由已知根集合与家族清单计算需补充勾选的成员 id（挂载恢复与 refreshData 共用；不覆盖用户手动取消的旧孤点） */
function egAutoIncludeIds(families, { knownRootIds, prevRelatedRootIds = null, orphanOn = true, onMount = false } = {}) {
  const known = knownRootIds instanceof Set ? knownRootIds : new Set(knownRootIds || []);
  const prevRel = prevRelatedRootIds ? (prevRelatedRootIds instanceof Set ? prevRelatedRootIds : new Set(prevRelatedRootIds)) : null;
  const out = [];
  for (const f of families || []) {
    if (!f) continue;
    const isKnown = known.has(f.rid);
    const newFamily = onMount ? false : (!isKnown || !!(prevRel && !prevRel.has(f.rid)));
    const newOrphanFamily = !isKnown;
    if (shouldAutoIncludeEgFamily({ famHasRel: !!f.hasRel, newFamily, newOrphanFamily, orphanOn })) {
      for (const id of (f.ids || [])) out.push(id);
    }
  }
  return out;
}

function renderEntityGraph(rootEl, refs, mentions) {
  if (!rootEl || typeof cytoscape !== 'function') {
    if (rootEl) rootEl.innerHTML = '<div class="empty-hint">图谱引擎未加载（vendor/cytoscape 缺失）</div>';
    return null;
  }
  const graph = Core.buildEntityGraph(App.state.roots, App.state.eventLog, refs, mentions);
  let baseNodes = graph.nodes, baseEdges = graph.edges;
  let baseById = new Map(baseNodes.map((n) => [n.id, n]));
  const defaults = { ref: true, mention: true, hier: true, orphan: true };
  const state = Object.assign({}, defaults, App._egLayers || {}, { q: App._entityQuery || '' });
  App._egLayers = { ref: state.ref, mention: state.mention, hier: state.hier, orphan: state.orphan };
  const allItems = () => baseNodes.filter((n) => n.nodeType === 'item');
  // 根事项家族分组：rootId -> 该根事项及全部子孙事项（DFS 序，根在首位）
  const familyRootId = (n) => {
    let cur = n, guard = 0;
    while (cur && cur.parentItemId && guard++ < 50) {
      const p = baseById.get(cur.parentItemId);
      if (!p || p.nodeType !== 'item') break;
      cur = p;
    }
    return cur ? cur.id : n.id;
  };
  const buildFamilies = () => {
    const fams = new Map();
    for (const n of allItems()) {
      const rid = familyRootId(n);
      if (!fams.has(rid)) fams.set(rid, []);
      fams.get(rid).push(n);
    }
    return fams;
  };
  const famHasRel = (list) => list.some((n) => n.hasRel);
  // 勾选集合：最小显示单元 = 根事项 + 其整棵树；树下任一事项有关联就整棵默认勾选。
  // 用户手动勾选结果会话内记忆，renderList/切换 Tab 不丢。
  const checkedIds = new Set();
  const knownRootsSet = new Set(Array.isArray(App._egKnownRoots) ? App._egKnownRoots : []);
  const initFams = buildFamilies();
  const initEntries = Array.from(initFams, ([rid, list]) => ({ rid, hasRel: famHasRel(list), ids: list.map((n) => n.id) }));
  if (Array.isArray(App._egCheckedIds)) {
    const valid = new Set(allItems().map((n) => n.id));
    for (const id of App._egCheckedIds) if (valid.has(id)) checkedIds.add(id);
    for (const id of egAutoIncludeIds(initEntries, {
      knownRootIds: knownRootsSet,
      prevRelatedRootIds: Array.isArray(App._egRelRoots) ? App._egRelRoots : initEntries.filter(e => e.hasRel).map(e => e.rid),
      orphanOn: state.orphan,
      onMount: false
    })) checkedIds.add(id);
  } else {
    // 默认勾选「有关联事项树 + 无关联孤点事项树」全部事项（「无关联事项孤点」默认勾选展示）
    for (const n of allItems()) checkedIds.add(n.id);
  }
  App._egKnownRoots = Array.from(initFams.keys());
  App._egRelRoots = initEntries.filter(e => e.hasRel).map(e => e.rid);
  const persistChecked = () => { App._egCheckedIds = Array.from(checkedIds); };
  persistChecked();
  // 「无关联事项孤点」= 整棵都没有 #链接/@人名 的独立树，开关也按整棵树联动
  const syncOrphanState = () => {
    const unrelated = Array.from(buildFamilies().values()).filter((list) => !famHasRel(list));
    state.orphan = unrelated.some((list) => list.some((n) => checkedIds.has(n.id)));
    App._egLayers.orphan = state.orphan;
  };
  syncOrphanState();
  let pickerOpen = !!App._egTaskListOpen;
  let pickerCat = App._egPickerCat || 'all';
  const pickerTags = new Set(); // 当前生效的多选标签筛选（标签之间取并集，与状态分类取交集；空集 = 不按标签过滤）
  const layoutState = { mode: App._egLayout === 'layered' ? 'layered' : 'fcose' };
  App._egLayout = layoutState.mode;

  rootEl.innerHTML = `
    <div class="eg-wrap">
      <div class="eg-toolbar">
        <div class="eg-chips">
          <button class="atag" data-eg-layer="ref">🔗 引用连线</button>
          <button class="atag" data-eg-layer="mention">@ 提及连线</button>
          <button class="atag" data-eg-layer="hier">父子层级线</button>
          <button class="atag" data-eg-layer="orphan">无关联事项孤点</button>
        </div>
        <div class="eg-actions">
          <span class="eg-stats"></span>
          <div class="entity-tabs eg-layout-tabs" role="group" aria-label="布局方式">
            <button class="entity-tab" data-eg-layout="fcose" title="按关联关系自然聚拢排布，自动防重叠">自由分布</button>
            <button class="entity-tab" data-eg-layout="layered" title="实体在左、事项在右分层排布并按关联重心排序，减少交叉">分层</button>
          </div>
          <button class="ec-btn" data-eg-act="fit">适应视图</button>
          <button class="ec-btn" data-eg-act="relayout">重新排版</button>
          <button class="atag eg-picker-toggle" data-eg-act="picker" title="右侧打开任务列表，勾选要在图谱中展示的事项">☑ 任务列表</button>
        </div>
      </div>
      <div class="eg-stage-wrap">
        <div class="eg-canvas-holder">
          <div class="eg-canvas"></div>
          <div class="eg-empty hidden"></div>
          <div class="eg-tip hidden"></div>
          <div class="eg-legend">
            <span><span class="eg-dot ref"></span>引用</span>
            <span><span class="eg-dot mention"></span>@人名</span>
            <span><span class="eg-dot item-root"></span>主事项</span>
            <span><span class="eg-dot item-child"></span>二级 ↳</span>
            <span><span class="eg-dot item-grand"></span>三级 └</span>
          </div>
          <div class="eg-pop hidden"></div>
        </div>
        <aside class="eg-picker hidden">
          <div class="eg-pk-head">
            <div class="eg-pk-title-row">
              <span class="eg-pk-title">展示事项</span>
              <span class="eg-pk-count"></span>
              <button class="eg-pk-close" title="收起任务列表" aria-label="收起任务列表">✕</button>
            </div>
            <div class="eg-pk-tools">
              <button class="ec-btn" data-eg-pk-bulk="all" title="勾选当前列表全部事项（含各自子孙）">全选</button>
              <button class="ec-btn" data-eg-pk-bulk="none" title="取消全部已勾选事项">清空</button>
              <span class="eg-pk-tip">打勾即展示在图谱</span>
            </div>
            <div class="eg-pk-cats"></div>
            <div class="eg-pk-tags hidden"></div>
          </div>
          <div class="eg-pk-list"></div>
        </aside>
      </div>
    </div>`;

  const stageWrap = rootEl.querySelector('.eg-stage-wrap');
  const canvasHolder = rootEl.querySelector('.eg-canvas-holder');
  const canvasBox = rootEl.querySelector('.eg-canvas');
  const pickerEl = rootEl.querySelector('.eg-picker');
  const pkCatsEl = rootEl.querySelector('.eg-pk-cats');
  const pkTagsEl = rootEl.querySelector('.eg-pk-tags');
  const pkListEl = rootEl.querySelector('.eg-pk-list');
  const pkCountEl = rootEl.querySelector('.eg-pk-count');
  const statsEl = rootEl.querySelector('.eg-stats');
  const popEl = rootEl.querySelector('.eg-pop');
  const emptyEl = rootEl.querySelector('.eg-empty');
  const tipEl = rootEl.querySelector('.eg-tip');
  let selectedId = null;
  let popNodeId = null;
  let mountFitTimer = null;
  let closeFitTimer = null;
  let detailCloseMo = null;
  let lastDragTs = 0;
  let destroyed = false;

  /* ---------- 颜色工具：解析主题变量为 RGB 并混色（Cytoscape 只接受具体颜色值） ---------- */
  function parseRgb(str) {
    str = String(str || '').trim();
    if (str[0] === '#') {
      let h = str.slice(1);
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      const n = parseInt(h.slice(0, 6), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const m = str.match(/[\d.]+/g);
    if (m && m.length >= 3) return [Number(m[0]), Number(m[1]), Number(m[2])];
    return [128, 128, 128];
  }
  function mixRgb(c1, c2, t) {
    const a = Array.isArray(c1) ? c1 : parseRgb(c1);
    const b = Array.isArray(c2) ? c2 : parseRgb(c2);
    const v = a.map((x, i) => Math.round(x + (b[i] - x) * t));
    return 'rgb(' + v[0] + ',' + v[1] + ',' + v[2] + ')';
  }
  function palette() {
    const cs = getComputedStyle(document.documentElement);
    const get = (k) => cs.getPropertyValue(k).trim();
    const dark = document.documentElement.dataset.themeBase === 'dark';
    const bg = parseRgb(get('--bg')), panel = parseRgb(get('--panel')), panel2 = parseRgb(get('--panel-2') || get('--panel'));
    const text = parseRgb(get('--text')), text3 = parseRgb(get('--text-3'));
    const accent = parseRgb(get('--accent')), p1 = parseRgb(get('--p1') || '#f59e0b');
    const isOneNote = (document.documentElement.dataset.theme || '') === 'onenote';
    // 常规主题：参考 Notion / Linear / Obsidian 分组的莫兰迪低饱和色阶，二级雾青绿(sage)，三级暖杏米(apricot-sand)
    // OneNote 主题：紫色品牌色与绿+黄冷暖冲突，改用 OneNote 原生 Fluent 同族冷色色板——品牌紫(--accent #7719AA)、
    // OneNote 超链接蓝(--p2 #0078D4)、Fluent 柔紫罗兰(--purple #8764B8)，全部取自 OneNote 主题自身变量
    const sage = [95, 143, 134], stone = [168, 132, 98];
    const oneBlue = parseRgb(get('--p2') || '#0078d4'), oneLav = parseRgb(get('--purple') || '#8764b8');
    const pal = {
      dark, bg, panel, panel2, text, text3, accent, p1, isOneNote,
      panelCss: 'rgb(' + panel.join(',') + ')', panel2Css: 'rgb(' + panel2.join(',') + ')',
      textCss: 'rgb(' + text.join(',') + ')', text3Css: 'rgb(' + text3.join(',') + ')',
      accentCss: 'rgb(' + accent.join(',') + ')',
      itemBorder: mixRgb(text3, panel, 0.15),
      rootFill: dark ? mixRgb(accent, panel, 0.78) : mixRgb(accent, panel, 0.86),
      rootBorder: dark ? mixRgb(accent, '#ffffff', 0.3) : 'rgb(' + accent.join(',') + ')',
      rootSelFill: dark ? mixRgb(accent, panel, 0.7) : mixRgb(accent, panel, 0.79),
      rootSelBorder: dark ? mixRgb(accent, '#ffffff', 0.3) : 'rgb(' + accent.join(',') + ')',
      rootText: dark ? '#eef2ff' : mixRgb(accent, [22, 28, 48], 0.62),
      // 二级子项 = 低饱和雾青绿 sage 实心卡；三级子项 = 低饱和暖杏米 stone 实线小胶囊
      childFill: dark ? mixRgb(sage, panel, 0.72) : mixRgb(sage, panel, 0.84),
      childBorder: dark ? mixRgb(sage, '#ffffff', 0.14) : mixRgb(sage, panel, 0.28),
      childText: dark ? mixRgb(sage, '#ffffff', 0.58) : mixRgb(sage, '#15352c', 0.58),
      grandFill: dark ? mixRgb(stone, panel, 0.72) : mixRgb(stone, panel, 0.85),
      grandBorder: dark ? mixRgb(stone, '#ffffff', 0.18) : mixRgb(stone, panel, 0.3),
      grandText: dark ? mixRgb(stone, '#f7efe4', 0.6) : mixRgb(stone, '#3d2917', 0.5),
      refFill: mixRgb(text3, panel, dark ? 0.86 : 0.92),
      refBorder: 'rgb(' + text3.join(',') + ')',
      refText: 'rgb(' + text.join(',') + ')',
      menFill: mixRgb(p1, panel, dark ? 0.78 : 0.86),
      menBorder: dark ? mixRgb(p1, '#ffffff', 0.15) : mixRgb(p1, '#92400e', 0.32),
      menText: dark ? '#fcd34d' : '#b45309',
      refEdge: mixRgb(text3, bg, dark ? 0.25 : 0.28),
      menEdge: mixRgb(p1, bg, dark ? 0.3 : 0.32),
      hierEdge: mixRgb(text3, bg, 0.35),
    };
    if (isOneNote) {
      Object.assign(pal, {
        rootFill: mixRgb(accent, panel, 0.85),
        rootBorder: 'rgb(' + accent.join(',') + ')',
        rootSelFill: mixRgb(accent, panel, 0.77),
        rootSelBorder: 'rgb(' + accent.join(',') + ')',
        rootText: '#3e1c63',
        // 二级 = OneNote 超链接蓝 #0078D4 浅蓝卡；三级 = Fluent 柔紫罗兰 #8764B8 浅紫胶囊
        childFill: mixRgb(oneBlue, panel, 0.87),
        childBorder: mixRgb(oneBlue, panel, 0.46),
        childText: mixRgb(oneBlue, '#0d2c4f', 0.38),
        grandFill: mixRgb(oneLav, panel, 0.85),
        grandBorder: mixRgb(oneLav, panel, 0.38),
        grandText: mixRgb(oneLav, '#2e1d4a', 0.52),
      });
    }
    return pal;
  }
  const FONT = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';
  function buildStyle() {
    const P = palette();
    return cytoscape.stylesheet()
      .selector('node').style({
        shape: 'round-rectangle', 'corner-radius': 16,
        width: 'data(w)', height: 'data(h)', label: 'data(disp)',
        'font-family': FONT, 'font-size': 12, 'font-weight': '500',
        'text-valign': 'center', 'text-halign': 'center', 'text-wrap': 'ellipsis', 'text-max-width': 'data(maxW)',
        'border-width': 1.6, 'overlay-opacity': 0,
        'transition-property': 'opacity', 'transition-duration': 120,
      })
      .selector('node.item').style({
        'corner-radius': 8, 'background-color': P.rootFill, 'border-color': P.rootBorder, 'color': P.rootText,
        width: 'data(w)', height: 'data(h)', 'font-weight': 700, 'font-size': 12.5,
        'border-width': 2, 'border-style': 'solid',
      })
      .selector('node.item.root').style({
        'corner-radius': 8, 'background-color': P.rootFill, 'border-color': P.rootBorder, 'color': P.rootText,
        'font-weight': 700, 'font-size': 12.5, 'border-style': 'double', 'border-width': 5.4,
      })
      .selector('node.item.child').style({
        'corner-radius': 6, 'background-color': P.childFill, 'border-color': P.childBorder, 'color': P.childText,
        'font-weight': 500, 'font-size': 11.5, 'border-width': 1.2, 'border-style': 'solid',
      })
      .selector('node.item.grand').style({
        'corner-radius': 5, 'background-color': P.grandFill, 'border-color': P.grandBorder, 'color': P.grandText,
        'font-weight': 500, 'font-size': 11, 'border-width': 1.2, 'border-style': 'solid',
      })
      .selector('node.pr').style({
        'background-color': P.refFill, 'border-color': P.refBorder, 'color': P.refText, height: 30,
      })
      .selector('node.link').style({
        'background-color': P.refFill, 'border-color': P.refBorder, 'color': P.refText, height: 30,
      })
      .selector('node.mention').style({
        'background-color': P.menFill, 'border-color': P.menBorder, 'color': P.menText, height: 30,
      })
      .selector('node.hovered').style({
        'border-color': P.accentCss, 'border-width': 2.8, 'overlay-opacity': 0,
      })
      .selector('node.sel').style({
        'border-color': P.accentCss, 'border-width': 3.4, 'overlay-opacity': 0,
      })
      .selector('node:selected').style({
        'border-color': P.accentCss, 'border-width': 2.8, 'overlay-opacity': 0,
      })
      .selector('node:selected').style({
        'background-color': P.panelCss,
      })
      .selector('node.pr:selected').style({
        'background-color': P.refFill,
      })
      .selector('node.link:selected').style({
        'background-color': P.refFill,
      })
      .selector('node.mention:selected').style({
        'background-color': P.menFill,
      })
      // 主事项选中/悬停时保持双层实线边框，不被通用的 2.8px 单边框覆盖
      .selector('node.item.root:selected').style({
        'background-color': P.rootSelFill, 'border-color': P.rootSelBorder, 'border-style': 'double', 'border-width': 6,
      })
      .selector('node.item.root.hovered').style({
        'border-color': P.rootSelBorder, 'border-style': 'double', 'border-width': 6,
      })
      .selector('node.item.root.sel').style({
        'border-color': P.rootSelBorder, 'border-style': 'double', 'border-width': 6,
        'background-color': P.rootSelFill,
      })
      // 事项不按归档状态改样式（统一按根/二级/三级层级样式展示），归档信息仅在悬停提示中附带
      .selector('node:active').style({ 'overlay-opacity': 0 })
      .selector('edge').style({
        'curve-style': 'bezier', 'target-arrow-shape': 'none', 'source-arrow-shape': 'none',
        width: 'data(sw)', 'overlay-opacity': 0,
        'transition-property': 'opacity', 'transition-duration': 120,
      })
      .selector('edge.ref').style({ 'line-color': P.refEdge, 'line-style': 'dashed', 'line-dash-pattern': [6, 4] })
      .selector('edge.mention').style({ 'line-color': P.menEdge, 'line-style': 'dashed', 'line-dash-pattern': [6, 4] })
      .selector('edge.hier').style({ 'line-color': P.hierEdge, 'line-style': 'solid' })
      .selector('node.dim').style({ opacity: 0.36 })
      .selector('edge.dim-edge').style({ opacity: 0.12 })
      // 邻域高亮（独立于搜索 dim，置于样式表末尾确保同优先级覆盖）：选中节点外圈光晕 + 底色加深；
      // 一跳邻居轻光晕保持全亮、关联连线染主题色高亮，其余节点/边柔和变淡（沿用 120ms opacity 过渡不硬闪）
      .selector('node.hl-nb').style({
        'border-color': P.accentCss, 'opacity': 1, 'z-index': 20,
      })
      .selector('edge.hl-edge').style({
        'line-color': P.accentCss, 'opacity': 1, 'z-index': 5,
      })
      .selector('node.hl-faded').style({ 'opacity': 0.25 })
      .selector('edge.hl-faded-edge').style({ 'opacity': 0.08 });
  }

  /* 按节点真实字体测量像素宽截断文本，保证 disp 在任何字号/字重下都不溢出胶囊；
     另由 Cytoscape text-wrap:ellipsis + text-max-width:data(maxW) 兜底极端字体替换情况。 */
  let _pillCtx = null;
  function textWidth(s, font) {
    if (typeof document !== 'undefined') {
      try {
        if (!_pillCtx) { const c = document.createElement('canvas'); _pillCtx = c.getContext('2d'); }
        if (_pillCtx && _pillCtx.measureText) {
          _pillCtx.font = font || ('500 12px ' + FONT);
          const w = _pillCtx.measureText(s).width;
          if (Number.isFinite(w) && w >= 0) return w;
        }
      } catch (e) { /* 回退估算 */ }
    }
    // 无 canvas 环境（纯 Node 测试）回退：按字号估算，ASCII 取 0.72 倍字号防宽字符低估
    const m = /(\d+(?:\.\d+)?)px/.exec(font || '');
    const fs = m ? Number(m[1]) : 12;
    let w = 0;
    for (const ch of s) w += (ch.codePointAt(0) > 255 ? fs : fs * 0.72);
    return w;
  }
  function pillShape(label, opts) {
    const o = opts || {};
    const maxText = o.maxText || 186, font = o.font || ('500 12px ' + FONT), pad = o.pad || 30, minW = o.minW || 74;
    let disp = label, tw = textWidth(label, font);
    if (tw > maxText) {
      let acc = '', accW = 0;
      const ellW = textWidth('…', font);
      for (const ch of label) {
        const cw = textWidth(ch, font);
        if (accW + cw + ellW > maxText) break;
        acc += ch; accW += cw;
      }
      disp = acc + '…';
      tw = textWidth(disp, font);
    }
    const w = Math.max(minW, Math.round(tw + pad));
    return { disp, w, maxW: Math.max(24, w - Math.round(pad * 0.5)), h: o.h || 30 };
  }

  const cy = cytoscape({
    container: canvasBox,
    elements: [],
    style: buildStyle(),
    layout: { name: 'preset' },
    minZoom: 0.15, maxZoom: 2,
    boxSelectionEnabled: false, selectionType: 'single',
    autoungrabify: false, autounselectify: false,
    touchTapThreshold: 8,
  });

  function computeElements() {
    const visible = new Map();
    for (const n of baseNodes) {
      if (n.nodeType === 'item' && checkedIds.has(n.id)) visible.set(n.id, n);
    }
    for (const e of baseEdges) {
      if (!visible.has(e.s)) continue;
      if ((e.kind === 'ref' && state.ref) || (e.kind === 'mention' && state.mention)) {
        const t = baseById.get(e.t);
        if (t) visible.set(t.id, t);
      }
    }
    const depthCache = new Map();
    const itemDepthOf = (n) => {
      if (depthCache.has(n.id)) return depthCache.get(n.id);
      let d = 0, cur = n, guard = 0;
      while (cur && cur.parentItemId && guard++ < 50) {
        const p = baseById.get(cur.parentItemId);
        if (!p || p.nodeType !== 'item') break;
        d++; cur = p;
      }
      depthCache.set(n.id, d);
      return d;
    };
    const visIds = new Set([...visible.keys()]);
    const els = [];
    for (const n of visible.values()) {
      let shortLabel = n.label;
      if (n.nodeType === 'link') {
        // 链接实体默认以「域名/路径前缀」命名，多个同站链接前缀相同会撞脸；展示标签改用「…/末段路径」一眼区分
        try {
          const u = new URL(n.sub || n.label);
          const segs = u.pathname.split('/').filter(Boolean);
          if (segs.length) {
            let tail = decodeURIComponent(segs[segs.length - 1]);
            if (tail.length > 22) tail = tail.slice(0, 21) + '…';
            shortLabel = '…/' + tail;
          }
        } catch (e) { /* 非标准 URL 保留原标签 */ }
      } else if (n.nodeType === 'item') {
        // 事项胶囊去掉 #http(s):// 标记（链接已由灰色实体节点表达），保留事项名与 @人名，避免一排同前缀的长 URL 胶囊
        const cleaned = n.label.replace(/#[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ').replace(/[ \t]{2,}/g, ' ').replace(/[：:，,、；;]\s*([@\n]|$)/g, '$1').trim();
        if (cleaned) shortLabel = cleaned.replace(/\s+$/g, '');
      }
      const isItem = n.nodeType === 'item';
      const isRoot = isItem && !n.parentItemId;
      const depth = isItem ? itemDepthOf(n) : 0;
      const isGrand = isItem && depth >= 2;
      const isChild = isItem && !isRoot;
      const shape = isGrand
        ? pillShape('└ ' + shortLabel, { maxText: 140, font: '500 11px ' + FONT, pad: 20, minW: 60, h: 24 })
        : isChild
          ? pillShape('↳ ' + shortLabel, { maxText: 152, font: '500 11.5px ' + FONT, pad: 22, minW: 72, h: 27 })
          : isRoot
            ? pillShape(shortLabel, { maxText: 210, font: '700 12.5px ' + FONT, pad: 34, minW: 96, h: 36 })
            : pillShape(shortLabel, { maxText: 186, font: '500 12px ' + FONT, pad: 30, minW: 74, h: 30 });
      const cls = isItem
        ? 'item ' + (isRoot ? 'root' : isGrand ? 'child grand' : 'child lv1') + (n.archived ? ' arch' : '')
        : n.nodeType; // 'pr' | 'link' | 'mention'
      els.push({
        group: 'nodes',
        data: { id: n.id, label: n.label, sub: n.sub || '', path: n.path || '', nodeId: n.nodeId || null, w: shape.w, maxW: shape.maxW, h: n.nodeType === 'item' ? shape.h : 30, disp: shape.disp },
        classes: cls,
      });
    }
    const pushEdge = (s, t, kind, weight) => {
      els.push({
        group: 'edges',
        data: { id: kind + '|' + s + '|' + t, source: s, target: t, kind, sw: kind === 'ref' || kind === 'mention' ? Math.min(3.6, 1.2 + (weight || 1) * 0.45) : 1.2 },
        classes: kind,
      });
    };
    for (const e of baseEdges) {
      if ((e.kind === 'ref' && !state.ref) || (e.kind === 'mention' && !state.mention)) continue;
      if (visIds.has(e.s) && visIds.has(e.t)) pushEdge(e.s, e.t, e.kind, e.weight);
    }
    if (state.hier) {
      for (const n of visible.values()) if (n.parentItemId && visIds.has(n.parentItemId)) pushEdge(n.parentItemId, n.id, 'hier', 1);
    }
    return els;
  }

  // 自动适应视图的缩放上限：勾选节点很少时不再无限制放大到 3~4 倍导致卡片虚大
  const FIT_MAX_ZOOM = 1.3;
  /* cy.resize() 在容器尺寸变化时会同步给各图层 canvas.width 赋值、立即清空位图，而内置 redraw() 只排下一帧 rAF；
     RO 回调处于当帧 layout 后/paint 前（rAF 绘制阶段已过），若不同步补画，过渡动画每一帧 paint 出来的都是空白画布。
     同步 render 仅按当前 pan/zoom 重绘位图，不改 pan/zoom、不停动画、不触发 fit。 */
  function resizeCanvasSync() {
    if (destroyed || !cy) return;
    cy.resize();
    if (typeof cy.renderer === 'function') {
      const r = cy.renderer();
      if (r && typeof r.render === 'function') r.render();
    }
  }
  function fitGraph() {
    stopNodeRevealAnim();
    if (destroyed || !cy.elements().length) return;
    resizeCanvasSync();
    // 图例已是窄矮横条，不再做图例避让，直接全图居中铺满画布（四周留 26px 边距）
    cy.fit(cy.elements(), 26);
    if (cy.zoom() > FIT_MAX_ZOOM) {
      // 以可视画布中心为锚点压回上限，保持 fit 后的居中位置不偏移
      cy.zoom({ level: FIT_MAX_ZOOM, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    }
  }

  /* 立即停止 core 上的视口平移动画（当前图谱 core 动画仅「最小避让」使用；
     Cytoscape 外部写 cy.pan() 不会取消运行中的动画，必须显式 cy.stop(true)）。
     cy.stop(true) 只清 core 动画队列、就地冻结（jumpToEnd 省略）、不触发 complete/pan 事件，重入安全；
     try/catch 兼容未实现 cy.stop 的既有 VM 测试 mock。 */
  function stopNodeRevealAnim() {
    if (!cy || cy.destroyed()) return;
    try { cy.stop(true); } catch (e) {}
  }

  /* 取消延迟自动 fit（挂载初次对齐 / 关闭详情后重 fit）：一旦用户手动动镜头或点击了节点，绝不再自动 fit 打扰 */
  function cancelMountFit() {
    if (mountFitTimer) { clearTimeout(mountFitTimer); mountFitTimer = null; }
    if (closeFitTimer) { clearTimeout(closeFitTimer); closeFitTimer = null; }
  }

  /* 方案 A 最小避让：不改缩放、不动纵向 pan.y、不居中。
     仅当节点渲染包围盒超出最终安全水平区间 [PAD, targetW - PAD] 时做刚好露出的最小水平平移；
     未超界则完全不动镜头并返回 false。targetW 为详情面板展开完成后的目标画布宽度。 */
  const REVEAL_PAD = 28;
  const DETAIL_OPEN_WIDTH = 440; // 与 style.css:289 `#detail.open { width: 440px }` 一致（border-box 含 1px 边框）
  function revealNodeIfOccluded(id, targetW) {
    if (destroyed || !cy || cy.destroyed()) return false;
    const el = cy.getElementById(id);
    if (!el || !el.length || (el.visible && !el.visible())) return false;
    const W = Number(targetW);
    if (!Number.isFinite(W) || W <= 0) return false;
    const rbb = el.renderedBoundingBox(); // 容器 CSS px，含边框/标签；x_rendered = pos.x*zoom + pan.x
    const minX = REVEAL_PAD, maxX = W - REVEAL_PAD;
    let dx = 0;
    if (rbb.x2 > maxX) dx = maxX - rbb.x2;
    if (rbb.x1 + dx < minX) dx = minX - rbb.x1; // 左超界在此生效；超宽节点退化为左缘贴 28
    if (Math.abs(dx) < 0.5) return false;

    stopNodeRevealAnim(); // 先就地停住上一段，保证本次 cy.animate 不进入排队
    const pan = cy.pan();
    cy.animate(
      { pan: { x: pan.x + dx, y: pan.y } }, // y 显式传当前值，保证纵向纹丝不动
      { duration: 200, easing: 'ease-out-cubic' },
    );
    return true;
  }

  /* 对指定节点集合做纯几何最小位移去重叠（分量内部调用，不跨无关分量推挤） */
  function separateOverlapsOn(list, pad) {
    const ns = list || cy.nodes().toArray();
    const n = ns.length;
    if (n < 2) return;
    const padPx = pad == null ? 10 : pad;
    const px = ns.map((x) => x.position('x')), py = ns.map((x) => x.position('y'));
    const ws = ns.map((x) => (x.data('w') || 80) + 6), hs = ns.map((x) => (x.data('h') || 32) + 6); // +6 覆盖双层框外扩与边框余量
    for (let iter = 0; iter < 90; iter++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const hw = (ws[i] + ws[j]) / 2 + padPx;
          const hh = (hs[i] + hs[j]) / 2 + padPx;
          const dx = px[j] - px[i], dy = py[j] - py[i];
          const ox = hw - Math.abs(dx), oy = hh - Math.abs(dy);
          if (ox > 0 && oy > 0) {
            moved = true;
            if (ox < oy) {
              const s = (dx >= 0 ? 1 : -1) * (ox / 2 + 0.2);
              px[i] -= s; px[j] += s;
            } else {
              const s = (dy >= 0 ? 1 : -1) * (oy / 2 + 0.2);
              py[i] -= s; py[j] += s;
            }
          }
        }
      }
      if (!moved) break;
    }
    ns.forEach((x, i) => {
      if (Math.abs(x.position('x') - px[i]) > 1e-4 || Math.abs(x.position('y') - py[i]) > 1e-4) x.position({ x: px[i], y: py[i] });
    });
  }

  /* 纯几何防重叠：只给 newNodes（{ x, y, w, h } 数组，原地改写 x/y）累加位移，fixedNodes 一律不动。
     既检查新-新包围盒重叠，也检查新-旧包围盒重叠（separateOverlapsOn 只检查传入数组内部，不能替代）。 */
  function separateNewFromFixed(newNodes, fixedNodes, pad) {
    const news = newNodes || [], fixeds = fixedNodes || [];
    const n = news.length;
    if (n < 1) return news;
    const padPx = pad == null ? 10 : pad;
    const px = news.map((x) => x.x), py = news.map((x) => x.y);
    const ws = news.map((x) => (x.w || 80) + 6), hs = news.map((x) => (x.h || 32) + 6); // +6 与 separateOverlapsOn 一致覆盖外框余量
    const fws = fixeds.map((x) => (x.w || 80) + 6), fhs = fixeds.map((x) => (x.h || 32) + 6);
    // 1) 松弛迭代：新 vs 固定由新节点承担全部位移，新 vs 新双方各半（就近舒展、尽量不动无冲突者）
    for (let iter = 0; iter < 120; iter++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < fixeds.length; j++) {
          const hw = (ws[i] + fws[j]) / 2 + padPx, hh = (hs[i] + fhs[j]) / 2 + padPx;
          const dx = px[i] - fixeds[j].x, dy = py[i] - fixeds[j].y;
          const ox = hw - Math.abs(dx), oy = hh - Math.abs(dy);
          if (ox > 0 && oy > 0) {
            moved = true;
            if (ox <= oy) px[i] += (dx !== 0 ? (dx > 0 ? 1 : -1) : ((i + j) % 2 === 0 ? 1 : -1)) * (ox + 0.2);
            else py[i] += (dy !== 0 ? (dy > 0 ? 1 : -1) : ((i + j) % 2 === 0 ? 1 : -1)) * (oy + 0.2);
          }
        }
        for (let j = i + 1; j < n; j++) {
          const hw = (ws[i] + ws[j]) / 2 + padPx, hh = (hs[i] + hs[j]) / 2 + padPx;
          const dx = px[j] - px[i], dy = py[j] - py[i];
          const ox = hw - Math.abs(dx), oy = hh - Math.abs(dy);
          if (ox > 0 && oy > 0) {
            moved = true;
            if (ox < oy) {
              const s = (dx !== 0 ? (dx > 0 ? 1 : -1) : ((i + j) % 2 === 0 ? 1 : -1)) * (ox / 2 + 0.2);
              px[i] -= s; px[j] += s;
            } else {
              const s = (dy !== 0 ? (dy > 0 ? 1 : -1) : ((i + j) % 2 === 0 ? 1 : -1)) * (oy / 2 + 0.2);
              py[i] -= s; py[j] += s;
            }
          }
        }
      }
      if (!moved) break;
    }
    // 2) 收敛兜底：仍重叠的新节点按顺序吸附到周围无碰撞网格槽位（已就位的节点不再被后续移动破坏，严格收敛到 0 重叠）
    const collides = (i, x, y) => {
      for (let f = 0; f < fixeds.length; f++) {
        if (Math.abs(x - fixeds[f].x) < (ws[i] + fws[f]) / 2 + padPx && Math.abs(y - fixeds[f].y) < (hs[i] + fhs[f]) / 2 + padPx) return true;
      }
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        if (Math.abs(x - px[j]) < (ws[i] + ws[j]) / 2 + padPx && Math.abs(y - py[j]) < (hs[i] + hs[j]) / 2 + padPx) return true;
      }
      return false;
    };
    for (let i = 0; i < n; i++) {
      if (!collides(i, px[i], py[i])) continue;
      const pitch = Math.max(ws[i], hs[i]) + padPx + 16;
      outer: for (let ring = 1; ring <= 120; ring++) {
        for (let gx = -ring; gx <= ring; gx++) {
          for (let gy = -ring; gy <= ring; gy++) {
            if (Math.max(Math.abs(gx), Math.abs(gy)) !== ring) continue;
            const nx = px[i] + gx * pitch, ny = py[i] + gy * pitch;
            if (!collides(i, nx, ny)) { px[i] = nx; py[i] = ny; break outer; }
          }
        }
      }
    }
    news.forEach((x, i) => { x.x = px[i]; x.y = py[i]; });
    return news;
  }

  /* 连通分量并查集：每个连通分量独立排版后再装箱，避免不同家族互相拉扯或交叉穿插 */
  function computeComponents() {
    const ns = cy.nodes().toArray(), n = ns.length;
    const parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    const idxById = new Map(ns.map((el, i) => [el.id(), i]));
    cy.edges().forEach((e) => {
      const a = idxById.get(e.data('source')), b = idxById.get(e.data('target'));
      if (a === undefined || b === undefined) return;
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    });
    const groups = new Map(), edgeGroups = new Map();
    ns.forEach((el, i) => {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(el);
    });
    cy.edges().forEach((e) => {
      const r = find(idxById.get(e.data('source')));
      if (!edgeGroups.has(r)) edgeGroups.set(r, []);
      edgeGroups.get(r).push(e);
    });
    const comps = [];
    for (const [r, members] of groups.entries()) comps.push({ nodes: members, edges: edgeGroups.get(r) || [] });
    return comps;
  }

  /* 分量包围盒测量（模型坐标，含边框/双层框与文字） */
  function tightBoxOf(nodes) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const n of nodes) {
      const b = n.boundingBox({ includeLabels: true, includeEdges: false });
      x1 = Math.min(x1, b.x1); y1 = Math.min(y1, b.y1);
      x2 = Math.max(x2, b.x2); y2 = Math.max(y2, b.y2);
    }
    return { x1, y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };
  }

  /* MaxRects（Best Short Side Fit）二维紧凑装箱：大分量先放，小分量/孤点自动填进大分量周围与空隙，
     替代旧的单层货架装箱与孤点独立远列（旧法会把画布拉成宽扁带、内部大片留白）。多组目标宽度试排后选「面积小且贴近画布宽高比」者。 */
  function packComponentBoxes(boxes, targetAspect, gapPx) {
    if (!boxes.length) return;
    const gap = gapPx == null ? 34 : gapPx;
    const packs = boxes.map((b) => ({ b, pw: b.w + gap, ph: b.h + gap, px: 0, py: 0 }));
    const totalArea = packs.reduce((s, p) => s + p.pw * p.ph, 0);
    const baseW = Math.sqrt(totalArea * targetAspect);
    const maxPh = Math.max(...packs.map((p) => p.ph));
    const sumPh = packs.reduce((s, p) => s + p.ph, 0);
    const binH = Math.max(sumPh + maxPh, 10000);

    const runOne = (binW, order) => {
      const free = [{ x: 0, y: 0, w: binW, h: binH }];
      for (const p of order) {
        let bestF = null, bestShort = Infinity, bestLong = Infinity, bestY = Infinity, bestX = Infinity;
        for (const f of free) {
          if (p.pw <= f.w && p.ph <= f.h) {
            const lw = f.w - p.pw, lh = f.h - p.ph;
            const shortSide = Math.min(lw, lh), longSide = Math.max(lw, lh);
            if (shortSide < bestShort - 0.01 ||
              (Math.abs(shortSide - bestShort) < 0.01 && (longSide < bestLong - 0.01 ||
                (Math.abs(longSide - bestLong) < 0.01 && (f.y < bestY - 0.01 || (Math.abs(f.y - bestY) < 0.01 && f.x < bestX)))))) {
              bestF = f; bestShort = shortSide; bestLong = longSide; bestY = f.y; bestX = f.x;
            }
          }
        }
        let rx, ry;
        if (bestF) {
          rx = bestF.x; ry = bestF.y;
        } else {
          // 当前候选宽度放不下时的兜底：追加到所有已放置矩形下方（后续按面积+宽高比评分淘汰该宽度）
          let maxBottom = 0;
          for (const q of packs) if (q.pxSet) maxBottom = Math.max(maxBottom, q.py + q.ph);
          rx = 0; ry = maxBottom;
        }
        p.px = rx; p.py = ry; p.pxSet = true;
        // 分裂所有相交空闲矩形并剔除被包含的空闲块
        const nextFree = [];
        for (const f of free) {
          if (rx >= f.x + f.w - 1e-6 || rx + p.pw <= f.x + 1e-6 || ry >= f.y + f.h - 1e-6 || ry + p.ph <= f.y + 1e-6) { nextFree.push(f); continue; }
          if (rx > f.x) nextFree.push({ x: f.x, y: f.y, w: rx - f.x, h: f.h });
          if (rx + p.pw < f.x + f.w) nextFree.push({ x: rx + p.pw, y: f.y, w: f.x + f.w - (rx + p.pw), h: f.h });
          if (ry > f.y) nextFree.push({ x: f.x, y: f.y, w: f.w, h: ry - f.y });
          if (ry + p.ph < f.y + f.h) nextFree.push({ x: f.x, y: ry + p.ph, w: f.w, h: f.y + f.h - (ry + p.ph) });
        }
        free.length = 0;
        for (let i = 0; i < nextFree.length; i++) {
          let contained = false;
          for (let j = 0; j < nextFree.length; j++) {
            if (i === j) continue;
            const a = nextFree[i], b = nextFree[j];
            if (a.x >= b.x - 1e-6 && a.y >= b.y - 1e-6 && a.x + a.w <= b.x + b.w + 1e-6 && a.y + a.h <= b.y + b.h + 1e-6) {
              // 完全相等时只保留先出现者，避免互相判包含全删光
              if (!(a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && j < i)) { contained = true; break; }
            }
          }
          if (!contained) free.push(nextFree[i]);
        }
      }
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const p of packs) {
        x1 = Math.min(x1, p.px); y1 = Math.min(y1, p.py);
        x2 = Math.max(x2, p.px + p.b.w); y2 = Math.max(y2, p.py + p.b.h);
      }
      const w = Math.max(1, x2 - x1), h = Math.max(1, y2 - y1);
      const aspectPenalty = Math.abs(Math.log((w / h) / targetAspect));
      const score = Math.log(w * h) + 0.95 * aspectPenalty;
      return { score, placed: packs.map((p) => ({ px: p.px, py: p.py })), x1, y1 };
    };

    const orderArea = packs.slice().sort((a, b) => b.pw * b.ph - a.pw * a.ph);
    const orderDim = packs.slice().sort((a, b) => Math.max(b.pw, b.ph) - Math.max(a.pw, a.ph));
    let best = null;
    for (const f of [0.78, 0.88, 0.98, 1.08, 1.2, 1.35, 1.55, 1.8]) {
      const bw = baseW * f;
      for (const ord of [orderArea, orderDim]) {
        for (const p of packs) p.pxSet = false;
        const res = runOne(bw, ord);
        if (!best || res.score < best.score - 1e-6) best = res;
      }
    }
    // 按最优放置结果把每个分量的紧凑包围盒左上角平移到目标位置，再整体居中到 (0,0)
    let ox1 = Infinity, oy1 = Infinity, ox2 = -Infinity, oy2 = -Infinity;
    const shifts = packs.map((p, idx) => {
      const tx = best.placed[packs.indexOf(p)].px, ty = best.placed[packs.indexOf(p)].py;
      ox1 = Math.min(ox1, tx); oy1 = Math.min(oy1, ty);
      ox2 = Math.max(ox2, tx + p.b.w); oy2 = Math.max(oy2, ty + p.b.h);
      return { dx: tx - p.b.x1, dy: ty - p.b.y1, nodes: p.b.nodes };
    });
    const cx = (ox1 + ox2) / 2, cyOff = (oy1 + oy2) / 2;
    for (const s of shifts) {
      for (const n of s.nodes) {
        const pos = n.position();
        n.position({ x: pos.x + s.dx - cx, y: pos.y + s.dy - cyOff });
      }
    }
  }
  /* 布局后交叉削减 + 紧凑化：只交换同组节点位置（事项↔事项、实体↔实体，不破坏左右/语义分区）或向邻居重心候选重定位；
     每次移动都要求不重叠，并以精确线段相交计数评判交叉数是否下降（交叉数持平时取关联边总长更短者，让簇更紧凑）。 */
  function reduceCrossings(opts, scopeNodes, scopeEdges) {
    opts = opts || {};
    const budgetMs = opts.budgetMs || 180, maxSweeps = opts.maxSweeps || 12;
    const nodes = scopeNodes || cy.nodes().toArray(), n = nodes.length;
    if (n < 3) return;
    const edges = scopeEdges || cy.edges().toArray(), E = edges.length;
    if (!E) return;
    const px = new Float64Array(n), py = new Float64Array(n), hw = new Float64Array(n), hh = new Float64Array(n);
    const idxById = new Map();
    nodes.forEach((el, i) => {
      const p = el.position();
      px[i] = p.x; py[i] = p.y;
      hw[i] = (el.data('w') || 80) / 2; hh[i] = (el.data('h') || 32) / 2;
      idxById.set(el.id(), i);
    });
    const es = new Int32Array(E), et = new Int32Array(E), adjE = Array.from({ length: n }, () => []);
    let m = 0;
    edges.forEach((e) => {
      const a = idxById.get(e.data('source')), b = idxById.get(e.data('target'));
      if (a === undefined || b === undefined || a === b) return;
      es[m] = a; et[m] = b;
      adjE[a].push(m); adjE[b].push(m);
      m++;
    });
    const NE = m;
    const pad = 10;
    const fitsAt = (i, x, y, skip) => {
      for (let k = 0; k < n; k++) {
        if (k === i || k === skip) continue;
        if (Math.abs(x - px[k]) < hw[i] + hw[k] + pad && Math.abs(y - py[k]) < hh[i] + hh[k] + pad) return false;
      }
      return true;
    };
    const segX = (ax, ay, bx, by, cx, cy2, dx, dy) => {
      const d1 = (bx - ax) * (cy2 - ay) - (by - ay) * (cx - ax);
      const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
      if ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) {
        const d3 = (dx - cx) * (ay - cy2) - (dy - cy2) * (ax - cx);
        const d4 = (dx - cx) * (by - cy2) - (dy - cy2) * (bx - cx);
        return (d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0) ? 1 : 0;
      }
      return 0;
    };
    const stamp = new Int32Array(NE), incList = [];
    let stampVal = 0;
    // 计算一组受影响节点关联边（当前 px/py 下）的交叉数与总边长；只读不写
    const measure = (ia, ib) => {
      stampVal++;
      incList.length = 0;
      const addInc = (k) => {
        for (const e of adjE[k]) if (stamp[e] !== stampVal) { stamp[e] = stampVal; incList.push(e); }
      };
      addInc(ia);
      if (ib !== null && ib !== undefined && ib !== ia) addInc(ib);
      let cross = 0, len2 = 0;
      for (let u = 0; u < incList.length; u++) {
        const e = incList[u];
        const ax = px[es[e]], ay = py[es[e]], bx = px[et[e]], by = py[et[e]];
        const lx = ax - bx, ly = ay - by;
        len2 += Math.sqrt(lx * lx + ly * ly);
        for (let v = u + 1; v < incList.length; v++) {
          const f = incList[v];
          if (es[e] === es[f] || es[e] === et[f] || et[e] === es[f] || et[e] === et[f]) continue;
          cross += segX(ax, ay, bx, by, px[es[f]], py[es[f]], px[et[f]], py[et[f]]);
        }
      }
      // 关联边与非关联边之间的交叉（非关联边只需扫一遍避免重复）
      for (let u = 0; u < incList.length; u++) {
        const e = incList[u];
        const ax = px[es[e]], ay = py[es[e]], bx = px[et[e]], by = py[et[e]];
        for (let f = 0; f < NE; f++) {
          if (stamp[f] === stampVal) continue;
          if (es[e] === es[f] || es[e] === et[f] || et[e] === es[f] || et[e] === et[f]) continue;
          cross += segX(ax, ay, bx, by, px[es[f]], py[es[f]], px[et[f]], py[et[f]]);
        }
      }
      return { cross, len: len2 };
    };
    const groups = [nodes.map((_, i) => i).filter((i) => nodes[i].hasClass('item')), nodes.map((_, i) => i).filter((i) => !nodes[i].hasClass('item'))];
    // 连通分量标记：交换只允许在同一分量内部进行，避免把某簇的事项换到孤点区或别的簇里拉出长跨线
    const compParent = new Int32Array(n);
    for (let i = 0; i < n; i++) compParent[i] = i;
    const cFind = (x) => { while (compParent[x] !== x) { compParent[x] = compParent[compParent[x]]; x = compParent[x]; } return x; };
    for (let e = 0; e < NE; e++) { const ra = cFind(es[e]), rb = cFind(et[e]); if (ra !== rb) compParent[rb] = ra; }
    const compOf = new Int32Array(n);
    for (let i = 0; i < n; i++) compOf[i] = cFind(i);
    const t0 = performance.now();
    for (let sw = 0; sw < maxSweeps; sw++) {
      let improved = false;
      // 1) 同组位置交换
      for (const grp of groups) {
        const lenG = grp.length;
        for (let a = 0; a < lenG; a++) {
          if (performance.now() - t0 > budgetMs) break;
          const i = grp[(a + sw * 7) % lenG];
          for (let b = a + 1; b < lenG; b++) {
            const j = grp[b];
            if (j === i || compOf[i] !== compOf[j]) continue;
            if (opts.sameColOnly && Math.abs(px[i] - px[j]) > 20) continue;
            if (!fitsAt(i, px[j], py[j], j) || !fitsAt(j, px[i], py[i], i)) continue;
            const before = measure(i, j);
            const xi = px[i], yi = py[i];
            px[i] = px[j]; py[i] = py[j]; px[j] = xi; py[j] = yi;
            const after = measure(i, j);
            if (after.cross < before.cross || (after.cross === before.cross && after.len < before.len * 0.95)) {
              improved = true;
            } else {
              px[j] = px[i]; py[j] = py[i]; px[i] = xi; py[i] = yi;
            }
          }
        }
      }
      // 2) 邻居重心候选重定位（解开交叉密集或拉得过长的节点；分层模式禁用以免事项越过左右分栏）
      if (!opts.swapsOnly) for (let i = 0; i < n; i++) {
        if (performance.now() - t0 > budgetMs) break;
        if (!adjE[i].length) continue;
        let mx = 0, my = 0;
        for (const e of adjE[i]) { const nb = es[e] === i ? et[e] : es[e]; mx += px[nb]; my += py[nb]; }
        mx /= adjE[i].length; my /= adjE[i].length;
        const ox = px[i], oy = py[i];
        const cands = [
          [mx, my], [(ox + mx) / 2, (oy + my) / 2],
          [mx - 56, my - 38], [mx + 56, my - 38], [mx - 56, my + 38], [mx + 56, my + 38],
        ];
        let bestPos = null, bestScore = null;
        const before = measure(i, null);
        for (const c of cands) {
          if (Math.hypot(c[0] - ox, c[1] - oy) > 220) continue;
          if (!fitsAt(i, c[0], c[1], -1)) continue;
          px[i] = c[0]; py[i] = c[1];
          const after = measure(i, null);
          if (after.cross < before.cross || (after.cross === before.cross && after.len < before.len * 0.85)) {
            const score = after.cross * 100000 + after.len;
            if (!bestScore || score < bestScore) { bestScore = score; bestPos = [c[0], c[1]]; }
          }
        }
        if (bestPos) { px[i] = bestPos[0]; py[i] = bestPos[1]; improved = true; }
        else { px[i] = ox; py[i] = oy; }
      }
      if (!improved || performance.now() - t0 > budgetMs) break;
    }
    cy.batch(() => {
      nodes.forEach((el, i) => {
        if (Math.abs(el.position('x') - px[i]) > 1e-3 || Math.abs(el.position('y') - py[i]) > 1e-3) el.position({ x: px[i], y: py[i] });
      });
    });
    separateOverlapsOn(nodes, 8);
  }

  let layoutSeq = 0;
  let currentLayout = null;
  let layoutReady = Promise.resolve();

  /* 单连通分量内部排版：力导向用紧凑 fCoSE（更短理想边长、更小排斥/分离度、更强向心力，簇不再甩成大圆环），
     分层用本分量内的左右两栏重心排序（不与其他分量混排，避免跨家族长线穿插）。 */
  function layoutOneComponent(comp, mode, randomize, crossBudgetMs, targetAspect) {
    const ns = comp.nodes;
    if (!ns.length) return;
    if (ns.length === 1 || !comp.edges.length) {
      // 孤点/无边集合：紧凑网格排开即可，无需力导向或列排
      const k = ns.length, cols = Math.ceil(Math.sqrt(k));
      ns.forEach((n, i) => n.position({ x: (i % cols) * 100, y: Math.floor(i / cols) * 56 }));
      separateOverlapsOn(ns, 8);
      return;
    }
    if (mode === 'fcose') {
      const ids = new Set(ns.map((n) => n.id()));
      const subEdges = comp.edges.filter((e) => ids.has(e.source().id()) && ids.has(e.target().id()));
      const sub = cy.collection(ns.concat(subEdges));
      const fc = sub.layout({
        name: 'fcose',
        quality: 'proof',
        randomize: !!randomize,
        animate: false, fit: false,
        nodeDimensionsIncludeLabels: true, avoidOverlap: true,
        nodeSeparation: 30,
        idealEdgeLength: (e) => (e.hasClass('hier') ? 52 : 72),
        edgeElasticity: (e) => (e.hasClass('hier') ? 0.45 : 0.32),
        nodeRepulsion: 5200,
        gravity: 0.32,
        numIter: Math.max(600, Math.min(1800, ns.length * 45)),
        tile: false, packComponents: false,
      });
      fc.run(); // animate:false 同步完成
      separateOverlapsOn(ns, 9);
      reduceCrossings({ budgetMs: crossBudgetMs, maxSweeps: 8 }, ns, subEdges);
      return;
    }
    // 本分量内的两栏分层（左实体、右事项）
    const left = [], right = [];
    ns.forEach((n) => { if (n.hasClass('item')) right.push(n.id()); else left.push(n.id()); });
    const adj = new Map();
    const linkAdj = (a, b) => { if (!adj.has(a)) adj.set(a, new Set()); adj.get(a).add(b); };
    comp.edges.forEach((e) => { linkAdj(e.source().id(), e.target().id()); linkAdj(e.target().id(), e.source().id()); });
    const avgNeighborIdx = (id, orderMap, fallback) => {
      const nb = adj.get(id);
      if (!nb || !nb.size) return fallback;
      let s = 0, c = 0;
      nb.forEach((m) => { if (orderMap.has(m)) { s += orderMap.get(m); c++; } });
      return c ? s / c : fallback;
    };
    const lOrder = new Map(left.map((id, i) => [id, i]));
    const rOrder = new Map(right.map((id, i) => [id, i]));
    for (let it = 0; it < 10; it++) {
      left.sort((a, b) => avgNeighborIdx(a, rOrder, lOrder.get(a)) - avgNeighborIdx(b, rOrder, lOrder.get(b)));
      left.forEach((id, i) => lOrder.set(id, i));
      right.sort((a, b) => avgNeighborIdx(a, lOrder, rOrder.get(a)) - avgNeighborIdx(b, lOrder, rOrder.get(b)));
      right.forEach((id, i) => rOrder.set(id, i));
    }
    let maxH = 24;
    ns.forEach((n) => { maxH = Math.max(maxH, n.data('h') || 30); });
    const rowPitch = maxH + 10, colGap = 22, sideGap = 76;
    const colMetrics = (ids, cols) => {
      const nCols = Math.max(1, Math.min(cols, Math.max(1, ids.length)));
      const mw = new Array(nCols).fill(0);
      ids.forEach((id, k) => {
        const el = cy.getElementById(id);
        mw[k % nCols] = Math.max(mw[k % nCols], (el && el.length ? el.data('w') : 150) || 150);
      });
      const offsets = [];
      let x = 0;
      for (let c = 0; c < nCols; c++) { offsets.push(x); x += mw[c] + colGap; }
      return { offsets, width: ids.length ? Math.max(0, x - colGap) : 0 };
    };
    let best = null;
    for (let lc0 = 0; lc0 <= Math.min(4, left.length); lc0++) {
      for (let rc0 = 1; rc0 <= Math.min(6, Math.max(1, right.length)); rc0++) {
        if (!lc0 && left.length) continue;
        if (lc0 > 1 && !left.length) continue;
        const lRows0 = lc0 ? Math.ceil(left.length / lc0) : 0;
        const rRows0 = Math.ceil(Math.max(1, right.length) / rc0);
        const lm0 = colMetrics(left, lc0), rm0 = colMetrics(right, rc0);
        const w0 = lm0.width + rm0.width + (left.length && right.length ? sideGap : 0) + 20;
        const h0 = Math.max(lRows0, rRows0, 1) * rowPitch;
        const score = Math.abs(Math.log((w0 / h0) / targetAspect)) + Math.log(w0 * h0) * 0.25;
        if (!best || score < best.score) best = { lc: lc0, rc: rc0, score };
      }
    }
    const lc = best ? best.lc : 1, rc = best ? best.rc : 1;
    const lm = colMetrics(left, lc), rm = colMetrics(right, rc);
    left.forEach((id, k) => cy.getElementById(id).position({ x: lm.offsets[k % lm.offsets.length], y: Math.floor(k / lc) * rowPitch }));
    const rx0 = lm.width + (left.length && right.length ? sideGap : 0);
    right.forEach((id, k) => cy.getElementById(id).position({ x: rx0 + rm.offsets[k % rm.offsets.length], y: Math.floor(k / rc) * rowPitch }));
    separateOverlapsOn(ns, 7);
    reduceCrossings({ budgetMs: crossBudgetMs, maxSweeps: 6, swapsOnly: true, sameColOnly: true }, ns, comp.edges);
  }

  function runLayout(opts) {
    stopNodeRevealAnim();
    opts = opts || {};
    layoutSeq++;
    layoutReady = new Promise((resolve) => {
      try {
        if (cy.elements().length) {
          const mode = layoutState.mode;
          const comps = computeComponents();
          const cw = cy.width() || 1100, ch = cy.height() || 650;
          const targetAspect = Math.min(2.1, Math.max(0.8, cw / Math.max(1, ch)));
          // 排序后给大分量更多减交叉时间预算；按节点数比例分配总预算 ~220ms
          comps.sort((a, b) => b.nodes.length - a.nodes.length);
          const totalN = Math.max(1, cy.nodes().length);
          let usedMs = 0;
          const tStart = performance.now();
          comps.forEach((comp, idx) => {
            const share = (comp.nodes.length / totalN) * 220;
            const budget = Math.max(6, Math.min(70, share, 260 - usedMs));
            layoutOneComponent(comp, mode, opts.randomize !== undefined ? opts.randomize : true, budget, Math.min(2.0, Math.max(0.75, targetAspect)));
            usedMs = performance.now() - tStart;
          });
          // 分量级二维紧凑装箱：孤点与小分量填进大分量周围空隙
          const boxes = comps.map((comp) => {
            const b = tightBoxOf(comp.nodes);
            return { x1: b.x1, y1: b.y1, w: b.w, h: b.h, nodes: comp.nodes };
          });
          packComponentBoxes(boxes, targetAspect, 30);
        }
      } catch (err) {
        console.error('layout error', err);
      } finally {
        currentLayout = null;
        updateStats();
        if (opts.fit !== false) fitGraph();
        applyQueryStyles();
        resolve();
      }
    });
  }

  /* 选中与邻域高亮：选中节点加 .sel；一跳邻居加 .hl-nb、与选中节点直接相连的边加 .hl-edge；
     其余节点/边加 .hl-faded / .hl-faded-edge 变淡。与搜索过滤的 dim/dim-edge 类名完全独立，互不清除。
     点空白（closePop(true)）清空 selectedId 后全部移除。逐名单类名增删以兼容极简测试 mock，
     不依赖 connectedEdges / neighborhood 等方法，统一包在 cy.batch 内一次提交样式避免中间态闪烁。 */
  function syncClassesFromPop() {
    const apply = () => {
      const ns = cy.nodes();
      const es = typeof cy.edges === 'function' ? cy.edges() : null;
      cy.nodes().removeClass('sel');
      if (ns && ns.removeClass) { ns.removeClass('hl-nb'); ns.removeClass('hl-faded'); }
      if (es && es.removeClass) { es.removeClass('hl-edge'); es.removeClass('hl-faded-edge'); }
      if (!selectedId) return;
      const el = cy.getElementById(selectedId);
      if (!el || !el.length) return;
      el.addClass('sel');
      if (!ns || !ns.forEach || !es || !es.forEach) return;
      const nbIds = new Set();
      const relEdgeIds = new Set();
      es.forEach((e) => {
        const s = e.data('source'), t = e.data('target');
        if (s === selectedId || t === selectedId) {
          nbIds.add(s); nbIds.add(t);
          relEdgeIds.add(e.id());
        }
      });
      nbIds.delete(selectedId);
      ns.forEach((n) => {
        if (n.id() === selectedId) return;
        n.addClass(nbIds.has(n.id()) ? 'hl-nb' : 'hl-faded');
      });
      es.forEach((e) => {
        e.addClass(relEdgeIds.has(e.id()) ? 'hl-edge' : 'hl-faded-edge');
      });
    };
    if (typeof cy.batch === 'function') cy.batch(apply); else apply();
  }

  function closePop(clearSel) {
    popEl.classList.add('hidden');
    popEl.innerHTML = '';
    popNodeId = null;
    if (clearSel) {
      selectedId = null;
      syncClassesFromPop();
    }
  }

  /* 把出处浮层放在目标节点旁边：依次候选右/左/下/上，选与节点重叠最少且不贴边者 */
  function positionPop(id) {
    if (destroyed || popEl.classList.contains('hidden')) return;
    const el = cy.getElementById(id);
    if (!el || !el.length) return;
    const W = cy.width(), H = cy.height();
    if (!W || !H) return;
    const p = el.position(), pan = cy.pan(), z = cy.zoom();
    const nx = p.x * z + pan.x, ny = p.y * z + pan.y;
    const rbb = el.renderedBoundingBox();
    const hw = rbb.w / 2, hh = rbb.h / 2;
    const pw = popEl.offsetWidth || 300, ph = popEl.offsetHeight || 220;
    const m = 10, gap = 14;
    const minL = m, maxL = Math.max(m, W - pw - m), minT = m, maxT = Math.max(m, H - ph - m);
    const cand = [
      { left: nx + hw + gap, top: ny - ph / 2 },
      { left: nx - hw - gap - pw, top: ny - ph / 2 },
      { left: nx - pw / 2, top: ny + hh + gap },
      { left: nx - pw / 2, top: ny - hh - gap - ph },
    ];
    let best = null;
    cand.forEach((c, idx) => {
      const left = Math.min(maxL, Math.max(minL, c.left));
      const top = Math.min(maxT, Math.max(minT, c.top));
      const ox = Math.max(0, Math.min(left + pw, nx + hw) - Math.max(left, nx - hw));
      const oy = Math.max(0, Math.min(top + ph, ny + hh) - Math.max(top, ny - hh));
      const off = Math.abs(c.left - left) + Math.abs(c.top - top);
      const score = ox * oy + off * 0.5 + idx * 0.01;
      if (!best || score < best.score) best = { left, top, score };
    });
    popEl.style.left = Math.round(best.left) + 'px';
    popEl.style.top = Math.round(best.top) + 'px';
  }

  function openEntityPop(n) {
    popNodeId = n.id;
    popEl.__sources = n.sources || [];
    popEl.innerHTML = `
      <button class="eg-pop-close" title="关闭" aria-label="关闭">✕</button>
      <div class="eg-pop-title">${esc(n.label)}</div>
      <div class="eg-pop-sub">${n.nodeType === 'mention' ? '@人名 实体' : n.nodeType === 'pr' ? 'PR 引用实体' : '链接引用实体'}</div>
      ${n.url ? `<div class="eg-pop-url" title="${esc(n.url)}">${esc(n.url)}</div>` : ''}
      <div class="eg-pop-meta"><span>出现 <b>${n.count || 0}</b> 处</span>${n.lastAt ? `<span>最近 ${esc(fmtTs(n.lastAt))}</span>` : ''}</div>
      ${n.nodeType === 'mention' ? '<div class="eg-pop-acts"><button type="button" class="ec-btn" data-egp="person">查看人物档案</button></div>' : ''}
      ${n.url ? `<div class="eg-pop-acts">
        <button class="ec-btn" data-egp="open">打开</button>
        <button class="ec-btn" data-egp="copy">复制链接</button>
      </div>` : ''}
      <div class="eg-pop-sec">关联出处（点击直达事项详情）</div>
      <div class="es-list eg-pop-list">${(n.sources || []).map((s, i) => entitySourceHtml(s, i, true)).join('') || '<div class="eg-pop-empty">暂无出处</div>'}</div>`;
    popEl.classList.remove('hidden');
    popEl.querySelector('.eg-pop-close').onclick = () => closePop(true);
    const openBtn = popEl.querySelector('[data-egp="open"]');
    if (openBtn) openBtn.onclick = async () => {
      if (!/^https?:\/\//i.test(n.url || '')) { toast('仅允许打开 http/https 链接'); return; }
      try {
        const res = await window.api.openExternal(n.url);
        if (res && res.ok === false) toast(res.error || '打开链接失败');
      } catch (err) { toast('打开链接失败'); }
    };
    const copyBtn = popEl.querySelector('[data-egp="copy"]');
    if (copyBtn) copyBtn.onclick = async () => {
      try { await navigator.clipboard.writeText(n.url); toast('已复制链接'); }
      catch (err) { toast('复制失败，请手动复制'); }
    };
    const personBtn = popEl.querySelector('[data-egp="person"]');
    if (personBtn) personBtn.onclick = (ev) => {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      if (window.PersonUI && window.PersonUI.openPersonFromToken) window.PersonUI.openPersonFromToken(n.token || '');
    };
    popEl.querySelectorAll('.es-row').forEach((row) => {
      const openSrc = () => {
        const s = popEl.__sources && popEl.__sources[Number(row.dataset.esIdx)];
        if (s) openNodeDetailById(s.nodeId);
      };
      row.onclick = openSrc;
      row.onkeydown = (ev) => { if (ev.key === 'Enter' && ev.target === row) { ev.preventDefault(); openSrc(); } };
    });
    positionPop(popNodeId);
  }

  function applyQueryStyles() {
    const q = (state.q || '').trim().toLowerCase();
    const match = new Map();
    cy.nodes().forEach((n) => {
      const okQ = !q || (n.data('label') + ' ' + n.data('sub') + ' ' + n.data('path')).toLowerCase().includes(q);
      match.set(n.id(), okQ);
      n.toggleClass('dim', !okQ);
    });
    cy.edges().forEach((e) => {
      const eDim = !!q && !match.get(e.data('source')) && !match.get(e.data('target'));
      e.toggleClass('dim-edge', eDim);
    });
  }

  function updateStats() {
    const items = cy.nodes('.item').length;
    const refsN = cy.nodes('.pr, .link').length;
    const menN = cy.nodes('.mention').length;
    statsEl.textContent = items + ' 事项 · ' + refsN + ' 引用 · ' + menN + ' 人名 · ' + cy.edges().length + ' 连线';
    emptyEl.classList.toggle('hidden', items + refsN + menN > 0);
    if (!items + refsN + menN) {
      emptyEl.textContent = !checkedIds.size
        ? '当前未勾选任何展示事项 — 在右侧「任务列表」中打勾即可展示'
        : (state.orphan
          ? '当前树上还没有事项'
          : '暂无可见关系节点 — 勾选事项若不含 #链接 或 @人名 时会单独作为事项节点展示');
    }
  }

  /* Cytoscape 原生交互事件：悬停描边、拖拽与点击天然分离（拖拽结束后不再误触 tap） */
  cy.on('mouseover', 'node', (evt) => {
    const n = evt.target;
    n.addClass('hovered');
    const d = n.data();
    tipEl.textContent = d.label + (d.path ? ' ｜ 路径：' + d.path : '') + (n.hasClass('arch') ? '（已归档）' : '') + (d.sub ? ' ｜ ' + d.sub : '');
    tipEl.classList.remove('hidden');
  });
  cy.on('mouseout', 'node', (evt) => {
    evt.target.removeClass('hovered');
    tipEl.classList.add('hidden');
  });
  cy.on('dragstart drag', 'node', () => { lastDragTs = Date.now(); stopNodeRevealAnim(); });
  cy.on('dragfree free', 'node', () => { lastDragTs = Date.now(); tipEl.classList.add('hidden'); });
  cy.on('tap', 'node', (evt) => {
    if (Date.now() - lastDragTs < 150) return;
    const n = baseById.get(evt.target.id());
    if (!n) return;
    tipEl.classList.add('hidden');
    if (n.nodeType === 'item') {
      stopNodeRevealAnim(); // 先冻结上一段未完成的避让动画，基于最新静止 pan 计算本次最小位移
      cancelMountFit();     // 用户已点击节点开始交互，取消挂载延迟 fit 兜底
      closePop(false);
      selectedId = n.id;
      syncClassesFromPop();
      const detailEl = document.getElementById('detail');
      const curD = detailEl ? detailEl.getBoundingClientRect().width : 0;
      const curW = canvasBox.clientWidth; // Cytoscape 容器本体宽度，与 renderedBoundingBox 坐标系同源
      openNodeDetailById(n.nodeId); // 应用内直达真实详情面板（含已归档事项）；同步给 #detail 加 .open
      // #detail 是 #main(flex:1, min-width:0) 的兄弟，#main 吸收 #detail 的全部宽度增量
      const targetW = curW - (DETAIL_OPEN_WIDTH - curD);
      revealNodeIfOccluded(n.id, targetW); // 传图谱节点 id（n.id），非任务 nodeId
    } else {
      stopNodeRevealAnim();
      selectedId = n.id;
      syncClassesFromPop();
      openEntityPop(n); // 在实体节点旁边弹出出处浮层
    }
  });
  cy.on('tap', (evt) => {
    if (evt.target === cy) closePop(true);
  });
  // 用户手动平移/缩放画布立即中止避让动画；出处浮层实时保持锚定
  cy.on('pan zoom', (evt) => {
    if (evt.originalEvent) { stopNodeRevealAnim(); cancelMountFit(); }
    if (popNodeId && !popEl.classList.contains('hidden')) positionPop(popNodeId);
  });
  // Cytoscape 的滚轮缩放内部走 s.zoom({...}) 触发的 pan/zoom 事件不带 originalEvent，
  // 必须在容器 DOM 的原生 wheel / pointerdown（capture）上直接停动画与取消延迟挂载 fit（程序性 cy.zoom/pan 不触发）
  canvasBox.addEventListener('wheel', () => { stopNodeRevealAnim(); cancelMountFit(); }, { capture: true, passive: true });
  canvasBox.addEventListener('pointerdown', () => { stopNodeRevealAnim(); cancelMountFit(); }, true);
  cy.on('position', 'node', (evt) => {
    if (popNodeId && evt.target.id() === popNodeId && !popEl.classList.contains('hidden')) positionPop(popNodeId);
  });

  /* 右侧任务列表：上方任务分类胶囊 + 可勾选清单 */
  /* 分类胶囊与侧边栏「今日」「进行中」「已归档」视图的任务列表口径一致：
     复用主视图 todayShow / 未归档树 / 归档根的遍历规则（不随临时搜索、标签筛选变化），并返回视图内的展示顺序 */
  const pkViewTaskIds = (viewId) => {
    const out = [];
    try {
      if (viewId === 'archived') {
        const archRoots = [];
        (function walk(list) { for (const n of list) { if (n.archived) archRoots.push(n); else walk(n.children); } })(App.state.roots);
        const visit = (n) => { out.push(n.id); for (const c of n.children) if (!c.archived) visit(c); };
        archRoots.forEach(visit);
      } else if (viewId === 'today') {
        const visit = (n) => { out.push(n.id); for (const c of n.children) if (!c.archived && todayShow(c)) visit(c); };
        for (const r of App.state.roots) if (!r.archived && todayShow(r)) visit(r);
      } else { // active（进行中视图）：全部未归档主项 + 未归档子项（含 todo/waiting/done/dropped，非仅 status==='doing'）
        const visit = (n) => { out.push(n.id); for (const c of n.children) if (!c.archived) visit(c); };
        for (const r of App.state.roots) if (!r.archived) visit(r);
      }
    } catch (e) { /* 忽略异常，保证面板不卡死 */ }
    return out;
  };
  const PK_CATS = [
    { id: 'all', label: '全部', viewId: null },
    { id: 'today', label: '今日', viewId: 'today' },
    { id: 'active', label: '进行中', viewId: 'active' },
    { id: 'archived', label: '已归档', viewId: 'archived' },
  ];
  const curPkCat = () => {
    const alias = { doing: 'active', arch: 'archived' };
    const pid = PK_CATS.some((c) => c.id === pickerCat) ? pickerCat : (alias[pickerCat] || 'all');
    pickerCat = pid; // 兼容旧版持久化的 todo / waiting / done 等状态分类 id
    App._egPickerCat = pickerCat;
    return PK_CATS.find((c) => c.id === pid) || PK_CATS[0];
  };

  /* 任务标签快捷选中：取真实任务上的标签字符串数组（含归档任务，兜底 base 节点 tags） */
  const itemTags = (n) => {
    const t = getTask(n.nodeId);
    const tags = t && Array.isArray(t.tags) ? t.tags : (Array.isArray(n.tags) ? n.tags : []);
    return [...new Set(tags.filter((x) => typeof x === 'string' && x.length))];
  };
  const pkTagEntries = () => {
    const map = new Map();
    for (const n of allItems()) {
      for (const tag of itemTags(n)) {
        if (!map.has(tag)) map.set(tag, []);
        map.get(tag).push(n.id);
      }
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh'));
  };
  let lastPkTagSig = null;
  const buildByParent = (items) => {
    const byParent = new Map();
    for (const n of items) {
      const p = n.parentItemId || '';
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(n.id);
    }
    return byParent;
  };
  // 一组事项连同其全部子孙的闭包集合（行勾选级联、标签子树共用）
  const subtreeClosureSet = (seedIds, byParent) => {
    const out = new Set(), stack = Array.from(seedIds);
    while (stack.length) {
      const id = stack.pop();
      if (out.has(id)) continue;
      out.add(id);
      for (const cid of (byParent.get(id) || [])) stack.push(cid);
    }
    return out;
  };
  const tagScopeIds = (tag, items, byParent) => {
    const directIds = items.filter((n) => itemTags(n).includes(tag)).map((n) => n.id);
    return { directCount: directIds.length, idSet: subtreeClosureSet(directIds, byParent) };
  };
  // 分类列表基础集（全部 = 全部候选；其余 = 对应视图实际显示的任务，按视图顺序）
  const pkCatBaseItems = (cat, items) => {
    if (cat.id === 'all') return items.slice();
    const byTaskId = new Map(items.map((n) => [n.nodeId, n]));
    const seen = new Set(), out = [];
    for (const tid of pkViewTaskIds(cat.viewId)) {
      const it = byTaskId.get(tid);
      if (it && !seen.has(it.id)) { out.push(it); seen.add(it.id); }
    }
    return out;
  };
  // 统一计算「分类 ∩ (标签并集)」筛选结果，供清单渲染、标签筛选条、全选共用，保证严格一致
  const pkFilterState = () => {
    const items = allItems();
    const byParent = buildByParent(items);
    const byId = new Map(items.map((n) => [n.id, n]));
    const cat = curPkCat();
    const base = pkCatBaseItems(cat, items);
    const tagEntries = pkTagEntries();
    const existTags = new Set(tagEntries.map((e) => e[0]));
    const unionScope = new Set();
    for (const t of [...pickerTags]) {
      const ts = existTags.has(t) ? tagScopeIds(t, items, byParent).idSet : null;
      // 标签已不存在或与当前分类失去重叠 → 从多选中剔除该标签，其余仍有重叠的标签继续生效
      if (!ts || !base.some((n) => ts.has(n.id))) { pickerTags.delete(t); continue; }
      ts.forEach((id) => unionScope.add(id));
    }
    const list = pickerTags.size ? base.filter((n) => unionScope.has(n.id)) : base;
    return { items, byParent, byId, cat, base, list, tagEntries, unionScope };
  };

  function updatePickerMeta() {
    const st = pkFilterState();
    const { items, byParent, cat, base, list, tagEntries } = st;
    pkCountEl.textContent = '已选 ' + checkedIds.size + '/' + items.length;
    pkCatsEl.querySelectorAll('[data-eg-pk-cat]').forEach((b) => {
      const c = PK_CATS.find((x) => x.id === b.dataset.egPkCat);
      if (!c) return;
      b.classList.toggle('on', c.id === cat.id);
      const cnt = b.querySelector('i');
      if (cnt) {
        const idSet = c.viewId ? new Set(pkViewTaskIds(c.viewId)) : null;
        cnt.textContent = idSet ? items.filter((n) => idSet.has(n.nodeId)).length : items.length;
      }
    });
    // 标签筛选条：
    // 1) 与当前分类无重叠的标签直接不显示；切换分类导致当前筛选标签失去重叠时由 pkFilterState 自动取消该筛选；
    // 2) 计数固定为该标签在当前分类下的匹配总数（含子项），不随清单勾选状态变化；
    // 3) 只有「正在按该标签筛选」时才改颜色（filter-on 仅改色，不加符号/字重变化，宽度恒定不引起换行），不用 on/part 表达勾选进度。
    const countByTag = new Map();
    for (const [tag] of tagEntries) {
      const scope = tagScopeIds(tag, items, byParent).idSet;
      let n = 0;
      for (const it of base) if (scope.has(it.id)) n++;
      if (n > 0) countByTag.set(tag, n);
    }
    const visibleTags = [...countByTag.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
    const sig = visibleTags.map((e) => e[0] + ':' + e[1]).join('\n');
    if (sig !== lastPkTagSig) {
      lastPkTagSig = sig;
      pkTagsEl.classList.toggle('hidden', !visibleTags.length);
      pkTagsEl.innerHTML = visibleTags.length
        ? '<span class="eg-pk-tags-label">🏷 标签</span>' + visibleTags.map(([tag]) =>
          '<button class="atag eg-pk-tag" data-eg-pk-tag="' + esc(tag) + '">' + esc(tag) + '<i>' + countByTag.get(tag) + '</i></button>'
        ).join('')
        : '';
    }
    pkTagsEl.querySelectorAll('[data-eg-pk-tag]').forEach((b) => {
      const tag = b.dataset.egPkTag;
      const isFilter = pickerTags.has(tag);
      b.classList.toggle('filter-on', isFilter);
      b.title = '标签「' + tag + '」在当前「' + cat.label + '」分类下可匹配 ' + countByTag.get(tag) + ' 项（含标签事项的子孙）。'
        + (isFilter ? '已加入筛选（多标签取并集）——再点一次移出筛选（画布已勾选保持不变）' : '点击加入筛选并集，并默认勾选并集事项；可多选标签');
    });
    const bulkAll = rootEl.querySelector('[data-eg-pk-bulk="all"]');
    if (bulkAll) bulkAll.title = '勾选当前列表 ' + list.length + ' 项及其各自子孙';
    const pickerBtn = rootEl.querySelector('[data-eg-act="picker"]');
    pickerBtn.classList.toggle('on', pickerOpen);
    pickerBtn.classList.toggle('filtered', checkedIds.size < items.length);
    pickerBtn.innerHTML = '☑ 任务列表' + (checkedIds.size < items.length ? ' <span class="eg-pk-badge">' + checkedIds.size + '</span>' : '');
  }

  function renderPickerRows() {
    const st = pkFilterState();
    const { byId, cat, list } = st;
    const isAll = cat.id === 'all' && !pickerTags.size; // 仅未叠加标签的「全部」画完整树分支，过滤列表统一用 ↳ + 归属路径
    const depthOf = (n) => {
      let d = 0, cur = n, guard = 0;
      while (cur && cur.parentItemId && guard++ < 12) { d++; cur = byId.get(cur.parentItemId); }
      return d;
    };
    const lastFlag = new Map(), rootKidCount = new Map();
    if (isAll) {
      const groups = new Map();
      for (const n of list) {
        const p = n.parentItemId || '';
        if (!groups.has(p)) groups.set(p, []);
        groups.get(p).push(n.id);
      }
      for (const arr of groups.values()) lastFlag.set(arr[arr.length - 1], true);
      for (const n of list) if (n.parentItemId) rootKidCount.set(n.parentItemId, (rootKidCount.get(n.parentItemId) || 0) + 1);
    }
    pkListEl.innerHTML = list.length ? list.map((n) => {
      const checked = checkedIds.has(n.id);
      const stLabel = n.archived ? '归档' : n.status === 'doing' ? '进行中' : n.status === 'waiting' ? '等待' : n.status === 'done' ? '完成' : n.status === 'dropped' ? '放弃' : '';
      // 列表名省略 #URL 裸链接 token（悬停 title 可见完整原文），避免长链接把行撑成三四行
      const cleanLabel = String(n.label || '').split(/\s+/).filter((tk) => tk && !/^#?https?:\/\//i.test(tk)).join(' ') || n.label;
      const depth = depthOf(n);
      const lvCls = depth === 0 ? ' lv0' : depth === 1 ? ' lv1' : ' lv2';
      const padLeft = 7 + (depth ? Math.min(depth, 5) * 15 : 0);
      const branch = depth
        ? '<span class="eg-pk-branch" aria-hidden="true">' + (isAll ? (lastFlag.get(n.id) ? '└' : '├') : '↳') + '</span>'
        : '';
      const kidBadge = isAll && depth === 0 && rootKidCount.get(n.id)
        ? '<span class="eg-pk-kids" title="含 ' + rootKidCount.get(n.id) + ' 个子事项">' + rootKidCount.get(n.id) + ' 子项</span>' : '';
      const pathClean = n.path ? n.path.replace(/#[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ').replace(/[ \t]{2,}/g, ' ').replace(/\s*›\s*›\s*/g, ' › ').trim() : '';
      const tTags = itemTags(n);
      const tagHtml = tTags.length
        ? '<span class="eg-pk-row-tags">' + tTags.slice(0, 3).map((t) => '<i>' + esc(t) + '</i>').join('') + (tTags.length > 3 ? '<i>+' + (tTags.length - 3) + '</i>' : '') + '</span>'
        : '';
      return '<label class="eg-pk-row' + lvCls + (n.archived ? ' arch' : '') + (checked ? ' on' : '') + '" style="padding-left:' + padLeft + 'px">' +
        '<input type="checkbox" data-eg-pk-item="' + esc(n.id) + '"' + (checked ? ' checked' : '') + '>' +
        branch +
        '<span class="eg-pk-text"><span class="eg-pk-name" title="' + esc(n.label) + '">' + esc(cleanLabel) + '</span>' +
        tagHtml +
        (!isAll && pathClean ? '<span class="eg-pk-path" title="' + esc(n.path) + '">归属：' + esc(pathClean) + '</span>' : '') + '</span>' +
        kidBadge +
        (stLabel ? '<span class="eg-pk-st">' + stLabel + '</span>' : '') +
        '</label>';
    }).join('') : '<div class="eg-pk-empty">' + (pickerTags.size ? '当前「' + esc(cat.label) + '」与所选标签（' + esc([...pickerTags].join('、')) + '）无交集事项' : '该分类下暂无事项') + '</div>';
  }

  function renderPicker() {
    pickerEl.classList.toggle('hidden', !pickerOpen);
    App._egTaskListOpen = pickerOpen;
    pkCatsEl.innerHTML = PK_CATS.map((c) =>
      '<button class="eg-pk-cat" data-eg-pk-cat="' + c.id + '"><span>' + c.label + '</span><i>0</i></button>'
    ).join('');
    updatePickerMeta();
    if (pickerOpen) renderPickerRows();
  }

  /* 统一差量同步图谱元素：按 id 三方对账（移除消失的、保留的原位更新 data/classes 且不动 position、新增的补齐）。
     fit 显式参数化：{ fit: false } 绝不自动 fitGraph；仅显式 { fit: true }（如 picker 勾选/全选）才 fit。 */
  let selFitTimer = null;
  function syncGraphElements({ fit = false } = {}) {
    if (destroyed) return;
    clearTimeout(selFitTimer);
    selFitTimer = null;
    const els = computeElements();
    const wantNodes = els.filter((e) => e.group === 'nodes');
    const wantEdges = els.filter((e) => e.group === 'edges');
    const wantNodeById = new Map(wantNodes.map((e) => [e.data.id, e]));
    const wantEdgeById = new Map(wantEdges.map((e) => [e.data.id, e]));

    const curNodes = cy.nodes().toArray();
    const curEdges = cy.edges().toArray();
    const curNodeById = new Map(curNodes.map((n) => [n.id(), n]));
    const removedEdgeSet = new Set(curEdges.filter((e) => !wantEdgeById.has(e.id())).map((e) => e.id()));
    const removedNodeSet = new Set(curNodes.filter((n) => !wantNodeById.has(n.id())).map((n) => n.id()));
    const curEdgeIds = new Set(curEdges.map((e) => e.id()));
    const addedNodeDefs = wantNodes.filter((e) => !curNodeById.has(e.data.id));
    const addedEdgeDefs = wantEdges.filter((e) => !curEdgeIds.has(e.data.id));

    cy.batch(() => {
      // 先删失效边与失效节点；绝不整批删除保留元素的边，避免连线闪烁/丢失
      curEdges.forEach((e) => { if (removedEdgeSet.has(e.id())) e.remove(); });
      curNodes.forEach((n) => { if (removedNodeSet.has(n.id())) n.remove(); });
    });

    // 保留节点：原位更新 data（label/disp/w/h/sub/path 等）与结构 classes，不触碰 position / zoom / pan
    curNodes.forEach((n) => {
      if (removedNodeSet.has(n.id())) return;
      const def = wantNodeById.get(n.id());
      n.data(def.data);
      n.classes(def.classes);
    });
    // 保留边：原位更新 data（如 sw 权重）与 classes
    curEdges.forEach((e) => {
      if (removedEdgeSet.has(e.id())) return;
      const def = wantEdgeById.get(e.id());
      e.data(def.data);
      e.classes(def.classes);
    });

    // 新节点初始位置：优先已有固定邻居均值 + 多圈螺旋偏移；无固定邻居时用当前可视中心反算的模型坐标
    if (addedNodeDefs.length) {
      const addedCol = cy.add(addedNodeDefs);
      const addedList = addedCol && addedCol.toArray
        ? addedCol.toArray()
        : addedNodeDefs.map((d) => cy.getElementById(d.data.id));
      const pan = cy.pan() || { x: 0, y: 0 };
      const zoom = cy.zoom() || 1;
      const viewCenter = { x: (cy.width() / 2 - pan.x) / zoom, y: (cy.height() / 2 - pan.y) / zoom };
      const neighborIdsById = new Map();
      for (const ed of wantEdges) {
        const { source, target } = ed.data;
        if (!neighborIdsById.has(source)) neighborIdsById.set(source, new Set());
        if (!neighborIdsById.has(target)) neighborIdsById.set(target, new Set());
        neighborIdsById.get(source).add(target);
        neighborIdsById.get(target).add(source);
      }
      const newGeom = addedList.map((el, idx) => {
        const nbs = neighborIdsById.get(el.id()) || new Set();
        const nbPos = [];
        for (const nid of nbs) {
          const ne = curNodeById.get(nid);
          if (ne && !removedNodeSet.has(nid)) nbPos.push(ne.position());
        }
        const cx = nbPos.length ? nbPos.reduce((s, p) => s + p.x, 0) / nbPos.length : viewCenter.x;
        const cy0 = nbPos.length ? nbPos.reduce((s, p) => s + p.y, 0) / nbPos.length : viewCenter.y;
        const k = idx + 1;
        const r = 38 * Math.sqrt(k), a = k * 2.399963229728653; // 黄金角多圈螺旋，保证初始坐标互不叠点
        return { x: cx + r * Math.cos(a), y: cy0 + r * Math.sin(a), w: el.data('w') || 80, h: el.data('h') || 32, el };
      });
      const fixedGeom = curNodes.filter((n) => !removedNodeSet.has(n.id())).map((el) => ({
        x: el.position('x'), y: el.position('y'), w: el.data('w') || 80, h: el.data('h') || 32,
      }));
      separateNewFromFixed(newGeom, fixedGeom, 8);
      cy.batch(() => { newGeom.forEach((g) => g.el.position({ x: g.x, y: g.y })); });
    }

    // 边随后补齐：新增节点与保留节点间、以及新增节点间的边都在此一次补齐且不重复
    const readyNodeIds = new Set(cy.nodes().toArray().map((n) => n.id()));
    const safeEdges = addedEdgeDefs.filter((ed) => readyNodeIds.has(ed.data.source) && readyNodeIds.has(ed.data.target));
    if (safeEdges.length) cy.add(safeEdges);

    if (cy.nodes().unselectify) cy.nodes().unselectify();
    syncClassesFromPop();
    applyQueryStyles();
    updateStats();

    // 出处浮层同步：实体消失则关闭；仍存在则用最新 baseById 数据重建（刷新 __sources），恢复列表滚动与定位
    if (popNodeId && !popEl.classList.contains('hidden')) {
      const fresh = baseById.get(popNodeId);
      if (!fresh || !cy.getElementById(popNodeId).length) {
        closePop(false);
      } else {
        const oldList = popEl.querySelector('.eg-pop-list');
        const prevScroll = oldList ? oldList.scrollTop : 0;
        openEntityPop(fresh);
        const listEl = popEl.querySelector('.eg-pop-list');
        if (listEl) listEl.scrollTop = prevScroll;
        positionPop(popNodeId);
      }
    }
    if (fit) fitGraph();
  }

  function refreshData(newRefs, newMentions) {
    if (destroyed) return;
    const prevKnown = new Set(allItems().map((n) => n.id));
    const prevRelatedFam = new Set();
    for (const [rid, list] of buildFamilies()) if (famHasRel(list)) prevRelatedFam.add(rid);
    const next = Core.buildEntityGraph(App.state.roots, App.state.eventLog, newRefs, newMentions);
    baseNodes = next.nodes; baseEdges = next.edges;
    baseById = new Map(baseNodes.map((n) => [n.id, n]));
    const valid = new Set(allItems().map((n) => n.id));
    for (const id of Array.from(checkedIds)) if (!valid.has(id)) checkedIds.delete(id);
    // 新建或新变为有关联的根事项家族，按整棵树默认带入；孤点开关开启时新出现的孤点家族也带入（用户已手动勾掉的旧家族不强塞）
    const knownRootsSet = new Set(Array.isArray(App._egKnownRoots) ? App._egKnownRoots : []);
    const nextFams = buildFamilies();
    const entries = Array.from(nextFams, ([rid, list]) => ({ rid, hasRel: famHasRel(list), ids: list.map((n) => n.id) }));
    for (const id of egAutoIncludeIds(entries, { knownRootIds: knownRootsSet, prevRelatedRootIds: prevRelatedFam, orphanOn: state.orphan, onMount: false })) {
      checkedIds.add(id);
    }
    for (const rid of nextFams.keys()) knownRootsSet.add(rid);
    App._egKnownRoots = Array.from(knownRootsSet);
    App._egRelRoots = entries.filter(f => f.hasRel).map(f => f.rid);
    persistChecked();
    syncSelectionState();
    renderPicker();
    syncGraphElements({ fit: false });
  }

  function syncChips() {
    rootEl.querySelectorAll('[data-eg-layer]').forEach((b) => b.classList.toggle('on', !!state[b.dataset.egLayer]));
    rootEl.querySelectorAll('[data-eg-layout]').forEach((b) => b.classList.toggle('on', b.dataset.egLayout === layoutState.mode));
    updatePickerMeta();
  }
  function syncSelectionState() {
    syncOrphanState();
    syncChips();
  }
  rootEl.querySelectorAll('[data-eg-layer]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.egLayer;
      if (k === 'orphan') {
        const nextOn = !state.orphan;
        for (const list of buildFamilies().values()) {
          if (famHasRel(list)) continue;
          list.forEach((n) => { if (nextOn) checkedIds.add(n.id); else checkedIds.delete(n.id); });
        }
        persistChecked();
        syncSelectionState();
        renderPicker();
        syncGraphElements({ fit: true });
      } else {
        state[k] = !state[k];
        App._egLayers[k] = state[k];
        syncSelectionState();
        syncGraphElements({ fit: false }); // 图层开关保留已有节点位置与视角
      }
    };
  });

  const togglePicker = (open) => {
    pickerOpen = typeof open === 'boolean' ? open : !pickerOpen;
    stopNodeRevealAnim();
    renderPicker();
    resizeCanvasSync();
  };
  pickerEl.querySelector('.eg-pk-close').onclick = () => togglePicker(false);
  rootEl.querySelectorAll('[data-eg-pk-bulk]').forEach((btn) => {
    btn.onclick = () => {
      if (btn.dataset.egPkBulk === 'all') {
        // 全选作用于当前「分类 ∩ 标签」列表（并连带各项子孙），与筛选结果一致
        const st = pkFilterState();
        if (!st.list.length) { toast('当前筛选列表为空，未勾选事项'); return; }
        const sub = subtreeClosureSet(st.list.map((n) => n.id), st.byParent);
        sub.forEach((id) => checkedIds.add(id));
        toast('已勾选当前列表及其子孙共 ' + sub.size + ' 项');
      } else {
        checkedIds.clear();
      }
      persistChecked();
      syncSelectionState();
      renderPicker();
      syncGraphElements({ fit: true });
    };
  });
  pkCatsEl.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-eg-pk-cat]');
    if (!b) return;
    pickerCat = b.dataset.egPkCat;
    App._egPickerCat = pickerCat;
    // 切换分类保留已生效的标签筛选 → 新分类与标签自动取交集；标签计数同步按新分类计算
    updatePickerMeta();
    renderPickerRows();
  });
  pkTagsEl.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-eg-pk-tag]');
    if (!b) return;
    const tag = b.dataset.egPkTag;
    // 再点已高亮标签：仅把它移出筛选集合，其余已选标签继续取并集；画布已勾选保持不变
    if (pickerTags.has(tag)) {
      pickerTags.delete(tag);
      updatePickerMeta();
      renderPickerRows();
      toast(pickerTags.size
        ? '已移出标签「' + tag + '」，仍按其余 ' + pickerTags.size + ' 个标签并集筛选（画布勾选不变）'
        : '已取消标签筛选（画布已勾选保持不变）');
      return;
    }
    const st = pkFilterState();
    pickerTags.add(tag);
    // 重算含新标签在内的多标签并集，默认勾选并集命中的事项
    const next = pkFilterState();
    const ids = next.list.map((n) => n.id);
    if (!ids.length) { pickerTags.delete(tag); return; } // 无重叠的标签本来就不显示，防御性兜底
    ids.forEach((id) => checkedIds.add(id));
    persistChecked();
    syncSelectionState();
    renderPicker();
    syncGraphElements({ fit: true });
    toast(pickerTags.size === 1
      ? '已筛选并勾选「' + st.cat.label + '」∩ 标签「' + tag + '」共 ' + ids.length + ' 项（含子项）'
      : '已按 ' + pickerTags.size + ' 个标签的并集筛选「' + st.cat.label + '」共 ' + ids.length + ' 项（含子项），新命中项已勾选');
  });
  pkListEl.addEventListener('change', (ev) => {
    const cb = ev.target.closest('input[data-eg-pk-item]');
    if (!cb) return;
    const id = cb.dataset.egPkItem;
    // 勾选/取消某项时，其所有子孙一并勾选/取消（整棵子树闭包）
    const byParent = buildByParent(allItems());
    const sub = subtreeClosureSet([id], byParent);
    if (cb.checked) sub.forEach((x) => checkedIds.add(x));
    else sub.forEach((x) => checkedIds.delete(x));
    // 原位更新当前列表里受影响的行，保留滚动位置
    pkListEl.querySelectorAll('input[data-eg-pk-item]').forEach((inp) => {
      if (!sub.has(inp.dataset.egPkItem)) return;
      inp.checked = cb.checked;
      const row = inp.closest('.eg-pk-row');
      if (row) row.classList.toggle('on', cb.checked);
    });
    persistChecked();
    syncSelectionState();
    syncGraphElements({ fit: true });
    if (sub.size > 1) toast('已' + (cb.checked ? '勾选' : '取消勾选') + '该项及其子孙共 ' + sub.size + ' 项');
  });
  rootEl.querySelectorAll('[data-eg-layout]').forEach((b) => {
    b.onclick = () => {
      const m = b.dataset.egLayout === 'layered' ? 'layered' : 'fcose';
      if (m === layoutState.mode) return;
      layoutState.mode = m;
      App._egLayout = m;
      closePop(false);
      syncChips();
      runLayout({ randomize: m === 'fcose' });
    };
  });
  // 工具栏任意操作（picker、图层、布局、适应视图、重新排版）开始时立即停住未完成的避让动画
  rootEl.querySelector('.eg-toolbar').addEventListener('pointerdown', () => stopNodeRevealAnim(), true);
  rootEl.querySelector('[data-eg-act="picker"]').onclick = () => togglePicker();
  rootEl.querySelector('[data-eg-act="fit"]').onclick = () => { fitGraph(); };
  rootEl.querySelector('[data-eg-act="relayout"]').onclick = () => {
    closePop(false);
    runLayout({ randomize: true });
  };

  // 画布容器宽度变化（详情抽屉开合、任务列表开合、窗口缩放）只同步 Cytoscape 画布尺寸与浮层锚点，
  // 不改变 pan/zoom、不自动居中、不自动 fit、绝不在 RO 内停动画（否则避让动画第一帧就会被 RO 自杀）。
  const ro = new ResizeObserver(() => {
    if (destroyed || !cy) return;
    resizeCanvasSync();
    if (popNodeId && !popEl.classList.contains('hidden')) positionPop(popNodeId);
  });
  ro.observe(canvasHolder);
  // 主题切换时把新主题变量混色后重新应用到 Cytoscape 画布
  let themeTimer = null;
  const mo = new MutationObserver(() => {
    clearTimeout(themeTimer);
    themeTimer = setTimeout(() => {
      if (destroyed || !rootEl.isConnected) return;
      cy.style(buildStyle());
      applyQueryStyles();
    }, 40);
  });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });

  /* 关闭详情面板（点 #d-close、程序化 Detail.close() 等所有移除 #detail.open 的入口）：
     ① 立即取消选中与邻域高亮（复用点空白的 closePop(true)，搜索 dim 不受影响）；
     ② 待抽屉 .2s 宽度展开动画结束后重新 fitGraph() 适应全宽画布（避免按过渡起点宽度算 fit 导致偏左）。
     延迟 fit 复用 cancelMountFit：240ms 内用户点节点/拖拽/滚轮/缩放立即取消；240ms 内重新打开详情也取消。 */
  const detailPanelEl = document.getElementById('detail');
  let detailWasOpen = !!(detailPanelEl && detailPanelEl.classList.contains('open'));
  if (detailPanelEl && detailPanelEl.classList && typeof MutationObserver === 'function') {
    detailCloseMo = new MutationObserver(() => {
      if (destroyed) return;
      if (detailPanelEl.classList.contains('open')) {
        detailWasOpen = true;
        if (closeFitTimer) { clearTimeout(closeFitTimer); closeFitTimer = null; }
        return;
      }
      if (!detailWasOpen) return; // 只在「从开到关」的真实关闭沿触发一次
      detailWasOpen = false;
      closePop(true);
      if (closeFitTimer) clearTimeout(closeFitTimer);
      closeFitTimer = setTimeout(() => {
        closeFitTimer = null;
        if (destroyed || !rootEl.isConnected || !cy) return;
        if (typeof cy.destroyed === 'function' && cy.destroyed()) return;
        if (detailPanelEl.classList.contains('open')) return;
        fitGraph();
      }, 240);
    });
    detailCloseMo.observe(detailPanelEl, { attributes: true, attributeFilter: ['class'] });
  }

  renderPicker();
  cy.add(computeElements()); // 首次挂载全量入图后排版；后续数据/勾选刷新统一走 syncGraphElements 差量对账
  if (cy.nodes().unselectify) cy.nodes().unselectify();
  runLayout({ randomize: true });
  // 若挂载瞬间 #detail 正处于 200ms 宽度开合过渡中，上面同步 runLayout 的 fit 用的是过渡起点宽度；
  // 仅补一次延迟 fit 让初次全景对齐最终画布宽度（用户已手动 pan/zoom 或已点击节点时会被 cancelMountFit 取消）。
  mountFitTimer = setTimeout(() => {
    mountFitTimer = null;
    if (!destroyed) fitGraph();
  }, 240);
  syncSelectionState();

  const ctl = {
    _cy: cy,
    setQuery(q) { state.q = q || ''; applyQueryStyles(); },
    refreshData(refs2, mentions2) { refreshData(refs2, mentions2); },
    whenIdle() { return layoutReady; },
    // 最小只读/调试句柄（供纯 Node 自测与协调者 E2E 验证闭包内状态，不影响业务逻辑）
    _debug: {
      get popNodeId() { return popNodeId; },
      get selectedId() { return selectedId; },
      get orphan() { return state.orphan; },
      openEntityPop(idOrNode) {
        const n = typeof idOrNode === 'string' ? baseById.get(idOrNode) : idOrNode;
        if (n) openEntityPop(n);
        return !!n;
      },
      syncGraphElements(opts) { syncGraphElements(opts); },
      separateNewFromFixed(newNodes, fixedNodes, pad) { return separateNewFromFixed(newNodes, fixedNodes, pad); },
    },
    destroy() {
      destroyed = true;
      layoutSeq++;
      if (currentLayout) { try { currentLayout.stop(); } catch (e) {} currentLayout = null; }
      clearTimeout(themeTimer);
      clearTimeout(selFitTimer);
      cancelMountFit();
      stopNodeRevealAnim(); // 在 cy.destroy() 之前停止 core 动画（函数内判 cy.destroyed()）
      try { ro.disconnect(); } catch (e) {}
      try { mo.disconnect(); } catch (e) {}
      try { if (detailCloseMo) detailCloseMo.disconnect(); } catch (e) {}
      try { if (cy) cy.destroy(); } catch (e) {}
    },
  };
  App._egActiveCtl = ctl;
  return ctl;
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
  const selStart = hadFocus && prev && Number.isInteger(prev.selectionStart) ? prev.selectionStart : null;
  const selEnd = hadFocus && prev && Number.isInteger(prev.selectionEnd) ? prev.selectionEnd : null;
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
    if (hadFocus) {
      const start = selStart != null ? Math.max(0, Math.min(selStart, inp.value.length)) : inp.value.length;
      const end = selEnd != null ? Math.min(Math.max(selEnd, start), inp.value.length) : start;
      inp.focus(); try { inp.setSelectionRange(start, end); } catch (_) {}
    }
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
  if (isWriteLocked()) { toast('当前处于写保护状态，附件未添加'); return; }
  const pendingPins = []; // 本批暂存，整批未中断才入内存并落盘，避免中途触发写锁造成内存与磁盘附件分叉
  for (const f of files) {
    if (isWriteLocked()) break;
    try {
      const buf = await f.arrayBuffer();
      if (isWriteLocked()) break;
      const meta = await window.api.saveAttachment(f.name || '剪贴板图片.png', f.type || 'application/octet-stream', buf);
      if (isWriteLocked()) {
        try { await window.api.deleteAttachment(meta.storedName); } catch (_) {}
        break;
      }
      pendingPins.push({
        id: uid(), ts: Date.now(),
        type: (meta.mime || '').startsWith('image/') ? 'image' : 'file',
        file: { storedName: meta.storedName, name: meta.name, mime: meta.mime, size: meta.size },
      });
    } catch (err) { toast('图片保存失败：' + (err.message || err)); }
  }
  if (isWriteLocked()) { // 本批期间进入写锁：回滚本批已写入的物理附件，不碰 pinboard 内存
    for (const p of pendingPins) {
      try { await window.api.deleteAttachment(p.file.storedName); } catch (_) {}
    }
    toast('当前处于写保护状态，已取消本次附件添加');
    return;
  }
  for (const p of pendingPins) App.state.pinboard.unshift(p); // 新便签排最前（左上角），与原逐个 unshift 顺序一致
  if (pendingPins.length) { save(); renderPinboard(); toast(`置顶区已添加 ${pendingPins.length} 项`); }
}

function bindPinboard() {
  const wrap = document.getElementById('pinboard');
  // 窗口/侧栏宽度变化 → 重新计算列数（定宽列 + 居中）。wrap 本身不重建，观察者长期有效
  new ResizeObserver(layoutPinCols).observe(wrap);

  wrap.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      if (isWriteLocked()) { toast('当前处于写保护状态，未删除附件'); return; }
      const pin = App.state.pinboard.find((x) => x.id === del.dataset.del);
      const delP = (pin && pin.file) ? (() => { try { return Promise.resolve(window.api.deleteAttachment(pin.file.storedName)); } catch (_) { return Promise.resolve(false); } })() : null; // 附件文件一并删除（storedName 唯一，无他处引用）
      App.state.pinboard = App.state.pinboard.filter((p) => p.id !== del.dataset.del);
      saveNow(); renderPinboard();
      if (delP) delP.then((ok) => { if (ok === false) toast('便签已移除，但附件文件删除失败（可能被占用），文件仍保留在磁盘'); }).catch(() => { toast('便签已移除，但附件文件删除异常，文件仍保留在磁盘'); });
      return;
    }
    const dot = e.target.closest('[data-pcolor]');
    if (dot) { // 换便签纸色（并记住，供新便签沿用）
      if (isWriteLocked()) { toast('当前处于写保护状态，未修改便签颜色'); return; }
      const p = App.state.pinboard.find((x) => x.id === dot.dataset.pid);
      if (p) { p.color = Number(dot.dataset.pcolor); App._pinColor = p.color; save(); renderPinboard(); }
      return;
    }
    if (e.target.closest('#pin-add-btn')) { App._pinOpen = true; renderPinboard(); const i = document.getElementById('pin-input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); i.scrollIntoView({ block: 'nearest' }); } return; } // renderPinboard 内已按草稿撑高
    if (e.target.closest('#pin-img-btn')) { document.getElementById('pin-file').click(); return; }
    const isz = e.target.closest('[data-isz]');
    if (isz) { // 图片三档尺寸（大＝满列宽）
      if (isWriteLocked()) { toast('当前处于写保护状态，未修改图片尺寸'); return; }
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
    if (e.isComposing || e.keyCode === 229) return;
    if (e.target.id !== 'pin-input') return;
    // Shift+Enter 换行（多行便签）；输入法选词回车（isComposing / keyCode 229）不误触发保存
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      const v = e.target.value.trim();
      if (v) {
        if (isWriteLocked()) { toast('当前处于写保护状态，未添加便签'); return; }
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
      const card = inp.closest('.pin');
      if (commit) {
        const v = inp.value.trim();
        if (isWriteLocked()) { toast('当前处于写保护状态，未修改便签'); } else if (v && v !== p.text) { p.text = v; p.ts = Date.now(); save(); }
      }
      // 原位恢复 .pin-text，不整块 renderPinboard()：避免 blur 同步重建使 mousedown 目标被摘除而吞掉第一下 click
      const div = document.createElement('div');
      div.className = 'pin-text';
      div.title = '双击编辑';
      div.textContent = p.text;
      inp.replaceWith(div);
      if (card) {
        const meta = card.querySelector('.pin-meta');
        if (meta) meta.textContent = pinTime(p.ts);
      }
    };
    inp.addEventListener('input', () => pinAutoGrow(inp));
    inp.addEventListener('keydown', (ev2) => {
      if (ev2.isComposing || ev2.keyCode === 229) return;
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
    if (isWriteLocked()) return;
    list.splice(to, 0, list.splice(from, 1)[0]); // 挪到目标卡当前位置
    renderPinboard(); // ghost 独立于列表，重渲染不受影响
    const mine = wrap.querySelector(`.pin[data-pid="${drag.id}"]`);
    if (mine) mine.classList.add('dragging');
  });
  const endDrag = (commit) => {
    if (!drag) return;
    if (isWriteLocked()) commit = false;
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
    if (window.PersonUI && window.PersonUI.blockPasteIfInside && window.PersonUI.blockPasteIfInside(e)) { e.preventDefault(); toast('人物记录与消息起草暂不支持添加附件'); return; }
    if (isWriteLocked()) { e.preventDefault(); toast('当前处于写保护状态，已忽略图片/文件粘贴'); return; }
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

/* ---------- 动态视图：按日聚合事件日志（语义单元 + 立项合并展示）---------- */
function shiftDay(day, delta) {
  const d = new Date(day + 'T00:00:00');
  d.setDate(d.getDate() + delta);
  return dstr(d);
}

/* 当日可见单元（Core.digestUnits 已做立项合并与回声过滤），再套时间轴分类开关与搜索 */
function digestUnits(day = App.digestDate) {
  const q = App.search.toLowerCase();
  return Core.digestUnits(App.state, day).filter((u) => {
    if (!App.tlFilter[u.cat]) return false;
    if (q && !u.searchHay.includes(q)) return false;
    return true;
  });
}

function digestRowHtml(u, lane) { // lane＝落位到哪一列，其余列此行留空
  let body;
  if (u.kind === 'note') {
    body = `<div class="ev-card"><div class="ev-note-text">${esc(u.ev.payload.text)}</div></div>`;
  } else if (u.kind === 'file') {
    body = Detail.attachBodyHtml(u.ev);
  } else if (u.planned) {
    body = `<div class="ev-title">新建：${esc(u.ev.payload.title)}${u.ev.payload.due_at ? `（截止 ${esc(u.ev.payload.due_at)}）` : ''}</div>`
      + `<div class="ev-planned" title="立项时一并规划的子项（计划，非完成）">立项分项：${u.planned.map(esc).join('、')}</div>`;
  } else if (u.ev.type === 'node.deleted') {
    const dc = u.ev.payload.descendant_count;
    body = `<div class="ev-title">${u.ev.parent_id ? '删除分项' : '删除主项'}${dc ? `（含 ${dc} 个子分项）` : ''}</div>`;
  } else {
    const parentTitle = u.ev.parent_id && getTask(u.ev.parent_id) ? getTask(u.ev.parent_id).title : u.ev.payload.parent_title;
    body = `<div class="ev-title">${esc(Core.evLabel(u.ev, parentTitle))}</div>`;
  }
  const parentPath = u.path.map(esc).join(' <i>›</i> ');
  return `<div class="ev ${u.cat}${u.alive ? '' : ' ghost'}">
    <div class="dg-cell" style="grid-column:${lane + 1}">
      <span class="ev-dot"></span>
      <div class="dg-task"${u.alive ? ` data-act="open" data-id="${u.nodeId}" title="点击打开该事项"` : ' title="该节点已删除"'}>${parentPath ? parentPath + ' <i>›</i> ' : ''}<b>${esc(u.nodeTitle)}</b></div>
      ${body}
      <div class="ev-time">${u.time}</div>
    </div>
  </div>`;
}

/* 动态泳道归类：0 任务变动（新建/属性） 1 记录沉淀（备注/节点产物） 2 状态（完成/恢复/归档） */
function dgColOf(u) {
  if (u.cat === 'note' || u.cat === 'file') return 1;
  if (u.cat === 'status') return 2;
  return 0;
}
const DG_COLS = ['新建 / 属性', '备注 / 节点产物', '完成 / 状态变更'];

function renderDigest() {
  const box = document.getElementById('task-list');
  destroyEntityGraph();
  box.classList.remove('tl-graph');
  const today = todayStr(), yesterday = shiftDay(today, -1);
  const all = digestUnits();
  const stats = Core.statsLine(Core.buildDayStats(App.state.eventLog, App.state.roots, App.digestDate)); // 语义统计行（R6，LLM 失败降级亦展示此行）
  const counts = DG_COLS.map((_, i) => all.filter((u) => dgColOf(u) === i).length);
  // 分组模式（按分类三泳道 / 按主任务分列）与列序，全局记忆；默认按主任务 + 最近活跃优先
  const layout = App.state.settings.dgLayout === 'cat' ? 'cat' : 'task';
  const order = App.state.settings.dgColOrder === 'list' ? 'list' : 'recent';
  let cols = null, colIdx = null;
  if (layout === 'task') {
    const byRoot = new Map();
    all.forEach((u) => {
      let c = byRoot.get(u.rootId);
      if (!c) { c = { rootId: u.rootId, title: u.path.length ? u.path[0] : u.nodeTitle, alive: u.alive, items: [], last: 0 }; byRoot.set(u.rootId, c); }
      c.items.push(u);
      c.alive = c.alive || u.alive;
      if (!c.title || (u.alive && u.path.length)) c.title = u.path.length ? u.path[0] : u.nodeTitle;
      if (u.ts > c.last) c.last = u.ts;
    });
    cols = [...byRoot.values()];
    if (order === 'recent') cols.sort((a, b) => b.last - a.last); // list 序＝事项树顺序（roots 首见序）
    colIdx = new Map(cols.map((c, i) => [c.rootId, i]));
  }
  const N = Math.max(1, layout === 'task' ? cols.length : 3);
  const laneOf = (u) => (layout === 'task' ? colIdx.get(u.rootId) : dgColOf(u));
  const heads = layout === 'task'
    ? cols.map((c) => `<span${c.alive ? ` data-act="open" data-id="${c.rootId}"` : ''} title="${esc(c.title)} · ${c.items.length} 条动态${c.alive ? '，点击打开该主任务' : '（该主任务已删除）'}">${esc(c.title)}<i>${c.items.length}</i></span>`).join('')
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
        ${all.length ? `<div class="dg-rails">${rails}</div>` + all.map((u) => digestRowHtml(u, laneOf(u))).join('')
          : '<div class="dg-empty">这一天没有动态（可切换日期，或检查上方分类开关）</div>'}
      </div>
    </div></div>
    <div class="dg-sum-spacer"></div>`;
  const wrap = document.getElementById('dg-sum-wrap');
  wrap.innerHTML = summaryBoxHtml(dayEvents(App.digestDate).length > 0); // 总结框按未过滤的当日事件显隐，不受搜索/分类筛选清空影响
  wrap.classList.toggle('hidden', !wrap.innerHTML); // 无动态的日子不显示悬浮框
  const llmPop = document.getElementById('llm-pop');
  if (llmPop && !llmPop.classList.contains('hidden')) positionLLMPop(llmPop, _llmAnchorTrigger || null); // 重绘后把弹层重新贴回最新的 ⚙ 按钮（按钮消失则收起）
  // 已结束的日期：首次查看且尚无总结 → 后台自动生成一次
  if (!isWriteLocked() && all.length && App.digestDate < today && App.sums[App.digestDate] == null
      && !App._sumTried.has(App.digestDate)) {
    App._sumTried.add(App.digestDate);
    generateSummary(App.digestDate);
  }
  if (typeof window !== 'undefined' && window.PersonUI && window.PersonUI.syncForView) window.PersonUI.syncForView(App.view);
}

/* ---------- LLM 当日总结（动态视图底部悬浮框）---------- */
/* 应用固定段：语境 + 日期 + JSON 快照 schema 说明（M1 起总结唯一输入为快照 JSON；
   状态字段是事实的唯一来源，下游提示词不得推翻——固定段不开放修改）。
   弹层中以灰色只读形式展示（日期位显示「（当天）」） */
function sumPromptFixedLines(day) {
  return [
    '以下是一名用户在待办事项应用「迹序」中某一天的工作记录，输入为当日 JSON 快照（唯一事实来源）。',
    `日期：${day}`,
    '',
    '快照 schema 说明（总结时必须严格遵守）：',
    '- coverage：当日记录的起止时间（HH:MM）。仅描述记录覆盖范围，不得用于推断未记录时段的行为（如“下午才开始工作”）。',
    '- items[]：当日有动态的顶层事项（自身无动态但子项有动态的主项作为上下文出现）。主项 → subitems 两级为主，存在第三层时在 subitems 内嵌 children。',
    '  - title：标题；status：当日末态，取值 todo（未开始）/ doing（进行中）/ waiting（等待外部，等待对象见 waiting_on）/ done（已完成）/ dropped（已放弃）。',
    '    ★ status 字段是事实的唯一来源：不得根据备注措辞（如“还差…”“搞定”）推翻、改写或补猜状态。',
    '  - notes[]：当日备注（{t: HH:MM, text: 原文逐字}），是过程记录，措辞不改变 status 的事实。',
    '  - files[]：当日添加的节点产物文件（{t: HH:MM, name: 文件名}），属于当日实际产出的依据。',
    '  - planned_subitems：立项时一并规划的子项标题——只是计划，绝不代表已经做了。',
    '  - created_today：当日新建（各层级均适用，同样只是计划起点）；due_at：截止日期；refs：节点标题与备注中 # 标记 URL 解析出的引用短名列表（如有）；mentions：标题、备注与等待对象（waiting_on）中 @ 标记提及的人名 token 列表（仅非空时出现，如有）。',
    '  - notes_truncated / items_truncated：因超长省略了部分备注或事项的标记，被省略不代表未发生，不要据此推断当天只做了一部分。',
    '- 快照未出现的事项当日无动态；删除的节点不进入快照。',
  ];
}
/* 模式一默认指令尾：三段式输出结构 + "status 是唯一事实来源"铁律 */
const SUM_PROMPT_DEFAULT = [
  '请用中文按以下固定结构输出总结（正文直接以【当日主线】开头；某段没有内容就整段省略，不要写「无」凑数）：',
  '【当日主线】一句话概括当天工作主线。',
  '【已完成 / 进展】实际完成的事项与取得的进展——仅限快照中 status=done 的节点或有明确产出（节点产物/关键备注）的进展，每条一行以 - 开头。',
  '【待完成 / 跟进】尚未完成、需要后续跟进的事项——status 为 todo/doing/waiting 的节点（含当日新建的计划），每条一行以 - 开头。',
  '严禁把「新建待办」「planned_subitems」或「调整属性」表述为「完成了某事」：一项工作只有 status=done 才算完成；waiting 表示在等外部结果，不算完成。',
  '不要复述快照原文，不要客套话。',
];
/* 模式二示例模板 */
const SUM_PROMPT_TPL_EXAMPLE = [
  '你是我的工作助理。以下是 {日期} 我在待办应用「迹序」里当日工作记录的 JSON 快照：',
  '{记录}',
  '注意：status 字段是事实唯一来源（done=已完成、waiting=等待外部、todo/doing=未完成）；planned_subitems 与 created_today 只是计划而非完成；notes 是过程备注，措辞不改变状态。',
  '请用中文输出三段：【主线】【已完成】【待跟进】，每条以 - 开头，不复述原文、不客套。',
].join('\n');
/* 提示词组装。settings.sumPrompt 两种形态：
   对象 { mode: 'tail'|'tpl', tail, tpl }（两模式草稿各自保留）；字符串为旧格式兼容（含 {记录} 视为模板）。
   模式一（tail）：固定段 + 当日快照 JSON + 指令尾（空 = 默认三段式）；
   模式二（tpl）：用户全文即完整提示词，{记录}＝快照 JSON 序列化、{日期} 占位替换，应用不附加任何内容 */
function buildSumPrompt(day, record) {
  const sp = App.state.settings.sumPrompt;
  const cfg = typeof sp === 'string'
    ? (sp.includes('{记录}') ? { mode: 'tpl', tpl: sp } : { mode: 'tail', tail: sp })
    : (sp && typeof sp === 'object' ? sp : {});
  const tpl = (cfg.tpl || '').trim(), tail = (cfg.tail || '').trim();
  if (cfg.mode === 'tpl' && tpl) {
    // 第二个参数传函数，防止备注里的 $&、$'、$` 被 String.replace 当作特殊替换符插坏 JSON
    return tpl.replace(/\{记录\}/g, () => record).replace(/\{日期\}/g, () => day);
  }
  return [...sumPromptFixedLines(day), '', record, '', tail || SUM_PROMPT_DEFAULT.join('\n')].join('\n');
}
function llmCfg() {
  // 配置统一由主进程 llm:detect 给出：手动 settings.json 优先，其次 CC-Switch / Claude Code
  return App._ccLLM || null;
}

async function generateSummary(day, force = false) {
  if (isWriteLocked()) { toast('当前处于写保护状态，未生成总结'); return; }
  const draftAtStart = App._sumDrafts.get(day); // 记录生成前草稿快照，完成时不覆盖生成期间的手写改动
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
  if (!dayEvents(day).length) { App._sumState = { day, status: 'empty' }; rerender(); return; }
  App._sumState = { day, status: 'loading' };
  rerender();
  // §4 契约：快照 JSON 是 LLM 唯一输入（状态字段为事实唯一来源）；超长按粒度裁减（不硬切字符串，保证 JSON 与提示词指令完整）
  const snap = Core.buildSnapshot(App.state, day);
  const record = Core.fitSnapshotJson(snap, (rec) => buildSumPrompt(day, rec), Core.CONFIG.SUM_TRUNCATE);
  const prompt = buildSumPrompt(day, record);
  let r;
  try { r = await window.api.llmSummarize({ prompt }); }
  catch (e) { r = { error: e.message || String(e) }; }
  if (r && r.text) {
    if (isWriteLocked()) {
      // LLM 等待期间进入写锁：绝不写 md、不改 sums、不动草稿与编辑态
      App._sumState = null;
      toast('当前处于写保护状态，AI 生成的总结未写入本地文件');
      rerender();
      return;
    }
    // summary:write 失败时返回 false 而非抛异常，必须检查返回值，写盘失败不能当成已保存
    const ok = await window.api.summaryWrite(day, r.text).catch(() => false);
    if (ok === false) {
      App._sumState = { day, status: 'error', msg: '总结已生成，但写入本地文件失败（请检查 summaries 目录权限）' };
      rerender();
      return;
    }
    App.sums[day] = r.text;
    App._sumState = null;
    if (App._sumDrafts.get(day) === draftAtStart) {
      App._sumDrafts.delete(day); // 新文已落盘展示且草稿未变，清掉该日旧草稿防止盖回新文
      if (App._sumEdit === day) App._sumEdit = null; // 仅退出该日编辑态，不动其他日期的 _sumEdit
    } else {
      // 生成期间草稿被修改/新增：保留新草稿与当前编辑态，让用户继续处理
      toast('已生成新总结，编辑框里未保存的手写草稿已为你保留');
    }
  } else {
    App._sumState = { day, status: 'error', msg: (r && r.error) || '调用失败' };
  }
  rerender();
}

function summaryBoxHtml(hasEvents) {
  const day = App.digestDate, today = todayStr();
  const cfg = llmCfg();
  const sum = App.sums[day];
  if (!hasEvents && !(sum != null || App._sumEdit === day || (App._sumDrafts && App._sumDrafts.has(day)))) return '';
  const st = App._sumState && App._sumState.day === day ? App._sumState : null;
  const head = `
    <div class="dg-sum-head">
      <span>✨</span><b>当日总结</b>
      ${cfg ? `<span class="dg-sum-src">· ${esc(cfg.source)}${cfg.model ? ' · ' + esc(cfg.model) : ''}</span>` : '<span class="dg-sum-src warn">· 未配置模型</span>'}
      <span style="flex:1"></span>
      <button class="dg-sum-btn" data-sum="cfg" title="配置模型 API">⚙</button>
      ${sum != null ? `<button class="dg-sum-btn${App._sumEdit === day ? ' on' : ''}" data-sum="edit" title="手动编辑总结">✎</button>` : '<button class="dg-sum-btn" data-sum="edit" title="手写总结">✎</button>'}
      ${sum != null ? '<button class="dg-sum-btn" data-sum="gen" title="重新生成">↻</button>' : ''}
      <button class="dg-sum-btn" data-sum="file" title="查看本地总结文件（summaries\日期.md）">📂</button>
      <button class="dg-sum-btn" data-sum="fold" title="${App._sumFold ? '展开' : '收起'}">${App._sumFold ? '▴' : '▾'}</button>
    </div>`;
  let body = '';
  if (!App._sumFold) {
    if (App._sumEdit === day) {
      const draft = App._sumDrafts.has(day) ? App._sumDrafts.get(day) : (sum != null ? sum : ''); // 草稿优先（含用户清空的 ''）
      body = `<div class="dg-sum-edit">
        <textarea class="dg-sum-ta" data-day="${esc(day)}" spellcheck="false">${esc(draft == null ? '' : draft)}</textarea>
        <div class="dg-sum-ebar">
          <span class="dg-sum-hint">Ctrl+Enter 保存 · Esc 取消${sum != null ? ' · 清空保存可删除' : ''}</span>
          <button class="dg-sum-btn" data-sum="edit-cancel">取消</button>
          <button class="dg-sum-btn primary" data-sum="edit-save">保存</button>
        </div>
      </div>`;
    }
    else if (st && st.status === 'loading') body = `<div class="dg-sum-body dim">正在生成当日总结…</div>`;
    else if (st && st.status === 'noconf') body = `<div class="dg-sum-body dim">尚未配置模型 API。电脑上装有 CC-Switch 时会自动使用其当前配置的模型；也可点右侧 ⚙ 手动配置。<br><button class="dg-sum-btn primary" data-sum="cfg">⚙ 去配置</button><button class="dg-sum-btn" data-sum="edit">手写总结</button></div>`;
    else if (st && st.status === 'error') body = `<div class="dg-sum-body dim">生成失败：${esc(st.msg || '')}<br><button class="dg-sum-btn primary" data-sum="gen">重试</button></div>`;
    else if (sum != null) body = `<div class="dg-sum-body">${esc(sum)}</div>`;
    else if (day < today) body = `<div class="dg-sum-body dim">尚未生成当日总结。<button class="dg-sum-btn primary" data-sum="gen">立即生成</button><button class="dg-sum-btn" data-sum="edit">手写总结</button></div>`;
    else body = `<div class="dg-sum-body dim">今天结束后将自动生成当日总结，也可现在生成：<button class="dg-sum-btn primary" data-sum="gen">总结今天</button><button class="dg-sum-btn" data-sum="edit">手写总结</button></div>`;
  }
  return `<div class="dg-sum">${head}${body}</div>`;
}

/* 模型 API 配置弹层：锚定触发按钮（默认自上方弹出、右缘对齐，空间不足自动翻下方） */
let _llmKeyHandler = null, _llmAnchorTrigger = null;
async function openLLMPop(trigger) {
  const manual = await window.api.llmGetManualConfig().catch(() => null);
  let pop = document.getElementById('llm-pop');
  if (!pop) { pop = document.createElement('div'); pop.id = 'llm-pop'; document.body.appendChild(pop); }
  const det = App._ccLLM;
  // Key 只预填手动 settings.json 里的值；自动检测（CC-Switch/Claude Code）的 Key 不进入页面
  const v = (k) => (manual && manual[k]) || (k !== 'key' && det ? det[k] : '') || '';
  // 归一化总结提示词配置：对象（{ mode, tail, tpl }）为现行格式；字符串为旧格式兼容（含 {记录} 视为模板）
  const spRaw = App.state.settings.sumPrompt;
  const cfg = typeof spRaw === 'string'
    ? (spRaw.includes('{记录}') ? { mode: 'tpl', tail: '', tpl: spRaw } : { mode: 'tail', tail: spRaw, tpl: '' })
    : (spRaw || { mode: 'tail', tail: '', tpl: '' });
  pop.innerHTML = `
    <div class="llm-title">模型 API 配置</div>
    <div class="llm-note">${det
      ? `当前使用 <b>${esc(det.source)}</b> 的配置（${esc(det.model || det.base)}）。保存后写入本应用的 <b>settings.json</b>（与 Claude Code 配置同构）并优先生效；全部清空保存则删除该文件、恢复自动检测。`
      : '未检测到 CC-Switch / Claude Code 配置，可填写任意 Anthropic 兼容接口（保存到本应用的 settings.json，data.json 不含 API Key）。'}</div>
    <label>接口地址 Base URL<input id="llm-base" type="text" placeholder="https://… " value="${esc(v('base'))}"></label>
    <label>API Key<input id="llm-key" type="password" placeholder="${esc(manual ? 'sk-…' : (det ? '自动检测生效中，留空则不修改 API 配置' : 'sk-…'))}" value="${esc(v('key'))}"></label>
    <label>模型<input id="llm-model" type="text" placeholder="如 glm-5.3" value="${esc(v('model'))}"></label>
    <label>总结提示词（仅用于动态视图当日总结）</label>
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
      <div class="sum-note">你的全文即完整提示词：{记录}＝当天快照 JSON 序列化、{日期}＝日期。应用不再附加 schema 与分类语义等任何说明（如「planned_subitems 只是计划、status 是事实唯一来源」），需要请自行写明。</div>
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
  _llmAnchorTrigger = trigger || null;
  if (_llmKeyHandler) document.removeEventListener('keydown', _llmKeyHandler);
  _llmKeyHandler = (e) => {
    if (e.key !== 'Escape') return;
    const cf = document.getElementById('confirm-ov');
    if (cf && cf.classList.contains('show')) return; // 上层确认框打开时不抢关模型配置弹层
    closeLLMPop();
  };
  document.addEventListener('keydown', _llmKeyHandler);
  const firstInput = pop.querySelector('#llm-base');
  if (firstInput) firstInput.focus();
  pop.querySelector('#llm-save').onclick = async () => {
    const nv = {
      base: pop.querySelector('#llm-base').value.trim(),
      key: pop.querySelector('#llm-key').value.trim(),
      model: pop.querySelector('#llm-model').value.trim(),
    };
    // 自动检测配置（无手动 settings.json）下 Key 留空：视为“不改 API 配置”（如只改了总结提示词），跳过 API 写入
    const keepAuto = !manual && !nv.key;
    if (keepAuto || (nv.base && nv.key) || (!nv.base && !nv.key)) {
      if (!keepAuto) {
        const r = await window.api.llmWriteConfig(nv.base, nv.key, nv.model).catch((e) => ({ error: e.message || String(e) }));
        if (!r || r.error) { toast('保存失败：' + ((r && r.error) || '未知错误')); return; }
        App._ccLLM = await window.api.llmDetect().catch(() => null); // 立即生效
      }
      // 总结提示词：随 data.json 保存（偏好，非密钥）；两模式草稿各自保留，都为空 = 用内置默认
      const tail = pop.querySelector('#llm-sum-tail').value.replace(/\s+$/, '');
      const tpl = pop.querySelector('#llm-sum-tpl').value.replace(/\s+$/, '');
      App.state.settings.sumPrompt = (tail || tpl) ? { mode: sumMode(), tail, tpl } : null;
      save();
      closeLLMPop();
      if (App.view === 'digest') { App._sumTried.delete(App.digestDate); renderDigest(); }
      toast(keepAuto ? '提示词已保存（沿用自动检测的 API 配置）' : (nv.base ? '已保存到 settings.json' : '已恢复自动检测'));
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
    if (_llmAnchorTrigger) positionLLMPop(pop, _llmAnchorTrigger); // 切换模式改变高度时保持紧贴按钮
  };
  pop.querySelectorAll('.sum-pmode button').forEach((b) => { b.onclick = () => setSumMode(b.dataset.pmode); });
  setSumMode(cfg.mode === 'tpl' ? 'tpl' : 'tail');
  positionLLMPop(pop, _llmAnchorTrigger); // 模式面板确定后再量最终高度定位，保证紧贴触发按钮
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

// 锚定弹层定位：保证不遮挡触发按钮，并选离按钮最近的一侧（上/左/下/右）放置，附小三角指向按钮
function llmAnchorUsable(el) {
  if (!el || el.isConnected === false) return false;
  if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
  if (typeof el.closest === 'function') {
    try {
      if (el.closest('.hidden')) return false;
      const dr = el.closest('#person-drawer');
      if (dr && (!dr.classList || !dr.classList.contains('pd-open'))) return false;
    } catch (_) {}
  }
  return true;
}
function positionLLMPop(pop, trigger) {
  // renderDigest() 会重建总结卡片从而替换 ⚙ 按钮；定位时优先取当前 DOM 中的最新触发按钮，避免锚到游离旧节点跳到左上角
  let anchor = llmAnchorUsable(trigger) ? trigger : null;
  if (!anchor) anchor = document.querySelector('#dg-sum-wrap [data-sum="cfg"]');
  if (!llmAnchorUsable(anchor)) { closeLLMPop(); return; }
  _llmAnchorTrigger = anchor;
  trigger = anchor;
  const r = trigger.getBoundingClientRect();
  const gap = 8, pad = 8, w = pop.offsetWidth, h = pop.offsetHeight;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const overlapArea = (l, t) => {
    const ow = Math.max(0, Math.min(l + w, r.right) - Math.max(l, r.left));
    const oh = Math.max(0, Math.min(t + h, r.bottom) - Math.max(t, r.top));
    return ow * oh;
  };
  // 四个候选方位（弹层与按钮之间始终留 gap，坐标夹在视口内）
  const candidates = [
    { side: 'top', left: r.right - w, top: r.top - h - gap },
    { side: 'left', left: r.left - w - gap, top: Math.min(r.bottom - h, r.top + r.height / 2 - h / 2) },
    { side: 'bottom', left: r.right - w, top: r.bottom + gap },
    { side: 'right', left: r.right + gap, top: r.top + r.height / 2 - h / 2 },
  ].map((c) => ({ ...c, left: clamp(c.left, pad, innerWidth - w - pad), top: clamp(c.top, pad, innerHeight - h - pad) }));

  // 按优先级取第一个：不与按钮重叠，且弹层有一侧贴近按钮（间距 <= 40px）
  const prox = (c) => Math.max(0, Math.max(r.left - (c.left + w), c.left - r.right)) + Math.max(0, Math.max(r.top - (c.top + h), c.top - r.bottom));
  let pick = candidates.find((c) => overlapArea(c.left, c.top) === 0 && prox(c) <= 40)
    || candidates.slice().sort((a, b) => (overlapArea(a.left, a.top) - overlapArea(b.left, b.top)) || (prox(a) - prox(b)))[0];

  pop.style.left = Math.round(pick.left) + 'px';
  pop.style.top = Math.round(pick.top) + 'px';

  // 小三角指向按钮中心
  let ar = pop.querySelector('.llm-arrow');
  if (!ar) { ar = document.createElement('div'); ar.className = 'llm-arrow'; pop.appendChild(ar); }
  ar.className = 'llm-arrow ' + (pick.side === 'top' ? 'bottom' : pick.side === 'bottom' ? 'top' : pick.side === 'left' ? 'right' : 'left');
  const cx = r.left + r.width / 2 - pick.left, cy = r.top + r.height / 2 - pick.top;
  ar.style.left = ar.style.top = ar.style.right = ar.style.bottom = '';
  if (pick.side === 'top') { ar.style.left = Math.round(clamp(cx, 14, w - 26)) + 'px'; ar.style.bottom = '-12px'; }
  else if (pick.side === 'bottom') { ar.style.left = Math.round(clamp(cx, 14, w - 26)) + 'px'; ar.style.top = '-12px'; }
  else if (pick.side === 'left') { ar.style.top = Math.round(clamp(cy, 14, h - 26)) + 'px'; ar.style.right = '-12px'; }
  else { ar.style.top = Math.round(clamp(cy, 14, h - 26)) + 'px'; ar.style.left = '-12px'; }
}

/* 保存手动编辑的总结：写回 md 文件（文件为准），再更新内存并退出编辑态 */
async function saveSumEdit(day) {
  const ta = document.querySelector('#dg-sum-wrap .dg-sum-ta');
  const key = (ta && ta.dataset.day) || App._sumEdit || day; // 以当前编辑框所属 day 为准，防切日串写
  if (!ta && !App._sumDrafts.has(key)) return;
  const text = (ta ? ta.value : App._sumDrafts.get(key) || '').replace(/\s+$/, ''); // 去尾部空白，保留内部换行
  if (isWriteLocked()) { toast('当前处于写保护状态，总结未保存（你的草稿已保留在编辑框中）'); return; }
  if (!text.trim()) {
    if (App.sums[key] == null) {
      App._sumDrafts.delete(key);
      if (App._sumEdit === key || !App._sumEdit) App._sumEdit = null;
      renderDigest();
      toast('内容为空，未保存');
      return;
    }
    const confirmed = await Promise.resolve(uiConfirm(`确定清空并删除 ${key} 的总结吗？对应的 .md 文件将被删除。`, { okText: '删除', danger: true })).catch(() => false);
    if (!confirmed) return; // 取消：保持编辑态与草稿
    if (isWriteLocked()) { toast('当前处于写保护状态，总结未删除（你的草稿已保留在编辑框中）'); return; }
    if (!window.api || typeof window.api.summaryDelete !== 'function') { toast('当前环境不支持删除总结文件'); return; }
    const delMapHadKeyBefore = App._sumDrafts.has(key);
    const delMapDraftBefore = App._sumDrafts.get(key);
    const delOk = await Promise.resolve().then(() => window.api.summaryDelete(key)).then((r) => r !== false, () => false);
    if (delOk) {
      delete App.sums[key];
      const delDraftChanged = App._sumDrafts.has(key) !== delMapHadKeyBefore || App._sumDrafts.get(key) !== delMapDraftBefore;
      if (delDraftChanged) {
        App._sumEdit = key;
        toast('总结文件已删除，新输入的内容已保留为草稿');
      } else {
        App._sumDrafts.delete(key);
        if (App._sumEdit === key || !App._sumEdit) App._sumEdit = null;
        toast('已删除 ' + key + ' 总结');
      }
      App._sumTried.add(key); // 防 renderDigest 对过去日期立即重新自动生成刚删掉的总结
      if (App._sumState && App._sumState.day === key) App._sumState = null;
      renderDigest();
    } else {
      toast('删除总结失败，原文件仍保留');
    }
    return;
  }
  // 比较 await 前后 _sumDrafts 同一数据源，精确捕捉 IPC 往返期间 input 监听写入的新草稿（不受 ta.value 程序化改动或去尾空白干扰）
  const mapHadKeyBefore = App._sumDrafts.has(key);
  const mapDraftBefore = App._sumDrafts.get(key);
  const ok = await window.api.summaryWrite(key, text).catch(() => false);
  if (ok === false) { toast('保存失败：无法写入 summaries 目录'); return; }
  App.sums[key] = text;
  const draftChanged = App._sumDrafts.has(key) !== mapHadKeyBefore || App._sumDrafts.get(key) !== mapDraftBefore;
  if (draftChanged) {
    renderDigest(); // 草稿优先分支会把新草稿回填到仍打开的 textarea
    toast('已保存，编辑框中有新的未保存修改');
    return;
  }
  App._sumDrafts.delete(key); // 仅写盘成功且等待期间未再输入时清草稿
  if (App._sumEdit === key || !App._sumEdit) App._sumEdit = null;
  renderDigest();
  toast('已保存到 ' + key + '.md');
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
    else if (a === 'cfg') {
      const p = document.getElementById('llm-pop');
      if (p && !p.classList.contains('hidden')) closeLLMPop(); // 再次点击 ⚙ 收起弹层
      else openLLMPop(sb).catch((err) => toast('打开配置失败：' + ((err && err.message) || err)));
    }
    else if (a === 'file') window.api.summaryReveal(App.digestDate).catch(() => {});
    else if (a === 'edit') { App._sumEdit = App.digestDate; App._sumFold = false; renderDigest(); setTimeout(() => { const ta = document.querySelector('#dg-sum-wrap .dg-sum-ta'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }); }
    else if (a === 'edit-save') saveSumEdit(App._sumEdit || App.digestDate);
    else if (a === 'edit-cancel') { App._sumEdit = null; renderDigest(); } // 草稿留在 _sumDrafts，再点编辑可恢复
  });
  // 手动总结输入：按 textarea.dataset.day 写草稿，不用可变的 App.digestDate
  document.getElementById('dg-sum-wrap').addEventListener('input', (e) => {
    if (!e.target || !e.target.classList || !e.target.classList.contains('dg-sum-ta')) return;
    const day = e.target.dataset ? e.target.dataset.day : null;
    if (day) App._sumDrafts.set(day, e.target.value);
  });
  // 编辑态键盘：Ctrl+Enter 保存，Esc 取消
  document.getElementById('dg-sum-wrap').addEventListener('keydown', (e) => {
    if (!e.target.closest || !e.target.closest('.dg-sum-ta')) return;
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveSumEdit(App._sumEdit || App.digestDate); }
    else if (e.key === 'Escape') { e.preventDefault(); App._sumEdit = null; renderDigest(); }
  });
  document.addEventListener('click', (e) => { // 配置弹层外部点击关闭
    const p = document.getElementById('llm-pop');
    if (!p || p.classList.contains('hidden')) return;
    if (!e.target.isConnected) return;
    if (!p.contains(e.target) && !e.target.closest('[data-sum="cfg"]') && !e.target.closest('[data-llm-cfg]')) closeLLMPop();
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
      const prevDay = App.digestDate;
      if (a === 'prev') App.digestDate = shiftDay(App.digestDate, -1);
      else if (a === 'next') { const n = shiftDay(App.digestDate, 1); if (n <= today) App.digestDate = n; }
      else if (a === 'today') App.digestDate = today;
      else if (a === 'yesterday') App.digestDate = shiftDay(today, -1);
      if (App.digestDate !== prevDay) App._sumEdit = null; // 切日退出编辑态，草稿按日留在 Map
      renderDigest(); renderSidebar();
      return;
    }
    const open = e.target.closest('[data-act="open"]');
    if (open) { App.selectedId = open.dataset.id; Detail.render(getTask(open.dataset.id)); }
  });
  list.addEventListener('change', (e) => {
    if (e.target.id === 'dg-date' && App.view === 'digest') {
      const prevDay = App.digestDate;
      App.digestDate = e.target.value || todayStr();
      if (App.digestDate !== prevDay) App._sumEdit = null;
      renderDigest(); renderSidebar();
    }
  });
  window.addEventListener('resize', () => {
    const p = document.getElementById('llm-pop');
    if (p && !p.classList.contains('hidden')) positionLLMPop(p, _llmAnchorTrigger || null);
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
    if (App.view === 'messages') return;
    const row = e.target.closest('.task'); if (!row || row.classList.contains('addchild-row')) return;
    App.dragId = row.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', App.dragId);
  });
  list.addEventListener('dragover', (e) => {
    if (App.view === 'messages') return;
    e.preventDefault();
    clearDropHint();
    App.dropTarget = null;
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    if (!App.dragId) return;
    const row = e.target.closest('.task');
    if (!row || row.classList.contains('addchild-row') || row.dataset.id === App.dragId) return;
    const dE = App.index.get(App.dragId), tE = App.index.get(row.dataset.id);
    if (!dE || !tE || isDescendant(App.dragId, row.dataset.id)) return;
    const d = depthOf(dE.node), h = row.offsetHeight || 40;
    const rel = (e.clientY - row.getBoundingClientRect().top) / h;
    let mode = rel < 0.3 ? 'before' : rel > 0.7 ? 'after' : 'into';
    if (mode === 'into' && tE.level + d > 3) mode = rel < 0.5 ? 'before' : 'after';
    if (!canMoveNode(App.dragId, row.dataset.id, mode).ok) return; // 不设置 App.dropTarget，落点标记不显示
    row.classList.add('drop-' + mode);
    App.dropTarget = { id: row.dataset.id, mode }; // 状态存这里，不依赖 DOM 属性
    e.dataTransfer.dropEffect = 'move';
  });
  list.addEventListener('drop', (e) => {
    if (App.view === 'messages') return;
    e.preventDefault();
    const target = App.dropTarget;
    App.dropTarget = null;
    clearDropHint();
    if (!App.dragId) return;
    if (isWriteLocked()) { App.dragId = null; toast('当前处于写保护状态，未移动事项'); return; }
    if (target) {
      const chk = canMoveNode(App.dragId, target.id, target.mode);
      if (!chk.ok) toast(chk.reason || '无法移动到该位置');
      else {
        const ok = moveNode(App.dragId, target.id, target.mode);
        if (!ok) toast('无法移动到该位置');
      }
    } else if (!e.target.closest('.task')) { // 空白处 → 移至顶层末尾
      const n = getTask(App.dragId);
      if (App.view === 'archived') {
        toast('已归档视图不支持拖拽调整；如需恢复请点行尾「移出归档」');
      } else if (n && n.archived) {
        toast('已归档事项不支持拖拽改变归属；如需移动请先移出归档');
      } else {
        // 未归档子项（含从归档树内拖出的未归档子项）允许移到顶层空白处脱离原父容器
        const dn = detach(App.dragId);
        if (dn) {
          dn.parentId = null;
          App.state.roots.push(dn);
          buildIndex(); save(); refresh(); if (Detail.taskId === n.id) Detail.render(n);
        }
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
    refresh();
  });

  document.getElementById('task-list').addEventListener('click', (e) => {
    if (document.getElementById('confirm-ov')?.classList.contains('show')) return;
    if (App.view === 'messages') return;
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
      if (e.isComposing || e.keyCode === 229) return; // 输入法选词回车不提交分项
      e.preventDefault();
      const parentId = e.target.dataset.parent;
      const v = e.target.value.trim();
      if (!isWriteLocked()) App.addingChild = null; // 先收起输入行，杜绝重渲染触发的 focusout 重复创建（写锁下保留输入行）
      if (v) createChild(parentId, v); // 内部会 refresh（无输入行）
    } else if (e.key === 'Escape') { App.addingChild = null; renderList(); }
  });
  document.getElementById('task-list').addEventListener('focusout', (e) => {
    if (e.target.id !== 'child-input' || !e.target.isConnected || !App.addingChild) return;
    if (isWriteLocked()) { App.addingChild = null; const row = e.target.closest('.addchild-row'); if (row && row.isConnected) row.remove(); return; }
    const v = e.target.value.trim();
    const parentId = e.target.dataset.parent;
    App.addingChild = null;
    if (v) createChild(parentId, v); // 非空提交时 createChild 内部会 refresh 重建列表
    const row = e.target.closest('.addchild-row');
    if (row && row.isConnected) row.remove(); // 空值收起仅局部移除输入行，不 renderList() 以免吞掉后续 click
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
    const t = createTask(title, document.getElementById('qa-priority').value, document.getElementById('qa-due').value);
    if (!t) return;
    qaTitle.value = ''; document.getElementById('qa-due').value = '';
    closeFab();
    toast(t && visibleRoots().some((r) => r && r.id === t.id) ? '已添加' : '已添加，当前筛选条件下暂不显示（可清除筛选后查看）');
  };
  document.getElementById('fab').addEventListener('click', (e) => {
    e.stopPropagation();
    const nowHidden = fabPanel.classList.toggle('hidden');
    if (!nowHidden) qaTitle.focus();
  });
  document.getElementById('qa-btn').addEventListener('click', qaAdd);
  qaTitle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { if (e.isComposing || e.keyCode === 229) return; e.preventDefault(); qaAdd(); }
    else if (e.key === 'Escape') closeFab();
  });
  document.addEventListener('click', (e) => {
    if (!fabPanel.classList.contains('hidden') && !e.target.closest('#fab-wrap')) closeFab();
  });

  // 人物模块唯一 Esc capture 监听（app.js:307 位于前 346 行红线内，备份清草稿改由下方纯监听完成）
  let _pendingBkRestore = false;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    _pendingBkRestore = false;
    if (window.PersonUI && window.PersonUI.handleEscapeCapture) window.PersonUI.handleEscapeCapture(e);
  }, true);
  // 备份恢复前清人物草稿：点「恢复」置标记，在确认框点「确认恢复」时同步 removeItem（capture 阶段早于 uiConfirm 的 b.onclick 移除 .show 与后续 reload）；
  // 取消确认框、按 Esc、点空白或其它按钮只复位标记、绝不清草稿；普通 location.reload() 不受影响
  document.addEventListener('click', (e) => {
    const tg = e.target;
    if (!tg || typeof tg.closest !== 'function') return;
    if (tg.closest('[data-bk-act="do-restore"]')) { _pendingBkRestore = true; return; }
    if (!_pendingBkRestore) return;
    const ov = document.getElementById('confirm-ov');
    if (ov && ov.classList && ov.classList.contains('show') && tg.closest('#confirm-ov')) {
      const btn = tg.closest('button');
      if (btn && (btn.textContent || '').trim() === '确认恢复') {
        try { localStorage.removeItem('jx_person_drafts_v1'); } catch (_) {}
      }
    }
    _pendingBkRestore = false;
  }, true);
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

/* 旧版备注字段迁移已并入 Core.migrateData（旧 note 事件/字段 → note.added，「更新备注」占位 → attr.echo） */

/* 全新启动与写冻结骨架共用的默认设置：pinGrayDef/pinOrderV2 已置 true，
   使首次空启动与阻断骨架不会触发一次性设置标记的防抖写盘（不污染磁盘）。 */
function defaultAppSettings() {
  return { theme: 'light', themes: [], tlAsc: false, pinGrayDef: true, pinOrderV2: true };
}
function freshAppState() {
  return { v: 3, roots: [], eventLog: [], settings: defaultAppSettings(), pinboard: [] };
}

/* 纯内存规范化（不写盘）：保证后续 buildIndex / refresh / 状态流对异常子结构不抛错、不死循环 */
function normalizeLoadedStateInMemory() {
  if (!Array.isArray(App.state.eventLog)) App.state.eventLog = [];
  if (!Array.isArray(App.state.pinboard)) App.state.pinboard = [];
  if (!Array.isArray(App.state.roots)) App.state.roots = [];
  for (const p of App.state.pinboard) {
    if (!p || typeof p !== 'object') continue;
    p.color = Math.max(0, Math.min(5, p.color | 0)); // 便签纸色（5=默认灰）
    if (p.type === 'image') { // 图片三档尺寸；旧版手动拖宽（p.w 像素）就近换算
      if (p.w) { p.size = p.w < 100 ? 's' : p.w < 190 ? 'm' : 'l'; delete p.w; }
      if (!p.size) p.size = 'l';
    }
  }
  App.state.roots = App.state.roots.filter((n) => n && typeof n === 'object');
  (function normTags(list, anc) {
    for (const n of (Array.isArray(list) ? list : [])) {
      if (!n || typeof n !== 'object' || anc.has(n)) continue;
      if (!Array.isArray(n.tags)) n.tags = [];
      n.children = (Array.isArray(n.children) ? n.children : []).filter((c) => c && typeof c === 'object');
      const next = new Set(anc); next.add(n);
      normTags(n.children, next);
    }
  })(App.state.roots, new Set());
  // 幂等归一：v3 早期 makeNode 给初始 todo 落了 status_source='user'，但它们并非用户手动设为未开始
  //（从未有过 payload.to==='todo' 的 status.changed 事件）。只改内部来源标记、不改任何 status，使存量树可参与向上推进。
  (function normTodoSource(list, anc) {
    for (const n of (Array.isArray(list) ? list : [])) {
      if (!n || typeof n !== 'object' || anc.has(n)) continue;
      if (!Array.isArray(n.children)) n.children = [];
      if (n.status === 'todo' && n.status_source === 'user' &&
          !App.state.eventLog.some((e) => e.type === 'status.changed' && e.node_id === n.id && e.payload && e.payload.to === 'todo')) {
        n.status_source = 'auto';
      }
      const next = new Set(anc); next.add(n);
      normTodoSource(n.children, next);
    }
  })(App.state.roots, new Set());
  if (!App.state.settings || typeof App.state.settings !== 'object' || Array.isArray(App.state.settings)) App.state.settings = {};
  if (!Array.isArray(App.state.settings.themes)) App.state.settings.themes = [];
  buildIndex();
}

/* 落盘迁移/修复结果（绕过防抖，不走 saveNow 的写冻结拦截，但校验写失败结果） */
async function writeMigratedStateNow() {
  try {
    const r = await window.api.saveData(App.state);
    if (r === false) { onSaveFail(new Error('saveData returned false')); return false; }
    return true;
  } catch (e) { onSaveFail(e); return false; }
}

/* 启动数据门禁（可重入）：校验通过则设置 App.state 并返回 true；否则进入 enterDataBlocked 写冻结并返回 false。 */
async function applyLoadedData(input) {
  let data = input;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    enterDataBlocked({ code: 'SCHEMA_INVALID', message: '数据文件根节点不是有效对象' });
    return false;
  }
  if (!Array.isArray(data.roots)) {
    if (Array.isArray(data.tasks)) data = migrateV1(data); // 仅真 v1（带 tasks 数组）转 v2 树，绝不把异常 v3 重置为空树
    else {
      enterDataBlocked({ code: 'SCHEMA_INVALID', message: '数据文件缺少有效的 roots 数组，已拒绝按旧版格式重置为空树' });
      return false;
    }
  }
  if (data.v >= 3) {
    if (Array.isArray(data.eventLog)) {
      App.state = data; App._dataBlocked = false;
      clearTimeout(App._saveTimer); App._saveTimer = null;
      clearTimeout(App._saveRetryTimer); App._saveRetryTimer = null; App._saveDirty = false;
      return true;
    }
    // H2 知情修复：v3 仅 eventLog 缺失/非数组。先唯一备份原始文件，再明确告知后果由用户选择。
    const bk = await (window.api.backupPreMigrate ? window.api.backupPreMigrate({ unique: true }) : Promise.resolve(null)).catch(() => null);
    if (!bk || !bk.ok) {
      enterDataBlocked({ code: 'BACKUP_FAILED', message: '事件日志缺失且修复前备份失败，已阻止写入：' + ((bk && bk.error) || '未知原因') });
      return false;
    }
    const ok = await uiConfirm(
      '检测到数据文件的事件日志（eventLog）缺失或损坏。原始文件已完整备份至：\n' + bk.path +
      '\n\n点下方右侧主按钮（保留节点状态继续）将继续并重建空时间线；点「取消」将保持写保护，稍后可从备份恢复。' +
      '\n\n若选择继续：将保留全部事项的完成状态、归档状态与截止日期，但历史时间线将从空日志重新开始（附件历史引用事件也无法保留）。',
      { okText: '保留节点状态继续' }
    );
    if (ok === true) {
      try {
        const res = Core.migrateData(data); // v3 契约：仅补 eventLog，不重算节点字段
        const migrated = (res && res.data) || data;
        if (!Array.isArray(migrated.eventLog)) migrated.eventLog = [];
        App.state = migrated;
        clearTimeout(App._saveTimer); App._saveTimer = null;
        clearTimeout(App._saveRetryTimer); App._saveRetryTimer = null; App._saveDirty = false;
      } catch (e) {
        enterDataBlocked({ code: 'REPAIR_FAILED', message: '内存修复异常，未写盘。原始备份位于：' + bk.path + '（' + ((e && e.message) || e) + '）', corruptBackupPath: bk.path });
        return false;
      }
      const saved = await writeMigratedStateNow();
      if (!saved) {
        enterDataBlocked({ code: 'SAVE_FAILED', message: '修复结果写入 data.json 失败，已阻止继续使用。原始数据备份位于：' + bk.path, corruptBackupPath: bk.path });
        return false;
      }
      App._dataBlocked = false;
      toast('已保留节点状态并重建时间线（原始数据已备份）');
      return true;
    }
    enterDataBlocked({
      code: 'EVENTLOG_MISSING_ABORTED',
      message: '已保留原始数据文件未做修改，完整备份位于：' + bk.path + '。可从备份恢复或打开数据目录手动处理。',
      corruptBackupPath: bk.path,
    });
    return false;
  }
  // v < 3（v2 roots 树或刚由 v1 转换的 v2）：迁移前必须成功写一次性备份 data.json.pre-migrate.bak
  const bk = await (window.api.backupPreMigrate ? window.api.backupPreMigrate() : Promise.resolve(null)).catch(() => null);
  if (!bk || bk.ok !== true) {
    enterDataBlocked({ code: 'BACKUP_FAILED', message: '迁移前备份失败，已阻止自动迁移与写入：' + ((bk && bk.error) || '未知原因') });
    return false;
  }
  try {
    const { data: migrated, warnings } = Core.migrateData(data);
    App.state = migrated;
    clearTimeout(App._saveTimer); App._saveTimer = null;
    clearTimeout(App._saveRetryTimer); App._saveRetryTimer = null; App._saveDirty = false;
    if (warnings && warnings.length) console.warn('[迹序] 数据迁移警告：\n' + warnings.join('\n'));
    if (!App.state || typeof App.state !== 'object') throw new Error('迁移未返回有效状态');
    if (!Array.isArray(App.state.eventLog)) App.state.eventLog = [];
  } catch (e) {
    enterDataBlocked({ code: 'MIGRATE_FAILED', message: '数据迁移过程异常，未写盘（迁移前备份已生成）：' + ((e && e.message) || e) });
    return false;
  }
  if (!(await writeMigratedStateNow())) {
    enterDataBlocked({ code: 'SAVE_FAILED', message: '迁移结果写入磁盘失败，已阻止继续使用。迁移前备份（data.json.pre-migrate.bak）已生成，可从备份恢复或检查磁盘空间。' });
    return false;
  }
  App._dataBlocked = false;
  return true;
}

/* 从磁盘读取并过门禁；失败进入阻断遮罩。全程绝不因读取失败而写盘。 */
async function loadDataFromDisk() {
  let res;
  try { res = await window.api.loadData(); }
  catch (e) {
    enterDataBlocked({ code: 'LOAD_EXCEPTION', message: '读取数据文件异常：' + ((e && e.message) || e) });
    return false;
  }
  if (!res || !res.ok) {
    enterDataBlocked((res && res.error) || { code: 'LOAD_FAILED', message: '读取数据文件失败' });
    return false;
  }
  if (res.data === null) { // ENOENT：全新首次启动，不迁移、不备份、不立即落盘
    App.state = freshAppState();
    App._dataBlocked = false;
    clearTimeout(App._saveTimer); App._saveTimer = null;
    clearTimeout(App._saveRetryTimer); App._saveRetryTimer = null; App._saveDirty = false;
    return true;
  }
  return applyLoadedData(res.data);
}

/* 启动阻断全屏遮罩：z-index 110 位于普通 UI 之上、#backup-ov(120) 与 #confirm-ov(150) 之下，
   保证「从备份恢复」及确认弹窗可在遮罩之上正常点击交互。 */
let _dataBlockedTrapHandler = null; // 模块级单例：防止 enterDataBlocked 重入叠加 keydown 监听
function onDataBlockedTrapKeydown(e) {
  if (!e || e.key !== 'Tab') return; // 只处理 Tab，绝不碰 Escape（不影响 uiConfirm / 备份弹窗 L1 逻辑）
  const ov = document.getElementById('data-blocked-ov');
  if (!ov) return;
  // 上层弹窗（确认框 / 备份中心 / 模型配置）打开时直接放行，由上层弹窗自行管理焦点与键盘
  const cf = document.getElementById('confirm-ov');
  if (cf && cf.classList && cf.classList.contains('show')) return;
  const bk = document.getElementById('backup-ov');
  if (bk && bk.classList && bk.classList.contains('show')) return;
  const lp = document.getElementById('llm-pop');
  if (lp && lp.classList && !lp.classList.contains('hidden')) return;
  const btns = Array.from(ov.querySelectorAll('button')).filter((b) => !b.disabled);
  if (!btns.length) return;
  e.preventDefault();
  const active = document.activeElement;
  const idx = btns.indexOf(active);
  if (idx === -1) { // 焦点在遮罩外：拉回遮罩内第一个（Shift+Tab 则最后一个）
    const firstOrLast = e.shiftKey ? btns[btns.length - 1] : btns[0];
    if (firstOrLast && firstOrLast.focus) firstOrLast.focus();
    return;
  }
  const next = e.shiftKey
    ? (idx === 0 ? btns[btns.length - 1] : btns[idx - 1])
    : (idx === btns.length - 1 ? btns[0] : btns[idx + 1]);
  if (next && next.focus) next.focus();
}
function ensureDataBlockedTrap() {
  if (_dataBlockedTrapHandler || !document.addEventListener) return;
  _dataBlockedTrapHandler = onDataBlockedTrapKeydown;
  document.addEventListener('keydown', _dataBlockedTrapHandler, true);
}
function removeDataBlockedOverlay() {
  const ov = document.getElementById('data-blocked-ov');
  if (ov) {
    if (ov.remove) ov.remove(); else if (ov.parentNode) ov.parentNode.removeChild(ov);
  }
  if (_dataBlockedTrapHandler) {
    if (document.removeEventListener) document.removeEventListener('keydown', _dataBlockedTrapHandler, true);
    _dataBlockedTrapHandler = null;
  }
  const toastEl = document.getElementById('toast');
  if (toastEl && toastEl.style) toastEl.style.zIndex = '';
}
function dataBlockedStatus(msg) {
  const el = document.getElementById('data-blocked-status');
  if (el) el.textContent = msg || '';
}
async function onDataBlockedClick(e) {
  const btn = e.target.closest('[data-dbact]');
  if (!btn || btn.disabled) return;
  const act = btn.dataset.dbact;
  if (act === 'retry') {
    btn.disabled = true; btn.textContent = '正在读取…';
    dataBlockedStatus('正在重新读取…');
    try {
      const ok = await loadDataFromDisk();
      if (ok) {
        await finishStartupAfterLoad(); // 用新 App.state 跑规范化、索引与 UI 恢复
        removeDataBlockedOverlay();
        return;
      }
      const err = App._dataBlockErr || {};
      dataBlockedStatus('重读仍失败：' + (err.message || err.code || '未知错误'));
    } catch (err) {
      dataBlockedStatus('重读仍失败：' + ((err && err.message) || err));
    } finally {
      btn.disabled = false; btn.textContent = '重新读取磁盘数据';
    }
    return;
  }
  if (act === 'restore') { openBackupModal(); App._bkTab = 'restore'; renderBackupModal(); fetchBackupStatus().then((st) => { if (st && document.getElementById('backup-ov')?.classList.contains('show')) renderBackupModal(st); }).catch(() => {}); return; }
  if (act === 'open-dir') {
    btn.disabled = true;
    try {
      const r = await window.api.openDataDir().catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
      if (!r || !r.ok) dataBlockedStatus('打开数据目录失败：' + ((r && r.error) || '未知原因'));
      else dataBlockedStatus('已请求打开数据目录。');
    } finally { btn.disabled = false; }
  }
}
function enterDataBlocked(errObj) {
  App._dataBlocked = true;
  App._dataBlockErr = errObj || {};
  clearTimeout(App._saveTimer); App._saveTimer = null;
  clearTimeout(App._saveRetryTimer); App._saveRetryTimer = null; App._saveDirty = false;
  // 安全空骨架仅供遮罩背后的 DOM 初始化不抛错；遮罩拦截一切业务交互且写锁阻止落盘
  App.state = freshAppState();
  buildIndex();
  const code = App._dataBlockErr.code || 'LOAD_ERROR';
  const msg = App._dataBlockErr.message || '未知错误';
  const bkPath = App._dataBlockErr.corruptBackupPath;
  let ov = document.getElementById('data-blocked-ov');
  const fresh = !ov;
  if (fresh) {
    ov = document.createElement('div');
    ov.id = 'data-blocked-ov';
    document.body.appendChild(ov);
    ov.addEventListener('click', onDataBlockedClick);
  }
  ov.style.cssText = 'position:fixed;inset:0;z-index:110;background:rgba(15,17,23,.62);display:flex;align-items:center;justify-content:center;padding:24px;';
  ov.innerHTML = `
    <div style="max-width:600px;width:100%;background:var(--panel,#fff);color:var(--text,#1f2329);border-radius:14px;padding:26px 28px;box-shadow:0 20px 60px rgba(0,0,0,.32);font-size:14px;line-height:1.65">
      <div style="font-size:18px;font-weight:700;margin-bottom:12px">数据文件异常，已保护原文件不被覆盖</div>
      <div style="padding:10px 12px;border-radius:8px;background:rgba(220,38,38,.08);margin-bottom:12px;word-break:break-word">
        <div>错误码：<b>${esc(code)}</b></div>
        <div>错误信息：${esc(msg)}</div>
      </div>
      ${bkPath ? `<div style="margin-bottom:12px;font-size:13px;word-break:break-all">原始现场备份路径：<b>${esc(bkPath)}</b><br><span style="opacity:.8">该备份保存了异常时的原始现场，可用于完整恢复历史数据。</span></div>` : ''}
      <div style="margin-bottom:14px;font-size:13px;opacity:.85">当前已启用写保护，不会自动保存或覆盖磁盘上的数据文件。建议先尝试重新读取，或从备份恢复完整数据。</div>
      <div id="data-blocked-status" style="min-height:22px;font-size:13px;margin-bottom:12px;color:#b45309"></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button type="button" data-dbact="retry" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:var(--accent,#2563eb);color:#fff;cursor:pointer">重新读取磁盘数据</button>
        <button type="button" data-dbact="restore" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer">从备份恢复</button>
        <button type="button" data-dbact="open-dir" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer">打开数据目录</button>
      </div>
    </div>`;
  const toastEl = document.getElementById('toast');
  if (toastEl && toastEl.style) toastEl.style.zIndex = '160'; // 保证遮罩下 toast 反馈仍可见
  ensureDataBlockedTrap();
  if (fresh) { // 仅初次创建遮罩时聚焦第一个可用按钮；非 fresh 重绘不强抢焦点
    const firstBtn = Array.from(ov.querySelectorAll('button')).filter((b) => !b.disabled)[0];
    if (firstBtn && firstBtn.focus) firstBtn.focus();
  }
}

/* 正常加载成功（含首次启动、迁移/知情修复成功、遮罩重读成功）后的统一初始化收尾 */
async function finishStartupAfterLoad() {
  normalizeLoadedStateInMemory();
  if (!App.state.settings.pinGrayDef) { // 一次性：默认纸色由主题纸色改为灰，历史便签跟随
    for (const p of App.state.pinboard) if (p && !p.color) p.color = 5;
    App.state.settings.pinGrayDef = true; save();
  }
  if (!App.state.settings.pinOrderV2) { // 一次性：存储序改为显示序（新在前），配合拖拽自由排序
    App.state.pinboard.reverse();
    App.state.settings.pinOrderV2 = true; save();
  }
  if (!Theme.byId(App.state.settings.theme)) App.state.settings.theme = 'light';
  if (!App.digestDate) App.digestDate = todayStr();
  if (window.PersonUI && window.PersonUI.init) window.PersonUI.init({
    Core,
    esc: (s) => esc(s),
    toast: (msg) => toast(msg),
    uiConfirm: (msg, opts) => uiConfirm(msg, opts),
    save: () => save(),
    saveNow: () => saveNow(),
    isWriteLocked: () => isWriteLocked(),
    getState: () => App.state,
    getView: () => App.view,
    setView: (v) => { App.view = v; },
    getTask: (id) => getTask(id),
    openNodeDetailById: (id) => openNodeDetailById(id),
    getMentions: () => Core.collectMentionIndex(App.state.roots, App.state.eventLog),
    buildNodeTitleMap: () => {
      const m = new Map();
      const walk = (nodes) => {
        if (!Array.isArray(nodes)) return;
        for (const n of nodes) {
          if (!n || typeof n !== 'object') continue;
          m.set(String(n.id), String(n.title || ''));
          if (Array.isArray(n.children)) walk(n.children);
        }
      };
      walk(App.state && App.state.roots);
      return m;
    },
    refreshList: () => refresh(),
    renderSidebar: () => renderSidebar(),
    llmSummarize: (o) => window.api.llmSummarize(o),
    llmDetect: () => window.api.llmDetect(),
    openLLMPop: (btn) => openLLMPop(btn),
    closeLLMPop: () => closeLLMPop(),
    positionLLMPop: (pop, trig) => positionLLMPop(pop, trig),
    closeCtxMenu: () => { if (typeof closeCtxMenu === 'function') closeCtxMenu(); else { const m = document.getElementById('ctx-menu'); if (m) m.classList.add('hidden'); } },
  });
  if (App._booted) {
    buildIndex();
    Theme.applyById(App.state.settings.theme);
    if (typeof Detail !== 'undefined' && Detail.close) Detail.close();
    refresh(); renderSidebar();
    return;
  }
  // 当日总结改为按日期存独立本地文件（summaries\YYYY-MM-DD.md）；顺带迁移 data.json 里的旧缓存
  App.sums = (window.api.summaryList ? (await window.api.summaryList().catch(() => null)) : null) || {};
  const oldSums = App.state.digestSums;
  if (oldSums && typeof oldSums === 'object' && Object.keys(oldSums).length && window.api.summaryWrite) {
    for (const [d, t] of Object.entries(oldSums)) {
      if (App.sums[d] != null || !t) { delete oldSums[d]; continue; }
      try {
        const okW = await window.api.summaryWrite(d, t);
        if (okW !== false) { App.sums[d] = t; delete oldSums[d]; }
      } catch (_) {}
    }
    if (Object.keys(oldSums).length === 0) delete App.state.digestSums;
    save();
  }
  if (App.state.settings.llm) { delete App.state.settings.llm; save(); } // 旧版遗留的 LLM 配置已独立为 settings.json
  buildIndex();
  if (!isWriteLocked() && reconcileAutoStartParents()) save(); // 补齐历史已完成/进行中子项对应的未开始父项（先于首次渲染）
  Theme.applyById(App.state.settings.theme); Theme.init();
  bindEvents(); bindDnd(); bindContextMenu(); bindDigest(); bindPinboard(); bindPaste(); bindBackupUI(); refresh();
  App._booted = true;
  // 2026-12-24 事故整改：取消启动自动清扫。历史上此处自动删除曾在迁移改造中因保留名单缺陷
  // 误删全部附件文件；磁盘文件的删除此后只发生在用户显式动作（删便签/删产物/删子树）中。

  // 自动检测 CC-Switch / Claude Code 的模型配置（用户未手动配置时使用）
  if (window.api.llmDetect) window.api.llmDetect().then((d) => {
    App._ccLLM = d;
    if (App.view === 'digest') renderDigest();
  }).catch(() => {});
  // 回到应用窗口时以磁盘为准重读总结（覆盖在资源管理器里删除/编辑 md 的场景）
  window.addEventListener('focus', () => { if (!isWriteLocked() && App.view === 'digest') syncSums(); });
  // 跨天时自动为刚结束的一天生成总结（应用保持打开的场景）
  App._todayMark = todayStr();
  setInterval(() => {
    const t = todayStr();
    if (t === App._todayMark) return;
    const yest = shiftDay(App._todayMark, -1);
    App._todayMark = t;
    if (!isWriteLocked() && App.sums[yest] == null && dayEvents(yest).length) {
      App._sumTried.add(yest);
      generateSummary(yest);
    }
    refresh();
  }, 30000);
}

window.addEventListener('load', async () => {
  const ok = await loadDataFromDisk();
  if (ok) await finishStartupAfterLoad();
});
