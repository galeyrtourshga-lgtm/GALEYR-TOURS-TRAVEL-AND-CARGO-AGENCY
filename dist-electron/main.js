var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var import_electron = require("electron");
var import_node_crypto = __toESM(require("node:crypto"), 1);
var import_node_fs = __toESM(require("node:fs"), 1);
var import_node_http = __toESM(require("node:http"), 1);
var import_node_path = __toESM(require("node:path"), 1);
var import_syncDatabase = require("./syncDatabase");
const DEFAULT_SERVER_URL = process.env.GALEYR_SERVER_URL || "https://ais-pre-yp2plr6cnbdbycyzbekcmu-486073189857.us-east1.run.app";
const PREFERRED_LOCAL_PORT = 47821;
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf"
};
let mainWindow = null;
let store = null;
let localAssetServer = null;
let localAppOrigin = "";
function startLocalAssetServer(distDir) {
  const safeRoot = import_node_path.default.resolve(distDir);
  return new Promise((resolve, reject) => {
    const server = import_node_http.default.createServer((req, res) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Method Not Allowed");
        return;
      }
      const rawUrl = (req.url || "/").split("?")[0].split("#")[0];
      let decodedPath = "/";
      try {
        decodedPath = decodeURIComponent(rawUrl);
      } catch {
        res.writeHead(400);
        res.end("Bad Request");
        return;
      }
      const normalized = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
      const candidate = import_node_path.default.resolve(safeRoot, normalized);
      if (candidate !== safeRoot && !candidate.startsWith(safeRoot + import_node_path.default.sep)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      let targetFile = candidate;
      if (!import_node_fs.default.existsSync(targetFile) || import_node_fs.default.statSync(targetFile).isDirectory()) {
        if (!import_node_path.default.extname(normalized)) {
          targetFile = import_node_path.default.join(safeRoot, "index.html");
        } else {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
      }
      const ext = import_node_path.default.extname(targetFile).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600"
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      import_node_fs.default.createReadStream(targetFile).pipe(res);
    });
    const listenOnPort = (port) => {
      server.once("error", (err) => {
        if (err.code === "EADDRINUSE" && port !== 0) {
          listenOnPort(0);
        } else {
          reject(err);
        }
      });
      server.listen(port, "localhost", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          localAssetServer = server;
          localAppOrigin = `http://localhost:${addr.port}`;
          resolve(localAppOrigin);
        } else {
          reject(new Error("Failed to bind local desktop server address."));
        }
      });
    };
    listenOnPort(PREFERRED_LOCAL_PORT);
  });
}
function validateServerUrl(raw) {
  const trimmed = String(raw || "").trim();
  const parsed = new URL(trimmed);
  const isLocalHttp = parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (parsed.protocol !== "https:" && !isLocalHttp) {
    throw new Error("Only secure https:// server URLs are permitted.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Server URL must not contain credentials.");
  }
  return parsed.origin;
}
function getExportsDir() {
  const dir = import_node_path.default.join(import_electron.app.getPath("documents"), "GALEYR Cargo ERP Exports");
  import_node_fs.default.mkdirSync(dir, { recursive: true });
  return dir;
}
function readProtectedValue(key) {
  if (!store) return null;
  const raw = store.getMeta(`sec:${key}`);
  if (!raw) return null;
  try {
    if (import_electron.safeStorage.isEncryptionAvailable()) {
      return import_electron.safeStorage.decryptString(Buffer.from(raw, "base64"));
    }
    return Buffer.from(raw, "base64").toString("utf8");
  } catch {
    return null;
  }
}
function writeProtectedValue(key, value) {
  if (!store) return;
  try {
    const encoded = import_electron.safeStorage.isEncryptionAvailable() ? import_electron.safeStorage.encryptString(value).toString("base64") : Buffer.from(value, "utf8").toString("base64");
    store.setMeta(`sec:${key}`, encoded);
  } catch {
    store.setMeta(`sec:${key}`, Buffer.from(value, "utf8").toString("base64"));
  }
}
function getServerUrl() {
  const saved = readProtectedValue("server_url");
  if (saved) {
    try {
      return validateServerUrl(saved);
    } catch {
    }
  }
  return DEFAULT_SERVER_URL;
}
function sendMenuAction(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("galeyr:menu-action", action);
  }
}
function sanitizeFileName(raw, fallback) {
  const base = import_node_path.default.basename(String(raw || fallback)).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  return base.trim() || fallback;
}
function isAllowedAuthPopup(targetUrl) {
  try {
    const u = new URL(targetUrl);
    if (u.protocol !== "https:") return false;
    return u.hostname === "accounts.google.com" || u.hostname.endsWith(".firebaseapp.com") || u.hostname.endsWith(".google.com");
  } catch {
    return false;
  }
}
function buildAppMenu() {
  const template = [
    {
      label: "File",
      submenu: [
        {
          label: "Export Current View as PDF...",
          accelerator: "CmdOrCtrl+E",
          click: () => sendMenuAction("export-pdf")
        },
        {
          label: "Open Exports Folder",
          accelerator: "CmdOrCtrl+Shift+D",
          click: () => {
            import_electron.shell.openPath(getExportsDir());
          }
        },
        { type: "separator" },
        {
          label: "Print Document",
          accelerator: "CmdOrCtrl+P",
          click: () => {
            mainWindow?.webContents.print({ printBackground: true });
          }
        },
        { type: "separator" },
        { role: "quit", label: "Exit GALEYR ERP" }
      ]
    },
    {
      label: "Navigation",
      submenu: [
        { label: "Main Cargo", click: () => sendMenuAction("nav:/") },
        { label: "Alaab Diris", click: () => sendMenuAction("nav:/registration") },
        { label: "Cargo Manifest", click: () => sendMenuAction("nav:/manifest") },
        { label: "Expenses", click: () => sendMenuAction("nav:/expenses") },
        { label: "Passenger Tickets", click: () => sendMenuAction("nav:/passenger-tickets") },
        { label: "Invoice & Quote", click: () => sendMenuAction("nav:/invoice") },
        { label: "Dashboard Analytics", click: () => sendMenuAction("nav:/dashboard") },
        { label: "WhatsApp Inbox", click: () => sendMenuAction("nav:/whatsapp") },
        { label: "Settings", click: () => sendMenuAction("nav:/settings") }
      ]
    },
    {
      label: "Sync",
      submenu: [
        {
          label: "Sync Now",
          accelerator: "CmdOrCtrl+R",
          click: () => sendMenuAction("sync-now")
        },
        {
          label: "Server Connection Settings...",
          click: () => sendMenuAction("open-server-settings")
        },
        {
          label: "View Sync Conflicts...",
          click: () => sendMenuAction("open-conflicts")
        }
      ]
    },
    {
      label: "Help",
      submenu: [
        {
          label: "About GALEYR Cargo & Travel ERP",
          click: () => {
            if (!mainWindow) return;
            import_electron.dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "About GALEYR Cargo & Travel ERP",
              message: `GALEYR Cargo & Travel ERP v${import_electron.app.getVersion()}`,
              detail: "Standalone Windows Desktop Management Software.\nConnected securely to your central online PostgreSQL database with local SQLite offline caching.\n\n\xA9 GALEYR Tours Travel & Cargo Agency"
            });
          }
        }
      ]
    }
  ];
  import_electron.Menu.setApplicationMenu(import_electron.Menu.buildFromTemplate(template));
}
function createMainWindow() {
  const resourcesPath = process.resourcesPath || "";
  const packagedIconPath = import_node_path.default.join(resourcesPath, "icon.ico");
  const iconPath = import_node_path.default.join(__dirname, "..", "build", "icon.ico");
  const fallbackIcon = import_node_path.default.join(__dirname, "..", "public", "pwa-512x512.png");
  const resolvedIcon = import_node_fs.default.existsSync(packagedIconPath) ? packagedIconPath : import_node_fs.default.existsSync(iconPath) ? iconPath : fallbackIcon;
  mainWindow = new import_electron.BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: "#0F294A",
    title: "GALEYR Cargo & Travel ERP",
    icon: resolvedIcon,
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: import_node_path.default.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopup(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      };
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:") {
        import_electron.shell.openExternal(url);
      }
    } catch {
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    const isLocalApp = Boolean(localAppOrigin) && targetUrl.startsWith(localAppOrigin);
    const isLocalFile = targetUrl.startsWith("file://");
    if (!isLocalApp && !isLocalFile) {
      event.preventDefault();
      if (targetUrl.startsWith("https://")) {
        import_electron.shell.openExternal(targetUrl);
      }
    }
  });
  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });
  const desktopDistDir = import_node_path.default.join(__dirname, "..", "dist-desktop");
  const desktopDistIndex = import_node_path.default.join(desktopDistDir, "index.html");
  if (localAppOrigin) {
    mainWindow.loadURL(`${localAppOrigin}/`);
  } else if (import_node_fs.default.existsSync(desktopDistIndex)) {
    mainWindow.loadFile(desktopDistIndex);
  } else {
    import_electron.dialog.showErrorBox(
      "GALEYR Desktop Build Missing",
      "Compiled desktop interface files were not found. Rebuild with: npm run desktop:build"
    );
  }
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}
function registerIpcHandlers() {
  import_electron.ipcMain.handle("galeyr:get-config", () => {
    if (!store) throw new Error("Local database unavailable.");
    let deviceId = store.getMeta("device_id");
    if (!deviceId) {
      deviceId = import_node_crypto.default.randomUUID();
      store.setMeta("device_id", deviceId);
    }
    return {
      serverUrl: getServerUrl(),
      deviceId,
      lastSyncedAt: store.getMeta("last_synced_at"),
      exportsDir: getExportsDir(),
      appVersion: import_electron.app.getVersion()
    };
  });
  import_electron.ipcMain.handle("galeyr:set-server-url", (_event, rawUrl) => {
    const safeUrl = validateServerUrl(rawUrl);
    writeProtectedValue("server_url", safeUrl);
    return { ok: true, serverUrl: safeUrl };
  });
  import_electron.ipcMain.handle("galeyr:check-health", async (_event, customUrl) => {
    try {
      const targetBase = customUrl ? validateServerUrl(customUrl) : getServerUrl();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7e3);
      try {
        const res = await fetch(`${targetBase}/api/desktop/health`, {
          signal: controller.signal
        });
        if (!res.ok) {
          return { ok: false, error: `Server responded with HTTP ${res.status}` };
        }
        const body = await res.json();
        return { ok: Boolean(body.ok), serverTime: body.serverTime };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Unable to reach server."
      };
    }
  });
  import_electron.ipcMain.handle("galeyr:sync-summary", () => {
    if (!store) {
      return {
        pendingCount: 0,
        conflictCount: 0,
        cachedRecordCount: 0,
        lastSyncedAt: null,
        serverUrl: getServerUrl()
      };
    }
    return { ...store.getSummary(), serverUrl: getServerUrl() };
  });
  import_electron.ipcMain.handle(
    "galeyr:save-snapshot",
    (_event, payload) => {
      if (!store) throw new Error("Local database unavailable.");
      const savedCount = store.upsertSnapshot(payload.syncedAt, payload.entities || {});
      return { savedCount };
    }
  );
  import_electron.ipcMain.handle("galeyr:get-cached-entities", (_event, entityType) => {
    if (!store) return [];
    return store.getCachedEntities(entityType);
  });
  import_electron.ipcMain.handle(
    "galeyr:enqueue-mutation",
    (_event, input) => {
      if (!store) throw new Error("Local database unavailable.");
      return store.enqueueMutation(input);
    }
  );
  import_electron.ipcMain.handle("galeyr:get-pending-mutations", () => {
    if (!store) return [];
    return store.getPendingMutations();
  });
  import_electron.ipcMain.handle(
    "galeyr:mark-mutation-result",
    (_event, input) => {
      if (!store) return { ok: false };
      store.markMutationResult(input);
      return { ok: true };
    }
  );
  import_electron.ipcMain.handle("galeyr:get-conflicts", () => {
    if (!store) return [];
    return store.getConflicts();
  });
  import_electron.ipcMain.handle("galeyr:resolve-conflict", (_event, conflictId) => {
    if (!store) return { ok: false };
    store.resolveConflict(conflictId);
    return { ok: true };
  });
  import_electron.ipcMain.handle("galeyr:save-current-pdf", async (_event, suggestedName) => {
    if (!mainWindow) return { saved: false };
    const defaultName = sanitizeFileName(
      suggestedName,
      `GALEYR-Report-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.pdf`
    );
    const result = await import_electron.dialog.showSaveDialog(mainWindow, {
      title: "Save PDF Report",
      defaultPath: import_node_path.default.join(getExportsDir(), defaultName),
      filters: [{ name: "PDF Documents", extensions: ["pdf"] }]
    });
    if (result.canceled || !result.filePath) return { saved: false };
    const pdfBuffer = await mainWindow.webContents.printToPDF({
      printBackground: true,
      pageSize: "A4"
    });
    import_node_fs.default.writeFileSync(result.filePath, pdfBuffer);
    return { saved: true, filePath: result.filePath };
  });
  import_electron.ipcMain.handle(
    "galeyr:save-binary-file",
    async (_event, input) => {
      if (!mainWindow) return { saved: false };
      const safeName = sanitizeFileName(input.suggestedName, "galeyr-export.pdf");
      const result = await import_electron.dialog.showSaveDialog(mainWindow, {
        title: "Save File",
        defaultPath: import_node_path.default.join(getExportsDir(), safeName)
      });
      if (result.canceled || !result.filePath) return { saved: false };
      import_node_fs.default.writeFileSync(result.filePath, Buffer.from(input.base64Data, "base64"));
      return { saved: true, filePath: result.filePath };
    }
  );
  import_electron.ipcMain.handle("galeyr:open-exports-folder", async () => {
    await import_electron.shell.openPath(getExportsDir());
    return { ok: true };
  });
  import_electron.ipcMain.handle("galeyr:print-current-view", () => {
    mainWindow?.webContents.print({ printBackground: true });
    return { ok: true };
  });
  import_electron.ipcMain.handle(
    "galeyr:notify",
    (_event, input) => {
      if (import_electron.Notification.isSupported()) {
        new import_electron.Notification({
          title: String(input.title || "GALEYR Cargo ERP").slice(0, 80),
          body: String(input.body || "").slice(0, 240)
        }).show();
      }
      return { ok: true };
    }
  );
}
const gotLock = import_electron.app.requestSingleInstanceLock();
if (!gotLock) {
  import_electron.app.quit();
} else {
  import_electron.app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  import_electron.app.whenReady().then(async () => {
    const dbPath = import_node_path.default.join(import_electron.app.getPath("userData"), "galeyr-offline.sqlite");
    store = new import_syncDatabase.GaleyrSqliteStore(dbPath);
    const desktopDistDir = import_node_path.default.join(__dirname, "..", "dist-desktop");
    if (import_node_fs.default.existsSync(import_node_path.default.join(desktopDistDir, "index.html"))) {
      try {
        await startLocalAssetServer(desktopDistDir);
      } catch (err) {
        console.error("Local desktop asset server failed to start:", err);
      }
    }
    buildAppMenu();
    registerIpcHandlers();
    createMainWindow();
    import_electron.app.on("activate", () => {
      if (import_electron.BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });
  import_electron.app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      import_electron.app.quit();
    }
  });
  import_electron.app.on("before-quit", () => {
    localAssetServer?.close();
    localAssetServer = null;
    store?.close();
    store = null;
  });
}
