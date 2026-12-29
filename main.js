const { app, BrowserWindow, ipcMain, protocol, shell, net, session, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const DATA_FILE = () => path.join(app.getPath('userData'), 'data.json');
// 每月全量备份目录：userData\backups\YYYY-MM（只写备份目录，绝不对真实数据目录做任何删除）
const BACKUP_DIR = () => path.join(app.getPath('userData'), 'backups');
// 模型 API 手动配置：独立 settings.json，与 Claude Code 的 ~/.claude/settings.json 同构（env.* 命名）
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const ATTACH_DIR = () => path.join(app.getPath('userData'), 'attachments');
const SUM_DIR = () => path.join(app.getPath('userData'), 'summaries');
// 窗口状态：记住上次大小/位置/最大化，下次启动原样恢复
const WIN_STATE_FILE = () => path.join(app.getPath('userData'), 'window-state.json');
function loadWinState() {
  try {
    const s = JSON.parse(fs.readFileSync(WIN_STATE_FILE(), 'utf-8'));
    if (![s.x, s.y, s.width, s.height].every(Number.isFinite)) return null;
    // 多显示器安全：保存的位置必须仍落在某块屏幕的工作区内（比如拔掉了外接屏），否则回默认
    const onScreen = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return s.x >= a.x && s.y >= a.y && s.x < a.x + a.width && s.y < a.y + a.height;
    });
    if (!onScreen) return null;
    return { x: s.x, y: s.y, width: Math.max(980, s.width), height: Math.max(640, s.height), maximized: !!s.maximized };
  } catch (e) { return null; }
}

// 应用更名（事项追踪 → 迹序）：userData 目录随 productName 变化，首次启动时迁移旧数据
// 注意 Electron 可能在 main.js 执行前就创建好新目录（缓存等），因此以 data.json 是否存在为准
(function migrateOldDir() {
  try {
    // 显式指定 --user-data-dir（测试/沙盒/多配置）时不做旧目录迁移
    if (process.argv.some((a) => String(a).startsWith('--user-data-dir'))) return;
    const oldDir = path.join(app.getPath('appData'), '事项追踪');
    const newDir = app.getPath('userData');
    const marker = path.join(newDir, '.legacy-dir-migrated'); // 迁移标记：用户手动删 data.json 重置时也不“复活”旧数据
    const oldData = path.join(oldDir, 'data.json');
    const newData = path.join(newDir, 'data.json');
    if (fs.existsSync(marker) || fs.existsSync(newData) || !fs.existsSync(oldData)) return;
    fs.mkdirSync(newDir, { recursive: true });
    // 只拷用户数据（不含 Cache/GPUCache/Local Storage 等浏览器缓存文件）
    for (const f of ['settings.json', 'window-state.json']) {
      const s = path.join(oldDir, f);
      if (fs.existsSync(s)) fs.copyFileSync(s, path.join(newDir, f));
    }
    for (const sub of ['attachments', 'summaries']) {
      const s = path.join(oldDir, sub), d = path.join(newDir, sub);
      if (fs.existsSync(s)) fs.cpSync(s, d, { recursive: true });
    }
    // 提交点：附件/设置全部就绪后才落位 data.json，避免半截目录被当作已迁移数据
    const migrateTmp = newData + '.migrate-tmp';
    fs.copyFileSync(oldData, migrateTmp);
    fs.renameSync(migrateTmp, newData);
    fs.writeFileSync(marker + '.tmp', new Date().toISOString(), 'utf-8');
    fs.renameSync(marker + '.tmp', marker);
  } catch (e) { console.error('[迹序] 旧数据目录迁移未完成：', e); }
})();

