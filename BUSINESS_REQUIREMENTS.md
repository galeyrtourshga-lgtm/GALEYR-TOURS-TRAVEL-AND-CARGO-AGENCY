# BUSINESS_REQUIREMENTS.md — GALEYR TOURS TRAVEL AND CARGO AGENCY

## 1. Company Profile & Localization
- **Legal / Brand Name**: GALEYR TOURS TRAVEL AND CARGO AGENCY
- **Languages**: Full English (`EN`) and Somali (`SO`) operational interface toggle.
- **Currencies**: USD primary ledger currency with configurable multi-currency exchange display (`USD`, `SOS`, `KES`, `AED`, `ETB`).
- **Themes**: Professional corporate Light & Dark themes.

## 2. Core Functional Modules
1. **Alaabta Timi (Received Cargo)** & **Alaab Diris (Outgoing Cargo)**:
   - Unified shipment lifecycle with `Package In`, `Prepared for Dispatch`, `OUT`, `In Transit`, `Ready for Collection`, `Delivered`, `Pending`, `On Hold`, `Returned`.
   - Automatic timestamping and actor logging on every status change.
   - Prevents double-dispatch or double-delivery without authorized reversal.
2. **Shipment Tracking & QR Identification**:
   - Search by tracking number, sender, receiver, or phone number.
   - 7-stage visual shipment timeline with employee attribution and QR code label generation.
3. **Warehouse Management**:
   - Incoming registration, bay/rack location (`warehouse_locations`), storage status, inter-branch cargo transfers, collection sign-off, damaged/missing/returned reporting, and inventory exports.
4. **Gobolada (Branch & Location Management)**:
   - Multi-branch hub control (Hargeisa HQ, Mogadishu, Nairobi, Kampala, Dubai, Addis Ababa).
   - Branch-level isolation for branch staff; consolidated head-office view for Super Admin & General Manager.
5. **Cargo Price List & Live Rate Calculator**:
   - Configurable pricing rules by item category, item name, pricing unit (`per_kg` / `per_piece`), minimum charge, additional handling fees, special customer discounts, and destination.
6. **Day-to-Day Expenses**:
   - Configurable categories, paid/unpaid tracking, payment methods, receipt references, and automated daily/weekly/monthly/annual totals by employee, branch, and category.
7. **Tickets & Dib u Diwaan Gelin (Synced Payment Register)**:
   - Full passenger ticketing tied directly to the payment register and customer/financial ledgers.
8. **Customer CRM & Financial Accounting**:
   - Customer profiles linked automatically to all shipments, tickets, payments, and outstanding balances.
   - Income ledger, expense ledger, branch cash balances, daily cash closing, authorized reversal/adjustment transactions, and P&L statements.
9. **Reports, Printing, Excel Import/Export, Backup & Security**:
   - Export reports to PDF, Excel (`.xlsx`), and CSV.
   - Printable A4 and 80mm thermal receipts for cargo receiving, dispatch, delivery, quotations, payments, expenses, and tickets.
   - 7-sheet Excel workbook import with preview, validation, duplicate detection, and reconciliation report.
   - Role-based access control (8 roles), audit logs, login history, internal notifications, WhatsApp template preparation, and SQLite database backup/restore.
