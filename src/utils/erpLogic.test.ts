import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCargoPrice,
  calculateEnginePrice,
  computeExpenseLedgerSummary,
  derivePaymentSummary,
  validateStatusTransition,
  normalizeWeightKg,
  normalizeExcelDate,
  computeNetOperatingIncome,
  computeInlineShipmentBilling,
  CALL_STATUS_OPTIONS,
  CARGO_CONDITION_OPTIONS,
  buildSheetColumnKey,
  formatDispatchTimestamp,
  getNextExcelRowKey,
  numberToUsdWords,
  formatBannerDateDMY,
  formatManifestDateDDMMMYYYY,
  formatManifestPeriod,
  formatManifestBalanceBadge,
  computeManifestSummary,
  buildQrVerifyUrl,
  classifyVerificationCode,
  maskNameForPublic,
  maskPhoneForPublic,
  computeShipmentProgressStep,
  formatPublicStatusLabel,
  sanitizePublicTrackingNote,
  buildWhatsAppSupportUrl,
} from './erpLogic';

test('calculateCargoPrice calculates weight-based rate, handling fee, and minimum floor', () => {
  const rule = {
    item_category: 'Electronics',
    item_name: 'Laptop / Devices',
    destination: 'Nairobi',
    pricing_unit: 'per_kg' as const,
    rate_per_kg: 8,
    rate_per_piece: 0,
    min_charge: 20,
    handling_charge: 5,
    vip_discount_pct: 0,
  };

  // Below minimum charge: 2 kg * $8 = $16 -> floor $20 + $5 handling = $25
  const small = calculateCargoPrice({ rule, weightKg: 2, quantity: 1 });
  assert.equal(small.baseCharge, 20);
  assert.equal(small.minChargeApplied, true);
  assert.equal(small.totalPrice, 25);

  // Above minimum charge: 15 kg * $8 = $120 + $5 handling + $10 extra = $135
  const standard = calculateCargoPrice({ rule, weightKg: 15, quantity: 1, additionalCharges: 10 });
  assert.equal(standard.baseCharge, 120);
  assert.equal(standard.minChargeApplied, false);
  assert.equal(standard.totalPrice, 135);

  // VIP 10% discount on baseCharge ($120 -> $12 discount)
  const vip = calculateCargoPrice({ rule, weightKg: 15, quantity: 1, customerDiscountPct: 10 });
  assert.equal(vip.discountAmount, 12);
  assert.equal(vip.totalPrice, 113);
});

test('calculateCargoPrice handles per-piece pricing accurately', () => {
  const rule = {
    item_category: 'Documents',
    item_name: 'Sealed Envelope',
    destination: 'Mogadishu',
    pricing_unit: 'per_piece' as const,
    rate_per_kg: 0,
    rate_per_piece: 15,
    min_charge: 15,
    handling_charge: 2,
    vip_discount_pct: 0,
  };

  const result = calculateCargoPrice({ rule, weightKg: 0.4, quantity: 3 });
  assert.equal(result.baseCharge, 45);
  assert.equal(result.totalPrice, 47);
});

test('derivePaymentSummary computes Paid, Partial, Unpaid, and balanceDue', () => {
  assert.deepEqual(derivePaymentSummary(150, 0), {
    totalAmount: 150,
    amountPaid: 0,
    balanceDue: 150,
    paymentStatus: 'Unpaid',
  });
  assert.deepEqual(derivePaymentSummary(150, 60), {
    totalAmount: 150,
    amountPaid: 60,
    balanceDue: 90,
    paymentStatus: 'Partial',
  });
  assert.deepEqual(derivePaymentSummary(150, 150), {
    totalAmount: 150,
    amountPaid: 150,
    balanceDue: 0,
    paymentStatus: 'Paid',
  });
});

test('validateStatusTransition prevents double dispatch and unauthorized post-delivery edits', () => {
  const doubleDispatch = validateStatusTransition('OUT', 'OUT', false);
  assert.equal(doubleDispatch.allowed, false);

  const postDelivery = validateStatusTransition('Delivered', 'OUT', false);
  assert.equal(postDelivery.allowed, false);

  const authorizedReversal = validateStatusTransition('Delivered', 'Returned', true);
  assert.equal(authorizedReversal.allowed, true);

  const normalAdvance = validateStatusTransition('Package In', 'OUT', false);
  assert.equal(normalAdvance.allowed, true);
  assert.equal(normalAdvance.stageNumber, 4);
});