// ---- 数据持久化 ----
function backupStampCompact(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
// 以 COPYFILE_EXCL 复制一份永不覆盖的唯一现场副本；重名时换随机 hex 重试
function copyDataFileUnique(tag) {
  const src = DATA_FILE();
  let lastErr = null;
  for (let i = 0; i < 10; i++) {
    const dst = `${src}.${tag}-${backupStampCompact()}-${crypto.randomBytes(2).toString('hex')}.bak`;
    try {
      fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
      return { path: dst, error: null };
    } catch (e) {
      lastErr = e;
      if (!e || e.code !== 'EEXIST') break;
    }
  }
  return { path: null, error: (lastErr && lastErr.message) || String(lastErr) };
}
const TRANSIENT_READ_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
function stripBomStr(raw) { const s = String(raw); return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s; }
function parseJsonStripBom(raw) { return JSON.parse(stripBomStr(raw)); }
async function loadData() {
  let raw, lastErr = null;
  // 启动瞬间可能撞上上一实例刚退出或杀毒软件扫描造成的短暂文件占用：仅对瞬时锁做非阻塞有界重试
  for (let attempt = 0; attempt <= 5; attempt++) {
    try {
      raw = fs.readFileSync(DATA_FILE(), 'utf-8');
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      if (e && e.code === 'ENOENT') return { ok: true, data: null };
      if (!TRANSIENT_READ_CODES.has(e && e.code) || attempt === 5) break;
      await sleepMs(120);
    }
  }
  if (lastErr) {
    const b = copyDataFileUnique('corrupt');
    let message = (lastErr && lastErr.message) || String(lastErr);
    if (!b.path) message += `（现场备份失败：${b.error}）`;
    return { ok: false, error: { code: String((lastErr && lastErr.code) || 'READ_ERROR'), message, corruptBackupPath: b.path } };
  }
  try {
    const parsed = parseJsonStripBom(raw);
    if (parsed === null) {
      const b = copyDataFileUnique('corrupt');
      const message = 'data.json 内容为 null，不是有效的数据对象，已按异常文件保护原文件' + (!b.path ? `（现场备份失败：${b.error}）` : '');
      return { ok: false, error: { code: 'NULL_DATA_FILE', message, corruptBackupPath: b.path } };
    }
    return { ok: true, data: parsed };
  } catch (e) {
    const b = copyDataFileUnique('corrupt');
    let message = (e && e.message) || String(e);
    if (!b.path) message += `（损坏文件备份失败：${b.error}）`;
    return { ok: false, error: { code: String((e && e.code) || 'JSON_PARSE_ERROR'), message, corruptBackupPath: b.path } };
  }
}

function saveData(data) {
  const file = DATA_FILE();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, file); // 原子写入，避免写一半损坏
}

/* ================= 每月全量备份（含 attachments / summaries / settings） ================= */
// 规则：每个月自动完整备份一次到 backups\YYYY-MM；月内手动备份覆盖刷新该月文件夹；历史月份永不自动删除。
// 安全约束：
// 1) 对线上目录（data.json / attachments / summaries）只读不写，全部用 fs.copyFileSync 独立物理复制（不用硬链接）；
// 2) 所有新文件先写进 backups\ 下的隐藏暂存子目录，校验通过后再原子改名落位，绝不留下半截备份；
// 3) rmSync 只允许作用于 backups\ 正下方、且名字严格匹配“本次暂存目录”正则的条目，绝不删任何正式备份目录。
function monthLocalStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const BACKUP_MONTH_RE = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const BACKUP_PRE_RE = /^pre-restore-\d{4}-\d{2}-\d{2}-\d{6}$/;
const BACKUP_ID_RE = /^(\d{4}-(?:0[1-9]|1[0-2])|pre-restore-\d{4}-\d{2}-\d{2}-\d{6})$/;
// 只允许删除 backups\ 正下方、点号开头的隐藏暂存目录（.building-* / .old-*），永不匹配任何正式备份文件夹
const BACKUP_TMP_RE = /^\.(?:building|old)-[0-9a-zA-Z-]+$/;

function safeRemoveBackupEntry(name) {
  if (!BACKUP_TMP_RE.test(name)) return false;
  const root = path.resolve(BACKUP_DIR());
  const full = path.resolve(root, name);
  if (path.dirname(full) !== root || path.basename(full) !== name) return false; // 双重确认未越出 backups 根目录
  try { fs.rmSync(full, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); return true; } catch (e) { return false; }
}

function copySubdirReadOnly(srcDir, dstDir, stats) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      copySubdirReadOnly(path.join(srcDir, ent.name), path.join(dstDir, ent.name), stats);
    } else if (ent.isFile()) {
      const s = path.join(srcDir, ent.name), d = path.join(dstDir, ent.name);
      fs.copyFileSync(s, d); // 独立物理复制，不与源文件共享 inode
      stats.bytes += fs.statSync(s).size;
      stats.copied++;
    }
  }
}

function readDirFileCount(dir) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) n += readDirFileCount(path.join(dir, ent.name));
    else if (ent.isFile()) n++;
  }
  return n;
}

function readBackupInfo(name) {
  try { return JSON.parse(fs.readFileSync(path.join(BACKUP_DIR(), name, 'backup-info.json'), 'utf-8')); }
  catch (e) { return null; }
}

