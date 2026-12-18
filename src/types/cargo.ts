export interface ShipmentRecord {
  id: number;
  cargoNumber: string;
  sheetType: 'MAIN_CARGO' | 'REGISTRATION' | string;
  shipmentDate: string;
  customerId: number;
  branchId: number;
  branchName?: string | null;
  cargoType: 'AIR' | 'SEA' | 'LAND';
  status: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  originCity: string;
  destinationCity: string;
  itemDescription: string;
  packagesCount: number;
  totalWeight: string;
  ratePerUnit: string;
  shippingCharge: string;
  additionalExpenses: string;
  discountAmount: string;
  totalAmount: string;
  amountPaid: string;
  balanceDue: string;
  balanceNote: string;
  isFree: boolean;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'FREE' | string;
  dispatched: boolean;
  goodsStatus:
    | 'Package in'
    | 'Processing'
    | 'In Transit'
    | 'Arrived'
    | 'Ready for Collection'
    | 'OUT'
    | 'Delivered'
    | string;
  dispatchedAt: string | null;
  callStatus: string;
  cargoCondition: string;
  receivedByName?: string;
  releasedByName?: string;
  pricingRuleId?: number | null;
  pricingSnapshot?: Record<string, unknown> | null;
  customFields?: Record<string, string>;
  notes: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SheetColumnRecord {
  id: number;
  sheetType: string;
  columnKey: string;
  label: string;
  dataType: 'TEXT' | 'NUMBER' | 'DATE' | string;
  sortOrder: number;
  isActive: boolean;
}

export interface ShipmentsListResponse {
  items: ShipmentRecord[];
  total: number;
  summary: {
    totalCount: number;
    packageInCount: number;
    outCount: number;
    totalWeightKg: number;
    totalBilled: number;
    totalPaid: number;
    totalBalanceDue: number;
  };
  page: number;
  pageSize: number;
}

export interface ShipmentDetailResponse {
  shipment: ShipmentRecord;
  branch?: {
    id: number;
    code: string;
    name: string;
    city: string;
    phone: string;
    address: string;
  };
  customer?: {
    id: number;
    customerNumber: string;
    fullName: string;
    phone: string;
  };
  invoice: {
    id: number;
    invoiceNumber: string;
    status: string;
    totalAmount: string;
    amountPaid: string;
    balanceDue: string;
    issueDate: string;
  } | null;
  payments: Array<{
    id: number;
    paymentNumber: string;
    amount: string;
    method: string;
    referenceNo: string;
    paidAt: string;
    isVoided: boolean;
  }>;
  receipts: Array<{
    id: number;
    receiptNumber: string;
    amount: string;
    paymentMethod: string;
    receiptDate: string;
    payerName: string;
    receiverName: string;
  }>;
  expenses?: Array<{
    id: number;
    expenseNumber: string;
    category: string;
    description: string;
    amount: string;
    recordedByName: string;
    expenseDate: string;
  }>;
  history: Array<{
    id: number;
    status: string;
    location: string;
    notes: string;
    createdAt: string;
  }>;
  company?: {
    companyName: string;
    tagline: string;
    phonePrimary: string;
    phoneSecondary: string;
    whatsapp: string;
    email: string;
    website: string;
    address: string;
    city: string;
    country: string;
    defaultCurrency: string;
  };
  documents?: {
    receiptFooterEn: string;
    receiptFooterSo: string;
    invoiceFooterEn: string;
    invoiceFooterSo: string;
    waybillTerms: string;
    showSomaliLabels: boolean;
    receiptPaperSize: string;
  };
}

export interface DashboardAnalyticsResponse {
  kpis: {
    totalShipments: number;
    mainCargoCount: number;
    registrationCount: number;
    packageInCount: number;
    outCount: number;
    deliveredCount: number;
    freeCount: number;
    totalWeightKg: number;
    totalBilled: number;
    totalPaid: number;
    totalBalanceDue: number;
  };
  byDestination: Array<{ city: string; count: number; weightKg: number }>;
  byOrigin: Array<{ city: string; count: number; weightKg: number }>;
  byCallStatus: Array<{ label: string; count: number }>;
  byCargoCondition: Array<{ label: string; count: number }>;
  recentDispatches: Array<{
    id: number;
    cargoNumber: string;
    receiverName: string;
    destinationCity: string;
    totalWeight: string;
    balanceDue: string;
    isFree: boolean;
    balanceNote: string;
    goodsStatus: string;
    dispatchedAt: string | null;
    cargoCondition: string;
  }>;
}

export const CALL_STATUS_STYLES: Record<string, string> = {
  'Wuu Qabtay': 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  'Wuu Soo Socdaa': 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  'Wuu Qaban Waayay': 'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  'Wuu Mashquul Yahay': 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  'Wuu Xidhan Yahay': 'bg-pink-100 text-pink-900 border-pink-300 dark:bg-pink-950/60 dark:text-pink-300 dark:border-pink-800',
};

export const CARGO_CONDITION_STYLES: Record<string, string> = {
  'Waa La Wareejiyay': 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  'Waddada Ayay Ku Jirtaa': 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  'Waa La Diyaariyay': 'bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800',
  'Bakhaarka Ayay Taallaa': 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  'Hakad Ku Jira (Hold)': 'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
};

export const KNOWN_CITIES = [
  'HARGEISA',
  'MOGADISHU',
  'NAIROBI',
  'BURCO',
  'BORAMA',
  'BERBERA',
  'CERIGABO',
  'KAMPALA',
  'ADDIS ABABA',
  'DUBAI',
  'DHAAWEEYE',
  'MOOTO',
];

export const KNOWN_PARTNERS = [
  'GAAS TRAVEL',
  'KOBOC CARGO',
  'ASTAAN CARGO',
  'BKK',
  'GALEYR CARGO',
];
