import type { CurrencyCode, Lang } from '../types/erp';

export const DEFAULT_RATES: Record<CurrencyCode, number> = {
  USD: 1,
  SOS: 570,
  KES: 129,
  AED: 3.67,
  ETB: 124,
};

export function formatMoney(usdAmount: number, currency: CurrencyCode = 'USD', rates = DEFAULT_RATES): string {
  const rate = rates[currency] || 1;
  const val = (Number(usdAmount) || 0) * rate;
  if (currency === 'USD') {
    return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${currency} ${val.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

const dict: Record<Lang, Record<string, string>> = {
  en: {
    brand: 'GALEYR TOURS TRAVEL & CARGO',
    dashboard: 'Executive Dashboard',
    cargo_received: 'Main Cargo (Alaabta Timi)',
    cargo_outgoing: 'Goods Registration (Alaab Diris)',
    tracking: 'Shipment Tracking & QR',
    warehouse: 'Warehouse & Transfers',
    branches: 'Gobolada (Branches)',
    pricing: 'Cargo Price List',
    expenses: 'Day-to-Day Expenses',
    tickets: 'Tickets & Dib u Diwaan Gelin',
    customers: 'Customer CRM',
    finance: 'Finance & P&L',
    reports: 'Reports & Analytics',
    excel_import: 'Excel Import & Sync',
    employees: 'Employees & Audit',
    settings: 'Backup & Settings',
    signOut: 'Sign Out',
    totalShipments: 'Total Shipments',
    receivedToday: 'Received Today',
    dispatchedToday: 'Dispatched Today',
    awaitingCollection: 'Awaiting Collection',
    inTransit: 'In Transit',
    delivered: 'Delivered',
    cargoRevenue: 'Total Cargo Revenue',
    ticketSales: 'Ticket Sales',
    outstandingBalances: 'Outstanding Balances',
    totalExpenses: 'Total Expenses',
    netIncome: 'Net Operating Income',
    collectedCash: 'Collected Cash',
    newShipment: 'Register Shipment',
    searchPlaceholder: 'Search tracking ID, sender, receiver, phone...',
    save: 'Save Record',
    cancel: 'Cancel',
    printReceipt: 'Print Receipt',
    allBranches: 'All Branches (HQ View)',
  },
  so: {
    brand: 'GALEYR DALXIISKA IYO XAMUULKA',
    dashboard: 'Xogta Guud (Dashboard)',
    cargo_received: 'Main Cargo (Alaabta Timi)',
    cargo_outgoing: 'Diiwaangelinta Alaabta (Diris)',
    tracking: 'Raadraaca & QR',
    warehouse: 'Bakhaarka & Wareejinta',
    branches: 'Gobolada & Xafiisyada',
    pricing: 'Qiimaha Xamuulka',
    expenses: 'Kharashka Maalinlaha',
    tickets: 'Tigidhada & Dib u Diwaan Gelin',
    customers: 'Macaamiisha (CRM)',
    finance: 'Xisaabaadka & Faa’iidada',
    reports: 'Warbixinada',
    excel_import: 'Soo Dejinta Excel',
    employees: 'Shaqaalaha & Kormeerka',
    settings: 'Kaydinta & Dejinta',
    signOut: 'Ka Bax',
    totalShipments: 'Wadarta Xamuulka',
    receivedToday: 'La Helay Maanta',
    dispatchedToday: 'La Diray Maanta',
    awaitingCollection: 'Sugaya Qaadasho',
    inTransit: 'Jidadka Ku Jira',
    delivered: 'La Gaarsiiyay',
    cargoRevenue: 'Dakhliga Xamuulka',
    ticketSales: 'Iibka Tigidhada',
    outstandingBalances: 'Lacagta Maqan (Dayn)',
    totalExpenses: 'Wadarta Kharashka',
    netIncome: 'Dakhliga Saafiga ah',
    collectedCash: 'Lacagta La Qabtay',
    newShipment: 'Diiwaangeli Alaab',
    searchPlaceholder: 'Raadi lambar, diraha, qaataha, telefoon...',
    save: 'Kaydi Xogta',
    cancel: 'Jooji',
    printReceipt: 'Daabac Rasiidh',
    allBranches: 'Dhammaan Gobolada',
  },
};

export function t(lang: Lang, key: string): string {
  return dict[lang][key] || dict.en[key] || key;
}

export function getStatusColorClass(status: string): string {
  const s = status.toLowerCase();
  if (s === 'delivered' || s === 'paid' || s === 'active' || s === 'confirmed') {
    return 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800';
  }
  if (s === 'out' || s === 'in transit' || s === 'ready for collection' || s === 'package in' || s === 'prepared for dispatch' || s === 'partial') {
    return 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800';
  }
  if (s === 'unpaid' || s === 'returned' || s === 'on hold' || s === 'suspended' || s === 'damaged' || s === 'missing') {
    return 'text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800';
  }
  return 'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700';
}

export function getCallStatusCellClass(callStatus: string): string {
  switch (callStatus) {
    case 'Wuu Qabtay':
      return 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800';
    case 'Wuu Soo Socdaa':
      return 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200 border-sky-300 dark:border-sky-800';
    case 'Wuu Qaban Waayay':
    case 'Wuu Xidhan Yahay':
      return 'bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200 border-rose-300 dark:border-rose-800';
    case 'Wuu Mashquul Yahay':
      return 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200 border-amber-300 dark:border-amber-800';
    default:
      return 'bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-300 border-slate-200 dark:border-slate-700';
  }
}

export function getCargoConditionCellClass(condition: string): string {
  switch (condition) {
    case 'Waa La Wareejiyay':
      return 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800';
    case 'Waddada Ayay Ku Jirtaa':
    case 'Waa La Diyaariyay':
      return 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200 border-sky-300 dark:border-sky-800';
    case 'Bakhaarka Ayay Taallaa':
      return 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200 border-amber-300 dark:border-amber-800';
    case 'Hakad Ku Jira (Hold)':
      return 'bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200 border-rose-300 dark:border-rose-800';
    default:
      return 'bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-300 border-slate-200 dark:border-slate-700';
  }
}