test('normalizeWeightKg and normalizeExcelDate handle inconsistent spreadsheet values', () => {
  assert.equal(normalizeWeightKg('14.5 kg'), 14.5);
  assert.equal(normalizeWeightKg('22,5KG'), 22.5);
  assert.equal(normalizeWeightKg('invalid'), null);

  assert.equal(normalizeExcelDate('2026-11-05'), '2026-11-05');
  assert.equal(normalizeExcelDate('15/11/2026'), '2026-11-15');
  assert.equal(normalizeExcelDate(46331), '2026-11-05');
});

test('computeNetOperatingIncome separates revenue from expenses and cash flow', () => {
  const pnl = computeNetOperatingIncome({
    cargoBilledRevenue: 5000,
    ticketBilledRevenue: 3000,
    collectedIncome: 6500,
    paidExpenses: 2000,
    totalExpenses: 2400,
  });
  assert.equal(pnl.grossBilledRevenue, 8000);
  assert.equal(pnl.netOperatingIncomeAccrual, 5600);
  assert.equal(pnl.netCashFlow, 4500);
});

test('computeInlineShipmentBilling matches Goods Shipment Registration sheet math and Somali lists', () => {
  const gtc2001 = computeInlineShipmentBilling({ weightKg: 32.5, pricePerKg: 4.5, amountPaid: 146.25 });
  assert.equal(gtc2001.totalAmount, 146.25);
  assert.equal(gtc2001.balanceDue, 0);
  assert.equal(gtc2001.paymentStatus, 'Paid');

  const gtc2002 = computeInlineShipmentBilling({ weightKg: 65, pricePerKg: 3.0, amountPaid: 100 });
  assert.equal(gtc2002.totalAmount, 195);
  assert.equal(gtc2002.balanceDue, 95);
  assert.equal(gtc2002.paymentStatus, 'Partial');

  assert.ok(CALL_STATUS_OPTIONS.includes('Wuu Qabtay'));
  assert.ok(CARGO_CONDITION_OPTIONS.includes('Waa La Wareejiyay'));
});

test('calculateEnginePrice handles PER_KG, FLAT_ENVELOPE, FLAT_PARCEL, minCharge, handlingFee, and bulkDiscountPct', () => {
  const perKgRule = {
    pricingUnit: 'PER_KG' as const,
    unitRate: 5,
    minCharge: 20,
    handlingFee: 5,
    bulkDiscountPct: 10,
  };

  // Below min charge: 2 * $5 = $10 -> minCharge $20 + $5 handling = $25
  const small = calculateEnginePrice({ rule: perKgRule, weightKg: 2, quantity: 1 });
  assert.equal(small.minChargeApplied, true);
  assert.equal(small.baseCharge, 20);
  assert.equal(small.totalAmount, 25);

  // Bulk >= 50kg automatically applies 10% bulk discount: 60 * $5 = $300 - $30 + $5 handling = $275
  const bulk = calculateEnginePrice({ rule: perKgRule, weightKg: 60, quantity: 1 });
  assert.equal(bulk.minChargeApplied, false);
  assert.equal(bulk.discountPct, 10);
  assert.equal(bulk.discountAmount, 30);
  assert.equal(bulk.totalAmount, 275);

  // Flat envelope
  const envRule = {
    pricingUnit: 'FLAT_ENVELOPE' as const,
    unitRate: 15,
    minCharge: 15,
    handlingFee: 0,
    bulkDiscountPct: 0,
  };
  const env = calculateEnginePrice({ rule: envRule, weightKg: 0.3, quantity: 2, manualAdjustment: 2 });
  assert.equal(env.baseCharge, 30);
  assert.equal(env.totalAmount, 32);
});

test('computeExpenseLedgerSummary aggregates Khaliil, Dawlad, Cabdiraxman, daily, monthly, and yearly totals', () => {
  const summary = computeExpenseLedgerSummary([
    { amount: '85.00', recordedByName: 'Khaliil', category: 'Airport', expenseDate: '2026-12-10T09:00:00Z', branchName: 'Hargeisa Head Office' },
    { amount: '64.50', recordedByName: 'Dawlad', category: 'Fuel', expenseDate: '2026-12-10T11:00:00Z', branchName: 'Nairobi Eastleigh Hub' },
    { amount: '42.00', recordedByName: 'Cabdiraxman', category: 'Supplies', expenseDate: '2026-12-12T10:00:00Z', branchName: 'Mogadishu Hub' },
    { amount: '15.50', recordedByName: 'Khaliil', category: 'Utilities', expenseDate: '2026-11-28T10:00:00Z', branchName: 'Hargeisa Head Office' },
  ]);

  assert.equal(summary.totalRecords, 4);
  assert.equal(summary.totalExpenses, 207);
  assert.equal(summary.khaliilTotal, 100.5);
  assert.equal(summary.dawladTotal, 64.5);
  assert.equal(summary.cabdiraxmanTotal, 42);
  assert.equal(summary.dailySubtotals.find((d) => d.date === '2026-12-10')?.total, 149.5);
  assert.equal(summary.monthlySubtotals.find((m) => m.month === '2026-12')?.total, 191.5);
  assert.equal(summary.yearlySubtotals.find((y) => y.year === '2026')?.total, 207);
});

