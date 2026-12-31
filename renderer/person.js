/* 人物档案抽屉 · 消息库 · AI 总结与风格起草模块（v3 方案）
 * IIFE，挂载 window.PersonUI。不直接读写全局词法 Core/App，依赖全部经 init(deps) 注入。
 * Esc 只由 app.js 单一 capture 监听调用 handleEscapeCapture，本文件严禁注册 document/window keydown。
 */
(function () {
  'use strict';

  var DRAFT_KEY = 'jx_person_drafts_v1';
  var KINDS = ['event', 'dialogue', 'feeling', 'note'];
  var KIND_LABELS = { event: '合作与互助', dialogue: '对话', feeling: '评价与感受', note: '其他资料' };
  var DIMS = ['project', 'affair', 'dept', 'general'];
  var DIM_LABELS = { project: '项目', affair: '事务', dept: '部门', general: '通用' };
  var PRIVACY_TEXT = 'AI 功能会将上述记录/样本发送至已配置的模型接口（见 ⚙ 模型 API 配置）';
  var STALE_TEXT = '磁盘数据已更新，本次编辑内容已保留';
  var SCOPE_VALUES = ['auto', 'person', 'recent'];

  function fallbackEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  var D = {
    Core: null,
    esc: fallbackEsc,
    toast: function () {},
    uiConfirm: function () { return Promise.resolve(false); },
    save: function () {},
    saveNow: function () { return Promise.resolve(true); },
    isWriteLocked: function () { return false; },
    getState: function () { return null; },
    getView: function () { return 'today'; },
    setView: function () {},
    getTask: function () { return null; },
    openNodeDetailById: function () {},
    getMentions: function () { return []; },
    buildNodeTitleMap: function () { return new Map(); },
    refreshList: function () {},
    renderSidebar: function () {},
    llmSummarize: function () { return Promise.resolve({ error: '模型接口不可用' }); },
    llmDetect: function () { return Promise.resolve(null); },
    openLLMPop: function () { return Promise.resolve(); },
    closeLLMPop: function () {},
    positionLLMPop: function () {},
    closeCtxMenu: function () {}
  };

  function C() { return D.Core || {}; }
  function escH(s) {
    try { return D.esc(String(s == null ? '' : s)); } catch (_) { return fallbackEsc(s); }
  }
  function toast(msg) {
    try { D.toast(String(msg == null ? '' : msg)); } catch (_) {}
  }
  function hasOwn(obj, k) {
    return !!obj && (typeof obj === 'object' || typeof obj === 'function') && Object.prototype.hasOwnProperty.call(obj, k);
  }
  function isPureObj(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    var p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  }
  function ownCopy(obj) {
    var out = Object.create(null);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      var keys = Object.keys(obj);
      for (var i = 0; i < keys.length; i++) out[keys[i]] = obj[keys[i]];
    }
    return out;
  }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function nowIso() { return new Date().toISOString(); }
  function toLocalInputValue(v) {
    var d = v ? new Date(v) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function toIsoTime(localVal, fallbackIso) {
    if (!localVal) return fallbackIso || nowIso();
    var d = new Date(localVal);
    return isNaN(d.getTime()) ? (fallbackIso || nowIso()) : d.toISOString();
  }
  function formatTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function genId() {
    return 'pe_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }
  function hashOfText(s) {
    s = String(s == null ? '' : s);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }
  function parseTagsText(text) {
    var parts = String(text == null ? '' : text).split(/[,，、\s]+/);
    var out = [], seen = Object.create(null);
    for (var i = 0; i < parts.length; i++) {
      var t = parts[i].trim();
      if (t && !hasOwn(seen, t)) { seen[t] = true; out.push(t); }
    }
    return out;
  }
  function getData(el, key) {
    if (!el) return undefined;
    if (el.dataset && el.dataset[key] !== undefined && el.dataset[key] !== null) return el.dataset[key];
    if (typeof el.getAttribute === 'function') {
      var attr = 'data-' + key.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); });
      var v = el.getAttribute(attr);
      if (v !== null && v !== undefined) return v;
    }
    return undefined;
  }
  function elId(el) { return el && el.id ? String(el.id) : ''; }
  function isEl(el, id) { return elId(el) === id; }
  // 沿 parentNode 向上找满足条件的祖先（含自身），遇到 stopEl 停止；兼容无 closest 的 mock
  function findUp(el, pred, stopEl) {
    var cur = el, depth = 0;
    while (cur && depth++ < 200) {
      try { if (pred(cur)) return cur; } catch (_) {}
      if (cur === stopEl) break;
      cur = cur.parentNode || null;
    }
    return null;
  }
  function hasCls(el, cls) {
    return !!(el && el.classList && typeof el.classList.contains === 'function' && el.classList.contains(cls));
  }
  function findByAction(target, root) {
    return findUp(target, function (el) { return getData(el, 'act') !== undefined || (el.dataset && el.dataset.msgAct !== undefined) || (el.dataset && el.dataset.draftAct !== undefined); }, root);
  }

  function lsObj() {
    try { if (window.localStorage) return window.localStorage; } catch (_) {}
    try { if (typeof localStorage !== 'undefined') return localStorage; } catch (_) {}
    return null;
  }

  // ---------------- localStorage 草稿 ----------------
  function readDraftsRaw() {
    var ls = lsObj();
    var raw = null;
    try { raw = ls ? ls.getItem(DRAFT_KEY) : null; } catch (_) { raw = null; }
    var parsed = null;
    if (raw) { try { parsed = JSON.parse(raw); } catch (_) { parsed = null; } }
    var composer = Object.create(null), summaryEdit = Object.create(null);
    if (isPureObj(parsed)) {
      if (isPureObj(parsed.composer)) {
        Object.keys(parsed.composer).forEach(function (k) {
          if (isPureObj(parsed.composer[k])) composer[k] = parsed.composer[k];
        });
      }
      if (isPureObj(parsed.summaryEdit)) {
        Object.keys(parsed.summaryEdit).forEach(function (k) {
          if (typeof parsed.summaryEdit[k] === 'string') summaryEdit[k] = parsed.summaryEdit[k];
        });
      }
    }
    return { composer: composer, summaryEdit: summaryEdit };
  }
  function persistDraftsNow(drafts) {
    var ls = lsObj();
    if (!ls) return;
    try {
      var clean = {
        composer: ownCopy(drafts && drafts.composer),
        summaryEdit: ownCopy(drafts && drafts.summaryEdit)
      };
      ls.setItem(DRAFT_KEY, JSON.stringify(clean));
    } catch (_) {}
  }
  function writeComposerBucket(person, bucket) {
    if (!person) return;
    var d = readDraftsRaw();
    var c = ownCopy(d.composer);
    if (bucket) c[person] = bucket; else delete c[person];
    persistDraftsNow({ composer: c, summaryEdit: d.summaryEdit });
  }
  function writeSummaryDraft(person, text) {
    if (!person) return;
    var d = readDraftsRaw();
    var s = ownCopy(d.summaryEdit);
    if (typeof text === 'string') s[person] = text; else delete s[person];
    persistDraftsNow({ composer: d.composer, summaryEdit: s });
  }
  function removeSummaryDraft(person) {
    writeSummaryDraft(person, undefined);
  }
  function clearAllDraftsForPerson(person) {
    if (!person) return;
    var d = readDraftsRaw();
    var c = ownCopy(d.composer); delete c[person];
    var s = ownCopy(d.summaryEdit); delete s[person];
    persistDraftsNow({ composer: c, summaryEdit: s });
  }

  // ---------------- 闭包状态 ----------------
  var _maskEl = null, _drawerEl = null, _draftWrapEl = null, _lastBoxEl = null;
  var _drawerPerson = null, _composerPerson = null;
  var _drawerOpenSeq = 0, _llmOpening = false;
  var _lastFocusEl = null;
  var _composerForm = null; // { kind, text, occurred_at, tagsText, related: [] }
  var _renderedComposerPerson = null, _skipComposerCapture = false;
  var _relSearchResults = Object.create(null);
  var _draftTimer = null;
  var _sumDraftTimer = null;
  var _sumEditingText = '';
  var _sumRestoredHint = false;
  var _entryEditingId = null, _entryEditForm = null;
  var S = {
    sumReq: Object.create(null),
    sumEpoch: Object.create(null),
    sumEditing: false,
    sumEditingFor: null,
    pendingSummary: Object.create(null)
  };
  var _sumLoadingPersons = new Set();
  var _msgFilter = { person: '', selectedTags: [], q: '', order: 'asc', limit: 150 };
  var _msgScope = { type: 'all', value: '' }; // 'all'|'tag'|'rel'|'untagged'|'unlinked'
  var _msgViewMode = 'stream'; // 'overview'（人物标签/事项总览+档案卡） | 'stream'（具体对话流）
  var _profileQuickKind = 'note', _profileQuickText = '';
  var _shortSumEditingFor = '', _shortSumInputText = '';
  var _shortSumSeq = Object.create(null), _shortSumLoading = Object.create(null);
  var _groupEditor = null; // { kind:'tag'|'rel', tagText, relQuery }
  var _quickMeta = null;   // { id, kind:'tag'|'rel', tagText, relQuery }
  var _taskPickTitles = Object.create(null);
  var _expandedBlocks = Object.create(null);
  var _msgFilterOpen = false, _commsPersonQ = '', _manualDir = 'other', _cmpTab = 'manual';
  var _draftOpen = false, _streamBackMode = 'none';
  var _inited = false;
  var _importOvEl = null, _importOpen = false, _importRaw = '', _importParsed = null;
  var _importTargetTouched = false, _importTimer = null;
  var _msgIme = false, _msgSearchTimer = null;
  var _msgEditingId = null, _msgEditForm = null;
  var _lastSeenView;
  var _draftCollapsed = false, _draftScope = 'auto';
  var _draftSeq = 0, _draftInFlight = null;
  var _draftState = null, _draftErrorMsg = '';
  var _draftCandEditingIdx = -1, _draftCandEditText = '';
  var _draftResizeObs = null, _winBound = false;

  // ---------------- commitPersonState（唯一写入口） ----------------
  function commitPersonState(mutator) {
    var st = D.getState();
    if (D.isWriteLocked()) { toast('数据写锁中，暂不能修改人物记录'); return false; }
    if (!st || typeof st !== 'object') return false;
    var keys = ['personEntries', 'msgTagGroups', 'personSummaries', 'settings'];
    var snap = keys.map(function (k) { return { k: k, has: hasOwn(st, k), val: st[k] }; });
    var pureObj = isPureObj;
    if ((snap[0].val != null && !Array.isArray(snap[0].val)) || (snap[1].val != null && !pureObj(snap[1].val)) || (snap[2].val != null && !pureObj(snap[2].val))) {
      toast('人物数据字段格式异常，已拒绝本次修改');
      return false;
    }
    try {
      if (!Array.isArray(st.personEntries)) st.personEntries = [];
      if (!pureObj(st.msgTagGroups)) st.msgTagGroups = Object.create(null);
      if (!pureObj(st.personSummaries)) st.personSummaries = Object.create(null);
      mutator(st);
      if (!Array.isArray(st.personEntries)) throw new Error('mutator produced invalid personEntries');
      st.msgTagGroups = C().reconcileTagGroups(st.msgTagGroups, st.personEntries);
    } catch (err) {
      for (var i = 0; i < snap.length; i++) {
        var s = snap[i];
        if (s.has) st[s.k] = s.val;
        else { try { delete st[s.k]; } catch (_) {} }
      }
      if (typeof console !== 'undefined' && console.warn) console.warn('[迹序] 人物数据变更已回滚:', err && err.message);
      toast('本次操作未完成，已恢复原数据');
      return false;
    }
    D.save();
    D.renderSidebar();
    return true;
  }

  function listAllEntries() {
    try {
      var r = C().listPersonEntries(D.getState(), null);
      return Array.isArray(r) ? r : [];
    } catch (_) { return []; }
  }
  function listEntriesFor(person) {
    try {
      var r = C().listPersonEntries(D.getState(), person);
      return Array.isArray(r) ? r : [];
    } catch (_) { return []; }
  }
  function findEntryById(id) {
    var all = listAllEntries();
    for (var i = 0; i < all.length; i++) if (all[i] && all[i].id === id) return all[i];
    return null;
  }
  function tagGroupsSafe(st) {
    st = st || D.getState();
    return st && isPureObj(st.msgTagGroups) ? st.msgTagGroups : {};
  }
  function summariesSafe(st) {
    st = st || D.getState();
    return st && isPureObj(st.personSummaries) ? st.personSummaries : {};
  }
  function summaryFor(st, person) {
    var m = summariesSafe(st);
    return hasOwn(m, person) && isPureObj(m[person]) && typeof m[person].text === 'string' ? m[person] : null;
  }
  function cleanShortSummaryText(raw) {
    var s = String(raw == null ? '' : raw).replace(/\r?\n/g, ' ').trim();
    s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/```$/, '').trim();
    s = s.replace(/^[\s"'“”‘’`「」【】]+|[\s"'“”‘’`「」【】]+$/g, '').trim();
    s = s.replace(/^(?:人物短总结|人物总结|AI\s*人物总结|AI\s*总结|一句话总结|总结摘要|总结)\s*[:：]\s*/i, '');
    s = s.replace(/^[\s"'“”‘’`「」【】]+|[\s"'“”‘’`「」【】]+$/g, '');
    s = s.replace(/\s+/g, '');
    return s.slice(0, 20);
  }
  function shortSummaryFor(st, person) {
    var m = summariesSafe(st);
    if (!person || !hasOwn(m, person) || !isPureObj(m[person])) return null;
    var o = m[person];
    if (typeof o.shortText === 'string') {
      var t = cleanShortSummaryText(o.shortText);
      if (t) return { text: t, short: true, updatedAt: o.shortUpdatedAt || o.updated_at || '' };
    }
    var lt = typeof o.text === 'string' ? cleanShortSummaryText(o.text) : '';
    if (lt) return { text: lt, short: false, updatedAt: o.updated_at || '' };
    return null;
  }
  function buildShortSummaryPrompt(person) {
    var items = listEntriesFor(person).slice(-60).map(function (e) {
      return { kind: String((e && e.kind) || ''), text: String((e && e.text) || '').slice(0, 300) };
    });
    return '请根据以下人物「' + person + '」的沟通与档案记录，提炼一段不超过20个汉字的人物沟通风格/特点总结。\n' +
      '要求：只输出总结正文本身，严格不超过20个汉字，不要换行、不要标题、不要引号、不要解释。\n' +
      '<person_brief_20_json>' + JSON.stringify(items) + '</person_brief_20_json>';
  }
  function refreshShortSummaryCardUI() {
    var box = _lastBoxEl;
    if (!box) return;
    try { if (typeof D.getView === 'function' && D.getView() !== 'messages') return; } catch (_) {}
    if (!queryInBox(box, '.comms-wrap')) return;
    refreshMsgListOnly(box);
  }
  function generateShortSummary(person) {
    if (!person || _shortSumLoading[person]) return Promise.resolve(false);
    if (D.isWriteLocked && D.isWriteLocked()) { toast('数据写锁中，暂不能生成总结'); return Promise.resolve(false); }
    var seq = (_shortSumSeq[person] || 0) + 1;
    _shortSumSeq[person] = seq;
    _shortSumLoading[person] = true;
    refreshShortSummaryCardUI();
    return Promise.resolve()
      .then(function () { return D.llmDetect(); })
      .catch(function () { return null; })
      .then(function (det) {
        if (_shortSumSeq[person] !== seq) return null;
        if (!det || !det.hasKey) {
          toast('未配置模型 API，请先完成配置');
          openLlmConfig(null);
          return null;
        }
        if (D.isWriteLocked && D.isWriteLocked()) { toast('数据写锁中，暂不能生成总结'); return null; }
        return D.llmSummarize({ prompt: buildShortSummaryPrompt(person) });
      })
      .then(function (r) {
        if (!r || _shortSumSeq[person] !== seq) return false;
        var txt = cleanShortSummaryText(r && !r.error && typeof r.text === 'string' ? r.text : '');
        if (!txt) {
          toast('AI 人物总结失败：' + ((r && r.error) ? r.error : '模型未返回有效内容'));
          return false;
        }
        if (D.isWriteLocked && D.isWriteLocked()) { toast('数据写锁中，总结未保存'); return false; }
        var ok = commitPersonState(function (st) {
          var prev = isPureObj(st.personSummaries) && hasOwn(st.personSummaries, person) && isPureObj(st.personSummaries[person]) ? st.personSummaries[person] : {};
          var next = Object.assign({}, prev, { shortText: txt, shortUpdatedAt: nowIso(), shortManual: false });
          st.personSummaries = setOwnKey(st.personSummaries, person, next);
        });
        if (ok) toast('AI 人物总结已生成');
        return !!ok;
      })
      .catch(function (err) {
        toast('AI 人物总结失败：' + ((err && err.message) ? err.message : String(err || '网络异常')));
        return false;
      })
      .then(function (res) {
        if (_shortSumSeq[person] === seq) {
          _shortSumLoading[person] = false;
          refreshShortSummaryCardUI();
        }
        return res;
      });
  }
  function saveShortSummaryManual(person) {
    if (!person) { toast('请先选择人物'); return false; }
    var box = _lastBoxEl;
    var inp = (box && queryInBox(box, '#short-sum-input')) || (typeof document !== 'undefined' && document.getElementById ? document.getElementById('short-sum-input') : null);
    var raw = inp && inp.value !== undefined ? String(inp.value) : _shortSumInputText;
    var txt = cleanShortSummaryText(raw);
    if (!txt) { toast('总结内容不能为空，请输入20字以内总结'); return false; }
    if (D.isWriteLocked && D.isWriteLocked()) { toast('数据写锁中，暂不能保存'); return false; }
    var ok = commitPersonState(function (st) {
      var prev = isPureObj(st.personSummaries) && hasOwn(st.personSummaries, person) && isPureObj(st.personSummaries[person]) ? st.personSummaries[person] : {};
      var next = Object.assign({}, prev, { shortText: txt, shortUpdatedAt: nowIso(), shortManual: true });
      st.personSummaries = setOwnKey(st.personSummaries, person, next);
    });
    if (ok) {
      _shortSumEditingFor = '';
      _shortSumInputText = '';
      toast('AI 人物总结已更新');
      refreshShortSummaryCardUI();
    }
    return !!ok;
  }
  function setOwnKey(map, key, val) {
    var c = ownCopy(map);
    c[key] = val;
    return c;
  }
  function tagDimOf(tag) {
    try {
      if (typeof C().tagDimOf === 'function') return C().tagDimOf(tagGroupsSafe(), tag);
    } catch (_) {}
    var m = tagGroupsSafe();
    var v = hasOwn(m, tag) && DIMS.indexOf(m[tag]) >= 0 ? m[tag] : 'general';
    return v;
  }

  function normalizeForWrite(input, now) {
    var core = C();
    if (typeof core.normalizePersonEntry === 'function') {
      var out = core.normalizePersonEntry(input, now);
      if (!out || typeof out !== 'object') out = Object.assign({}, input);
      if (!out.recorded_at) out.recorded_at = (input && input.recorded_at) || now;
      if (!out.updated_at) out.updated_at = now;
      if (!Array.isArray(out.tags)) out.tags = parseTagsText((input.tags || []).join ? input.tags.join(',') : input.tags);
      if (!Array.isArray(out.related)) out.related = (input.related || []).slice(0, 20);
      if (input && typeof input.speaker === 'string' && out.speaker === undefined) out.speaker = input.speaker;
      if (input && input.direction !== undefined && out.direction === undefined) out.direction = input.direction === 'me' ? 'me' : 'other';
      return out;
    }
    return {
      id: input.id || genId(),
      person: input.person,
      kind: KINDS.indexOf(input.kind) >= 0 ? input.kind : 'note',
      text: String(input.text || '').trim().slice(0, 20000),
      occurred_at: input.occurred_at || now,
      recorded_at: input.recorded_at || now,
      updated_at: now,
      tags: parseTagsText(Array.isArray(input.tags) ? input.tags.join(' ') : input.tags).slice(0, 20),
      related: Array.isArray(input.related) ? input.related.slice(0, 20) : [],
      speaker: typeof input.speaker === 'string' ? input.speaker : '',
      direction: input.direction === 'me' ? 'me' : 'other'
    };
  }

  function saveNewPersonEntry(rawEntry) {
    var now = nowIso();
    var entry = normalizeForWrite(rawEntry, now);
    if (!entry.text) { toast('请输入记录内容'); return false; }
    return commitPersonState(function (st) {
      st.personEntries = st.personEntries.concat([entry]);
    });
  }

  function editPersonEntryWithTags(id, patch) {
    var existing = findEntryById(id);
    if (!existing) { toast('记录不存在或已被删除'); return false; }
    var now = nowIso();
    var mergedInput = Object.assign({}, existing, patch, {
      id: existing.id, recorded_at: existing.recorded_at || now, person: existing.person
    });
    var clean = normalizeForWrite(mergedInput, now);
    if (!clean.text) { toast('记录内容不能为空'); return false; }
    var p = {
      kind: KINDS.indexOf(clean.kind) >= 0 ? clean.kind : existing.kind,
      text: clean.text,
      occurred_at: clean.occurred_at || existing.occurred_at,
      tags: clean.tags || [],
      related: clean.related || existing.related || []
    };
    return commitPersonState(function (st) {
      var res = C().updatePersonEntryById(st.personEntries, id, p, now);
      st.personEntries = res && Array.isArray(res.entries) ? res.entries : st.personEntries.slice();
    });
  }

  function removePersonEntryByIdSafe(id) {
    return commitPersonState(function (st) {
      var res = C().removePersonEntryById(st.personEntries, id);
      st.personEntries = res && Array.isArray(res.entries) ? res.entries : st.personEntries.filter(function (e) { return !e || e.id !== id; });
    });
  }

  // ---------------- 剪贴板与模型配置弹窗 ----------------
  function copyTextSafe(text) {
    text = String(text == null ? '' : text);
    var nav = (window && window.navigator) || null;
    function fallback() {
      return new Promise(function (resolve) {
        var doc = window.document;
        var ta = doc.createElement('textarea');
        ta.value = text;
        ta.className = 'pm-clip-tmp';
        try { ta.setAttribute('style', 'position:fixed;left:-9999px;top:0;opacity:0;'); } catch (_) {}
        doc.body.appendChild(ta);
        try { ta.focus(); } catch (_) {}
        try { ta.select(); } catch (_) {}
        try { ta.selectionStart = 0; ta.selectionEnd = text.length; } catch (_) {}
        try { if (doc.execCommand) doc.execCommand('copy'); } catch (_) {}
        setTimeout(function () {
          try { if (ta.parentNode) ta.parentNode.removeChild(ta); else if (ta.remove) ta.remove(); } catch (_) {}
        }, 600);
        D.toast('已复制');
        resolve(true);
      });
    }
    try {
      if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        return nav.clipboard.writeText(text).then(function () { D.toast('已复制'); return true; }).catch(fallback);
      }
    } catch (_) {}
    return fallback();
  }

  function isElInsideDrawer(btn) {
    if (!btn) return false;
    if (typeof btn.closest === 'function') {
      try { if (btn.closest('#person-drawer')) return true; } catch (_) {}
    }
    return !!findUp(btn, function (el) { return el.id === 'person-drawer'; }, null);
  }

  function openLlmConfig(btn) {
    var pop = document.getElementById('llm-pop');
    if (pop && !hasCls(pop, 'hidden')) { try { D.closeLLMPop(); } catch (_) {} return Promise.resolve(); }
    if (_llmOpening) return Promise.resolve();
    _llmOpening = true;
    var drawerSeqAtStart = _drawerOpenSeq;
    var btnInDrawer = isElInsideDrawer(btn);
    return Promise.resolve()
      .then(function () { return D.openLLMPop(btn); })
      .catch(function () {})
      .then(function () {
        _llmOpening = false;
        if (btnInDrawer && (!isDrawerOpen() || drawerSeqAtStart !== _drawerOpenSeq)) {
          try { D.closeLLMPop(); } catch (_) {}
        }
      });
  }

  function blockPasteIfInside(e) {
    function inside(el) {
      if (!el) return false;
      if (typeof el.closest === 'function') {
        try { if (el.closest('#person-drawer') || el.closest('#msg-draft-wrap') || el.closest('#comms-import-ov') || el.closest('#comms-overview') || el.closest('#comms-scope-bar') || el.closest('.comms-quick-meta') || el.closest('.msg-edit-area')) return true; } catch (_) {}
      }
      return !!findUp(el, function (n) { return n.id === 'person-drawer' || n.id === 'msg-draft-wrap' || n.id === 'comms-import-ov' || n.id === 'comms-overview' || n.id === 'comms-scope-bar' || (n.classList && (n.classList.contains('comms-quick-meta') || n.classList.contains('msg-edit-area'))); }, null);
    }
    var t = e && e.target;
    if (inside(t)) return true;
    var ae = document.activeElement;
    if (inside(ae)) return true;
    return false;
  }

  // ---------------- 抽屉 DOM 与 composer 草稿 ----------------
  function getDrawerEl() {
    if (_drawerEl) return _drawerEl;
    _drawerEl = document.getElementById('person-drawer');
    return _drawerEl;
  }
  function isDrawerOpen() {
    var d = getDrawerEl();
    return !!(d && hasCls(d, 'pd-open'));
  }
  function ensureDrawerDom() {
    if (!_maskEl) _maskEl = document.getElementById('person-mask');
    if (!_drawerEl) _drawerEl = document.getElementById('person-drawer');
    if (!_maskEl) {
      _maskEl = document.createElement('div');
      _maskEl.id = 'person-mask';
      _maskEl.className = 'hidden';
      document.body.appendChild(_maskEl);
    }
    if (!_drawerEl) {
      _drawerEl = document.createElement('aside');
      _drawerEl.id = 'person-drawer';
      _drawerEl.setAttribute('role', 'dialog');
      _drawerEl.setAttribute('aria-modal', 'true');
      _drawerEl.setAttribute('tabindex', '-1');
      document.body.appendChild(_drawerEl);
    } else if (_drawerEl.parentNode !== document.body) {
      try { document.body.appendChild(_drawerEl); } catch (_) {}
    }
    if (typeof _maskEl.addEventListener === 'function' && !_maskEl.__pmBound) {
      _maskEl.addEventListener('click', function (ev) {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        closeDrawer();
      });
      _maskEl.__pmBound = true;
    }
    if (typeof _drawerEl.addEventListener === 'function' && !_drawerEl.__pmBound) {
      _drawerEl.addEventListener('click', onDrawerClick);
      _drawerEl.addEventListener('input', onDrawerInput);
      _drawerEl.addEventListener('change', onDrawerChange);
      _drawerEl.addEventListener('dragover', function (e) { if (e && e.preventDefault) e.preventDefault(); });
      _drawerEl.addEventListener('drop', function (e) { if (e && e.preventDefault) e.preventDefault(); });
      _drawerEl.__pmBound = true;
    }
  }

  function defaultComposerForm(kind) {
    return {
      kind: KINDS.indexOf(kind) >= 0 ? kind : 'note',
      text: '',
      occurred_at: toLocalInputValue(),
      tagsText: '',
      related: []
    };
  }

  function loadComposerForPerson(person, preKind) {
    if (_draftTimer) { clearTimeout(_draftTimer); _draftTimer = null; }
    _composerPerson = person;
    var f = defaultComposerForm(preKind);
    var drafts = readDraftsRaw();
    var b = hasOwn(drafts.composer, person) ? drafts.composer[person] : null;
    var restored = false;
    if (isPureObj(b)) {
      if (typeof b.text === 'string') f.text = b.text;
      if (typeof b.tagsText === 'string') f.tagsText = b.tagsText;
      if (b.kind && KINDS.indexOf(b.kind) >= 0) f.kind = b.kind;
      if (typeof b.occurred_at === 'string' && b.occurred_at) f.occurred_at = toLocalInputValue(b.occurred_at);
      var rel = [];
      if (Array.isArray(b.related)) {
        for (var i = 0; i < b.related.length && rel.length < 20; i++) {
          var r = b.related[i];
          if (!r || r.id == null) continue;
          var id = String(r.id);
          var task = null;
          try { task = D.getTask(id); } catch (_) { task = null; }
          if (task) {
            rel.push({ id: id, title: String(r.title || task.title || id) });
          }
        }
      }
      f.related = rel;
      if (String(f.text || '').trim() || String(f.tagsText || '').trim() || rel.length) restored = true;
    }
    if (KINDS.indexOf(preKind) >= 0) f.kind = preKind;
    _composerForm = f;
    _skipComposerCapture = true;
    _relSearchResults = Object.create(null);
    if (restored) toast('已恢复上次未保存草稿');
  }

  function queryInDrawer(sel) {
    var d = getDrawerEl();
    if (!d || typeof d.querySelector !== 'function') return null;
    try { return d.querySelector(sel); } catch (_) { return null; }
  }
  function queryAllInDrawer(sel) {
    var d = getDrawerEl();
    if (!d || typeof d.querySelectorAll !== 'function') return [];
    try { return d.querySelectorAll(sel) || []; } catch (_) { return []; }
  }

  function syncComposerFromDom() {
    if (!_composerForm || _renderedComposerPerson !== _composerPerson) return;
    var t = queryInDrawer('#pd-composer-text');
    if (t && typeof t.value === 'string') _composerForm.text = t.value;
    var tm = queryInDrawer('#pd-composer-time');
    if (tm && typeof tm.value === 'string') _composerForm.occurred_at = tm.value;
    var tg = queryInDrawer('#pd-composer-tags');
    if (tg && typeof tg.value === 'string') _composerForm.tagsText = tg.value;
  }

  function composerHasUnsavedText() {
    var t = queryInDrawer('#pd-composer-text');
    var v = t && typeof t.value === 'string' ? t.value : (_composerForm ? _composerForm.text : '');
    return String(v || '').trim().length > 0;
  }

  function composerDraftHasContent(f) {
    return !!(f && (String(f.text || '').trim() || String(f.tagsText || '').trim() || (f.related && f.related.length)));
  }

  function persistCurrentComposerBucket() {
    if (!_composerPerson || !_composerForm) return;
    syncComposerFromDom();
    if (composerDraftHasContent(_composerForm)) {
      writeComposerBucket(_composerPerson, {
        kind: _composerForm.kind,
        text: _composerForm.text || '',
        occurred_at: _composerForm.occurred_at || toLocalInputValue(),
        tagsText: _composerForm.tagsText || '',
        related: (_composerForm.related || []).map(function (r) { return { id: r.id, title: r.title }; })
      });
    } else {
      writeComposerBucket(_composerPerson, null);
    }
  }

  function flushComposerDraft() {
    if (_draftTimer) { clearTimeout(_draftTimer); _draftTimer = null; }
    persistCurrentComposerBucket();
    if (S.sumEditing && S.sumEditingFor) {
      var se = queryInDrawer('#pd-sum-edit-text');
      if (se && typeof se.value === 'string') _sumEditingText = se.value;
      writeSummaryDraft(S.sumEditingFor, _sumEditingText);
    }
  }

  function scheduleComposerDraftSave() {
    if (_draftTimer) clearTimeout(_draftTimer);
    _draftTimer = setTimeout(function () {
      _draftTimer = null;
      persistCurrentComposerBucket();
    }, 300);
  }

  function captureEditorsBeforeRender() {
    if (_skipComposerCapture) _skipComposerCapture = false;
    else syncComposerFromDom();
    if (S.sumEditing) {
      var se = queryInDrawer('#pd-sum-edit-text');
      if (se && typeof se.value === 'string') _sumEditingText = se.value;
    }
    if (_entryEditingId) {
      if (!_entryEditForm) _entryEditForm = {};
      var map = [
        ['#pd-entry-edit-text', 'text'],
        ['#pd-entry-edit-kind', 'kind'],
        ['#pd-entry-edit-time', 'time'],
        ['#pd-entry-edit-tags', 'tags']
      ];
      for (var i = 0; i < map.length; i++) {
        var el = queryInDrawer(map[i][0]);
        if (el && typeof el.value === 'string') _entryEditForm[map[i][1]] = el.value;
      }
    }
  }

  // ---------------- AI 人物总结状态机 ----------------
  function currentSummaryRows(person) {
    try {
      var res = C().buildPersonSummaryPrompt(person, listEntriesFor(person));
      return res && Array.isArray(res.rows) ? res.rows : [];
    } catch (_) { return []; }
  }

  function findSumGenButton() {
    var btns = queryAllInDrawer('[data-act="sum-gen"]');
    if (btns && btns.length) return btns[0];
    return null;
  }

  function updateSumGenBtnOnly(person) {
    if (!isDrawerOpen() || _drawerPerson !== person) return;
    var b = findSumGenButton();
    if (!b) return;
    var loading = _sumLoadingPersons.has(person) || hasOwn(S.sumReq, person);
    b.disabled = loading;
    if ('textContent' in b) b.textContent = loading ? '生成中…' : (summaryFor(D.getState(), person) ? '重新生成' : '生成 AI 总结');
  }

  function generatePersonSummary(person) {
    person = person || _drawerPerson;
    if (!person) return Promise.resolve();
    if (D.isWriteLocked()) { toast('数据写锁中，暂不能生成总结'); return Promise.resolve(); }
    if (hasOwn(S.sumReq, person)) { toast('正在生成中'); return Promise.resolve(); }

    var seq = Symbol('sum');
    S.sumReq[person] = seq;
    S.sumEpoch[person] = (S.sumEpoch[person] || 0) + 1;
    _sumLoadingPersons.add(person);
    renderDrawerContent(false);
    updateSumGenBtnOnly(person);

    var rowsLen = 0, startFp = '';
    return Promise.resolve()
      .then(function () { return D.llmDetect(); })
      .catch(function () { return null; })
      .then(function (det) {
        if (S.sumReq[person] !== seq) return null;
        if (!det || !det.hasKey) {
          toast('未配置模型 API，请先完成配置');
          var cfgBtn = queryAllInDrawer('[data-llm-cfg]');
          openLlmConfig(cfgBtn && cfgBtn.length ? cfgBtn[0] : (findSumGenButton() || null));
          return null;
        }
        if (D.isWriteLocked()) { toast('数据写锁中，暂不能生成总结'); return null; }
        var built;
        try {
          built = C().buildPersonSummaryPrompt(person, listEntriesFor(person));
        } catch (e) { built = null; }
        var prompt = built && typeof built.prompt === 'string' ? built.prompt : '';
        var rows = built && Array.isArray(built.rows) ? built.rows : [];
        if (!rows.length) { toast('暂无记录可用于总结'); return null; }
        rowsLen = rows.length;
        startFp = C().personSummaryFingerprint(rows);
        return D.llmSummarize({ prompt: prompt });
      })
      .then(function (r) {
        if (!r) return; // 未发起 llmSummarize（已 toast 提示）
        var seqMatch = hasOwn(S.sumReq, person) && S.sumReq[person] === seq;
        // 分支①：seq 不匹配（被清空作废/被新请求取代）→ 不碰 state、不碰 pending
        if (!seqMatch) return;
        var outText = r && !r.error && typeof r.text === 'string' ? r.text.trim() : '';
        if (!outText) {
          toast('AI 总结失败：' + ((r && r.error) ? r.error : '模型未返回内容'));
          return;
        }
        var unchanged = false;
        try { unchanged = C().personSummaryFingerprint(currentSummaryRows(person)) === startFp; } catch (_) { unchanged = false; }
        var editingThis = S.sumEditing && S.sumEditingFor === person;
        if (editingThis || !unchanged) {
          // 分支②：编辑中或记录变化 → 暂存 pending
          S.pendingSummary[person] = { text: outText, startFp: startFp, usedCount: rowsLen };
          if (isDrawerOpen() && _drawerPerson === person) renderDrawerContent(false);
          return;
        }
        // 分支③：正常写库
        var cleanText = outText;
        var ok = commitPersonState(function (st) {
          st.personSummaries = setOwnKey(st.personSummaries, person, {
            text: cleanText,
            updated_at: nowIso(),
            fingerprint: startFp,
            manual: false,
            sampleCount: rowsLen
          });
        });
        if (ok === false) {
          S.pendingSummary[person] = { text: outText, startFp: startFp, usedCount: rowsLen };
          toast('未能直接写入，已放入待采用结果');
        } else {
          toast('AI 总结已生成');
        }
      })
      .catch(function (err) {
        toast('AI 总结失败：' + ((err && err.message) || err));
      })
      .then(function () {
        // finally：只在最新请求结束时清理 sumReq，loading 一定复位
        if (hasOwn(S.sumReq, person) && S.sumReq[person] === seq) delete S.sumReq[person];
        _sumLoadingPersons.delete(person);
        if (isDrawerOpen() && _drawerPerson === person) renderDrawerContent(false);
      });
  }

  function clearPersonSummary(person) {
    // 作废在途并立即复位 loading（无论 commit 是否因写锁失败）
    S.sumEpoch[person] = (S.sumEpoch[person] || 0) + 1;
    if (hasOwn(S.sumReq, person)) delete S.sumReq[person];
    _sumLoadingPersons.delete(person);
    if (hasOwn(S.pendingSummary, person)) delete S.pendingSummary[person];
    commitPersonState(function (st) {
      var m = ownCopy(st.personSummaries);
      delete m[person];
      st.personSummaries = m;
    });
    removeSummaryDraft(person);
    if (S.sumEditingFor === person) { S.sumEditing = false; S.sumEditingFor = null; _sumEditingText = ''; }
    renderDrawerContent(false);
    D.refreshList();
  }

  function clearWholePerson(person) {
    S.sumEpoch[person] = (S.sumEpoch[person] || 0) + 1;
    if (hasOwn(S.sumReq, person)) delete S.sumReq[person];
    _sumLoadingPersons.delete(person);
    delete S.pendingSummary[person];
    commitPersonState(function (st) {
      st.personEntries = st.personEntries.filter(function (e) { return e && e.person !== person; });
      var m = ownCopy(st.personSummaries);
      delete m[person];
      st.personSummaries = m;
    });
    clearAllDraftsForPerson(person);
    if (S.sumEditingFor === person) { S.sumEditing = false; S.sumEditingFor = null; _sumEditingText = ''; }
    _entryEditingId = null; _entryEditForm = null;
    loadComposerForPerson(person);
    renderDrawerContent(false);
    D.refreshList();
  }

  // ---------------- 抽屉 HTML ----------------
  function renderTagChipsDrawer(entry) {
    var tags = Array.isArray(entry.tags) ? entry.tags : [];
    if (!tags.length) return '';
    return '<div class="pd-tags">' + tags.map(function (t) {
      var dimSel = '';
      if (entry.kind === 'dialogue') {
        var curDim = tagDimOf(t);
        dimSel = '<select class="pd-tag-dim" data-tag-dim="1" data-entry-id="' + escH(entry.id) + '" data-tag="' + escH(t) + '" title="标签维度">' +
          DIMS.map(function (d) {
            return '<option value="' + d + '"' + (d === curDim ? ' selected' : '') + '>' + DIM_LABELS[d] + '</option>';
          }).join('') + '</select>';
      }
      return '<span class="pd-tag-chip"><span class="pd-tag-name">' + escH(t) + '</span>' + dimSel +
        '<button type="button" class="pd-tag-x" data-act="pd-tag-del" data-id="' + escH(entry.id) + '" data-tag="' + escH(t) + '" title="移除标签">×</button></span>';
    }).join('') + '</div>';
  }

  function renderRelChips(entry) {
    var rel = Array.isArray(entry.related) ? entry.related : [];
    if (!rel.length) return '';
    return '<div class="pd-rel-links">' + rel.map(function (r) {
      return '<button type="button" class="pd-rel-link" data-act="open-rel" data-rel-id="' + escH(r.id) + '">' + escH(r.title || r.id) + '</button>';
    }).join('') + '</div>';
  }

  function renderSummaryCardHtml(person) {
    var st = D.getState();
    var sum = summaryFor(st, person);
    var entryCount = listEntriesFor(person).length;
    var loading = _sumLoadingPersons.has(person) || hasOwn(S.sumReq, person);
    var html = '<section class="pd-summary"><div class="pd-sec-head"><h3>AI 人物总结</h3><span class="pd-muted">共 ' + entryCount + ' 条相关记录</span></div>';

    if (sum) {
      var stale = false;
      try {
        var rows = currentSummaryRows(person);
        stale = rows.length > 0 && C().personSummaryFingerprint(rows) !== sum.fingerprint;
      } catch (_) { stale = false; }
      var meta = sum.manual
        ? '人工修改'
        : ('AI 生成 · 基于 ' + (sum.sampleCount != null ? sum.sampleCount : '?') + ' 条');
      html += '<div class="pd-sum-meta"><span>' + escH(meta) + '</span><span>' + escH(formatTime(sum.updated_at)) + '</span>' +
        (stale ? '<span class="pd-sum-stale">记录已变化，总结可能过期</span>' : '') + '</div>';
      html += '<div class="pd-sum-text"></div>'; // placeholder replaced via safe esc below
      html = html.replace('<div class="pd-sum-text"></div>', '<div class="pd-sum-text">' + escH(sum.text) + '</div>');
    } else {
      html += '<div class="pd-sum-empty pd-muted">暂无 AI 总结。点击「生成 AI 总结」手动触发，总结按四段结构整理事实与主观感受。</div>';
    }

    if (hasOwn(S.pendingSummary, person) && isPureObj(S.pendingSummary[person])) {
      var pend = S.pendingSummary[person];
      html += '<div class="pd-sum-pending">' +
        '<div class="pd-pend-tip">生成完成时记录/内容已有变化</div>' +
        '<div class="pd-pend-text">' + escH(pend.text) + '</div>' +
        '<div class="pd-pend-acts">' +
        '<button type="button" class="pd-btn primary" data-act="sum-pend-adopt">采用并覆盖</button>' +
        '<button type="button" class="pd-btn" data-act="sum-pend-copy">复制文本</button>' +
        '<button type="button" class="pd-btn" data-act="sum-pend-discard">丢弃</button>' +
        '</div></div>';
    }

    html += '<div class="pd-sum-acts">' +
      '<button type="button" class="pd-btn primary" data-act="sum-gen"' + (loading ? ' disabled' : '') + '>' + (loading ? '生成中…' : (sum ? '重新生成' : '生成 AI 总结')) + '</button>';
    if (!S.sumEditing || S.sumEditingFor !== person) {
      html += '<button type="button" class="pd-btn" data-act="sum-edit">手动修改</button>';
    }
    if (sum) html += '<button type="button" class="pd-btn danger" data-act="sum-clear">清空</button>';
    html += '</div>';

    if (S.sumEditing && S.sumEditingFor === person) {
      html += '<div class="pd-sum-edit-area">' +
        (_sumRestoredHint ? '<div class="pd-restore-hint">已恢复上次未保存的总结草稿</div>' : '') +
        '<textarea id="pd-sum-edit-text" class="pd-textarea" rows="10" placeholder="手动编辑人物总结…">' + escH(_sumEditingText) + '</textarea>' +
        '<div class="pd-edit-bar"><button type="button" class="pd-btn primary" data-act="sum-edit-save">保存</button>' +
        '<button type="button" class="pd-btn" data-act="sum-edit-cancel">取消</button></div></div>';
    }
    html += '<div class="pd-privacy">' + escH(PRIVACY_TEXT) + '</div></section>';
    return html;
  }

  function allTaskItems() {
    var items = [];
    try {
      var m = D.buildNodeTitleMap();
      if (m && typeof m.forEach === 'function') {
        m.forEach(function (title, id) { items.push({ id: String(id), title: String(title == null ? '' : title) }); });
      } else if (m && typeof m === 'object') {
        Object.keys(m).forEach(function (k) { items.push({ id: String(k), title: String(m[k] || '') }); });
      }
    } catch (_) {}
    return items;
  }

  function searchTaskItems(q, excludeIds, limit) {
    var query = String(q || '').trim().toLowerCase();
    var ex = Object.create(null);
    (excludeIds || []).forEach(function (id) { ex[String(id)] = true; });
    var items = allTaskItems(), matched = [], cap = limit || 8;
    for (var i = 0; i < items.length && matched.length < cap; i++) {
      var it = items[i];
      if (ex[it.id]) continue;
      if (!query || it.title.toLowerCase().indexOf(query) >= 0 || it.id.toLowerCase().indexOf(query) >= 0) matched.push(it);
    }
    return matched;
  }

  function renderTaskPickResultsHtml(q, excludeIds, actName) {
    var hasQ = !!(q && String(q).trim());
    var matched = searchTaskItems(q, excludeIds, hasQ ? 8 : 6);
    if (!matched.length) return '<div class="pd-rel-none pd-muted">' + (hasQ ? '无匹配事项' : '暂无可关联事项') + '</div>';
    return matched.map(function (it) {
      _taskPickTitles[it.id] = it.title;
      return '<button type="button" class="pd-rel-pick comms-task-pick" data-msg-act="' + actName + '" data-rel-id="' + escH(it.id) + '">' + escH(it.title) + '</button>';
    }).join('');
  }

  function cloneRelated(rel) {
    var out = [];
    (Array.isArray(rel) ? rel : []).forEach(function (r) {
      if (r && r.id !== undefined && r.id !== null && String(r.id)) out.push({ id: String(r.id), title: String(r.title || '') });
    });
    return out.slice(0, 20);
  }

  function taskTitleOf(id, fallback) {
    var m = null;
    try { m = D.buildNodeTitleMap(); } catch (_) { m = null; }
    if (m && typeof m.get === 'function') {
      var v = m.get(String(id));
      if (v != null && String(v).trim()) return String(v);
    }
    return String(fallback || _taskPickTitles[id] || id);
  }

  function renderRelSearchHtml(f) {
    var q = (f && f._relQuery || '').trim().toLowerCase();
    _relSearchResults = Object.create(null);
    if (!q) return '';
    var matched = searchTaskItems(q, (f.related || []).map(function (r) { return r.id; }), 8);
    if (!matched.length) return '<div class="pd-rel-none pd-muted">无匹配事项</div>';
    return matched.map(function (it) {
      _relSearchResults[it.id] = it.title;
      return '<button type="button" class="pd-rel-pick" data-act="rel-pick" data-rel-id="' + escH(it.id) + '">' + escH(it.title) + '</button>';
    }).join('');
  }

  function renderComposerHtml(person) {
    var f = _composerForm || defaultComposerForm();
    var relChips = (f.related || []).map(function (r) {
      return '<span class="pd-rel-chip">' + escH(r.title || r.id) +
        '<button type="button" data-act="rel-remove" data-rel-id="' + escH(r.id) + '" title="移除关联">×</button></span>';
    }).join('');
    return '<section class="pd-composer">' +
      '<div class="pd-sec-head"><h3>新增记录</h3></div>' +
      '<div class="pd-kind-seg" role="group" aria-label="记录类型">' +
      KINDS.map(function (k) {
        return '<button type="button" class="pd-kind-btn' + (f.kind === k ? ' active' : '') + '" data-composer-kind="' + k + '">' + KIND_LABELS[k] + '</button>';
      }).join('') + '</div>' +
      '<textarea id="pd-composer-text" class="pd-textarea" rows="4" maxlength="20000" placeholder="记录与 @' + escH(person) + ' 的合作、对话、感受或资料…">' + escH(f.text || '') + '</textarea>' +
      '<div class="pd-form-row">' +
      '<label>发生时间 <input type="datetime-local" id="pd-composer-time" value="' + escH(f.occurred_at || toLocalInputValue()) + '"></label>' +
      '<input type="text" id="pd-composer-tags" placeholder="标签（逗号或空格分隔）" value="' + escH(f.tagsText || '') + '">' +
      '</div>' +
      '<div class="pd-rel-editor"><input type="text" id="pd-rel-search" placeholder="搜索关联事项标题（回车或点击结果关联）" value="' + escH(f._relQuery || '') + '">' +
      '<div id="pd-rel-results" class="pd-rel-results">' + renderRelSearchHtml(f) + '</div>' +
      '<div class="pd-rel-selected">' + relChips + '</div></div>' +
      '<div id="pd-composer-err" class="pd-err"></div>' +
      '<div class="pd-composer-bar"><button type="button" class="pd-btn primary" data-act="composer-save">保存记录</button>' +
      '<button type="button" class="pd-btn" data-act="composer-clear">清空输入</button></div>' +
      '</section>';
  }

  function renderEntryEditHtml(entry) {
    var ef = _entryEditForm || {
      text: entry.text,
      kind: entry.kind,
      time: toLocalInputValue(entry.occurred_at),
      tags: (entry.tags || []).join(', ')
    };
    var kindOpts = KINDS.map(function (k) {
      return '<option value="' + k + '"' + (ef.kind === k ? ' selected' : '') + '>' + KIND_LABELS[k] + '</option>';
    }).join('');
    return '<div class="pd-entry-edit-area">' +
      '<textarea id="pd-entry-edit-text" class="pd-textarea pd-edit-text" data-edit-field="text" rows="4">' + escH(ef.text) + '</textarea>' +
      '<div class="pd-form-row">' +
      '<select id="pd-entry-edit-kind" class="pd-edit-kind" data-edit-field="kind">' + kindOpts + '</select>' +
      '<input type="datetime-local" id="pd-entry-edit-time" class="pd-edit-time" data-edit-field="time" value="' + escH(ef.time) + '">' +
      '</div>' +
      '<input type="text" id="pd-entry-edit-tags" class="pd-edit-tags" data-edit-field="tags" placeholder="标签（逗号或空格分隔）" value="' + escH(ef.tags) + '">' +
      '<div class="pd-edit-bar"><button type="button" class="pd-btn primary" data-act="entry-edit-save" data-id="' + escH(entry.id) + '">保存</button>' +
      '<button type="button" class="pd-btn" data-act="entry-edit-cancel" data-id="' + escH(entry.id) + '">取消</button></div>' +
      '</div>';
  }

  function buildDrawerHtml(person) {
    var entries = listEntriesFor(person).slice().sort(function (a, b) {
      var t = String(b.occurred_at || '').localeCompare(String(a.occurred_at || ''));
      if (t) return t;
      return String(b.recorded_at || b.id || '').localeCompare(String(a.recorded_at || a.id || ''));
    });
    var html = '<div class="pd-head">' +
      '<div class="pd-head-row">' +
      '<button type="button" class="pd-close pd-btn" data-act="pd-close" title="关闭抽屉">×</button>' +
      '<h2 class="pd-title">@' + escH(person) + '</h2>' +
      '<button type="button" class="pd-btn pd-alias-btn" data-act="pd-copy-alias" title="复制 @' + escH(person) + ' 供事项正文提及">复制 @' + escH(person) + '</button>' +
      '<span class="pd-flex-sp"></span>' +
      '<button type="button" class="pd-btn pd-cfg-btn" data-llm-cfg="1" title="模型 API 配置">⚙</button>' +
      '</div>' +
      '<div class="pd-sub-bar"><span class="pd-muted">共 ' + entries.length + ' 条记录 · 对话自动进入消息库</span>' +
      '<button type="button" class="pd-link-danger" data-act="pd-clear-person">清空该人物记录</button></div>' +
      '</div>' +
      '<div id="pd-stale-slot"></div>' +
      '<div class="pd-body">' +
      renderSummaryCardHtml(person) +
      renderComposerHtml(person) +
      '<section class="pd-timeline"><div class="pd-sec-head"><h3>时间线记录</h3></div>';
    if (!entries.length) {
      html += '<div class="pd-empty pd-muted">暂无记录。在上方录入第一条合作、对话、感受或资料。</div>';
    } else {
      html += entries.map(function (e) {
        var editing = _entryEditingId && _entryEditingId === e.id;
        return '<article class="pd-entry" data-id="' + escH(e.id) + '">' +
          '<div class="pd-entry-head"><span class="pd-kind-badge kind-' + escH(e.kind) + '">' + escH(KIND_LABELS[e.kind] || e.kind) + '</span>' +
          '<span class="pd-entry-time" title="' + escH(e.occurred_at) + '">' + escH(formatTime(e.occurred_at)) + '</span></div>' +
          (editing ? renderEntryEditHtml(e) :
            '<div class="pd-entry-text">' + escH(e.text) + '</div>' + renderTagChipsDrawer(e) + renderRelChips(e) +
            '<div class="pd-entry-acts">' +
            '<button type="button" class="pd-btn sm" data-act="entry-edit" data-id="' + escH(e.id) + '">编辑</button>' +
            '<button type="button" class="pd-btn sm danger" data-act="entry-del" data-id="' + escH(e.id) + '">删除</button>' +
            '<button type="button" class="pd-btn sm" data-act="bring-draft" data-id="' + escH(e.id) + '">带入起草</button>' +
            '</div>') +
          '</article>';
      }).join('');
    }
    html += '</section></div>';
    return html;
  }

  function renderDrawerContent(externalRefresh) {
    ensureDrawerDom();
    var d = getDrawerEl();
    if (!d || !_drawerPerson || !isDrawerOpen()) return;
    if (externalRefresh) {
      var entryDirty = !!(_entryEditingId || (S.sumEditing && S.sumEditingFor === _drawerPerson));
      if (entryDirty || composerHasUnsavedText()) {
        if (typeof d.setAttribute === 'function') d.setAttribute('data-stale', '1');
        if (d.dataset) d.dataset.stale = '1';
        var slot = null;
        if (typeof d.querySelector === 'function') {
          try { slot = d.querySelector('#pd-stale-slot'); } catch (_) { slot = null; }
        }
        if (slot) slot.innerHTML = '<div id="pd-stale-bar" class="pd-stale">' + escH(STALE_TEXT) + '</div>';
        return;
      }
    }
    captureEditorsBeforeRender();
    d.innerHTML = buildDrawerHtml(_drawerPerson);
    _renderedComposerPerson = _drawerPerson;
    if (typeof d.removeAttribute === 'function') d.removeAttribute('data-stale');
    if (d.dataset) { try { delete d.dataset.stale; } catch (_) {} }
    syncDraftBarVisibilityOnly();
  }

  function refreshDrawer() {
    if (isDrawerOpen()) renderDrawerContent(true);
  }

  function focusInDrawer(sel) {
    var el = sel ? queryInDrawer(sel) : null;
    if (!el) el = queryInDrawer('#pd-composer-text') || getDrawerEl();
    if (el && typeof el.focus === 'function') { try { el.focus(); } catch (_) {} }
  }

  function openDrawer(personToken, opts) {
    opts = opts || {};
    var core = C();
    var person = typeof core.normalizePersonKey === 'function' ? core.normalizePersonKey(personToken) : (typeof personToken === 'string' ? personToken.trim() : null);
    if (!person) {
      var errMsg = typeof core.personKeyError === 'function' ? core.personKeyError(personToken) : '';
      toast(errMsg || '无效的人物名称');
      return false;
    }
    var wasOpen = isDrawerOpen();
    var prevPerson = _drawerPerson;
    if (wasOpen && prevPerson && prevPerson !== person) {
      flushComposerDraft();
      S.sumEditing = false; S.sumEditingFor = null; _sumEditingText = '';
    }
    if (!wasOpen) {
      _lastFocusEl = document.activeElement || null;
    } else if (prevPerson !== person) {
      S.sumEditing = false; S.sumEditingFor = null; _sumEditingText = '';
    }
    _entryEditingId = null; _entryEditForm = null;
    _drawerOpenSeq++;
    ensureDrawerDom();
    var d = getDrawerEl();
    _drawerPerson = person;
    if (!wasOpen || prevPerson !== person || !_composerForm || _composerPerson !== person) {
      loadComposerForPerson(person, opts.kind);
    } else if (KINDS.indexOf(opts.kind) >= 0) {
      _composerForm.kind = opts.kind;
    }
    _sumRestoredHint = false;

    if (_maskEl) _maskEl.classList.remove('hidden');
    d.classList.add('pd-open');
    if (d.style) { d.style.visibility = 'visible'; d.style.pointerEvents = 'auto'; }
    if (typeof d.removeAttribute === 'function') d.removeAttribute('data-stale');
    if (d.dataset) { try { delete d.dataset.stale; } catch (_) {} }
    renderDrawerContent(false);
    syncDraftBarVisibilityOnly();
    focusInDrawer(null);
    // CSS visibility 过渡首帧计算值仍可能为 hidden 导致同步 focus 被浏览器拒绝，短暂重试兜底（不覆盖用户已聚焦的控件）
    var focusSeq = _drawerOpenSeq;
    [30, 220].forEach(function (ms) {
      setTimeout(function () {
        try {
          if (focusSeq !== _drawerOpenSeq || !isDrawerOpen() || _drawerPerson !== person) return;
          var dd = getDrawerEl();
          var ae = document.activeElement;
          var inside = !!(dd && ae && ((typeof dd.contains === 'function' && dd.contains(ae)) || dd === ae));
          if (dd && ae && !inside && (ae === document.body || ae === document.documentElement)) focusInDrawer(null);
        } catch (_) {}
      }, ms);
    });
    return true;
  }

  function closeDrawer(opts) {
    opts = opts || {};
    ensureDrawerDom();
    var d = getDrawerEl();
    flushComposerDraft();
    if (_draftTimer) { clearTimeout(_draftTimer); _draftTimer = null; }
    _drawerOpenSeq++;
    if (d) {
      d.classList.remove('pd-open');
      if (d.style) { d.style.visibility = 'hidden'; d.style.pointerEvents = 'none'; }
      if (typeof d.removeAttribute === 'function') d.removeAttribute('data-stale');
      if (d.dataset) { try { delete d.dataset.stale; } catch (_) {} }
    }
    if (_maskEl) _maskEl.classList.add('hidden');
    try { D.closeLLMPop(); } catch (_) {}
    S.sumEditing = false; S.sumEditingFor = null; _sumEditingText = ''; _sumRestoredHint = false;
    _entryEditingId = null; _entryEditForm = null;
    _composerPerson = null; _composerForm = null;
    _drawerPerson = null;
    if (!opts.fromViewChange && _lastFocusEl && _lastFocusEl.isConnected !== false && typeof _lastFocusEl.focus === 'function') {
      try { _lastFocusEl.focus(); } catch (_) {}
    }
    _lastFocusEl = null;
    syncDraftBarVisibilityOnly();
    return true;
  }

  // ---------------- 抽屉事件委托 ----------------
  function isCfgBtn(el) {
    var v = getData(el, 'llmCfg');
    if (v !== undefined && v !== null && String(v) === '1') return true;
    return !!(el && typeof el.getAttribute === 'function' && el.getAttribute('data-llm-cfg') === '1');
  }

  function setComposerErr(msg) {
    var el = queryInDrawer('#pd-composer-err');
    if (el) el.textContent = msg || '';
  }

  function openSumEditorFor(person) {
    var sum = summaryFor(D.getState(), person);
    var drafts = readDraftsRaw();
    var savedText = sum ? sum.text : '';
    if (hasOwn(drafts.summaryEdit, person) && drafts.summaryEdit[person] !== savedText) {
      _sumEditingText = drafts.summaryEdit[person];
      _sumRestoredHint = true;
    } else {
      _sumEditingText = savedText;
      _sumRestoredHint = false;
    }
    S.sumEditing = true;
    S.sumEditingFor = person;
    renderDrawerContent(false);
    focusInDrawer('#pd-sum-edit-text');
  }

  function saveManualSummary(person) {
    var se = queryInDrawer('#pd-sum-edit-text');
    var raw = se && typeof se.value === 'string' ? se.value : _sumEditingText;
    var text = String(raw || '').trim();
    if (!text) { toast('总结内容不能为空'); return; }
    var rows = currentSummaryRows(person);
    var fp = '';
    try { fp = C().personSummaryFingerprint(rows); } catch (_) { fp = ''; }
    var prev = summaryFor(D.getState(), person);
    var sampleCount = prev && prev.sampleCount != null ? prev.sampleCount : rows.length;
    var ok = commitPersonState(function (st) {
      st.personSummaries = setOwnKey(st.personSummaries, person, {
        text: text,
        updated_at: nowIso(),
        fingerprint: fp,
        manual: true,
        sampleCount: sampleCount
      });
    });
    if (ok) {
      removeSummaryDraft(person);
      S.sumEditing = false; S.sumEditingFor = null;
      _sumEditingText = ''; _sumRestoredHint = false;
      renderDrawerContent(false);
      D.renderSidebar();
      D.refreshList();
    } else {
      _sumEditingText = raw;
      writeSummaryDraft(person, raw);
    }
  }

  function submitComposerSave() {
    if (!_drawerPerson) return;
    syncComposerFromDom();
    var f = _composerForm || defaultComposerForm();
    var text = String(f.text || '').trim();
    if (!text) {
      setComposerErr('请输入记录内容');
      toast('请输入记录内容');
      return;
    }
    if (text.length > 20000) {
      text = text.slice(0, 20000);
      toast('内容过长，已截断至 20000 字');
    }
    var now = nowIso();
    var rawEntry = {
      id: genId(),
      person: _drawerPerson,
      kind: KINDS.indexOf(f.kind) >= 0 ? f.kind : 'note',
      text: text,
      occurred_at: toIsoTime(f.occurred_at, now),
      tags: parseTagsText(f.tagsText),
      related: (f.related || []).slice(0, 20)
    };
    var ok = saveNewPersonEntry(rawEntry);
    if (ok) {
      writeComposerBucket(_drawerPerson, null);
      var keepKind = rawEntry.kind;
      _composerForm = defaultComposerForm(keepKind);
      _composerPerson = _drawerPerson;
      _skipComposerCapture = true;
      renderDrawerContent(false);
      D.refreshList();
      if (keepKind === 'dialogue' && (!_msgFilter.person || _msgFilter.person === _drawerPerson)) {
        toast('已同步到消息库');
      }
    }
  }

  function submitEntryEdit(id) {
    var entry = findEntryById(id);
    if (!entry) { toast('记录不存在或已被删除'); return; }
    var ef = _entryEditForm || {};
    var textEl = queryInDrawer('#pd-entry-edit-text');
    var kindEl = queryInDrawer('#pd-entry-edit-kind');
    var timeEl = queryInDrawer('#pd-entry-edit-time');
    var tagsEl = queryInDrawer('#pd-entry-edit-tags');
    var text = String((textEl ? textEl.value : ef.text) || '').trim();
    if (!text) { toast('记录内容不能为空'); return; }
    if (text.length > 20000) { text = text.slice(0, 20000); toast('内容过长，已截断至 20000 字'); }
    var kind = kindEl ? kindEl.value : (ef.kind || entry.kind);
    if (KINDS.indexOf(kind) < 0) kind = entry.kind;
    var timeVal = timeEl ? timeEl.value : ef.time;
    var tagsVal = tagsEl ? tagsEl.value : ef.tags;
    if (tagsVal === undefined) tagsVal = (entry.tags || []).join(' ');
    var patch = {
      kind: kind,
      text: text,
      occurred_at: toIsoTime(timeVal, entry.occurred_at),
      tags: Array.isArray(tagsVal) ? tagsVal : parseTagsText(tagsVal)
    };
    var wasDialogue = entry.kind === 'dialogue';
    var ok = editPersonEntryWithTags(id, patch);
    if (ok) {
      _entryEditingId = null; _entryEditForm = null;
      renderDrawerContent(false);
      D.refreshList();
      if (wasDialogue && kind !== 'dialogue') toast('已保存，该记录已转为非对话类型，不再显示在消息库');
    }
  }

  function onDrawerClick(e) {
    var target = e && e.target;
    var root = getDrawerEl();
    if (!target || !root) return;
    var cfg = findUp(target, isCfgBtn, root);
    if (cfg) {
      if (e && e.preventDefault) e.preventDefault();
      openLlmConfig(cfg);
      return;
    }
    var kindBtn = findUp(target, function (el) {
      return (el.dataset && el.dataset.composerKind !== undefined) || (typeof el.getAttribute === 'function' && el.getAttribute('data-composer-kind'));
    }, root);
    if (kindBtn) {
      var k = (kindBtn.dataset && kindBtn.dataset.composerKind !== undefined)
        ? kindBtn.dataset.composerKind : kindBtn.getAttribute('data-composer-kind');
      if (KINDS.indexOf(k) >= 0 && _composerForm) {
        _composerForm.kind = k;
        var btns = queryAllInDrawer('[data-composer-kind]');
        for (var i = 0; i < btns.length; i++) {
          var bk = (btns[i].dataset && btns[i].dataset.composerKind !== undefined) ? btns[i].dataset.composerKind : null;
          if (bk && btns[i].classList) btns[i].classList.toggle('active', bk === k);
        }
        scheduleComposerDraftSave();
      }
      return;
    }
    var actEl = findUp(target, function (el) { return getData(el, 'act') !== undefined; }, root);
    if (!actEl) return;
    var act = String(getData(actEl, 'act'));
    var id = getData(actEl, 'id');
    var person = _drawerPerson;

    switch (act) {
      case 'pd-close':
        closeDrawer();
        break;
      case 'pd-copy-alias':
        if (person) copyTextSafe('@' + person);
        break;
      case 'pd-clear-person':
        if (!person) break;
        Promise.resolve(D.uiConfirm('确定清空 @' + person + ' 的全部记录与 AI 总结？此操作不可恢复。', { okText: '清空', danger: true }))
          .then(function (ok) {
            if (ok) { clearWholePerson(person); toast('已清空该人物记录'); }
          }).catch(function () {});
        break;
      case 'sum-gen':
        generatePersonSummary(person);
        break;
      case 'sum-edit':
        if (person) openSumEditorFor(person);
        break;
      case 'sum-edit-save':
        if (person) saveManualSummary(person);
        break;
      case 'sum-edit-cancel':
        removeSummaryDraft(person);
        S.sumEditing = false; S.sumEditingFor = null;
        _sumEditingText = ''; _sumRestoredHint = false;
        renderDrawerContent(false);
        break;
      case 'sum-clear':
        if (!person) break;
        Promise.resolve(D.uiConfirm('确定清空该人物的 AI 总结？', { okText: '清空', danger: true }))
          .then(function (ok) { if (ok) clearPersonSummary(person); })
          .catch(function () {});
        break;
      case 'sum-pend-adopt': {
        if (!person || !hasOwn(S.pendingSummary, person)) break;
        var item = S.pendingSummary[person];
        var rowsNow = currentSummaryRows(person);
        var fpNow = '';
        try { fpNow = C().personSummaryFingerprint(rowsNow); } catch (_) { fpNow = ''; }
        var pendText = item.text, pendUsed = item.usedCount;
        var okAdopt = commitPersonState(function (st) {
          st.personSummaries = setOwnKey(st.personSummaries, person, {
            text: pendText,
            updated_at: nowIso(),
            fingerprint: fpNow,
            manual: false,
            sampleCount: pendUsed
          });
        });
        if (okAdopt) {
          delete S.pendingSummary[person];
          renderDrawerContent(false);
        }
        break;
      }
      case 'sum-pend-copy':
        if (person && hasOwn(S.pendingSummary, person)) copyTextSafe(S.pendingSummary[person].text);
        break;
      case 'sum-pend-discard':
        if (person && hasOwn(S.pendingSummary, person)) {
          delete S.pendingSummary[person];
          renderDrawerContent(false);
        }
        break;
      case 'composer-save':
        submitComposerSave();
        break;
      case 'composer-clear':
        _composerForm = defaultComposerForm(_composerForm ? _composerForm.kind : undefined);
        _composerPerson = person;
        _skipComposerCapture = true;
        writeComposerBucket(person, null);
        renderDrawerContent(false);
        break;
      case 'rel-pick': {
        var rid = String(getData(actEl, 'relId') || '');
        if (!rid || !_composerForm) break;
        var exists = (_composerForm.related || []).some(function (r) { return String(r.id) === rid; });
        if (!exists && _composerForm.related.length < 20) {
          var title = hasOwn(_relSearchResults, rid) ? _relSearchResults[rid] : rid;
          var taskObj = null;
          try { taskObj = D.getTask(rid); } catch (_) {}
          if (taskObj && taskObj.title && title === rid) title = taskObj.title;
          _composerForm.related = _composerForm.related.concat([{ id: rid, title: String(title || rid) }]);
        }
        _composerForm._relQuery = '';
        scheduleComposerDraftSave();
        renderDrawerContent(false);
        break;
      }
      case 'rel-remove': {
        var rmId = String(getData(actEl, 'relId') || '');
        if (_composerForm) {
          _composerForm.related = (_composerForm.related || []).filter(function (r) { return String(r.id) !== rmId; });
          scheduleComposerDraftSave();
          renderDrawerContent(false);
        }
        break;
      }
      case 'entry-edit': {
        var en = findEntryById(String(id || ''));
        if (!en) break;
        syncComposerFromDom();
        _entryEditingId = en.id;
        _entryEditForm = {
          text: en.text,
          kind: en.kind,
          time: toLocalInputValue(en.occurred_at),
          tags: (en.tags || []).join(' ')
        };
        renderDrawerContent(false);
        focusInDrawer('#pd-entry-edit-text');
        break;
      }
      case 'entry-edit-cancel':
        _entryEditingId = null; _entryEditForm = null;
        renderDrawerContent(false);
        break;
      case 'entry-edit-save':
        submitEntryEdit(String(id || _entryEditingId || ''));
        break;
      case 'entry-del':
        if (!id) break;
        Promise.resolve(D.uiConfirm('确定删除这条记录？', { okText: '删除', danger: true }))
          .then(function (ok) {
            if (!ok) return;
            if (removePersonEntryByIdSafe(String(id))) {
              if (_entryEditingId === String(id)) { _entryEditingId = null; _entryEditForm = null; }
              renderDrawerContent(false);
              D.refreshList();
            }
          }).catch(function () {});
        break;
      case 'pd-tag-del': {
        var tagToDel = String(getData(actEl, 'tag') || '');
        var entryT = findEntryById(String(id || ''));
        if (entryT && tagToDel) {
          var nextTags = (entryT.tags || []).filter(function (t) { return t !== tagToDel; });
          if (editPersonEntryWithTags(entryT.id, { tags: nextTags })) renderDrawerContent(false);
        }
        break;
      }
      case 'open-rel': {
        var relId = String(getData(actEl, 'relId') || '');
        if (relId) {
          closeDrawer({ keepFilter: true });
          D.openNodeDetailById(relId);
        }
        break;
      }
      case 'bring-draft': {
        var be = findEntryById(String(id || ''));
        if (be) {
          bringIntoDraft(be.text, be.person);
          closeDrawer({ keepFilter: true });
        }
        break;
      }
      default:
        break;
    }
  }

  function onDrawerInput(e) {
    var t = e && e.target;
    if (!t) return;
    var id = elId(t);
    if (id === 'pd-composer-text' || id === 'pd-composer-tags' || id === 'pd-composer-time') {
      syncComposerFromDom();
      if (id === 'pd-composer-text') setComposerErr('');
      scheduleComposerDraftSave();
      return;
    }
    if (id === 'pd-rel-search') {
      if (_composerForm) {
        _composerForm._relQuery = t.value || '';
        var resBox = queryInDrawer('#pd-rel-results');
        if (resBox) resBox.innerHTML = renderRelSearchHtml(_composerForm);
      }
      return;
    }
    if (id === 'pd-sum-edit-text') {
      _sumEditingText = typeof t.value === 'string' ? t.value : '';
      if (_sumDraftTimer) clearTimeout(_sumDraftTimer);
      var personForTimer = S.sumEditingFor;
      _sumDraftTimer = setTimeout(function () {
        _sumDraftTimer = null;
        if (personForTimer) writeSummaryDraft(personForTimer, _sumEditingText);
      }, 300);
      return;
    }
    var field = getData(t, 'editField');
    if (!field) {
      if (id === 'pd-entry-edit-text') field = 'text';
      else if (id === 'pd-entry-edit-kind') field = 'kind';
      else if (id === 'pd-entry-edit-time') field = 'time';
      else if (id === 'pd-entry-edit-tags') field = 'tags';
    }
    if (field && _entryEditingId) {
      if (!_entryEditForm) _entryEditForm = {};
      _entryEditForm[field] = t.value;
    }
  }

  function onDrawerChange(e) {
    var t = e && e.target;
    if (!t) return;
    var isDim = (t.dataset && t.dataset.tagDim !== undefined) || getData(t, 'tagDim') !== undefined ||
      (typeof t.getAttribute === 'function' && t.getAttribute('data-tag-dim') !== null);
    if (isDim) {
      var tag = String(getData(t, 'tag') || '');
      var dim = String(t.value || '');
      if (tag && DIMS.indexOf(dim) >= 0) {
        var ok = commitPersonState(function (st) {
          st.msgTagGroups = C().setTagGroup(st.msgTagGroups, tag, dim);
        });
        if (ok) D.refreshList();
      }
      return;
    }
    var field = getData(t, 'editField');
    if (field === 'kind' && _entryEditForm) _entryEditForm.kind = t.value;
  }

  // ---------------- Esc 统一捕获（仅 app.js 调用，返回 boolean） ----------------
  function consumeEsc(e) {
    if (e) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
    }
    return true;
  }

  function handleEscapeCapture(e) {
    e = e || {};
    // 1. 输入法组合态
    if (e.isComposing || e.keyCode === 229) return false;
    // 2. uiConfirm 确认框打开
    var confirmOv = document.getElementById('confirm-ov');
    if (confirmOv && hasCls(confirmOv, 'show')) return false;
    // 3. 备份弹窗打开（#backup-ov 实际以 .show 控制显隐且创建后常驻 DOM，需同时校验计算样式避免误拦）
    var backupOv = document.getElementById('backup-ov');
    if (backupOv && !hasCls(backupOv, 'hidden')) {
      var bkOpen = hasCls(backupOv, 'show');
      if (!bkOpen && typeof getComputedStyle === 'function') {
        try { bkOpen = getComputedStyle(backupOv).display !== 'none'; } catch (_) { bkOpen = false; }
      }
      if (bkOpen) return false;
    }
    // 4. 详情状态菜单打开（让位 detail.js）
    var statusMenu = null;
    try { if (typeof document.querySelector === 'function') statusMenu = document.querySelector('.d-status-menu.open'); } catch (_) { statusMenu = null; }
    if (!statusMenu) {
      var smById = document.getElementById('d-status-menu');
      if (smById && hasCls(smById, 'open')) statusMenu = smById;
    }
    if (statusMenu) return false;
    // 5. 右键菜单可见 → 只关菜单并消费（优先于导入弹窗/llm-pop/抽屉）
    var ctxMenu = document.getElementById('ctx-menu');
    if (ctxMenu && !hasCls(ctxMenu, 'hidden')) {
      try { D.closeCtxMenu(); } catch (_) {}
      if (!hasCls(ctxMenu, 'hidden')) ctxMenu.classList.add('hidden');
      return consumeEsc(e);
    }
    // 6. 粘贴导入聊天记录弹窗打开 → 只关导入弹窗并消费（不波及底层抽屉）
    if (isImportModalOpen()) {
      closeImportModal();
      return consumeEsc(e);
    }
    // 7. llm-pop 可见
    var llmPop = document.getElementById('llm-pop');
    if (llmPop && !hasCls(llmPop, 'hidden')) return false;
    // 8. 抽屉未开
    if (!isDrawerOpen()) {
      if (_draftCandEditingIdx >= 0) {
        saveDraftCandidateEdit(_draftCandEditingIdx);
        renderDraftResult();
        return consumeEsc(e);
      }
      return false;
    }
    // 8. 抽屉内记录编辑或总结手改中 → 只退编辑保留草稿
    if (_entryEditingId || S.sumEditing) {
      if (S.sumEditing) {
        var se = queryInDrawer('#pd-sum-edit-text');
        var txt = se && typeof se.value === 'string' ? se.value : _sumEditingText;
        if (S.sumEditingFor) writeSummaryDraft(S.sumEditingFor, txt);
      }
      _entryEditingId = null; _entryEditForm = null;
      S.sumEditing = false; S.sumEditingFor = null;
      if (_sumDraftTimer) { clearTimeout(_sumDraftTimer); _sumDraftTimer = null; }
      renderDrawerContent(false);
      return consumeEsc(e);
    }
    // 9. 抽屉开着且无内层编辑 → 关闭抽屉
    closeDrawer();
    return consumeEsc(e);
  }

  function openPersonFromToken(token) {
    var core = C();
    var k = typeof core.normalizePersonKey === 'function' ? core.normalizePersonKey(token) : (typeof token === 'string' ? token.trim() : null);
    if (!k) {
      toast(typeof core.personKeyError === 'function' ? (core.personKeyError(token) || '无效的人物名称') : '无效的人物名称');
      return false;
    }
    try { if (isDrawerOpen()) closeDrawer({ fromViewChange: true }); } catch (_) {}
    if (typeof document !== 'undefined') {
      try { var pops = document.querySelectorAll('.eg-pop'); for (var pi = 0; pi < pops.length; pi++) pops[pi].classList.add('hidden'); } catch (_) {}
    }
    var navBtn = (typeof document !== 'undefined' && document.querySelector) ? document.querySelector('.nav-item[data-view="messages"]') : null;
    if (D.getView() !== 'messages') {
      if (navBtn) { try { navBtn.click(); } catch (_) {} }
      if (D.getView() !== 'messages') {
        try { D.setView('messages'); D.renderSidebar(); D.refreshList(); } catch (_) {}
      }
    } else {
      try { D.refreshList(); } catch (_) {}
    }
    var tl0 = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('task-list') : null;
    if (tl0 && !queryInBox(tl0, '.comms-wrap')) { try { renderMessagesInto(tl0); } catch (_) {} }
    selectConversationToken(k);
    return true;
  }

  // ---------------- 通讯记录视图（人物左栏 + 双栏气泡流） ----------------
  var _msgSkeletonDirty = true;

  function safeNodeTitles() {
    try { var m = D.buildNodeTitleMap(); return m || null; } catch (_) { return null; }
  }
  function msgTagGroupsPlain() { return tagGroupsSafe(); }

  function defaultSelfSource() {
    var st = D.getState();
    var ps = st && st.settings && typeof st.settings === 'object' ? st.settings.personSelf : null;
    if (ps && typeof ps === 'object' && (ps.name || ps.id)) return { name: String(ps.name || ''), id: String(ps.id || '') };
    if (typeof C().defaultPersonSelf === 'function') {
      try { return C().defaultPersonSelf(); } catch (_) {}
    }
    return { name: '罗逸超', id: '00949281' };
  }
  function selfProfileSafe(override) {
    var raw = override !== undefined ? override : defaultSelfSource();
    if (typeof C().normalizeSelfProfile === 'function') {
      try { return C().normalizeSelfProfile(raw); } catch (_) {}
    }
    raw = raw && typeof raw === 'object' ? raw : {};
    return {
      name: String(raw.name == null ? '' : raw.name).trim().slice(0, 40),
      id: String(raw.id == null ? '' : raw.id).trim().slice(0, 32)
    };
  }
  function selfDisplayName() {
    var n = selfProfileSafe().name;
    return n || '';
  }
  function directionOfEntry(e) {
    if (typeof C().personDirection === 'function') {
      try { return C().personDirection(e); } catch (_) {}
    }
    return e && e.direction === 'me' ? 'me' : 'other';
  }
  function isSelfSpeakerSafe(item, selfP) {
    if (typeof C().isSelfSpeaker === 'function') {
      try { return !!C().isSelfSpeaker(item, selfP); } catch (_) {}
    }
    var s = typeof item === 'string' ? item : (item && item.speaker ? item.speaker : '');
    var sid = item && typeof item === 'object' && item.speakerId ? String(item.speakerId) : '';
    if (sid && selfP.id) return sid === selfP.id;
    return !!(s && selfP.name && s.trim() === selfP.name);
  }

  function runFilterMessages() {
    var opts = {
      person: _msgFilter.person || null,
      selectedTags: _msgFilter.selectedTags.slice(),
      tagGroups: msgTagGroupsPlain(),
      q: _msgFilter.q || '',
      order: _msgFilter.order === 'asc' ? 'asc' : 'desc',
      nodeTitles: safeNodeTitles()
    };
    try {
      var r = C().filterMessages(listAllEntries(), opts);
      if (r && typeof r === 'object') {
        var list = Array.isArray(r.list) ? r.list : [];
        if (_msgScope && _msgScope.type && _msgScope.type !== 'all' && typeof C().filterEntriesByCommScope === 'function') {
          list = C().filterEntriesByCommScope(list, _msgScope);
        }
        return { list: list, counts: r.counts, total: list.length, allDialogueTags: r.allDialogueTags };
      }
    } catch (_) {}
    return { list: [], counts: null, total: 0, allDialogueTags: [] };
  }

  function countOfTag(counts, tag) {
    if (!counts) return 0;
    try {
      if (typeof counts.get === 'function') return Number(counts.get(tag)) || 0;
      if (typeof counts === 'object' && hasOwn(counts, tag)) return Number(counts[tag]) || 0;
    } catch (_) {}
    return 0;
  }

  function dialoguePersons() {
    var seen = Object.create(null), out = [];
    listAllEntries().forEach(function (e) {
      if (e && e.kind === 'dialogue' && typeof e.person === 'string' && e.person && !hasOwn(seen, e.person)) {
        seen[e.person] = true; out.push(e.person);
      }
    });
    if (_msgFilter.person && !hasOwn(seen, _msgFilter.person)) out.push(_msgFilter.person);
    out.sort(function (a, b) { return a.localeCompare(b); });
    return out;
  }

  function allPersonTokens() {
    var seen = Object.create(null), out = [];
    function add(t) {
      if (typeof t !== 'string' || !t || hasOwn(seen, t)) return;
      seen[t] = true; out.push(t);
    }
    listAllEntries().forEach(function (e) { if (e && typeof e.person === 'string') add(e.person); });
    var ms = [];
    try { ms = D.getMentions() || []; } catch (_) { ms = []; }
    if (Array.isArray(ms)) ms.forEach(function (m) { if (m && typeof m.token === 'string') add(m.token); });
    if (_msgFilter.person) add(_msgFilter.person);
    out.sort(function (a, b) { return a.localeCompare(b); });
    return out;
  }

  function msgPersonOptionsHtml() {
    var opts = '<option value="">全部人物</option>';
    dialoguePersons().forEach(function (p) {
      opts += '<option value="' + escH(p) + '"' + (p === _msgFilter.person ? ' selected' : '') + '>' + escH(p) + '</option>';
    });
    return opts;
  }

  function tagsForDim(allTags, dim) {
    var arr = [];
    (Array.isArray(allTags) ? allTags : []).forEach(function (t) {
      if (typeof t === 'string' && tagDimOf(t) === dim) arr.push(t);
    });
    arr.sort(function (a, b) { return a.localeCompare(b); });
    return arr;
  }

  function tagButtonsHtml(tags, counts) {
    var sel = _msgFilter.selectedTags;
    return tags.map(function (t) {
      var on = sel.indexOf(t) >= 0;
      return '<button type="button" class="msg-tag-btn' + (on ? ' active' : '') + '" data-tag="' + escH(t) + '">' +
        escH(t) + ' <span class="msg-cnt">(' + countOfTag(counts, t) + ')</span></button>';
    }).join('');
  }

  function toolbarHtml() {
    var groups = '';
    for (var i = 0; i < DIMS.length; i++) {
      var d = DIMS[i];
      groups += '<div class="msg-tag-grp hidden" data-dim="' + d + '" style="display:none">' +
        '<span class="msg-tag-grp-title">' + DIM_LABELS[d] + '</span></div>';
    }
    return '<div class="msg-toolbar' + (_msgFilterOpen ? '' : ' hidden') + '" id="comms-filter-bar">' +
      '<div class="msg-toolbar-row">' +
      '<input type="search" id="msg-search" placeholder="搜索消息正文、标签、关联事项…" value="' + escH(_msgFilter.q) + '">' +
      '<select id="msg-person-filter">' + msgPersonOptionsHtml() + '</select>' +
      '<select id="msg-order" title="时间排序">' +
      '<option value="asc"' + (_msgFilter.order === 'asc' ? ' selected' : '') + '>正序（旧→新）</option>' +
      '<option value="desc"' + (_msgFilter.order === 'desc' ? ' selected' : '') + '>倒序（新→旧）</option>' +
      '</select>' +
      '<button type="button" class="msg-clear-btn" data-msg-act="clear-filter" title="清空人物、标签与搜索筛选，复位正序与每页 150 条">清除筛选</button>' +
      '<span id="msg-total-info" class="msg-total-info"></span>' +
      '</div>' +
      '<div class="msg-tag-groups">' + groups + '</div>' +
      '</div>';
  }

  function msgSkeletonHtml() {
    return '<div class="comms-wrap">' +
      '<aside class="comms-side">' +
      '<div class="comms-side-search"><input type="search" id="msg-person-q" placeholder="搜索人物…" autocomplete="off" value="' + escH(_commsPersonQ) + '"></div>' +
      '<div class="comms-side-browse">' +
      '<button type="button" class="comms-browse-btn" id="comms-browse-groups-btn" data-msg-act="open-global-groups" title="跨人物按标签或关联事项浏览对话">' +
      '<span class="cbb-icon">⊞</span><span class="cbb-text">按标签 / 事项浏览</span><span class="cbb-arrow">›</span></button>' +
      '</div>' +
      '<div class="comms-side-sec">' +
      '<span class="comms-side-title">人物</span><span id="comms-person-count" class="comms-side-count"></span>' +
      '<button type="button" class="pd-btn sm comms-side-import" data-msg-act="open-import" title="粘贴聊天记录批量导入">粘贴导入</button>' +
      '</div>' +
      '<div id="comms-person-list" class="comms-person-list"></div>' +
      '</aside>' +
      '<aside id="comms-sub-side" class="comms-sub-side"><div id="comms-overview" class="comms-overview"></div></aside>' +
      '<section class="comms-main">' +
      '<div id="comms-stream-pane" class="comms-stream-pane hidden">' +
      '<div id="comms-scope-bar" class="comms-scope-bar"></div>' +
      toolbarHtml() +
      '<div id="msg-list" class="msg-list comms-stream"></div>' +
      '</div>' +
      '<div id="comms-stream-empty" class="comms-stream-empty">' +
      '<div class="cse-box"><div class="cse-icon">▤</div><div class="cse-title">从中间列表选择一个分组</div><div class="cse-sub">点击「全部对话」、标签或关联事项后，这里显示对应对话块</div></div>' +
      '</div>' +
      '<div id="comms-draft-mount" class="comms-draft-mount"></div>' +
      '<button type="button" id="comms-fab-btn" class="comms-fab hidden" data-msg-act="toggle-fab" title="手动添加记录或 AI 起草消息"><span class="fab-plus">＋</span><span class="fab-label">记一条</span></button>' +
      '</section>' +
      '</div>';
  }

  function queryInBox(box, sel) {
    if (!box || typeof box.querySelector !== 'function') return null;
    try { return box.querySelector(sel); } catch (_) { return null; }
  }
  function queryAllInBox(box, sel) {
    if (!box || typeof box.querySelectorAll !== 'function') return [];
    try { return box.querySelectorAll(sel) || []; } catch (_) { return []; }
  }

  function captureMsgEditForm(box) {
    if (!_msgEditingId || !_msgEditForm) return;
    var map = [
      ['.msg-edit-text', 'text'],
      ['.msg-edit-kind', 'kind'],
      ['.msg-edit-time', 'time'],
      ['.msg-edit-tags', 'tags']
    ];
    for (var i = 0; i < map.length; i++) {
      var el = queryInBox(box, map[i][0]);
      if (el && typeof el.value === 'string') _msgEditForm[map[i][1]] = el.value;
    }
  }

  function renderMsgEditHtml(e) {
    var mf = _msgEditForm || {
      text: e.text,
      kind: e.kind,
      time: toLocalInputValue(e.occurred_at),
      tags: (e.tags || []).join(' ')
    };
    var opts = KINDS.map(function (k) {
      return '<option value="' + k + '"' + (mf.kind === k ? ' selected' : '') + '>' + KIND_LABELS[k] + '</option>';
    }).join('');
    return '<div class="msg-edit-area" data-edit-id="' + escH(e.id) + '">' +
      '<textarea class="msg-edit-text" data-mfield="text" data-mid="' + escH(e.id) + '" rows="4">' + escH(mf.text) + '</textarea>' +
      '<div class="msg-edit-row">' +
      '<select class="msg-edit-kind" data-mfield="kind" data-mid="' + escH(e.id) + '">' + opts + '</select>' +
      '<input type="datetime-local" class="msg-edit-time" data-mfield="time" data-mid="' + escH(e.id) + '" value="' + escH(mf.time) + '">' +
      '<input type="text" class="msg-edit-tags" data-mfield="tags" data-mid="' + escH(e.id) + '" placeholder="标签（逗号或空格分隔）" value="' + escH(mf.tags) + '">' +
      '</div>' +
      '<div class="msg-edit-rel-block"><div class="msg-edit-rel-lb">关联事项</div>' +
      '<div class="pd-rel-selected">' + cloneRelated(mf.related || e.related).map(function (r) {
        return '<span class="pd-rel-chip">' + escH(r.title || r.id) + '<button type="button" data-msg-act="edit-rel-rm" data-id="' + escH(e.id) + '" data-rel-id="' + escH(r.id) + '" title="移除关联">×</button></span>';
      }).join('') + '</div>' +
      '<input type="text" class="msg-edit-rel-inp" placeholder="输入事项关键词搜索关联（点结果加入）" value="' + escH(mf.relQuery || '') + '" autocomplete="off">' +
      '<div class="msg-edit-rel-results">' + renderTaskPickResultsHtml(mf.relQuery || '', cloneRelated(mf.related || e.related).map(function (r) { return r.id; }), 'edit-rel-add') + '</div>' +
      '</div>' +
      '<div class="msg-edit-acts">' +
      '<button type="button" class="pd-btn primary sm" data-msg-act="save-edit" data-id="' + escH(e.id) + '">保存</button>' +
      '<button type="button" class="pd-btn sm" data-msg-act="cancel-edit" data-id="' + escH(e.id) + '">取消</button>' +
      '</div></div>';
  }

  function localDayKey(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '').slice(0, 10);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function hhmmText(iso) {
    if (typeof C().hhmmOf === 'function') {
      try { return C().hhmmOf(iso); } catch (_) {}
    }
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '' : pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function shortSideTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function firstCharOf(s) {
    s = String(s || '');
    try { var arr = Array.from(s); if (arr.length) return arr[0]; } catch (_) {}
    return s.charAt(0) || '?';
  }
  function cutPreview(s, n) {
    s = String(s || '').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
    var chars = Array.from ? Array.from(s) : s.split('');
    return chars.length > n ? chars.slice(0, n).join('') + '…' : s;
  }
  function cleanDialoguePreviewText(raw, entry) {
    try {
      if (entry && typeof isChatBlockEntry === 'function' && isChatBlockEntry(entry) && typeof parseChatBlockMessages === 'function') {
        var ms = parseChatBlockMessages(entry.text) || [];
        for (var k = 0; k < ms.length; k++) {
          var body = ms[k] && ms[k].text ? String(ms[k].text).replace(/\s+/g, ' ').trim() : '';
          if (body) return body;
        }
      }
    } catch (_) {}
    var lines = String(raw || '').split(/\r?\n/);
    var kept = [];
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i].trim();
      if (!ln) continue;
      if (/^\S{1,24}(?:\s+[0-9A-Za-z_-]{2,24})?\s+\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?\s*$/.test(ln)) continue;
      kept.push(ln);
    }
    return kept.join(' ');
  }

  function buildCommsPersonRows() {
    var map = Object.create(null);
    function ensure(name) {
      if (!hasOwn(map, name)) {
        map[name] = { name: name, entryCount: 0, dlgCount: 0, mentionCount: 0, lastTs: 0, lastDlgText: '', lastDlgTs: -1 };
      }
      return map[name];
    }
    listAllEntries().forEach(function (e) {
      if (!e || typeof e.person !== 'string' || !e.person) return;
      var r = ensure(e.person);
      r.entryCount++;
      var ts = Date.parse(e.occurred_at || e.recorded_at || '') || 0;
      if (ts > r.lastTs) r.lastTs = ts;
      if (e.kind === 'dialogue') {
        r.dlgCount++;
        if (ts >= r.lastDlgTs) {
          r.lastDlgTs = ts;
          r.lastDlgText = cleanDialoguePreviewText(e.text, e);
        }
      }
    });
    var mentions = [];
    try { mentions = D.getMentions() || []; } catch (_) { mentions = []; }
    if (Array.isArray(mentions)) {
      mentions.forEach(function (m) {
        if (!m || typeof m.token !== 'string' || !m.token) return;
        var r = ensure(m.token);
        r.mentionCount = Number(m.count) || 0;
        var ts = typeof m.lastAt === 'number' ? m.lastAt : (Date.parse(m.lastAt) || 0);
        if (ts > r.lastTs) r.lastTs = ts;
      });
    }
    if (_msgFilter.person && !hasOwn(map, _msgFilter.person)) ensure(_msgFilter.person);

    var withRecords = [], mentionOnly = [];
    Object.keys(map).forEach(function (k) {
      if (map[k].entryCount > 0) withRecords.push(map[k]); else mentionOnly.push(map[k]);
    });
    withRecords.sort(function (a, b) { return (b.lastTs - a.lastTs) || a.name.localeCompare(b.name); });
    mentionOnly.sort(function (a, b) { return (b.mentionCount - a.mentionCount) || a.name.localeCompare(b.name); });
    var all = withRecords.concat(mentionOnly);
    for (var i = 0; i < all.length; i++) {
      var r = all[i];
      if (r.dlgCount > 0 && r.lastDlgText) r.preview = cutPreview(r.lastDlgText, 26) || '（空消息）';
      else if (r.mentionCount > 0) r.preview = '提及 ' + r.mentionCount + ' 处 · 暂无对话';
      else r.preview = '暂无对话';
      r.badge = r.dlgCount > 0 ? String(r.dlgCount) : (r.mentionCount > 0 ? String(r.mentionCount) : '');
    }
    return all;
  }

  function renderCommsPersonList(box) {
    box = box || _lastBoxEl;
    if (!box) return;
    var allRows = buildCommsPersonRows();
    var q = String(_commsPersonQ || '').trim().toLowerCase();
    var rows = q ? allRows.filter(function (r) {
      return r.name.toLowerCase().indexOf(q) >= 0 || String(r.preview || '').toLowerCase().indexOf(q) >= 0;
    }) : allRows;

    var allTs = 0, allDlgCount = 0;
    listAllEntries().forEach(function (e) {
      if (!e || e.kind !== 'dialogue') return;
      allDlgCount++;
      var ts = Date.parse(e.occurred_at || '') || 0;
      if (ts > allTs) allTs = ts;
    });

    function itemHtml(key, label, preview, timeStr, badge, extraCls, avatarText, avCls) {
      var active = _msgViewMode !== 'groups' && _msgFilter.person === key;
      return '<button type="button" class="comms-person-item ' + extraCls + (active ? ' active' : '') + '" data-comms-person="' + escH(key) + '">' +
        '<span class="comms-avatar ' + avCls + '">' + escH(avatarText) + '</span>' +
        '<span class="comms-p-body">' +
        '<span class="comms-p-top"><span class="comms-p-name">' + escH(label) + '</span><span class="comms-p-time">' + escH(timeStr) + '</span></span>' +
        '<span class="comms-p-bot"><span class="comms-p-preview">' + escH(preview) + '</span><span class="comms-p-badge">' + escH(badge) + '</span></span>' +
        '</span></button>';
    }

    var html = itemHtml('', '全部对话', '汇总所有人物的往来消息', shortSideTime(allTs), allDlgCount ? String(allDlgCount) : '', 'comms-all-item', '💬', 'comms-av-all');
    html += rows.map(function (r, idx) {
      var hue = 0;
      try { hue = parseInt(hashOfText(r.name).slice(0, 8), 16) % 8; } catch (_) { hue = idx % 8; }
      if (!isFinite(hue) || hue < 0) hue = 0;
      return itemHtml(r.name, r.name, r.preview, shortSideTime(r.lastTs), r.badge, '', firstCharOf(r.name), 'comms-av-' + hue);
    }).join('');

    var pl = queryInBox(box, '#comms-person-list');
    if (pl) {
      var st = pl.scrollTop || 0;
      pl.innerHTML = html;
      try { pl.scrollTop = st; } catch (_) {}
    }
    var cntEl = queryInBox(box, '#comms-person-count');
    if (cntEl) cntEl.textContent = String(allRows.length);
    var brBtn = queryInBox(box, '#comms-browse-groups-btn');
    if (brBtn && brBtn.classList) brBtn.classList.toggle('active', _msgViewMode === 'groups');
  }

  function refreshCommsHead(box, filteredCount) {
    box = box || _lastBoxEl;
    if (!box) return;
    var tbBtn = queryInBox(box, '.csb-filter-toggle');
    if (tbBtn && tbBtn.classList) tbBtn.classList.toggle('active', _msgFilterOpen);
    var fbar = queryInBox(box, '#comms-filter-bar');
    if (fbar && fbar.classList) fbar.classList.toggle('hidden', !_msgFilterOpen || _msgViewMode !== 'stream');
    syncDraftBarVisibilityOnly();
  }

  function sliceShown(allList) {
    var limit = _msgFilter.limit;
    if (_msgFilter.order === 'asc') {
      var startIdx = Math.max(0, allList.length - limit);
      return { shown: allList.slice(startIdx), remaining: startIdx };
    }
    return { shown: allList.slice(0, limit), remaining: Math.max(0, allList.length - shownLen(allList, limit)) };
  }
  function shownLen(allList, limit) { return Math.min(allList.length, limit); }

  // ---------------- v6 整块聊天记录（合并存储 + 块列表 + 展开左右气泡） ----------------
  var _chatBlockCache = new Map();

  function parseChatBlockMessages(text) {
    if (typeof text !== 'string' || text.indexOf('\n') < 0 || text.length > 20000) return null;
    if (_chatBlockCache.has(text)) return _chatBlockCache.get(text);
    var msgs = null;
    try {
      if (typeof C().parseChatTranscript === 'function') {
        var p = C().parseChatTranscript(text);
        if (p && Array.isArray(p.messages) && p.messages.length >= 1 && !(Number(p.unparsedCount) > 0)) msgs = p.messages;
      }
    } catch (_) { msgs = null; }
    if (_chatBlockCache.size > 300) _chatBlockCache.clear();
    _chatBlockCache.set(text, msgs);
    return msgs;
  }

  function isChatBlockEntry(e) {
    if (!e || e.kind !== 'dialogue' || typeof e.text !== 'string') return false;
    return parseChatBlockMessages(e.text) !== null;
  }

  function buildChatBlockText(messages) {
    var lines = [];
    for (var i = 0; i < (messages || []).length; i++) {
      var m = messages[i];
      if (!m) continue;
      var body = String(m.text || '').trim();
      if (!body) continue;
      var head = String(m.speaker || '').trim();
      if (m.speakerId) head += ' ' + String(m.speakerId).trim();
      head += ' ' + String(m.displayTime || formatTime(m.occurred_at) || '').trim();
      var chunk = head + '\n' + body;
      var nextLen = lines.length ? 1 + chunk.length : chunk.length;
      var curLen = lines.reduce(function (acc, x) { return acc + x.length + 1; }, 0);
      if (curLen + nextLen > 20000) break;
      lines.push(chunk);
    }
    return lines.join('\n');
  }

  function briefInlineText(t) {
    var s = String(t || '').replace(/\s+/g, ' ').trim();
    return s.length > 48 ? s.slice(0, 48) + '…' : s;
  }

  function entryPreviewText(e) {
    var msgs = e && isChatBlockEntry(e) ? parseChatBlockMessages(e.text) : null;
    if (msgs && msgs.length) {
      var sp = msgs[0].speaker ? String(msgs[0].speaker) + '：' : '';
      return sp + briefInlineText(msgs[0].text);
    }
    return briefInlineText(e && e.text);
  }

  function blockTimeRangeText(msgs) {
    if (!msgs || !msgs.length) return '';
    var f = msgs[0], l = msgs[msgs.length - 1];
    var fd = localDayKey(f.occurred_at), ld = localDayKey(l.occurred_at);
    var ft = hhmmText(f.occurred_at) || String(f.displayTime || '').slice(11, 16);
    var lt = hhmmText(l.occurred_at) || String(l.displayTime || '').slice(11, 16);
    if (fd === ld) return fd + ' ' + ft + (ft !== lt ? ' ~ ' + lt : '');
    return fd + ' ' + ft + ' ~ ' + ld + ' ' + lt;
  }

  function blockLineIsSelf(m) {
    var st = D.getState() || {};
    var sp = selfProfileSafe((st.settings && st.settings.personSelf) || {});
    return isSelfSpeakerSafe(m, sp);
  }

  function renderMsgMetaBitsHtml(e, selTags) {
    var tags = (Array.isArray(e.tags) ? e.tags : []).map(function (t) {
      var on = selTags.indexOf(t) >= 0;
      return '<button type="button" class="msg-chip' + (on ? ' active' : '') + '" data-msg-tag="' + escH(t) + '">' + escH(t) + '</button>';
    }).join('');
    var rels = (Array.isArray(e.related) ? e.related : []).map(function (r) {
      return '<button type="button" class="msg-rel" data-msg-rel="' + escH(r.id) + '">' + escH(r.title || r.id) + '</button>';
    }).join('');
    var subHtml = (tags || rels)
      ? '<div class="comms-under">' + (tags ? '<div class="msg-chips">' + tags + '</div>' : '') + (rels ? '<div class="msg-rels">' + rels + '</div>' : '') + '</div>'
      : '';
    var metaActsHtml = '<div class="comms-meta-acts">' +
      '<button type="button" data-msg-act="quick-tag" data-id="' + escH(e.id) + '">+ 标签</button>' +
      '<button type="button" data-msg-act="quick-rel" data-id="' + escH(e.id) + '">+ 关联事项</button>' +
      '</div>';
    return subHtml + metaActsHtml + renderQuickMetaHtml(e);
  }

  function renderMsgActsTailHtml(e) {
    return '<div class="msg-card-acts">' +
      '<button type="button" data-msg-act="edit" data-id="' + escH(e.id) + '">' + (_msgEditingId === e.id ? '收起编辑' : '编辑') + '</button>' +
      '<button type="button" data-msg-act="del" data-id="' + escH(e.id) + '">删除</button>' +
      '</div>' +
      (_msgEditingId === e.id ? renderMsgEditHtml(e) : '');
  }

  function renderChatBlockCardHtml(e, msgs, selTags, daySepHtml) {
    var expanded = !!_expandedBlocks[e.id];
    var countLabel = '共 ' + msgs.length + ' 句';
    var previewLine = (msgs[0].speaker ? String(msgs[0].speaker) + '：' : '') + briefInlineText(msgs[0].text);
    var bodyHtml = '';
    if (expanded) {
      var linesHtml = msgs.map(function (m) {
        var me = blockLineIsSelf(m);
        var tm = hhmmText(m.occurred_at) || String(m.displayTime || '').slice(11, 16);
        return '<div class="cb-line ' + (me ? 'cb-line-me' : 'cb-line-other') + '">' +
          '<div class="cb-line-meta">' + escH(me ? '我' : (m.speaker || e.person || '对方')) + ' · ' + escH(tm) + '</div>' +
          '<div class="cb-bubble ' + (me ? 'cb-me' : 'cb-other') + '">' + escH(m.text) + '</div>' +
          '</div>';
      }).join('');
      bodyHtml = '<div class="cb-bubbles">' + linesHtml + '</div>';
    }
    var cardCls = 'msg-card comms-msg chat-block-row ' + (expanded ? 'cb-open' : 'cb-closed') + (_msgEditingId === e.id ? ' comms-editing' : '');
    return daySepHtml + '<article class="' + cardCls + '" data-id="' + escH(e.id) + '" data-occurred-at="' + escH(e.occurred_at) + '">' +
      '<div class="cb-top">' +
      '<button type="button" class="msg-person comms-sender" data-person="' + escH(e.person) + '" title="查看该人物对话分组">' + escH(e.person || '') + '</button>' +
      '<span class="cb-range">' + escH(blockTimeRangeText(msgs)) + '</span>' +
      '<span class="cb-count">' + escH(countLabel) + '</span>' +
      '<button type="button" class="pd-btn sm cb-toggle-btn" data-msg-act="toggle-block" data-id="' + escH(e.id) + '">' + (expanded ? '收起全文' : '展开全文') + '</button>' +
      '</div>' +
      '<div class="cb-meta-top">' + renderMsgMetaBitsHtml(e, selTags) + '</div>' +
      (expanded
        ? bodyHtml
        : '<div class="cb-preview-box"><span class="cb-preview-txt">' + escH(previewLine) + '</span></div>') +
      renderMsgActsTailHtml(e) +
      '</article>';
  }

  function renderMsgCardsHtml(shown, remaining, order) {
    var moreHtml = remaining > 0
      ? '<div class="msg-more-wrap"><button type="button" class="msg-more-btn" data-msg-act="more">加载更多（剩余 ' + remaining + ' 条）</button></div>'
      : '';
    if (!shown.length) {
      var noFilter = !_msgFilter.person && !_msgFilter.selectedTags.length && !String(_msgFilter.q || '').trim();
      if (noFilter) {
        return '<div class="empty-hint msg-empty">暂无往来对话记录。在下方手动添加往来消息，或点击上方『导入聊天记录』粘贴聊天记录。</div>' +
          '<div class="msg-empty-act"><button type="button" class="pd-btn primary" data-msg-act="new-dialogue">新建对话记录</button></div>';
      }
      return '<div class="empty-hint msg-empty">没有符合当前筛选条件的对话记录</div>';
    }
    var selTags = _msgFilter.selectedTags;
    var prevDay = '', prevWho = '';
    var cards = shown.map(function (e) {
      var day = localDayKey(e.occurred_at);
      var daySepHtml = day !== prevDay ? '<div class="comms-day-sep"><span>' + escH(day) + '</span></div>' : '';
      if (isChatBlockEntry(e)) {
        prevDay = day; prevWho = 'block';
        return renderChatBlockCardHtml(e, parseChatBlockMessages(e.text), selTags, daySepHtml);
      }
      var dir = directionOfEntry(e);
      var senderLabel = dir === 'me' ? '我' : (e.speaker ? String(e.speaker) : String(e.person || ''));
      var dayChanged = day !== prevDay;
      var seq = !dayChanged && prevWho !== '' && prevWho === (dir + '|' + senderLabel + '|' + (e.person || ''));
      prevDay = day; prevWho = dir + '|' + senderLabel + '|' + (e.person || '');
      var daySep = dayChanged ? '<div class="comms-day-sep"><span>' + escH(day) + '</span></div>' : '';
      var cardCls = 'msg-card comms-msg ' + (dir === 'me' ? 'comms-me' : 'comms-other') + (seq ? ' comms-seq' : '') + (_msgEditingId === e.id ? ' comms-editing' : '');
      return daySep + '<article class="' + cardCls + '" data-id="' + escH(e.id) + '" data-occurred-at="' + escH(e.occurred_at) + '">' +
        '<div class="comms-sender-row"><button type="button" class="msg-person comms-sender" data-person="' + escH(e.person) + '" title="查看与 ' + escH(e.person) + ' 的对话分组">' + escH(senderLabel) + '</button>' +
        (dir !== 'me' && !_msgFilter.person && e.speaker && e.person && e.speaker !== e.person ? '<span class="comms-to-hint">会话：' + escH(e.person) + '</span>' : '') +
        '</div>' +
        '<div class="comms-bubble"><div class="msg-text">' + escH(e.text) + '</div>' +
        '<div class="comms-bmeta"><span class="msg-time comms-btime">' + escH(hhmmText(e.occurred_at)) + '</span></div></div>' +
        renderMsgMetaBitsHtml(e, selTags) +
        renderMsgActsTailHtml(e) +
        '</article>';
    }).join('');
    return order === 'asc' ? (moreHtml + cards) : (cards + moreHtml);
  }

  // ---------------- v5 人物标签/事项总览与整组/单条标记 ----------------
  var NON_DIALOGUE_KINDS = ['event', 'feeling', 'note'];

  function scopeTitleText() {
    var sc = _msgScope || { type: 'all', value: '' };
    if (sc.type === 'tag') return '标签「' + sc.value + '」';
    if (sc.type === 'rel') return '事项「' + taskTitleOf(sc.value, '') + '」';
    if (sc.type === 'untagged') return '未打标签的对话';
    if (sc.type === 'unlinked') return '未关联事项的对话';
    return _msgFilter.person ? '全部对话' : '全部对话（全部人物）';
  }

  function openScopeStream(type, value) {
    var t = String(type || 'all');
    if (['tag', 'rel', 'untagged', 'unlinked', 'all'].indexOf(t) < 0) t = 'all';
    var _fromGlobalGroups = (_msgViewMode === 'groups');
    _streamBackMode = _fromGlobalGroups ? 'groups' : (_msgFilter.person ? 'overview' : 'none');
    _msgScope = { type: t, value: value != null ? String(value) : '' };
    _msgFilter.selectedTags = [];
    _msgFilter.q = '';
    _msgFilter.limit = 150;
    var s = queryInBox(_lastBoxEl, '#msg-search'); if (s) s.value = '';
    _groupEditor = null; _quickMeta = null;
    _expandedBlocks = Object.create(null);
    _msgViewMode = 'stream';
    refreshMsgListOnly(_lastBoxEl);
    if (_lastBoxEl) {
      var lb = queryInBox(_lastBoxEl, '#msg-list');
      if (lb) { try { lb.scrollTop = 0; } catch (_) {} }
    }
  }

  // v9 二级列表：全部对话 + 标签分组 + 关联事项分组，点击后右侧才显示对话块
  function listItemActive(type, val) {
    if (_msgViewMode !== 'stream') return false;
    var sc = _msgScope || { type: 'all', value: '' };
    if (type === 'all') return sc.type === 'all';
    if (type === 'tag' || type === 'rel') return sc.type === type && String(sc.value) === String(val);
    if (type === 'untagged' || type === 'unlinked') return sc.type === type;
    return false;
  }

  function renderSecondaryGroupsListHtml(data) {
    var d = data || {};
    var tags = Array.isArray(d.tags) ? d.tags : [];
    var rels = Array.isArray(d.related) ? d.related : [];
    var html = '<div class="comms-ov-fixed comms-sublist-top">' +
      '<button type="button" class="comms-ov-card com-ov-all' + (listItemActive('all') ? ' active' : '') + '" data-comms-open-scope="all" title="全部对话">' +
      '<span class="coc-main"><span class="coc-ico">▤</span><span class="coc-title">全部对话</span></span>' +
      '<span class="coc-side"><span class="coc-count">' + (d.totalDialogues || 0) + '</span><span class="coc-arrow">›</span></span></button>' +
      ((d.untaggedCount || 0) > 0
        ? '<button type="button" class="comms-ov-card com-ov-untagged' + (listItemActive('untagged') ? ' active' : '') + '" data-comms-open-scope="untagged" title="未打标签">' +
          '<span class="coc-main"><span class="coc-tag-name">未打标签</span></span>' +
          '<span class="coc-side"><span class="coc-count">' + d.untaggedCount + '</span><span class="coc-arrow">›</span></span></button>'
        : '') +
      ((d.unlinkedCount || 0) > 0
        ? '<button type="button" class="comms-ov-card com-ov-unlinked' + (listItemActive('unlinked') ? ' active' : '') + '" data-comms-open-scope="unlinked" title="未关联事项">' +
          '<span class="coc-main"><span class="coc-rel-title">未关联事项</span></span>' +
          '<span class="coc-side"><span class="coc-count">' + d.unlinkedCount + '</span><span class="coc-arrow">›</span></span></button>'
        : '') +
      '</div>';
    html += '<div class="comms-ov-group"><div class="cog-title">标签分组 <span class="pd-muted">' + tags.length + '</span></div>';
    if (tags.length) {
      html += '<div class="comms-ov-grid">' + tags.map(function (t) {
        var dimChip = (t.dim && t.dim !== 'general') ? '<span class="coc-dim">' + escH(DIM_LABELS[t.dim] || '通用') + '</span>' : '';
        return '<button type="button" class="comms-ov-card cvc-tag' + (listItemActive('tag', t.tag) ? ' active' : '') + '" data-comms-open-tag="' + escH(t.tag) + '">' +
          '<span class="coc-main"><span class="coc-tag-name" title="' + escH(t.tag) + '"># ' + escH(t.tag) + '</span>' + dimChip + '</span>' +
          '<span class="coc-side"><span class="coc-count">' + t.count + ' 条</span><span class="coc-arrow">›</span></span></button>';
      }).join('') + '</div>';
    } else {
      html += '<div class="cog-empty pd-muted">暂无标签分组。进入对话后点「+ 标签」添加标签，这里会自动出现分组。</div>';
    }
    html += '</div><div class="comms-ov-group"><div class="cog-title">关联事项分组 <span class="pd-muted">' + rels.length + '</span></div>';
    if (rels.length) {
      html += '<div class="comms-ov-grid">' + rels.map(function (r) {
        return '<button type="button" class="comms-ov-card cvc-rel' + (listItemActive('rel', r.id) ? ' active' : '') + '" data-comms-open-rel="' + escH(r.id) + '">' +
          '<span class="coc-main"><span class="coc-rel-title" title="' + escH(r.title) + '">' + escH(r.title) + '</span></span>' +
          '<span class="coc-side"><span class="coc-count">' + r.count + ' 条</span><span class="coc-arrow">›</span></span></button>';
      }).join('') + '</div>';
    } else {
      html += '<div class="cog-empty pd-muted">暂无关联事项分组。进入对话后点「+ 关联事项」关联事项，这里会自动出现分组。</div>';
    }
    html += '</div>';
    return html;
  }

  function renderCommsOverviewHtml(ov) {
    var person = _msgFilter.person;
    if (!person) return '';
    if (!ov) ov = buildOverviewData();
    var shortSum = shortSummaryFor(D.getState(), person);
    var isShortLoading = !!_shortSumLoading[person];
    var isShortEditing = _shortSumEditingFor === person;
    var shortSumBody = '';
    if (isShortEditing) {
      shortSumBody = '<input type="text" id="short-sum-input" class="cpc-sum-input" maxlength="20" value="' + escH(_shortSumInputText) + '" placeholder="20字以内" autocomplete="off">' +
        '<div class="cpc-sum-edit-acts">' +
        '<button type="button" class="pd-btn sm primary" data-msg-act="short-sum-save">保存</button>' +
        '<button type="button" class="pd-btn sm" data-msg-act="short-sum-cancel">取消</button></div>';
    } else if (shortSum && shortSum.text) {
      shortSumBody = '<div class="cpc-sum-text cpc-short-text">' + escH(shortSum.text) + '</div>' +
        '<div class="cpc-sum-meta pd-muted">' + (shortSum.short ? (shortSum.updatedAt ? '更新于 ' + escH(formatTime(shortSum.updatedAt)) : '') : '长总结摘录 · 可生成或修改') + '</div>';
    } else {
      shortSumBody = '<div class="cpc-sum-empty pd-muted">暂无 AI 人物总结，点「生成」自动提炼或点「修改」手写（20字以内）。</div>';
    }
    var dlgN = ov.totalDialogues, noteN = ov.otherEntryCount;
    var html = '<div class="comms-profile-card">' +
      '<div class="cpc-top">' +
      '<span class="cpc-avatar">' + escH(firstCharOf(person)) + '</span>' +
      '<div class="cpc-id"><div class="cpc-name">' + escH(person) + '</div>' +
      '<div class="cpc-stats">' + dlgN + ' 条对话 · ' + noteN + ' 条档案笔记/合作记录</div></div></div>' +
      '<div class="cpc-summary">' +
      '<div class="cpc-sum-bar"><span class="cpc-sum-lb">AI 人物总结</span><div class="cpc-sum-ops">' +
      (isShortEditing ? '' :
        '<button type="button" class="cpc-sum-btn" data-msg-act="short-sum-gen" title="AI 生成20字以内人物总结"' + (isShortLoading ? ' disabled' : '') + '>' + (isShortLoading ? '生成中…' : '生成') + '</button>' +
        '<button type="button" class="cpc-sum-btn" data-msg-act="short-sum-edit" title="手动修改人物总结（20字以内）"' + (isShortLoading ? ' disabled' : '') + '>修改</button>') +
      '</div></div>' +
      shortSumBody +
      '</div>' +
      '<div class="cpc-quick">' +
      '<div class="cpc-quick-head"><span class="cpc-quick-lb">快速记档案</span>' +
      '<div class="cpc-kind-seg">' + NON_DIALOGUE_KINDS.map(function (k) {
        return '<button type="button" class="cpc-kind-btn' + (_profileQuickKind === k ? ' active' : '') + '" data-quick-kind="' + k + '">' + escH(KIND_LABELS[k]) + '</button>';
      }).join('') + '</div></div>' +
      '<div class="cpc-quick-row">' +
      '<textarea id="profile-quick-text" rows="2" placeholder="记录 TA 的合作表现、沟通偏好、重要承诺或其他资料…（记入档案，不混入对话流）">' + escH(_profileQuickText) + '</textarea>' +
      '<button type="button" class="pd-btn primary cpc-save-btn" data-msg-act="quick-note-save">记入档案</button>' +
      '</div></div></div>';

    return html + '<div class="comms-secondary-list">' + renderSecondaryGroupsListHtml(ov) + '</div>';
  }

  function buildOverviewData() {
    var ov = null;
    try {
      if (typeof C().buildPersonOverview === 'function') {
        ov = C().buildPersonOverview(listAllEntries(), _msgFilter.person, {
          nodeTitles: safeNodeTitles(),
          tagGroups: tagGroupsSafe()
        });
      }
    } catch (_) {}
    if (!ov) return { totalDialogues: 0, otherEntryCount: 0, untaggedCount: 0, unlinkedCount: 0, latestPreview: '', tags: [], related: [] };
    try {
      var dlgs = listAllEntries().filter(function (e) { return e && e.kind === 'dialogue' && e.person === _msgFilter.person; });
      var byTime = dlgs.slice().sort(function (a, b) { return (Date.parse(a.occurred_at) || 0) - (Date.parse(b.occurred_at) || 0); });
      if (byTime.length) ov.latestPreview = entryPreviewText(byTime[byTime.length - 1]);
      (ov.tags || []).forEach(function (g) {
        if (!g) return;
        var m = byTime.filter(function (e) { return (e.tags || []).indexOf(g.tag) >= 0; });
        if (m.length) g.preview = entryPreviewText(m[m.length - 1]);
      });
      (ov.related || []).forEach(function (g) {
        if (!g) return;
        var m = byTime.filter(function (e) { return (e.related || []).some(function (r) { return r && String(r.id) === String(g.id); }); });
        if (m.length) g.preview = entryPreviewText(m[m.length - 1]);
      });
    } catch (_) {}
    return ov;
  }

  function buildGlobalGroupsData() {
    var tagMap = Object.create(null), relMap = Object.create(null);
    var totalDialogues = 0, untaggedCount = 0, unlinkedCount = 0;
    listAllEntries().forEach(function (e) {
      if (!e || e.kind !== 'dialogue') return;
      totalDialogues++;
      var tags = [];
      (Array.isArray(e.tags) ? e.tags : []).forEach(function (t) {
        if (t && tags.indexOf(String(t)) < 0) tags.push(String(t));
      });
      if (!tags.length) untaggedCount++;
      tags.forEach(function (t) {
        if (!tagMap[t]) tagMap[t] = { tag: t, dim: tagDimOf(t), count: 0 };
        tagMap[t].count++;
      });
      var seenR = Object.create(null), hasRel = false;
      (Array.isArray(e.related) ? e.related : []).forEach(function (r) {
        if (!r || !r.id) return;
        var rid = String(r.id);
        hasRel = true;
        if (hasOwn(seenR, rid)) return;
        seenR[rid] = true;
        if (!relMap[rid]) relMap[rid] = { id: rid, title: taskTitleOf(rid, r.title || rid), count: 0 };
        relMap[rid].count++;
      });
      if (!hasRel) unlinkedCount++;
    });
    var tags = Object.keys(tagMap).map(function (k) { return tagMap[k]; });
    tags.sort(function (a, b) { return b.count - a.count || String(a.tag).localeCompare(String(b.tag)); });
    var related = Object.keys(relMap).map(function (k) { return relMap[k]; });
    related.sort(function (a, b) { return b.count - a.count || String(a.title).localeCompare(String(b.title)); });
    return { totalDialogues: totalDialogues, untaggedCount: untaggedCount, unlinkedCount: unlinkedCount, tags: tags, related: related };
  }

  function renderGlobalGroupsHtml(g) {
    return '<div class="comms-global-groups comms-secondary-list" data-global-groups="1">' +
      '<div class="comms-groups-page-head">' +
      '<div class="cgh-title">按标签 / 事项浏览</div>' +
      '<div class="cgh-sub pd-muted">跨全部人物汇总 · 从下方二级列表选择一项查看对话</div></div>' +
      renderSecondaryGroupsListHtml(g) +
      '</div>';
  }

  function openGlobalGroups() {
    _msgFilter.person = '';
    _msgFilter.q = '';
    _msgFilter.selectedTags = [];
    _msgScope = { type: 'all', value: '' };
    _msgViewMode = 'groups';
    _streamBackMode = 'none';
    _groupEditor = null;
    _quickMeta = null;
    _expandedBlocks = Object.create(null);
    _draftOpen = false;
    var box = _lastBoxEl;
    var sInp = queryInBox(box, '#msg-search'); if (sInp) sInp.value = '';
    var pSel = queryInBox(box, '#msg-person-filter'); if (pSel) pSel.value = '';
    refreshMsgListOnly(box);
  }

  function renderCommsScopeBarHtml(groupCount) {
    var backLabel = '← 返回分组列表';
    var backBtn = _streamBackMode !== 'none' ? '<button type="button" class="pd-btn sm comms-back-btn" data-msg-act="back-overview">' + backLabel + '</button>' : '';
    var extraFilter = (_msgFilter.selectedTags.length || String(_msgFilter.q || '').trim()) ? '<span class="csb-extra">有筛选条件生效</span>' : '';
    var relOpenBtn = (_msgScope.type === 'rel' && _msgScope.value) ? '<button type="button" class="pd-btn sm" data-msg-act="open-scope-rel">查看事项详情</button>' : '';
    var bar = '<div class="csb-row">' + backBtn +
      '<div class="csb-title"><span class="csb-name">' + escH(scopeTitleText()) + '</span><span class="csb-cnt">本组 ' + groupCount + ' 条</span>' + extraFilter + '</div>' +
      '<div class="csb-acts">' +
      '<button type="button" class="pd-btn sm csb-filter-toggle' + (_msgFilterOpen ? ' active' : '') + '" data-msg-act="toggle-filter" title="展开搜索与筛选条件">搜索 / 筛选</button>' +
      relOpenBtn +
      '</div></div>';
    return bar;
  }

  function personTagSuggestions(person, excludeTags) {
    var seen = Object.create(null), out = [];
    var ex = Object.create(null);
    (excludeTags || []).forEach(function (t) { ex[t] = true; });
    listEntriesFor(person).forEach(function (e) {
      if (e && e.kind === 'dialogue' && Array.isArray(e.tags)) {
        e.tags.forEach(function (t) { if (t && !ex[t] && !seen[t]) { seen[t] = true; out.push(t); } });
      }
    });
    return out.slice(0, 8);
  }

  function renderQuickMetaHtml(e) {
    if (!_quickMeta || _quickMeta.id !== e.id) return '';
    if (_quickMeta.kind === 'tag') {
      var sugs = personTagSuggestions(e.person, e.tags);
      return '<div class="comms-quick-meta cqm-tag">' +
        (sugs.length ? '<div class="cqm-sugs"><span class="cqm-tip">常用标签：</span>' + sugs.map(function (t) {
          return '<button type="button" class="cqm-sug-btn" data-msg-act="quick-tag-sug" data-id="' + escH(e.id) + '" data-tag="' + escH(t) + '">+ ' + escH(t) + '</button>';
        }).join('') + '</div>' : '') +
        '<div class="cqm-row"><input type="text" id="quick-tag-text" placeholder="输入新标签（逗号或空格分隔）" value="' + escH(_quickMeta.tagText || '') + '" autocomplete="off">' +
        '<button type="button" class="pd-btn primary sm" data-msg-act="quick-tag-apply" data-id="' + escH(e.id) + '">添加标签</button>' +
        '<button type="button" class="pd-btn sm" data-msg-act="quick-cancel">取消</button></div></div>';
    }
    var exIds = cloneRelated(e.related).map(function (r) { return r.id; });
    return '<div class="comms-quick-meta cqm-rel">' +
      '<div class="cqm-tip">点击事项即关联到这条消息（再次打开可移除已关联项）：</div>' +
      (cloneRelated(e.related).length ? '<div class="pd-rel-selected">' + cloneRelated(e.related).map(function (r) {
        return '<span class="pd-rel-chip">' + escH(r.title || r.id) + '<button type="button" data-msg-act="quick-rel-rm" data-id="' + escH(e.id) + '" data-rel-id="' + escH(r.id) + '" title="取消关联">×</button></span>';
      }).join('') + '</div>' : '') +
      '<div class="cqm-row"><input type="text" id="quick-rel-query" placeholder="搜索事项名称…" value="' + escH(_quickMeta.relQuery || '') + '" autocomplete="off">' +
      '<button type="button" class="pd-btn sm" data-msg-act="quick-cancel">完成</button></div>' +
      '<div id="quick-rel-results" class="pd-rel-results">' + renderTaskPickResultsHtml(_quickMeta.relQuery || '', exIds, 'quick-rel-pick') + '</div></div>';
  }

  function applyMetaToIds(ids, meta, okMsgFn) {
    var list = Array.isArray(ids) ? ids.slice() : [];
    if (!list.length) { toast('本组没有可处理的消息'); return false; }
    if (typeof C().mergePersonEntriesMeta !== 'function') { toast('批量标记功能尚未就绪'); return false; }
    var changed = 0;
    var ok = commitPersonState(function (st) {
      var res = C().mergePersonEntriesMeta(st.personEntries, list, meta, nowIso());
      st.personEntries = res && Array.isArray(res.entries) ? res.entries : st.personEntries;
      changed = (res && res.updatedCount) || 0;
    });
    if (!ok) return false;
    toast(changed > 0 ? okMsgFn(changed) : '目标消息均已包含该标签或关联事项');
    refreshMsgListOnly(_lastBoxEl);
    return true;
  }

  function currentGroupIds() {
    return runFilterMessages().list.map(function (e) { return e.id; });
  }

  function handleExtraMsgAct(act, id, actEl, box) {
    var relId = String(getData(actEl, 'relId') || '');
    var tag = String(getData(actEl, 'tag') || '');
    if (act === 'toggle-block') {
      var tbId = id || String(getData(actEl, 'id') || '');
      if (tbId) { if (_expandedBlocks[tbId]) delete _expandedBlocks[tbId]; else _expandedBlocks[tbId] = true; refreshMsgListOnly(box); }
      return true;
    }
    if (act === 'back-overview') {
      if (_streamBackMode === 'groups') _msgViewMode = 'groups';
      else if (_msgFilter.person) _msgViewMode = 'overview';
      else _msgViewMode = 'groups';
      _groupEditor = null; _quickMeta = null;
      refreshMsgListOnly(box); return true;
    }
    if (act === 'open-global-groups') { openGlobalGroups(); return true; }
    if (act === 'toggle-fab') { toggleDraftFab(); return true; }
    if (act === 'quick-note-save') {
      var person = _msgFilter.person;
      if (!person) { toast('请先选择人物'); return true; }
      var ta = queryInBox(box, '#profile-quick-text');
      var text = String((ta && ta.value) || _profileQuickText || '').trim();
      if (!text) { toast('请先输入档案内容'); return true; }
      var kind = NON_DIALOGUE_KINDS.indexOf(_profileQuickKind) >= 0 ? _profileQuickKind : 'note';
      var now = nowIso();
      var okQ = saveNewPersonEntry({ id: genId(), person: person, kind: kind, text: text.slice(0, 20000), occurred_at: now, tags: [], related: [] });
      if (okQ) {
        _profileQuickText = '';
        refreshMsgListOnly(box);
        toast('已记入 ' + person + ' 的人物档案');
      }
      return true;
    }
    if (act === 'quick-tag') {
      if (_quickMeta && _quickMeta.id === id && _quickMeta.kind === 'tag') _quickMeta = null;
      else _quickMeta = { id: id, kind: 'tag', tagText: '', relQuery: '' };
      _groupEditor = null; refreshMsgListOnly(box); return true;
    }
    if (act === 'quick-rel') {
      if (_quickMeta && _quickMeta.id === id && _quickMeta.kind === 'rel') _quickMeta = null;
      else _quickMeta = { id: id, kind: 'rel', tagText: '', relQuery: '' };
      _groupEditor = null; refreshMsgListOnly(box); return true;
    }
    if (act === 'quick-cancel') { _quickMeta = null; refreshMsgListOnly(box); return true; }
    if (act === 'quick-tag-sug') {
      var eS = findEntryById(id);
      if (eS && tag) {
        var okS = editPersonEntryWithTags(id, { tags: (Array.isArray(eS.tags) ? eS.tags : []).concat([tag]) });
        if (okS) { _quickMeta = null; refreshMsgListOnly(box); toast('已添加标签「' + tag + '」'); }
      }
      return true;
    }
    if (act === 'quick-tag-apply') {
      var eA = findEntryById(id);
      var inA = queryInBox(box, '#quick-tag-text');
      var newTags = parseTagsText(inA && inA.value !== undefined ? inA.value : (_quickMeta && _quickMeta.tagText));
      if (!eA || !newTags.length) { toast('请输入至少一个标签'); return true; }
      var okA = editPersonEntryWithTags(id, { tags: (Array.isArray(eA.tags) ? eA.tags : []).concat(newTags) });
      if (okA) { _quickMeta = null; refreshMsgListOnly(box); toast('已添加标签'); }
      return true;
    }
    if (act === 'quick-rel-pick') {
      var qRelTargetId = id || (_quickMeta && _quickMeta.id) || '';
      var eR = findEntryById(qRelTargetId);
      if (eR && relId) {
        var curRel = cloneRelated(eR.related);
        var title = taskTitleOf(relId, '');
        var okR = editPersonEntryWithTags(eR.id, { related: curRel.concat([{ id: relId, title: title }]) });
        if (okR) { _quickMeta = null; refreshMsgListOnly(box); toast('已关联事项「' + title + '」'); }
      }
      return true;
    }
    if (act === 'quick-rel-rm') {
      var eM = findEntryById(id);
      if (eM && relId) {
        var nextRel = cloneRelated(eM.related).filter(function (r) { return r.id !== relId; });
        if (editPersonEntryWithTags(id, { related: nextRel })) { refreshMsgListOnly(box); toast('已移除事项关联'); }
      }
      return true;
    }
    if (act === 'group-tag-open' || act === 'group-rel-open') {
      _groupEditor = null;
      return true;
    }
    if (act === 'short-sum-gen') {
      if (_msgFilter.person) generateShortSummary(_msgFilter.person);
      return true;
    }
    if (act === 'short-sum-edit') {
      var spE = _msgFilter.person;
      if (!spE) return true;
      var curS = shortSummaryFor(D.getState(), spE);
      _shortSumEditingFor = spE;
      _shortSumInputText = curS ? curS.text : '';
      refreshMsgListOnly(box);
      var sInp = queryInBox(box, '#short-sum-input');
      if (sInp && sInp.focus) { try { sInp.focus(); if (sInp.select) sInp.select(); } catch (_) {} }
      return true;
    }
    if (act === 'short-sum-save') { saveShortSummaryManual(_msgFilter.person); return true; }
    if (act === 'short-sum-cancel') { _shortSumEditingFor = ''; _shortSumInputText = ''; refreshMsgListOnly(box); return true; }
    if (act === 'group-editor-cancel') { _groupEditor = null; refreshMsgListOnly(box); return true; }
    if (act === 'group-tag-apply') {
      var inG = queryInBox(box, '#group-tag-text');
      var gTags = parseTagsText(inG && inG.value !== undefined ? inG.value : (_groupEditor && _groupEditor.tagText));
      if (!gTags.length) { toast('请输入至少一个标签'); return true; }
      var n1 = applyMetaToIds(currentGroupIds(), { tags: gTags }, function (n) { return '已为 ' + n + ' 条消息添加标签'; });
      if (n1) _groupEditor = null;
      else if (_groupEditor) refreshMsgListOnly(box);
      refreshMsgListOnly(box);
      return true;
    }
    if (act === 'group-rel-pick') {
      if (!relId) return true;
      var rTitle = taskTitleOf(relId, '');
      var n2 = applyMetaToIds(currentGroupIds(), { related: [{ id: relId, title: rTitle }] }, function (n) { return '已为 ' + n + ' 条消息关联「' + rTitle + '」'; });
      _groupEditor = null;
      refreshMsgListOnly(box);
      return true;
    }
    if (act === 'open-scope-rel') {
      if (_msgScope.type === 'rel' && _msgScope.value) D.openNodeDetailById(_msgScope.value);
      return true;
    }
    if (act === 'edit-rel-add') {
      if (_msgEditForm && relId) {
        var curR = cloneRelated(_msgEditForm.related);
        if (!curR.some(function (r) { return r.id === relId; })) curR.push({ id: relId, title: taskTitleOf(relId, '') });
        _msgEditForm.related = curR.slice(0, 20);
        refreshMsgListOnly(box);
        var ri = queryInBox(box, '.msg-edit-rel-inp'); if (ri && ri.focus) { try { ri.focus(); } catch (_) {} }
      }
      return true;
    }
    if (act === 'edit-rel-rm') {
      if (_msgEditForm && relId) {
        _msgEditForm.related = cloneRelated(_msgEditForm.related).filter(function (r) { return r.id !== relId; });
        refreshMsgListOnly(box);
      }
      return true;
    }
    return false;
  }

  function handleExtraMsgInput(t) {
    var id = elId(t);
    if (id === 'profile-quick-text') { _profileQuickText = t.value || ''; return true; }
    if (id === 'short-sum-input') { _shortSumInputText = t.value || ''; return true; }
    if (id === 'group-tag-text') { if (_groupEditor) _groupEditor.tagText = t.value || ''; return true; }
    if (id === 'group-rel-query') {
      if (_groupEditor) {
        _groupEditor.relQuery = t.value || '';
        var gr = document.getElementById('group-rel-results') || queryInBox(_lastBoxEl, '#group-rel-results');
        if (gr) gr.innerHTML = renderTaskPickResultsHtml(_groupEditor.relQuery, [], 'group-rel-pick');
      }
      return true;
    }
    if (id === 'quick-tag-text') { if (_quickMeta) _quickMeta.tagText = t.value || ''; return true; }
    if (id === 'quick-rel-query') {
      if (_quickMeta) {
        _quickMeta.relQuery = t.value || '';
        var qr = queryInBox(_lastBoxEl, '#quick-rel-results');
        var qe = findEntryById(_quickMeta.id);
        if (qr) qr.innerHTML = renderTaskPickResultsHtml(_quickMeta.relQuery, cloneRelated(qe && qe.related).map(function (r) { return r.id; }), 'quick-rel-pick');
      }
      return true;
    }
    if (hasCls(t, 'msg-edit-rel-inp') && _msgEditForm) {
      _msgEditForm.relQuery = t.value || '';
      var box = _lastBoxEl;
      var resBox = queryInBox(box, '.msg-edit-rel-results');
      if (resBox) resBox.innerHTML = renderTaskPickResultsHtml(_msgEditForm.relQuery, cloneRelated(_msgEditForm.related).map(function (r) { return r.id; }), 'edit-rel-add');
      return true;
    }
    return false;
  }

  // 只局部更新 #msg-list、左栏人物列表、会话头与标签池，绝不替换 #msg-search、#msg-person-q、#msg-person-filter 或底部输入框节点
  function refreshMsgListOnly(box) {
    box = box || _lastBoxEl;
    if (!box) return;
    captureMsgEditForm(box);
    var res = runFilterMessages();
    var allList = Array.isArray(res.list) ? res.list : [];
    var s = sliceShown(allList);
    var shown = s.shown, remaining = s.remaining;
    var allTags = Array.isArray(res.allDialogueTags) ? res.allDialogueTags : [];

    var sel = queryInBox(box, '#msg-person-filter');
    if (sel) {
      var optSig = dialoguePersons().join('|') + '::' + _msgFilter.person;
      if (sel.__optSig !== optSig) {
        sel.innerHTML = msgPersonOptionsHtml();
        sel.__optSig = optSig;
      }
      try { sel.value = _msgFilter.person; } catch (_) {}
    }
    var orderSel = queryInBox(box, '#msg-order');
    if (orderSel) { try { orderSel.value = _msgFilter.order; } catch (_) {} }
    var searchInp = queryInBox(box, '#msg-search');
    if (searchInp && document.activeElement !== searchInp) {
      try { if (searchInp.value !== _msgFilter.q) searchInp.value = _msgFilter.q; } catch (_) {}
    }

    var grps = queryAllInBox(box, '.msg-tag-grp');
    if (grps && grps.length) {
      var visibleTagGrps = 0;
      for (var g = 0; g < grps.length; g++) {
        var grp = grps[g];
        var dim = (grp.dataset && grp.dataset.dim) || (typeof grp.getAttribute === 'function' && grp.getAttribute('data-dim'));
        if (DIMS.indexOf(dim) < 0) continue;
        var tlist = tagsForDim(allTags, dim);
        var hasGrpTags = tlist.length > 0;
        if (hasGrpTags) visibleTagGrps++;
        if (grp.classList) grp.classList.toggle('hidden', !hasGrpTags);
        if (grp.style) grp.style.display = hasGrpTags ? '' : 'none';
        var sig = tlist.map(function (t) { return t + ':' + (tagDimOf(t)); }).join('|');
        if (grp.__tagSig !== sig) {
          grp.innerHTML = '<span class="msg-tag-grp-title">' + DIM_LABELS[dim] + '</span>' + tagButtonsHtml(tlist, res.counts);
          grp.__tagSig = sig;
        } else {
          var btns = [];
          if (typeof grp.querySelectorAll === 'function') {
            try { btns = grp.querySelectorAll('.msg-tag-btn') || []; } catch (_) { btns = []; }
          }
          for (var b = 0; b < btns.length; b++) {
            var tag = (btns[b].dataset && btns[b].dataset.tag !== undefined) ? btns[b].dataset.tag
              : (typeof btns[b].getAttribute === 'function' ? btns[b].getAttribute('data-tag') : null);
            if (tag === null || tag === undefined) continue;
            if (btns[b].classList) btns[b].classList.toggle('active', _msgFilter.selectedTags.indexOf(String(tag)) >= 0);
            var cntEl = null;
            if (typeof btns[b].querySelector === 'function') { try { cntEl = btns[b].querySelector('.msg-cnt'); } catch (_) { cntEl = null; } }
            if (cntEl) cntEl.textContent = '(' + countOfTag(res.counts, String(tag)) + ')';
          }
        }
      }
    }

    var grpWrap = queryInBox(box, '.msg-tag-groups');
    if (grpWrap && grps && grps.length) {
      grpWrap.classList.toggle('hidden', visibleTagGrps === 0);
      if (grpWrap.style) grpWrap.style.display = visibleTagGrps ? '' : 'none';
    }

    var totalInfo = queryInBox(box, '#msg-total-info');
    if (totalInfo) totalInfo.textContent = '共 ' + allList.length + ' 条对话，显示 ' + shown.length + ' 条';
    var showStream = _msgViewMode === 'stream';
    var ovBox = queryInBox(box, '#comms-overview');
    var spBox = queryInBox(box, '#comms-stream-pane');
    var emptyBox = queryInBox(box, '#comms-stream-empty');
    if (ovBox && ovBox.classList) ovBox.classList.remove('hidden');
    if (spBox && spBox.classList) spBox.classList.toggle('hidden', !showStream);
    if (emptyBox && emptyBox.classList) emptyBox.classList.toggle('hidden', showStream);
    if (ovBox) {
      var ovSig = '', ovNextHtml = '';
      if (!_msgFilter.person) {
        var gData = buildGlobalGroupsData();
        ovSig = JSON.stringify(['__global__', gData, _msgViewMode, _msgScope]);
        if (ovBox.__ovSig !== ovSig) ovNextHtml = renderGlobalGroupsHtml(gData);
      } else {
        var ovData = buildOverviewData();
        var sumObj = summaryFor(D.getState(), _msgFilter.person);
        ovSig = JSON.stringify(['__person__', _msgFilter.person, ovData, _profileQuickKind, sumObj && sumObj.updated_at, sumObj && sumObj.shortText, sumObj && sumObj.shortUpdatedAt, _shortSumEditingFor, !!_shortSumLoading[_msgFilter.person], _msgViewMode, _msgScope]);
        if (ovBox.__ovSig !== ovSig) ovNextHtml = renderCommsOverviewHtml(ovData);
      }
      if (ovNextHtml) {
        var keepTop = ovBox.scrollTop || 0;
        ovBox.innerHTML = ovNextHtml;
        try { ovBox.scrollTop = keepTop; } catch (_) {}
        ovBox.__ovSig = ovSig;
      }
    }
    var sbBox = queryInBox(box, '#comms-scope-bar');
    if (sbBox && showStream) {
      var sbSig = JSON.stringify([_msgFilter.person, _msgScope, _streamBackMode, allList.length, _groupEditor ? [_groupEditor.kind, _groupEditor.tagText, _groupEditor.relQuery] : null]);
      if (sbBox.__sbSig !== sbSig) { sbBox.innerHTML = renderCommsScopeBarHtml(allList.length); sbBox.__sbSig = sbSig; }
    }
    var listBox = queryInBox(box, '#msg-list');
    if (listBox) listBox.innerHTML = renderMsgCardsHtml(shown, remaining, _msgFilter.order);

    renderCommsPersonList(box);
    refreshCommsHead(box, allList.length);
    syncManualPanelState();
  }

  function scrollMsgStreamToBottom(box) {
    var listBox = queryInBox(box || _lastBoxEl, '#msg-list');
    if (!listBox) return;
    try {
      listBox.scrollTop = typeof listBox.scrollHeight === 'number' && listBox.scrollHeight > 0 ? listBox.scrollHeight : 1000000;
    } catch (_) {}
  }

  function toggleMsgTagFilter(tag) {
    if (!tag) return;
    var idx = _msgFilter.selectedTags.indexOf(tag);
    if (idx >= 0) _msgFilter.selectedTags = _msgFilter.selectedTags.filter(function (t) { return t !== tag; });
    else _msgFilter.selectedTags = _msgFilter.selectedTags.concat([tag]);
    _msgFilter.limit = 150;
  }

  function clearMsgFilters() {
    _msgFilter.person = '';
    _msgFilter.selectedTags = [];
    _msgFilter.q = '';
    _msgFilter.order = 'asc';
    _msgFilter.limit = 150;
    _manualDir = 'other';
    _msgScope = { type: 'all', value: '' };
    _msgViewMode = 'stream';
    _streamBackMode = 'none';
    _draftOpen = false;
    _groupEditor = null;
    _quickMeta = null;
    _expandedBlocks = Object.create(null);
  }

  function setMsgFilterPerson(p, opts) {
    p = typeof p === 'string' ? p : '';
    if (_msgFilter.person !== p) {
      _msgFilter.person = p;
      _manualDir = 'other';
      _msgScope = { type: 'all', value: '' };
      _groupEditor = null;
      _quickMeta = null;
      _profileQuickText = '';
      _expandedBlocks = Object.create(null);
      _draftOpen = false;
    }
    _msgViewMode = (opts && opts.mode === 'overview' && p) ? 'overview' : 'stream';
    _streamBackMode = (_msgViewMode === 'overview') ? 'overview' : 'none';
    if (!opts || !opts.keepLimit) _msgFilter.limit = 150;
    refreshMsgListOnly(_lastBoxEl);
    if (_msgViewMode === 'stream' && opts && opts.scrollBottom) scrollMsgStreamToBottom(_lastBoxEl);
    if (p) {
      var dt = draftInput('#draft-target');
      if (dt && !dt.value) { dt.value = p; _draftTargetVal = p; }
    }
  }

  function saveMsgEntryEdit(id, box) {
    var entry = findEntryById(id);
    if (!entry) { toast('记录不存在或已被删除'); return; }
    var mf = _msgEditForm || {};
    var ta = queryInBox(box, '.msg-edit-text');
    var ks = queryInBox(box, '.msg-edit-kind');
    var tm = queryInBox(box, '.msg-edit-time');
    var tg = queryInBox(box, '.msg-edit-tags');
    var text = String((ta ? ta.value : mf.text) || '').trim();
    if (!text) { toast('记录内容不能为空'); return; }
    if (text.length > 20000) { text = text.slice(0, 20000); toast('内容过长，已截断至 20000 字'); }
    var kind = (ks ? ks.value : mf.kind) || entry.kind;
    if (KINDS.indexOf(kind) < 0) kind = entry.kind;
    var timeVal = tm ? tm.value : mf.time;
    var tagsVal = tg ? tg.value : (mf.tags !== undefined ? mf.tags : (entry.tags || []).join(' '));
    var wasDialogue = entry.kind === 'dialogue';
    var ok = editPersonEntryWithTags(id, {
      kind: kind,
      text: text,
      occurred_at: toIsoTime(timeVal, entry.occurred_at),
      tags: Array.isArray(tagsVal) ? tagsVal : parseTagsText(tagsVal),
      related: cloneRelated(mf.related || entry.related)
    });
    if (ok) {
      _msgEditingId = null; _msgEditForm = null;
      refreshMsgListOnly(box);
      if (wasDialogue && kind !== 'dialogue') toast('已保存，该记录已转为非对话类型，不再显示在通讯记录');
    }
  }

  function onMsgBoxClick(e) {
    var target = e && e.target;
    var box = _lastBoxEl;
    if (!target || !box) return;
    if (findUp(target, function (el) { return elId(el) === 'msg-draft-wrap' || elId(el) === 'comms-import-ov'; }, box)) return;
    if (_draftOpen) {
      var hitFabOrPop = findUp(target, function (el) { return elId(el) === 'comms-fab-btn'; }, box);
      if (!hitFabOrPop) { _draftOpen = false; syncDraftBarVisibilityOnly(); }
    }

    var pItem = findUp(target, function (el) {
      return getData(el, 'commsPerson') !== undefined;
    }, box);
    if (pItem) {
      var pv = String(getData(pItem, 'commsPerson') == null ? '' : getData(pItem, 'commsPerson'));
      setMsgFilterPerson(pv, { scrollBottom: true, mode: pv ? 'overview' : 'stream' });
      return;
    }

    var scCard = findUp(target, function (el) { return getData(el, 'commsOpenScope') !== undefined; }, box);
    if (scCard) { openScopeStream(String(getData(scCard, 'commsOpenScope') || 'all'), ''); return; }
    var tagCard = findUp(target, function (el) { return getData(el, 'commsOpenTag') !== undefined; }, box);
    if (tagCard) { openScopeStream('tag', String(getData(tagCard, 'commsOpenTag') || '')); return; }
    var relCard = findUp(target, function (el) { return getData(el, 'commsOpenRel') !== undefined; }, box);
    if (relCard) { openScopeStream('rel', String(getData(relCard, 'commsOpenRel') || '')); return; }

    var qKindEl = findUp(target, function (el) { return getData(el, 'quickKind') !== undefined; }, box);
    if (qKindEl) {
      var k0 = String(getData(qKindEl, 'quickKind') || 'note');
      if (NON_DIALOGUE_KINDS.indexOf(k0) >= 0) {
        _profileQuickKind = k0;
        refreshMsgListOnly(box);
      }
      return;
    }

    var actEl = findUp(target, function (el) { return getData(el, 'msgAct') !== undefined; }, box);
    if (actEl) {
      var act = String(getData(actEl, 'msgAct'));
      var id = String(getData(actEl, 'id') || '');
      if (handleExtraMsgAct(act, id, actEl, box)) return;
      if (act === 'clear-filter') {
        clearMsgFilters();
        var s = queryInBox(box, '#msg-search'); if (s) s.value = '';
        var p = queryInBox(box, '#msg-person-filter'); if (p) p.value = '';
        var o = queryInBox(box, '#msg-order'); if (o) o.value = 'asc';
        refreshMsgListOnly(box);
      } else if (act === 'toggle-filter') {
        _msgFilterOpen = !_msgFilterOpen;
        refreshCommsHead(box, runFilterMessages().list.length || 0);
      } else if (act === 'open-import') {
        openImportModal('');
      } else if (act === 'open-profile') {
        if (_msgFilter.person) selectConversationToken(_msgFilter.person);
      } else if (act === 'manual-send') {
        submitManualMessage();
      } else if (act === 'more') {
        var listBox = queryInBox(box, '#msg-list');
        var oldTop = listBox ? (listBox.scrollTop || 0) : (box.scrollTop || 0);
        var oldH = listBox && typeof listBox.scrollHeight === 'number' ? listBox.scrollHeight : 0;
        _msgFilter.limit += 150;
        refreshMsgListOnly(box);
        try {
          if (listBox) {
            var newH = typeof listBox.scrollHeight === 'number' ? listBox.scrollHeight : 0;
            listBox.scrollTop = (_msgFilter.order === 'asc' && newH > oldH && oldH > 0) ? (oldTop + newH - oldH) : oldTop;
          }
          box.scrollTop = box.scrollTop || 0;
        } catch (_) {}
      } else if (act === 'new-dialogue') {
        var targetPerson = _msgFilter.person || dialoguePersons()[0] || '';
        if (targetPerson) openDraftFab('manual');
        else {
          var mt = draftInput('#manual-msg-text');
          if (mt && mt.focus) { try { mt.focus(); } catch (_) {} }
          toast('请先在底部输入会话对象或直接添加往来消息');
        }
      } else if (act === 'edit') {
        if (_msgEditingId === id) { _msgEditingId = null; _msgEditForm = null; }
        else {
          var en = findEntryById(id);
          if (en) {
            _msgEditingId = id;
            _msgEditForm = { text: en.text, kind: en.kind, time: toLocalInputValue(en.occurred_at), tags: (en.tags || []).join(' '), related: cloneRelated(en.related), relQuery: '' };
          }
        }
        refreshMsgListOnly(box);
        if (_msgEditingId) {
          var ta = queryInBox(box, '.msg-edit-text');
          if (ta && ta.focus) { try { ta.focus(); } catch (_) {} }
        }
      } else if (act === 'save-edit') {
        saveMsgEntryEdit(id, box);
      } else if (act === 'cancel-edit') {
        _msgEditingId = null; _msgEditForm = null;
        refreshMsgListOnly(box);
      } else if (act === 'del') {
        if (id) {
          Promise.resolve(D.uiConfirm('确定删除这条对话记录？', { okText: '删除', danger: true }))
            .then(function (ok) {
              if (ok && removePersonEntryByIdSafe(id)) {
                if (_msgEditingId === id) { _msgEditingId = null; _msgEditForm = null; }
                refreshMsgListOnly(box);
              }
            }).catch(function () {});
        }
      }
      return;
    }

    var grpTagBtn = findUp(target, function (el) { return hasCls(el, 'msg-tag-btn'); }, box);
    if (grpTagBtn) {
      var gtag = (grpTagBtn.dataset && grpTagBtn.dataset.tag !== undefined) ? grpTagBtn.dataset.tag : grpTagBtn.getAttribute('data-tag');
      if (gtag !== null && gtag !== undefined) {
        toggleMsgTagFilter(String(gtag));
        refreshMsgListOnly(box);
      }
      return;
    }

    var personEl = findUp(target, function (el) {
      return (el.dataset && el.dataset.person !== undefined) || (typeof el.getAttribute === 'function' && el.getAttribute('data-person') !== null);
    }, box);
    if (personEl) {
      var pname = (personEl.dataset && personEl.dataset.person !== undefined) ? personEl.dataset.person : personEl.getAttribute('data-person');
      if (pname) selectConversationToken(String(pname));
      return;
    }

    var tagEl = findUp(target, function (el) {
      return (el.dataset && el.dataset.msgTag !== undefined) || (typeof el.getAttribute === 'function' && el.getAttribute('data-msg-tag') !== null);
    }, box);
    if (tagEl) {
      var tg = (tagEl.dataset && tagEl.dataset.msgTag !== undefined) ? tagEl.dataset.msgTag : tagEl.getAttribute('data-msg-tag');
      toggleMsgTagFilter(String(tg || ''));
      refreshMsgListOnly(box);
      return;
    }

    var relEl = findUp(target, function (el) {
      return (el.dataset && el.dataset.msgRel !== undefined) || (typeof el.getAttribute === 'function' && el.getAttribute('data-msg-rel') !== null);
    }, box);
    if (relEl) {
      var rid = (relEl.dataset && relEl.dataset.msgRel !== undefined) ? relEl.dataset.msgRel : relEl.getAttribute('data-msg-rel');
      if (rid) D.openNodeDetailById(String(rid));
    }
  }

  function onMsgBoxInput(e) {
    var t = e && e.target;
    if (!t) return;
    if (elId(t) === 'msg-person-q') {
      _commsPersonQ = t.value || '';
      renderCommsPersonList(_lastBoxEl);
      return;
    }
    if (elId(t) === 'msg-search') {
      if (_msgIme || (e && e.isComposing)) return;
      var box = _lastBoxEl;
      var val = t.value || '';
      if (_msgSearchTimer) clearTimeout(_msgSearchTimer);
      _msgSearchTimer = setTimeout(function () {
        _msgSearchTimer = null;
        _msgFilter.q = val;
        _msgFilter.limit = 150;
        refreshMsgListOnly(box);
      }, 100);
      return;
    }
    if (handleExtraMsgInput(t, e)) return;
    var f = getData(t, 'mfield');
    if (f && _msgEditForm) _msgEditForm[f] = t.value;
  }

  function onMsgBoxChange(e) {
    var t = e && e.target;
    if (!t) return;
    if (elId(t) === 'msg-person-filter') {
      setMsgFilterPerson(t.value || '', { scrollBottom: true });
    } else if (elId(t) === 'msg-order') {
      _msgFilter.order = t.value === 'asc' ? 'asc' : 'desc';
      _msgFilter.limit = 150;
      refreshMsgListOnly(_lastBoxEl);
      if (_msgFilter.order === 'asc') scrollMsgStreamToBottom(_lastBoxEl);
    } else {
      var f = getData(t, 'mfield');
      if (f && _msgEditForm) _msgEditForm[f] = t.value;
    }
  }

  function onCommsBoxPaste(e) {
    if (!e || e.defaultPrevented) return;
    if (isImportModalOpen()) return;
    var items = e.clipboardData && e.clipboardData.items;
    if (items && items.length) {
      for (var i = 0; i < items.length; i++) {
        if (items[i] && items[i].kind === 'file') return;
      }
    }
    var text = '';
    try { text = (e.clipboardData && e.clipboardData.getData) ? (e.clipboardData.getData('text/plain') || '') : ''; } catch (_) { text = ''; }
    if (!text || typeof C().parseChatTranscript !== 'function') return;
    var ae = document.activeElement;
    if (ae) {
      var aid = elId(ae);
      if (aid === 'manual-msg-text' || aid === 'msg-search' || aid === 'profile-quick-text' || aid === 'quick-tag-text' || aid === 'quick-rel-query' || aid === 'group-tag-text' || aid === 'group-rel-query' || hasCls(ae, 'msg-edit-text') || hasCls(ae, 'msg-edit-tags') || hasCls(ae, 'msg-edit-rel-inp')) return;
    }
    var parsed = null;
    try { parsed = C().parseChatTranscript(text); } catch (_) { parsed = null; }
    if (parsed && Array.isArray(parsed.messages) && parsed.messages.length >= 2) {
      if (e.preventDefault) e.preventDefault();
      openImportModal(text);
    }
  }

  function renderMessagesInto(box) {
    if (!box) return;
    _lastBoxEl = box;
    if (box.classList) { box.classList.add('msg-view'); box.classList.add('comms-view'); }
    if (!box.__pmBound && typeof box.addEventListener === 'function') {
      box.addEventListener('click', onMsgBoxClick);
      box.addEventListener('input', onMsgBoxInput);
      box.addEventListener('change', onMsgBoxChange);
      box.addEventListener('paste', onCommsBoxPaste);
      box.addEventListener('compositionstart', function (e) {
        if (elId(e && e.target) === 'msg-search') _msgIme = true;
      });
      box.addEventListener('compositionend', function (e) {
        if (elId(e && e.target) === 'msg-search') {
          _msgIme = false;
          if (_msgSearchTimer) { clearTimeout(_msgSearchTimer); _msgSearchTimer = null; }
          _msgFilter.q = (e.target && e.target.value) || '';
          _msgFilter.limit = 150;
          refreshMsgListOnly(box);
        }
      });
      box.__pmBound = true;
    }
    var skeletonOk = box.__pmCommsBuilt === true && !!queryInBox(box, '.comms-wrap') && !!queryInBox(box, '#msg-list') && !!queryInBox(box, '#comms-draft-mount') && !!queryInBox(box, '#comms-overview') && !!queryInBox(box, '#comms-stream-pane');
    var builtNow = false;
    if (!skeletonOk || _msgSkeletonDirty) {
      box.innerHTML = msgSkeletonHtml();
      box.__pmBuilt = true;
      box.__pmCommsBuilt = true;
      _msgSkeletonDirty = false;
      builtNow = true;
    }
    ensureDraftBar();
    refreshMsgListOnly(box);
    syncForView(D.getView());
    if (builtNow) scrollMsgStreamToBottom(box);
  }

  // ---------------- 手动往来 + AI 起草底部双页签面板 ----------------
  function setCmpTab(tab) {
    _cmpTab = tab === 'ai' ? 'ai' : 'manual';
    _draftOpen = true;
    syncManualPanelState();
    syncDraftBarVisibilityOnly();
  }

  function openDraftFab(tab) {
    _draftOpen = true;
    if (tab === 'ai' || tab === 'manual') _cmpTab = tab;
    ensureDraftBar();
    syncManualPanelState();
    syncDraftBarVisibilityOnly();
    var fe = draftInput(_cmpTab === 'ai' ? '#draft-task' : '#manual-msg-text');
    if (fe && fe.focus) { try { fe.focus(); } catch (_) {} }
  }

  function closeDraftFab() {
    _draftOpen = false;
    syncDraftBarVisibilityOnly();
  }

  function toggleDraftFab() {
    if (_draftOpen) closeDraftFab();
    else openDraftFab();
  }

  function submitManualMessage() {
    var person = _msgFilter.person || '';
    if (!person) {
      var pInp = draftInput('#manual-msg-person');
      person = normalizePersonKeySafe(pInp && pInp.value);
      if (!person) {
        toast('请输入有效的会话对方姓名');
        if (pInp && pInp.focus) { try { pInp.focus(); } catch (_) {} }
        return false;
      }
    }
    var ta = draftInput('#manual-msg-text');
    var text = String((ta && ta.value) || '').trim();
    if (!text) {
      toast('请输入消息内容');
      if (ta && ta.focus) { try { ta.focus(); } catch (_) {} }
      return false;
    }
    var direction = _manualDir === 'me' ? 'me' : 'other';
    var selfP = selfProfileSafe();
    var speaker = direction === 'me' ? (selfP.name || '我') : person;
    var tmInp = draftInput('#manual-msg-time');
    var tgInp = draftInput('#manual-msg-tags');
    var now = nowIso();
    var mTags = parseTagsText(tgInp && tgInp.value);
    var mRel = [];
    if (_msgScope && _msgScope.type === 'tag' && _msgScope.value && mTags.indexOf(_msgScope.value) < 0) mTags.push(_msgScope.value);
    if (_msgScope && _msgScope.type === 'rel' && _msgScope.value) mRel.push({ id: _msgScope.value, title: taskTitleOf(_msgScope.value, '') });
    var rawEntry = {
      id: genId(),
      person: person,
      kind: 'dialogue',
      text: text.slice(0, 20000),
      occurred_at: toIsoTime(tmInp && tmInp.value, now),
      tags: mTags,
      related: mRel,
      direction: direction,
      speaker: speaker
    };
    if (!saveNewPersonEntry(rawEntry)) return false;
    if (ta) ta.value = '';
    if (tgInp) tgInp.value = '';
    if (tmInp) tmInp.value = toLocalInputValue(now);
    if (_msgFilter.person !== person) _msgFilter.person = person;
    if ((_msgScope.type === 'untagged' && rawEntry.tags.length) || (_msgScope.type === 'unlinked' && rawEntry.related.length)) {
      _msgScope = { type: 'all', value: '' };
    }
    _msgViewMode = 'stream';
    _draftOpen = false;
    refreshMsgListOnly(_lastBoxEl);
    try { D.renderSidebar(); } catch (_) {}
    scrollMsgStreamToBottom(_lastBoxEl);
    syncDraftBarVisibilityOnly();
    return true;
  }

  function onDraftKeydown(e) {
    var t = e && e.target;
    if (!t || elId(t) !== 'manual-msg-text') return;
    if (!e || e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    if (e.preventDefault) e.preventDefault();
    submitManualMessage();
  }

  // ---------------- 粘贴聊天记录导入预览弹窗 ----------------
  function isImportModalOpen() {
    var el = _importOvEl || document.getElementById('comms-import-ov');
    return !!(el && !hasCls(el, 'hidden'));
  }

  function ensureImportModal() {
    if (!_importOvEl) _importOvEl = document.getElementById('comms-import-ov');
    if (!_importOvEl) {
      _importOvEl = document.createElement('div');
      _importOvEl.id = 'comms-import-ov';
      _importOvEl.className = 'comms-import-ov hidden';
    }
    if (!_importOvEl.parentNode && document.body) {
      try { document.body.appendChild(_importOvEl); } catch (_) {}
    }
    if (_importOvEl.__pmBuilt !== true) {
      _importOvEl.innerHTML = '<div class="comms-import-modal" role="dialog" aria-modal="true" aria-label="粘贴导入聊天记录">' +
        '<div class="comms-import-head"><div class="comms-import-title">粘贴导入聊天记录</div>' +
        '<button type="button" class="pd-btn sm" data-import-act="close" title="关闭">×</button></div>' +
        '<div class="comms-import-tip">格式示例：<code>罗逸超 00949281 2026-12-23 11:15</code> 换行写内容（工号可省略，支持秒与 / 分隔及多行正文）。</div>' +
        '<textarea id="import-raw" placeholder="在此粘贴聊天记录…" rows="6"></textarea>' +
        '<div id="import-params" class="comms-import-params">' +
        '<label class="comms-ip-lb">我的姓名 <input type="text" id="import-self-name" placeholder="本人姓名" autocomplete="off"></label>' +
        '<label class="comms-ip-lb">我的工号 <input type="text" id="import-self-id" placeholder="工号（可选）" autocomplete="off"></label>' +
        '<label class="comms-ip-lb comms-ip-target">会话对方 <input type="text" list="comms-import-dl" id="import-target" placeholder="自动推断或手动输入" autocomplete="off"></label>' +
        '<label class="comms-ip-lb">统一标签（可选） <input type="text" id="import-tags" placeholder="给本次导入追加标签，逗号分隔" autocomplete="off"></label>' +
        '<datalist id="comms-import-dl"></datalist>' +
        '</div>' +
        '<div id="import-preview" class="comms-import-preview"></div>' +
        '<div id="import-err" class="comms-import-err"></div>' +
        '<div class="comms-import-foot">' +
        '<button type="button" class="pd-btn" data-import-act="close">取消</button>' +
        '<button type="button" data-import-act="do-import" class="pd-btn primary">确认导入</button>' +
        '</div></div>';
      _importOvEl.__pmBuilt = true;
    }
    if (typeof _importOvEl.addEventListener === 'function' && !_importOvEl.__pmBound) {
      _importOvEl.addEventListener('click', onImportClick);
      _importOvEl.addEventListener('input', onImportInput);
      _importOvEl.addEventListener('change', onImportInput);
      _importOvEl.__pmBound = true;
    }
    return _importOvEl;
  }

  function importInputVal(sel) {
    var el = _importOvEl && typeof _importOvEl.querySelector === 'function' ? _importOvEl.querySelector(sel) : null;
    return el && typeof el.value === 'string' ? el.value : '';
  }
  function setImportErr(msg) {
    var el = _importOvEl && _importOvEl.querySelector ? _importOvEl.querySelector('#import-err') : null;
    if (el) el.textContent = msg || '';
  }

  function openImportModal(initialText) {
    ensureImportModal();
    if (!_importOpen) {
      var sp = selfProfileSafe();
      var nInp = _importOvEl.querySelector('#import-self-name'), idInp = _importOvEl.querySelector('#import-self-id');
      if (nInp) nInp.value = sp.name || '';
      if (idInp) idInp.value = sp.id || '';
      _importTargetTouched = false;
      _importRaw = typeof initialText === 'string' ? initialText : '';
      var rawTa = _importOvEl.querySelector('#import-raw');
      if (rawTa) rawTa.value = _importRaw;
      setImportErr('');
    }
    _importOpen = true;
    _draftOpen = false;
    _importOvEl.classList.remove('hidden');
    syncDraftBarVisibilityOnly();
    refreshImportDatalist();
    refreshImportPreview();
    var ta = _importOvEl.querySelector('#import-raw');
    if (ta && ta.focus) { try { ta.focus(); } catch (_) {} }
  }

  function closeImportModal() {
    _importOpen = false;
    if (_importTimer) { clearTimeout(_importTimer); _importTimer = null; }
    var ov = _importOvEl || document.getElementById('comms-import-ov');
    if (ov && ov.classList) ov.classList.add('hidden');
    _importRaw = '';
    _importParsed = null;
    _importTargetTouched = false;
    if (ov && typeof ov.querySelector === 'function') {
      var ta = ov.querySelector('#import-raw');
      if (ta) ta.value = '';
      var err = ov.querySelector('#import-err');
      if (err) err.textContent = '';
    }
    syncDraftBarVisibilityOnly();
  }

  function refreshImportDatalist() {
    if (!_importOvEl) return;
    var dl = _importOvEl.querySelector('#comms-import-dl');
    if (!dl) return;
    var tokens = allPersonTokens();
    var sig = tokens.join('|');
    if (dl.__tokSig !== sig) {
      dl.innerHTML = tokens.map(function (t) { return '<option value="' + escH(t) + '"></option>'; }).join('');
      dl.__tokSig = sig;
    }
  }

  function refreshImportPreview() {
    if (!isImportModalOpen()) return;
    var prev = _importOvEl.querySelector('#import-preview');
    if (!prev) return;
    _importRaw = importInputVal('#import-raw');
    if (typeof C().parseChatTranscript !== 'function') {
      _importParsed = null;
      prev.innerHTML = '<div class="import-unparsed-warn">解析功能尚未就绪（缺少 Core.parseChatTranscript），请稍后重试。</div>';
      return;
    }
    try {
      _importParsed = C().parseChatTranscript(_importRaw);
    } catch (err) {
      if (typeof console !== 'undefined' && console.warn) console.warn('[迹序] 聊天记录解析失败:', err && err.message);
      _importParsed = null;
      prev.innerHTML = '<div class="import-unparsed-warn">解析失败：' + escH((err && err.message) || '格式异常') + '</div>';
      return;
    }
    var msgs = _importParsed && Array.isArray(_importParsed.messages) ? _importParsed.messages : [];
    var selfP = selfProfileSafe({ name: importInputVal('#import-self-name'), id: importInputVal('#import-self-id') });
    var targetVal = String(importInputVal('#import-target') || '').trim();
    if (!_importTargetTouched) {
      var autoT = '';
      for (var i = 0; i < msgs.length; i++) {
        if (!isSelfSpeakerSafe(msgs[i], selfP)) {
          autoT = (msgs[i] && msgs[i].speaker) ? String(msgs[i].speaker) : '';
          break;
        }
      }
      targetVal = autoT;
      var tInp = _importOvEl.querySelector('#import-target');
      if (tInp && tInp.value !== autoT) tInp.value = autoT;
    }

    var batch = null, dedup = null;
    if (_importParsed && typeof C().buildChatImportBatch === 'function' && (targetVal || msgs.length)) {
      try {
        batch = C().buildChatImportBatch(_importParsed, { targetPerson: targetVal, selfProfile: selfP });
        if (batch && !batch.error && typeof C().filterNewChatEntries === 'function') {
          var st = D.getState();
          dedup = C().filterNewChatEntries(batch.entries || [], (st && st.personEntries) || []);
        }
      } catch (_) { batch = null; }
    }
    if (batch && batch.error && (targetVal || _importTargetTouched)) setImportErr(String(batch.error));
    else setImportErr('');

    var n = msgs.length;
    var sumText = '识别到 ' + n + ' 条原始消息 · 合并为 1 个完整聊天块';
    var blockTextNow = n ? buildChatBlockText(msgs) : '';
    var blockDup = false;
    if (blockTextNow && targetVal) {
      try {
        var existList = (D.getState() && D.getState().personEntries) || [];
        for (var bi = 0; bi < existList.length; bi++) {
          if (existList[bi] && existList[bi].person === targetVal && existList[bi].kind === 'dialogue' && existList[bi].text === blockTextNow) { blockDup = true; break; }
        }
      } catch (_) {}
    }
    if (n > 0) sumText += blockDup ? '（已导入过相同整块，重复导入会被跳过）' : '（标签/事项按整块统一设置）';
    else if (dedup && dedup.dupCount) sumText += '（无有效新消息）';
    var skipped = _importParsed && Number(_importParsed.skippedEmptyCount) || 0;
    if (skipped > 0) sumText += ' · 跳过空消息 ' + skipped + ' 条';
    var unparsed = _importParsed && Number(_importParsed.unparsedCount) || 0;

    var spks = _importParsed && Array.isArray(_importParsed.speakers) ? _importParsed.speakers : [];
    var spHtml = spks.map(function (s) {
      if (!s) return '';
      var lbl = s.speaker + (s.speakerId ? ' (' + s.speakerId + ')' : '') + ' ×' + s.count;
      return '<span class="import-sp-pill">' + escH(lbl) + '</span>';
    }).join('');

    var rowsHtml = msgs.slice(0, 300).map(function (m) {
      if (!m) return '';
      var me = isSelfSpeakerSafe(m, selfP);
      var tm = m.displayTime || formatTime(m.occurred_at) || '';
      var txt = cutPreview(m.text || '', 60);
      return '<div class="import-msg-item">' +
        '<span class="import-dir-badge ' + (me ? 'me' : 'other') + '">' + (me ? '我' : '对方') + '</span>' +
        '<span class="import-sp">' + escH(m.speaker || '') + '</span>' +
        '<span class="import-time">' + escH(tm) + '</span>' +
        '<span class="import-txt">' + escH(txt) + '</span></div>';
    }).join('');

    prev.innerHTML =
      '<div class="import-sum-row"><span class="import-sum-text">' + escH(sumText) + '</span>' +
      (targetVal ? '<span class="import-target-sum">归入会话：' + escH(targetVal) + '</span>' : '') + '</div>' +
      (spHtml ? '<div class="import-sp-row">' + spHtml + '</div>' : '') +
      (unparsed > 0 ? '<div class="import-unparsed-warn">有 ' + unparsed + ' 行未解析文本（未计入消息），请检查时间头格式</div>' : '') +
      '<div id="import-preview-list" class="import-preview-list">' + (rowsHtml || '<div class="pd-muted import-none">暂无可预览消息，请先粘贴聊天记录</div>') + '</div>';
  }

  function onImportClick(e) {
    var t = e && e.target;
    if (!t || !_importOvEl) return;
    if (t === _importOvEl) { closeImportModal(); return; }
    var actEl = findUp(t, function (el) { return getData(el, 'importAct') !== undefined; }, _importOvEl);
    if (!actEl) return;
    var act = String(getData(actEl, 'importAct'));
    if (act === 'close') closeImportModal();
    else if (act === 'do-import') doImportChatTranscript();
  }

  function onImportInput(e) {
    var t = e && e.target;
    if (!t || !_importOvEl) return;
    var id = elId(t);
    if (id === 'import-raw') {
      _importRaw = t.value || '';
      if (_importTimer) clearTimeout(_importTimer);
      _importTimer = setTimeout(function () {
        _importTimer = null;
        refreshImportPreview();
      }, 100);
    } else if (id === 'import-target') {
      _importTargetTouched = true;
      refreshImportPreview();
    } else if (id === 'import-self-name' || id === 'import-self-id') {
      refreshImportPreview();
    }
  }

  function doImportChatTranscript() {
    ensureImportModal();
    var core = C();
    if (typeof core.parseChatTranscript !== 'function' || typeof core.buildChatImportBatch !== 'function') {
      var missMsg = '导入功能尚未就绪，请稍后重试';
      setImportErr(missMsg); toast(missMsg);
      return false;
    }
    _importRaw = importInputVal('#import-raw');
    try { _importParsed = core.parseChatTranscript(_importRaw); } catch (err) {
      setImportErr('聊天记录解析失败'); toast('聊天记录解析失败');
      return false;
    }
    var selfP = selfProfileSafe({ name: importInputVal('#import-self-name'), id: importInputVal('#import-self-id') });
    var targetVal = String(importInputVal('#import-target') || '').trim();
    var batch = core.buildChatImportBatch(_importParsed, { targetPerson: targetVal, selfProfile: selfP, nowIso: nowIso() });
    if (!batch || batch.error) {
      var bErr = (batch && batch.error) || '无法生成导入记录，请检查会话对方姓名';
      setImportErr(String(bErr)); toast(String(bErr));
      return false;
    }
    var targetPerson = batch.targetPerson || targetVal;
    var msgs = (_importParsed && Array.isArray(_importParsed.messages)) ? _importParsed.messages : [];
    var blockText = buildChatBlockText(msgs);
    if (!blockText) {
      var emptyMsg = '没有可导入的有效聊天正文';
      setImportErr(emptyMsg); toast(emptyMsg);
      return false;
    }
    var st = D.getState();
    var existing = (st && Array.isArray(st.personEntries)) ? st.personEntries : [];
    for (var i = 0; i < existing.length; i++) {
      if (existing[i] && existing[i].person === targetPerson && existing[i].kind === 'dialogue' && existing[i].text === blockText) {
        var dupMsg = '这段聊天记录已导入过（相同整块已存在），未重复添加';
        setImportErr(dupMsg); toast('没有新消息（相同整块已导入过）');
        return false;
      }
    }

    var now = nowIso();
    var importTags = parseTagsText(importInputVal('#import-tags'));
    var entry = normalizeForWrite({
      id: genId(),
      person: targetPerson,
      kind: 'dialogue',
      text: blockText,
      occurred_at: msgs[0].occurred_at || now,
      recorded_at: now,
      updated_at: now,
      tags: importTags,
      related: []
    }, now);
    entry.direction = 'other';
    entry.speaker = targetPerson;
    if (!entry.text) { toast('导入文本为空'); return false; }

    var pureSelf = selfProfileSafe(selfP);
    var ok = commitPersonState(function (stt) {
      stt.personEntries = stt.personEntries.concat([entry]);
      var nextSettings = Object.assign({}, (stt.settings && typeof stt.settings === 'object') ? stt.settings : {});
      nextSettings.personSelf = { name: pureSelf.name, id: pureSelf.id };
      stt.settings = nextSettings;
    });
    if (!ok) return false;

    closeImportModal();
    _msgFilter.person = targetPerson || '';
    _msgFilter.order = 'asc';
    _msgFilter.q = '';
    _msgFilter.selectedTags = [];
    _msgFilter.limit = 150;
    _manualDir = 'other';
    _msgScope = { type: 'all', value: '' };
    _msgViewMode = 'stream';
    _streamBackMode = 'overview';
    _draftOpen = false;
    _groupEditor = null; _quickMeta = null;
    _expandedBlocks = Object.create(null);
    if (entry.id) _expandedBlocks[entry.id] = true;
    var sInp = queryInBox(_lastBoxEl, '#msg-search'); if (sInp) sInp.value = '';
    if (D.getView() === 'messages') {
      if (_lastBoxEl && queryInBox(_lastBoxEl, '.comms-wrap')) {
        refreshMsgListOnly(_lastBoxEl);
        ensureDraftBar();
        syncManualPanelState();
      } else if (_lastBoxEl) {
        renderMessagesInto(_lastBoxEl);
      }
      var cardEl = _lastBoxEl ? queryInBox(_lastBoxEl, '#msg-list .msg-card[data-id="' + entry.id + '"]') : null;
      if (cardEl && typeof cardEl.scrollIntoView === 'function') {
        try { cardEl.scrollIntoView({ block: 'start' }); } catch (_) { scrollMsgStreamToBottom(_lastBoxEl); }
      } else {
        scrollMsgStreamToBottom(_lastBoxEl);
      }
    }
    try { D.renderSidebar(); } catch (_) {}
    toast('已导入 1 个聊天块（共 ' + msgs.length + ' 句）');
    return true;
  }

  // ---------------- 底部起草栏（迁入右栏底部双页签容器） ----------------

  var _draftTargetVal = '', _draftTaskVal = '';

  function draftInput(sel) {
    if (!_draftWrapEl || typeof _draftWrapEl.querySelector !== 'function') return null;
    try { return _draftWrapEl.querySelector(sel); } catch (_) { return null; }
  }

  function normalizePersonKeySafe(v) {
    try {
      if (typeof C().normalizePersonKey === 'function') return C().normalizePersonKey(v);
    } catch (_) {}
    return typeof v === 'string' && v.trim() ? v.trim().replace(/^@/, '') : null;
  }

  function draftBarHtml() {
    return '<div class="cmp-pop-head"><span class="cmp-pop-title">添加记录</span>' +
      '<button type="button" class="cmp-pop-close" data-msg-act="close-draft-pop" title="收起面板" aria-label="收起">×</button></div>' +
      '<div class="comms-cmp-tabs">' +
      '<button type="button" class="comms-cmp-tab active" data-cmp-tab="manual">手动记录</button>' +
      '<button type="button" class="comms-cmp-tab" data-cmp-tab="ai">AI 起草</button>' +
      '<span id="comms-cmp-target-label" class="comms-cmp-target"></span>' +
      '</div>' +
      '<div id="manual-msg-pane" class="comms-manual-pane">' +
      '<div class="comms-manual-bar">' +
      '<div class="comms-dir-seg">' +
      '<button type="button" data-manual-dir="other" class="active">对方</button>' +
      '<button type="button" data-manual-dir="me">我</button>' +
      '</div>' +
      '<span id="manual-msg-person-hint" class="comms-manual-hint"></span>' +
      '<input type="text" id="manual-msg-person" class="hidden" placeholder="会话对方姓名" list="manual-person-list" autocomplete="off">' +
      '<datalist id="manual-person-list"></datalist>' +
      '<input type="datetime-local" id="manual-msg-time" title="发生时间">' +
      '<input type="text" id="manual-msg-tags" placeholder="标签（可选，逗号分隔）" autocomplete="off">' +
      '</div>' +
      '<div class="comms-manual-input-row">' +
      '<textarea id="manual-msg-text" rows="2" placeholder="输入消息内容…（Enter 添加，Shift+Enter 换行）"></textarea>' +
      '<button type="button" class="pd-btn primary comms-send-btn" data-msg-act="manual-send">添加</button>' +
      '</div>' +
      '</div>' +
      '<div id="comms-ai-pane" class="comms-ai-pane hidden">' +
      '<div class="draft-top-row">' +
      '<input id="draft-target" type="text" list="draft-person-list" placeholder="目标人物（如 张三）" autocomplete="off">' +
      '<datalist id="draft-person-list"></datalist>' +
      '<input id="draft-task" type="text" placeholder="目标事务描述" autocomplete="off">' +
      '<select id="draft-scope" title="风格样本范围">' +
      '<option value="auto">智能优先该人物</option>' +
      '<option value="person">仅该人物</option>' +
      '<option value="recent">近期全局对话</option>' +
      '</select>' +
      '<button type="button" class="draft-cfg-btn" data-llm-cfg="1" title="模型 API 配置">⚙</button>' +
      '<button type="button" id="draft-gen-btn" data-draft-act="gen" class="pd-btn primary">生成消息</button>' +
      '</div>' +
      '<div id="draft-err" class="draft-err"></div>' +
      '<div class="draft-privacy">' + escH(PRIVACY_TEXT) + '</div>' +
      '<div id="draft-extra-body" class="draft-extra-body">' +
      '<div id="draft-result"></div>' +
      '</div>' +
      '</div>';
  }

  function syncManualPanelState() {
    if (!_draftWrapEl) return;
    var tabs = [];
    try { tabs = _draftWrapEl.querySelectorAll('.comms-cmp-tab') || []; } catch (_) { tabs = []; }
    for (var i = 0; i < tabs.length; i++) {
      var tv = getData(tabs[i], 'cmpTab');
      if (tabs[i].classList) tabs[i].classList.toggle('active', String(tv) === _cmpTab);
    }
    var mp = draftInput('#manual-msg-pane'), ap = draftInput('#comms-ai-pane');
    if (mp && mp.classList) mp.classList.toggle('hidden', _cmpTab !== 'manual');
    if (ap && ap.classList) ap.classList.toggle('hidden', _cmpTab !== 'ai');

    var targetLbl = draftInput('#comms-cmp-target-label');
    if (targetLbl) targetLbl.textContent = _msgFilter.person ? ('会话：' + _msgFilter.person) : '全部对话';

    var otherBtn = draftInput('[data-manual-dir="other"]'), meBtn = draftInput('[data-manual-dir="me"]');
    if (otherBtn) {
      otherBtn.textContent = _msgFilter.person ? ('对方（' + _msgFilter.person + '）') : '对方';
      if (otherBtn.classList) otherBtn.classList.toggle('active', _manualDir === 'other');
    }
    if (meBtn) {
      var sn = selfDisplayName();
      meBtn.textContent = sn ? ('我 · ' + sn) : '我';
      if (meBtn.classList) meBtn.classList.toggle('active', _manualDir === 'me');
    }

    var pInp = draftInput('#manual-msg-person'), pHint = draftInput('#manual-msg-person-hint');
    if (pInp && pInp.classList) pInp.classList.toggle('hidden', !!_msgFilter.person);
    if (pHint && pHint.classList) {
      pHint.classList.toggle('hidden', !_msgFilter.person);
      if (_msgFilter.person) pHint.innerHTML = '记入会话：<b>' + escH(_msgFilter.person) + '</b>';
      else pHint.innerHTML = '';
    }
    var dl = draftInput('#manual-person-list');
    if (dl) {
      var tokens = allPersonTokens();
      var sig = tokens.join('|');
      if (dl.__tokSig !== sig) {
        dl.innerHTML = tokens.map(function (t) { return '<option value="' + escH(t) + '"></option>'; }).join('');
        dl.__tokSig = sig;
      }
    }
  }

  function ensureDraftBar() {
    if (!_draftWrapEl) _draftWrapEl = document.getElementById('msg-draft-wrap');
    if (!_draftWrapEl) {
      _draftWrapEl = document.createElement('div');
      _draftWrapEl.id = 'msg-draft-wrap';
      _draftWrapEl.className = 'hidden';
    }
    var mount = D.getView() === 'messages' ? queryInBox(_lastBoxEl, '#comms-draft-mount') : null;
    if (mount) {
      if (_draftWrapEl.parentNode !== mount) {
        try { mount.appendChild(_draftWrapEl); } catch (_) {}
      }
    } else if (!_draftWrapEl.parentNode) {
      try { document.body.appendChild(_draftWrapEl); } catch (_) {}
    }
    if (_draftWrapEl.style) {
      _draftWrapEl.style.position = '';
      _draftWrapEl.style.left = '';
      _draftWrapEl.style.right = '';
      _draftWrapEl.style.bottom = '';
      _draftWrapEl.style.top = '';
      _draftWrapEl.style.width = '';
      _draftWrapEl.style.zIndex = '';
    }
    if (_draftWrapEl.__pmBuilt !== true) {
      _draftWrapEl.innerHTML = draftBarHtml();
      _draftWrapEl.__pmBuilt = true;
      var sc = draftInput('#draft-scope');
      if (sc) sc.value = _draftScope;
      var tm = draftInput('#manual-msg-time');
      if (tm && !tm.value) tm.value = toLocalInputValue(nowIso());
    }
    if (typeof _draftWrapEl.addEventListener === 'function' && !_draftWrapEl.__pmBound) {
      _draftWrapEl.addEventListener('click', onDraftClick);
      _draftWrapEl.addEventListener('input', onDraftInput);
      _draftWrapEl.addEventListener('change', onDraftChange);
      _draftWrapEl.addEventListener('keydown', onDraftKeydown);
      _draftWrapEl.__pmBound = true;
    }
    applyDraftCollapse();
    renderDraftResult();
    syncManualPanelState();
    return _draftWrapEl;
  }

  function applyDraftCollapse() {
    if (!_draftWrapEl) return;
    if (_draftWrapEl.classList) _draftWrapEl.classList.toggle('draft-collapsed', _draftCollapsed);
    var body = draftInput('#draft-extra-body');
    if (body && body.classList) body.classList.toggle('hidden', _draftCollapsed);
    var tg = draftInput('#draft-toggle-btn');
    if (tg) tg.textContent = _draftCollapsed ? '展开' : '收起';
    var listBox = document.getElementById('task-list');
    if (listBox && listBox.classList) {
      listBox.classList.remove('msg-view-bar-collapsed');
    }
  }

  function setDraftLoading() {
    var btn = draftInput('#draft-gen-btn');
    var loading = !!_draftInFlight;
    if (btn) {
      btn.disabled = loading;
      btn.textContent = loading ? '生成中…' : '生成消息';
      if (btn.classList) btn.classList.toggle('loading', loading);
    }
  }

  function refreshDraftDatalist() {
    var dl = draftInput('#draft-person-list');
    if (!dl) return;
    var seen = Object.create(null), tokens = [];
    listAllEntries().forEach(function (e) {
      if (e && typeof e.person === 'string' && e.person && !hasOwn(seen, e.person)) {
        seen[e.person] = true; tokens.push(e.person);
      }
    });
    tokens.sort(function (a, b) { return a.localeCompare(b); });
    var sig = tokens.join('|');
    if (dl.__tokSig !== sig) {
      dl.innerHTML = tokens.map(function (t) { return '<option value="' + escH(t) + '"></option>'; }).join('');
      dl.__tokSig = sig;
    }
  }

  function renderDraftResult() {
    if (!_draftWrapEl) return;
    setDraftLoading();
    refreshDraftDatalist();
    applyDraftCollapse();

    var box = draftInput('#draft-result');
    if (!box) return;
    if (_draftErrorMsg) {
      box.innerHTML = '<div class="draft-error">' + escH(_draftErrorMsg) + '</div>';
      return;
    }
    if (!_draftState || !Array.isArray(_draftState.list) || !_draftState.list.length) {
      box.innerHTML = '<div class="draft-hint pd-muted">输入目标人物与目标事务后点击「生成消息」，将按历史对话风格生成 3 条可直接发送的候选。</div>';
      return;
    }

    var targetVal = '', taskVal = '';
    var tInp = draftInput('#draft-target'), kInp = draftInput('#draft-task');
    targetVal = tInp && typeof tInp.value === 'string' ? tInp.value : _draftTargetVal;
    taskVal = kInp && typeof kInp.value === 'string' ? kInp.value : _draftTaskVal;
    var curTarget = normalizePersonKeySafe(targetVal);
    var snap = _draftState.resultFor || { person: '', task: '' };
    var isDrifted = curTarget !== snap.person;
    var clearBarHtml = '<div class="draft-result-bar"><span class="draft-result-cnt">AI 起草结果（' + _draftState.list.length + ' 条）</span>' +
      '<button type="button" class="pd-btn sm draft-clear-btn" data-draft-act="clear-result" title="一键清空当前起草结果">清空结果</button></div>';

    if (isDrifted) {
      box.innerHTML = clearBarHtml + '<div class="draft-drift-bar">当前输入人物与下列候选的目标（@' + escH(snap.person) + '）不一致，旧候选已隐藏。' +
        '<button type="button" class="pd-btn sm" data-draft-act="regen">按当前输入重新生成</button></div>';
      return;
    }

    var taskDrift = !!(taskVal.trim() && String(snap.task || '').trim()) && taskVal.trim() !== String(snap.task || '').trim();
    var html = clearBarHtml + (taskDrift
      ? '<div class="draft-task-drift">候选针对的事务描述：' + escH(snap.task) + '（当前事务描述已修改，不影响归属人物）</div>'
      : '');
    html += _draftState.list.map(function (c, idx) {
      var text = c && typeof c.text === 'string' ? c.text : '';
      var label = c && c.label ? c.label : ('候选 ' + (idx + 1));
      var key = idx + ':' + hashOfText(text);
      var saved = !!(_draftState.savedKeys && hasOwn(_draftState.savedKeys, key));
      var body = '';
      if (_draftCandEditingIdx === idx) {
        body = '<textarea id="draft-cand-edit-text" class="draft-cand-edit-text" data-draft-edit-text="1" data-idx="' + idx + '" rows="4">' + escH(_draftCandEditText) + '</textarea>' +
          '<div class="draft-cand-acts">' +
          '<button type="button" class="pd-btn sm primary" data-draft-act="edit-save" data-idx="' + idx + '">保存</button>' +
          '<button type="button" class="pd-btn sm" data-draft-act="edit-cancel" data-idx="' + idx + '">取消</button></div>';
      } else {
        body = '<div class="draft-cand-text">' + escH(text) + '</div>' +
          '<div class="draft-cand-acts">' +
          '<button type="button" class="pd-btn sm" data-draft-act="copy" data-idx="' + idx + '">复制</button>' +
          '<button type="button" class="pd-btn sm" data-draft-act="edit" data-idx="' + idx + '">编辑</button>' +
          '<button type="button" class="pd-btn sm primary" data-draft-act="save" data-idx="' + idx + '"' + (saved ? ' disabled' : '') + '>' + (saved ? '已存为对话' : '存为对话') + '</button>' +
          (saved ? '<span class="draft-saved-badge">已存入消息库</span>' : '') +
          '</div>';
      }
      return '<div class="draft-cand" data-idx="' + idx + '">' +
        '<div class="draft-cand-head"><span class="draft-cand-label">' + escH(label) + '</span>' +
        '<span class="draft-cand-for">目标：@' + escH(snap.person) + ' · 目标事务：' + escH(snap.task) + '</span></div>' +
        body + '</div>';
    }).join('');
    box.innerHTML = html;
  }

  function clearDraftResult() {
    ++_draftSeq;
    _draftInFlight = null;
    _draftState = null;
    _draftErrorMsg = '';
    _draftCandEditingIdx = -1;
    _draftCandEditText = '';
    setDraftErrorText('');
    setDraftLoading();
    renderDraftResult();
    toast('已清空起草结果');
  }

  function setDraftErrorText(msg) {
    var el = draftInput('#draft-err');
    if (el) el.textContent = msg || '';
  }

  function generateDraft() {
    _draftOpen = true;
    ensureDraftBar();
    syncDraftBarVisibilityOnly();
    var tInp = draftInput('#draft-target');
    var kInp = draftInput('#draft-task');
    var scInp = draftInput('#draft-scope');
    var rawTarget = tInp && typeof tInp.value === 'string' ? tInp.value : _draftTargetVal;
    var taskVal = String((kInp && typeof kInp.value === 'string' ? kInp.value : _draftTaskVal) || '').trim();
    var scope = (scInp && scInp.value) || _draftScope || 'auto';
    if (SCOPE_VALUES.indexOf(scope) < 0) scope = 'auto';
    _draftScope = scope;

    var target = normalizePersonKeySafe(rawTarget);
    if (!target || !taskVal) {
      var errMsg = !target ? '请输入有效的目标人物' : '请输入目标事务描述';
      setDraftErrorText(errMsg);
      toast(errMsg);
      var box = draftInput('#draft-result');
      if (box) box.innerHTML = '<div class="draft-hint draft-invalid">输入已变更，请重新生成</div>';
      return Promise.resolve();
    }
    setDraftErrorText('');

    var curToken = null;
    var targetInpRef = tInp;
    return Promise.resolve()
      .then(function () { return D.llmDetect(); })
      .catch(function () { return null; })
      .then(function (det) {
        if (!det || !det.hasKey) {
          toast('未配置模型 API，请先完成配置');
          openLlmConfig(draftInput('[data-llm-cfg]'));
          return null;
        }
        var seq = ++_draftSeq;
        curToken = Symbol('draft');
        _draftInFlight = { seq: seq, snapshot: { person: target, task: taskVal, scope: scope }, token: curToken };
        _draftErrorMsg = '';
        setDraftLoading();
        renderDraftResult();

        var prompt;
        try {
          var sel = C().selectStyleSamples(listAllEntries().filter(function (e) { return !isChatBlockEntry(e); }), { targetPerson: target, scope: scope }) || {};
          var samples = sel.samples || [];
          var personHitCount = Number(sel.personHitCount) || 0;
          var otherCount = Number(sel.otherCount) || 0;
          if (personHitCount === 0) toast('该人物暂无对话样本，将参考通用/全局风格');
          prompt = C().buildMessageDraftPrompt({
            targetPerson: target,
            taskText: taskVal,
            samples: samples,
            personHitCount: personHitCount,
            otherCount: otherCount,
            scope: scope
          });
        } catch (err) {
          throw new Error('构造起草提示词失败：' + ((err && err.message) || err));
        }
        return D.llmSummarize({ prompt: prompt }).then(function (r) {
          if (seq !== _draftSeq) return; // 被更新请求取代：静默丢弃
          if (!_draftInFlight || _draftInFlight.token !== curToken) return;
          var curRaw = targetInpRef && typeof targetInpRef.value === 'string'
            ? targetInpRef.value
            : (draftInput('#draft-target') ? draftInput('#draft-target').value : _draftTargetVal);
          var curTarget = normalizePersonKeySafe(curRaw);
          if (curTarget !== target) {
            toast('目标人物已变更，已忽略旧结果');
            renderDraftResult();
            return;
          }
          if (!r || r.error) {
            _draftState = null;
            _draftCandEditingIdx = -1;
            _draftErrorMsg = '生成失败：' + ((r && r.error) || '模型未返回内容');
            renderDraftResult();
            return;
          }
          var cands = [];
          try { cands = C().parseDraftCandidates(r.text) || []; } catch (_) { cands = []; }
          if (!cands.length) {
            _draftState = null;
            _draftCandEditingIdx = -1;
            _draftErrorMsg = '未解析出有效候选，请重试';
            renderDraftResult();
          } else {
            _draftState = {
              resultFor: { person: target, task: taskVal },
              list: cands,
              savedKeys: Object.create(null)
            };
            _draftCandEditingIdx = -1;
            _draftErrorMsg = '';
            renderDraftResult();
          }
        });
      })
      .catch(function (err) {
        if (curToken && (_draftInFlight == null || _draftInFlight.token !== curToken)) return; // 已作废/被取代请求的迟到异常静默忽略
        _draftErrorMsg = '生成失败：' + ((err && err.message) || String(err));
        toast('消息生成失败：' + ((err && err.message) || err));
        renderDraftResult();
      })
      .then(function () {
        // 统一 finally：仅当仍是本次在途请求时清除并复位 loading
        if (_draftInFlight && curToken && _draftInFlight.token === curToken) _draftInFlight = null;
        setDraftLoading();
      });
  }

  function getDraftCandidateEditValue(idx) {
    var ta = draftInput('#draft-cand-edit-text');
    if (ta && typeof ta.value === 'string') return ta.value;
    return _draftCandEditText;
  }

  function saveDraftCandidateEdit(idx) {
    if (!_draftState || !Array.isArray(_draftState.list) || !_draftState.list[idx]) return;
    var v = String(getDraftCandidateEditValue(idx) || '').trim();
    if (!v) { toast('候选内容不能为空'); return; }
    _draftState.list[idx].text = v.slice(0, 2000);
    _draftCandEditingIdx = -1;
    _draftCandEditText = '';
  }

  function saveDraftCandidate(idx) {
    if (!_draftState || !Array.isArray(_draftState.list) || !_draftState.list[idx]) return;
    var cand = _draftState.list[idx];
    var text = String(cand.text || '').trim();
    if (!text) { toast('候选内容不能为空'); return; }
    var key = idx + ':' + hashOfText(text);
    if (_draftState.savedKeys && hasOwn(_draftState.savedKeys, key)) {
      toast('已保存过该条');
      return;
    }
    var person = _draftState.resultFor.person;
    var now = nowIso();
    var rawEntry = {
      id: genId(),
      person: person,
      kind: 'dialogue',
      text: text.slice(0, 20000),
      occurred_at: now,
      tags: [],
      related: [],
      direction: 'me',
      speaker: selfDisplayName() || '我'
    };
    var ok = saveNewPersonEntry(rawEntry);
    if (ok === true) {
      _draftState.savedKeys[key] = true;
      toast('已存为对话');
      renderDraftResult();
      D.refreshList();
    } else {
      // 写锁失败等：不置 savedKeys、不禁用按钮
      renderDraftResult();
    }
  }

  function bringIntoDraft(text, person) {
    _draftOpen = true;
    ensureDraftBar();
    setCmpTab('ai');
    var taskInp = draftInput('#draft-task');
    var val = String(text == null ? '' : text).slice(0, 200);
    if (taskInp) { taskInp.value = val; taskInp.focus && taskInp.focus(); }
    _draftTaskVal = val;
    if (person) {
      var targetInp = draftInput('#draft-target');
      if (targetInp && !targetInp.value && !_draftInFlight) targetInp.value = person;
    }
    renderDraftResult();
    syncDraftBarVisibilityOnly();
    toast('已带入起草浮层');
  }

  function onDraftClick(e) {
    var target = e && e.target;
    var wrap = _draftWrapEl;
    if (!target || !wrap) return;
    var cmpBtn = findUp(target, function (el) { return getData(el, 'cmpTab') !== undefined; }, wrap);
    if (cmpBtn) {
      setCmpTab(String(getData(cmpBtn, 'cmpTab')));
      return;
    }
    var dirBtn = findUp(target, function (el) { return getData(el, 'manualDir') !== undefined; }, wrap);
    if (dirBtn) {
      _manualDir = getData(dirBtn, 'manualDir') === 'me' ? 'me' : 'other';
      syncManualPanelState();
      return;
    }
    var mActEl = findUp(target, function (el) { return getData(el, 'msgAct') !== undefined; }, wrap);
    if (mActEl) {
      var _mActV = String(getData(mActEl, 'msgAct'));
      if (_mActV === 'manual-send') submitManualMessage();
      else if (_mActV === 'close-draft-pop') closeDraftFab();
      return;
    }
    var cfg = findUp(target, isCfgBtn, wrap);
    if (cfg) {
      if (e && e.preventDefault) e.preventDefault();
      openLlmConfig(cfg);
      return;
    }
    var actEl = findUp(target, function (el) { return getData(el, 'draftAct') !== undefined; }, wrap);
    if (!actEl) {
      // 兼容直接按 id 派发的生成按钮事件
      if (elId(target) === 'draft-gen-btn') generateDraft();
      else if (elId(target) === 'draft-toggle-btn') toggleDraftCollapsed();
      return;
    }
    var act = String(getData(actEl, 'draftAct'));
    var idxRaw = getData(actEl, 'idx');
    var idx = idxRaw !== undefined ? Number(idxRaw) : -1;

    if (act === 'toggle') toggleDraftCollapsed();
    else if (act === 'clear-result') clearDraftResult();
    else if (act === 'gen' || act === 'regen') generateDraft();
    else if (act === 'copy') {
      if (_draftState && _draftState.list[idx]) copyTextSafe(_draftState.list[idx].text);
    } else if (act === 'edit') {
      if (_draftState && _draftState.list[idx]) {
        _draftCandEditingIdx = idx;
        _draftCandEditText = _draftState.list[idx].text;
        renderDraftResult();
        var ta = draftInput('#draft-cand-edit-text');
        if (ta && ta.focus) { try { ta.focus(); } catch (_) {} }
      }
    } else if (act === 'edit-save') {
      saveDraftCandidateEdit(idx);
      renderDraftResult();
    } else if (act === 'edit-cancel') {
      _draftCandEditingIdx = -1;
      _draftCandEditText = '';
      renderDraftResult();
    } else if (act === 'save') {
      saveDraftCandidate(idx);
    }
  }

  function toggleDraftCollapsed() {
    _draftCollapsed = !_draftCollapsed;
    applyDraftCollapse();
    syncDraftBarPosition();
  }

  function onDraftInput(e) {
    var t = e && e.target;
    if (!t) return;
    var id = elId(t);
    if (id === 'draft-target') {
      _draftTargetVal = typeof t.value === 'string' ? t.value : '';
      if (_draftInFlight && normalizePersonKeySafe(_draftTargetVal) !== _draftInFlight.snapshot.person) {
        ++_draftSeq;
        _draftInFlight = null;
        setDraftLoading();
        renderDraftResult();
        return;
      }
      renderDraftResult();
      return;
    }
    if (id === 'draft-task') {
      _draftTaskVal = typeof t.value === 'string' ? t.value : '';
      renderDraftResult();
      return;
    }
    if ((t.getAttribute && t.getAttribute('data-draft-edit-text') !== null) || getData(t, 'draftEditText') !== undefined || id === 'draft-cand-edit-text') {
      _draftCandEditText = typeof t.value === 'string' ? t.value : '';
    }
  }

  function onDraftChange(e) {
    var t = e && e.target;
    if (!t) return;
    if (elId(t) === 'draft-scope') {
      var v = t.value;
      if (SCOPE_VALUES.indexOf(v) >= 0) _draftScope = v;
    }
  }

  function syncDraftBarPosition() {
    var wrap = _draftWrapEl || document.getElementById('msg-draft-wrap');
    if (wrap && wrap.style) wrap.style.position = '';
  }

  function syncDraftBarVisibilityOnly() {
    var wrap = _draftWrapEl || document.getElementById('msg-draft-wrap');
    var v = D.getView();
    var baseReady = v === 'messages' && !isDrawerOpen() && !isImportModalOpen();
    var popVisible = baseReady && _draftOpen;
    if (v === 'messages' && wrap) {
      var mount = queryInBox(document.getElementById('task-list'), '#comms-draft-mount');
      if (mount && wrap.parentNode !== mount) {
        try { mount.appendChild(wrap); } catch (_) {}
      }
      if (wrap.style) wrap.style.position = '';
    }
    if (wrap && wrap.classList) {
      wrap.classList.toggle('hidden', !popVisible);
      wrap.classList.toggle('fab-pop', popVisible);
    }
    var fab = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('comms-fab-btn') : null;
    if (fab && fab.classList) fab.classList.toggle('hidden', !(baseReady && !_draftOpen));
    var listBox = document.getElementById('task-list');
    if (listBox && listBox.classList) listBox.classList.remove('msg-view-bar-collapsed');
    applyDraftCollapse();
  }

  function selectConversationToken(token) {
    var p = '';
    if (token) p = normalizePersonKeySafe(String(token)) || String(token).trim().replace(/^@+/, '');
    if (_msgFilter.person !== p) {
      _msgFilter.person = p;
      _manualDir = 'other';
      _profileQuickText = '';
      _shortSumEditingFor = '';
      _shortSumInputText = '';
    }
    _msgScope = { type: 'all', value: '' };
    _groupEditor = null; _quickMeta = null;
    _expandedBlocks = Object.create(null);
    _msgViewMode = p ? 'overview' : 'stream';
    _streamBackMode = p ? 'overview' : 'none';
    _msgFilter.limit = 150;
    if (D.getView() === 'messages' && _lastBoxEl) {
      if (_lastBoxEl.__pmCommsBuilt !== true || !queryInBox(_lastBoxEl, '.comms-wrap') || !queryInBox(_lastBoxEl, '#comms-overview')) renderMessagesInto(_lastBoxEl);
      else refreshMsgListOnly(_lastBoxEl);
      if (_msgViewMode === 'stream') scrollMsgStreamToBottom(_lastBoxEl);
    }
  }

  function onViewMaybeChanged(prevView, nextView) {
    if (prevView === nextView) {
      _lastSeenView = nextView;
      syncForView(nextView);
      return;
    }
    _lastSeenView = prevView;
    syncForView(nextView);
  }

  function syncForView(view) {
    var v = view || D.getView() || 'today';
    var prev = _lastSeenView;
    if (prev !== undefined && prev !== v) {
      if (isDrawerOpen()) closeDrawer({ fromViewChange: true });
      // E-17 定稿：切离 messages 再切回保留用户筛选（人物/标签/关键词/排序），仅把分页 limit 复位为 150
      if (prev === 'messages') {
        _msgFilter.limit = 150;
        if (_lastBoxEl) _lastBoxEl.__pmCommsBuilt = false;
      }
      _msgSkeletonDirty = true;
    }
    _lastSeenView = v;
    syncDraftBarVisibilityOnly();
    if (v === 'messages' && !isDrawerOpen()) {
      ensureDraftBar();
      refreshDraftDatalist();
    }
  }

  // ---------------- 初始化与公开 api ----------------
  function init(deps) {
    deps = deps || {};
    Object.keys(D).forEach(function (k) {
      if (deps[k] !== undefined && deps[k] !== null) D[k] = deps[k];
    });
    ensureDrawerDom();
    if (D.getView() === 'messages' && _lastBoxEl) {
      try { if (!_lastBoxEl.querySelector('.comms-wrap')) renderMessagesInto(_lastBoxEl); } catch (_) {}
    }
    ensureDraftBar();
    if (!_inited && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('personui:select-conversation', function (ev) {
        var detail = ev && ev.detail ? ev.detail : {};
        selectConversationToken(detail.token);
      });
      _inited = true;
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !_winBound) {
      window.addEventListener('resize', function () { syncDraftBarPosition(); });
      window.addEventListener('beforeunload', function () {
        try { if (isDrawerOpen()) flushComposerDraft(); } catch (_) {}
      });
      _winBound = true;
    }
    syncForView(D.getView());
    if (isDrawerOpen()) refreshDrawer();
  }

  var api = {
    init: init,
    openDrawer: openDrawer,
    closeDrawer: closeDrawer,
    isDrawerOpen: isDrawerOpen,
    refreshDrawer: refreshDrawer,
    renderMessagesInto: renderMessagesInto,
    onViewMaybeChanged: onViewMaybeChanged,
    syncForView: syncForView,
    handleEscapeCapture: handleEscapeCapture,
    blockPasteIfInside: blockPasteIfInside,
    openPersonFromToken: openPersonFromToken,
    openLlmConfig: openLlmConfig,
    flushComposerDraft: flushComposerDraft
  };

  window.PersonUI = api;
})();
