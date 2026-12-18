# SYSTEM_IMPLEMENTATION_PLAN.md — GALEYR ERP

## Phased Delivery Roadmap
1. **Phase 1–2 (Audit & Architecture)**: System audit, business requirements, relational database design, and project scaffolding.
2. **Phase 3 (Database & Historical Excel Engine)**: SQLite schema + migrations (`server/db.ts`), deterministic seed dataset, 7-worksheet Excel parser with preview/duplicate/reconciliation (`server/excel.ts`), and SQLite backup/restore.
3. **Phase 4 (Auth, RBAC & Multi-Branch)**: `scrypt` authentication, first-run Super Admin setup claim, HMAC-signed Bearer session tokens, 8-role permission matrix, login history, and branch-scoped access enforcement.
4. **Phase 5–6 (Cargo, Tracking & Warehouse)**: `Alaabta Timi` (Received Cargo), `Alaab Diris` (Outgoing Cargo), 7-stage timeline + QR codes, warehouse bins, inter-branch transfers, damaged/missing/returned incident logs, and double-dispatch guard.
5. **Phase 7–8 (Pricing, Finance, Ticketing & Expenses)**: Dynamic pricing calculator, `Day to Day Expenses`, `Tickets` + synced `Dib u Diwaan Gelin` register, customer CRM, income/expense ledgers, daily cash closing, and P&L calculations.
6. **Phase 9–10 (Dashboard, Reports, Printing & Notifications)**: Live SQL dashboard analytics, PDF/Excel/CSV report exports, A4 & 80mm thermal receipts, and internal/WhatsApp-ready notifications.
7. **Phase 11–12 (Security, Testing & Packaging)**: Pure logic unit tests (`node:test`), headless Chromium UI verification, security review, installation guide, user manual, and testing report.

## Offline-First Multi-Branch Sync Design
- Each transaction carries a globally unique reference ID and UTC ISO timestamp (`created_at` / `updated_at`), with server-side database transactions (`BEGIN IMMEDIATE ... COMMIT`) and idempotent import/reconciliation keys so branches never overwrite or duplicate records when syncing via exported Excel/JSON batches or central server deployment.
