const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  // bytes 传 ArrayBuffer，避免序列化开销
  saveAttachment: (name, mime, arrayBuffer) =>
    ipcRenderer.invoke('file:saveAttachment', { name, mime, bytes: arrayBuffer }),
  openAttachment: (storedName) => ipcRenderer.invoke('file:openAttachment', storedName),
  revealAttachment: (storedName) => ipcRenderer.invoke('file:revealAttachment', storedName),
  deleteAttachment: (storedName) => ipcRenderer.invoke('file:deleteAttachment', storedName),
  sweepAttachments: (keep) => ipcRenderer.invoke('file:sweepAttachments', keep),
  attachURL: (storedName) => 'attach://' + encodeURIComponent(storedName),
  // LLM 当日总结：配置优先级为手动 settings.json > CC-Switch 自动检测；调用 Anthropic 兼容接口
  llmDetect: () => ipcRenderer.invoke('llm:detect'),
  llmWriteConfig: (base, key, model) => ipcRenderer.invoke('llm:writeConfig', { base, key, model }),
  llmSummarize: (o) => ipcRenderer.invoke('llm:summarize', o),
  // 当日总结按日期存取（summaries\YYYY-MM-DD.md）
  summaryList: () => ipcRenderer.invoke('summary:list'),
  summaryWrite: (date, text) => ipcRenderer.invoke('summary:write', date, text),
  summaryReveal: (date) => ipcRenderer.invoke('summary:reveal', date),
  // 自绘标题栏颜色随主题更新
  setTitleBarOverlay: (color, symbolColor) =>
    ipcRenderer.invoke('win:titleBar', { color, symbolColor })
});
