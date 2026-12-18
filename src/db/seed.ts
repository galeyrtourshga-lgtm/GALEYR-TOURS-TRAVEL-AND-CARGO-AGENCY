import fs from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  branches,
  companySettings,
  customers,
  documentSettings,
  expenses,
  invoices,
  numberingSettings,
  passengerTicketPayments,
  passengerTickets,
  payments,
  permissions,
  pricingRules,
  receipts,
  rolePermissions,
  roles,
  shipments,
  shipmentStatusHistory,
  whatsappSettings,
} from './schema.ts';
import { parseMainCargoCsv, mapOperationalStatusToEnum } from '../utils/cargoSheetParser.ts';
import { computeInlineShipmentBilling } from '../utils/erpLogic.ts';
import { generateNextNumber } from '../services/numbering.service.ts';

export const STANDARD_PERMISSIONS = [
  { code: 'customers.view', module: 'customers', action: 'view', description: 'View customers and statements' },
  { code: 'customers.create', module: 'customers', action: 'create', description: 'Create customer profiles' },
  { code: 'customers.edit', module: 'customers', action: 'edit', description: 'Edit customer profiles' },
  { code: 'customers.delete', module: 'customers', action: 'delete', description: 'Soft-delete customers' },
  { code: 'shipments.view', module: 'shipments', action: 'view', description: 'View cargo shipments' },
  { code: 'shipments.create', module: 'shipments', action: 'create', description: 'Create new shipments' },
  { code: 'shipments.edit', module: 'shipments', action: 'edit', description: 'Edit shipment details' },
  { code: 'shipments.delete', module: 'shipments', action: 'delete', description: 'Soft-delete shipments' },
  { code: 'shipments.status', module: 'shipments', action: 'status', description: 'Update shipment status' },
  { code: 'warehouse.view', module: 'warehouse', action: 'view', description: 'View warehouses and stock' },
  { code: 'warehouse.manage', module: 'warehouse', action: 'manage', description: 'Receive, transfer, and release cargo' },
  { code: 'invoices.view', module: 'invoices', action: 'view', description: 'View invoices' },
  { code: 'invoices.create', module: 'invoices', action: 'create', description: 'Create invoices' },
  { code: 'invoices.edit', module: 'invoices', action: 'edit', description: 'Edit invoices' },
  { code: 'invoices.cancel', module: 'invoices', action: 'cancel', description: 'Cancel invoices and reverse balances' },
  { code: 'payments.view', module: 'payments', action: 'view', description: 'View recorded payments' },
  { code: 'payments.create', module: 'payments', action: 'create', description: 'Record customer payments' },
  { code: 'payments.void', module: 'payments', action: 'void', description: 'Void payments with reason' },
  { code: 'receipts.view', module: 'receipts', action: 'view', description: 'View payment receipts' },
  { code: 'receipts.create', module: 'receipts', action: 'create', description: 'Create standalone receipts' },
  { code: 'receipts.print', module: 'receipts', action: 'print', description: 'Print and export receipts' },
  { code: 'deliveries.view', module: 'deliveries', action: 'view', description: 'View deliveries' },
  { code: 'deliveries.manage', module: 'deliveries', action: 'manage', description: 'Assign and complete deliveries' },
  { code: 'drivers.manage', module: 'drivers', action: 'manage', description: 'Manage drivers' },
  { code: 'vehicles.manage', module: 'vehicles', action: 'manage', description: 'Manage delivery vehicles' },
  { code: 'expenses.view', module: 'expenses', action: 'view', description: 'View branch expenses' },
  { code: 'expenses.create', module: 'expenses', action: 'create', description: 'Record expenses' },
  { code: 'expenses.approve', module: 'expenses', action: 'approve', description: 'Approve or reject expenses' },
  { code: 'reports.view', module: 'reports', action: 'view', description: 'View financial and cargo reports' },
  { code: 'users.manage', module: 'users', action: 'manage', description: 'Create, edit, and suspend users' },
  { code: 'roles.manage', module: 'roles', action: 'manage', description: 'Manage roles and permissions' },
  { code: 'branches.manage', module: 'branches', action: 'manage', description: 'Manage company branches' },
  { code: 'settings.manage', module: 'settings', action: 'manage', description: 'Manage company, document & numbering settings' },
  { code: 'audit.view', module: 'audit', action: 'view', description: 'Inspect immutable audit logs' },
  { code: 'whatsapp.view', module: 'whatsapp', action: 'view', description: 'View WhatsApp inbox, conversations, and statuses' },
  { code: 'whatsapp.send', module: 'whatsapp', action: 'send', description: 'Send WhatsApp customer replies, media, and templates' },
  { code: 'whatsapp.manage', module: 'whatsapp', action: 'manage', description: 'Manage WhatsApp auto-replies, templates, and Cloud API settings' },
] as const;

const ALL_CODES = STANDARD_PERMISSIONS.map((p) => p.code);