test('Excel helper functions generate unique column keys, format dispatch time, and jump rows on Enter', () => {
  assert.equal(buildSheetColumnKey('Flight No!'), 'flight_no');
  assert.equal(buildSheetColumnKey('Flight No!', ['flight_no']), 'flight_no_2');
  assert.equal(buildSheetColumnKey('Flight No!', ['flight_no', 'flight_no_2']), 'flight_no_3');

  assert.equal(formatDispatchTimestamp(null), '-');
  const formatted = formatDispatchTimestamp(new Date(2026, 11, 16, 10, 5, 9));
  assert.equal(formatted, '2026-12-16 10:05:09');

  const rowKeys = ['new', '101', '102', '103'];
  assert.equal(getNextExcelRowKey({ rowKeys, currentRowKey: 'new', direction: 'down' }), '101');
  assert.equal(getNextExcelRowKey({ rowKeys, currentRowKey: '101', direction: 'down' }), '102');
  assert.equal(getNextExcelRowKey({ rowKeys, currentRowKey: '103', direction: 'down' }), 'new');
  assert.equal(getNextExcelRowKey({ rowKeys, currentRowKey: '102', direction: 'up' }), '101');
  assert.equal(getNextExcelRowKey({ rowKeys, currentRowKey: 'new', direction: 'up' }), '103');
});

test('numberToUsdWords, red date banner formatting, and manifest summary helpers work accurately', () => {
  assert.equal(numberToUsdWords(58.8), 'Fifty Eight US Dollars and Eighty Cents Only');
  assert.equal(numberToUsdWords(250), 'Two Hundred Fifty US Dollars Only');
  assert.equal(numberToUsdWords(1.01), 'One US Dollar and One Cent Only');

  assert.equal(formatBannerDateDMY('2026-12-14'), '14/12/2026');
  assert.equal(formatManifestDateDDMMMYYYY('2026-12-14'), '14-Dec-2026');
  assert.equal(formatManifestPeriod('2026-12-12', '2026-12-13'), '12 – 13 Dec 2026');
  assert.equal(formatManifestPeriod('2026-12-14', '2026-12-14'), '14 Dec 2026');

  assert.deepEqual(
    formatManifestBalanceBadge({ totalWeight: 2, balanceDue: 0, amountPaid: 20, totalAmount: 20, isFree: false }),
    { label: 'PAID', tone: 'paid' }
  );
  assert.deepEqual(
    formatManifestBalanceBadge({ totalWeight: 0, balanceDue: 0, amountPaid: 0, totalAmount: 0, isFree: true }),
    { label: 'PAID (FREE)', tone: 'free' }
  );
  assert.deepEqual(
    formatManifestBalanceBadge({ totalWeight: 2.2, balanceDue: 4, amountPaid: 5, totalAmount: 9, isFree: false }),
    { label: 'BALANCE 4$', tone: 'balance' }
  );
  assert.deepEqual(
    formatManifestBalanceBadge({ totalWeight: 1, balanceDue: 10, amountPaid: 0, totalAmount: 10, isFree: false }),
    { label: 'UN-PAID ($10)', tone: 'unpaid' }
  );

  const summary = computeManifestSummary([
    { totalWeight: '9.8', balanceDue: '0', amountPaid: '40', totalAmount: '40' },
    { totalWeight: '3.2', balanceDue: '8', amountPaid: '12', totalAmount: '20' },
  ]);
  assert.deepEqual(summary, {
    totalParcels: 2,
    totalWeightKg: 13,
    totalOutstandingBalance: 8,
  });
});

import { parseBalanceCell } from './cargoSheetParser';

