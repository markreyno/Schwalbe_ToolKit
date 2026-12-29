import { contextBridge, ipcRenderer } from 'electron';
import type { ToolkitAPI } from '../shared/protocol';
const api: ToolkitAPI = {
  overview: () => ipcRenderer.invoke('toolkit:overview'),
  openToolRequest: (subject, body) => ipcRenderer.invoke('toolkit:request-email', subject, body),
  inventorySession: () => ipcRenderer.invoke('toolkit:inventory-session'),
  freight: (action, data) => ipcRenderer.invoke('toolkit:freight', action, data),
  palletvision: (action, data) => ipcRenderer.invoke('toolkit:palletvision', action, data),
  connectPwa: (action, data) => ipcRenderer.invoke('toolkit:connect-pwa', action, data),
  pickerWater: (action, data) => ipcRenderer.invoke('toolkit:picker-water', action, data),
  updates: action => ipcRenderer.invoke('toolkit:updates', action),
  remoteAccess: (action, data) => ipcRenderer.invoke('toolkit:remote-access', action, data),
  startup: options => ipcRenderer.invoke('toolkit:startup', options),
  serverSetup: action => ipcRenderer.invoke('toolkit:server-setup', action),
  admin: (action, data) => ipcRenderer.invoke('toolkit:admin', action, data),
  onRemoteAccessState: callback => {
    const listener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof callback>[0]) => callback(state);
    ipcRenderer.on('toolkit:remote-access-state', listener);
    return () => ipcRenderer.removeListener('toolkit:remote-access-state', listener);
  },
  onUpdateState: callback => {
    const listener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof callback>[0]) => callback(state);
    ipcRenderer.on('toolkit:update-state', listener);
    return () => ipcRenderer.removeListener('toolkit:update-state', listener);
  },
  previewPalletLabels: job => ipcRenderer.invoke('toolkit:preview-pallets', job),
  printAlignmentTest: printerName => ipcRenderer.invoke('toolkit:print-alignment', { printerName }),
  listPrinters: () => ipcRenderer.invoke('toolkit:printers'),
  printPalletLabels: job => ipcRenderer.invoke('toolkit:print-pallets', job),
  openCounter: () => ipcRenderer.invoke('toolkit:request', 'counter.open'),
  incrementCounter: sessionId => ipcRenderer.invoke('toolkit:request', 'counter.increment', sessionId),
  closeCounter: sessionId => ipcRenderer.invoke('toolkit:request', 'counter.close', sessionId),
  onBackendFailure: callback => {
    const listener = () => callback();
    ipcRenderer.on('toolkit:backend-failed', listener);
    return () => ipcRenderer.removeListener('toolkit:backend-failed', listener);
  }
};
contextBridge.exposeInMainWorld('toolkit', api);
