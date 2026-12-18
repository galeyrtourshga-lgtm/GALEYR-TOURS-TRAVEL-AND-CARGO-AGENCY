import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { db, createPool } from '../db/index.ts';
import {
  branches,
  cargoManifests,
  cargoTransfers,
  expenses,
  invoices,
  passengerTickets,
  pricingRuleHistory,
  pricingRules,
  quotations,
  sheetColumns,
  shipments,
} from '../db/schema.ts';
import { ensurePhase1Seeded } from '../db/seed.ts';
import {
  calculatePricingQuote,
  convertQuotationToShipment,
  createCargoManifest,
  createCargoTransfer,
  createExpense,
  createPassengerTicket,
  createQuotation,
  getBranchPerformanceReport,
  getPricingRuleHistory,
  listExpenses,
  listPricingRules,
  previewCargoManifest,
  receiveCargoTransfer,
  recordPassengerTicketPayment,
  updatePricingRule,
} from './erpModules.service.ts';
import {
  createMainCargoRow,
  createRegistrationShipment,
  createSheetColumn,
  deleteSheetColumn,
  getShipmentDetail,
  listSheetColumns,
  updateSheetColumn,
  updateShipmentInline,
} from './cargo.service.ts';
import type { AuthContextUser } from '../middleware/auth.middleware.ts';

const mockReq = {
  headers: {},
  ip: '127.0.0.1',
} as unknown as Request;