test('parseBalanceCell parses direct money amounts, currency signs, partner notes, FREE, PAID, and empty strings', () => {
  assert.deepEqual(parseBalanceCell(''), { amount: 0, isFree: false, note: '' });
  assert.deepEqual(parseBalanceCell('FREE'), { amount: 0, isFree: true, note: 'FREE' });
  assert.deepEqual(parseBalanceCell('PAID'), { amount: 0, isFree: false, note: '' });
  assert.deepEqual(parseBalanceCell('25'), { amount: 25, isFree: false, note: '' });
  assert.deepEqual(parseBalanceCell('$32.50'), { amount: 32.5, isFree: false, note: '' });
  assert.deepEqual(parseBalanceCell('15$ GAAS'), { amount: 15, isFree: false, note: 'GAAS' });
});

import { generateVerifyQrDataUrl } from './qrHelper';

test('QR helpers build live /verify/:code URLs, classify document prefixes, mask PII, and render PNG data URLs', async () => {
  assert.equal(buildQrVerifyUrl('https://galeyr.example.com/', 'crg-1001'), 'https://galeyr.example.com/verify/CRG-1001');
  assert.equal(buildQrVerifyUrl('', 'INV-2026-0001'), '/verify/INV-2026-0001');

  assert.equal(classifyVerificationCode('CRG-1001'), 'SHIPMENT');
  assert.equal(classifyVerificationCode('GTC-2001'), 'SHIPMENT');
  assert.equal(classifyVerificationCode('INV-2026-000001'), 'INVOICE');
  assert.equal(classifyVerificationCode('RCT-2026-000001'), 'RECEIPT');
  assert.equal(classifyVerificationCode('QTN-2026-000001'), 'QUOTATION');
  assert.equal(classifyVerificationCode('MNF-2026-000001'), 'MANIFEST');
  assert.equal(classifyVerificationCode('TKT-2026-000001'), 'TICKET');
  assert.equal(classifyVerificationCode('PREVIEW-20261214'), 'PREVIEW_MANIFEST');

  assert.equal(maskPhoneForPublic('+252634100266'), '***0266');
  assert.equal(maskNameForPublic('Ahmed Ali'), 'Ahm** Ali');

  const qr = await generateVerifyQrDataUrl('CRG-1001', 140);
  assert.ok(qr.dataUrl.startsWith('data:image/png;base64,'));
  assert.equal(qr.verifyUrl, '/verify/CRG-1001');
});

test('public tracking helpers compute stepper stage, format statuses, strip internal notes, and build WhatsApp URLs', () => {
  assert.equal(computeShipmentProgressStep({ goodsStatus: 'PENDING', dispatched: false }), 0);
  assert.equal(computeShipmentProgressStep({ goodsStatus: 'ON WAREHOUSE', dispatched: false }), 1);
  assert.equal(computeShipmentProgressStep({ goodsStatus: 'PENDING', dispatched: true }), 2);
  assert.equal(computeShipmentProgressStep({ goodsStatus: 'In Transit', dispatched: false }), 2);
  assert.equal(computeShipmentProgressStep({ goodsStatus: 'OUT', dispatched: false }), 3);
  assert.equal(computeShipmentProgressStep({ status: 'DELIVERED', dispatched: false }), 3);

  assert.equal(formatPublicStatusLabel('OUT'), 'Delivered');
  assert.equal(formatPublicStatusLabel('ON WAREHOUSE'), 'At Warehouse');
  assert.equal(formatPublicStatusLabel('IN_WAREHOUSE'), 'At Warehouse');
  assert.equal(formatPublicStatusLabel('Package in'), 'Received');
  assert.equal(formatPublicStatusLabel('IN TRANSIT'), 'In Transit');
  assert.equal(formatPublicStatusLabel('PENDING'), 'Received');
  assert.equal(formatPublicStatusLabel('PARTIALLY_PAID'), 'Partially Paid');

  assert.equal(sanitizePublicTrackingNote('Arrived at Hargeisa hub'), 'Arrived at Hargeisa hub');
  assert.equal(sanitizePublicTrackingNote('Prepared by khaliildaahir94@gmail.com'), '');
  assert.equal(sanitizePublicTrackingNote('Updated by super_admin EMP-0001'), '');
  assert.equal(sanitizePublicTrackingNote('Moved in MAIN CARGO ledger'), '');
  assert.equal(sanitizePublicTrackingNote('Logged in ALAAB DIRIS'), '');

  const waDefault = buildWhatsAppSupportUrl('', 'crg-1001');
  assert.ok(waDefault.startsWith('https://wa.me/252674222042?text='));
  assert.ok(decodeURIComponent(waDefault).includes('CRG-1001'));

  const waCustom = buildWhatsAppSupportUrl('+252 67 422 2042', '');
  assert.ok(waCustom.startsWith('https://wa.me/252674222042?text='));
});

