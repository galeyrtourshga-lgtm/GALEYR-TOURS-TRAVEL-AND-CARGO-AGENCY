import { contextBridge, ipcRenderer } from 'electron';
import type { GaleyrDesktopAPI } from './types';

// Strictly curated IPC surface exposed to renderer; raw ipcRenderer is never exposed.
const api: GaleyrDesktopAPI = {
  isDesktop: true,
  getConfig: () => ipcRenderer.invoke('galeyr:get-config'),
  setServerUrl: (url) => ipcRenderer.invoke('galeyr:set-server-url', url),
  checkServerHealth: (url) => ipcRenderer.invoke('galeyr:check-health', url),
  getSyncSummary: () => ipcRenderer.invoke('galeyr:sync-summary'),
  saveSnapshot: (payload) => ipcRenderer.invoke('galeyr:save-snapshot', payload),
  getCachedEntities: (entityType) =>
    ipcRenderer.invoke('galeyr:get-cached-entities', entityType),
  enqueueMutation: (input) => ipcRenderer.invoke('galeyr:enqueue-mutation', input),
  getPendingMutations: () => ipcRenderer.invoke('galeyr:get-pending-mutations'),
  markMutationResult: (input) =>
    ipcRenderer.invoke('galeyr:mark-mutation-result', input),
  getConflicts: () => ipcRenderer.invoke('galeyr:get-conflicts'),
  resolveConflict: (conflictId) =>
    ipcRenderer.invoke('galeyr:resolve-conflict', conflictId),
  saveCurrentViewAsPdf: (suggestedName) =>
    ipcRenderer.invoke('galeyr:save-current-pdf', suggestedName),
  saveBinaryFile: (input) => ipcRenderer.invoke('galeyr:save-binary-file', input),
  openExportsFolder: () => ipcRenderer.invoke('galeyr:open-exports-folder'),
  printCurrentView: () => ipcRenderer.invoke('galeyr:print-current-view'),
  showNotification: (title, body) =>
    ipcRenderer.invoke('galeyr:notify', { title, body }),
  onMenuAction: (callback) => {
    const handler = (_event: unknown, action: string) => {
      if (typeof action === 'string') callback(action);
    };
    ipcRenderer.on('galeyr:menu-action', handler);
    return () => {
      ipcRenderer.removeListener('galeyr:menu-action', handler);
    };
  },
};

contextBridge.exposeInMainWorld('galeyrDesktop', api);
