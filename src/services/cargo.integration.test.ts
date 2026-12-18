import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { db, createPool } from '../db/index.ts';
import {
  branches,
  cargoManifests,
  customers,
  invoices,
  passengerTickets,
  payments,
  quotations,
  receipts,
  shipments,
} from '../db/schema.ts';
import { ensurePhase1Seeded } from '../db/seed.ts';
import {
  bulkUpdateShipmentDate,
  createMainCargoRow,
  createRegistrationShipment,
  getDashboardAnalytics,
  publicTrackShipment,
  publicVerifyDocument,
  recordShipmentPayment,
  updateShipmentInline,
} from './cargo.service.ts';
import type { AuthContextUser } from '../middleware/auth.middleware.ts';

const mockReq = {
  headers: {},
  ip: '127.0.0.1',
} as unknown as Request;

test('PostgreSQL Cargo Operations end-to-end: Main Cargo dispatch, Registration billing, Payment/Receipt, and Public Tracking', async () => {
  await ensurePhase1Seeded();

  const [mainBranch] = await db.select().from(branches).where(eq(branches.isMain, true)).limit(1);
  assert.ok(mainBranch, 'Main branch must exist');

  const actor: AuthContextUser = {
    id: 0,
    uid: 'test-uid',
    employeeCode: 'EMP-TEST',
    fullName: 'Integration Tester',
    email: 'test@galeyrcargo.com',
    phone: '',
    roleId: 1,
    roleName: 'Super Admin',
    roleSlug: 'super_admin',
    branchId: mainBranch.id,
    branchName: mainBranch.name,
    hasAllBranches: true,
    status: 'ACTIVE',
    permissions: ['shipments.view', 'shipments.create', 'shipments.edit', 'payments.create'],
    sessionId: 0,
    tokenHash: 'test',
    mfaEnabled: false,
  };

  // Fix: audit_logs.userId FK references users(id) ON DELETE SET NULL, so pass undefined actor id -> null
  const safeActor = { ...actor, id: undefined as unknown as number };

  const suffix = Date.now().toString().slice(-6);
  const testCodeMain = `CRG-T${suffix}`;
  const testCodeReg = `GTC-T${suffix}`;
  const testCodeEmptyMain = `CRG-E${suffix}`;
  const testCodeEmptyReg = `GTC-E${suffix}`;
  const testReceiverName = `Test Receiver ${suffix}`;
  const testSenderName = `Abdi Test ${suffix}`;

  let createdMainId: number | null = null;
  let createdRegId: number | null = null;
  let createdEmptyMainId: number | null = null;
  let createdEmptyRegId: number | null = null;

  try {
    // 1. Create Main Cargo row
    const mainRow = await createMainCargoRow(
      safeActor,
      {
        cargoNumber: testCodeMain,
        shipmentDate: '2026-12-11',
        senderName: 'GAAS TRAVEL',
        originCity: 'MOGADISHU',
        receiverName: testReceiverName,
        receiverPhone: '634999888',
        itemDescription: 'Solar Inverter Test',
        weightKg: 12.5,
        balanceInput: '25$ GAAS',
        dispatched: false,
        destinationCity: 'HARGEISA',
        branchId: mainBranch.id,
      },
      mockReq
    );
    createdMainId = mainRow.id;
    assert.equal(mainRow.goodsStatus, 'Package in');
    assert.equal(mainRow.balanceDue, '25.00');
    assert.equal(mainRow.balanceNote, 'GAAS');

    // 2. Toggle Dispatch Check + Somali Call Status & Cargo Condition
    const dispatchedRow = await updateShipmentInline(
      safeActor,
      mainRow.id,
      {
        dispatched: true,
        callStatus: 'Wuu Qabtay',
        cargoCondition: 'Waa La Wareejiyay',
      },
      mockReq
    );
    assert.equal(dispatchedRow.dispatched, true);
    assert.equal(dispatchedRow.goodsStatus, 'OUT');
    assert.ok(dispatchedRow.dispatchedAt !== null);
    assert.equal(dispatchedRow.status, 'DELIVERED');

    // 3. Create Goods Shipment Registration with Partial Payment
    const regRow = await createRegistrationShipment(
      safeActor,
      {
        cargoNumber: testCodeReg,
        shipmentDate: '2026-12-11',
        senderName: testSenderName,
        senderPhone: '+252634111222',
        receiverName: 'Hodan Test',
        receiverPhone: '+254722111222',
        originCity: 'HARGEISA',
        destinationCity: 'NAIROBI',
        itemDescription: 'Laptops',
        packagesCount: 2,
        weightKg: 10,
        pricePerKg: 4.5,
        amountPaid: 20,
        paymentMethod: 'ZAAD',
        branchId: mainBranch.id,
      },
      mockReq
    );
    createdRegId = regRow.id;
    assert.equal(regRow.totalAmount, '45.00');
    assert.equal(regRow.amountPaid, '20.00');
    assert.equal(regRow.balanceDue, '25.00');
    assert.equal(regRow.paymentStatus, 'PARTIAL');

    // 4. Record remaining balance via eDahab -> marks PAID & issues Receipt
    const payRes = await recordShipmentPayment(
      safeActor,
      regRow.id,
      { amount: 25, method: 'EDAHAB', payerName: 'Hodan Test' },
      mockReq
    );
    assert.equal(payRes.shipment.balanceDue, '0.00');
    assert.equal(payRes.shipment.paymentStatus, 'PAID');
    assert.ok(payRes.receipt.receiptNumber.startsWith('RCT-'));

    // 5. Empty New Date Row creation + inline balance money write + bulk banner date update
    const emptyMain = await createMainCargoRow(
      safeActor,
      {
        cargoNumber: testCodeEmptyMain,
        shipmentDate: '2099-01-10',
        senderName: '',
        originCity: '',
        receiverName: '',
        receiverPhone: '',
        itemDescription: '',
        weightKg: 0,
        balanceInput: '',
        destinationCity: '',
        cargoCondition: '',
        branchId: mainBranch.id,
      },
      mockReq
    );
    createdEmptyMainId = emptyMain.id;
    assert.equal(emptyMain.senderName, '');
    assert.equal(emptyMain.originCity, '');
    assert.equal(emptyMain.destinationCity, '');
    assert.equal(emptyMain.balanceDue, '0.00');

    // Inline write money into balanceDue on an empty Main Cargo row -> creates linked invoice
    const updatedEmptyMain = await updateShipmentInline(
      safeActor,
      emptyMain.id,
      { balanceInput: '40' },
      mockReq
    );
    assert.equal(updatedEmptyMain.balanceDue, '40.00');
    assert.equal(updatedEmptyMain.totalAmount, '40.00');
    assert.equal(updatedEmptyMain.paymentStatus, 'UNPAID');
    const [createdMainInv] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.shipmentId, emptyMain.id));
    assert.ok(createdMainInv, 'Linked invoice should be created when balance is entered inline');
    assert.equal(createdMainInv.balanceDue, '40.00');

    // Empty ALAAB DIRIS new date row + inline money update + bulk section date edit
    const emptyReg = await createRegistrationShipment(
      safeActor,
      {
        cargoNumber: testCodeEmptyReg,
        shipmentDate: '2099-01-11',
        senderName: '',
        senderPhone: '',
        receiverName: '',
        receiverPhone: '',
        originCity: '',
        destinationCity: '',
        itemDescription: '',
        packagesCount: 1,
        weightKg: 0,
        pricePerKg: 0,
        amountPaid: 0,
        balanceInput: '',
        branchId: mainBranch.id,
      },
      mockReq
    );
    createdEmptyRegId = emptyReg.id;
    assert.equal(emptyReg.senderName, '');
    assert.equal(emptyReg.originCity, '');
    assert.equal(emptyReg.destinationCity, '');
    assert.equal(emptyReg.balanceDue, '0.00');

    const updatedEmptyReg = await updateShipmentInline(
      safeActor,
      emptyReg.id,
      { balanceInput: '$55.50' },
      mockReq
    );
    assert.equal(updatedEmptyReg.balanceDue, '55.50');
    assert.equal(updatedEmptyReg.paymentStatus, 'UNPAID');

    const bulkMainMove = await bulkUpdateShipmentDate(
      safeActor,
      { sheetType: 'MAIN_CARGO', fromDate: '2099-01-10', toDate: '2099-01-15' },
      mockReq
    );
    assert.equal(bulkMainMove.updatedCount, 1);

    const bulkRegMove = await bulkUpdateShipmentDate(
      safeActor,
      { sheetType: 'REGISTRATION', fromDate: '2099-01-11', toDate: '2099-01-16' },
      mockReq
    );
    assert.equal(bulkRegMove.updatedCount, 1);

    const [movedReg] = await db
      .select()
      .from(shipments)
      .where(eq(shipments.id, emptyReg.id));
    assert.equal(movedReg.shipmentDate, '2099-01-16');

    // 6. Public tracking & universal QR verification lookup
    const tracked = await publicTrackShipment(testCodeMain);
    assert.equal(tracked.tracking.cargoNumber, testCodeMain);
    assert.equal(tracked.tracking.goodsStatus, 'OUT');
    assert.equal(tracked.tracking.receiverPhoneMasked, '***9888');
    assert.ok(tracked.history.length >= 2);

    const verifiedShipment = await publicVerifyDocument(testCodeMain);
    assert.equal(verifiedShipment.kind, 'SHIPMENT');
    assert.equal(verifiedShipment.code, testCodeMain);
    assert.ok(verifiedShipment.route?.origin && verifiedShipment.route?.destination);
    assert.equal(verifiedShipment.progressStep, 3);
    assert.equal(/ALAAB DIRIS|MAIN CARGO/i.test(verifiedShipment.subtitle), false);
    assert.equal(
      verifiedShipment.summaryFields.some((f) => /prepared by|received by|released by|staff|admin/i.test(f.label)),
      false
    );

    const verifiedReg = await publicVerifyDocument(testCodeReg);
    assert.equal(verifiedReg.kind, 'SHIPMENT');
    assert.equal(/ALAAB DIRIS|MAIN CARGO/i.test(verifiedReg.subtitle), false);

    const verifiedReceipt = await publicVerifyDocument(payRes.receipt.receiptNumber);
    assert.equal(verifiedReceipt.kind, 'RECEIPT');
    assert.equal(verifiedReceipt.code, payRes.receipt.receiptNumber);

    const verifiedInvoice = await publicVerifyDocument(createdMainInv.invoiceNumber);
    assert.equal(verifiedInvoice.kind, 'INVOICE');
    assert.equal(verifiedInvoice.code, createdMainInv.invoiceNumber);

    const [anyQuote] = await db.select().from(quotations).limit(1);
    if (anyQuote) {
      const verifiedQuote = await publicVerifyDocument(anyQuote.quotationNumber);
      assert.equal(verifiedQuote.kind, 'QUOTATION');
    }

    const [anyManifest] = await db.select().from(cargoManifests).limit(1);
    if (anyManifest) {
      const verifiedManifest = await publicVerifyDocument(anyManifest.manifestNumber);
      assert.equal(verifiedManifest.kind, 'MANIFEST');
      assert.equal(
        verifiedManifest.summaryFields.some((f) => /prepared by|staff|admin/i.test(f.label)),
        false
      );
    }

    const [anyTicket] = await db.select().from(passengerTickets).limit(1);
    if (anyTicket) {
      const verifiedTicket = await publicVerifyDocument(anyTicket.ticketCode);
      assert.equal(verifiedTicket.kind, 'TICKET');
    }

    await assert.rejects(() => publicVerifyDocument('CRG-DOES-NOT-EXIST-999'), {
      statusCode: 404,
    });
    await assert.rejects(() => publicVerifyDocument('PREVIEW-20261217'), {
      statusCode: 404,
    });

    // 7. Dashboard analytics returns live PostgreSQL counts
    const dash = await getDashboardAnalytics(safeActor);
    assert.ok(dash.kpis.totalShipments >= 95);
    assert.ok(dash.byDestination.length > 0);
  } finally {
    // Clean up test rows cleanly
    for (const sid of [createdMainId, createdRegId, createdEmptyMainId, createdEmptyRegId]) {
      if (!sid) continue;
      const [inv] = await db.select().from(invoices).where(eq(invoices.shipmentId, sid));
      if (inv) {
        const payRows = await db.select().from(payments).where(eq(payments.invoiceId, inv.id));
        for (const p of payRows) {
          await db.delete(receipts).where(eq(receipts.paymentId, p.id));
        }
        await db.delete(payments).where(eq(payments.invoiceId, inv.id));
        await db.delete(invoices).where(eq(invoices.id, inv.id));
      }
      await db.delete(shipments).where(eq(shipments.id, sid));
    }
    await db.delete(customers).where(eq(customers.fullName, testReceiverName));
    await db.delete(customers).where(eq(customers.fullName, testSenderName));
    await db.delete(customers).where(eq(customers.fullName, testCodeEmptyMain));
  }
});

test.after(async () => {
  await createPool().end();
});