function localStampCompact(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

let _backupRunning = false;
// 把当前线上数据完整复制为独立快照并落位到 backups\<folderName>（folderName 须为合法月度或 pre-restore 名称）
// opts.allowInvalidDataJson：仅用于「恢复前保险存档」——线上 data.json 已损坏时也要把原始字节逐字留存下来用于追溯/手工抢救，
// 绝不用 JSON.parse 阻断恢复本身；月度正式备份不传此项，继续拒绝把损坏 JSON 覆盖进月备。
function writeFullSnapshotSync(folderName, opts = {}) {
  const allowInvalidDataJson = !!opts.allowInvalidDataJson;
  const allowMissingDataJson = !!opts.allowMissingDataJson; // 仅用于线上本无 data.json 时的恢复前保险存档
  const root = BACKUP_DIR();
  const stamp = Date.now() + '-' + crypto.randomBytes(3).toString('hex');
  const tmpName = `.building-${folderName}-${stamp}`;
  const oldName = `.old-${folderName}-${stamp}`;
  const tmpDir = path.join(root, tmpName);
  const finalDir = path.join(root, folderName);
  fs.mkdirSync(root, { recursive: true });
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    // 1) 独立物理复制全部数据（data.json 以原始 Buffer 字节复制，不经过编码/序列化转换）
    const stats = { bytes: 0, copied: 0 };
    let dataBuf = null;
    if (fs.existsSync(DATA_FILE())) {
      dataBuf = fs.readFileSync(DATA_FILE());
      fs.writeFileSync(path.join(tmpDir, 'data.json'), dataBuf);
    } else if (!allowMissingDataJson) {
      throw new Error('data.json 尚不存在，无法建立完整备份');
    }
    for (const f of ['settings.json', 'window-state.json']) {
      const s = path.join(app.getPath('userData'), f);
      if (fs.existsSync(s)) { fs.copyFileSync(s, path.join(tmpDir, f)); stats.bytes += fs.statSync(s).size; }
    }
    copySubdirReadOnly(path.join(app.getPath('userData'), 'attachments'), path.join(tmpDir, 'attachments'), stats);
    copySubdirReadOnly(path.join(app.getPath('userData'), 'summaries'), path.join(tmpDir, 'summaries'), stats);

    // 2) 完整性校验：附件文件数必须与源目录完全一致；月度备份额外要求 data.json 为合法 JSON 且含 roots/tasks 数组
    if (!allowInvalidDataJson) {
      if (!dataBuf) throw new Error('data.json 不存在，已取消备份');
      let parsed = null;
      try { parsed = parseJsonStripBom(dataBuf.toString('utf-8')); } catch (e) { throw new Error('data.json 不是合法 JSON，已取消备份'); }
      if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.roots) && !Array.isArray(parsed.tasks))) {
        throw new Error('data.json 结构不完整（缺少有效的 roots/tasks 数组），已取消备份');
      }
    }
    const srcAttCount = readDirFileCount(path.join(app.getPath('userData'), 'attachments'));
    const bakAttCount = readDirFileCount(path.join(tmpDir, 'attachments'));
    if (srcAttCount !== bakAttCount) throw new Error(`附件数量校验不一致（源 ${srcAttCount} / 备份 ${bakAttCount}）`);

    const dataLen = dataBuf ? dataBuf.length : 0;
    const info = { id: folderName, month: BACKUP_MONTH_RE.test(folderName) ? folderName : undefined, kind: BACKUP_MONTH_RE.test(folderName) ? 'month' : 'pre-restore', at: new Date().toISOString(), dataBytes: dataLen, totalBytes: stats.bytes + dataLen, attachmentCount: bakAttCount };
    fs.writeFileSync(path.join(tmpDir, 'backup-info.json'), JSON.stringify(info, null, 2), 'utf-8');

    // 3) 落位：若目标已存在，先改名为 .old-* 暂存，再把新目录改名为正式目录，最后才清理 .old-*
    let hadOld = false;
    if (fs.existsSync(finalDir)) { fs.renameSync(finalDir, path.join(root, oldName)); hadOld = true; }
    try {
      fs.renameSync(tmpDir, finalDir);
    } catch (e) {
      if (hadOld && !fs.existsSync(finalDir)) { try { fs.renameSync(path.join(root, oldName), finalDir); } catch (_) {} }
      throw e;
    }
    if (hadOld) safeRemoveBackupEntry(oldName);
    return info;
  } catch (e) {
    safeRemoveBackupEntry(tmpName); // 只清理本次创建的隐藏暂存目录
    throw e;
  }
}

async function runFullBackup(month = monthLocalStr()) {
  if (!BACKUP_MONTH_RE.test(month)) return { ok: false, error: '非法月份' };
  if (_backupRunning) return { ok: false, busy: true, error: '已有备份任务正在进行中' };
  if (!fs.existsSync(DATA_FILE())) return { ok: false, error: 'data.json 尚不存在，暂无可备份数据' };
  _backupRunning = true;
  try {
    const info = writeFullSnapshotSync(month);
    // 不删除任何历史备份；仅顺带清理上次意外退出遗留的隐藏暂存目录
    for (const e of fs.readdirSync(BACKUP_DIR(), { withFileTypes: true })) {
      if (e.isDirectory() && BACKUP_TMP_RE.test(e.name)) safeRemoveBackupEntry(e.name);
    }
    return { ok: true, dir: path.join(BACKUP_DIR(), month), info };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  } finally {
    _backupRunning = false;
  }
}