const ROLE_DEFINITIONS: Array<{
  name: string;
  slug: string;
  description: string;
  hasAllBranches: boolean;
  permissions: readonly string[];
}> = [
  {
    name: 'Super Admin',
    slug: 'super_admin',
    description: 'Full unrestricted control across all branches, settings, users, and security audit logs.',
    hasAllBranches: true,
    permissions: ALL_CODES,
  },
  {
    name: 'Admin',
    slug: 'admin',
    description: 'Head office administrator managing all branches, staff roles, settings, and operations.',
    hasAllBranches: true,
    permissions: ALL_CODES.filter((c) => c !== 'roles.manage'),
  },
  {
    name: 'Manager',
    slug: 'manager',
    description: 'Branch operations manager with full cargo, invoicing, expense approval, and branch reporting access.',
    hasAllBranches: false,
    permissions: [
      'customers.view',
      'customers.create',
      'customers.edit',
      'shipments.view',
      'shipments.create',
      'shipments.edit',
      'shipments.status',
      'warehouse.view',
      'warehouse.manage',
      'invoices.view',
      'invoices.create',
      'invoices.edit',
      'invoices.cancel',
      'payments.view',
      'payments.create',
      'payments.void',
      'receipts.view',
      'receipts.create',
      'receipts.print',
      'deliveries.view',
      'deliveries.manage',
      'drivers.manage',
      'vehicles.manage',
      'expenses.view',
      'expenses.create',
      'expenses.approve',
      'reports.view',
      'whatsapp.view',
      'whatsapp.send',
    ],
  },
  {
    name: 'Accountant',
    slug: 'accountant',
    description: 'Financial officer managing invoices, payments, receipts, expenses, and financial statements.',
    hasAllBranches: true,
    permissions: [
      'customers.view',
      'shipments.view',
      'invoices.view',
      'invoices.create',
      'invoices.edit',
      'invoices.cancel',
      'payments.view',
      'payments.create',
      'payments.void',
      'receipts.view',
      'receipts.create',
      'receipts.print',
      'expenses.view',
      'expenses.create',
      'expenses.approve',
      'reports.view',
    ],
  },
  {
    name: 'Employee',
    slug: 'employee',
    description: 'Branch front-desk agent creating customers, shipments, invoices, and printing receipts.',
    hasAllBranches: false,
    permissions: [
      'customers.view',
      'customers.create',
      'customers.edit',
      'shipments.view',
      'shipments.create',
      'shipments.edit',
      'shipments.status',
      'invoices.view',
      'invoices.create',
      'payments.view',
      'payments.create',
      'receipts.view',
      'receipts.create',
      'receipts.print',
      'deliveries.view',
      'expenses.view',
      'expenses.create',
      'whatsapp.view',
      'whatsapp.send',
    ],
  },
  {
    name: 'Warehouse Staff',
    slug: 'warehouse_staff',
    description: 'Warehouse officer handling cargo intake, bay/rack/shelf storage, transfers, and releases.',
    hasAllBranches: false,
    permissions: [
      'shipments.view',
      'shipments.status',
      'warehouse.view',
      'warehouse.manage',
      'deliveries.view',
    ],
  },
  {
    name: 'Delivery Staff',
    slug: 'delivery_staff',
    description: 'Dispatch and last-mile delivery officer recording proof of delivery.',
    hasAllBranches: false,
    permissions: ['shipments.view', 'deliveries.view', 'deliveries.manage'],
  },
];

const NUMBERING_DEFAULTS = [
  { entity: 'CUSTOMER' as const, prefix: 'CUS-', padding: 6, nextNumber: 1 },
  { entity: 'CARGO' as const, prefix: 'CRG-', padding: 4, nextNumber: 1111 },
  { entity: 'REGISTRATION' as const, prefix: 'GTC-', padding: 4, nextNumber: 2006 },
  { entity: 'INVOICE' as const, prefix: 'INV-', padding: 6, nextNumber: 1 },
  { entity: 'RECEIPT' as const, prefix: 'RCT-', padding: 6, nextNumber: 1 },
  { entity: 'PAYMENT' as const, prefix: 'PAY-', padding: 6, nextNumber: 1 },
  { entity: 'DELIVERY' as const, prefix: 'DLV-', padding: 6, nextNumber: 1 },
  { entity: 'EXPENSE' as const, prefix: 'EXP-', padding: 6, nextNumber: 1 },
  { entity: 'TICKET' as const, prefix: 'TKT-', padding: 4, nextNumber: 1001 },
  { entity: 'TRANSFER' as const, prefix: 'TRF-', padding: 4, nextNumber: 1001 },
  { entity: 'QUOTATION' as const, prefix: 'QTN-', padding: 6, nextNumber: 1 },
  { entity: 'MANIFEST' as const, prefix: 'MNF-', padding: 6, nextNumber: 1 },
];