test('PostgreSQL 7-Worksheet ERP Modules Integration Test', async () => {
  await ensurePhase1Seeded();

  const allBranches = await db.select().from(branches);
  assert.ok(allBranches.length >= 20, 'Should seed at least 20 branches including Gobolada offices');
  const mainBranch = allBranches.find((b) => b.isMain) || allBranches[0];
  const goboladaBranch =
    allBranches.find((b) => b.code === 'GAL-GLK') || allBranches.find((b) => b.id !== mainBranch.id)!;

  const safeActor = {
    id: undefined as unknown as number,
    uid: 'erp-test-uid',
    employeeCode: 'EMP-ERP',
    fullName: 'Khaliil',
    email: 'erp@galeyrcargo.com',
    phone: '',
    roleId: 1,
    roleName: 'Super Admin',
    roleSlug: 'super_admin',
    branchId: mainBranch.id,
    branchName: mainBranch.name,
    hasAllBranches: true,
    status: 'ACTIVE' as const,
    permissions: [
      'shipments.view',
      'shipments.create',
      'shipments.edit',
      'shipments.status',
      'payments.create',
      'expenses.view',
      'expenses.create',
      'expenses.approve',
      'settings.manage',
    ],
    sessionId: 0,
    tokenHash: 'test',
    mfaEnabled: false,
  } satisfies AuthContextUser;

  const suffix = Date.now().toString().slice(-5);
  let createdShipmentId: number | null = null;
  let createdExpenseId: number | null = null;
  let createdTransferId: number | null = null;
  let createdTicketId: number | null = null;
  let updatedRuleOriginalVersion: number | null = null;
  let updatedRuleOriginalRate: string | null = null;
  let updatedRuleId: number | null = null;

  try {
    // 1. Cargo Price List (40 seeded rules) + Quote + Version History
    const pricing = await listPricingRules({ activeOnly: true });
    assert.ok(pricing.items.length >= 40, 'Should seed 40 pricing rules (5 destinations x 8 categories)');

    const sampleRule = pricing.items.find(
      (r) => r.destination === 'NAIROBI' && r.pricingUnit === 'PER_KG'
    )!;
    assert.ok(sampleRule, 'Should have a NAIROBI PER_KG pricing rule');

    const quote = await calculatePricingQuote({
      ruleId: sampleRule.id,
      weightKg: 60,
      quantity: 1,
    });
    assert.equal(quote.rule.id, sampleRule.id);
    assert.ok(quote.quote.totalAmount > 0);

    // Update rule & verify pricing_rule_history entry
    updatedRuleId = sampleRule.id;
    updatedRuleOriginalVersion = sampleRule.version;
    updatedRuleOriginalRate = sampleRule.unitRate;
    const bumpedRate = Number(sampleRule.unitRate) + 1;
    const updatedRule = await updatePricingRule(
      safeActor,
      sampleRule.id,
      {
        unitRate: bumpedRate,
        changeReason: `Integration test bump ${suffix}`,
        version: sampleRule.version,
      },
      mockReq
    );
    assert.equal(Number(updatedRule.unitRate), bumpedRate);

    const history = await getPricingRuleHistory(sampleRule.id);
    assert.ok(
      history.some((h) => h.changeReason === `Integration test bump ${suffix}`),
      'Pricing rule history should record the version change'
    );

    // 2. Goods Shipment Registration linked to Pricing Rule + Extended Goods Status + Staff Sign-off
    const reg = await createRegistrationShipment(
      safeActor,
      {
        cargoNumber: `GTC-E${suffix}`,
        shipmentDate: '2026-12-16',
        senderName: `Sender ${suffix}`,
        senderPhone: '+252634111000',
        receiverName: `Receiver ${suffix}`,
        receiverPhone: '+254722111000',
        originCity: 'HARGEISA',
        destinationCity: 'NAIROBI',
        itemDescription: 'Electronics Test Batch',
        packagesCount: 2,
        weightKg: 20,
        pricePerKg: bumpedRate,
        pricingRuleId: sampleRule.id,
        amountPaid: 50,
        paymentMethod: 'ZAAD',
        branchId: mainBranch.id,
      },
      mockReq
    );
    createdShipmentId = reg.id;
    assert.equal(reg.pricingRuleId, sampleRule.id);
    assert.ok(reg.pricingSnapshot !== null);

    const updatedShip = await updateShipmentInline(
      safeActor,
      reg.id,
      {
        goodsStatus: 'Ready for Collection',
        receivedByName: 'Khaliil',
        releasedByName: 'Cabdiraxman',
      },
      mockReq
    );
    assert.equal(updatedShip.goodsStatus, 'Ready for Collection');
    assert.equal(updatedShip.receivedByName, 'Khaliil');
    assert.equal(updatedShip.releasedByName, 'Cabdiraxman');

    // 3. Day-to-Day Expense linked to Shipment + Staff Totals Summary
    const exp = await createExpense(
      safeActor,
      {
        branchId: mainBranch.id,
        shipmentId: reg.id,
        category: 'Airport Handling',
        description: `Airport dispatch handling ${suffix}`,
        amount: 35,
        paymentMethod: 'CASH',
        expenseDate: '2026-12-16',
        recordedByName: 'Khaliil',
        routeLabel: 'HARGEISA -> NAIROBI',
        notes: 'Integration test expense',
      },
      mockReq
    );
    createdExpenseId = exp.id;
    assert.ok(exp.expenseNumber.startsWith('EXP-'));

    const expList = await listExpenses(safeActor, {});
    assert.ok(expList.items.length >= 7);
    assert.ok(expList.summary.khaliilTotal >= 35);
    assert.ok(expList.summary.totalExpenses >= 35);

    const shipDetail = await getShipmentDetail(safeActor, String(reg.id));
    assert.ok(shipDetail.expenses.some((e) => e.id === exp.id));

    // 4. Gobolada Inter-Branch Transfer & Receive + Branch Performance
    const trf = await createCargoTransfer(
      safeActor,
      {
        shipmentId: reg.id,
        fromBranchId: mainBranch.id,
        toBranchId: goboladaBranch.id,
        vehicleOrFlight: 'Daallo Express',
        dispatchedBy: 'Dawlad',
        notes: `Gobolada test ${suffix}`,
      },
      mockReq
    );
    createdTransferId = trf.id;
    assert.ok(trf.transferNumber.startsWith('TRF-'));
    assert.equal(trf.transferStatus, 'DISPATCHED');

    const receivedTrf = await receiveCargoTransfer(
      safeActor,
      trf.id,
      { receivedBy: goboladaBranch.managerName || 'Branch Manager' },
      mockReq
    );
    assert.equal(receivedTrf.transferStatus, 'RECEIVED');

    const perf = await getBranchPerformanceReport(safeActor);
    assert.ok(perf.items.length >= 20);

    // 5. Passenger Ticket Registration (DIB U DIWAN GELIN) + Partial Payment -> PAID
    const ticketRes = await createPassengerTicket(
      safeActor,
      {
        branchId: mainBranch.id,
        registrationDate: '2026-12-16',
        passengerName: `Passenger ${suffix}`,
        telephone: '+252634888999',
        departureCity: 'HARGEISA',
        destination: 'DUBAI',
        airline: 'FlyDubai',
        bookingReference: `FZ-${suffix}`,
        flightDate: '2026-12-22',
        ticketPrice: 420,
        amountPaid: 200,
        paymentMethod: 'ZAAD',
        recordedByName: 'Dawlad',
      },
      mockReq
    );
    createdTicketId = ticketRes.ticket.id;
    assert.ok(ticketRes.ticket.ticketCode.startsWith('TKT-'));
    assert.equal(ticketRes.ticket.paymentStatus, 'PARTIAL');
    assert.equal(ticketRes.ticket.balanceDue, '220.00');

    const payRes = await recordPassengerTicketPayment(
      safeActor,
      ticketRes.ticket.id,
      {
        amount: 220,
        method: 'EDAHAB',
        remarks: 'Final balance settled',
      },
      mockReq
    );
    assert.equal(payRes.ticket.paymentStatus, 'PAID');
    assert.equal(payRes.ticket.balanceDue, '0.00');
    assert.ok(payRes.payment.paymentNumber.startsWith('PAY-'));
    assert.ok(payRes.payment.receiptNumber.startsWith('RCT-'));
  } finally {
    if (createdTransferId) {
      await db.delete(cargoTransfers).where(eq(cargoTransfers.id, createdTransferId));
    }
    if (createdExpenseId) {
      await db.delete(expenses).where(eq(expenses.id, createdExpenseId));
    }
    if (createdTicketId) {
      await db.delete(passengerTickets).where(eq(passengerTickets.id, createdTicketId));
    }
    if (createdShipmentId) {
      await db.delete(invoices).where(eq(invoices.shipmentId, createdShipmentId));
      await db.delete(shipments).where(eq(shipments.id, createdShipmentId));
    }
    if (updatedRuleId && updatedRuleOriginalRate !== null && updatedRuleOriginalVersion !== null) {
      await db
        .update(pricingRules)
        .set({
          unitRate: updatedRuleOriginalRate,
          version: updatedRuleOriginalVersion,
        })
        .where(eq(pricingRules.id, updatedRuleId));
      await db
        .delete(pricingRuleHistory)
        .where(eq(pricingRuleHistory.changeReason, `Integration test bump ${suffix}`));
    }
  }
});

