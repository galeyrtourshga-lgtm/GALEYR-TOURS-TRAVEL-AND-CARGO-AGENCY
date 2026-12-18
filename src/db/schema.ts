import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ============================================================================
// ENUMS
// ============================================================================

export const userStatusEnum = pgEnum('user_status', ['ACTIVE', 'INACTIVE', 'SUSPENDED']);

export const shipmentStatusEnum = pgEnum('shipment_status', [
  'PENDING',
  'BOOKED',
  'IN_WAREHOUSE',
  'IN_TRANSIT',
  'ARRIVED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]);

export const invoiceStatusEnum = pgEnum('invoice_status', [
  'DRAFT',
  'UNPAID',
  'PARTIALLY_PAID',
  'PAID',
  'CANCELLED',
]);

export const deliveryStatusEnum = pgEnum('delivery_status', [
  'PENDING',
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'FAILED',
  'RETURNED',
]);

export const cargoTypeEnum = pgEnum('cargo_type', ['AIR', 'SEA', 'LAND']);

export const paymentMethodEnum = pgEnum('payment_method', [
  'CASH',
  'ZAAD',
  'EDAHAB',
  'CHEQUE',
  'BANK_TRANSFER',
  'CARD',
]);

export const warehouseTxTypeEnum = pgEnum('warehouse_tx_type', [
  'RECEIVE',
  'RELEASE',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUST',
]);

export const expenseStatusEnum = pgEnum('expense_status', ['PENDING', 'APPROVED', 'REJECTED']);

export const numberingEntityEnum = pgEnum('numbering_entity', [
  'CUSTOMER',
  'CARGO',
  'REGISTRATION',
  'INVOICE',
  'RECEIPT',
  'PAYMENT',
  'DELIVERY',
  'EXPENSE',
  'TICKET',
  'TRANSFER',
  'QUOTATION',
  'MANIFEST',
]);

export const pricingUnitEnum = pgEnum('pricing_unit', [
  'PER_KG',
  'PER_PIECE',
  'FLAT_ENVELOPE',
  'FLAT_PARCEL',
]);

// ============================================================================
// PHASE 1 CORE FOUNDATION TABLES
// ============================================================================

export const branches = pgTable(
  'branches',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    name: text('name').notNull().unique(),
    city: text('city').notNull(),
    region: text('region').notNull().default(''),
    country: text('country').notNull().default('Somaliland'),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    address: text('address').notNull().default(''),
    managerName: text('manager_name').notNull().default(''),
    isMain: boolean('is_main').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_branches_city').on(table.city),
    index('idx_branches_deleted_at').on(table.deletedAt),
  ]
);

export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  description: text('description').notNull().default(''),
  isSystem: boolean('is_system').notNull().default(false),
  hasAllBranches: boolean('has_all_branches').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const permissions = pgTable(
  'permissions',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    module: text('module').notNull(),
    action: text('action').notNull(),
    description: text('description').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_permissions_module').on(table.module)]
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: serial('id').primaryKey(),
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: integer('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_role_permissions_pair').on(table.roleId, table.permissionId),
    index('idx_role_permissions_role_id').on(table.roleId),
    index('idx_role_permissions_permission_id').on(table.permissionId),
  ]
);

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').unique(),
    employeeCode: text('employee_code').notNull().unique(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull().unique(),
    phone: text('phone').notNull().default(''),
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    status: userStatusEnum('status').notNull().default('ACTIVE'),
    hasAllBranches: boolean('has_all_branches').notNull().default(false),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    mfaSecretEncrypted: text('mfa_secret_encrypted').notNull().default(''),
    mfaBackupCodesHash: jsonb('mfa_backup_codes_hash').$type<string[]>().notNull().default([]),
    lastReauthAt: timestamp('last_reauth_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_users_role_id').on(table.roleId),
    index('idx_users_branch_id').on(table.branchId),
    index('idx_users_status').on(table.status),
    index('idx_users_deleted_at').on(table.deletedAt),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    ipAddress: text('ip_address').notNull().default(''),
    userAgent: text('user_agent').notNull().default(''),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_sessions_user_id').on(table.userId),
    index('idx_sessions_expires_at').on(table.expiresAt),
  ]
);

