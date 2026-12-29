const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  // 关窗 beforeunload 时同步落盘，防止窗口销毁前异步消息未送达
  saveDataSync: (data) => ipcRenderer.sendSync('data:saveSync', data),
  // M1 迁移前一次性备份 data.json.pre-migrate.bak（已存在则跳过）；{ unique:true } 生成唯一 repair 备份
  backupPreMigrate: (opts) => ipcRenderer.invoke('data:backupPreMigrate', opts),
  openDataDir: () => ipcRenderer.invoke('shell:openDataDir'),
  // 每月全量备份（data.json + attachments + summaries + settings，独立复制存于 userData/backups/YYYY-MM）
  backupStatus: () => ipcRenderer.invoke('backup:status'),
  backupNow: () => ipcRenderer.invoke('backup:now'),
  backupRestore: (id) => ipcRenderer.invoke('backup:restore', id),
  backupOpenFolder: () => ipcRenderer.invoke('backup:openFolder'),
  // bytes 传 ArrayBuffer，避免序列化开销
  saveAttachment: (name, mime, arrayBuffer) =>
    ipcRenderer.invoke('file:saveAttachment', { name, mime, bytes: arrayBuffer }),
  openAttachment: (storedName) => ipcRenderer.invoke('file:openAttachment', storedName),
  revealAttachment: (storedName) => ipcRenderer.invoke('file:revealAttachment', storedName),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  deleteAttachment: (storedName) => ipcRenderer.invoke('file:deleteAttachment', storedName),
  attachURL: (storedName) => 'attach://' + encodeURIComponent(storedName),
  // LLM 当日总结：模型配置由主进程读取（key 不进渲染进程）；手动配置弹窗单独读手动 settings.json
  llmDetect: () => ipcRenderer.invoke('llm:detect'),
  llmGetManualConfig: () => ipcRenderer.invoke('llm:getManualConfig'),
  llmWriteConfig: (base, key, model) => ipcRenderer.invoke('llm:writeConfig', { base, key, model }),
  llmSummarize: (o) => ipcRenderer.invoke('llm:summarize', { prompt: o && o.prompt }),
  // 当日总结按日期存取（summaries\YYYY-MM-DD.md）
  summaryList: () => ipcRenderer.invoke('summary:list'),
  summaryWrite: (date, text) => ipcRenderer.invoke('summary:write', date, text),
  summaryDelete: (date) => ipcRenderer.invoke('summary:delete', date),
  summaryReveal: (date) => ipcRenderer.invoke('summary:reveal', date),
  // 自绘标题栏颜色随主题更新
  setTitleBarOverlay: (color, symbolColor) =>
    ipcRenderer.invoke('win:titleBar', { color, symbolColor })
});
