# DATABASE_ARCHITECTURE.md — GALEYR Online Cargo & Logistics ERP

## 1. Engine & Integrity Controls
- **Database**: Hosted Cloud SQL for PostgreSQL 15+ (`shaped-augury-pklwk` / `europe-west2` / instance `ai-studio-6b705879`).
- **ORM & Pool**: Drizzle ORM (`src/db/schema.ts`, `src/db/index.ts`) using `pg.Pool` with structured environment variables (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`).
- **Monetary & Measurement Precision**:
  - Monetary amounts and balances: `numeric(14, 2)`
  - Tax rates: `numeric(5, 2)`
  - Weights and volumes: `numeric(12, 3)`
- **Operational Guarantees**:
  - **Row-Locked Concurrency-Safe Numbering**: `numbering_settings` increments `next_number = next_number + 1` atomically inside database transactions (`UPDATE ... RETURNING`).
  - **Optimistic Locking**: `version` column on `branches`, `users`, `company_settings`, `document_settings`, `customers`, `shipments`, `invoices`, `payments`, `deliveries`, and `expenses`.
  - **Soft Delete**: `deleted_at` on `branches`, `users`, `uploaded_files`, `customers`, `shipments`, `shipment_items`, `warehouses`, `warehouse_locations`, `warehouse_transactions`, `invoices`, `invoice_items`, `payments`, `receipts`, `drivers`, `vehicles`, `deliveries`, and `expenses`.
  - **Singleton Integrity**: `singleton_key` (`UNIQUE`, `'DEFAULT'`) on `company_settings` and `document_settings`.
  - **Immutable Audit Trail**: Append-only `audit_logs` capturing `user_id`, `branch_id`, `module`, `action`, `entity_type`, `entity_id`, `old_values`, `new_values`, `ip_address`, `user_agent`, and `created_at`.

## 2. PostgreSQL Enums (10)
- `user_status`: `ACTIVE`, `INACTIVE`, `SUSPENDED`
- `shipment_status`: `PENDING`, `BOOKED`, `IN_WAREHOUSE`, `IN_TRANSIT`, `ARRIVED`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED`
- `invoice_status`: `DRAFT`, `UNPAID`, `PARTIALLY_PAID`, `PAID`, `CANCELLED`
- `delivery_status`: `PENDING`, `ASSIGNED`, `OUT_FOR_DELIVERY`, `DELIVERED`, `FAILED`, `RETURNED`
- `cargo_type`: `AIR`, `SEA`, `LAND`
- `payment_method`: `CASH`, `ZAAD`, `EDAHAB`, `CHEQUE`, `BANK_TRANSFER`, `CARD`
- `warehouse_tx_type`: `RECEIVE`, `RELEASE`, `TRANSFER_OUT`, `TRANSFER_IN`, `ADJUST`
- `expense_status`: `PENDING`, `APPROVED`, `REJECTED`
- `numbering_entity`: `CUSTOMER`, `CARGO`, `REGISTRATION`, `INVOICE`, `RECEIPT`, `PAYMENT`, `DELIVERY`, `EXPENSE`, `TICKET`, `TRANSFER`
- `pricing_unit`: `PER_KG`, `PER_PIECE`, `FLAT_ENVELOPE`, `FLAT_PARCEL`

## 3. Relational Tables (33)

### Phase 1 Core Foundation (10 tables)
1. `branches` (`id`, `code` unique, `name` unique, `city`, `region`, `country`, `phone`, `email`, `address`, `manager_name`, `is_main`, `is_active`, `version`, timestamps, `deleted_at`)
2. `roles` (`id`, `name` unique, `slug` unique, `description`, `is_system`, `has_all_branches`, timestamps)
3. `permissions` (`id`, `code` unique, `module`, `action`, `description`, timestamps)
4. `role_permissions` (`id`, `role_id` -> `roles.id` ON DELETE CASCADE, `permission_id` -> `permissions.id` ON DELETE CASCADE, unique `(role_id, permission_id)`)
5. `users` (`id`, `uid` unique, `employee_code` unique, `full_name`, `email` unique, `phone`, `role_id` -> `roles.id` RESTRICT, `branch_id` -> `branches.id` SET NULL, `status`, `has_all_branches`, `failed_login_attempts`, `locked_until`, `last_login_at`, `version`, timestamps, `deleted_at`)
6. `sessions` (`id`, `user_id` -> `users.id` CASCADE, `token_hash` unique, `ip_address`, `user_agent`, `expires_at`, `revoked_at`, timestamps)
7. `company_settings` (`id`, `singleton_key` unique, `company_name`, `tagline`, contacts, `default_currency`, `default_language`, `tax_rate`, `logo_url`, `stamp_url`, `signature_url`, `version`, timestamps)
8. `document_settings` (`id`, `singleton_key` unique, bilingual EN/SO footers, `waybill_terms`, `show_somali_labels`, `receipt_paper_size`, `version`, timestamps)
9. `numbering_settings` (`id`, `entity` unique, `prefix`, `padding`, `next_number`, `reset_yearly`, timestamps)
10. `uploaded_files` (`id`, `file_name`, `mime_type`, `size_bytes`, `storage_key` unique, `url`, `entity_type`, `entity_id`, `uploaded_by` -> `users.id` SET NULL, timestamps, `deleted_at`)

### Phase 2–4 Domain Tables (18 tables)
11. `customers` (`id`, `customer_number` unique, `full_name`, `phone`, `email`, `address`, `city`, `branch_id` -> `branches.id` RESTRICT, `balance`, `notes`, `version`, timestamps, `deleted_at`)
12. `shipments` (`id`, `cargo_number` unique, `sheet_type`, `shipment_date`, `customer_id` -> `customers.id` RESTRICT, `branch_id` -> `branches.id` RESTRICT, `destination_branch_id` -> `branches.id` SET NULL, `cargo_type`, `status`, sender/receiver fields, weights/volume, `rate_per_unit`, `shipping_charge`, `additional_expenses`, `discount_amount`, `total_amount`, `amount_paid`, `balance_due`, `balance_note`, `is_free`, `payment_status`, `dispatched`, `goods_status`, `dispatched_at`, `call_status`, `cargo_condition`, `received_by_name`, `released_by_name`, `pricing_rule_id`, `pricing_snapshot`, `public_tracking_enabled`, `created_by` -> `users.id` SET NULL, `version`, timestamps, `deleted_at`)
13. `shipment_items` (`id`, `shipment_id` -> `shipments.id` CASCADE, `description`, `category`, `quantity`, `weight`, `volume`, `unit_price`, `total_price`, timestamps, `deleted_at`)
14. `shipment_status_history` (`id`, `shipment_id` -> `shipments.id` CASCADE, `status`, `location`, `notes`, `changed_by` -> `users.id` SET NULL, timestamps)
15. `warehouses` (`id`, `code` unique, `name`, `branch_id` -> `branches.id` RESTRICT, `address`, `is_active`, timestamps, `deleted_at`)
16. `warehouse_locations` (`id`, `warehouse_id` -> `warehouses.id` CASCADE, `zone`, `rack`, `shelf`, `code`, unique `(warehouse_id, code)`, `capacity_kg`, `is_active`, timestamps, `deleted_at`)
17. `warehouse_transactions` (`id`, `shipment_id` -> `shipments.id` RESTRICT, `warehouse_id` -> `warehouses.id` RESTRICT, `location_id` -> `warehouse_locations.id` SET NULL, `tx_type`, `quantity`, `weight`, `reference_no`, `notes`, `performed_by` -> `users.id` SET NULL, timestamps, `deleted_at`)
18. `invoices` (`id`, `invoice_number` unique, `customer_id` -> `customers.id` RESTRICT, `shipment_id` -> `shipments.id` SET NULL, `branch_id` -> `branches.id` RESTRICT, `status`, `issue_date`, `due_date`, `subtotal`, `discount_amount`, `tax_amount`, `total_amount`, `amount_paid`, `balance_due`, `notes`, `cancelled_reason`, `created_by` -> `users.id` SET NULL, `version`, timestamps, `deleted_at`)
19. `invoice_items` (`id`, `invoice_id` -> `invoices.id` CASCADE, `description`, `quantity`, `unit_price`, `total_price`, timestamps, `deleted_at`)
20. `payments` (`id`, `payment_number` unique, `invoice_id` -> `invoices.id` SET NULL, `customer_id` -> `customers.id` RESTRICT, `branch_id` -> `branches.id` RESTRICT, `amount`, `method`, `reference_no`, `paid_at`, `is_voided`, `void_reason`, `voided_at`, `received_by` -> `users.id` SET NULL, `version`, timestamps, `deleted_at`)
21. `receipts` (`id`, `receipt_number` unique, `payment_id` -> `payments.id` SET NULL unique, `customer_id` -> `customers.id` RESTRICT, `branch_id` -> `branches.id` RESTRICT, `receipt_date`, `customer_name`, `customer_phone`, `amount`, `amount_in_words_en`, `amount_in_words_so`, `description`, `payment_method`, `receiver_name`, `payer_name`, `is_voided`, `issued_by` -> `users.id` SET NULL, timestamps, `deleted_at`)
22. `drivers` (`id`, `full_name`, `phone`, `license_number`, `branch_id` -> `branches.id` RESTRICT, `is_active`, timestamps, `deleted_at`)
23. `vehicles` (`id`, `plate_number` unique, `model`, `vehicle_type`, `capacity_kg`, `branch_id` -> `branches.id` RESTRICT, `is_active`, timestamps, `deleted_at`)
24. `deliveries` (`id`, `delivery_number` unique, `shipment_id` -> `shipments.id` RESTRICT, `branch_id` -> `branches.id` RESTRICT, `driver_id` -> `drivers.id` SET NULL, `vehicle_id` -> `vehicles.id` SET NULL, `status`, receiver fields, `scheduled_at`, `delivered_at`, proof fields, `notes`, `version`, timestamps, `deleted_at`)
25. `delivery_status_history` (`id`, `delivery_id` -> `deliveries.id` CASCADE, `status`, `notes`, `changed_by` -> `users.id` SET NULL, timestamps)
26. `expenses` (`id`, `expense_number` unique, `branch_id` -> `branches.id` RESTRICT, `shipment_id` -> `shipments.id` SET NULL, `category`, `description`, `amount`, `payment_method`, `expense_date`, `expense_day`, `recorded_by_name`, `route_label`, `receipt_ref`, `notes`, `attachment_file_id` -> `uploaded_files.id` SET NULL, `status`, `created_by` -> `users.id` SET NULL, `approved_by` -> `users.id` SET NULL, `approved_at`, `version`, timestamps, `deleted_at`)
27. `notifications` (`id`, `user_id` -> `users.id` CASCADE, `branch_id` -> `branches.id` CASCADE, `title`, `message`, `entity_type`, `entity_id`, `is_read`, `read_at`, timestamps)
28. `audit_logs` (`id`, `user_id` -> `users.id` SET NULL, `branch_id` -> `branches.id` SET NULL, `module`, `action`, `entity_type`, `entity_id`, `old_values` jsonb, `new_values` jsonb, `ip_address`, `user_agent`, timestamps)

### 7-Worksheet ERP Modules (5 tables)
29. `pricing_rules` (`id`, `item_code` unique, `item_category`, `item_name`, `destination`, `pricing_unit`, `unit_rate`, `min_charge`, `handling_fee`, `bulk_discount_pct`, `handling_notes`, `active`, `version`, timestamps, `deleted_at`)
30. `pricing_rule_history` (`id`, `pricing_rule_id` -> `pricing_rules.id` CASCADE, `item_code`, `destination`, `pricing_unit`, `unit_rate`, `min_charge`, `handling_fee`, `version`, `change_reason`, `changed_by` -> `users.id` SET NULL, `created_at`)
31. `cargo_transfers` (`id`, `transfer_number` unique, `shipment_id` -> `shipments.id` RESTRICT, `from_branch_id` -> `branches.id` RESTRICT, `to_branch_id` -> `branches.id` RESTRICT, `vehicle_or_flight`, `transfer_status`, `dispatched_by`, `received_by`, `dispatched_at`, `received_at`, `notes`, timestamps)
32. `passenger_tickets` (`id`, `ticket_code` unique, `branch_id` -> `branches.id` RESTRICT, `customer_id` -> `customers.id` SET NULL, `registration_date`, `passenger_name`, `telephone`, `departure_city`, `destination`, `airline`, `booking_reference`, `flight_date`, `ticket_price`, `amount_paid`, `balance_due`, `payment_status`, `remarks`, `recorded_by_name`, `created_by` -> `users.id` SET NULL, `version`, timestamps, `deleted_at`)
33. `passenger_ticket_payments` (`id`, `ticket_id` -> `passenger_tickets.id` CASCADE, `payment_number` unique, `receipt_number`, `amount`, `method`, `paid_at`, `remarks`, `received_by` -> `users.id` SET NULL, `created_at`)
