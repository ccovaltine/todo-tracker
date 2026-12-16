const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  // bytes 传 ArrayBuffer，避免序列化开销
  saveAttachment: (name, mime, arrayBuffer) =>
    ipcRenderer.invoke('file:saveAttachment', { name, mime, bytes: arrayBuffer }),
  openAttachment: (storedName) => ipcRenderer.invoke('file:openAttachment', storedName),
  revealAttachment: (storedName) => ipcRenderer.invoke('file:revealAttachment', storedName),
  attachURL: (storedName) => 'attach://' + encodeURIComponent(storedName)
});
