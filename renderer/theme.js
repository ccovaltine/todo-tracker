/* ============ 迹序 - 模块化主题（内置 + 用户自定义）============ */
'use strict';

/* 基础变量集：浅色（默认）与深色，其余主题在其上覆盖 */
const LIGHT_VARS = {
  '--bg': '#f4f5f7', '--panel': '#ffffff', '--panel-2': '#fafbfc', '--border': '#e3e5ea',
  '--text': '#1f2329', '--text-2': '#646a73', '--text-3': '#8f959e',
  '--accent': '#3370ff', '--accent-weak': '#eef3ff',
  '--p0': '#e5484d', '--p1': '#f59e0b', '--p2': '#3b82f6', '--star': '#f7b500',
  '--ok': '#34c724', '--danger': '#e5484d', '--purple': '#8f6bf2',
  '--side-bg': '#23272e', '--side-text': '#dcdfe4', '--overlay-bg': '#23272e',
  '--titlebar-bg': '#ffffff', '--titlebar-text': '#1f2329', '--titlebar-dot': '#3370ff',
  '--hl-bg': '#fffbee', '--hl-border': '#f3e3ad',
  '--danger-bg': '#fdebec', '--due-today-bg': '#fff3e0',
  '--guide': '#dfe3e8', '--guide-hover': '#c4cad3', '--prog-bg': '#ecedf1',
  '--note-bg': '#f7fafa', '--note-border': '#dceef0',
  '--pin-bg': '#fff8dc', '--pin-border': '#f0e2ac',
  /* 便签扩展色板（c0 = 主题默认纸色 --pin-bg，c1-c5 供换色） */
  '--pin1-bg': '#dcedc1', '--pin1-bd': '#b5d693',
  '--pin2-bg': '#ffdbe3', '--pin2-bd': '#f0b4c3',
  '--pin3-bg': '#d6e6fd', '--pin3-bd': '#a9c6ef',
  '--pin4-bg': '#e9ddf7', '--pin4-bd': '#c8aee2',
  '--pin5-bg': '#eff0f3', '--pin5-bd': '#d5d7de',
  '--glass-rim': 'rgba(255,255,255,.5)', '--glass-noise': '0.055', /* 磨砂玻璃：边缘高光 + 噪点强度 */
  '--scrollbar': '#d3d6dc', '--scrollbar-hover': '#b8bdc6',
};

const DARK_VARS = {
  '--bg': '#15171c', '--panel': '#22252b', '--panel-2': '#1b1e23', '--border': '#383c45',
  '--text': '#e8eaee', '--text-2': '#aeb4bd', '--text-3': '#7f858f',
  '--accent': '#5b8cff', '--accent-weak': '#2a3550',
  '--p0': '#ef5350', '--p1': '#f5a623', '--p2': '#5b8cff', '--star': '#f7b500',
  '--ok': '#3ecf6f', '--danger': '#ef5350', '--purple': '#a88bfa',
  '--side-bg': '#101216', '--side-text': '#c6cad2', '--overlay-bg': '#101216',
  '--titlebar-bg': '#0b0e13', '--titlebar-text': '#a9bdf5', '--titlebar-dot': '#5b8cff',
  '--hl-bg': '#3a331b', '--hl-border': '#6b5d24',
  '--danger-bg': '#42262a', '--due-today-bg': '#42351f',
  '--guide': '#3a3f49', '--guide-hover': '#565d69', '--prog-bg': '#33363e',
  '--note-bg': '#24312f', '--note-border': '#37514c',
  '--pin-bg': '#3d3722', '--pin-border': '#6b5d24',
  /* 深色基底便签色板：低饱和暗色纸，与深色面板协调 */
  '--pin1-bg': '#33402f', '--pin1-bd': '#55694f',
  '--pin2-bg': '#48333b', '--pin2-bd': '#6f4f59',
  '--pin3-bg': '#303c52', '--pin3-bd': '#4d5f7d',
  '--pin4-bg': '#3b3448', '--pin4-bd': '#5a4e6b',
  '--pin5-bg': '#383a3f', '--pin5-bd': '#52555c',
  '--glass-rim': 'rgba(255,255,255,.22)', '--glass-noise': '0.1',
  '--scrollbar': '#3c414b', '--scrollbar-hover': '#565d69',
};

