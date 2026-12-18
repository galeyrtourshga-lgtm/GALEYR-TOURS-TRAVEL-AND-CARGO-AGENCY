export type PricingUnit = 'per_kg' | 'per_piece';

export interface PricingRuleInput {
  id?: number;
  item_category: string;
  item_name: string;
  destination: string;
  pricing_unit: PricingUnit;
  rate_per_kg: number;
  rate_per_piece: number;
  min_charge: number;
  handling_charge: number;
  vip_discount_pct: number;
}

export interface PriceCalculationInput {
  rule: PricingRuleInput | null;
  weightKg: number;
  quantity: number;
  additionalCharges?: number;
  customerDiscountPct?: number;
  manualOverrideRate?: number;
}

export interface PriceCalculationResult {
  baseCharge: number;
  minChargeApplied: boolean;
  handlingCharge: number;
  additionalCharges: number;
  discountAmount: number;
  totalPrice: number;
  unitRateUsed: number;
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateCargoPrice(input: PriceCalculationInput): PriceCalculationResult {
  const weightKg = Math.max(0, Number(input.weightKg) || 0);
  const quantity = Math.max(1, Number(input.quantity) || 1);
  const additionalCharges = Math.max(0, Number(input.additionalCharges) || 0);

  if (!input.rule && !(input.manualOverrideRate && input.manualOverrideRate > 0)) {
    return {
      baseCharge: 0,
      minChargeApplied: false,
      handlingCharge: 0,
      additionalCharges: roundMoney(additionalCharges),
      discountAmount: 0,
      totalPrice: roundMoney(additionalCharges),
      unitRateUsed: 0,
    };
  }

  const rule = input.rule;
  const isPerPiece = rule?.pricing_unit === 'per_piece';
  const unitRateUsed =
    input.manualOverrideRate && input.manualOverrideRate > 0
      ? input.manualOverrideRate
      : isPerPiece
      ? Number(rule?.rate_per_piece || 0)
      : Number(rule?.rate_per_kg || 0);

  const rawCharge = isPerPiece ? quantity * unitRateUsed : weightKg * unitRateUsed;
  const minCharge = Number(rule?.min_charge || 0);
  const minChargeApplied = minCharge > 0 && rawCharge < minCharge;
  const baseCharge = roundMoney(Math.max(rawCharge, minCharge));
  const handlingCharge = roundMoney(Number(rule?.handling_charge || 0));

  const discountPct = Math.min(
    100,
    Math.max(0, Number(input.customerDiscountPct ?? rule?.vip_discount_pct ?? 0))
  );
  const preDiscountSubtotal = baseCharge + handlingCharge + additionalCharges;
  const discountAmount = roundMoney((baseCharge * discountPct) / 100);
  const totalPrice = roundMoney(Math.max(0, preDiscountSubtotal - discountAmount));

  return {
    baseCharge,
    minChargeApplied,
    handlingCharge,
    additionalCharges: roundMoney(additionalCharges),
    discountAmount,
    totalPrice,
    unitRateUsed: roundMoney(unitRateUsed),
  };
}

export type PaymentStatus = 'Paid' | 'Partial' | 'Unpaid';

export function derivePaymentSummary(totalAmount: number, amountPaid: number): {
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: PaymentStatus;
} {
  const safeTotal = roundMoney(Math.max(0, Number(totalAmount) || 0));
  const safePaid = roundMoney(Math.max(0, Number(amountPaid) || 0));
  const balanceDue = roundMoney(Math.max(0, safeTotal - safePaid));

  let paymentStatus: PaymentStatus = 'Unpaid';
  if (safeTotal === 0 || balanceDue <= 0.009) {
    paymentStatus = 'Paid';
  } else if (safePaid > 0) {
    paymentStatus = 'Partial';
  }

  return {
    totalAmount: safeTotal,
    amountPaid: safePaid,
    balanceDue,
    paymentStatus,
  };
}

export const SHIPMENT_STATUSES = [
  'Package In',
  'Prepared for Dispatch',
  'OUT',
  'In Transit',
  'Received at Destination',
  'Ready for Collection',
  'Delivered',
  'Pending',
  'On Hold',
  'Returned',
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export function validateStatusTransition(
  currentStatus: string,
  nextStatus: string,
  isAuthorizedCorrection = false
): { allowed: boolean; reason?: string; stageNumber: number } {
  const stageMap: Record<string, number> = {
    'Pending': 1,
    'Package In': 2,
    'Prepared for Dispatch': 3,
    'OUT': 4,
    'In Transit': 4,
    'Received at Destination': 5,
    'Ready for Collection': 6,
    'Delivered': 7,
    'On Hold': 2,
    'Returned': 7,
  };

  if (currentStatus === nextStatus && !isAuthorizedCorrection) {
    return {
      allowed: false,
      reason: `Shipment is already marked as "${currentStatus}".`,
      stageNumber: stageMap[nextStatus] || 1,
    };
  }

  if (currentStatus === 'Delivered' && !isAuthorizedCorrection) {
    return {
      allowed: false,
      reason: 'Delivered shipments cannot be modified or re-dispatched without an authorized correction.',
      stageNumber: 7,
    };
  }

  if ((currentStatus === 'OUT' || currentStatus === 'In Transit') && nextStatus === 'OUT' && !isAuthorizedCorrection) {
    return {
      allowed: false,
      reason: 'Duplicate dispatch prevented: shipment has already been dispatched.',
      stageNumber: 4,
    };
  }

  return {
    allowed: true,
    stageNumber: stageMap[nextStatus] || 1,
  };
}

export function normalizeWeightKg(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? roundMoney(raw) : null;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.trim().toLowerCase().replace(/,/g, '.');
    if (!cleaned) return null;
    const match = cleaned.match(/(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const num = parseFloat(match[1]);
    return Number.isFinite(num) && num >= 0 ? roundMoney(num) : null;
  }
  return null;
}

export function normalizeExcelDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel serial date (days since 1899-12-30)
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const str = String(raw).trim();
  if (!str) return null;

  // ISO YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

export function normalizePhone(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw).replace(/[^\d+]/g, '').trim();
}

export function computeNetOperatingIncome(params: {
  cargoBilledRevenue: number;
  ticketBilledRevenue: number;
  collectedIncome: number;
  paidExpenses: number;
  totalExpenses: number;
}): {
  grossBilledRevenue: number;
  collectedIncome: number;
  totalExpenses: number;
  paidExpenses: number;
  netOperatingIncomeAccrual: number;
  netCashFlow: number;
} {
  const grossBilledRevenue = roundMoney(params.cargoBilledRevenue + params.ticketBilledRevenue);
  const collectedIncome = roundMoney(params.collectedIncome);
  const totalExpenses = roundMoney(params.totalExpenses);
  const paidExpenses = roundMoney(params.paidExpenses);

  return {
    grossBilledRevenue,
    collectedIncome,
    totalExpenses,
    paidExpenses,
    netOperatingIncomeAccrual: roundMoney(grossBilledRevenue - totalExpenses),
    netCashFlow: roundMoney(collectedIncome - paidExpenses),
  };
}

export const CALL_STATUS_OPTIONS = [
  'Wuu Qabtay',
  'Wuu Soo Socdaa',
  'Wuu Qaban Waayay',
  'Wuu Mashquul Yahay',
  'Wuu Xidhan Yahay',
] as const;

export const CARGO_CONDITION_OPTIONS = [
  'Waa La Wareejiyay',
  'Waddada Ayay Ku Jirtaa',
  'Waa La Diyaariyay',
  'Bakhaarka Ayay Taallaa',
  'Hakad Ku Jira (Hold)',
] as const;

export function computeInlineShipmentBilling(params: {
  weightKg: number;
  pricePerKg: number;
  additionalExpenses?: number;
  discountAmount?: number;
  amountPaid: number;
}): {
  cargoPrice: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: PaymentStatus;
} {
  const safeWeight = Math.max(0, Number(params.weightKg) || 0);
  const safeRate = Math.max(0, Number(params.pricePerKg) || 0);
  const extra = Math.max(0, Number(params.additionalExpenses) || 0);
  const discount = Math.max(0, Number(params.discountAmount) || 0);
  const cargoPrice = roundMoney(safeWeight * safeRate);
  const totalAmount = roundMoney(Math.max(0, cargoPrice + extra - discount));
  const pay = derivePaymentSummary(totalAmount, params.amountPaid);

  return {
    cargoPrice,
    totalAmount: pay.totalAmount,
    amountPaid: pay.amountPaid,
    balanceDue: pay.balanceDue,
    paymentStatus: pay.paymentStatus,
  };
}

export type DbPricingUnit = 'PER_KG' | 'PER_PIECE' | 'FLAT_ENVELOPE' | 'FLAT_PARCEL';

export interface EnginePricingRuleInput {
  id?: number;
  pricingUnit: DbPricingUnit;
  unitRate: number;
  minCharge: number;
  handlingFee: number;
  bulkDiscountPct: number;
}

export interface EnginePriceResult {
  pricingUnit: DbPricingUnit;
  unitRate: number;
  rawCharge: number;
  baseCharge: number;
  minChargeApplied: boolean;
  handlingFee: number;
  discountPct: number;
  discountAmount: number;
  manualAdjustment: number;
  totalAmount: number;
}

export function calculateEnginePrice(input: {
  rule: EnginePricingRuleInput;
  weightKg: number;
  quantity: number;
  manualAdjustment?: number;
  discountPct?: number;
}): EnginePriceResult {
  const weightKg = Math.max(0, Number(input.weightKg) || 0);
  const quantity = Math.max(1, Number(input.quantity) || 1);
  const unitRate = Math.max(0, Number(input.rule.unitRate) || 0);
  const minCharge = Math.max(0, Number(input.rule.minCharge) || 0);
  const handlingFee = roundMoney(Math.max(0, Number(input.rule.handlingFee) || 0));

  let rawCharge = 0;
  if (input.rule.pricingUnit === 'PER_KG') {
    rawCharge = weightKg * unitRate;
  } else {
    rawCharge = quantity * unitRate;
  }

  const minChargeApplied = minCharge > 0 && rawCharge < minCharge;
  const baseCharge = roundMoney(Math.max(rawCharge, minCharge));

  const defaultBulkPct = weightKg >= 50 ? Number(input.rule.bulkDiscountPct) || 0 : 0;
  const discountPct = Math.min(
    100,
    Math.max(
      0,
      Number(input.discountPct !== undefined ? input.discountPct : defaultBulkPct) || 0
    )
  );

  const discountAmount = roundMoney((baseCharge * discountPct) / 100);
  const manualAdjustment = roundMoney(Number(input.manualAdjustment) || 0);
  const totalAmount = roundMoney(
    Math.max(0, baseCharge + handlingFee + manualAdjustment - discountAmount)
  );

  return {
    pricingUnit: input.rule.pricingUnit,
    unitRate: roundMoney(unitRate),
    rawCharge: roundMoney(rawCharge),
    baseCharge,
    minChargeApplied,
    handlingFee,
    discountPct,
    discountAmount,
    manualAdjustment,
    totalAmount,
  };
}

export const EXTENDED_GOODS_STATUSES = [
  'Package in',
  'Processing',
  'In Transit',
  'Arrived',
  'Ready for Collection',
  'OUT',
  'Delivered',
] as const;

export interface ExpenseLedgerSummaryRow {
  amount: number | string;
  recordedByName: string;
  category: string;
  expenseDate: Date | string;
  branchName?: string | null;
}

export interface ExpenseLedgerSummary {
  totalRecords: number;
  totalExpenses: number;
  khaliilTotal: number;
  dawladTotal: number;
  cabdiraxmanTotal: number;
  otherStaffTotal: number;
  dailySubtotals: Array<{ date: string; total: number; count: number }>;
  monthlySubtotals: Array<{ month: string; total: number; count: number }>;
  yearlySubtotals: Array<{ year: string; total: number; count: number }>;
  byCategory: Array<{ category: string; total: number; count: number }>;
  byBranch: Array<{ branch: string; total: number; count: number }>;
}

export function computeExpenseLedgerSummary(
  rows: ExpenseLedgerSummaryRow[]
): ExpenseLedgerSummary {
  let totalExpenses = 0;
  let khaliilTotal = 0;
  let dawladTotal = 0;
  let cabdiraxmanTotal = 0;
  let otherStaffTotal = 0;

  const dailyMap = new Map<string, { total: number; count: number }>();
  const monthlyMap = new Map<string, { total: number; count: number }>();
  const yearlyMap = new Map<string, { total: number; count: number }>();
  const catMap = new Map<string, { total: number; count: number }>();
  const branchMap = new Map<string, { total: number; count: number }>();

  for (const r of rows) {
    const amt = roundMoney(Math.max(0, Number(r.amount) || 0));
    totalExpenses += amt;

    const staff = (r.recordedByName || '').trim().toLowerCase();
    if (staff.includes('khal')) {
      khaliilTotal += amt;
    } else if (staff.includes('dawlad')) {
      dawladTotal += amt;
    } else if (staff.includes('cabdirax') || staff.includes('abdirah')) {
      cabdiraxmanTotal += amt;
    } else {
      otherStaffTotal += amt;
    }

    const iso =
      r.expenseDate instanceof Date
        ? r.expenseDate.toISOString()
        : new Date(String(r.expenseDate)).toISOString();
    const dayKey = iso.slice(0, 10);
    const monthKey = iso.slice(0, 7);
    const yearKey = iso.slice(0, 4);

    const dEntry = dailyMap.get(dayKey) || { total: 0, count: 0 };
    dEntry.total = roundMoney(dEntry.total + amt);
    dEntry.count += 1;
    dailyMap.set(dayKey, dEntry);

    const mEntry = monthlyMap.get(monthKey) || { total: 0, count: 0 };
    mEntry.total = roundMoney(mEntry.total + amt);
    mEntry.count += 1;
    monthlyMap.set(monthKey, mEntry);

    const yEntry = yearlyMap.get(yearKey) || { total: 0, count: 0 };
    yEntry.total = roundMoney(yEntry.total + amt);
    yEntry.count += 1;
    yearlyMap.set(yearKey, yEntry);

    const catKey = (r.category || 'General').trim();
    const cEntry = catMap.get(catKey) || { total: 0, count: 0 };
    cEntry.total = roundMoney(cEntry.total + amt);
    cEntry.count += 1;
    catMap.set(catKey, cEntry);

    const brKey = (r.branchName || 'Head Office').trim();
    const bEntry = branchMap.get(brKey) || { total: 0, count: 0 };
    bEntry.total = roundMoney(bEntry.total + amt);
    bEntry.count += 1;
    branchMap.set(brKey, bEntry);
  }

  return {
    totalRecords: rows.length,
    totalExpenses: roundMoney(totalExpenses),
    khaliilTotal: roundMoney(khaliilTotal),
    dawladTotal: roundMoney(dawladTotal),
    cabdiraxmanTotal: roundMoney(cabdiraxmanTotal),
    otherStaffTotal: roundMoney(otherStaffTotal),
    dailySubtotals: Array.from(dailyMap.entries())
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => b.date.localeCompare(a.date)),
    monthlySubtotals: Array.from(monthlyMap.entries())
      .map(([month, v]) => ({ month, ...v }))
      .sort((a, b) => b.month.localeCompare(a.month)),
    yearlySubtotals: Array.from(yearlyMap.entries())
      .map(([year, v]) => ({ year, ...v }))
      .sort((a, b) => b.year.localeCompare(a.year)),
    byCategory: Array.from(catMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.total - a.total),
    byBranch: Array.from(branchMap.entries())
      .map(([branch, v]) => ({ branch, ...v }))
      .sort((a, b) => b.total - a.total),
  };
}

export function buildSheetColumnKey(label: string, existingKeys: string[] = []): string {
  const base = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'custom_col';

  const existingSet = new Set(existingKeys.map((k) => k.toLowerCase()));
  if (!existingSet.has(base)) return base;

  let suffix = 2;
  while (existingSet.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export function formatDispatchTimestamp(value: string | Date | null | undefined): string {
  if (!value) return '-';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function getNextExcelRowKey(params: {
  rowKeys: string[];
  currentRowKey: string;
  direction: 'down' | 'up';
}): string | null {
  const { rowKeys, currentRowKey, direction } = params;
  if (rowKeys.length === 0) return null;
  const idx = rowKeys.indexOf(currentRowKey);
  if (idx === -1) return rowKeys[0];
  if (direction === 'down') {
    return idx + 1 < rowKeys.length ? rowKeys[idx + 1] : rowKeys[0];
  }
  return idx - 1 >= 0 ? rowKeys[idx - 1] : rowKeys[rowKeys.length - 1];
}

const ONES_WORDS = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS_WORDS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function integerToEnglishWords(n: number): string {
  if (n === 0) return 'Zero';
  const underThousand = (num: number): string => {
    const parts: string[] = [];
    if (num >= 100) {
      parts.push(`${ONES_WORDS[Math.floor(num / 100)]} Hundred`);
      num %= 100;
    }
    if (num >= 20) {
      const ten = TENS_WORDS[Math.floor(num / 10)];
      const rem = num % 10;
      parts.push(rem > 0 ? `${ten} ${ONES_WORDS[rem]}` : ten);
    } else if (num > 0) {
      parts.push(ONES_WORDS[num]);
    }
    return parts.join(' ');
  };

  const scales: Array<[number, string]> = [
    [1_000_000_000, 'Billion'],
    [1_000_000, 'Million'],
    [1_000, 'Thousand'],
    [1, ''],
  ];

  let rem = Math.floor(Math.max(0, n));
  const out: string[] = [];
  for (const [div, label] of scales) {
    if (rem >= div) {
      const chunk = Math.floor(rem / div);
      rem %= div;
      const chunkWords = underThousand(chunk);
      out.push(label ? `${chunkWords} ${label}` : chunkWords);
    }
  }
  return out.join(' ');
}

export function numberToUsdWords(amount: number): string {
  const safe = roundMoney(Math.max(0, Number(amount) || 0));
  const whole = Math.floor(safe);
  const cents = Math.round((safe - whole) * 100);
  const dollarLabel = whole === 1 ? 'US Dollar' : 'US Dollars';
  if (cents <= 0) {
    return `${integerToEnglishWords(whole)} ${dollarLabel} Only`;
  }
  const centLabel = cents === 1 ? 'Cent' : 'Cents';
  return `${integerToEnglishWords(whole)} ${dollarLabel} and ${integerToEnglishWords(cents)} ${centLabel} Only`;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatBannerDateDMY(isoDate: string | null | undefined): string {
  if (!isoDate) return '-';
  const m = String(isoDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(isoDate);
}

export function formatManifestDateDDMMMYYYY(isoDate: string | null | undefined): string {
  if (!isoDate) return '-';
  const m = String(isoDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(isoDate);
  const monIdx = Number(m[2]) - 1;
  return `${m[3]}-${MONTH_SHORT[monIdx] || m[2]}-${m[1]}`;
}

export function formatManifestPeriod(startIso: string, endIso: string): string {
  const m1 = String(startIso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const m2 = String(endIso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m1 && !m2) return '-';
  if (m1 && !m2) return formatManifestDateDDMMMYYYY(startIso);
  if (!m1 && m2) return formatManifestDateDDMMMYYYY(endIso);
  if (!m1 || !m2) return '-';
  if (m1[0] === m2[0]) {
    return `${Number(m1[3])} ${MONTH_SHORT[Number(m1[2]) - 1]} ${m1[1]}`;
  }
  if (m1[1] === m2[1] && m1[2] === m2[2]) {
    return `${Number(m1[3])} – ${Number(m2[3])} ${MONTH_SHORT[Number(m1[2]) - 1]} ${m1[1]}`;
  }
  return `${formatManifestDateDDMMMYYYY(startIso)} – ${formatManifestDateDDMMMYYYY(endIso)}`;
}

export interface ManifestSummaryRowInput {
  totalWeight: number | string;
  balanceDue: number | string;
  amountPaid: number | string;
  totalAmount: number | string;
  paymentStatus?: string;
  isFree?: boolean;
}

export function formatManifestBalanceBadge(row: ManifestSummaryRowInput): {
  label: string;
  tone: 'paid' | 'free' | 'balance' | 'unpaid';
} {
  const bal = roundMoney(Math.max(0, Number(row.balanceDue) || 0));
  const paid = roundMoney(Math.max(0, Number(row.amountPaid) || 0));
  const total = roundMoney(Math.max(0, Number(row.totalAmount) || 0));
  if (row.isFree || row.paymentStatus === 'FREE' || (total === 0 && bal === 0 && paid === 0)) {
    return { label: 'PAID (FREE)', tone: 'free' };
  }
  if (bal <= 0.009) {
    return { label: 'PAID', tone: 'paid' };
  }
  if (paid <= 0.009) {
    return { label: total > 0 ? `UN-PAID ($${bal % 1 === 0 ? bal.toFixed(0) : bal.toFixed(2)})` : 'UN-PAID', tone: 'unpaid' };
  }
  return {
    label: `BALANCE ${bal % 1 === 0 ? bal.toFixed(0) : bal.toFixed(2)}$`,
    tone: 'balance',
  };
}

export function computeManifestSummary(rows: ManifestSummaryRowInput[]): {
  totalParcels: number;
  totalWeightKg: number;
  totalOutstandingBalance: number;
} {
  let totalWeightKg = 0;
  let totalOutstandingBalance = 0;
  for (const r of rows) {
    totalWeightKg += Math.max(0, Number(r.totalWeight) || 0);
    totalOutstandingBalance += Math.max(0, Number(r.balanceDue) || 0);
  }
  return {
    totalParcels: rows.length,
    totalWeightKg: roundMoney(totalWeightKg),
    totalOutstandingBalance: roundMoney(totalOutstandingBalance),
  };
}

export type VerificationDocumentKind =
  | 'SHIPMENT'
  | 'INVOICE'
  | 'RECEIPT'
  | 'QUOTATION'
  | 'MANIFEST'
  | 'TICKET'
  | 'PREVIEW_MANIFEST'
  | 'UNKNOWN';

export function normalizeVerificationCode(raw: string): string {
  return String(raw || '').trim().toUpperCase();
}

export function classifyVerificationCode(raw: string): VerificationDocumentKind {
  const code = normalizeVerificationCode(raw);
  if (!code) return 'UNKNOWN';
  if (code.startsWith('PREVIEW-')) return 'PREVIEW_MANIFEST';
  if (code.startsWith('INV-')) return 'INVOICE';
  if (code.startsWith('RCT-')) return 'RECEIPT';
  if (code.startsWith('QTN-')) return 'QUOTATION';
  if (code.startsWith('MNF-')) return 'MANIFEST';
  if (code.startsWith('TKT-')) return 'TICKET';
  if (code.startsWith('CRG-') || code.startsWith('GTC-') || code.startsWith('GLY-')) {
    return 'SHIPMENT';
  }
  return 'UNKNOWN';
}

export function buildQrVerifyUrl(origin: string, code: string): string {
  const cleanOrigin = String(origin || '')
    .trim()
    .replace(/\/+$/, '');
  const cleanCode = normalizeVerificationCode(code);
  if (!cleanCode) return '';
  const path = `/verify/${encodeURIComponent(cleanCode)}`;
  return cleanOrigin ? `${cleanOrigin}${path}` : path;
}

export function maskNameForPublic(name: string | null | undefined): string {
  const clean = String(name || '').trim();
  if (!clean) return '—';
  const parts = clean.split(/\s+/).filter(Boolean);
  return parts
    .map((p) => (p.length <= 2 ? `${p[0]}*` : `${p.slice(0, 3)}${'*'.repeat(Math.min(4, p.length - 3))}`))
    .join(' ');
}

export function maskPhoneForPublic(phone: string | null | undefined): string {
  const clean = String(phone || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return `***${clean}`;
  return `***${clean.slice(-4)}`;
}

/**
 * Maps raw shipment workflow status into a 4-stage customer tracking stepper index:
 * 0 = Received, 1 = Warehouse / Processing, 2 = In Transit / Dispatched, 3 = Delivered / Collected.
 */
export function computeShipmentProgressStep(input: {
  goodsStatus?: string | null;
  status?: string | null;
  dispatched?: boolean | null;
}): 0 | 1 | 2 | 3 {
  const combined = `${input.goodsStatus || ''} ${input.status || ''}`.trim().toUpperCase();
  if (
    /\b(OUT|DELIVERED|COLLECTED|PICKED UP|RELEASED|COMPLETED|HANDED OVER)\b/.test(combined)
  ) {
    return 3;
  }
  if (
    input.dispatched ||
    /\b(DISPATCHED|IN TRANSIT|TRANSIT|DEPARTED|SHIPPED|EN ROUTE|ARRIVED|ON THE WAY|READY FOR PICKUP)\b/.test(
      combined
    )
  ) {
    return 2;
  }
  if (
    /\b(WAREHOUSE|PROCESSING|PACKED|MANIFEST|CUSTOMS|SORTING|HOLD|STORAGE|STORED|INSPECT)\b/.test(
      combined
    )
  ) {
    return 1;
  }
  return 0;
}

/**
 * Converts internal ledger codes (e.g. "OUT", "IN_WAREHOUSE", "Package in") into clear customer-facing status text.
 */
export function formatPublicStatusLabel(raw: string | null | undefined): string {
  const clean = String(raw || '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'In Progress';
  const upper = clean.toUpperCase();
  if (upper === 'OUT' || upper === 'DELIVERED') return 'Delivered';
  if (upper === 'ON WAREHOUSE' || upper === 'IN WAREHOUSE' || upper === 'WAREHOUSE') {
    return 'At Warehouse';
  }
  if (upper === 'PACKAGE IN' || upper === 'RECEIVED' || upper === 'PENDING') {
    return 'Received';
  }
  if (upper === 'DISPATCHED' || upper === 'IN TRANSIT' || upper === 'TRANSIT') return 'In Transit';
  if (upper === 'ARRIVED') return 'Arrived at Hub';
  if (upper === 'READY' || upper === 'READY FOR PICKUP') return 'Ready for Pickup';
  if (upper === 'COLLECTED' || upper === 'RELEASED') return 'Collected';
  if (upper === 'PAID') return 'Paid';
  if (upper === 'PARTIAL' || upper === 'PARTIALLY PAID') return 'Partially Paid';
  if (upper === 'UNPAID') return 'Unpaid';
  if (upper === 'CANCELLED' || upper === 'VOIDED') return 'Cancelled';
  if (upper === 'CONVERTED') return 'Converted';
  if (upper === 'ACCEPTED') return 'Accepted';
  if (upper === 'DRAFT') return 'Draft';
  if (upper === 'SENT') return 'Issued';
  return clean
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Strips internal staff notes, emails, admin mentions, and internal sheet jargon from public timeline notes.
 */
export function sanitizePublicTrackingNote(raw: string | null | undefined): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  // Hide any note containing emails, internal admin/staff tags, or ledger jargon
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(clean)) return '';
  if (
    /\b(super[_\s-]?admin|prepared\s+by|received\s+by|released\s+by|updated\s+by|created\s+by|edited\s+by|staff|user\s*id|emp-\d+|rbac|firebase|internal|debug|sql|main\s+cargo|alaab\s+diris|sheet\s*type|balance\s*override)\b/i.test(
      clean
    )
  ) {
    return '';
  }

  return clean.slice(0, 160);
}

/**
 * Normalizes a phone number into a safe wa.me support URL with optional prefilled tracking inquiry.
 */
export function buildWhatsAppSupportUrl(
  rawPhone: string | null | undefined,
  referenceCode?: string | null
): string {
  const defaultDigits = '252674222042';
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  const normalizedPhone = digits.length >= 7 ? digits : defaultDigits;
  const code = normalizeVerificationCode(referenceCode || '');
  const text = code
    ? `Asc GALEYR, waxaan rabaa macluumaad ku saabsan alaabtayda / tixraaca: ${code}`
    : 'Asc GALEYR, waxaan u baahanahay caawinaad ku saabsan xamuulka (cargo tracking).';
  return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(text)}`;
}

