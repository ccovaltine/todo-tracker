const { app, BrowserWindow, ipcMain, protocol, shell, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const DATA_FILE = () => path.join(app.getPath('userData'), 'data.json');
const ATTACH_DIR = () => path.join(app.getPath('userData'), 'attachments');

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
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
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
      nodeIntegration: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  return win;
}

app.whenReady().then(() => {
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
  ipcMain.handle('win:titleBar', (e, { color, symbolColor }) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      if (win) win.setTitleBarOverlay({ color, symbolColor });
    } catch (err) { /* 平台不支持时忽略 */ }
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