const THEMES_BUILTIN = [
  { id: 'light', name: '浅色 · 默认', base: 'light', builtin: true, vars: LIGHT_VARS },
  { id: 'dark',  name: '深色',        base: 'dark',  builtin: true, vars: DARK_VARS },
  { id: 'green', name: '墨绿护眼',    base: 'light', builtin: true, vars: Object.assign({}, LIGHT_VARS, {
    '--bg': '#e3eee5', '--panel': '#f7fbf7', '--panel-2': '#eef5ee', '--border': '#cfdfd1',
    '--text': '#22302a', '--text-2': '#5c6e64', '--text-3': '#8a998f',
    '--accent': '#1f8a5f', '--accent-weak': '#e0f2e8',
    '--side-bg': '#1d3328', '--side-text': '#d9e7de', '--overlay-bg': '#1d3328',
    '--titlebar-bg': '#12291e', '--titlebar-text': '#cfe8d9', '--titlebar-dot': '#2fae7a',
    '--hl-bg': '#fbf6df', '--hl-border': '#eadf9f',
    '--danger-bg': '#f8e5e2', '--due-today-bg': '#fbeed6',
    '--guide': '#cfdcd1', '--guide-hover': '#a9bcb0', '--prog-bg': '#e4ede5',
    '--note-bg': '#eef6f0', '--note-border': '#cfe5d8',
    '--pin-bg': '#f4f0d7', '--pin-border': '#ddd394',
    '--scrollbar': '#c3d2c6', '--scrollbar-hover': '#9fb4a5',
  }) },
  { id: 'warm',  name: '暖沙',        base: 'light', builtin: true, vars: Object.assign({}, LIGHT_VARS, {
    '--bg': '#f6efe6', '--panel': '#fffdf9', '--panel-2': '#faf4ec', '--border': '#e7dbcb',
    '--text': '#3a2f26', '--text-2': '#7a6c5e', '--text-3': '#a39687',
    '--accent': '#c96f2b', '--accent-weak': '#fbeadd',
    '--side-bg': '#4a3626', '--side-text': '#f0e4d6', '--overlay-bg': '#4a3626',
    '--titlebar-bg': '#382a1e', '--titlebar-text': '#f3e3cf', '--titlebar-dot': '#e0904f',
    '--hl-bg': '#fdf3d8', '--hl-border': '#f0df9e',
    '--danger-bg': '#f9e3de', '--due-today-bg': '#fbead2',
    '--guide': '#e8dccc', '--guide-hover': '#cdbba6', '--prog-bg': '#f0e7da',
    '--note-bg': '#faf1e6', '--note-border': '#ecdcc8',
    '--pin-bg': '#faeecb', '--pin-border': '#e8d492',
    '--scrollbar': '#ddcfbe', '--scrollbar-hover': '#c2b09a',
  }) },
  { id: 'apple', name: 'iOS', base: 'light', builtin: true, vars: Object.assign({}, LIGHT_VARS, {
    '--bg': '#F2F2F7', '--panel': '#FFFFFF', '--panel-2': '#F7F7FA', '--border': '#E5E5EA',
    '--text': '#1C1C1E', '--text-2': '#6C6C70', '--text-3': '#8E8E93',
    '--accent': '#007AFF', '--accent-weak': '#E5F0FF',
    '--p0': '#FF3B30', '--p1': '#FF9500', '--p2': '#5856D6', '--star': '#FFCC00',
    '--ok': '#34C759', '--danger': '#FF3B30', '--purple': '#AF52DE',
    '--side-bg': '#E8E8ED', '--side-text': '#1C1C1E', '--overlay-bg': '#1C1C1E', /* 浅色侧栏 + 深色 toast（iOS 风格） */
    '--titlebar-bg': '#F7F7FA', '--titlebar-text': '#1C1C1E', '--titlebar-dot': '#007AFF',
    '--hl-bg': '#FFF6D6', '--hl-border': '#F0DE9E',
    '--danger-bg': '#FFE5E5', '--due-today-bg': '#FFF0DE',
    '--guide': '#E3E3E8', '--guide-hover': '#C8C8CD', '--prog-bg': '#EDEDF2',
    '--note-bg': '#F5F5FA', '--note-border': '#DFDFE8',
    '--pin-bg': '#FFF8D6', '--pin-border': '#F0E2A8',
    '--scrollbar': '#D1D1D6', '--scrollbar-hover': '#B5B5BB',
  }) },
  { id: 'onenote', name: 'OneNote', base: 'light', builtin: true, vars: Object.assign({}, LIGHT_VARS, {
    '--bg': '#F4F3F7', '--panel': '#FFFFFF', '--panel-2': '#FAF9FC', '--border': '#E4E1EC',
    '--text': '#2B2A33', '--text-2': '#5F5D6E', '--text-3': '#8E8BA0',
    '--accent': '#7719AA', '--accent-weak': '#EFE7F7',
    '--p0': '#D13438', '--p1': '#CA5010', '--p2': '#0078D4', '--star': '#C19C00',
    '--ok': '#107C10', '--danger': '#D13438', '--purple': '#8764B8',
    '--side-bg': '#3E3363', '--side-text': '#E8E4F2', '--overlay-bg': '#3E3363', /* 深紫侧栏（OneNote 导航色） */
    '--titlebar-bg': '#7719AA', '--titlebar-text': '#FFFFFF', '--titlebar-dot': '#FFFFFF',
    '--hl-bg': '#FDF6D8', '--hl-border': '#EADFA8',
    '--danger-bg': '#F9E9EA', '--due-today-bg': '#FBEEDF',
    '--guide': '#E5E2EE', '--guide-hover': '#C9C4D8', '--prog-bg': '#ECEAF2',
    '--note-bg': '#F8F6FB', '--note-border': '#E2DCEF',
    '--pin-bg': '#FDF6C8', '--pin-border': '#E8DFA0', /* 便签黄 */
    '--scrollbar': '#D4D0E0', '--scrollbar-hover': '#B9B3CC',
  }) },
];