test('Main Cargo custom columns, custom date, custom fields, and Dispatch Check timestamp + Goods Status sync', async () => {
  await ensurePhase1Seeded();
  const allBranches = await db.select().from(branches);
  const mainBranch = allBranches.find((b) => b.isMain) || allBranches[0];
  const safeActor = {
    id: undefined as unknown as number,
    uid: 'erp-test-uid',
    employeeCode: 'EMP-ERP',
    fullName: 'Khaliil',
    email: 'erp@galeyrcargo.com',
    phone: '',
    roleId: 1,
    roleName: 'Super Admin',
    roleSlug: 'super_admin',
    branchId: mainBranch.id,
    branchName: mainBranch.name,
    hasAllBranches: true,
    status: 'ACTIVE' as const,
    permissions: ['shipments.view', 'shipments.create', 'shipments.edit', 'shipments.status'],
    sessionId: 0,
    tokenHash: 'test',
    mfaEnabled: false,
  } satisfies AuthContextUser;

  const suffix = Date.now().toString().slice(-6);
  let colId: number | null = null;
  let shipId: number | null = null;

  try {
    const col = await createSheetColumn(
      safeActor,
      { sheetType: 'MAIN_CARGO', label: `Flight ${suffix}`, dataType: 'TEXT' },
      mockReq
    );
    colId = col.id;
    const cols = await listSheetColumns('MAIN_CARGO');
    assert.ok(cols.items.some((c) => c.id === col.id && c.columnKey === col.columnKey));

    const renamed = await updateSheetColumn(
      safeActor,
      col.id,
      { label: `Flight Ref ${suffix}` },
      mockReq
    );
    assert.equal(renamed.label, `Flight Ref ${suffix}`);

    const created = await createMainCargoRow(
      safeActor,
      {
        cargoNumber: `CRG-T${suffix}`,
        shipmentDate: '2026-12-25',
        senderName: 'GAAS TRAVEL',
        originCity: 'MOGADISHU',
        receiverName: 'Test Receiver',
        receiverPhone: '634123456',
        destinationCity: 'HARGEISA',
        customFields: { [col.columnKey]: 'ET-372' },
        branchId: mainBranch.id,
      },
      mockReq
    );
    shipId = created.id;
    assert.equal(created.shipmentDate, '2026-12-25');
    assert.equal(created.customFields?.[col.columnKey], 'ET-372');
    assert.equal(created.goodsStatus, 'Package in');
    assert.equal(created.dispatched, false);
    assert.equal(created.dispatchedAt, null);

    // Check DISPATCH CHECK -> goodsStatus becomes 'OUT' and dispatchedAt is set automatically
    const dispatched1 = await updateShipmentInline(
      safeActor,
      created.id,
      { dispatched: true },
      mockReq
    );
    assert.equal(dispatched1.dispatched, true);
    assert.equal(dispatched1.goodsStatus, 'OUT');
    assert.ok(dispatched1.dispatchedAt instanceof Date);

    // Uncheck DISPATCH CHECK -> goodsStatus reverts to 'Package in' and dispatchedAt clears
    const unchecked = await updateShipmentInline(
      safeActor,
      created.id,
      { dispatched: false },
      mockReq
    );
    assert.equal(unchecked.dispatched, false);
    assert.equal(unchecked.goodsStatus, 'Package in');
    assert.equal(unchecked.dispatchedAt, null);

    // Re-check DISPATCH CHECK + update custom field & new date
    await new Promise((r) => setTimeout(r, 15));
    const dispatched2 = await updateShipmentInline(
      safeActor,
      created.id,
      {
        dispatched: true,
        shipmentDate: '2026-12-26',
        customFields: { [col.columnKey]: 'FZ-602' },
      },
      mockReq
    );
    assert.equal(dispatched2.dispatched, true);
    assert.equal(dispatched2.goodsStatus, 'OUT');
    assert.equal(dispatched2.shipmentDate, '2026-12-26');
    assert.equal(dispatched2.customFields?.[col.columnKey], 'FZ-602');
    assert.ok(dispatched2.dispatchedAt instanceof Date);

    await deleteSheetColumn(safeActor, col.id, mockReq);
    const colsAfterDelete = await listSheetColumns('MAIN_CARGO');
    assert.equal(
      colsAfterDelete.items.some((c) => c.id === col.id),
      false
    );
  } finally {
    if (shipId) {
      await db.delete(invoices).where(eq(invoices.shipmentId, shipId));
      await db.delete(shipments).where(eq(shipments.id, shipId));
    }
    if (colId) {
      await db.delete(sheetColumns).where(eq(sheetColumns.id, colId));
    }
  }
});

