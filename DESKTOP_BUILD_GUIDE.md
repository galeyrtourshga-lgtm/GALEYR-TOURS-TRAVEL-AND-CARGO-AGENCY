# GALEYR Cargo & Travel ERP — Standalone Windows Desktop Build Guide

This project includes a complete **standalone Electron.js Windows Desktop Application** (`GALEYR-DESKTOP-SETUP.exe`) that shares the exact same React UI, Firebase Authentication, and central PostgreSQL database as the live web ERP, while adding:

- Native Windows application window, menus, keyboard shortcuts, and desktop notifications
- Local **SQLite offline database** (`node:sqlite`, zero native C++ rebuilds required)
- Idempotent offline sync queue with optimistic-lock conflict detection & resolution
- Real-time **Web ↔ Desktop synchronization** via Server-Sent Events (`/api/desktop/sync/events`)
- Loopback-only local desktop host (`http://localhost:47821`) so Google Sign-In popups, session persistence, and company logos/stamps work natively on Windows 10/11
- Native **Save as PDF** dialog and `Documents\GALEYR Cargo ERP Exports` folder
- Encrypted server URL configuration via OS `safeStorage`
- Compact NSIS Windows installer with directory chooser, Desktop & Start Menu shortcuts, and clean uninstaller

> **Electron version**: Uses **Electron 36+** (bundles Node.js 22.15+, with built-in unflagged `node:sqlite`).

---

## Option 1: GitHub Actions Windows Build (Recommended — Official `GALEYR-DESKTOP-SETUP.exe`)

The automated workflow at `.github/workflows/build-windows-desktop.yml` runs on a real `windows-latest` runner, executes unit tests, builds the desktop bundle, verifies `node:sqlite` inside the Windows Electron binary, packages `GALEYR-DESKTOP-SETUP.exe` with NSIS, verifies its PE (`MZ`) header and SHA-256 checksum, and uploads it as a downloadable artifact.

1. Push this repository to GitHub (to the `main` branch):
   ```bash
   git add .
   git commit -m "Finalize Windows desktop installer build workflow"
   git push origin main
   ```
2. Open your repository on GitHub:
   `https://github.com/galeyrtourshga-lgtm/GALEYR-TOURS-TRAVEL-AND-CARGO-AGENCY/actions`
3. Select **Build Windows Desktop Installer (GALEYR-DESKTOP-SETUP.exe)**.
4. If the run has not started automatically, click **Run workflow** → choose branch **`main`** → click **Run workflow**.
5. Wait ~4–6 minutes until the job turns green.
6. Scroll to **Artifacts** at the bottom of the completed workflow run and download **`GALEYR-DESKTOP-SETUP-Windows-x64`**.
7. Extract the ZIP to obtain **`GALEYR-DESKTOP-SETUP.exe`**.

---

## Option 2: Build Locally on Windows 10 / 11

Prerequisites: **Node.js 22.x LTS** (64-bit).

```powershell
# 1. Install project dependencies
npm install

# 2. Install Electron 36+ and electron-builder
npm run desktop:setup

# 3. Run sync & local SQLite unit tests
npx tsx --test src/utils/syncLogic.test.ts electron/syncDatabase.test.ts

# 4. Build desktop renderer (dist-desktop/) & Electron main/preload (dist-electron/)
npm run desktop:build

# 5. Generate Windows NSIS installer at release-desktop\GALEYR-DESKTOP-SETUP.exe
npm run desktop:dist:win
```

To launch locally in development after running `npm run desktop:build`:

```powershell
npm run desktop:start
```

---

## Installing & Verifying on a Clean Windows 10/11 PC

1. Run **`GALEYR-DESKTOP-SETUP.exe`**. (If Windows SmartScreen warns because the installer is unsigned, click **More info → Run anyway**.)
2. Choose your installation directory and keep **Create Desktop Shortcut** and **Start Menu Shortcut** checked.
3. Launch **GALEYR Cargo ERP**.
4. Confirm the top desktop status bar shows **Online** / **Server** pointing to your live deployment (`https://ais-pre-yp2plr6cnbdbycyzbekcmu-486073189857.us-east1.run.app`).
5. Click **Sign In with Google** (or Super Admin login) — records hydrate automatically into `%APPDATA%\GALEYR Cargo & Travel ERP\galeyr-offline.sqlite`.
6. Disconnect Wi-Fi briefly to confirm the status bar switches to **Offline · Local SQLite Active** and previously synced records stay accessible; reconnect to verify automatic re-sync.
7. Uninstall anytime via Windows **Settings → Apps → Installed apps → GALEYR Cargo & Travel ERP** (local SQLite data is preserved safely).