const GOBOLADA_AND_HUB_BRANCHES = [
  { code: 'HQ-HGA', name: 'Hargeisa Head Office', city: 'Hargeisa', region: 'Maroodi Jeex', country: 'Somaliland', phone: '+252 63 442 1100', email: 'hargeisa@galeyrcargo.com', address: 'Main Commercial Street, Hargeisa', managerName: 'Khaliil Daahir', isMain: true, isActive: true },
  { code: 'MOG-01', name: 'Mogadishu Hub', city: 'Mogadishu', region: 'Banaadir', country: 'Somalia', phone: '+252 61 552 3456', email: 'mogadishu@galeyrcargo.com', address: 'KM4 Business Corridor, Mogadishu', managerName: 'Cabdiraxman Maxamed', isMain: false, isActive: true },
  { code: 'NBO-01', name: 'Nairobi Eastleigh Hub', city: 'Nairobi', region: 'Nairobi County', country: 'Kenya', phone: '+254 722 310 988', email: 'nairobi@galeyrcargo.com', address: '1st Avenue Eastleigh, Nairobi', managerName: 'Dawlad Axmed', isMain: false, isActive: true },
  { code: 'KMP-01', name: 'Kampala Cargo Desk', city: 'Kampala', region: 'Central Region', country: 'Uganda', phone: '+256 772 445 566', email: 'kampala@galeyrcargo.com', address: 'Kisenyi Cargo Plaza, Kampala', managerName: 'Maxamed Cabdullaahi', isMain: false, isActive: true },
  { code: 'DXB-01', name: 'Dubai Deira Hub', city: 'Dubai', region: 'Dubai', country: 'UAE', phone: '+971 50 442 8890', email: 'dubai@galeyrcargo.com', address: 'Al Murar Cargo Market, Deira', managerName: 'Cumar Xasan', isMain: false, isActive: true },
  { code: 'ADD-01', name: 'Addis Ababa Bole Desk', city: 'Addis Ababa', region: 'Addis Ababa', country: 'Ethiopia', phone: '+251 91 122 3344', email: 'addis@galeyrcargo.com', address: 'Bole Cargo Terminal Road', managerName: 'Saciid Jaamac', isMain: false, isActive: true },
  { code: 'CAD-01', name: 'Cadaado Office', city: 'Cadaado', region: 'Galguduud', country: 'Somalia', phone: '+252 61 521 1101', email: 'cadaado@galeyrcargo.com', address: 'Suuqa Weyn, Cadaado', managerName: 'Cabdiqani Cali', isMain: false, isActive: true },
  { code: 'GUR-01', name: 'Guriceel Office', city: 'Guriceel', region: 'Galguduud', country: 'Somalia', phone: '+252 61 521 1102', email: 'guriceel@galeyrcargo.com', address: 'Wadada Dhexe, Guriceel', managerName: 'Faysal Nuur', isMain: false, isActive: true },
  { code: 'GLK-01', name: 'Gaalkacyo Office', city: 'Gaalkacyo', region: 'Mudug', country: 'Somalia', phone: '+252 90 774 1103', email: 'gaalkacyo@galeyrcargo.com', address: 'Bartamaha Suuqa, Gaalkacyo', managerName: 'Sharmaarke Ciise', isMain: false, isActive: true },
  { code: 'BYD-01', name: 'Baydhabo Office', city: 'Baydhabo', region: 'Bay', country: 'Somalia', phone: '+252 61 521 1104', email: 'baydhabo@galeyrcargo.com', address: 'Isha Baydhabo Road', managerName: 'Mukhtaar Aadan', isMain: false, isActive: true },
  { code: 'BSA-01', name: 'Boosaaso Port Office', city: 'Boosaaso', region: 'Bari', country: 'Somalia', phone: '+252 90 779 1105', email: 'boosaaso@galeyrcargo.com', address: 'Dekedda Hortooda, Boosaaso', managerName: 'Yaasiin Warsame', isMain: false, isActive: true },
  { code: 'DHU-01', name: 'Dhuusamareeb Office', city: 'Dhuusamareeb', region: 'Galguduud', country: 'Somalia', phone: '+252 61 521 1106', email: 'dhuusamareeb@galeyrcargo.com', address: 'Xarunta Ganacsiga, Dhuusamareeb', managerName: 'Cabdullaahi Shire', isMain: false, isActive: true },
  { code: 'KIS-01', name: 'Kismaayo Port Office', city: 'Kismaayo', region: 'Jubbada Hoose', country: 'Somalia', phone: '+252 61 521 1107', email: 'kismaayo@galeyrcargo.com', address: 'Calanleey Center, Kismaayo', managerName: 'Ibraahim Geeddi', isMain: false, isActive: true },
  { code: 'BUH-01', name: 'Buuhoodle Office', city: 'Buuhoodle', region: 'Togdheer', country: 'Somaliland', phone: '+252 63 449 1108', email: 'buuhoodle@galeyrcargo.com', address: 'Suuqa Dhexe, Buuhoodle', managerName: 'Axmed Caydiid', isMain: false, isActive: true },
  { code: 'LAS-01', name: 'Laascaanood Office', city: 'Laascaanood', region: 'Sool', country: 'Somalia', phone: '+252 63 449 1109', email: 'laascaanood@galeyrcargo.com', address: 'Wadada Laamiga, Laascaanood', managerName: 'Maxamuud Jaamac', isMain: false, isActive: true },
  { code: 'QRD-01', name: 'Qardho Office', city: 'Qardho', region: 'Karkaar', country: 'Somalia', phone: '+252 90 775 1110', email: 'qardho@galeyrcargo.com', address: 'Qardho Main Street', managerName: 'Cismaan Faarax', isMain: false, isActive: true },
  { code: 'GAL-01', name: 'Galdogob Office', city: 'Galdogob', region: 'Mudug', country: 'Somalia', phone: '+252 90 776 1111', email: 'galdogob@galeyrcargo.com', address: 'Galdogob Commercial Plaza', managerName: 'Xuseen Cabdi', isMain: false, isActive: true },
  { code: 'BLD-01', name: 'Beledweyne Office', city: 'Beledweyne', region: 'Hiiraan', country: 'Somalia', phone: '+252 61 521 1112', email: 'beledweyne@galeyrcargo.com', address: 'Buundo Weyn, Beledweyne', managerName: 'Cali Xasan', isMain: false, isActive: true },
  { code: 'CAB-01', name: 'Caabudwaaq Office', city: 'Caabudwaaq', region: 'Galguduud', country: 'Somalia', phone: '+252 61 521 1113', email: 'caabudwaaq@galeyrcargo.com', address: 'Caabudwaaq Center', managerName: 'Khaalid Yuusuf', isMain: false, isActive: true },
  { code: 'WAJ-01', name: 'Tog Wajaale Border Hub', city: 'Tog Wajaale', region: 'Gabiley', country: 'Somaliland', phone: '+252 63 445 1114', email: 'wajaale@galeyrcargo.com', address: 'Customs Border Road, Tog Wajaale', managerName: 'Cabdirisaaq Muuse', isMain: false, isActive: true },
];

