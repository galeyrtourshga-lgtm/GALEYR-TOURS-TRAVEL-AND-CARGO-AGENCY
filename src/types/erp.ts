import type { DbPricingUnit, EnginePriceResult, ExpenseLedgerSummary } from '../utils/erpLogic.ts';

export type CurrencyCode = 'USD' | 'SOS' | 'KES' | 'AED' | 'ETB';
export type Lang = 'en' | 'so';

export interface PricingRuleRecord {
  id: number;
  itemCode: string;
  itemCategory: string;
  itemName: string;
  destination: string;
  pricingUnit: DbPricingUnit;
  unitRate: string;
  minCharge: string;
  handlingFee: string;
  bulkDiscountPct: string;
  handlingNotes: string;
  active: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface PricingRuleHistoryRecord {
  id: number;
  pricingRuleId: number;
  itemCode: string;
  destination: string;
  pricingUnit: DbPricingUnit;
  unitRate: string;
  minCharge: string;
  handlingFee: string;
  version: number;
  changeReason: string;
  changedBy: number | null;
  createdAt: string;
}

export interface PricingQuoteResponse {
  rule: PricingRuleRecord;
  quote: EnginePriceResult;
}

export interface ExpenseRecord {
  id: number;
  expenseNumber: string;
  branchId: number;
  branchName?: string | null;
  shipmentId: number | null;
  category: string;
  description: string;
  amount: string;
  paymentMethod: string;
  expenseDate: string;
  expenseDay: string;
  recordedByName: string;
  routeLabel: string;
  receiptRef: string;
  notes: string;
  version: number;
  createdAt: string;
}

export interface ExpensesListResponse {
  items: ExpenseRecord[];
  summary: ExpenseLedgerSummary;
}

export interface CargoTransferRecord {
  id: number;
  transferNumber: string;
  shipmentId: number;
  cargoNumber?: string | null;
  receiverName?: string | null;
  fromBranchId: number;
  fromBranchName?: string | null;
  toBranchId: number;
  toBranchName?: string | null;
  vehicleOrFlight: string;
  transferStatus: 'DISPATCHED' | 'IN_TRANSIT' | 'RECEIVED' | string;
  dispatchedBy: string;
  receivedBy: string;
  dispatchedAt: string;
  receivedAt: string | null;
  notes: string;
}

export interface BranchPerformanceRecord {
  branchId: number;
  code: string;
  name: string;
  city: string;
  region: string;
  country: string;
  phone: string;
  managerName: string;
  isMain: boolean;
  shipmentsCount: number;
  totalWeightKg: number;
  billedRevenue: number;
  collectedRevenue: number;
  balanceDue: number;
  expensesCount: number;
  expensesTotal: number;
  netContribution: number;
}

export interface PassengerTicketPaymentRecord {
  id: number;
  ticketId: number;
  paymentNumber: string;
  receiptNumber: string;
  amount: string;
  method: string;
  paidAt: string;
  remarks: string;
}

export interface PassengerTicketRecord {
  id: number;
  ticketCode: string;
  branchId: number;
  branchName?: string | null;
  registrationDate: string;
  passengerName: string;
  telephone: string;
  departureCity: string;
  destination: string;
  airline: string;
  bookingReference: string;
  flightDate: string;
  ticketPrice: string;
  amountPaid: string;
  balanceDue: string;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | string;
  remarks: string;
  recordedByName: string;
  version: number;
  createdAt: string;
  payments: PassengerTicketPaymentRecord[];
}

export interface PassengerTicketsResponse {
  items: PassengerTicketRecord[];
  summary: {
    totalTickets: number;
    totalBilled: number;
    totalPaid: number;
    totalBalanceDue: number;
    paidCount: number;
    partialCount: number;
    unpaidCount: number;
  };
}

export interface QuotationRecord {
  id: number;
  quotationNumber: string;
  branchId: number;
  branchName?: string | null;
  shipmentId: number | null;
  convertedShipmentId: number | null;
  customerName: string;
  customerPhone: string;
  originCity: string;
  destinationCity: string;
  itemDescription: string;
  packagesCount: number;
  weightKg: string;
  ratePerKg: string;
  shippingFee: string;
  handlingFee: string;
  otherCharges: string;
  discountAmount: string;
  totalAmount: string;
  validUntil: string;
  status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'CONVERTED' | 'EXPIRED' | string;
  notes: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ManifestPreviewRow {
  id: number;
  cargoNumber: string;
  sheetType: string;
  shipmentDate: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  originCity: string;
  destinationCity: string;
  itemDescription: string;
  packagesCount: number;
  totalWeight: string;
  totalAmount: string;
  amountPaid: string;
  balanceDue: string;
  paymentStatus: string;
  isFree: boolean;
  goodsStatus: string;
}

export interface CargoManifestRecord {
  id: number;
  manifestNumber: string;
  branchId: number;
  branchName?: string | null;
  originLabel: string;
  destinationFilter: string;
  routeLabel: string;
  periodStart: string;
  periodEnd: string;
  dateIssued: string;
  shipmentIds: number[];
  totalParcels: number;
  totalWeightKg: string;
  totalOutstandingBalance: string;
  preparedBy: string;
  receivedByOffice: string;
  notes: string;
  createdAt: string;
  items?: ManifestPreviewRow[];
}

