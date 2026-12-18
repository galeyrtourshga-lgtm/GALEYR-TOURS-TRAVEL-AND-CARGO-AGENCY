# INSTALLATION_GUIDE.md — GALEYR TOURS TRAVEL AND CARGO AGENCY

## 1. Prerequisites
- **Node.js**: v22.14+ (includes native `node:sqlite` support).
- **Package Manager**: `npm` or `bun`.

## 2. Environment Configuration
1. Copy `.env.example` to `.env` (or configure secrets in your hosting environment).
2. Optional: Set `GALEYR_ADMIN_PASSCODE` to enforce a pre-configured Super Admin login password for username `admin`. If left unset, the application presents a secure one-time First-Run Super Admin Setup screen in the browser.
3. Optional: Set `SESSION_SECRET` to a 64-character hex string for persistent Bearer token signing across server restarts.

## 3. Running in Development & Production
```bash
npm install
npm run dev      # Starts Express API + Vite frontend on http://localhost:3000
npm run build    # Builds production frontend bundle into dist/
NODE_ENV=production npm start  # Serves built app + SQLite backend on port 3000
```

## 4. Database Storage & Backups
- SQLite database file is created automatically at `data/galeyr_erp.db` in WAL mode with foreign keys enabled.
- Snapshots created from **Backup & Settings** are stored under `data/backups/` and can be downloaded directly.

## 5. Note on Windows Desktop Packaging
- This web-based Express + SQLite ERP runs directly on Windows 10/11 via Node.js v22 or can be wrapped inside an Electron shell (`electron-builder` NSIS `.exe`) pointing to `server.ts` if an offline desktop executable is desired on Windows workstations.