const PRICING_DESTINATIONS = [
  { code: 'NBO', name: 'NAIROBI', rateFactor: 1.0 },
  { code: 'MOG', name: 'MOGADISHU', rateFactor: 0.78 },
  { code: 'KMP', name: 'KAMPALA', rateFactor: 1.12 },
  { code: 'DXB', name: 'DUBAI', rateFactor: 1.25 },
  { code: 'ADD', name: 'ADDIS ABABA', rateFactor: 0.88 },
] as const;

const PRICING_CATEGORY_TEMPLATES = [
  {
    code: 'TXT',
    category: 'Textiles & Apparel',
    itemName: 'Boutique Textiles, Garments & Fabrics',
    unit: 'PER_KG' as const,
    baseRate: 3.5,
    minCharge: 12.0,
    handlingFee: 2.0,
    bulkDiscountPct: 5.0,
    notes: 'Standard textile bale wrapping included; bulk >50kg eligible for 5% discount.',
  },
  {
    code: 'ELC',
    category: 'Electronics & Tech',
    itemName: 'Laptops, Phones, Inverters & Appliances',
    unit: 'PER_KG' as const,
    baseRate: 5.0,
    minCharge: 20.0,
    handlingFee: 5.0,
    bulkDiscountPct: 3.0,
    notes: 'Fragile security seal required; lithium battery declaration checked at intake.',
  },
  {
    code: 'COS',
    category: 'Cosmetics & Perfumes',
    itemName: 'Perfumes, Lotions & Personal Care Boxes',
    unit: 'PER_KG' as const,
    baseRate: 4.5,
    minCharge: 15.0,
    handlingFee: 3.0,
    bulkDiscountPct: 4.0,
    notes: 'Leak-proof secondary pouch & upright orientation label mandatory.',
  },
  {
    code: 'FOD',
    category: 'Foodstuff & Agro',
    itemName: 'Honey, Coffee Beans, Spices & Dry Food',
    unit: 'PER_KG' as const,
    baseRate: 3.25,
    minCharge: 10.0,
    handlingFee: 2.0,
    bulkDiscountPct: 5.0,
    notes: 'Food-grade sealed containers only; customs phytosanitary clearance on agro lots.',
  },
  {
    code: 'MED',
    category: 'Medical & Pharma',
    itemName: 'Medical Kits, Pharmaceuticals & Lab Gear',
    unit: 'PER_KG' as const,
    baseRate: 6.0,
    minCharge: 25.0,
    handlingFee: 6.0,
    bulkDiscountPct: 0.0,
    notes: 'Priority air uplift; temperature-sensitive handling alert attached.',
  },
  {
    code: 'AUT',
    category: 'Auto & Machinery',
    itemName: 'Automotive Spare Parts & Hardware Tools',
    unit: 'PER_KG' as const,
    baseRate: 4.0,
    minCharge: 18.0,
    handlingFee: 4.0,
    bulkDiscountPct: 5.0,
    notes: 'Heavy crate reinforcement required for parts exceeding 30kg.',
  },
  {
    code: 'DOC',
    category: 'Documents & Parcels',
    itemName: 'Sealed Official Envelope / Legal Documents',
    unit: 'FLAT_ENVELOPE' as const,
    baseRate: 15.0,
    minCharge: 15.0,
    handlingFee: 0.0,
    bulkDiscountPct: 0.0,
    notes: 'Flat envelope tariff up to 1.5kg with priority courier pouch.',
  },
  {
    code: 'HHD',
    category: 'Household & General',
    itemName: 'Household Cartons & Standard Box Parcels',
    unit: 'FLAT_PARCEL' as const,
    baseRate: 22.0,
    minCharge: 22.0,
    handlingFee: 3.0,
    bulkDiscountPct: 4.0,
    notes: 'Standard parcel box rate up to 8kg; oversized parcels priced per kg.',
  },
] as const;

function buildDefaultPricingMatrix() {
  const rows: Array<typeof pricingRules.$inferInsert> = [];
  for (const dest of PRICING_DESTINATIONS) {
    for (const tpl of PRICING_CATEGORY_TEMPLATES) {
      const unitRate = Math.round(tpl.baseRate * dest.rateFactor * 4) / 4;
      const minCharge = Math.round(tpl.minCharge * dest.rateFactor * 2) / 2;
      rows.push({
        itemCode: `${tpl.code}-${dest.code}`,
        itemCategory: tpl.category,
        itemName: tpl.itemName,
        destination: dest.name,
        pricingUnit: tpl.unit,
        unitRate: unitRate.toFixed(2),
        minCharge: minCharge.toFixed(2),
        handlingFee: tpl.handlingFee.toFixed(2),
        bulkDiscountPct: tpl.bulkDiscountPct.toFixed(2),
        handlingNotes: tpl.notes,
        active: true,
      });
    }
  }
  return rows;
}