test('Quotations convert to ALAAB DIRIS and Daily Cargo Manifest strictly excludes MAIN_CARGO', async () => {
  await ensurePhase1Seeded();
  const allBranches = await db.select().from(branches);
  const mainBranch = allBranches.find((b) => b.isMain) || allBranches[0];
  const safeActor = {
    id: undefined as unknown as number,
    uid: 'erp-test-uid',
    employeeCode: 'EMP-ERP',
    fullName: 'Khaliil',
    email: 'erp@galeyrcargo.com',
    phone: '',
    roleId: 1,
    roleName: 'Super Admin',
    roleSlug: 'super_admin',
    branchId: mainBranch.id,
    branchName: mainBranch.name,
    hasAllBranches: true,
    status: 'ACTIVE' as const,
    permissions: ['shipments.view', 'shipments.create', 'shipments.edit', 'shipments.delete'],
    sessionId: 0,
    tokenHash: 'test',
    mfaEnabled: false,
  } satisfies AuthContextUser;

  const suffix = Date.now().toString().slice(-6);
  let mainCargoId: number | null = null;
  let quotationId: number | null = null;
  let convertedRegId: number | null = null;
  let manifestId: number | null = null;

  try {
    // 1. Create a MAIN_CARGO row on 2026-12-27 (must NEVER appear in manifest)
    const mainRow = await createMainCargoRow(
      safeActor,
      {
        cargoNumber: `CRG-M${suffix}`,
        shipmentDate: '2026-12-27',
        senderName: 'GAAS TRAVEL',
        originCity: 'MOGADISHU',
        receiverName: `MainExclude ${suffix}`,
        receiverPhone: '634999111',
        destinationCity: 'HARGEISA',
        weightKg: 5,
        branchId: mainBranch.id,
      },
      mockReq
    );
    mainCargoId = mainRow.id;

    // 2. Create Quotation -> Convert to ALAAB DIRIS (GTC-...) on 2026-12-27
    const quote = await createQuotation(
      safeActor,
      {
        branchId: mainBranch.id,
        customerName: `QuoteCust ${suffix}`,
        customerPhone: '615000999',
        originCity: 'HARGEISA',
        destinationCity: 'MGQ',
        itemDescription: 'BAC ELECTRONICS',
        packagesCount: 2,
        weightKg: 8.5,
        ratePerKg: 4,
        handlingFee: 2,
        validUntil: '2026-12-31',
      },
      mockReq
    );
    quotationId = quote.id;
    assert.ok(quote.quotationNumber.startsWith('QTN-'));
    assert.equal(quote.totalAmount, '36.00');

    const converted = await convertQuotationToShipment(
      safeActor,
      quote.id,
      { shipmentDate: '2026-12-27' },
      mockReq
    );
    convertedRegId = converted.shipment.id;
    assert.equal(converted.quotation.status, 'CONVERTED');
    assert.equal(converted.shipment.sheetType, 'REGISTRATION');
    assert.ok(converted.shipment.cargoNumber.startsWith('GTC-'));

    // 3. Preview Daily Manifest for 2026-12-27 -> contains converted GTC- row, strictly excludes CRG- row
    const preview = await previewCargoManifest(safeActor, {
      dateFrom: '2026-12-27',
      dateTo: '2026-12-27',
    });
    assert.ok(preview.items.some((i) => i.id === convertedRegId));
    assert.equal(preview.items.some((i) => i.id === mainCargoId), false);
    assert.ok(preview.items.every((i) => i.sheetType === 'REGISTRATION'));

    // 4. Reject creating a manifest with MAIN_CARGO shipment ID
    await assert.rejects(
      () =>
        createCargoManifest(
          safeActor,
          {
            branchId: mainBranch.id,
            shipmentIds: [mainRow.id],
            periodStart: '2026-12-27',
            periodEnd: '2026-12-27',
          },
          mockReq
        ),
      /ALAAB DIRIS/
    );

    // 5. Create Daily Manifest with REGISTRATION shipment ID
    const manifest = await createCargoManifest(
      safeActor,
      {
        branchId: mainBranch.id,
        shipmentIds: [converted.shipment.id],
        originLabel: 'Hargeisa (HGA)',
        destinationFilter: 'MGQ',
        periodStart: '2026-12-27',
        periodEnd: '2026-12-27',
      },
      mockReq
    );
    manifestId = manifest.id;
    assert.ok(manifest.manifestNumber.startsWith('MNF-'));
    assert.equal(manifest.totalParcels, 1);
    assert.equal(Number(manifest.totalWeightKg), 8.5);
  } finally {
    if (manifestId) {
      await db.delete(cargoManifests).where(eq(cargoManifests.id, manifestId));
    }
    if (quotationId) {
      await db.delete(quotations).where(eq(quotations.id, quotationId));
    }
    if (convertedRegId) {
      await db.delete(invoices).where(eq(invoices.shipmentId, convertedRegId));
      await db.delete(shipments).where(eq(shipments.id, convertedRegId));
    }
    if (mainCargoId) {
      await db.delete(invoices).where(eq(invoices.shipmentId, mainCargoId));
      await db.delete(shipments).where(eq(shipments.id, mainCargoId));
    }
  }
});

test.after(async () => {
  await createPool().end();
});

