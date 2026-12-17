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
  attachURL: (storedName) => 'attach://' + encodeURIComponent(storedName),
  // 自绘标题栏颜色随主题更新
  setTitleBarOverlay: (color, symbolColor) =>
    ipcRenderer.invoke('win:titleBar', { color, symbolColor })
});
