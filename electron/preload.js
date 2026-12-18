// Bridge between the app screens and the main process. Only these calls are exposed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pos', {
  desktop: true,
  db: {
    load: () => ipcRenderer.invoke('db:load'),
    save: bytes => ipcRenderer.invoke('db:save', bytes),
    backupTo: () => ipcRenderer.invoke('db:backup-to'),
    restoreFrom: () => ipcRenderer.invoke('db:restore-from')
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
    fullscreen: on => ipcRenderer.invoke('win:fullscreen', on),
    quit: () => ipcRenderer.invoke('app:quit')
  },
  printer: {
    list: () => ipcRenderer.invoke('print:list'),
    printHtml: opts => ipcRenderer.invoke('print:html', opts)
  }
});
