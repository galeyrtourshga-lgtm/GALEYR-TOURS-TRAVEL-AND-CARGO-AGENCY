import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  safeStorage,
  shell,
} from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { GaleyrSqliteStore } from './syncDatabase';
import type { SyncEntityType, SyncMutationAction } from './types';

const DEFAULT_SERVER_URL =
  process.env.GALEYR_SERVER_URL ||
  'https://ais-pre-yp2plr6cnbdbycyzbekcmu-486073189857.us-east1.run.app';
const PREFERRED_LOCAL_PORT = 47821;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

let mainWindow: BrowserWindow | null = null;
let store: GaleyrSqliteStore | null = null;
let localAssetServer: http.Server | null = null;
let localAppOrigin = '';

/**
 * Serves the bundled dist-desktop/ directory exclusively over the local loopback
 * interface so Firebase Auth Google Sign-In popups, IndexedDB persistence,
 * root-relative company logos/stamps, and backend CORS work identically on Windows.
 */
function startLocalAssetServer(distDir: string): Promise<string> {
  const safeRoot = path.resolve(distDir);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }
      const rawUrl = (req.url || '/').split('?')[0].split('#')[0];
      let decodedPath = '/';
      try {
        decodedPath = decodeURIComponent(rawUrl);
      } catch {
        res.writeHead(400);
        res.end('Bad Request');
        return;
      }
      const normalized = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      const candidate = path.resolve(safeRoot, normalized);
      if (candidate !== safeRoot && !candidate.startsWith(safeRoot + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      let targetFile = candidate;
      if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
        // SPA fallback for HashRouter entry only when requesting extensionless paths
        if (!path.extname(normalized)) {
          targetFile = path.join(safeRoot, 'index.html');
        } else {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
      }
      const ext = path.extname(targetFile).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(targetFile).pipe(res);
    });

    const listenOnPort = (port: number) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && port !== 0) {
          listenOnPort(0);
        } else {
          reject(err);
        }
      });
      server.listen(port, 'localhost', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          localAssetServer = server;
          localAppOrigin = `http://localhost:${addr.port}`;
          resolve(localAppOrigin);
        } else {
          reject(new Error('Failed to bind local desktop server address.'));
        }
      });
    };

    listenOnPort(PREFERRED_LOCAL_PORT);
  });
}

function validateServerUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  const parsed = new URL(trimmed);
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Only secure https:// server URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Server URL must not contain credentials.');
  }
  return parsed.origin;
}

function getExportsDir(): string {
  const dir = path.join(app.getPath('documents'), 'GALEYR Cargo ERP Exports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readProtectedValue(key: string): string | null {
  if (!store) return null;
  const raw = store.getMeta(`sec:${key}`);
  if (!raw) return null;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(raw, 'base64'));
    }
    return Buffer.from(raw, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

function writeProtectedValue(key: string, value: string): void {
  if (!store) return;
  try {
    const encoded = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(value).toString('base64')
      : Buffer.from(value, 'utf8').toString('base64');
    store.setMeta(`sec:${key}`, encoded);
  } catch {
    store.setMeta(`sec:${key}`, Buffer.from(value, 'utf8').toString('base64'));
  }
}

function getServerUrl(): string {
  const saved = readProtectedValue('server_url');
  if (saved) {
    try {
      return validateServerUrl(saved);
    } catch {
      // fall through to default
    }
  }
  return DEFAULT_SERVER_URL;
}

function sendMenuAction(action: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('galeyr:menu-action', action);
  }
}

