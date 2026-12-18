# SYSTEM_AUDIT.md — GALEYR TOURS TRAVEL AND CARGO AGENCY

## 1. Existing Workspace Audit
- **Initial Runtime Stack**: Vite + React 19 + TypeScript + Tailwind CSS v4 + Express (`express` 4.21.2) + Node.js v22.23.5 (`node:sqlite` native relational SQLite engine available).
- **Initial Codebase State**: Clean starter template (`src/App.tsx`, `src/main.tsx`, `src/index.css`, `index.html`, `package.json`, `vite.config.ts`). No legacy Electron or SQLite database files exist in the workspace, and no Excel `.xlsx` file is attached in the container filesystem.
- **Implication for Architecture**:
  - Rather than building a fragile local-only prototype, we implement a **real full-stack relational ERP** backed by an Express API server and transactional SQLite (`node:sqlite` with WAL mode, foreign keys, migrations, and atomic backup/restore) plus full `.xlsx`/`.xls`/`.csv` Excel Workbook Import (supporting all 7 legacy GALEYR worksheets with preview, column auto-mapping, duplicate detection, and reconciliation reporting) and full 7-sheet Excel Workbook Export.

## 2. Legacy 7-Worksheet Excel Model Audit
The operational workflow of **GALEYR TOURS TRAVEL AND CARGO AGENCY** centers on seven interconnected spreadsheets:
1. **ALAABTA TIMI (Received Cargo)**: Tracks inbound shipments (`Package In`, `OUT`, `Delivered`, `Pending`, `On Hold`, `Returned`), sender/receiver phones, origin/destination branches, KG weight, cargo price, balance due, assigned officer, and timestamps.
2. **ALAAB DIRIS (Outgoing Cargo)**: Tracks outbound dispatches with shipment reference, item type/description, shipping price, additional expenses, amount paid, outstanding balance, payment status, and responsible employee.
3. **GOBOLADA (Branches & Locations)**: Manages regional hubs (Hargeisa HQ, Mogadishu, Nairobi, Kampala, Dubai, Addis Ababa) with branch managers, staff rosters, contact phones, addresses, and operating status.
4. **DAY TO DAY EXPENSES (Daily Expenses)**: Tracks operational expenses by date, day name, employee, category, branch/route, payment method, amount, receipt reference, and paid/unpaid status.
5. **CARGO PRICE LIST (Shipping Rates)**: Stores configurable rates per KG or per piece, minimum charges, handling fees, destination corridors, and special customer pricing rules.
6. **TICKETS (Passenger & Travel)**: Manages airline bookings, passenger phones, routes, travel dates, ticket prices, amount paid, outstanding balances, and booking/payment status.
7. **DIB U DIWAAN GELIN (Ticket Payment Register)**: Synchronized payment ledger connected directly to the Tickets module so ticket balances and payments never drift out of sync.

## 3. Gaps Identified in Spreadsheet Workflows & Solutions
| Spreadsheet Limitation | ERP Improvement Implemented |
| :--- | :--- |
| Duplicate or conflicting manual IDs across sheets | Unified `shipments` master ledger with deterministic `GLR-YYYY-NNNN` tracking numbers, QR codes, and duplicate checks |
| Disconnected `TICKETS` vs `DIB U DIWAAN GELIN` totals | Single transactional SQLite linkage (`tickets` + `ticket_payments`) updating balances atomically |
| Hardcoded / manual freight price lookups | Dynamic Pricing Engine calculating `max(min_charge, weight * rate + handling) - discount` from database rules |
| No warehouse bin tracking or double-dispatch guard | `warehouse_items` & `cargo_transfers` with server-side transition guards preventing duplicate dispatch/delivery |
| Lack of audit trail, RBAC, or branch data isolation | `scrypt` hashed passwords, 8 RBAC roles, branch-scoped queries, login history, and immutable `audit_logs` |
| Revenue confused with net profit | Separate Income Ledger, Expense Ledger, Daily Cash Closing, and true P&L (`Net Operating Income = Recognized Income - Expenses`) |
