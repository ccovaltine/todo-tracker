const { app, BrowserWindow, ipcMain, protocol, shell, net, session, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const DATA_FILE = () => path.join(app.getPath('userData'), 'data.json');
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
    const oldDir = path.join(app.getPath('appData'), '事项追踪');
    const newDir = app.getPath('userData');
    const oldData = path.join(oldDir, 'data.json');
    const newData = path.join(newDir, 'data.json');
    if (fs.existsSync(oldData) && !fs.existsSync(newData)) {
      fs.cpSync(oldDir, newDir, { recursive: true });
    }
  } catch (e) { /* 迁移失败则按全新数据启动 */ }
})();

// ---- 数据持久化 ----
function loadData() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE(), 'utf-8'));
  } catch (e) {
    return { tasks: [] };
  }
}

function saveData(data) {
  const file = DATA_FILE();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, file); // 原子写入，避免写一半损坏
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

app.whenReady().then(() => {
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
  ipcMain.handle('data:save', (_e, data) => { saveData(data); return true; });
  ipcMain.handle('file:saveAttachment', (_e, { name, mime, bytes }) => saveAttachment(name, mime, bytes));
  ipcMain.handle('file:openAttachment', (_e, storedName) => {
    shell.openPath(path.join(ATTACH_DIR(), path.basename(String(storedName))));
  });
  ipcMain.handle('file:revealAttachment', (_e, storedName) => {
    shell.showItemInFolder(path.join(ATTACH_DIR(), path.basename(String(storedName))));
  });
  ipcMain.handle('file:deleteAttachment', (_e, storedName) => {
    try { fs.unlinkSync(path.join(ATTACH_DIR(), path.basename(String(storedName)))); return true; } catch (e) { return false; }
  });
  // 孤儿附件清扫：删除目录中未被 keep 名单引用的文件（历史删除未连带的残留）
  ipcMain.handle('file:sweepAttachments', (_e, keep) => {
    const keepSet = new Set((keep || []).map(String));
    let removed = 0;
    try {
      for (const f of fs.readdirSync(ATTACH_DIR())) {
        if (keepSet.has(f)) continue;
        try { fs.unlinkSync(path.join(ATTACH_DIR(), f)); removed++; } catch (e) { /* 占用等，跳过 */ }
      }
    } catch (e) { /* 目录不存在 */ }
    return removed;
  });
  ipcMain.handle('win:titleBar', (e, { color, symbolColor }) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      if (win) win.setTitleBarOverlay({ color, symbolColor });
    } catch (err) { /* 平台不支持时忽略 */ }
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
  ipcMain.handle('llm:detect', () => {
    const manual = readEnvCfg(SETTINGS_FILE());
    if (manual) return { ...manual, source: '手动配置' };
    // CC-Switch 切换供应商时会重写 ~/.claude/settings.json 的 env，读它即可始终跟随当前选择
    const det = readEnvCfg(path.join(os.homedir(), '.claude', 'settings.json'));
    if (!det) return null;
    return { ...det, source: fs.existsSync(path.join(os.homedir(), '.cc-switch')) ? 'CC-Switch' : 'Claude Code' };
  });
  ipcMain.handle('llm:writeConfig', (_e, { base, key, model }) => {
    try {
      const file = SETTINGS_FILE();
      if (!base || !key) { // 清空 = 删除配置文件，恢复自动检测
        try { fs.unlinkSync(file); } catch (e) { /* 本就不存在 */ }
        return { ok: true };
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

  // Anthropic 兼容 /v1/messages；key 只在主进程使用，不进渲染进程日志
  ipcMain.handle('llm:summarize', async (_e, { base, key, model, prompt }) => {
    const apiKey = String(key || '');
    if (!apiKey) return { error: '缺少 API Key' };
    let timer = null;
    try {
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

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