function sanitizeFileName(raw: string | undefined, fallback: string): string {
  const base = path.basename(String(raw || fallback)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  return base.trim() || fallback;
}

function isAllowedAuthPopup(targetUrl: string): boolean {
  try {
    const u = new URL(targetUrl);
    if (u.protocol !== 'https:') return false;
    return (
      u.hostname === 'accounts.google.com' ||
      u.hostname.endsWith('.firebaseapp.com') ||
      u.hostname.endsWith('.google.com')
    );
  } catch {
    return false;
  }
}

function buildAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Export Current View as PDF...',
          accelerator: 'CmdOrCtrl+E',
          click: () => sendMenuAction('export-pdf'),
        },
        {
          label: 'Open Exports Folder',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => {
            shell.openPath(getExportsDir());
          },
        },
        { type: 'separator' },
        {
          label: 'Print Document',
          accelerator: 'CmdOrCtrl+P',
          click: () => {
            mainWindow?.webContents.print({ printBackground: true });
          },
        },
        { type: 'separator' },
        { role: 'quit', label: 'Exit GALEYR ERP' },
      ],
    },
    {
      label: 'Navigation',
      submenu: [
        { label: 'Main Cargo', click: () => sendMenuAction('nav:/') },
        { label: 'Alaab Diris', click: () => sendMenuAction('nav:/registration') },
        { label: 'Cargo Manifest', click: () => sendMenuAction('nav:/manifest') },
        { label: 'Expenses', click: () => sendMenuAction('nav:/expenses') },
        { label: 'Passenger Tickets', click: () => sendMenuAction('nav:/passenger-tickets') },
        { label: 'Invoice & Quote', click: () => sendMenuAction('nav:/invoice') },
        { label: 'Dashboard Analytics', click: () => sendMenuAction('nav:/dashboard') },
        { label: 'WhatsApp Inbox', click: () => sendMenuAction('nav:/whatsapp') },
        { label: 'Settings', click: () => sendMenuAction('nav:/settings') },
      ],
    },
    {
      label: 'Sync',
      submenu: [
        {
          label: 'Sync Now',
          accelerator: 'CmdOrCtrl+R',
          click: () => sendMenuAction('sync-now'),
        },
        {
          label: 'Server Connection Settings...',
          click: () => sendMenuAction('open-server-settings'),
        },
        {
          label: 'View Sync Conflicts...',
          click: () => sendMenuAction('open-conflicts'),
        },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About GALEYR Cargo & Travel ERP',
          click: () => {
            if (!mainWindow) return;
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About GALEYR Cargo & Travel ERP',
              message: `GALEYR Cargo & Travel ERP v${app.getVersion()}`,
              detail:
                'Standalone Windows Desktop Management Software.\nConnected securely to your central online PostgreSQL database with local SQLite offline caching.\n\n© GALEYR Tours Travel & Cargo Agency',
            });
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow(): void {
  const resourcesPath =
    (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || '';
  const packagedIconPath = path.join(resourcesPath, 'icon.ico');
  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
  const fallbackIcon = path.join(__dirname, '..', 'public', 'pwa-512x512.png');
  const resolvedIcon = fs.existsSync(packagedIconPath)
    ? packagedIconPath
    : fs.existsSync(iconPath)
    ? iconPath
    : fallbackIcon;

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#0F294A',
    title: 'GALEYR Cargo & Travel ERP',
    icon: resolvedIcon,
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
    },
  });

  // Strict popup & external navigation policy
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopup(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:') {
        shell.openExternal(url);
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const isLocalApp = Boolean(localAppOrigin) && targetUrl.startsWith(localAppOrigin);
    const isLocalFile = targetUrl.startsWith('file://');
    if (!isLocalApp && !isLocalFile) {
      event.preventDefault();
      if (targetUrl.startsWith('https://')) {
        shell.openExternal(targetUrl);
      }
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const desktopDistDir = path.join(__dirname, '..', 'dist-desktop');
  const desktopDistIndex = path.join(desktopDistDir, 'index.html');
  if (localAppOrigin) {
    mainWindow.loadURL(`${localAppOrigin}/`);
  } else if (fs.existsSync(desktopDistIndex)) {
    mainWindow.loadFile(desktopDistIndex);
  } else {
    dialog.showErrorBox(
      'GALEYR Desktop Build Missing',
      'Compiled desktop interface files were not found. Rebuild with: npm run desktop:build'
    );
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('galeyr:get-config', () => {
    if (!store) throw new Error('Local database unavailable.');
    let deviceId = store.getMeta('device_id');
    if (!deviceId) {
      deviceId = crypto.randomUUID();
      store.setMeta('device_id', deviceId);
    }
    return {
      serverUrl: getServerUrl(),
      deviceId,
      lastSyncedAt: store.getMeta('last_synced_at'),
      exportsDir: getExportsDir(),
      appVersion: app.getVersion(),
    };
  });

  ipcMain.handle('galeyr:set-server-url', (_event, rawUrl: string) => {
    const safeUrl = validateServerUrl(rawUrl);
    writeProtectedValue('server_url', safeUrl);
    return { ok: true, serverUrl: safeUrl };
  });

  ipcMain.handle('galeyr:check-health', async (_event, customUrl?: string) => {
    try {
      const targetBase = customUrl ? validateServerUrl(customUrl) : getServerUrl();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const res = await fetch(`${targetBase}/api/desktop/health`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          return { ok: false, error: `Server responded with HTTP ${res.status}` };
        }
        const body = (await res.json()) as { ok?: boolean; serverTime?: string };
        return { ok: Boolean(body.ok), serverTime: body.serverTime };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach server.',
      };
    }
  });

  ipcMain.handle('galeyr:sync-summary', () => {
    if (!store) {
      return {
        pendingCount: 0,
        conflictCount: 0,
        cachedRecordCount: 0,
        lastSyncedAt: null,
        serverUrl: getServerUrl(),
      };
    }
    return { ...store.getSummary(), serverUrl: getServerUrl() };
  });

  ipcMain.handle(
    'galeyr:save-snapshot',
    (
      _event,
      payload: {
        syncedAt: string;
        entities: Partial<Record<SyncEntityType, Array<Record<string, unknown>>>>;
      }
    ) => {
      if (!store) throw new Error('Local database unavailable.');
      const savedCount = store.upsertSnapshot(payload.syncedAt, payload.entities || {});
      return { savedCount };
    }
  );

  ipcMain.handle('galeyr:get-cached-entities', (_event, entityType: SyncEntityType) => {
    if (!store) return [];
    return store.getCachedEntities(entityType);
  });

  ipcMain.handle(
    'galeyr:enqueue-mutation',
    (
      _event,
      input: {
        clientMutationId: string;
        entityType: SyncEntityType;
        action: SyncMutationAction;
        recordId?: number | null;
        baseVersion?: number | null;
        payload: Record<string, unknown>;
      }
    ) => {
      if (!store) throw new Error('Local database unavailable.');
      return store.enqueueMutation(input);
    }
  );

  ipcMain.handle('galeyr:get-pending-mutations', () => {
    if (!store) return [];
    return store.getPendingMutations();
  });

  ipcMain.handle(
    'galeyr:mark-mutation-result',
    (
      _event,
      input: {
        clientMutationId: string;
        status: 'SYNCED' | 'CONFLICT' | 'FAILED';
        error?: string | null;
        serverSnapshot?: Record<string, unknown> | null;
      }
    ) => {
      if (!store) return { ok: false };
      store.markMutationResult(input);
      return { ok: true };
    }
  );

  ipcMain.handle('galeyr:get-conflicts', () => {
    if (!store) return [];
    return store.getConflicts();
  });

  ipcMain.handle('galeyr:resolve-conflict', (_event, conflictId: number) => {
    if (!store) return { ok: false };
    store.resolveConflict(conflictId);
    return { ok: true };
  });

  ipcMain.handle('galeyr:save-current-pdf', async (_event, suggestedName?: string) => {
    if (!mainWindow) return { saved: false };
    const defaultName = sanitizeFileName(
      suggestedName,
      `GALEYR-Report-${new Date().toISOString().slice(0, 10)}.pdf`
    );
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save PDF Report',
      defaultPath: path.join(getExportsDir(), defaultName),
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return { saved: false };

    const pdfBuffer = await mainWindow.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
    });
    fs.writeFileSync(result.filePath, pdfBuffer);
    return { saved: true, filePath: result.filePath };
  });

  ipcMain.handle(
    'galeyr:save-binary-file',
    async (_event, input: { suggestedName: string; base64Data: string }) => {
      if (!mainWindow) return { saved: false };
      const safeName = sanitizeFileName(input.suggestedName, 'galeyr-export.pdf');
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save File',
        defaultPath: path.join(getExportsDir(), safeName),
      });
      if (result.canceled || !result.filePath) return { saved: false };
      fs.writeFileSync(result.filePath, Buffer.from(input.base64Data, 'base64'));
      return { saved: true, filePath: result.filePath };
    }
  );

  ipcMain.handle('galeyr:open-exports-folder', async () => {
    await shell.openPath(getExportsDir());
    return { ok: true };
  });

  ipcMain.handle('galeyr:print-current-view', () => {
    mainWindow?.webContents.print({ printBackground: true });
    return { ok: true };
  });

  ipcMain.handle(
    'galeyr:notify',
    (_event, input: { title: string; body: string }) => {
      if (Notification.isSupported()) {
        new Notification({
          title: String(input.title || 'GALEYR Cargo ERP').slice(0, 80),
          body: String(input.body || '').slice(0, 240),
        }).show();
      }
      return { ok: true };
    }
  );
}

// Single-instance lock so launching GALEYR ERP twice focuses the existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const dbPath = path.join(app.getPath('userData'), 'galeyr-offline.sqlite');
    store = new GaleyrSqliteStore(dbPath);
    const desktopDistDir = path.join(__dirname, '..', 'dist-desktop');
    if (fs.existsSync(path.join(desktopDistDir, 'index.html'))) {
      try {
        await startLocalAssetServer(desktopDistDir);
      } catch (err) {
        console.error('Local desktop asset server failed to start:', err);
      }
    }
    buildAppMenu();
    registerIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    localAssetServer?.close();
    localAssetServer = null;
    store?.close();
    store = null;
  });
}