const REGISTRATION_SAMPLE_ROWS = [
  {
    trackingId: 'GTC-2001',
    date: '2026-11-12',
    senderName: 'Abdirahman Duale',
    senderPhone: '+252 63 4421100',
    receiverName: 'Hodan Mohamud',
    receiverPhone: '+254 722 310988',
    originCity: 'HARGEISA',
    destinationCity: 'NAIROBI',
    description: 'Commercial Electronics & Laptops',
    packagesCount: 4,
    weightKg: 32.5,
    pricePerKg: 4.5,
    amountPaid: 146.25,
  },
  {
    trackingId: 'GTC-2002',
    date: '2026-11-13',
    senderName: 'Sahra Ismail',
    senderPhone: '+252 61 5589210',
    receiverName: 'Khadra Ahmed',
    receiverPhone: '+252 63 4118822',
    originCity: 'MOGADISHU',
    destinationCity: 'HARGEISA',
    description: 'Assorted Boutique Textiles',
    packagesCount: 8,
    weightKg: 65,
    pricePerKg: 3.0,
    amountPaid: 100.0,
  },
  {
    trackingId: 'GTC-2003',
    date: '2026-11-14',
    senderName: 'Mohamed Farah',
    senderPhone: '+254 711 908765',
    receiverName: 'Yusuf Warsame',
    receiverPhone: '+252 63 4887766',
    originCity: 'NAIROBI',
    destinationCity: 'BURCO',
    description: 'Automotive Spare Parts',
    packagesCount: 3,
    weightKg: 45,
    pricePerKg: 4.0,
    amountPaid: 0,
  },
  {
    trackingId: 'GTC-2004',
    date: '2026-11-15',
    senderName: 'Amina Abdi',
    senderPhone: '+252 63 4990011',
    receiverName: 'Fartun Ali',
    receiverPhone: '+256 772 445566',
    originCity: 'HARGEISA',
    destinationCity: 'KAMPALA',
    description: 'Honey & Organic Frankincense',
    packagesCount: 6,
    weightKg: 24,
    pricePerKg: 5.0,
    amountPaid: 120.0,
  },
  {
    trackingId: 'GTC-2005',
    date: '2026-11-15',
    senderName: 'Cabdiqani Nuur',
    senderPhone: '+252 63 4776655',
    receiverName: 'Muna Hassan',
    receiverPhone: '+252 63 4332211',
    originCity: 'BERBERA',
    destinationCity: 'MOGADISHU',
    description: 'Solar Panels & Inverters',
    packagesCount: 5,
    weightKg: 80,
    pricePerKg: 3.5,
    amountPaid: 150.0,
  },
];

let seedPromise: Promise<void> | null = null;

/**
 * Lazily seeds foundational branches, RBAC, settings, numbering, and initial
 * GALEYR cargo spreadsheet records in PostgreSQL on first demand.
 */
