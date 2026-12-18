var import_electron = require("electron");
const api = {
  isDesktop: true,
  getConfig: () => import_electron.ipcRenderer.invoke("galeyr:get-config"),
  setServerUrl: (url) => import_electron.ipcRenderer.invoke("galeyr:set-server-url", url),
  checkServerHealth: (url) => import_electron.ipcRenderer.invoke("galeyr:check-health", url),
  getSyncSummary: () => import_electron.ipcRenderer.invoke("galeyr:sync-summary"),
  saveSnapshot: (payload) => import_electron.ipcRenderer.invoke("galeyr:save-snapshot", payload),
  getCachedEntities: (entityType) => import_electron.ipcRenderer.invoke("galeyr:get-cached-entities", entityType),
  enqueueMutation: (input) => import_electron.ipcRenderer.invoke("galeyr:enqueue-mutation", input),
  getPendingMutations: () => import_electron.ipcRenderer.invoke("galeyr:get-pending-mutations"),
  markMutationResult: (input) => import_electron.ipcRenderer.invoke("galeyr:mark-mutation-result", input),
  getConflicts: () => import_electron.ipcRenderer.invoke("galeyr:get-conflicts"),
  resolveConflict: (conflictId) => import_electron.ipcRenderer.invoke("galeyr:resolve-conflict", conflictId),
  saveCurrentViewAsPdf: (suggestedName) => import_electron.ipcRenderer.invoke("galeyr:save-current-pdf", suggestedName),
  saveBinaryFile: (input) => import_electron.ipcRenderer.invoke("galeyr:save-binary-file", input),
  openExportsFolder: () => import_electron.ipcRenderer.invoke("galeyr:open-exports-folder"),
  printCurrentView: () => import_electron.ipcRenderer.invoke("galeyr:print-current-view"),
  showNotification: (title, body) => import_electron.ipcRenderer.invoke("galeyr:notify", { title, body }),
  onMenuAction: (callback) => {
    const handler = (_event, action) => {
      if (typeof action === "string") callback(action);
    };
    import_electron.ipcRenderer.on("galeyr:menu-action", handler);
    return () => {
      import_electron.ipcRenderer.removeListener("galeyr:menu-action", handler);
    };
  }
};
import_electron.contextBridge.exposeInMainWorld("galeyrDesktop", api);