/* 自定义主题编辑器暴露的核心变量（其余继承所选基底） */
const EDITOR_KEYS = [
  ['--bg', '页面背景'], ['--panel', '面板/卡片'], ['--border', '边框'],
  ['--text', '主文字'], ['--text-2', '次文字'], ['--text-3', '弱文字'],
  ['--accent', '主题色'], ['--accent-weak', '主题色·浅'],
];

const VAR_KEYS = Object.keys(LIGHT_VARS);

const Theme = {
  customs() { return (App.state.settings && App.state.settings.themes) || []; },
  list() { return THEMES_BUILTIN.concat(this.customs()); },
  byId(id) { return this.list().find((t) => t.id === id); },
  activeId() { return (App.state.settings && App.state.settings.theme) || 'light'; },
  baseVars(base) { return base === 'dark' ? DARK_VARS : LIGHT_VARS; },

  /* 应用主题：逐变量覆盖 :root；未覆盖项回落到基底；并同步自绘标题栏与 html[data-theme] 标记 */
  apply(themeLike) {
    const t = themeLike || THEMES_BUILTIN[0];
    const base = this.baseVars(t.base);
    const root = document.documentElement;
    root.dataset.theme = t.id || 'light';
    root.dataset.themeBase = t.base || 'light'; /* 深色基底标记：白底图压暗等 CSS 作用域用 */
    for (const k of VAR_KEYS) {
      root.style.setProperty(k, (t.vars && t.vars[k]) || base[k]);
    }
    try {
      window.api.setTitleBarOverlay(
        root.style.getPropertyValue('--titlebar-bg').trim() || '#ffffff',
        root.style.getPropertyValue('--titlebar-text').trim() || '#1f2329'
      );
    } catch (e) { /* API 不可用时忽略 */ }
  },
  applyById(id) {
    const t = this.byId(id) || THEMES_BUILTIN[0];
    this.apply(t);
    App.state.settings.theme = t.id;
  },

  /* ---------- 主题菜单 / 编辑器 ---------- */
  init() {
    const btn = document.getElementById('theme-btn');
    btn.onclick = (e) => { e.stopPropagation(); Theme.toggle(); };
    document.addEventListener('click', (e) => {
      const pop = document.getElementById('theme-pop');
      if (!pop || pop.classList.contains('hidden')) return;
      if (e.target.closest('#confirm-ov')) return; // 确认弹窗在弹层之上，点击不算外部
      if (!e.target.isConnected) return; // 目标元素已被弹层内部重渲染替换（如切菜单→编辑器），不算外部点击
      if (!pop.contains(e.target) && !btn.contains(e.target)) Theme.close();
    });
  },
  toggle() {
    const pop = document.getElementById('theme-pop');
    if (pop && !pop.classList.contains('hidden')) Theme.close();
    else Theme.open();
  },
  /* 收口结束编辑：清空草稿与编辑态并恢复当前激活主题（幂等） */
  _endEdit() {
    Theme._draft = null;
    Theme._dirty = null;
    Theme._editing = null;
    Theme.applyById(Theme.activeId());
  },

  close() {
    Theme._endEdit();
    const pop = document.getElementById('theme-pop');
    if (pop) pop.classList.add('hidden');
  },

  open() {
    let pop = document.getElementById('theme-pop');
    if (!pop) { pop = document.createElement('div'); pop.id = 'theme-pop'; document.body.appendChild(pop); }
    Theme._endEdit();
    Theme.renderMenu();
    pop.classList.remove('hidden');
  },

  renderMenu() {
    const pop = document.getElementById('theme-pop');
    const cur = Theme.activeId();
    const row = (t) => `
      <div class="th-row ${cur === t.id ? 'on' : ''}" data-th="${t.id}">
        <span class="th-sw"><i style="background:${t.vars['--bg']}"></i><i style="background:${t.vars['--panel']}"></i><i style="background:${t.vars['--accent']}"></i></span>
        <span class="th-name">${esc(t.name)}</span>
        ${t.builtin ? '' : `<span class="th-op" data-edit="${t.id}" title="编辑">✎</span><span class="th-op" data-del="${t.id}" title="删除">🗑</span>`}
      </div>`;
    pop.innerHTML = `<div class="th-title">主题</div>`
      + THEMES_BUILTIN.map(row).join('')
      + (Theme.customs().length ? `<div class="th-sub">自定义</div>` + Theme.customs().map(row).join('') : '')
      + `<button class="th-add" id="th-add">＋ 新建主题</button>`;
    pop.querySelector('#th-add').onclick = () => Theme.edit(null);
    pop.querySelectorAll('.th-row').forEach((r) => {
      r.onclick = (e) => {
        if (e.target.closest('.th-op')) return;
        Theme.applyById(r.dataset.th); save();
        Theme._endEdit();
        Theme.renderMenu();
      };
    });
    pop.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => Theme.edit(b.dataset.edit); });
    pop.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.del;
        const t = Theme.byId(id);
        uiConfirm(`删除自定义主题「${t.name}」？`, { okText: '删除', danger: true }).then((ok) => {
          if (!ok) return;
          App.state.settings.themes = Theme.customs().filter((x) => x.id !== id);
          if (Theme.activeId() === id) Theme.applyById('light');
          save(); Theme._endEdit(); Theme.renderMenu();
        });
      };
    });
  },

  /* 编辑器：existing 为 null 表示新建；改动实时预览，保存才落库 */
  edit(id) {
    const t = id ? Theme.byId(id) : null;
    const base = (t && t.base) || 'light';
    const bvars = Theme.baseVars(base);
    Theme._editing = t ? { id: t.id, name: t.name } : { id: null, name: '' };
    Theme._draft = {
      base,
      vars: Object.assign({}, (t && t.vars) || {}),
    };
    // 初始 dirty：已有主题中相对基底有差异的 EDITOR_KEYS；新建为空（只追踪本次会话改动）
    Theme._dirty = new Set();
    for (const [k] of EDITOR_KEYS) {
      if (Theme._draft.vars[k] && Theme._draft.vars[k] !== bvars[k]) Theme._dirty.add(k);
    }
    if (!t) Theme.preview(); // 新建：以当前草稿预览
    const pop = document.getElementById('theme-pop');
    pop.innerHTML = `
      <div class="th-title">${t ? '编辑主题' : '新建主题'}</div>
      <input id="th-name" type="text" placeholder="主题名称" maxlength="10" value="${t ? esc(t.name) : ''}">
      <label class="th-base">基底
        <select id="th-base">
          <option value="light" ${Theme._draft.base === 'light' ? 'selected' : ''}>浅色</option>
          <option value="dark" ${Theme._draft.base === 'dark' ? 'selected' : ''}>深色</option>
        </select>
      </label>
      <div class="th-colors">
        ${EDITOR_KEYS.map(([k, label]) => `
          <label class="th-c"><input type="color" data-ck="${k}" value="${Theme._draft.vars[k] || bvars[k]}"><span>${label}</span></label>`).join('')}
      </div>
      <div class="th-edit-bar">
        <button class="th-save" id="th-save">保存</button>
        <button class="th-cancel" id="th-cancel">取消</button>
      </div>`;
    pop.querySelector('#th-name').focus();
    pop.querySelector('#th-base').onchange = (e) => {
      if (!Theme._draft) return;
      Theme._draft.base = e.target.value;
      // 只保留 dirty 键的显式覆盖，其余回落到新基底，避免旧基底 vars 遮蔽新基底
      const dirty = Theme._dirty || new Set();
      const nextVars = {};
      for (const k of dirty) if (Theme._draft.vars[k]) nextVars[k] = Theme._draft.vars[k];
      Theme._draft.vars = nextVars;
      // 原位更新取色器，不重建弹层 DOM（保留名称输入等状态）
      const nb = Theme.baseVars(Theme._draft.base);
      pop.querySelectorAll('[data-ck]').forEach((inp) => {
        inp.value = Theme._draft.vars[inp.dataset.ck] || nb[inp.dataset.ck];
      });
      Theme.preview();
    };
    pop.querySelectorAll('[data-ck]').forEach((inp) => {
      inp.oninput = () => {
        if (!Theme._draft) return;
        Theme._draft.vars[inp.dataset.ck] = inp.value;
        if (Theme._dirty) Theme._dirty.add(inp.dataset.ck);
        Theme.preview();
      };
    });
    pop.querySelector('#th-save').onclick = () => {
      const name = pop.querySelector('#th-name').value.trim();
      if (!name) { toast('请填写主题名称'); return; }
      const full = Object.assign({}, Theme.baseVars(Theme._draft.base));
      for (const [k] of EDITOR_KEYS) if (Theme._draft.vars[k]) full[k] = Theme._draft.vars[k];
      if (Theme._editing.id) { // 更新已有
        const t2 = Theme.byId(Theme._editing.id);
        Object.assign(t2, { name, base: Theme._draft.base, vars: full });
        Theme.applyById(t2.id);
      } else { // 新建
        const nt = { id: uid(), name, base: Theme._draft.base, vars: full };
        App.state.settings.themes.push(nt);
        Theme.applyById(nt.id);
      }
      save(); Theme._endEdit(); Theme.renderMenu();
    };
    pop.querySelector('#th-cancel').onclick = () => { Theme._endEdit(); Theme.renderMenu(); };
  },

  preview() { if (Theme._draft) Theme.apply({ base: Theme._draft.base, vars: Theme._draft.vars }); },
};