export async function ensurePhase1Seeded(): Promise<void> {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    await db.transaction(async (tx) => {
      // 1. Branches (HQ, International Hubs, and 14+ Gobolada Regional Offices)
      await tx
        .insert(branches)
        .values(GOBOLADA_AND_HUB_BRANCHES)
        .onConflictDoNothing();

      for (const b of GOBOLADA_AND_HUB_BRANCHES) {
        await tx
          .update(branches)
          .set({ managerName: b.managerName, updatedAt: new Date() })
          .where(sql`${branches.code} = ${b.code} AND ${branches.managerName} = ''`);
      }

      // 2. Permissions
      await tx
        .insert(permissions)
        .values(
          STANDARD_PERMISSIONS.map((p) => ({
            code: p.code,
            module: p.module,
            action: p.action,
            description: p.description,
          }))
        )
        .onConflictDoNothing();

      const allPerms = await tx.select().from(permissions);
      const permIdByCode = new Map(allPerms.map((p) => [p.code, p.id]));

      // 3. System Roles & Role-Permissions
      for (const roleDef of ROLE_DEFINITIONS) {
        await tx
          .insert(roles)
          .values({
            name: roleDef.name,
            slug: roleDef.slug,
            description: roleDef.description,
            isSystem: true,
            hasAllBranches: roleDef.hasAllBranches,
          })
          .onConflictDoNothing();

        const [roleRow] = await tx
          .select()
          .from(roles)
          .where(eq(roles.slug, roleDef.slug))
          .limit(1);

        if (roleRow) {
          const pairs = roleDef.permissions
            .map((code) => permIdByCode.get(code))
            .filter((pid): pid is number => typeof pid === 'number')
            .map((permissionId) => ({
              roleId: roleRow.id,
              permissionId,
            }));

          if (pairs.length > 0) {
            await tx.insert(rolePermissions).values(pairs).onConflictDoNothing();
          }
        }
      }

      // 4. Singleton Company Settings & Document Settings
      await tx
        .insert(companySettings)
        .values({
          singletonKey: 'DEFAULT',
          companyName: 'GALEYR Tours & Travel Agency LTD',
          tagline: 'Air Tickets & Cargo Logistics',
          phonePrimary: '+252 63 442 1100',
          phoneSecondary: '+252 61 552 3456',
          whatsapp: '+252 63 442 1100',
          email: 'info@galeyrcargo.com',
          website: 'https://galeyrcargo.com',
          address: 'Main Commercial Street, Hargeisa HQ',
          city: 'Hargeisa',
          country: 'Somaliland',
          defaultCurrency: 'USD',
          defaultLanguage: 'en',
          taxRate: '0.00',
        })
        .onConflictDoNothing();

      await tx
        .insert(documentSettings)
        .values({
          singletonKey: 'DEFAULT',
          receiptFooterEn: 'Safe Travel, Great Experience',
          receiptFooterSo: 'Safar Wanaagsan, Adeeg Hufan',
          invoiceFooterEn: 'Thank you for trusting GALEYR Tours & Travel Agency LTD.',
          invoiceFooterSo: 'Mahadsanid sida aad u aamintay GALEYR Tours & Travel Agency LTD.',
          waybillTerms:
            'All cargo is handled under GALEYR Tours & Travel Agency LTD standard terms of carriage.',
          showSomaliLabels: true,
          receiptPaperSize: 'A5',
        })
        .onConflictDoNothing();

      await tx
        .insert(whatsappSettings)
        .values({
          singletonKey: 'DEFAULT',
          businessName: 'GALEYR TOURS TRAVEL AND CARGO AGENCY',
          businessPhoneNumber: '+252674222042',
          defaultPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '1503235312875389',
          graphApiVersion: 'v22.0',
          autoReplyEnabled: true,
          autoReplyCooldownMinutes: 60,
          autoSendReadReceipts: true,
        })
        .onConflictDoNothing();

      // 5. Server-Side Numbering Settings
      await tx.insert(numberingSettings).values(NUMBERING_DEFAULTS).onConflictDoNothing();

      // Upgrade legacy CGO- counter if still unissued at 1
      const [cargoNum] = await tx
        .select()
        .from(numberingSettings)
        .where(eq(numberingSettings.entity, 'CARGO'))
        .limit(1);
      if (cargoNum && cargoNum.prefix === 'CGO-' && cargoNum.nextNumber === 1) {
        await tx
          .update(numberingSettings)
          .set({ prefix: 'CRG-', padding: 4, nextNumber: 1111, updatedAt: new Date() })
          .where(eq(numberingSettings.entity, 'CARGO'));
      }

      // 6. Seed initial operational cargo data from uploaded GALEYR CSV + Registration Sheet if shipments table is empty
      const [shipmentCount] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(shipments);

      if ((shipmentCount?.count || 0) === 0) {
        const allBranches = await tx.select().from(branches);
        const mainBranch = allBranches.find((b) => b.isMain) || allBranches[0];
        const branchByCity = new Map(allBranches.map((b) => [b.city.toUpperCase(), b.id]));

        const customerCache = new Map<string, number>();
        const resolveCustomerId = async (
          name: string,
          phone: string,
          city: string,
          branchId: number
        ): Promise<number> => {
          const cleanName = (name || 'Walk-in Customer').trim();
          const cleanPhone = (phone || '').trim();
          const cacheKey = `${cleanName.toUpperCase()}::${cleanPhone}`;
          const existingId = customerCache.get(cacheKey);
          if (existingId) return existingId;

          const num = await generateNextNumber(tx, 'CUSTOMER');
          const [created] = await tx
            .insert(customers)
            .values({
              customerNumber: num.formatted,
              fullName: cleanName,
              phone: cleanPhone || '+252 63 0000000',
              city: city || 'Hargeisa',
              branchId,
            })
            .returning({ id: customers.id });
          customerCache.set(cacheKey, created.id);
          return created.id;
        };

        const csvPath = path.resolve(
          process.cwd(),
          'public/assets/aistudio/1_Galeyr_Cargo_Management_System_Upgraded_5_22a5de16'
        );
        if (fs.existsSync(csvPath)) {
          const csvRows = parseMainCargoCsv(fs.readFileSync(csvPath, 'utf8'));
          for (const row of csvRows) {
            const originBranchId =
              branchByCity.get(row.originCity.toUpperCase()) ?? mainBranch.id;
            const customerId = await resolveCustomerId(
              row.receiverName || row.senderName || row.trackingId,
              row.receiverPhone,
              row.destinationCity || row.originCity,
              originBranchId
            );

            const statusEnum = mapOperationalStatusToEnum(row.goodsStatus, row.cargoCondition);
            const balanceStr = row.balanceAmount.toFixed(2);
            const paymentStatus = row.isFree
              ? 'FREE'
              : row.balanceAmount > 0
              ? 'UNPAID'
              : 'PAID';

            const [inserted] = await tx
              .insert(shipments)
              .values({
                cargoNumber: row.trackingId,
                sheetType: 'MAIN_CARGO',
                shipmentDate: row.shipmentDate,
                customerId,
                branchId: originBranchId,
                cargoType: 'AIR',
                status: statusEnum,
                senderName: row.senderName,
                senderPhone: '',
                receiverName: row.receiverName,
                receiverPhone: row.receiverPhone,
                originCity: row.originCity,
                destinationCity: row.destinationCity,
                itemDescription: row.itemDescription,
                packagesCount: 1,
                totalWeight: row.weightKg.toFixed(3),
                chargeableWeight: row.weightKg.toFixed(3),
                shippingCharge: balanceStr,
                totalAmount: balanceStr,
                amountPaid: '0.00',
                balanceDue: balanceStr,
                balanceNote: row.balanceNote,
                isFree: row.isFree,
                paymentStatus,
                dispatched: row.dispatched,
                goodsStatus: row.goodsStatus,
                dispatchedAt: row.dispatchedAt ? new Date(row.dispatchedAt) : null,
                callStatus: row.callStatus,
                cargoCondition: row.cargoCondition,
              })
              .onConflictDoNothing()
              .returning({ id: shipments.id });

            if (inserted) {
              await tx.insert(shipmentStatusHistory).values({
                shipmentId: inserted.id,
                status: statusEnum,
                location: row.originCity || mainBranch.city,
                notes: `Imported from Main Cargo ledger (${row.goodsStatus})`,
              });

              if (row.balanceAmount > 0) {
                const invNum = await generateNextNumber(tx, 'INVOICE');
                await tx.insert(invoices).values({
                  invoiceNumber: invNum.formatted,
                  customerId,
                  shipmentId: inserted.id,
                  branchId: originBranchId,
                  status: 'UNPAID',
                  subtotal: balanceStr,
                  totalAmount: balanceStr,
                  amountPaid: '0.00',
                  balanceDue: balanceStr,
                  notes: row.balanceNote ? `Partner/Balance Note: ${row.balanceNote}` : '',
                });
              }
            }
          }
        }

        // Seed 5 Goods Shipment Registration rows (GTC-2001 .. GTC-2005)
        for (const reg of REGISTRATION_SAMPLE_ROWS) {
          const originBranchId =
            branchByCity.get(reg.originCity.toUpperCase()) ?? mainBranch.id;
          const customerId = await resolveCustomerId(
            reg.senderName,
            reg.senderPhone,
            reg.originCity,
            originBranchId
          );
          const billing = computeInlineShipmentBilling({
            weightKg: reg.weightKg,
            pricePerKg: reg.pricePerKg,
            amountPaid: reg.amountPaid,
          });
          const paymentUpper = billing.paymentStatus.toUpperCase();

          const [insertedReg] = await tx
            .insert(shipments)
            .values({
              cargoNumber: reg.trackingId,
              sheetType: 'REGISTRATION',
              shipmentDate: reg.date,
              customerId,
              branchId: originBranchId,
              cargoType: 'AIR',
              status: 'BOOKED',
              senderName: reg.senderName,
              senderPhone: reg.senderPhone,
              receiverName: reg.receiverName,
              receiverPhone: reg.receiverPhone,
              originCity: reg.originCity,
              destinationCity: reg.destinationCity,
              itemDescription: reg.description,
              packagesCount: reg.packagesCount,
              totalWeight: reg.weightKg.toFixed(3),
              chargeableWeight: reg.weightKg.toFixed(3),
              ratePerUnit: reg.pricePerKg.toFixed(2),
              shippingCharge: billing.cargoPrice.toFixed(2),
              totalAmount: billing.totalAmount.toFixed(2),
              amountPaid: billing.amountPaid.toFixed(2),
              balanceDue: billing.balanceDue.toFixed(2),
              isFree: false,
              paymentStatus: paymentUpper,
              dispatched: false,
              goodsStatus: 'Package in',
              cargoCondition: 'Waa La Diyaariyay',
            })
            .onConflictDoNothing()
            .returning({ id: shipments.id });

          if (insertedReg) {
            await tx.insert(shipmentStatusHistory).values({
              shipmentId: insertedReg.id,
              status: 'BOOKED',
              location: reg.originCity,
              notes: `Registered in Goods Shipment Registration (${reg.packagesCount} packages)`,
            });

            const invNum = await generateNextNumber(tx, 'INVOICE');
            const invStatus =
              paymentUpper === 'PAID'
                ? 'PAID'
                : paymentUpper === 'PARTIAL'
                ? 'PARTIALLY_PAID'
                : 'UNPAID';
            const [inv] = await tx
              .insert(invoices)
              .values({
                invoiceNumber: invNum.formatted,
                customerId,
                shipmentId: insertedReg.id,
                branchId: originBranchId,
                status: invStatus,
                subtotal: billing.totalAmount.toFixed(2),
                totalAmount: billing.totalAmount.toFixed(2),
                amountPaid: billing.amountPaid.toFixed(2),
                balanceDue: billing.balanceDue.toFixed(2),
              })
              .returning({ id: invoices.id });

            if (billing.amountPaid > 0 && inv) {
              const payNum = await generateNextNumber(tx, 'PAYMENT');
              const [pay] = await tx
                .insert(payments)
                .values({
                  paymentNumber: payNum.formatted,
                  invoiceId: inv.id,
                  customerId,
                  branchId: originBranchId,
                  amount: billing.amountPaid.toFixed(2),
                  method: 'CASH',
                  referenceNo: reg.trackingId,
                })
                .returning({ id: payments.id });

              const rctNum = await generateNextNumber(tx, 'RECEIPT');
              await tx.insert(receipts).values({
                receiptNumber: rctNum.formatted,
                paymentId: pay.id,
                customerId,
                branchId: originBranchId,
                customerName: reg.senderName,
                customerPhone: reg.senderPhone,
                amount: billing.amountPaid.toFixed(2),
                description: `Cargo shipment ${reg.trackingId}: ${reg.description}`,
                paymentMethod: 'CASH',
                receiverName: reg.receiverName,
                payerName: reg.senderName,
              });
            }
          }
        }
      }

      // 7. Seed Cargo Price List matrix (5 destinations x 8 categories) if empty
      const [pricingCount] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(pricingRules);
      if ((pricingCount?.count || 0) === 0) {
        await tx.insert(pricingRules).values(buildDefaultPricingMatrix()).onConflictDoNothing();
      }

      // 8. Seed initial Day-to-Day Expenses (Khaliil, Dawlad, Cabdiraxman) if empty
      const [expenseCount] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(expenses);
      if ((expenseCount?.count || 0) === 0) {
        const allBranches = await tx.select().from(branches);
        const hga = allBranches.find((b) => b.code === 'HQ-HGA') || allBranches[0];
        const mog = allBranches.find((b) => b.code === 'MOG-01') || hga;
        const nbo = allBranches.find((b) => b.code === 'NBO-01') || hga;

        const starterExpenses = [
          {
            branchId: hga.id,
            category: 'Airport & Customs Handling',
            description: 'Morning cargo airway bill clearance & customs ramp fee',
            amount: '85.00',
            paymentMethod: 'CASH' as const,
            expenseDate: new Date('2026-12-10T09:30:00Z'),
            expenseDay: 'Thursday',
            recordedByName: 'Khaliil',
            routeLabel: 'HARGEISA -> MOGADISHU',
            receiptRef: 'AWB-8812',
            notes: 'Approved airport clearance outlay',
            status: 'APPROVED' as const,
          },
          {
            branchId: nbo.id,
            category: 'Local Courier & Fuel',
            description: 'Eastleigh warehouse collection van fuel & loader wages',
            amount: '64.50',
            paymentMethod: 'ZAAD' as const,
            expenseDate: new Date('2026-12-11T11:15:00Z'),
            expenseDay: 'Friday',
            recordedByName: 'Dawlad',
            routeLabel: 'NAIROBI -> HARGEISA',
            receiptRef: 'NBO-F41',
            notes: 'Daily dispatch shuttle',
            status: 'APPROVED' as const,
          },
          {
            branchId: mog.id,
            category: 'Packaging & Supplies',
            description: 'Heavy-duty cartons, security tape & fragile labels',
            amount: '42.00',
            paymentMethod: 'EDAHAB' as const,
            expenseDate: new Date('2026-12-12T13:00:00Z'),
            expenseDay: 'Saturday',
            recordedByName: 'Cabdiraxman',
            routeLabel: 'MOGADISHU -> HARGEISA',
            receiptRef: 'MOG-SUP9',
            notes: 'Warehouse stock replenishment',
            status: 'APPROVED' as const,
          },
          {
            branchId: hga.id,
            category: 'Office Utilities & Internet',
            description: 'HQ fiber internet & thermal printer roll refill',
            amount: '55.00',
            paymentMethod: 'ZAAD' as const,
            expenseDate: new Date('2026-12-13T10:00:00Z'),
            expenseDay: 'Sunday',
            recordedByName: 'Khaliil',
            routeLabel: 'HARGEISA HQ',
            receiptRef: 'TEL-104',
            notes: 'Monthly connectivity',
            status: 'APPROVED' as const,
          },
          {
            branchId: nbo.id,
            category: 'Transit Handling',
            description: 'Cold-pack medical parcel protective insulation',
            amount: '38.00',
            paymentMethod: 'CASH' as const,
            expenseDate: new Date('2026-12-14T15:20:00Z'),
            expenseDay: 'Monday',
            recordedByName: 'Dawlad',
            routeLabel: 'NAIROBI -> KAMPALA',
            receiptRef: 'NBO-MED2',
            notes: 'Medical shipment protection',
            status: 'APPROVED' as const,
          },
          {
            branchId: mog.id,
            category: 'Dispatch Allowance',
            description: 'Port customs gate pass & driver meal allowance',
            amount: '29.00',
            paymentMethod: 'CASH' as const,
            expenseDate: new Date('2026-12-15T14:10:00Z'),
            expenseDay: 'Tuesday',
            recordedByName: 'Cabdiraxman',
            routeLabel: 'MOGADISHU -> GAALKACYO',
            receiptRef: 'MOG-TR3',
            notes: 'Gobolada line-haul dispatch',
            status: 'APPROVED' as const,
          },
        ];

        for (const exp of starterExpenses) {
          const num = await generateNextNumber(tx, 'EXPENSE');
          await tx.insert(expenses).values({
            expenseNumber: num.formatted,
            ...exp,
          });
        }
      }

      // 9. Seed initial Passenger Tickets (DIB U DIWAN GELIN) if empty
      const [ticketCount] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(passengerTickets);
      if ((ticketCount?.count || 0) === 0) {
        const allBranches = await tx.select().from(branches);
        const hga = allBranches.find((b) => b.code === 'HQ-HGA') || allBranches[0];
        const mog = allBranches.find((b) => b.code === 'MOG-01') || hga;

        const starterTickets = [
          {
            branchId: hga.id,
            registrationDate: '2026-12-12',
            passengerName: 'Sacdiya Maxamuud Cabdi',
            telephone: '+252 63 441 8899',
            departureCity: 'HARGEISA',
            destination: 'NAIROBI',
            airline: 'African Express Airways',
            bookingReference: 'AXK-8921',
            flightDate: '2026-12-18',
            ticketPrice: '285.00',
            amountPaid: '285.00',
            balanceDue: '0.00',
            paymentStatus: 'PAID',
            remarks: 'Round-trip confirmed',
            recordedByName: 'Khaliil',
            method: 'ZAAD' as const,
          },
          {
            branchId: hga.id,
            registrationDate: '2026-12-13',
            passengerName: 'Cabdirisaaq Faarax Warsame',
            telephone: '+252 63 482 3311',
            departureCity: 'HARGEISA',
            destination: 'DUBAI',
            airline: 'Flydubai',
            bookingReference: 'FZ-4402',
            flightDate: '2026-12-20',
            ticketPrice: '420.00',
            amountPaid: '250.00',
            balanceDue: '170.00',
            paymentStatus: 'PARTIAL',
            remarks: 'Remaining balance due before check-in',
            recordedByName: 'Khaliil',
            method: 'CASH' as const,
          },
          {
            branchId: mog.id,
            registrationDate: '2026-12-14',
            passengerName: 'Hodan Ciise Xasan',
            telephone: '+252 61 559 7744',
            departureCity: 'MOGADISHU',
            destination: 'ADDIS ABABA',
            airline: 'Ethiopian Airlines',
            bookingReference: 'ET-7103',
            flightDate: '2026-12-22',
            ticketPrice: '310.00',
            amountPaid: '0.00',
            balanceDue: '310.00',
            paymentStatus: 'UNPAID',
            remarks: 'Corporate travel hold',
            recordedByName: 'Cabdiraxman',
            method: 'CASH' as const,
          },
        ];

        for (const t of starterTickets) {
          const tktNum = await generateNextNumber(tx, 'TICKET');
          const { method, ...ticketFields } = t;
          const [insertedTkt] = await tx
            .insert(passengerTickets)
            .values({
              ticketCode: tktNum.formatted,
              ...ticketFields,
            })
            .returning();

          if (Number(t.amountPaid) > 0 && insertedTkt) {
            const payNum = await generateNextNumber(tx, 'PAYMENT');
            const rctNum = await generateNextNumber(tx, 'RECEIPT');
            await tx.insert(passengerTicketPayments).values({
              ticketId: insertedTkt.id,
              paymentNumber: payNum.formatted,
              receiptNumber: rctNum.formatted,
              amount: t.amountPaid,
              method,
              remarks: `Initial ticket payment for ${tktNum.formatted}`,
            });
          }
        }
      }
    });
  })().catch((err) => {
    seedPromise = null;
    throw err;
  });

  return seedPromise;
}