function listBackupArchives() {
  const root = BACKUP_DIR();
  const curMonth = monthLocalStr();
  let out = [];
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || !BACKUP_ID_RE.test(e.name)) continue;
      const info = readBackupInfo(e.name);
      if (!info || !fs.existsSync(path.join(root, e.name, 'data.json'))) continue;
      out.push({
        id: e.name,
        kind: BACKUP_MONTH_RE.test(e.name) ? 'month' : 'pre-restore',
        at: info.at || '',
        attachmentCount: info.attachmentCount != null ? info.attachmentCount : 0,
        totalBytes: info.totalBytes || info.dataBytes || 0,
      });
    }
  } catch (e) { /* 目录不存在 */ }
  out.sort((a, b) => String(b.at).localeCompare(String(a.at)) || b.id.localeCompare(a.id));
  for (const it of out) {
    if (it.kind === 'month') it.label = it.id === curMonth ? `${it.id}（本月备份）` : `${it.id} 月度备份`;
    else it.label = `恢复前保险存档 · ${it.id.slice(12, 22)} ${it.id.slice(23, 25)}:${it.id.slice(25, 27)}`;
  }
  return out;
}

// 仅删除普通文件（不碰同名目录），任何异常都忽略；用于清理临时文件与新增总结
function safeUnlinkFile(p) {
  try {
    if (p && fs.existsSync(p) && fs.statSync(p).isFile()) fs.unlinkSync(p);
  } catch (_) {}
}

