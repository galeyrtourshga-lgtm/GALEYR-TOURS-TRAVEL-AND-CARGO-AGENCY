# TESTING_PLAN.md — GALEYR ERP

## 1. Automated Unit Tests (`node:test`)
- `src/utils/erpLogic.test.ts`:
  - Cargo pricing calculation (`per_kg`, `per_piece`, minimum charge floor, handling fee, VIP discount, invalid inputs).
  - Payment & outstanding balance state derivation (`Paid`, `Partial`, `Unpaid`, overpayment clamping).
  - Shipment status workflow transition rules & double-dispatch/double-delivery prevention.
  - Excel date, phone, and weight normalization (`"15 kg"`, `"15.5KG"`, Excel serial dates, inconsistent strings).
  - Profit & Loss accounting separation (`Total Cargo/Ticket Revenue` vs `Collected Cash` vs `Net Operating Income`).

## 2. End-to-End Integration & Browser Tests
- First-run admin claim and authenticated session protection (`401` when unauthenticated, role/branch enforcement).
- Registering Received (`Alaabta Timi`) and Outgoing (`Alaab Diris`) cargo with live pricing calculation.
- Advancing 7-stage shipment status with timestamp + employee audit logging and QR code generation.
- Creating a Passenger Ticket and verifying automatic synchronization into `Dib u Diwaan Gelin` (`ticket_payments`).
- Recording a Daily Expense and verifying Dashboard Net Operating Income updates immediately.
- Downloading the 7-sheet Excel template, running Import Preview, verifying duplicate & invalid row detection, and committing import.
- Generating A4 & thermal printable receipts, exporting CSV/Excel/PDF reports, and verifying SQLite backup download & integrity.
