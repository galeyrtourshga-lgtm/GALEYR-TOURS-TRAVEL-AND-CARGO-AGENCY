# TESTING REPORT — GALEYR TOURS TRAVEL AND CARGO AGENCY ERP

**Date:** 2026-12-09  
**Environment:** Node v22.23.5 + Express + `node:sqlite` (WAL mode) + React 19 + Vite 8 + Tailwind CSS v4  
**Runtime URL:** `http://localhost:3000`

---

## 1. Automated Unit Tests (`node:test`)

Executed via `npx --yes tsx --test src/utils/erpLogic.test.ts`:

| Test Case | Module / Function | Result |
|---|---|---|
| Dynamic cargo rate formula (`weight * price_per_kg + additional_charges`) with minimum charge enforcement & discount | `calculateCargoPrice` | PASS |
| Per-piece cargo pricing rule & custom route rate overrides | `calculateCargoPrice` | PASS |
| Payment status derivation (`Paid`, `Partial`, `Unpaid`) & remaining balance calculation | `derivePaymentSummary` | PASS |
| Double-dispatch / completed delivery guard & manager-authorized reversal check | `validateStatusTransition` | PASS |
| Legacy Excel normalization (Excel serial date `45678`, weight string `"14.5 kg"`, phone formatting) | `normalizeExcelDate`, `normalizeWeightKg`, `normalizePhone` | PASS |
| Accrual Net Operating Income calculation (`cargo + tickets - expenses`) | `computeNetOperatingIncome` | PASS |

**Total Unit Tests Passed:** `6 / 6`

---

## 2. TypeScript & Production Build Checks

- `npm run lint` (`tsc --noEmit`): **PASS** (0 errors)
- `npm run build` (`vite build`): **PASS** (production bundle generated cleanly)

---

## 3. End-to-End Browser Verification (Playwright CLI)

### Round 1 — Full End-to-End Functional & UI Journey
- **First-Run Admin Claim (`/api/auth/bootstrap-admin`)**: Verified clean one-time setup screen (`Abdirahman Warsame` / `admin` / `Super Administrator`), returning valid session Bearer token held strictly in memory.
- **Executive Dashboard**: Verified live SQLite KPIs, revenue/expense summaries, branch overview, and cargo manifest table.
- **Alaab Diris (Outgoing Cargo) & Live Price Calculator**: Verified dynamic rule lookup (`Electronics` -> `Nairobi` -> `15 kg`), live price preview (`$81.00` base / custom `$125.00`), payment split (`$80.00` paid, `$45.00` balance, `Partial`), and creation of `GLR-2026-1007`.
- **7-Stage Tracking & Double-Dispatch Guard**: Verified progression from `Package In` to `OUT` (`Flight ET304 Manifest`) with timestamped custody log. Confirmed attempting duplicate `OUT` update without manager authorization triggers HTTP `409 Conflict` and UI warning.
- **Tickets & Dib u Diwaan Gelin**: Verified passenger ticket registration auto-synchronizes into the `Dib u Diwaan Gelin` ticket payment register inside an atomic SQLite transaction.
- **Bilingual EN/SO & Light/Dark Theme**: Verified top-bar language toggle switches labels to Somali (`SO`) and Dark Mode toggles cleanly across views.

### Round 2 — Restart Persistence, Visual Polish, Print, Backup & Mobile
- **Session & Persistence Across Server Restart**: Re-opened app after restart, verified Employee Sign In gate (`admin`), confirmed `GLR-2026-1007` persisted (`7` shipments, `$869.79` cargo revenue, `$1,642.29` net operating income), and verified single-line table badges on Dashboard.
- **Tracking Pane & QR Alignment**: Confirmed `Matching Shipments (7)` list populates on direct deep-link navigation and QR block stays aligned horizontally with shipment details.
- **Print Receipt Modal**: Verified A4 Document and 80mm Thermal switchers, GALEYR corporate crest, QR code, itemized charges, balance due, and officer/customer signature blocks.
- **Warehouse, Expenses, Finance & Excel Import Views**: Verified rendering with zero browser console errors or warnings.
- **Atomic SQLite WAL Backup**: Triggered `Create SQLite Backup Now` and verified snapshot creation (`galeyr-backup-2026-12-09T18-32-40-867Z.db`, `208.0 KB`).
- **Mobile Viewport (`390x844`)**: Verified responsive drawer menu, zero horizontal overflow, and readable card layout.

---

## 4. Security Verification Checklist

- **Authentication & Password Storage**: `crypto.scryptSync` with 16-byte random salt and `crypto.timingSafeEqual`; login history logged with IP and user-agent.
- **In-Memory Session Tokens**: HMAC-SHA256 signed Bearer tokens stored exclusively in React memory (never persisted in `localStorage` or `sessionStorage`).
- **RBAC & Branch Isolation**: Middleware enforces role permissions (`requirePermission`) and restricts branch staff to their assigned branch (`GOBOLADA`).
- **SQL Injection Prevention**: 100% parameterized prepared statements via `node:sqlite`.
- **Financial Integrity**: Payments and status updates execute in atomic transactions (`runInTransaction`); completed receipts/payments require authorized manager reversal with mandatory reason and audit log entry.

---

## 5. Desktop Packaging Note

The Linux build container runs and builds the full-stack React + Express + SQLite ERP web application cleanly (`npm run build` / `npm start`). Compiling a native Windows `.exe` Electron installer requires a Windows host or cross-compilation environment with `electron-builder`, whose exact wrapper steps are documented in `INSTALLATION_GUIDE.md`.