// 从指定备份恢复：先为当前线上数据建立「恢复前保险存档」，成功后才覆盖恢复；绝不删除线上多余附件文件
function restoreFromBackup(id) {
  id = String(id || '');
  if (!BACKUP_ID_RE.test(id)) return { ok: false, error: '非法备份标识', rolledBack: false, untouched: true, safetyId: null };
  const root = path.resolve(BACKUP_DIR());
  const srcDir = path.resolve(root, id);
  if (path.dirname(srcDir) !== root) return { ok: false, error: '路径越界', rolledBack: false, untouched: true, safetyId: null };
  if (_backupRunning) return { ok: false, error: '已有备份/恢复任务正在进行中，请稍候', rolledBack: false, untouched: true, safetyId: null };
  _backupRunning = true;
  let safetyId = null;
  let step2Started = false;
  let preSummaryNames = new Set();
  const tmpData = DATA_FILE() + '.restore-tmp';
  const tmpRollbackData = DATA_FILE() + '.rollback-tmp';
  const tmpSettings = SETTINGS_FILE() + '.restore-tmp';
  try {
    if (!fs.existsSync(path.join(srcDir, 'data.json'))) throw new Error('所选备份中缺少 data.json');
    const srcDataRaw = fs.readFileSync(path.join(srcDir, 'data.json'), 'utf-8');
    const parsed = parseJsonStripBom(srcDataRaw);
    if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.roots) && !Array.isArray(parsed.tasks))) throw new Error('备份 data.json 结构不完整，已取消恢复');

    // 1) 恢复前保险存档（线上无 data.json 时也完整存档 settings/attachments/summaries；存档失败则中止恢复，保护现场）
    const hasOnlineData = fs.existsSync(DATA_FILE());
    {
      let candidateId = 'pre-restore-' + localStampCompact();
      let tick = Date.now();
      while (fs.existsSync(path.join(root, candidateId))) {
        tick += 1000; // 同一秒内连续恢复时顺延秒位，保证保险存档名唯一且格式合法
        candidateId = 'pre-restore-' + localStampCompact(new Date(tick));
      }
      writeFullSnapshotSync(candidateId, hasOnlineData
        ? { allowInvalidDataJson: true }
        : { allowInvalidDataJson: true, allowMissingDataJson: true });
      safetyId = candidateId;
    }

    // 进入第 2 步前记录线上既有 summary 文件名，并把第 3 步要提交的 data.json 临时文件提前写盘
    try {
      for (const ent of fs.readdirSync(SUM_DIR(), { withFileTypes: true })) {
        if (ent.isFile()) preSummaryNames.add(ent.name);
      }
    } catch (e) { /* summaries 目录不存在视为空 */ }
    fs.writeFileSync(tmpData, stripBomStr(srcDataRaw), 'utf-8'); // 写盘失败在此暴露（线上附属文件尚未改动）

    // 2) 附件与总结：先恢复附属文件（同名覆盖；备份之后新增的线上附件保留在磁盘上，不删）
    step2Started = true;
    const stats = { bytes: 0, copied: 0 };
    copySubdirReadOnly(path.join(srcDir, 'attachments'), ATTACH_DIR(), stats);
    copySubdirReadOnly(path.join(srcDir, 'summaries'), SUM_DIR(), stats);
    if (fs.existsSync(path.join(srcDir, 'settings.json'))) {
      fs.copyFileSync(path.join(srcDir, 'settings.json'), tmpSettings);
      fs.renameSync(tmpSettings, SETTINGS_FILE());
    }

    // 3) 最后提交点：原子替换 data.json（tmpData 已在第 2 步前写盘就绪）
    fs.renameSync(tmpData, DATA_FILE());
    return { ok: true, safetyId };
  } catch (e) {
    const errMsg = (e && e.message) || String(e);
    if (!step2Started) {
      // 第 2 步尚未开始：线上 data.json/settings.json/summaries/attachments 均未被本次恢复写入或覆盖
      safeUnlinkFile(tmpData);
      return { ok: false, error: errMsg, rolledBack: false, untouched: true, safetyId };
    }
    // 已进入第 2 步：依据 pre-restore 保险存档逐项回滚，任何一项失败都不能谎报 rolledBack:true
    let rollbackError = null;
    const rbStep = (fn) => {
      try { fn(); } catch (re) { if (!rollbackError) rollbackError = (re && re.message) || String(re); }
    };
    const snapDir = safetyId ? path.join(BACKUP_DIR(), safetyId) : '';
    rbStep(() => {
      const snapData = path.join(snapDir, 'data.json');
      if (safetyId && fs.existsSync(snapData)) {
        fs.copyFileSync(snapData, tmpRollbackData);
        fs.renameSync(tmpRollbackData, DATA_FILE());
      } else if (fs.existsSync(DATA_FILE())) {
        if (fs.statSync(DATA_FILE()).isFile()) fs.unlinkSync(DATA_FILE()); // 线上原本没有 data.json，删除本次提交出的文件
      }
    });
    rbStep(() => {
      const snapSettings = path.join(snapDir, 'settings.json');
      if (safetyId && fs.existsSync(snapSettings)) {
        fs.copyFileSync(snapSettings, tmpSettings);
        fs.renameSync(tmpSettings, SETTINGS_FILE());
      } else if (fs.existsSync(SETTINGS_FILE())) {
        fs.unlinkSync(SETTINGS_FILE()); // 线上原本无 settings.json：严格删除本次拷入的文件，失败计入 rollbackError
      }
    });
    rbStep(() => {
      const rbStats = { bytes: 0, copied: 0 };
      copySubdirReadOnly(path.join(snapDir, 'attachments'), ATTACH_DIR(), rbStats);
      copySubdirReadOnly(path.join(snapDir, 'summaries'), SUM_DIR(), rbStats);
    });
    // 清理第 2 步从备份新拷入的 summary：逐个独立容错并记入 rollbackError；同名目录跳过不删
    try {
      const srcSumm = path.join(srcDir, 'summaries');
      if (fs.existsSync(srcSumm)) {
        for (const ent of fs.readdirSync(srcSumm, { withFileTypes: true })) {
          if (!ent.isFile() || !ent.name.endsWith('.md') || preSummaryNames.has(ent.name)) continue;
          rbStep(() => {
            const fp = path.join(SUM_DIR(), ent.name);
            try {
              if (fs.existsSync(fp) && fs.statSync(fp).isFile()) fs.unlinkSync(fp);
            } catch (re) {
              if (!re || re.code !== 'ENOENT') throw re;
            }
          });
        }
      }
    } catch (re) {
      if (re && re.code !== 'ENOENT' && !rollbackError) rollbackError = (re && re.message) || String(re);
    }
    safeUnlinkFile(tmpData);
    safeUnlinkFile(tmpRollbackData);
    safeUnlinkFile(tmpSettings);
    const rolledBack = !rollbackError;
    return {
      ok: false, error: errMsg, rolledBack, untouched: false, safetyId,
      ...(rollbackError ? { rollbackError: String(rollbackError) } : {}),
    };
  } finally {
    _backupRunning = false;
  }
}

function getBackupStatus() {
  const root = BACKUP_DIR();
  const month = monthLocalStr();
  let months = [];
  try {
    months = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && BACKUP_MONTH_RE.test(e.name))
      .map((e) => e.name).sort().reverse();
  } catch (e) { /* 尚未建过备份目录 */ }
  const monthInfo = readBackupInfo(month);
  return { dir: root, month, monthDone: !!monthInfo, monthInfo, lastMonth: months[0] || null, monthsCount: months.length, backups: listBackupArchives() };
}