export const companySettings = pgTable('company_settings', {
  id: serial('id').primaryKey(),
  singletonKey: text('singleton_key').notNull().unique().default('DEFAULT'),
  companyName: text('company_name').notNull().default('GALEYR Tours & Travel Agency LTD'),
  tagline: text('tagline').notNull().default('Air Tickets & Cargo Logistics'),
  phonePrimary: text('phone_primary').notNull().default('+252 63 442 1100'),
  phoneSecondary: text('phone_secondary').notNull().default('+252 61 552 3456'),
  whatsapp: text('whatsapp').notNull().default('+252 63 442 1100'),
  email: text('email').notNull().default('info@galeyrcargo.com'),
  website: text('website').notNull().default('https://galeyrcargo.com'),
  address: text('address').notNull().default('Main Road, Hargeisa HQ'),
  city: text('city').notNull().default('Hargeisa'),
  country: text('country').notNull().default('Somaliland'),
  defaultCurrency: text('default_currency').notNull().default('USD'),
  defaultLanguage: text('default_language').notNull().default('en'),
  taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
  logoUrl: text('logo_url').notNull().default(''),
  stampUrl: text('stamp_url').notNull().default(''),
  signatureUrl: text('signature_url').notNull().default(''),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const documentSettings = pgTable('document_settings', {
  id: serial('id').primaryKey(),
  singletonKey: text('singleton_key').notNull().unique().default('DEFAULT'),
  receiptFooterEn: text('receipt_footer_en').notNull().default('Safe Travel, Great Experience'),
  receiptFooterSo: text('receipt_footer_so').notNull().default('Safar Wanaagsan, Adeeg Hufan'),
  invoiceFooterEn: text('invoice_footer_en')
    .notNull()
    .default('Thank you for trusting GALEYR Tours & Travel Agency LTD.'),
  invoiceFooterSo: text('invoice_footer_so')
    .notNull()
    .default('Mahadsanid sida aad u aamintay GALEYR Tours & Travel Agency LTD.'),
  waybillTerms: text('waybill_terms')
    .notNull()
    .default('All shipments are subject to standard GALEYR carrier inspection and tariff terms.'),
  showSomaliLabels: boolean('show_somali_labels').notNull().default(true),
  receiptPaperSize: text('receipt_paper_size').notNull().default('A5'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const numberingSettings = pgTable('numbering_settings', {
  id: serial('id').primaryKey(),
  entity: numberingEntityEnum('entity').notNull().unique(),
  prefix: text('prefix').notNull(),
  padding: integer('padding').notNull().default(6),
  nextNumber: integer('next_number').notNull().default(1),
  resetYearly: boolean('reset_yearly').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const uploadedFiles = pgTable(
  'uploaded_files',
  {
    id: serial('id').primaryKey(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    url: text('url').notNull(),
    entityType: text('entity_type').notNull().default('GENERAL'),
    entityId: integer('entity_id'),
    uploadedBy: integer('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_uploaded_files_entity').on(table.entityType, table.entityId),
    index('idx_uploaded_files_uploaded_by').on(table.uploadedBy),
  ]
);

// ============================================================================
// PHASE 2–4 DOMAIN TABLES (FULL INTEGRATED RELATIONAL ARCHITECTURE)
// ============================================================================

export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    customerNumber: text('customer_number').notNull().unique(),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull(),
    email: text('email').notNull().default(''),
    address: text('address').notNull().default(''),
    city: text('city').notNull().default(''),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    balance: numeric('balance', { precision: 14, scale: 2 }).notNull().default('0.00'),
    notes: text('notes').notNull().default(''),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_customers_branch_id').on(table.branchId),
    index('idx_customers_phone').on(table.phone),
    index('idx_customers_full_name').on(table.fullName),
    index('idx_customers_deleted_at').on(table.deletedAt),
  ]
);

export const shipments = pgTable(
  'shipments',
  {
    id: serial('id').primaryKey(),
    cargoNumber: text('cargo_number').notNull().unique(),
    sheetType: text('sheet_type').notNull().default('MAIN_CARGO'),
    shipmentDate: text('shipment_date').notNull().default(''),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    destinationBranchId: integer('destination_branch_id').references(() => branches.id, {
      onDelete: 'set null',
    }),
    cargoType: cargoTypeEnum('cargo_type').notNull().default('AIR'),
    status: shipmentStatusEnum('status').notNull().default('IN_WAREHOUSE'),
    senderName: text('sender_name').notNull().default(''),
    senderPhone: text('sender_phone').notNull().default(''),
    receiverName: text('receiver_name').notNull().default(''),
    receiverPhone: text('receiver_phone').notNull().default(''),
    originCity: text('origin_city').notNull().default(''),
    destinationCity: text('destination_city').notNull().default(''),
    itemDescription: text('item_description').notNull().default(''),
    packagesCount: integer('packages_count').notNull().default(1),
    totalWeight: numeric('total_weight', { precision: 12, scale: 3 }).notNull().default('0.000'),
    chargeableWeight: numeric('chargeable_weight', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    totalVolume: numeric('total_volume', { precision: 12, scale: 3 }).notNull().default('0.000'),
    ratePerUnit: numeric('rate_per_unit', { precision: 14, scale: 2 }).notNull().default('0.00'),
    shippingCharge: numeric('shipping_charge', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    additionalExpenses: numeric('additional_expenses', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    amountPaid: numeric('amount_paid', { precision: 14, scale: 2 }).notNull().default('0.00'),
    balanceDue: numeric('balance_due', { precision: 14, scale: 2 }).notNull().default('0.00'),
    balanceNote: text('balance_note').notNull().default(''),
    isFree: boolean('is_free').notNull().default(false),
    paymentStatus: text('payment_status').notNull().default('UNPAID'),
    dispatched: boolean('dispatched').notNull().default(false),
    goodsStatus: text('goods_status').notNull().default('Package in'),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    callStatus: text('call_status').notNull().default(''),
    cargoCondition: text('cargo_condition').notNull().default(''),
    receivedByName: text('received_by_name').notNull().default(''),
    releasedByName: text('released_by_name').notNull().default(''),
    pricingRuleId: integer('pricing_rule_id'),
    pricingSnapshot: jsonb('pricing_snapshot'),
    customFields: jsonb('custom_fields').$type<Record<string, string>>().notNull().default({}),
    notes: text('notes').notNull().default(''),
    publicTrackingEnabled: boolean('public_tracking_enabled').notNull().default(true),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_shipments_sheet_type').on(table.sheetType),
    index('idx_shipments_shipment_date').on(table.shipmentDate),
    index('idx_shipments_customer_id').on(table.customerId),
    index('idx_shipments_branch_id').on(table.branchId),
    index('idx_shipments_dest_branch_id').on(table.destinationBranchId),
    index('idx_shipments_status').on(table.status),
    index('idx_shipments_receiver_phone').on(table.receiverPhone),
    index('idx_shipments_deleted_at').on(table.deletedAt),
  ]
);

export const sheetColumns = pgTable(
  'sheet_columns',
  {
    id: serial('id').primaryKey(),
    sheetType: text('sheet_type').notNull().default('MAIN_CARGO'),
    columnKey: text('column_key').notNull(),
    label: text('label').notNull(),
    dataType: text('data_type').notNull().default('TEXT'),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_sheet_columns_type_key').on(table.sheetType, table.columnKey),
    index('idx_sheet_columns_sheet_type').on(table.sheetType),
  ]
);

export const shipmentItems = pgTable(
  'shipment_items',
  {
    id: serial('id').primaryKey(),
    shipmentId: integer('shipment_id')
      .notNull()
      .references(() => shipments.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    category: text('category').notNull().default('General Cargo'),
    quantity: integer('quantity').notNull().default(1),
    weight: numeric('weight', { precision: 12, scale: 3 }).notNull().default('0.000'),
    volume: numeric('volume', { precision: 12, scale: 3 }).notNull().default('0.000'),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalPrice: numeric('total_price', { precision: 14, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('idx_shipment_items_shipment_id').on(table.shipmentId)]
);

export const shipmentStatusHistory = pgTable(
  'shipment_status_history',
  {
    id: serial('id').primaryKey(),
    shipmentId: integer('shipment_id')
      .notNull()
      .references(() => shipments.id, { onDelete: 'cascade' }),
    status: shipmentStatusEnum('status').notNull(),
    location: text('location').notNull().default(''),
    notes: text('notes').notNull().default(''),
    changedBy: integer('changed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_shipment_history_shipment_id').on(table.shipmentId),
    index('idx_shipment_history_changed_by').on(table.changedBy),
  ]
);

export const warehouses = pgTable(
  'warehouses',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    address: text('address').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('idx_warehouses_branch_id').on(table.branchId)]
);

export const warehouseLocations = pgTable(
  'warehouse_locations',
  {
    id: serial('id').primaryKey(),
    warehouseId: integer('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
    zone: text('zone').notNull(),
    rack: text('rack').notNull().default('R1'),
    shelf: text('shelf').notNull().default('S1'),
    code: text('code').notNull(),
    capacityKg: numeric('capacity_kg', { precision: 12, scale: 3 }).notNull().default('1000.000'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_warehouse_location_code').on(table.warehouseId, table.code),
    index('idx_warehouse_locations_warehouse_id').on(table.warehouseId),
  ]
);

export const warehouseTransactions = pgTable(
  'warehouse_transactions',
  {
    id: serial('id').primaryKey(),
    shipmentId: integer('shipment_id')
      .notNull()
      .references(() => shipments.id, { onDelete: 'restrict' }),
    warehouseId: integer('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'restrict' }),
    locationId: integer('location_id').references(() => warehouseLocations.id, {
      onDelete: 'set null',
    }),
    txType: warehouseTxTypeEnum('tx_type').notNull(),
    quantity: integer('quantity').notNull().default(1),
    weight: numeric('weight', { precision: 12, scale: 3 }).notNull().default('0.000'),
    referenceNo: text('reference_no').notNull().default(''),
    notes: text('notes').notNull().default(''),
    performedBy: integer('performed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_wh_tx_shipment_id').on(table.shipmentId),
    index('idx_wh_tx_warehouse_id').on(table.warehouseId),
    index('idx_wh_tx_location_id').on(table.locationId),
    index('idx_wh_tx_performed_by').on(table.performedBy),
  ]
);

export const invoices = pgTable(
  'invoices',
  {
    id: serial('id').primaryKey(),
    invoiceNumber: text('invoice_number').notNull().unique(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    shipmentId: integer('shipment_id').references(() => shipments.id, { onDelete: 'set null' }),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    status: invoiceStatusEnum('status').notNull().default('UNPAID'),
    issueDate: timestamp('issue_date', { withTimezone: true }).notNull().defaultNow(),
    dueDate: timestamp('due_date', { withTimezone: true }),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    amountPaid: numeric('amount_paid', { precision: 14, scale: 2 }).notNull().default('0.00'),
    balanceDue: numeric('balance_due', { precision: 14, scale: 2 }).notNull().default('0.00'),
    notes: text('notes').notNull().default(''),
    cancelledReason: text('cancelled_reason').notNull().default(''),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_invoices_customer_id').on(table.customerId),
    index('idx_invoices_shipment_id').on(table.shipmentId),
    index('idx_invoices_branch_id').on(table.branchId),
    index('idx_invoices_status').on(table.status),
    index('idx_invoices_deleted_at').on(table.deletedAt),
  ]
);

export const invoiceItems = pgTable(
  'invoice_items',
  {
    id: serial('id').primaryKey(),
    invoiceId: integer('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalPrice: numeric('total_price', { precision: 14, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('idx_invoice_items_invoice_id').on(table.invoiceId)]
);

export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    paymentNumber: text('payment_number').notNull().unique(),
    invoiceId: integer('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    method: paymentMethodEnum('method').notNull().default('CASH'),
    referenceNo: text('reference_no').notNull().default(''),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull().defaultNow(),
    isVoided: boolean('is_voided').notNull().default(false),
    voidReason: text('void_reason').notNull().default(''),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    receivedBy: integer('received_by').references(() => users.id, { onDelete: 'set null' }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_payments_invoice_id').on(table.invoiceId),
    index('idx_payments_customer_id').on(table.customerId),
    index('idx_payments_branch_id').on(table.branchId),
    index('idx_payments_method').on(table.method),
    index('idx_payments_paid_at').on(table.paidAt),
  ]
);

export const receipts = pgTable(
  'receipts',
  {
    id: serial('id').primaryKey(),
    receiptNumber: text('receipt_number').notNull().unique(),
    paymentId: integer('payment_id')
      .unique()
      .references(() => payments.id, { onDelete: 'set null' }),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    receiptDate: timestamp('receipt_date', { withTimezone: true }).notNull().defaultNow(),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone').notNull().default(''),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    amountInWordsEn: text('amount_in_words_en').notNull().default(''),
    amountInWordsSo: text('amount_in_words_so').notNull().default(''),
    description: text('description').notNull().default(''),
    paymentMethod: paymentMethodEnum('payment_method').notNull().default('CASH'),
    receiverName: text('receiver_name').notNull().default(''),
    payerName: text('payer_name').notNull().default(''),
    isVoided: boolean('is_voided').notNull().default(false),
    issuedBy: integer('issued_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_receipts_customer_id').on(table.customerId),
    index('idx_receipts_branch_id').on(table.branchId),
    index('idx_receipts_customer_phone').on(table.customerPhone),
    index('idx_receipts_receipt_date').on(table.receiptDate),
  ]
);

export const drivers = pgTable(
  'drivers',
  {
    id: serial('id').primaryKey(),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull(),
    licenseNumber: text('license_number').notNull().default(''),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('idx_drivers_branch_id').on(table.branchId)]
);

export const vehicles = pgTable(
  'vehicles',
  {
    id: serial('id').primaryKey(),
    plateNumber: text('plate_number').notNull().unique(),
    model: text('model').notNull().default(''),
    vehicleType: text('vehicle_type').notNull().default('Van'),
    capacityKg: numeric('capacity_kg', { precision: 12, scale: 3 }).notNull().default('1000.000'),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('idx_vehicles_branch_id').on(table.branchId)]
);

export const deliveries = pgTable(
  'deliveries',
  {
    id: serial('id').primaryKey(),
    deliveryNumber: text('delivery_number').notNull().unique(),
    shipmentId: integer('shipment_id')
      .notNull()
      .references(() => shipments.id, { onDelete: 'restrict' }),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    driverId: integer('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    status: deliveryStatusEnum('status').notNull().default('PENDING'),
    receiverName: text('receiver_name').notNull(),
    receiverPhone: text('receiver_phone').notNull(),
    deliveryAddress: text('delivery_address').notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    proofReceiverName: text('proof_receiver_name').notNull().default(''),
    proofSignatureUrl: text('proof_signature_url').notNull().default(''),
    proofPhotoUrl: text('proof_photo_url').notNull().default(''),
    notes: text('notes').notNull().default(''),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_deliveries_shipment_id').on(table.shipmentId),
    index('idx_deliveries_branch_id').on(table.branchId),
    index('idx_deliveries_driver_id').on(table.driverId),
    index('idx_deliveries_vehicle_id').on(table.vehicleId),
    index('idx_deliveries_status').on(table.status),
  ]
);

export const deliveryStatusHistory = pgTable(
  'delivery_status_history',
  {
    id: serial('id').primaryKey(),
    deliveryId: integer('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'cascade' }),
    status: deliveryStatusEnum('status').notNull(),
    notes: text('notes').notNull().default(''),
    changedBy: integer('changed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_delivery_history_delivery_id').on(table.deliveryId)]
);

export const expenses = pgTable(
  'expenses',
  {
    id: serial('id').primaryKey(),
    expenseNumber: text('expense_number').notNull().unique(),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    shipmentId: integer('shipment_id').references(() => shipments.id, { onDelete: 'set null' }),
    category: text('category').notNull(),
    description: text('description').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    paymentMethod: paymentMethodEnum('payment_method').notNull().default('CASH'),
    expenseDate: timestamp('expense_date', { withTimezone: true }).notNull().defaultNow(),
    expenseDay: text('expense_day').notNull().default(''),
    recordedByName: text('recorded_by_name').notNull().default('Khaliil'),
    routeLabel: text('route_label').notNull().default(''),
    receiptRef: text('receipt_ref').notNull().default(''),
    notes: text('notes').notNull().default(''),
    attachmentFileId: integer('attachment_file_id').references(() => uploadedFiles.id, {
      onDelete: 'set null',
    }),
    status: expenseStatusEnum('status').notNull().default('APPROVED'),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    approvedBy: integer('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_expenses_branch_id').on(table.branchId),
    index('idx_expenses_shipment_id').on(table.shipmentId),
    index('idx_expenses_category').on(table.category),
    index('idx_expenses_recorded_by').on(table.recordedByName),
    index('idx_expenses_status').on(table.status),
    index('idx_expenses_date').on(table.expenseDate),
  ]
);

export const pricingRules = pgTable(
  'pricing_rules',
  {
    id: serial('id').primaryKey(),
    itemCode: text('item_code').notNull().unique(),
    itemCategory: text('item_category').notNull(),
    itemName: text('item_name').notNull(),
    destination: text('destination').notNull(),
    pricingUnit: pricingUnitEnum('pricing_unit').notNull().default('PER_KG'),
    unitRate: numeric('unit_rate', { precision: 14, scale: 2 }).notNull().default('0.00'),
    minCharge: numeric('min_charge', { precision: 14, scale: 2 }).notNull().default('0.00'),
    handlingFee: numeric('handling_fee', { precision: 14, scale: 2 }).notNull().default('0.00'),
    bulkDiscountPct: numeric('bulk_discount_pct', { precision: 5, scale: 2 }).notNull().default('0.00'),
    handlingNotes: text('handling_notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_pricing_category').on(table.itemCategory),
    index('idx_pricing_destination').on(table.destination),
    index('idx_pricing_active').on(table.active),
  ]
);

export const pricingRuleHistory = pgTable(
  'pricing_rule_history',
  {
    id: serial('id').primaryKey(),
    pricingRuleId: integer('pricing_rule_id')
      .notNull()
      .references(() => pricingRules.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    destination: text('destination').notNull(),
    pricingUnit: pricingUnitEnum('pricing_unit').notNull(),
    unitRate: numeric('unit_rate', { precision: 14, scale: 2 }).notNull(),
    minCharge: numeric('min_charge', { precision: 14, scale: 2 }).notNull(),
    handlingFee: numeric('handling_fee', { precision: 14, scale: 2 }).notNull(),
    version: integer('version').notNull(),
    changeReason: text('change_reason').notNull().default(''),
    changedBy: integer('changed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_pricing_history_rule_id').on(table.pricingRuleId)]
);

export const cargoTransfers = pgTable(
  'cargo_transfers',
  {
    id: serial('id').primaryKey(),
    transferNumber: text('transfer_number').notNull().unique(),
    shipmentId: integer('shipment_id')
      .notNull()
      .references(() => shipments.id, { onDelete: 'restrict' }),
    fromBranchId: integer('from_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    toBranchId: integer('to_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    vehicleOrFlight: text('vehicle_or_flight').notNull().default(''),
    transferStatus: text('transfer_status').notNull().default('DISPATCHED'),
    dispatchedBy: text('dispatched_by').notNull().default(''),
    receivedBy: text('received_by').notNull().default(''),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }).notNull().defaultNow(),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_transfers_shipment_id').on(table.shipmentId),
    index('idx_transfers_from_branch').on(table.fromBranchId),
    index('idx_transfers_to_branch').on(table.toBranchId),
  ]
);

export const passengerTickets = pgTable(
  'passenger_tickets',
  {
    id: serial('id').primaryKey(),
    ticketCode: text('ticket_code').notNull().unique(),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    registrationDate: text('registration_date').notNull(),
    passengerName: text('passenger_name').notNull(),
    telephone: text('telephone').notNull().default(''),
    departureCity: text('departure_city').notNull().default('HARGEISA'),
    destination: text('destination').notNull().default(''),
    airline: text('airline').notNull().default(''),
    bookingReference: text('booking_reference').notNull().default(''),
    flightDate: text('flight_date').notNull().default(''),
    ticketPrice: numeric('ticket_price', { precision: 14, scale: 2 }).notNull().default('0.00'),
    amountPaid: numeric('amount_paid', { precision: 14, scale: 2 }).notNull().default('0.00'),
    balanceDue: numeric('balance_due', { precision: 14, scale: 2 }).notNull().default('0.00'),
    paymentStatus: text('payment_status').notNull().default('UNPAID'),
    remarks: text('remarks').notNull().default(''),
    recordedByName: text('recorded_by_name').notNull().default(''),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_ptickets_branch_id').on(table.branchId),
    index('idx_ptickets_payment_status').on(table.paymentStatus),
    index('idx_ptickets_flight_date').on(table.flightDate),
  ]
);

export const passengerTicketPayments = pgTable(
  'passenger_ticket_payments',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id')
      .notNull()
      .references(() => passengerTickets.id, { onDelete: 'cascade' }),
    paymentNumber: text('payment_number').notNull().unique(),
    receiptNumber: text('receipt_number').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    method: paymentMethodEnum('method').notNull().default('CASH'),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull().defaultNow(),
    remarks: text('remarks').notNull().default(''),
    receivedBy: integer('received_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_pticket_payments_ticket_id').on(table.ticketId)]
);

export const quotations = pgTable(
  'quotations',
  {
    id: serial('id').primaryKey(),
    quotationNumber: text('quotation_number').notNull().unique(),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    shipmentId: integer('shipment_id').references(() => shipments.id, { onDelete: 'set null' }),
    convertedShipmentId: integer('converted_shipment_id').references(() => shipments.id, {
      onDelete: 'set null',
    }),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone').notNull().default(''),
    originCity: text('origin_city').notNull().default('HARGEISA'),
    destinationCity: text('destination_city').notNull().default('NAIROBI'),
    itemDescription: text('item_description').notNull(),
    packagesCount: integer('packages_count').notNull().default(1),
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }).notNull().default('0.000'),
    ratePerKg: numeric('rate_per_kg', { precision: 12, scale: 2 }).notNull().default('0.00'),
    shippingFee: numeric('shipping_fee', { precision: 14, scale: 2 }).notNull().default('0.00'),
    handlingFee: numeric('handling_fee', { precision: 14, scale: 2 }).notNull().default('0.00'),
    otherCharges: numeric('other_charges', { precision: 14, scale: 2 }).notNull().default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    validUntil: text('valid_until').notNull().default(''),
    status: text('status').notNull().default('DRAFT'),
    notes: text('notes').notNull().default(''),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_quotations_branch_id').on(table.branchId),
    index('idx_quotations_status').on(table.status),
    index('idx_quotations_deleted_at').on(table.deletedAt),
  ]
);

export const cargoManifests = pgTable(
  'cargo_manifests',
  {
    id: serial('id').primaryKey(),
    manifestNumber: text('manifest_number').notNull().unique(),
    branchId: integer('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    originLabel: text('origin_label').notNull().default('Hargeisa (HGA)'),
    destinationFilter: text('destination_filter').notNull().default('ALL'),
    routeLabel: text('route_label').notNull().default('Hargeisa (HGA) → Multiple Offices'),
    periodStart: text('period_start').notNull(),
    periodEnd: text('period_end').notNull(),
    dateIssued: text('date_issued').notNull(),
    shipmentIds: jsonb('shipment_ids').$type<number[]>().notNull().default([]),
    totalParcels: integer('total_parcels').notNull().default(0),
    totalWeightKg: numeric('total_weight_kg', { precision: 14, scale: 3 }).notNull().default('0.000'),
    totalOutstandingBalance: numeric('total_outstanding_balance', {
      precision: 14,
      scale: 2,
    })
      .notNull()
      .default('0.00'),
    preparedBy: text('prepared_by').notNull().default(''),
    receivedByOffice: text('received_by_office').notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_manifests_branch_id').on(table.branchId),
    index('idx_manifests_date_issued').on(table.dateIssued),
    index('idx_manifests_deleted_at').on(table.deletedAt),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    branchId: integer('branch_id').references(() => branches.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    message: text('message').notNull(),
    entityType: text('entity_type').notNull().default('SYSTEM'),
    entityId: integer('entity_id'),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_notifications_user_id').on(table.userId),
    index('idx_notifications_branch_id').on(table.branchId),
    index('idx_notifications_is_read').on(table.isRead),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    module: text('module').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: integer('entity_id'),
    oldValues: jsonb('old_values'),
    newValues: jsonb('new_values'),
    ipAddress: text('ip_address').notNull().default(''),
    userAgent: text('user_agent').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_logs_user_id').on(table.userId),
    index('idx_audit_logs_branch_id').on(table.branchId),
    index('idx_audit_logs_module').on(table.module),
    index('idx_audit_logs_created_at').on(table.createdAt),
  ]
);

// ============================================================================
// WHATSAPP BUSINESS CLOUD API TABLES
// ============================================================================

export const whatsappConversations = pgTable(
  'whatsapp_conversations',
  {
    id: serial('id').primaryKey(),
    waId: text('wa_id').notNull().unique(),
    phoneNumber: text('phone_number').notNull(),
    customerName: text('customer_name').notNull().default(''),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    assignedUserId: integer('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('OPEN'),
    unreadCount: integer('unread_count').notNull().default(0),
    lastMessagePreview: text('last_message_preview').notNull().default(''),
    lastMessageDirection: text('last_message_direction').notNull().default('INBOUND'),
    lastInboundAt: timestamp('last_inbound_at', { withTimezone: true }),
    lastAutoReplyAt: timestamp('last_auto_reply_at', { withTimezone: true }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
    notes: text('notes').notNull().default(''),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_wa_conv_customer_id').on(table.customerId),
    index('idx_wa_conv_branch_id').on(table.branchId),
    index('idx_wa_conv_last_message_at').on(table.lastMessageAt),
    index('idx_wa_conv_status').on(table.status),
  ]
);

export const whatsappMessages = pgTable(
  'whatsapp_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .notNull()
      .references(() => whatsappConversations.id, { onDelete: 'cascade' }),
    waMessageId: text('wa_message_id').unique(),
    direction: text('direction').notNull().default('INBOUND'),
    messageType: text('message_type').notNull().default('text'),
    body: text('body').notNull().default(''),
    mediaId: text('media_id').notNull().default(''),
    mediaUrl: text('media_url').notNull().default(''),
    mediaMimeType: text('media_mime_type').notNull().default(''),
    mediaFilename: text('media_filename').notNull().default(''),
    caption: text('caption').notNull().default(''),
    templateName: text('template_name').notNull().default(''),
    templateLanguage: text('template_language').notNull().default(''),
    isAutoReply: boolean('is_auto_reply').notNull().default(false),
    status: text('status').notNull().default('RECEIVED'),
    errorCode: text('error_code').notNull().default(''),
    errorMessage: text('error_message').notNull().default(''),
    sentByUserId: integer('sent_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    sentByName: text('sent_by_name').notNull().default(''),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>(),
    waTimestamp: timestamp('wa_timestamp', { withTimezone: true }).notNull().defaultNow(),
    statusUpdatedAt: timestamp('status_updated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_wa_msg_conv_id').on(table.conversationId),
    index('idx_wa_msg_direction').on(table.direction),
    index('idx_wa_msg_status').on(table.status),
    index('idx_wa_msg_timestamp').on(table.waTimestamp),
  ]
);

export const whatsappMessageStatuses = pgTable(
  'whatsapp_message_statuses',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id').references(() => whatsappMessages.id, { onDelete: 'set null' }),
    waMessageId: text('wa_message_id').notNull(),
    recipientId: text('recipient_id').notNull().default(''),
    status: text('status').notNull(),
    statusTimestamp: timestamp('status_timestamp', { withTimezone: true }).notNull().defaultNow(),
    errorCode: text('error_code').notNull().default(''),
    errorTitle: text('error_title').notNull().default(''),
    errorMessage: text('error_message').notNull().default(''),
    rawStatus: jsonb('raw_status').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_wa_status_msg_id').on(table.messageId),
    index('idx_wa_status_wa_msg_id').on(table.waMessageId),
  ]
);

export const whatsappWebhookEvents = pgTable(
  'whatsapp_webhook_events',
  {
    id: serial('id').primaryKey(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    eventType: text('event_type').notNull().default('WEBHOOK'),
    waObjectId: text('wa_object_id').notNull().default(''),
    phoneNumberId: text('phone_number_id').notNull().default(''),
    signatureValid: boolean('signature_valid').notNull().default(false),
    processed: boolean('processed').notNull().default(false),
    processingError: text('processing_error').notNull().default(''),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_wa_webhook_event_type').on(table.eventType),
    index('idx_wa_webhook_received_at').on(table.receivedAt),
  ]
);

export const whatsappTemplates = pgTable(
  'whatsapp_templates',
  {
    id: serial('id').primaryKey(),
    metaTemplateId: text('meta_template_id').notNull().default(''),
    name: text('name').notNull(),
    language: text('language').notNull().default('en_US'),
    category: text('category').notNull().default('UTILITY'),
    status: text('status').notNull().default('PENDING'),
    headerText: text('header_text').notNull().default(''),
    bodyText: text('body_text').notNull().default(''),
    footerText: text('footer_text').notNull().default(''),
    components: jsonb('components').$type<Array<Record<string, unknown>>>().notNull().default([]),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_wa_template_name_lang').on(table.name, table.language),
    index('idx_wa_template_status').on(table.status),
  ]
);

export const whatsappSettings = pgTable('whatsapp_settings', {
  id: serial('id').primaryKey(),
  singletonKey: text('singleton_key').notNull().unique().default('DEFAULT'),
  businessName: text('business_name').notNull().default('GALEYR TOURS TRAVEL AND CARGO AGENCY'),
  businessPhoneNumber: text('business_phone_number').notNull().default('+252674222042'),
  defaultPhoneNumberId: text('default_phone_number_id').notNull().default('1503235312875389'),
  graphApiVersion: text('graph_api_version').notNull().default('v22.0'),
  autoReplyEnabled: boolean('auto_reply_enabled').notNull().default(true),
  autoReplyCooldownMinutes: integer('auto_reply_cooldown_minutes').notNull().default(60),
  autoSendReadReceipts: boolean('auto_send_read_receipts').notNull().default(true),
  greetingMessage: text('greeting_message')
    .notNull()
    .default(
      'Asc, kusoo dhawoow GALEYR TOURS TRAVEL AND CARGO AGENCY. Waad ku mahadsan tahay inaad nala soo xiriirtay. Sideen kaaga caawin karnaa?'
    ),
  cargoServicesReply: text('cargo_services_reply')
    .notNull()
    .default(
      'Adeegga Cargo-ga GALEYR: Waxaan xamuulka iyo alaabta u kala dirnaa Hargeisa, Mogadishu, Nairobi, Kampala, Dubai, iyo Addis Ababa. Fadlan noo soo dir miisaanka (KG) iyo magaalada aad u dirayso.'
    ),
  travelTicketsReply: text('travel_tickets_reply')
    .notNull()
    .default(
      'Adeegga Tigidhada & Safarka GALEYR: Waxaan diyaarinaa tigidhada duulimaadyada gudaha iyo dibadda. Fadlan noo soo dir magaca rakaabka, taariikhda safarka, iyo halka aad u socoto.'
    ),
  flightInfoReply: text('flight_info_reply')
    .notNull()
    .default(
      'Macluumaadka Duulimaadka: Fadlan noo soo dir lambarka tigidhka ama magacaaga buuxa si aan kuugu hubinno jadwalka duulimaadkaaga.'
    ),
  cargoTrackingReply: text('cargo_tracking_reply')
    .notNull()
    .default(
      'La socodka Alaabta (Cargo Tracking): Fadlan noo soo dir lambarkaaga alaabta (sida CRG-1001 ama GTC-2001) si aan kuugu sheegno halka ay marayso.'
    ),
  customerSupportReply: text('customer_support_reply')
    .notNull()
    .default(
      'Waad ku mahadsan tahay fariintaada. Kooxda adeegga macaamiisha ee GALEYR TOURS TRAVEL AND CARGO AGENCY ayaa dhawaan kula soo xiriiri doonta. Taleefan degdeg ah: +252674222042.'
    ),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ============================================================================
// DRIZZLE RELATIONS
// ============================================================================

export const rolesRelations = relations(roles, ({ many }) => ({
  rolePermissions: many(rolePermissions),
  users: many(users),
}));

export const permissionsRelations = relations(permissions, ({ many }) => ({
  rolePermissions: many(rolePermissions),
}));

export const rolePermissionsRelations = relations(rolePermissions, ({ one }) => ({
  role: one(roles, { fields: [rolePermissions.roleId], references: [roles.id] }),
  permission: one(permissions, {
    fields: [rolePermissions.permissionId],
    references: [permissions.id],
  }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  branch: one(branches, { fields: [users.branchId], references: [branches.id] }),
  sessions: many(sessions),
}));

export const branchesRelations = relations(branches, ({ many }) => ({
  users: many(users),
  customers: many(customers),
  shipments: many(shipments),
  warehouses: many(warehouses),
  invoices: many(invoices),
  payments: many(payments),
  expenses: many(expenses),
}));