// ---- 附件 ----
function saveAttachment(name, mime, bytes) {
  const dir = ATTACH_DIR();
  fs.mkdirSync(dir, { recursive: true });
  const safe = String(name || '文件').replace(/[\\/:*?"<>|]/g, '_');
  const storedName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safe}`;
  fs.writeFileSync(path.join(dir, storedName), Buffer.from(bytes));
  return { storedName, name: safe, mime, size: bytes.byteLength };
}

// attach:// 协议：安全地向外渲染进程提供附件文件
protocol.registerSchemesAsPrivileged([
  { scheme: 'attach', privileges: { standard: false, stream: true, supportFetchAPI: true } }
]);

function createWindow() {
  const saved = loadWinState();
  const win = new BrowserWindow({
    width: saved ? saved.width : 1280,
    height: saved ? saved.height : 820,
    ...(saved ? { x: saved.x, y: saved.y } : {}), // 无存档时由系统默认居中
    minWidth: 980,
    minHeight: 640,
    title: '迹序',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    // 自绘标题栏：隐藏系统标题栏，保留原生最小化/最大化/关闭按钮（随主题换色）
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#ffffff', symbolColor: '#1f2329', height: 34 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false // 后台/最小化时定时器不节流：save() 防抖必须准时落盘，否则退出丢数据
    }
  });
  if (saved && saved.maximized) win.maximize(); // 上次是最大化则直接最大化打开
  // 关闭时记住窗口状态；最大化时记"正常态"边界（getNormalBounds），恢复时尺寸不被最大化串台
  win.on('close', () => {
    try {
      const b = win.getNormalBounds();
      fs.writeFileSync(WIN_STATE_FILE(), JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() }));
    } catch (e) { /* 状态写失败不影响退出 */ }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  return win;
}

// ---- 网络代理：企业网络下访问外部模型网关通常需走代理，
// 沿用 CC-Switch / Claude Code 环境里的 HTTPS_PROXY（含代理认证凭据）与 NO_PROXY ----
let _proxyAuth = null;
function setupProxyFromClaudeEnv() {
  try {
    const home = os.homedir();
    const env = (JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).env) || {};
    const proxy = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || '';
    if (!proxy) return;
    const u = new URL(proxy.includes('://') ? proxy : 'http://' + proxy);
    const bypass = String(env.NO_PROXY || env.no_proxy || '').split(/[,\s]+/).filter(Boolean).join(';');
    session.defaultSession.setProxy({
      proxyRules: `http=${u.host};https=${u.host}`,
      proxyBypassRules: bypass || '<local>',
    }).catch(() => {});
    if (u.username) _proxyAuth = { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password || '') };
  } catch (e) { /* 无该文件或未配置代理时忽略，走系统默认 */ }
}
app.on('login', (_wc, _details, authInfo, cb) => {
  if (authInfo.isProxy && _proxyAuth) { cb(_proxyAuth.user, _proxyAuth.pass); return; }
  cb();
});

// 单实例锁：重复双击快捷方式只唤起已有窗口，避免多开窗口并发写坏 data.json
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    } else {
      createWindow();
    }
  });
}

if (gotSingleInstanceLock) app.whenReady().then(() => {
  setupProxyFromClaudeEnv();
  protocol.handle('attach', (request) => {
    const storedName = decodeURIComponent(request.url.replace(/^attach:\/\//, ''));
    const filePath = path.join(ATTACH_DIR(), path.basename(storedName)); // basename 防目录穿越
    try {
      if (!fs.existsSync(filePath)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(filePath));
    } catch (e) {
      return new Response('Not found', { status: 404 });
    }
  });

  ipcMain.handle('data:load', () => loadData());
  ipcMain.handle('data:save', (_e, data) => {
    if (!(data !== null && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.roots) && Array.isArray(data.eventLog))) {
      throw new Error('非法 data:save 载荷，已拒绝写入');
    }
    saveData(data);
    return true;
  });
  // 关窗 beforeunload 同步落盘：必须同步消费并赋 returnValue，避免渲染端 sendSync 卡死
  if (typeof ipcMain.on === 'function') ipcMain.on('data:saveSync', (event, data) => {
    if (!(data !== null && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.roots) && Array.isArray(data.eventLog))) {
      event.returnValue = false;
      return;
    }
    try {
      saveData(data);
      event.returnValue = true;
    } catch (err) {
      console.error('[迹序] data:saveSync 写入失败：', err);
      event.returnValue = false;
    }
  });
  // M1 事件日志迁移前的一次性备份：默认 data.json.pre-migrate.bak；opts.unique 时生成唯一 repair 备份
  ipcMain.handle('data:backupPreMigrate', (_e, opts) => {
    try {
      const src = DATA_FILE();
      if (opts && opts.unique === true) {
        if (!fs.existsSync(src)) return { ok: false, error: '源数据文件不存在' };
        const b = copyDataFileUnique('repair');
        if (!b.path) return { ok: false, error: b.error || '备份失败' };
        return { ok: true, skipped: false, path: b.path };
      }
      const dst = src + '.pre-migrate.bak';
      if (fs.existsSync(dst)) return { ok: true, skipped: true };
      if (!fs.existsSync(src)) return { ok: true, skipped: true };
      fs.copyFileSync(src, dst);
      return { ok: true, skipped: false };
    } catch (e) { return { ok: false, error: e.message || String(e) }; }
  });
  ipcMain.handle('shell:openDataDir', async () => {
    try {
      const err = await shell.openPath(app.getPath('userData'));
      return err ? { ok: false, error: err } : { ok: true };
    } catch (e) { return { ok: false, error: e.message || String(e) }; }
  });
  ipcMain.handle('file:saveAttachment', (_e, { name, mime, bytes }) => saveAttachment(name, mime, bytes));
  ipcMain.handle('file:openAttachment', (_e, storedName) => {
    shell.openPath(path.join(ATTACH_DIR(), path.basename(String(storedName))));
  });
  ipcMain.handle('file:revealAttachment', (_e, storedName) => {
    shell.showItemInFolder(path.join(ATTACH_DIR(), path.basename(String(storedName))));
  });
  ipcMain.handle('file:deleteAttachment', (_e, storedName) => {
    if (!storedName) return false;
    try { fs.unlinkSync(path.join(ATTACH_DIR(), path.basename(String(storedName)))); return true; } catch (e) { return !!(e && e.code === 'ENOENT'); }
  });
  ipcMain.handle('win:titleBar', (e, { color, symbolColor }) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      if (win) win.setTitleBarOverlay({ color, symbolColor });
    } catch (err) { /* 平台不支持时忽略 */ }
  });
  // R4 引用胶囊点击外部链接：严格仅放行 http: / https:（拒绝 file: / javascript: 等）
  ipcMain.handle('shell:openExternal', async (_e, rawUrl) => {
    try {
      const u = new URL(String(rawUrl || ''));
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: '仅允许打开 http/https 链接' };
      await shell.openExternal(u.toString());
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message || String(e) }; }
  });

  // ---- 当日总结：按日期存为独立 Markdown 文件（summaries\YYYY-MM-DD.md）----
  const SAFE_DATE = /^\d{4}-\d{2}-\d{2}$/;
  ipcMain.handle('summary:list', () => {
    const out = {};
    try {
      fs.mkdirSync(SUM_DIR(), { recursive: true });
      for (const f of fs.readdirSync(SUM_DIR())) {
        const m = f.match(/^(\d{4}-\d{2}-\d{2})\.md$/);
        if (!m) continue;
        const txt = fs.readFileSync(path.join(SUM_DIR(), f), 'utf-8').trim();
        if (txt) out[m[1]] = txt;
      }
    } catch (e) { /* 目录不存在等按空处理 */ }
    return out;
  });
  ipcMain.handle('summary:write', (_e, date, text) => {
    if (_backupRunning) return false; // 恢复/备份临界期内拒绝写总结 md，避免与快照/回滚交错
    if (!SAFE_DATE.test(String(date))) return false;
    try {
      const dir = SUM_DIR();
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${date}.md`);
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, String(text), 'utf-8');
      fs.renameSync(tmp, file); // 与 data.json 同款原子写入
      return true;
    } catch (e) { return false; }
  });
  ipcMain.handle('summary:delete', (_e, date) => {
    if (_backupRunning) return false; // 与 summary:write 一致：备份/恢复临界期拒绝删总结文件
    if (!SAFE_DATE.test(String(date))) return false;
    try {
      const file = path.join(SUM_DIR(), `${date}.md`);
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return true; // 文件本就不存在也视为删除成功（幂等）
    } catch (e) { return false; }
  });
  ipcMain.handle('summary:reveal', (_e, date) => {
    if (!SAFE_DATE.test(String(date))) return false;
    try {
      fs.mkdirSync(SUM_DIR(), { recursive: true });
      shell.showItemInFolder(path.join(SUM_DIR(), `${date}.md`)); // 未生成时也会定位到文件夹
      return true;
    } catch (e) { return false; }
  });

  // ---- LLM 当日总结：配置检测（手动 settings.json 优先，其次 CC-Switch / Claude Code）与调用 ----
  // 两种配置文件同构（env.ANTHROPIC_*），共用一个解析器；手动配置存在时优先生效
  const readEnvCfg = (file) => {
    try {
      const env = (JSON.parse(fs.readFileSync(file, 'utf8')).env) || {};
      const key = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || '';
      const base = env.ANTHROPIC_BASE_URL || '';
      if (!key || !base) return null;
      return { base, key, model: env.ANTHROPIC_MODEL || env.ANTHROPIC_DEFAULT_SONNET_MODEL || '' };
    } catch (e) { return null; }
  };
  const detectLLMConfig = () => {
    const manual = readEnvCfg(SETTINGS_FILE());
    if (manual) return { ...manual, source: '手动配置' };
    // CC-Switch 切换供应商时会重写 ~/.claude/settings.json 的 env，读它即可始终跟随当前选择
    const det = readEnvCfg(path.join(os.homedir(), '.claude', 'settings.json'));
    if (!det) return null;
    return { ...det, source: fs.existsSync(path.join(os.homedir(), '.cc-switch')) ? 'CC-Switch' : 'Claude Code' };
  };
  // 只回非敏感字段给渲染进程（key 不进页面 JS 全局缓存）；Key 由主进程在 llm:summarize 内自行读取
  ipcMain.handle('llm:detect', () => {
    const det = detectLLMConfig();
    if (!det) return null;
    return { base: det.base, model: det.model, source: det.source, hasKey: !!det.key };
  });
  // 仅供「模型配置」弹窗预填手动配置文件里的 Key（不回自动检测来源的 Key）
  ipcMain.handle('llm:getManualConfig', () => readEnvCfg(SETTINGS_FILE()));
  ipcMain.handle('llm:writeConfig', (_e, { base, key, model }) => {
    try {
      const file = SETTINGS_FILE();
      if (!base || !key) { // 清空 = 删除配置文件，恢复自动检测
        try { fs.unlinkSync(file); return { ok: true }; } catch (e) { if (e && e.code === 'ENOENT') return { ok: true }; return { error: (e && e.message) || String(e) }; }
      }
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({
        env: {
          ANTHROPIC_BASE_URL: String(base),
          ANTHROPIC_AUTH_TOKEN: String(key),
          ANTHROPIC_MODEL: String(model || ''),
        }
      }, null, 2), 'utf-8');
      fs.renameSync(tmp, file); // 原子写入
      return { ok: true };
    } catch (e) { return { error: e.message || String(e) }; }
  });

  // Anthropic 兼容 /v1/messages；base/key/model 全部在主进程按当前配置实时解析，key 不经过渲染进程
  ipcMain.handle('llm:summarize', async (_e, { prompt }) => {
    const cfg = detectLLMConfig();
    if (!cfg || !cfg.key) return { error: '缺少 API Key 配置（请在右上角 ⚙ 中检查模型配置）' };
    const base = cfg.base, apiKey = cfg.key, model = cfg.model || 'glm-5.3';
    let timer = null;    try {
      const ctrl = new AbortController();
      timer = setTimeout(() => ctrl.abort(), 180000); // 模型网关可能较慢，给足 3 分钟
      const res = await net.fetch(String(base).replace(/\/+$/, '') + '/v1/messages', {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'authorization': 'Bearer ' + apiKey, // 兼容原生 Anthropic 与各家网关两种鉴权
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: String(model || 'glm-5.3'),
          max_tokens: 8192, // 思考型模型的思考也计入额度，给足余量避免正文被截断
          messages: [{ role: 'user', content: String(prompt) }],
        }),
      });
      const text = await res.text();
      if (!res.ok) return { error: `API ${res.status}: ${text.slice(0, 180)}` };
      const data = JSON.parse(text);
      const out = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      return out ? { text: out } : { error: '模型未返回内容' };
    } catch (e) {
      return { error: (e && e.name === 'AbortError') ? '请求超时（3 分钟）' : (e.message || String(e)) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  });

  // ---- 每月全量备份：每月自动备一次；月内手动备份覆盖当月；历史月份永久保留 ----
  ipcMain.handle('backup:status', () => getBackupStatus());
  ipcMain.handle('backup:now', () => runFullBackup());
  ipcMain.handle('backup:restore', (_e, id) => restoreFromBackup(id));
  ipcMain.handle('backup:openFolder', () => {
    try {
      fs.mkdirSync(BACKUP_DIR(), { recursive: true });
      return shell.openPath(BACKUP_DIR()); // 返回空串表示成功
    } catch (e) { return e.message || String(e); }
  });
  const tryMonthlyAutoBackup = async () => {
    try {
      const st = getBackupStatus();
      if (st.monthDone) return;
      const r = await runFullBackup();
      console.log('[backup] auto monthly backup:', r.ok ? 'ok -> ' + r.dir : r.error);
    } catch (e) { console.error('[backup] auto monthly backup failed:', e); }
  };
  setTimeout(tryMonthlyAutoBackup, 3000); // 避开启动渲染高峰，后台静默执行
  setInterval(tryMonthlyAutoBackup, 15 * 60 * 1000); // 检查跨月

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
