import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { db } from '../db/index.ts';
import {
  branches,
  cargoManifests,
  companySettings,
  customers,
  documentSettings,
  expenses,
  invoices,
  passengerTicketPayments,
  passengerTickets,
  payments,
  pricingRules,
  quotations,
  receipts,
  sheetColumns,
  shipments,
  shipmentStatusHistory,
} from '../db/schema.ts';
import type { AuthContextUser } from '../middleware/auth.middleware.ts';
import { writeAuditLog } from './audit.service.ts';
import { generateNextNumber } from './numbering.service.ts';
import { AppError } from './phase1.service.ts';
import { resolveBranchScope } from '../utils/phase1Logic.ts';
import {
  buildSheetColumnKey,
  classifyVerificationCode,
  computeInlineShipmentBilling,
  computeShipmentProgressStep,
  formatPublicStatusLabel,
  maskNameForPublic,
  maskPhoneForPublic,
  normalizeVerificationCode,
  roundMoney,
  sanitizePublicTrackingNote,
} from '../utils/erpLogic.ts';
import {
  mapOperationalStatusToEnum,
  parseBalanceCell,
  parseMainCargoCsv,
} from '../utils/cargoSheetParser.ts';

function sanitizeCustomFields(input?: Record<string, string>): Record<string, string> {
  if (!input || typeof input !== 'object') return {};
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    const key = String(k || '').trim().slice(0, 60);
    if (!key) continue;
    cleaned[key] = String(v ?? '').slice(0, 500);
  }
  return cleaned;
}

function sanitizeCargoDbError(context: string, err: unknown): never {
  console.error(`${context}:`, err);
  if (err instanceof AppError) throw err;
  const pgCode = (err as { code?: string } | undefined)?.code;
  if (pgCode === '23505') {
    throw new AppError(409, 'A shipment with that Tracking ID already exists.');
  }
  if (pgCode === '23503') {
    throw new AppError(400, 'Referenced customer or branch does not exist.');
  }
  throw new AppError(500, 'Database operation failed.');
}

async function findOrCreateCustomerTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    fullName: string;
    phone: string;
    city: string;
    branchId: number;
  }
): Promise<number> {
  const cleanName = (params.fullName || 'Walk-in Customer').trim();
  const cleanPhone = (params.phone || '').trim();

  if (cleanPhone) {
    const [existingByPhone] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.phone, cleanPhone), isNull(customers.deletedAt)))
      .limit(1);
    if (existingByPhone) return existingByPhone.id;
  }

  const [existingByName] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(ilike(customers.fullName, cleanName), isNull(customers.deletedAt)))
    .limit(1);
  if (existingByName) return existingByName.id;

  const custNum = await generateNextNumber(tx, 'CUSTOMER');
  const [created] = await tx
    .insert(customers)
    .values({
      customerNumber: custNum.formatted,
      fullName: cleanName,
      phone: cleanPhone || '+252 63 0000000',
      city: params.city || 'Hargeisa',
      branchId: params.branchId,
    })
    .returning({ id: customers.id });

  return created.id;
}

export async function listShipments(
  actor: AuthContextUser,
  query: {
    sheetType?: string;
    search?: string;
    goodsStatus?: string;
    paymentStatus?: string;
    callStatus?: string;
    cargoCondition?: string;
    originCity?: string;
    destinationCity?: string;
    dateFrom?: string;
    dateTo?: string;
    branchId?: string;
    page?: number;
    pageSize?: number;
  }
) {
  try {
    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize || 100));
    const offset = (page - 1) * pageSize;

    const scope = resolveBranchScope(actor, query.branchId);
    if (!scope.allowed) {
      throw new AppError(403, 'Access denied for requested branch.');
    }

    const conditions = [isNull(shipments.deletedAt)];
    if (scope.scopedBranchId !== null) {
      conditions.push(
        or(
          eq(shipments.branchId, scope.scopedBranchId),
          eq(shipments.destinationBranchId, scope.scopedBranchId)
        )!
      );
    }

    if (query.sheetType && query.sheetType !== 'ALL') {
      conditions.push(eq(shipments.sheetType, query.sheetType));
    }
    if (query.goodsStatus && query.goodsStatus !== 'ALL') {
      conditions.push(eq(shipments.goodsStatus, query.goodsStatus));
    }
    if (query.paymentStatus && query.paymentStatus !== 'ALL') {
      conditions.push(eq(shipments.paymentStatus, query.paymentStatus));
    }
    if (query.callStatus && query.callStatus !== 'ALL') {
      conditions.push(eq(shipments.callStatus, query.callStatus));
    }
    if (query.cargoCondition && query.cargoCondition !== 'ALL') {
      conditions.push(eq(shipments.cargoCondition, query.cargoCondition));
    }
    if (query.originCity && query.originCity !== 'ALL') {
      conditions.push(ilike(shipments.originCity, query.originCity.trim()));
    }
    if (query.destinationCity && query.destinationCity !== 'ALL') {
      conditions.push(ilike(shipments.destinationCity, query.destinationCity.trim()));
    }
    if (query.dateFrom) {
      conditions.push(sql`${shipments.shipmentDate} >= ${query.dateFrom}`);
    }
    if (query.dateTo) {
      conditions.push(sql`${shipments.shipmentDate} <= ${query.dateTo}`);
    }
    if (query.search?.trim()) {
      const p = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(shipments.cargoNumber, p),
          ilike(shipments.senderName, p),
          ilike(shipments.senderPhone, p),
          ilike(shipments.receiverName, p),
          ilike(shipments.receiverPhone, p),
          ilike(shipments.itemDescription, p),
          ilike(shipments.originCity, p),
          ilike(shipments.destinationCity, p),
          sql`COALESCE(${shipments.customFields}::text, '') ILIKE ${p}`
        )!
      );
    }

    const whereClause = and(...conditions);

    const [agg] = await db
      .select({
        totalCount: sql<number>`count(*)::int`,
        packageInCount: sql<number>`count(*) FILTER (WHERE ${shipments.goodsStatus} = 'Package in')::int`,
        outCount: sql<number>`count(*) FILTER (WHERE ${shipments.goodsStatus} = 'OUT')::int`,
        totalWeightKg: sql<string>`COALESCE(sum(${shipments.totalWeight}), 0)::text`,
        totalBilled: sql<string>`COALESCE(sum(${shipments.totalAmount}), 0)::text`,
        totalPaid: sql<string>`COALESCE(sum(${shipments.amountPaid}), 0)::text`,
        totalBalanceDue: sql<string>`COALESCE(sum(${shipments.balanceDue}), 0)::text`,
      })
      .from(shipments)
      .where(whereClause);

    const items = await db
      .select({
        id: shipments.id,
        cargoNumber: shipments.cargoNumber,
        sheetType: shipments.sheetType,
        shipmentDate: shipments.shipmentDate,
        customerId: shipments.customerId,
        branchId: shipments.branchId,
        branchName: branches.name,
        cargoType: shipments.cargoType,
        status: shipments.status,
        senderName: shipments.senderName,
        senderPhone: shipments.senderPhone,
        receiverName: shipments.receiverName,
        receiverPhone: shipments.receiverPhone,
        originCity: shipments.originCity,
        destinationCity: shipments.destinationCity,
        itemDescription: shipments.itemDescription,
        packagesCount: shipments.packagesCount,
        totalWeight: shipments.totalWeight,
        ratePerUnit: shipments.ratePerUnit,
        shippingCharge: shipments.shippingCharge,
        additionalExpenses: shipments.additionalExpenses,
        discountAmount: shipments.discountAmount,
        totalAmount: shipments.totalAmount,
        amountPaid: shipments.amountPaid,
        balanceDue: shipments.balanceDue,
        balanceNote: shipments.balanceNote,
        isFree: shipments.isFree,
        paymentStatus: shipments.paymentStatus,
        dispatched: shipments.dispatched,
        goodsStatus: shipments.goodsStatus,
        dispatchedAt: shipments.dispatchedAt,
        callStatus: shipments.callStatus,
        cargoCondition: shipments.cargoCondition,
        receivedByName: shipments.receivedByName,
        releasedByName: shipments.releasedByName,
        pricingRuleId: shipments.pricingRuleId,
        pricingSnapshot: shipments.pricingSnapshot,
        customFields: shipments.customFields,
        notes: shipments.notes,
        version: shipments.version,
        createdAt: shipments.createdAt,
        updatedAt: shipments.updatedAt,
      })
      .from(shipments)
      .leftJoin(branches, eq(shipments.branchId, branches.id))
      .where(whereClause)
      .orderBy(desc(shipments.id))
      .limit(pageSize)
      .offset(offset);

    return {
      items,
      total: agg?.totalCount || 0,
      summary: {
        totalCount: agg?.totalCount || 0,
        packageInCount: agg?.packageInCount || 0,
        outCount: agg?.outCount || 0,
        totalWeightKg: Number(agg?.totalWeightKg || 0),
        totalBilled: Number(agg?.totalBilled || 0),
        totalPaid: Number(agg?.totalPaid || 0),
        totalBalanceDue: Number(agg?.totalBalanceDue || 0),
      },
      page,
      pageSize,
    };
  } catch (err) {
    sanitizeCargoDbError('listShipments', err);
  }
}

export async function getShipmentDetail(actor: AuthContextUser, idOrCode: string) {
  try {
    const scope = resolveBranchScope(actor);
    const isNumeric = /^\d+$/.test(idOrCode);
    const cond = isNumeric
      ? eq(shipments.id, Number(idOrCode))
      : ilike(shipments.cargoNumber, idOrCode.trim());

    const [shipment] = await db
      .select()
      .from(shipments)
      .where(and(cond, isNull(shipments.deletedAt)))
      .limit(1);

    if (!shipment) {
      throw new AppError(404, 'Shipment not found');
    }
    if (
      scope.scopedBranchId !== null &&
      shipment.branchId !== scope.scopedBranchId &&
      shipment.destinationBranchId !== scope.scopedBranchId
    ) {
      throw new AppError(403, 'Access denied for this branch shipment');
    }

    const [branch] = await db
      .select()
      .from(branches)
      .where(eq(branches.id, shipment.branchId))
      .limit(1);

    const [customer] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, shipment.customerId))
      .limit(1);

    const [invoice] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.shipmentId, shipment.id), isNull(invoices.deletedAt)))
      .limit(1);

    const paymentRows = invoice
      ? await db
          .select()
          .from(payments)
          .where(and(eq(payments.invoiceId, invoice.id), isNull(payments.deletedAt)))
          .orderBy(desc(payments.paidAt))
      : [];

    const receiptRows = paymentRows.length
      ? await db
          .select()
          .from(receipts)
          .where(
            and(
              eq(receipts.customerId, shipment.customerId),
              eq(receipts.branchId, shipment.branchId),
              isNull(receipts.deletedAt)
            )
          )
          .orderBy(desc(receipts.receiptDate))
          .limit(10)
      : [];

    const history = await db
      .select()
      .from(shipmentStatusHistory)
      .where(eq(shipmentStatusHistory.shipmentId, shipment.id))
      .orderBy(desc(shipmentStatusHistory.createdAt));

    const [company] = await db
      .select()
      .from(companySettings)
      .where(eq(companySettings.singletonKey, 'DEFAULT'))
      .limit(1);

    const [documents] = await db
      .select()
      .from(documentSettings)
      .where(eq(documentSettings.singletonKey, 'DEFAULT'))
      .limit(1);

    const linkedExpenses = await db
      .select()
      .from(expenses)
      .where(and(eq(expenses.shipmentId, shipment.id), isNull(expenses.deletedAt)))
      .orderBy(desc(expenses.expenseDate));

    return {
      shipment,
      branch,
      customer,
      invoice: invoice || null,
      payments: paymentRows,
      receipts: receiptRows,
      expenses: linkedExpenses,
      history,
      company,
      documents,
    };
  } catch (err) {
    sanitizeCargoDbError('getShipmentDetail', err);
  }
}

export async function createMainCargoRow(
  actor: AuthContextUser,
  input: {
    cargoNumber?: string;
    shipmentDate?: string;
    senderName?: string;
    originCity?: string;
    receiverName?: string;
    receiverPhone?: string;
    itemDescription?: string;
    weightKg?: number;
    balanceInput?: string;
    dispatched?: boolean;
    destinationCity?: string;
    callStatus?: string;
    cargoCondition?: string;
    receivedByName?: string;
    releasedByName?: string;
    goodsStatus?: string;
    customFields?: Record<string, string>;
    notes?: string;
    branchId?: number;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor, input.branchId);
    if (!scope.allowed) throw new AppError(403, 'Access denied for selected branch');

    return await db.transaction(async (tx) => {
      const targetBranchId = scope.scopedBranchId ?? input.branchId ?? actor.branchId;
      let resolvedBranchId = targetBranchId;
      if (!resolvedBranchId) {
        const [mainBranch] = await tx
          .select({ id: branches.id })
          .from(branches)
          .where(eq(branches.isMain, true))
          .limit(1);
        resolvedBranchId = mainBranch?.id;
      }
      if (!resolvedBranchId) throw new AppError(400, 'Valid branch is required');

      const cargoNumber = input.cargoNumber?.trim()
        ? input.cargoNumber.trim().toUpperCase()
        : (await generateNextNumber(tx, 'CARGO')).formatted;

      const customerId = await findOrCreateCustomerTx(tx, {
        fullName: input.receiverName || input.senderName || cargoNumber,
        phone: input.receiverPhone || '',
        city: input.destinationCity || input.originCity || 'Hargeisa',
        branchId: resolvedBranchId,
      });

      const parsedBalance = parseBalanceCell(input.balanceInput || '');
      const goodsStatus =
        input.goodsStatus?.trim() || (input.dispatched ? 'OUT' : 'Package in');
      const dispatched =
        input.dispatched !== undefined
          ? Boolean(input.dispatched)
          : goodsStatus === 'OUT' || goodsStatus === 'Delivered';
      const statusEnum = mapOperationalStatusToEnum(goodsStatus, input.cargoCondition);
      const weight = Math.max(0, Number(input.weightKg) || 0);
      const balanceStr = parsedBalance.amount.toFixed(2);
      const paymentStatus = parsedBalance.isFree
        ? 'FREE'
        : parsedBalance.amount > 0
        ? 'UNPAID'
        : 'PAID';

      const [created] = await tx
        .insert(shipments)
        .values({
          cargoNumber,
          sheetType: 'MAIN_CARGO',
          shipmentDate: input.shipmentDate || new Date().toISOString().slice(0, 10),
          customerId,
          branchId: resolvedBranchId,
          cargoType: 'AIR',
          status: statusEnum,
          senderName: (input.senderName || '').trim(),
          receiverName: (input.receiverName || '').trim(),
          receiverPhone: (input.receiverPhone || '').trim(),
          originCity: (input.originCity || '').trim().toUpperCase(),
          destinationCity: (input.destinationCity || '').trim().toUpperCase(),
          itemDescription: (input.itemDescription || '').trim(),
          packagesCount: 1,
          totalWeight: weight.toFixed(3),
          chargeableWeight: weight.toFixed(3),
          shippingCharge: balanceStr,
          totalAmount: balanceStr,
          amountPaid: '0.00',
          balanceDue: balanceStr,
          balanceNote: parsedBalance.note,
          isFree: parsedBalance.isFree,
          paymentStatus,
          dispatched,
          goodsStatus,
          dispatchedAt: dispatched ? new Date() : null,
          callStatus: (input.callStatus || '').trim(),
          cargoCondition: (input.cargoCondition || '').trim(),
          receivedByName: (input.receivedByName || actor.fullName || '').trim(),
          releasedByName: (input.releasedByName || '').trim(),
          customFields: sanitizeCustomFields(input.customFields),
          notes: (input.notes || '').trim(),
          createdBy: actor.id,
        })
        .returning();

      await tx.insert(shipmentStatusHistory).values({
        shipmentId: created.id,
        status: statusEnum,
        location: created.originCity || 'Branch',
        notes: `Main Cargo created (${goodsStatus})`,
        changedBy: actor.id,
      });

      if (parsedBalance.amount > 0) {
        const invNum = await generateNextNumber(tx, 'INVOICE');
        await tx.insert(invoices).values({
          invoiceNumber: invNum.formatted,
          customerId,
          shipmentId: created.id,
          branchId: resolvedBranchId,
          status: 'UNPAID',
          subtotal: balanceStr,
          totalAmount: balanceStr,
          amountPaid: '0.00',
          balanceDue: balanceStr,
          notes: parsedBalance.note ? `Partner/Balance Note: ${parsedBalance.note}` : '',
          createdBy: actor.id,
        });
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: resolvedBranchId,
        module: 'shipments',
        action: 'CREATE_MAIN_CARGO',
        entityType: 'shipments',
        entityId: created.id,
        newValues: created,
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeCargoDbError('createMainCargoRow', err);
  }
}

export async function createRegistrationShipment(
  actor: AuthContextUser,
  input: {
    cargoNumber?: string;
    shipmentDate?: string;
    senderName: string;
    senderPhone?: string;
    receiverName: string;
    receiverPhone: string;
    originCity: string;
    destinationCity: string;
    itemDescription: string;
    packagesCount: number;
    weightKg: number;
    pricePerKg: number;
    additionalExpenses?: number;
    discountAmount?: number;
    amountPaid?: number;
    paymentMethod?: 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD';
    cargoType?: 'AIR' | 'SEA' | 'LAND';
    pricingRuleId?: number;
    pricingSnapshot?: Record<string, unknown>;
    balanceInput?: string;
    dispatched?: boolean;
    goodsStatus?: string;
    callStatus?: string;
    cargoCondition?: string;
    customFields?: Record<string, string>;
    notes?: string;
    branchId?: number;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor, input.branchId);
    if (!scope.allowed) throw new AppError(403, 'Access denied for selected branch');

    return await db.transaction(async (tx) => {
      let resolvedBranchId = scope.scopedBranchId ?? input.branchId ?? actor.branchId;
      if (!resolvedBranchId) {
        const [mainBranch] = await tx
          .select({ id: branches.id })
          .from(branches)
          .where(eq(branches.isMain, true))
          .limit(1);
        resolvedBranchId = mainBranch?.id;
      }
      if (!resolvedBranchId) throw new AppError(400, 'Valid branch is required');

      const cargoNumber = input.cargoNumber?.trim()
        ? input.cargoNumber.trim().toUpperCase()
        : (await generateNextNumber(tx, 'REGISTRATION')).formatted;

      const customerId = await findOrCreateCustomerTx(tx, {
        fullName: input.senderName,
        phone: input.senderPhone || input.receiverPhone,
        city: input.originCity,
        branchId: resolvedBranchId,
      });

      let resolvedSnapshot: Record<string, unknown> | null = input.pricingSnapshot || null;
      if (input.pricingRuleId && !resolvedSnapshot) {
        const [ruleRow] = await tx
          .select()
          .from(pricingRules)
          .where(eq(pricingRules.id, input.pricingRuleId))
          .limit(1);
        if (ruleRow) {
          resolvedSnapshot = {
            ruleId: ruleRow.id,
            itemCode: ruleRow.itemCode,
            itemCategory: ruleRow.itemCategory,
            itemName: ruleRow.itemName,
            destination: ruleRow.destination,
            pricingUnit: ruleRow.pricingUnit,
            unitRate: Number(ruleRow.unitRate),
            minCharge: Number(ruleRow.minCharge),
            handlingFee: Number(ruleRow.handlingFee),
            bulkDiscountPct: Number(ruleRow.bulkDiscountPct),
          };
        }
      }

      const baseBilling = computeInlineShipmentBilling({
        weightKg: input.weightKg,
        pricePerKg: input.pricePerKg,
        additionalExpenses: input.additionalExpenses || 0,
        discountAmount: input.discountAmount || 0,
        amountPaid: input.amountPaid || 0,
      });

      const hasManualBalance =
        input.balanceInput !== undefined && input.balanceInput.trim() !== '';
      const parsedManualBal = hasManualBalance ? parseBalanceCell(input.balanceInput) : null;

      const finalTotalAmount = parsedManualBal
        ? roundMoney(parsedManualBal.amount + (input.amountPaid || 0))
        : baseBilling.totalAmount;
      const finalBalanceDue = parsedManualBal ? parsedManualBal.amount : baseBilling.balanceDue;
      const finalIsFree = parsedManualBal ? parsedManualBal.isFree : false;
      const finalBalanceNote = parsedManualBal ? parsedManualBal.note : '';
      const paymentUpper = finalIsFree
        ? 'FREE'
        : finalBalanceDue <= 0 && finalTotalAmount > 0
        ? 'PAID'
        : (input.amountPaid || 0) > 0 && finalBalanceDue > 0
        ? 'PARTIAL'
        : finalBalanceDue > 0
        ? 'UNPAID'
        : baseBilling.paymentStatus.toUpperCase();

      const isDispatched = input.dispatched ?? false;
      const initialGoodsStatus = input.goodsStatus || (isDispatched ? 'OUT' : 'Package in');
      const initialCond = (input.cargoCondition !== undefined ? input.cargoCondition : '').trim();

      const [created] = await tx
        .insert(shipments)
        .values({
          cargoNumber,
          sheetType: 'REGISTRATION',
          shipmentDate: input.shipmentDate || new Date().toISOString().slice(0, 10),
          customerId,
          branchId: resolvedBranchId,
          cargoType: input.cargoType || 'AIR',
          status: mapOperationalStatusToEnum(initialGoodsStatus, initialCond),
          senderName: (input.senderName || '').trim(),
          senderPhone: (input.senderPhone || '').trim(),
          receiverName: (input.receiverName || '').trim(),
          receiverPhone: (input.receiverPhone || '').trim(),
          originCity: (input.originCity || '').trim().toUpperCase(),
          destinationCity: (input.destinationCity || '').trim().toUpperCase(),
          itemDescription: (input.itemDescription || '').trim(),
          packagesCount: Math.max(1, Number(input.packagesCount) || 1),
          totalWeight: Math.max(0, Number(input.weightKg) || 0).toFixed(3),
          chargeableWeight: Math.max(0, Number(input.weightKg) || 0).toFixed(3),
          ratePerUnit: Math.max(0, Number(input.pricePerKg) || 0).toFixed(2),
          shippingCharge: (parsedManualBal ? finalTotalAmount : baseBilling.cargoPrice).toFixed(2),
          additionalExpenses: Math.max(0, Number(input.additionalExpenses) || 0).toFixed(2),
          discountAmount: Math.max(0, Number(input.discountAmount) || 0).toFixed(2),
          totalAmount: finalTotalAmount.toFixed(2),
          amountPaid: baseBilling.amountPaid.toFixed(2),
          balanceDue: finalBalanceDue.toFixed(2),
          balanceNote: finalBalanceNote,
          isFree: finalIsFree,
          paymentStatus: paymentUpper,
          dispatched: isDispatched,
          goodsStatus: initialGoodsStatus,
          dispatchedAt: isDispatched ? new Date() : null,
          callStatus: (input.callStatus || '').trim(),
          cargoCondition: initialCond,
          receivedByName: (actor.fullName || '').trim(),
          pricingRuleId: input.pricingRuleId ?? null,
          pricingSnapshot: resolvedSnapshot,
          customFields: sanitizeCustomFields(input.customFields),
          notes: (input.notes || '').trim(),
          createdBy: actor.id,
        })
        .returning();

      await tx.insert(shipmentStatusHistory).values({
        shipmentId: created.id,
        status: 'BOOKED',
        location: created.originCity || 'Hub',
        notes: `Goods Shipment Registration (${created.packagesCount} packages, $${finalTotalAmount.toFixed(2)})`,
        changedBy: actor.id,
      });

      const invNum = await generateNextNumber(tx, 'INVOICE');
      const invStatus =
        paymentUpper === 'PAID' || paymentUpper === 'FREE'
          ? 'PAID'
          : paymentUpper === 'PARTIAL'
          ? 'PARTIALLY_PAID'
          : 'UNPAID';

      const [inv] = await tx
        .insert(invoices)
        .values({
          invoiceNumber: invNum.formatted,
          customerId,
          shipmentId: created.id,
          branchId: resolvedBranchId,
          status: invStatus,
          subtotal: (parsedManualBal ? finalTotalAmount : baseBilling.cargoPrice).toFixed(2),
          discountAmount: Math.max(0, Number(input.discountAmount) || 0).toFixed(2),
          totalAmount: finalTotalAmount.toFixed(2),
          amountPaid: baseBilling.amountPaid.toFixed(2),
          balanceDue: finalBalanceDue.toFixed(2),
          createdBy: actor.id,
        })
        .returning();

      if (baseBilling.amountPaid > 0 && inv) {
        const payMethod = input.paymentMethod || 'CASH';
        const payNum = await generateNextNumber(tx, 'PAYMENT');
        const [pay] = await tx
          .insert(payments)
          .values({
            paymentNumber: payNum.formatted,
            invoiceId: inv.id,
            customerId,
            branchId: resolvedBranchId,
            amount: baseBilling.amountPaid.toFixed(2),
            method: payMethod,
            referenceNo: cargoNumber,
            receivedBy: actor.id,
          })
          .returning();

        const rctNum = await generateNextNumber(tx, 'RECEIPT');
        await tx.insert(receipts).values({
          receiptNumber: rctNum.formatted,
          paymentId: pay.id,
          customerId,
          branchId: resolvedBranchId,
          customerName: created.senderName,
          customerPhone: created.senderPhone || created.receiverPhone,
          amount: baseBilling.amountPaid.toFixed(2),
          description: `Cargo Registration ${cargoNumber}: ${created.itemDescription}`,
          paymentMethod: payMethod,
          receiverName: created.receiverName,
          payerName: created.senderName,
          issuedBy: actor.id,
        });
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: resolvedBranchId,
        module: 'shipments',
        action: 'CREATE_REGISTRATION_SHIPMENT',
        entityType: 'shipments',
        entityId: created.id,
        newValues: created,
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeCargoDbError('createRegistrationShipment', err);
  }
}

export async function updateShipmentInline(
  actor: AuthContextUser,
  id: number,
  input: {
    shipmentDate?: string;
    senderName?: string;
    senderPhone?: string;
    receiverName?: string;
    receiverPhone?: string;
    originCity?: string;
    destinationCity?: string;
    itemDescription?: string;
    packagesCount?: number;
    weightKg?: number;
    ratePerUnit?: number;
    additionalExpenses?: number;
    discountAmount?: number;
    balanceInput?: string;
    dispatched?: boolean;
    goodsStatus?: string;
    callStatus?: string;
    cargoCondition?: string;
    receivedByName?: string;
    releasedByName?: string;
    customFields?: Record<string, string>;
    notes?: string;
    version?: number;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor);

    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(shipments)
        .where(and(eq(shipments.id, id), isNull(shipments.deletedAt)))
        .limit(1);

      if (!existing) throw new AppError(404, 'Shipment not found');
      if (
        scope.scopedBranchId !== null &&
        existing.branchId !== scope.scopedBranchId &&
        existing.destinationBranchId !== scope.scopedBranchId
      ) {
        throw new AppError(403, 'Access denied for this branch shipment');
      }
      if (input.version !== undefined && existing.version !== input.version) {
        throw new AppError(409, 'Shipment was modified by another user. Refresh and try again.');
      }

      let nextGoodsStatus = existing.goodsStatus;
      let nextDispatched = existing.dispatched;

      if (input.goodsStatus !== undefined && input.goodsStatus.trim()) {
        nextGoodsStatus = input.goodsStatus.trim();
        if (input.dispatched !== undefined) {
          nextDispatched = input.dispatched;
        } else if (nextGoodsStatus === 'OUT' || nextGoodsStatus === 'Delivered') {
          nextDispatched = true;
        } else if (nextGoodsStatus === 'Package in' || nextGoodsStatus === 'Processing') {
          nextDispatched = false;
        }
      } else if (input.dispatched !== undefined) {
        nextDispatched = input.dispatched;
        nextGoodsStatus = input.dispatched ? 'OUT' : 'Package in';
      }

      const nextCallStatus =
        input.callStatus !== undefined ? input.callStatus.trim() : existing.callStatus;
      const nextCargoCondition =
        input.cargoCondition !== undefined ? input.cargoCondition.trim() : existing.cargoCondition;
      const nextStatusEnum = mapOperationalStatusToEnum(nextGoodsStatus, nextCargoCondition);

      let nextDispatchedAt = existing.dispatchedAt;
      if (input.dispatched === true) {
        nextDispatchedAt = new Date();
      } else if (input.dispatched === false) {
        nextDispatchedAt = null;
      } else if (
        (nextGoodsStatus === 'OUT' || nextGoodsStatus === 'Delivered') &&
        !existing.dispatchedAt
      ) {
        nextDispatchedAt = new Date();
      } else if (nextGoodsStatus === 'Package in' || nextGoodsStatus === 'Processing') {
        nextDispatchedAt = null;
      }

      let nextWeight = Number(existing.totalWeight);
      if (input.weightKg !== undefined) nextWeight = Math.max(0, Number(input.weightKg) || 0);

      let nextRate = Number(existing.ratePerUnit);
      if (input.ratePerUnit !== undefined) nextRate = Math.max(0, Number(input.ratePerUnit) || 0);

      let nextTotalAmount = Number(existing.totalAmount);
      let nextAmountPaid = Number(existing.amountPaid);
      let nextBalanceDue = Number(existing.balanceDue);
      let nextBalanceNote = existing.balanceNote;
      let nextIsFree = existing.isFree;
      let nextPaymentStatus = existing.paymentStatus;
      let nextShippingCharge = Number(existing.shippingCharge);

      if (input.balanceInput !== undefined) {
        const parsed = parseBalanceCell(input.balanceInput);
        nextBalanceDue = parsed.amount;
        nextTotalAmount = roundMoney(nextAmountPaid + parsed.amount);
        nextShippingCharge = nextTotalAmount;
        nextBalanceNote = parsed.note;
        nextIsFree = parsed.isFree;
        nextPaymentStatus = parsed.isFree
          ? 'FREE'
          : nextBalanceDue <= 0
          ? 'PAID'
          : nextAmountPaid > 0
          ? 'PARTIAL'
          : 'UNPAID';
      } else if (
        existing.sheetType === 'REGISTRATION' &&
        (input.weightKg !== undefined ||
          input.ratePerUnit !== undefined ||
          input.additionalExpenses !== undefined ||
          input.discountAmount !== undefined)
      ) {
        const billing = computeInlineShipmentBilling({
          weightKg: nextWeight,
          pricePerKg: nextRate,
          additionalExpenses:
            input.additionalExpenses ?? Number(existing.additionalExpenses),
          discountAmount: input.discountAmount ?? Number(existing.discountAmount),
          amountPaid: nextAmountPaid,
        });
        nextShippingCharge = billing.cargoPrice;
        nextTotalAmount = billing.totalAmount;
        nextBalanceDue = billing.balanceDue;
        nextPaymentStatus = billing.paymentStatus.toUpperCase();
      }

      const [updated] = await tx
        .update(shipments)
        .set({
          shipmentDate: input.shipmentDate ?? existing.shipmentDate,
          senderName:
            input.senderName !== undefined ? input.senderName.trim() : existing.senderName,
          senderPhone:
            input.senderPhone !== undefined ? input.senderPhone.trim() : existing.senderPhone,
          receiverName:
            input.receiverName !== undefined ? input.receiverName.trim() : existing.receiverName,
          receiverPhone:
            input.receiverPhone !== undefined ? input.receiverPhone.trim() : existing.receiverPhone,
          originCity:
            input.originCity !== undefined
              ? input.originCity.trim().toUpperCase()
              : existing.originCity,
          destinationCity:
            input.destinationCity !== undefined
              ? input.destinationCity.trim().toUpperCase()
              : existing.destinationCity,
          itemDescription:
            input.itemDescription !== undefined
              ? input.itemDescription.trim()
              : existing.itemDescription,
          packagesCount:
            input.packagesCount !== undefined
              ? Math.max(1, Number(input.packagesCount) || 1)
              : existing.packagesCount,
          totalWeight: nextWeight.toFixed(3),
          chargeableWeight: nextWeight.toFixed(3),
          ratePerUnit: nextRate.toFixed(2),
          shippingCharge: nextShippingCharge.toFixed(2),
          additionalExpenses:
            input.additionalExpenses !== undefined
              ? Math.max(0, Number(input.additionalExpenses) || 0).toFixed(2)
              : existing.additionalExpenses,
          discountAmount:
            input.discountAmount !== undefined
              ? Math.max(0, Number(input.discountAmount) || 0).toFixed(2)
              : existing.discountAmount,
          totalAmount: nextTotalAmount.toFixed(2),
          balanceDue: nextBalanceDue.toFixed(2),
          balanceNote: nextBalanceNote,
          isFree: nextIsFree,
          paymentStatus: nextPaymentStatus,
          dispatched: nextDispatched,
          goodsStatus: nextGoodsStatus,
          dispatchedAt: nextDispatchedAt,
          status: nextStatusEnum,
          callStatus: nextCallStatus,
          cargoCondition: nextCargoCondition,
          receivedByName:
            input.receivedByName !== undefined
              ? input.receivedByName.trim()
              : existing.receivedByName,
          releasedByName:
            input.releasedByName !== undefined
              ? input.releasedByName.trim()
              : existing.releasedByName,
          customFields:
            input.customFields !== undefined
              ? {
                  ...(existing.customFields || {}),
                  ...sanitizeCustomFields(input.customFields),
                }
              : existing.customFields,
          notes: input.notes !== undefined ? input.notes.trim() : existing.notes,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(shipments.id, id))
        .returning();

      // Sync linked invoice whenever balance or billing changes inline
      if (
        input.balanceInput !== undefined ||
        input.weightKg !== undefined ||
        input.ratePerUnit !== undefined ||
        input.additionalExpenses !== undefined ||
        input.discountAmount !== undefined
      ) {
        const invStatus =
          nextBalanceDue <= 0 || nextIsFree
            ? 'PAID'
            : nextAmountPaid > 0
            ? 'PARTIALLY_PAID'
            : 'UNPAID';
        const [existingInv] = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(eq(invoices.shipmentId, id))
          .limit(1);

        if (existingInv) {
          await tx
            .update(invoices)
            .set({
              subtotal: nextShippingCharge.toFixed(2),
              totalAmount: nextTotalAmount.toFixed(2),
              balanceDue: nextBalanceDue.toFixed(2),
              status: invStatus,
              updatedAt: new Date(),
            })
            .where(eq(invoices.id, existingInv.id));
        } else if (nextBalanceDue > 0) {
          const invNum = await generateNextNumber(tx, 'INVOICE');
          await tx.insert(invoices).values({
            invoiceNumber: invNum.formatted,
            customerId: existing.customerId,
            shipmentId: id,
            branchId: existing.branchId,
            status: invStatus,
            subtotal: nextShippingCharge.toFixed(2),
            totalAmount: nextTotalAmount.toFixed(2),
            amountPaid: nextAmountPaid.toFixed(2),
            balanceDue: nextBalanceDue.toFixed(2),
            notes: nextBalanceNote ? `Partner/Balance Note: ${nextBalanceNote}` : '',
            createdBy: actor.id,
          });
        }
      }

      // Record status history when dispatch, goodsStatus, callStatus, or cargoCondition changed
      const historyNotes: string[] = [];
      if (nextGoodsStatus !== existing.goodsStatus) {
        historyNotes.push(`Goods Status: ${nextGoodsStatus}`);
      } else if (input.dispatched !== undefined && input.dispatched !== existing.dispatched) {
        historyNotes.push(`Dispatch toggled to ${nextGoodsStatus}`);
      }
      if (input.callStatus !== undefined && nextCallStatus !== existing.callStatus) {
        historyNotes.push(`Call Status: ${nextCallStatus || 'Cleared'}`);
      }
      if (input.cargoCondition !== undefined && nextCargoCondition !== existing.cargoCondition) {
        historyNotes.push(`Cargo Condition: ${nextCargoCondition || 'Cleared'}`);
      }
      if (input.releasedByName !== undefined && input.releasedByName.trim() !== existing.releasedByName) {
        historyNotes.push(`Released By: ${input.releasedByName.trim() || 'Cleared'}`);
      }
      if (historyNotes.length > 0) {
        await tx.insert(shipmentStatusHistory).values({
          shipmentId: id,
          status: nextStatusEnum,
          location: updated.destinationCity || updated.originCity || 'Hub',
          notes: historyNotes.join(' · '),
          changedBy: actor.id,
        });
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: existing.branchId,
        module: 'shipments',
        action: 'UPDATE_SHIPMENT',
        entityType: 'shipments',
        entityId: id,
        oldValues: {
          dispatched: existing.dispatched,
          goodsStatus: existing.goodsStatus,
          callStatus: existing.callStatus,
          cargoCondition: existing.cargoCondition,
          balanceDue: existing.balanceDue,
        },
        newValues: {
          dispatched: updated.dispatched,
          goodsStatus: updated.goodsStatus,
          callStatus: updated.callStatus,
          cargoCondition: updated.cargoCondition,
          balanceDue: updated.balanceDue,
        },
        req,
      });

      return updated;
    });
  } catch (err) {
    sanitizeCargoDbError('updateShipmentInline', err);
  }
}

export async function recordShipmentPayment(
  actor: AuthContextUser,
  shipmentId: number,
  input: {
    amount: number;
    method: 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD';
    payerName?: string;
    referenceNo?: string;
    notes?: string;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor);
    const amount = roundMoney(Math.max(0, Number(input.amount) || 0));
    if (amount <= 0) throw new AppError(400, 'Payment amount must be greater than zero.');

    return await db.transaction(async (tx) => {
      const [shipment] = await tx
        .select()
        .from(shipments)
        .where(and(eq(shipments.id, shipmentId), isNull(shipments.deletedAt)))
        .limit(1);

      if (!shipment) throw new AppError(404, 'Shipment not found');
      if (
        scope.scopedBranchId !== null &&
        shipment.branchId !== scope.scopedBranchId &&
        shipment.destinationBranchId !== scope.scopedBranchId
      ) {
        throw new AppError(403, 'Access denied for this branch shipment');
      }

      const totalAmount = Math.max(Number(shipment.totalAmount), Number(shipment.amountPaid) + amount);
      const newPaid = roundMoney(Number(shipment.amountPaid) + amount);
      const newBalance = roundMoney(Math.max(0, totalAmount - newPaid));
      const newPayStatus = newBalance <= 0.009 ? 'PAID' : 'PARTIAL';

      // Ensure linked invoice exists
      let [inv] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.shipmentId, shipmentId), isNull(invoices.deletedAt)))
        .limit(1);

      const invStatus = newPayStatus === 'PAID' ? 'PAID' : 'PARTIALLY_PAID';
      if (!inv) {
        const invNum = await generateNextNumber(tx, 'INVOICE');
        [inv] = await tx
          .insert(invoices)
          .values({
            invoiceNumber: invNum.formatted,
            customerId: shipment.customerId,
            shipmentId: shipment.id,
            branchId: shipment.branchId,
            status: invStatus,
            subtotal: totalAmount.toFixed(2),
            totalAmount: totalAmount.toFixed(2),
            amountPaid: newPaid.toFixed(2),
            balanceDue: newBalance.toFixed(2),
            createdBy: actor.id,
          })
          .returning();
      } else {
        [inv] = await tx
          .update(invoices)
          .set({
            status: invStatus,
            totalAmount: totalAmount.toFixed(2),
            amountPaid: newPaid.toFixed(2),
            balanceDue: newBalance.toFixed(2),
            version: inv.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(invoices.id, inv.id))
          .returning();
      }

      const payNum = await generateNextNumber(tx, 'PAYMENT');
      const [payment] = await tx
        .insert(payments)
        .values({
          paymentNumber: payNum.formatted,
          invoiceId: inv.id,
          customerId: shipment.customerId,
          branchId: shipment.branchId,
          amount: amount.toFixed(2),
          method: input.method,
          referenceNo: (input.referenceNo || shipment.cargoNumber).trim(),
          receivedBy: actor.id,
        })
        .returning();

      const rctNum = await generateNextNumber(tx, 'RECEIPT');
      const [receipt] = await tx
        .insert(receipts)
        .values({
          receiptNumber: rctNum.formatted,
          paymentId: payment.id,
          customerId: shipment.customerId,
          branchId: shipment.branchId,
          customerName: input.payerName?.trim() || shipment.receiverName || shipment.senderName || 'Customer',
          customerPhone: shipment.receiverPhone || shipment.senderPhone,
          amount: amount.toFixed(2),
          description: input.notes?.trim() || `Cargo payment for ${shipment.cargoNumber}`,
          paymentMethod: input.method,
          receiverName: shipment.receiverName,
          payerName: input.payerName?.trim() || shipment.senderName || shipment.receiverName,
          issuedBy: actor.id,
        })
        .returning();

      const [updatedShipment] = await tx
        .update(shipments)
        .set({
          totalAmount: totalAmount.toFixed(2),
          amountPaid: newPaid.toFixed(2),
          balanceDue: newBalance.toFixed(2),
          isFree: false,
          paymentStatus: newPayStatus,
          version: shipment.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(shipments.id, shipmentId))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: shipment.branchId,
        module: 'payments',
        action: 'RECORD_SHIPMENT_PAYMENT',
        entityType: 'payments',
        entityId: payment.id,
        newValues: {
          cargoNumber: shipment.cargoNumber,
          amount,
          method: input.method,
          receiptNumber: receipt.receiptNumber,
          newBalance,
        },
        req,
      });

      return { shipment: updatedShipment, invoice: inv, payment, receipt };
    });
  } catch (err) {
    sanitizeCargoDbError('recordShipmentPayment', err);
  }
}

export async function softDeleteShipment(actor: AuthContextUser, id: number, req: Request) {
  try {
    const scope = resolveBranchScope(actor);
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(shipments)
        .where(and(eq(shipments.id, id), isNull(shipments.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Shipment not found');
      if (scope.scopedBranchId !== null && existing.branchId !== scope.scopedBranchId) {
        throw new AppError(403, 'Access denied for this branch shipment');
      }

      const [deleted] = await tx
        .update(shipments)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(shipments.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: existing.branchId,
        module: 'shipments',
        action: 'DELETE_SHIPMENT',
        entityType: 'shipments',
        entityId: id,
        oldValues: { cargoNumber: existing.cargoNumber },
        req,
      });

      return deleted;
    });
  } catch (err) {
    sanitizeCargoDbError('softDeleteShipment', err);
  }
}

export async function importMainCargoCsvBatch(
  actor: AuthContextUser,
  csvText: string,
  req: Request
) {
  try {
    const parsedRows = parseMainCargoCsv(csvText);
    if (parsedRows.length === 0) {
      throw new AppError(400, 'No valid cargo rows found in the uploaded CSV.');
    }

    return await db.transaction(async (tx) => {
      const allBranches = await tx.select().from(branches);
      const mainBranch = allBranches.find((b) => b.isMain) || allBranches[0];
      const fallbackBranchId = actor.branchId ?? mainBranch.id;
      const branchByCity = new Map(allBranches.map((b) => [b.city.toUpperCase(), b.id]));

      let imported = 0;
      let skipped = 0;

      for (const row of parsedRows) {
        const [exists] = await tx
          .select({ id: shipments.id })
          .from(shipments)
          .where(eq(shipments.cargoNumber, row.trackingId))
          .limit(1);

        if (exists) {
          skipped += 1;
          continue;
        }

        const branchId = actor.hasAllBranches
          ? branchByCity.get(row.originCity.toUpperCase()) ?? fallbackBranchId
          : fallbackBranchId;

        const customerId = await findOrCreateCustomerTx(tx, {
          fullName: row.receiverName || row.senderName || row.trackingId,
          phone: row.receiverPhone,
          city: row.destinationCity || row.originCity,
          branchId,
        });

        const statusEnum = mapOperationalStatusToEnum(row.goodsStatus, row.cargoCondition);
        const balanceStr = row.balanceAmount.toFixed(2);
        const paymentStatus = row.isFree
          ? 'FREE'
          : row.balanceAmount > 0
          ? 'UNPAID'
          : 'PAID';

        const [created] = await tx
          .insert(shipments)
          .values({
            cargoNumber: row.trackingId,
            sheetType: 'MAIN_CARGO',
            shipmentDate: row.shipmentDate,
            customerId,
            branchId,
            cargoType: 'AIR',
            status: statusEnum,
            senderName: row.senderName,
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
            createdBy: actor.id,
          })
          .returning({ id: shipments.id });

        await tx.insert(shipmentStatusHistory).values({
          shipmentId: created.id,
          status: statusEnum,
          location: row.originCity || 'Hub',
          notes: `Imported via CSV (${row.goodsStatus})`,
          changedBy: actor.id,
        });

        imported += 1;
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'shipments',
        action: 'IMPORT_CARGO_CSV',
        entityType: 'shipments',
        newValues: { totalParsed: parsedRows.length, imported, skipped },
        req,
      });

      return { totalParsed: parsedRows.length, imported, skipped };
    });
  } catch (err) {
    sanitizeCargoDbError('importMainCargoCsvBatch', err);
  }
}

export async function getDashboardAnalytics(actor: AuthContextUser, branchIdQuery?: string) {
  try {
    const scope = resolveBranchScope(actor, branchIdQuery);
    if (!scope.allowed) throw new AppError(403, 'Access denied for requested branch');

    const conds = [isNull(shipments.deletedAt)];
    if (scope.scopedBranchId !== null) {
      conds.push(eq(shipments.branchId, scope.scopedBranchId));
    }
    const whereClause = and(...conds);

    const [kpis] = await db
      .select({
        totalShipments: sql<number>`count(*)::int`,
        mainCargoCount: sql<number>`count(*) FILTER (WHERE ${shipments.sheetType} = 'MAIN_CARGO')::int`,
        registrationCount: sql<number>`count(*) FILTER (WHERE ${shipments.sheetType} = 'REGISTRATION')::int`,
        packageInCount: sql<number>`count(*) FILTER (WHERE ${shipments.goodsStatus} = 'Package in')::int`,
        outCount: sql<number>`count(*) FILTER (WHERE ${shipments.goodsStatus} = 'OUT')::int`,
        deliveredCount: sql<number>`count(*) FILTER (WHERE ${shipments.cargoCondition} = 'Waa La Wareejiyay')::int`,
        freeCount: sql<number>`count(*) FILTER (WHERE ${shipments.isFree} = true)::int`,
        totalWeightKg: sql<string>`COALESCE(sum(${shipments.totalWeight}), 0)::text`,
        totalBilled: sql<string>`COALESCE(sum(${shipments.totalAmount}), 0)::text`,
        totalPaid: sql<string>`COALESCE(sum(${shipments.amountPaid}), 0)::text`,
        totalBalanceDue: sql<string>`COALESCE(sum(${shipments.balanceDue}), 0)::text`,
      })
      .from(shipments)
      .where(whereClause);

    const byDestination = await db
      .select({
        city: sql<string>`COALESCE(NULLIF(${shipments.destinationCity}, ''), 'UNSPECIFIED')`,
        count: sql<number>`count(*)::int`,
        weightKg: sql<string>`COALESCE(sum(${shipments.totalWeight}), 0)::text`,
      })
      .from(shipments)
      .where(whereClause)
      .groupBy(sql`COALESCE(NULLIF(${shipments.destinationCity}, ''), 'UNSPECIFIED')`)
      .orderBy(desc(sql`count(*)`))
      .limit(8);

    const byOrigin = await db
      .select({
        city: sql<string>`COALESCE(NULLIF(${shipments.originCity}, ''), 'UNSPECIFIED')`,
        count: sql<number>`count(*)::int`,
        weightKg: sql<string>`COALESCE(sum(${shipments.totalWeight}), 0)::text`,
      })
      .from(shipments)
      .where(whereClause)
      .groupBy(sql`COALESCE(NULLIF(${shipments.originCity}, ''), 'UNSPECIFIED')`)
      .orderBy(desc(sql`count(*)`))
      .limit(8);

    const byCallStatus = await db
      .select({
        label: sql<string>`COALESCE(NULLIF(${shipments.callStatus}, ''), 'Pending Call')`,
        count: sql<number>`count(*)::int`,
      })
      .from(shipments)
      .where(whereClause)
      .groupBy(sql`COALESCE(NULLIF(${shipments.callStatus}, ''), 'Pending Call')`)
      .orderBy(desc(sql`count(*)`));

    const byCargoCondition = await db
      .select({
        label: sql<string>`COALESCE(NULLIF(${shipments.cargoCondition}, ''), 'Unassigned')`,
        count: sql<number>`count(*)::int`,
      })
      .from(shipments)
      .where(whereClause)
      .groupBy(sql`COALESCE(NULLIF(${shipments.cargoCondition}, ''), 'Unassigned')`)
      .orderBy(desc(sql`count(*)`));

    const recentDispatches = await db
      .select({
        id: shipments.id,
        cargoNumber: shipments.cargoNumber,
        receiverName: shipments.receiverName,
        destinationCity: shipments.destinationCity,
        totalWeight: shipments.totalWeight,
        balanceDue: shipments.balanceDue,
        isFree: shipments.isFree,
        balanceNote: shipments.balanceNote,
        goodsStatus: shipments.goodsStatus,
        dispatchedAt: shipments.dispatchedAt,
        cargoCondition: shipments.cargoCondition,
      })
      .from(shipments)
      .where(and(...conds, eq(shipments.dispatched, true)))
      .orderBy(desc(shipments.dispatchedAt), desc(shipments.id))
      .limit(8);

    return {
      kpis: {
        totalShipments: kpis?.totalShipments || 0,
        mainCargoCount: kpis?.mainCargoCount || 0,
        registrationCount: kpis?.registrationCount || 0,
        packageInCount: kpis?.packageInCount || 0,
        outCount: kpis?.outCount || 0,
        deliveredCount: kpis?.deliveredCount || 0,
        freeCount: kpis?.freeCount || 0,
        totalWeightKg: Number(kpis?.totalWeightKg || 0),
        totalBilled: Number(kpis?.totalBilled || 0),
        totalPaid: Number(kpis?.totalPaid || 0),
        totalBalanceDue: Number(kpis?.totalBalanceDue || 0),
      },
      byDestination: byDestination.map((d) => ({ ...d, weightKg: Number(d.weightKg) })),
      byOrigin: byOrigin.map((o) => ({ ...o, weightKg: Number(o.weightKg) })),
      byCallStatus,
      byCargoCondition,
      recentDispatches,
    };
  } catch (err) {
    sanitizeCargoDbError('getDashboardAnalytics', err);
  }
}

export async function publicTrackShipment(trackingNumber: string) {
  try {
    const clean = trackingNumber.trim().toUpperCase();
    if (!clean || clean.length < 3) {
      throw new AppError(400, 'Please enter a valid Tracking ID.');
    }

    const [shipment] = await db
      .select({
        id: shipments.id,
        cargoNumber: shipments.cargoNumber,
        sheetType: shipments.sheetType,
        shipmentDate: shipments.shipmentDate,
        originCity: shipments.originCity,
        destinationCity: shipments.destinationCity,
        itemDescription: shipments.itemDescription,
        packagesCount: shipments.packagesCount,
        totalWeight: shipments.totalWeight,
        goodsStatus: shipments.goodsStatus,
        dispatched: shipments.dispatched,
        dispatchedAt: shipments.dispatchedAt,
        callStatus: shipments.callStatus,
        cargoCondition: shipments.cargoCondition,
        status: shipments.status,
        receiverName: shipments.receiverName,
        receiverPhone: shipments.receiverPhone,
        publicTrackingEnabled: shipments.publicTrackingEnabled,
      })
      .from(shipments)
      .where(and(ilike(shipments.cargoNumber, clean), isNull(shipments.deletedAt)))
      .limit(1);

    if (!shipment || !shipment.publicTrackingEnabled) {
      throw new AppError(404, `No shipment found with Tracking ID "${clean}".`);
    }

    const history = await db
      .select({
        id: shipmentStatusHistory.id,
        status: shipmentStatusHistory.status,
        location: shipmentStatusHistory.location,
        notes: shipmentStatusHistory.notes,
        createdAt: shipmentStatusHistory.createdAt,
      })
      .from(shipmentStatusHistory)
      .where(eq(shipmentStatusHistory.shipmentId, shipment.id))
      .orderBy(desc(shipmentStatusHistory.createdAt));

    const [company] = await db
      .select({
        companyName: companySettings.companyName,
        phonePrimary: companySettings.phonePrimary,
        whatsapp: companySettings.whatsapp,
      })
      .from(companySettings)
      .where(eq(companySettings.singletonKey, 'DEFAULT'))
      .limit(1);

    const maskedPhone = shipment.receiverPhone
      ? `***${shipment.receiverPhone.slice(-4)}`
      : '';

    return {
      tracking: {
        cargoNumber: shipment.cargoNumber,
        shipmentDate: shipment.shipmentDate,
        originCity: shipment.originCity,
        destinationCity: shipment.destinationCity,
        itemDescription: shipment.itemDescription,
        packagesCount: shipment.packagesCount,
        totalWeight: shipment.totalWeight,
        goodsStatus: shipment.goodsStatus,
        dispatched: shipment.dispatched,
        dispatchedAt: shipment.dispatchedAt,
        cargoCondition: shipment.cargoCondition,
        status: shipment.status,
        receiverInitials: shipment.receiverName ? `${shipment.receiverName.slice(0, 3)}***` : '',
        receiverPhoneMasked: maskedPhone,
      },
      history: history.map((h) => ({
        id: h.id,
        status: formatPublicStatusLabel(h.status),
        location: h.location,
        notes: sanitizePublicTrackingNote(h.notes),
        createdAt: h.createdAt,
      })),
      company,
    };
  } catch (err) {
    sanitizeCargoDbError('publicTrackShipment', err);
  }
}

export async function listSheetColumns(sheetType = 'MAIN_CARGO') {
  try {
    const safeType = sheetType.trim().toUpperCase() === 'REGISTRATION' ? 'REGISTRATION' : 'MAIN_CARGO';
    const items = await db
      .select()
      .from(sheetColumns)
      .where(
        and(
          eq(sheetColumns.sheetType, safeType),
          eq(sheetColumns.isActive, true),
          isNull(sheetColumns.deletedAt)
        )
      )
      .orderBy(asc(sheetColumns.sortOrder), asc(sheetColumns.id));
    return { items };
  } catch (err) {
    sanitizeCargoDbError('listSheetColumns', err);
  }
}

export async function createSheetColumn(
  actor: AuthContextUser,
  input: {
    sheetType?: string;
    label: string;
    dataType?: 'TEXT' | 'NUMBER' | 'DATE';
  },
  req: Request
) {
  try {
    const rawType = (input.sheetType || 'MAIN_CARGO').trim().toUpperCase();
    if (rawType !== 'MAIN_CARGO' && rawType !== 'REGISTRATION') {
      throw new AppError(400, 'Invalid sheet type for custom column.');
    }
    const sheetType = rawType;
    const label = input.label.trim();
    if (!label) throw new AppError(400, 'Column name is required.');

    return await db.transaction(async (tx) => {
      const existing = await tx
        .select({ columnKey: sheetColumns.columnKey, sortOrder: sheetColumns.sortOrder })
        .from(sheetColumns)
        .where(eq(sheetColumns.sheetType, sheetType));

      const columnKey = buildSheetColumnKey(
        label,
        existing.map((c) => c.columnKey)
      );
      const maxSort = existing.reduce((acc, c) => Math.max(acc, c.sortOrder || 0), 0);

      const [created] = await tx
        .insert(sheetColumns)
        .values({
          sheetType,
          columnKey,
          label,
          dataType: input.dataType || 'TEXT',
          sortOrder: maxSort + 10,
          isActive: true,
          createdBy: actor.id,
        })
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'shipments',
        action: 'CREATE_SHEET_COLUMN',
        entityType: 'sheet_columns',
        entityId: created.id,
        newValues: created,
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeCargoDbError('createSheetColumn', err);
  }
}

export async function updateSheetColumn(
  actor: AuthContextUser,
  id: number,
  input: {
    label?: string;
    dataType?: 'TEXT' | 'NUMBER' | 'DATE';
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(sheetColumns)
        .where(and(eq(sheetColumns.id, id), isNull(sheetColumns.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Sheet column not found.');

      const [updated] = await tx
        .update(sheetColumns)
        .set({
          label: input.label !== undefined ? input.label.trim() || existing.label : existing.label,
          dataType: input.dataType || existing.dataType,
          updatedAt: new Date(),
        })
        .where(eq(sheetColumns.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'shipments',
        action: 'UPDATE_SHEET_COLUMN',
        entityType: 'sheet_columns',
        entityId: id,
        oldValues: existing,
        newValues: updated,
        req,
      });

      return updated;
    });
  } catch (err) {
    sanitizeCargoDbError('updateSheetColumn', err);
  }
}

export async function deleteSheetColumn(actor: AuthContextUser, id: number, req: Request) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(sheetColumns)
        .where(and(eq(sheetColumns.id, id), isNull(sheetColumns.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Sheet column not found.');

      const [deleted] = await tx
        .update(sheetColumns)
        .set({
          isActive: false,
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(sheetColumns.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'shipments',
        action: 'DELETE_SHEET_COLUMN',
        entityType: 'sheet_columns',
        entityId: id,
        oldValues: existing,
        req,
      });

      return deleted;
    });
  } catch (err) {
    sanitizeCargoDbError('deleteSheetColumn', err);
  }
}

export async function bulkUpdateShipmentDate(
  actor: AuthContextUser,
  input: {
    sheetType: 'MAIN_CARGO' | 'REGISTRATION';
    fromDate: string;
    toDate: string;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor);
    const fromDate = input.fromDate.trim().slice(0, 10);
    const toDate = input.toDate.trim().slice(0, 10);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      throw new AppError(400, 'Dates must be in YYYY-MM-DD format.');
    }
    if (fromDate === toDate) {
      return { updatedCount: 0, fromDate, toDate };
    }

    return await db.transaction(async (tx) => {
      const conds = [
        eq(shipments.sheetType, input.sheetType),
        eq(shipments.shipmentDate, fromDate),
        isNull(shipments.deletedAt),
      ];
      if (scope.scopedBranchId !== null) {
        conds.push(eq(shipments.branchId, scope.scopedBranchId));
      }

      const updated = await tx
        .update(shipments)
        .set({
          shipmentDate: toDate,
          version: sql`${shipments.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(...conds))
        .returning({ id: shipments.id });

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: scope.scopedBranchId ?? actor.branchId,
        module: 'shipments',
        action: 'BULK_UPDATE_SHIPMENT_DATE',
        entityType: 'shipments',
        entityId: 0,
        oldValues: { sheetType: input.sheetType, shipmentDate: fromDate },
        newValues: { sheetType: input.sheetType, shipmentDate: toDate, updatedCount: updated.length },
        req,
      });

      return { updatedCount: updated.length, fromDate, toDate };
    });
  } catch (err) {
    sanitizeCargoDbError('bulkUpdateShipmentDate', err);
  }
}

export interface PublicVerificationResponse {
  found: true;
  kind: 'SHIPMENT' | 'INVOICE' | 'RECEIPT' | 'QUOTATION' | 'MANIFEST' | 'TICKET';
  code: string;
  verifiedAt: string;
  title: string;
  subtitle: string;
  status: string;
  badgeTone: 'emerald' | 'amber' | 'rose' | 'navy';
  route?: { origin: string; destination: string };
  progressStep?: 0 | 1 | 2 | 3;
  serviceLabel?: string;
  summaryFields: Array<{ label: string; value: string }>;
  lineItems: Array<{ code?: string; label: string; meta: string; status: string }>;
  history: Array<{ id: number; status: string; location: string; notes: string; createdAt: string }>;
  company: {
    companyName: string;
    tagline: string;
    phonePrimary: string;
    whatsapp: string;
    address: string;
  };
}

export async function publicVerifyDocument(rawCode: string): Promise<PublicVerificationResponse> {
  try {
    const clean = normalizeVerificationCode(rawCode);
    if (!clean || clean.length < 3) {
      throw new AppError(400, 'Please provide a valid GALEYR reference code to verify.');
    }

    const kindHint = classifyVerificationCode(clean);
    if (kindHint === 'PREVIEW_MANIFEST') {
      throw new AppError(
        404,
        `"${clean}" is an unsaved Manifest Preview. Save the Manifest in GALEYR ERP to generate a verifiable MNF code.`
      );
    }

    const [companyRow] = await db
      .select({
        companyName: companySettings.companyName,
        tagline: companySettings.tagline,
        phonePrimary: companySettings.phonePrimary,
        whatsapp: companySettings.whatsapp,
        address: companySettings.address,
      })
      .from(companySettings)
      .where(eq(companySettings.singletonKey, 'DEFAULT'))
      .limit(1);

    const company = companyRow
      ? {
          ...companyRow,
          whatsapp: companyRow.whatsapp || '+252674222042',
        }
      : {
          companyName: 'GALEYR Tours & Travel Agency LTD',
          tagline: 'Air Tickets & Cargo Logistics',
          phonePrimary: 'LINE 512096 | 063-4100266',
          whatsapp: '+252674222042',
          address: 'Hargeisa, Somaliland',
        };
    const verifiedAt = new Date().toISOString();

    const tryShipment = async (): Promise<PublicVerificationResponse | null> => {
      const [shipment] = await db
        .select()
        .from(shipments)
        .where(and(ilike(shipments.cargoNumber, clean), isNull(shipments.deletedAt)))
        .limit(1);
      if (!shipment || !shipment.publicTrackingEnabled) return null;

      const history = await db
        .select({
          id: shipmentStatusHistory.id,
          status: shipmentStatusHistory.status,
          location: shipmentStatusHistory.location,
          notes: shipmentStatusHistory.notes,
          createdAt: shipmentStatusHistory.createdAt,
        })
        .from(shipmentStatusHistory)
        .where(eq(shipmentStatusHistory.shipmentId, shipment.id))
        .orderBy(desc(shipmentStatusHistory.createdAt));

      const bal = Number(shipment.balanceDue || 0);
      const billingDisplay = shipment.isFree
        ? 'Paid (Complimentary)'
        : bal <= 0
        ? `Paid ($${Number(shipment.totalAmount || 0).toFixed(2)})`
        : `Balance Due ($${bal.toFixed(2)})`;

      const originCity = (shipment.originCity || 'ORIGIN').trim();
      const destinationCity = (shipment.destinationCity || 'HUB').trim();
      const progressStep = computeShipmentProgressStep({
        goodsStatus: shipment.goodsStatus,
        status: shipment.status,
        dispatched: shipment.dispatched,
      });
      const publicStatus = formatPublicStatusLabel(shipment.goodsStatus || shipment.status);

      return {
        found: true,
        kind: 'SHIPMENT',
        code: shipment.cargoNumber,
        verifiedAt,
        title: 'Cargo Shipment Tracking',
        subtitle: 'GALEYR Express Cargo Service',
        status: publicStatus,
        badgeTone: progressStep === 3 ? 'emerald' : progressStep === 2 ? 'navy' : 'amber',
        route: { origin: originCity, destination: destinationCity },
        progressStep,
        serviceLabel: shipment.sheetType === 'REGISTRATION' ? 'Outgoing Air/Road Cargo' : 'Standard Cargo Delivery',
        summaryFields: [
          { label: 'Tracking Number', value: shipment.cargoNumber },
          { label: 'Shipment Date', value: shipment.shipmentDate || shipment.createdAt.toISOString().slice(0, 10) },
          {
            label: 'Weight & Pieces',
            value: `${Number(shipment.totalWeight || 0).toFixed(2)} kg · ${shipment.packagesCount} ${shipment.packagesCount === 1 ? 'pc' : 'pcs'}`,
          },
          { label: 'Contents', value: shipment.itemDescription || 'General Cargo' },
          { label: 'Payment Status', value: billingDisplay },
          {
            label: 'Recipient',
            value: `${maskNameForPublic(shipment.receiverName)} ${maskPhoneForPublic(shipment.receiverPhone)}`.trim(),
          },
          {
            label: 'Condition',
            value: shipment.cargoCondition || 'Good',
          },
          {
            label: 'Dispatched',
            value: shipment.dispatchedAt
              ? shipment.dispatchedAt.toISOString().slice(0, 16).replace('T', ' ')
              : progressStep === 3
              ? 'Completed'
              : 'Scheduled',
          },
        ],
        lineItems: [],
        history: history.map((h) => ({
          id: h.id,
          status: formatPublicStatusLabel(h.status),
          location: h.location || destinationCity,
          notes: sanitizePublicTrackingNote(h.notes),
          createdAt: h.createdAt.toISOString(),
        })),
        company,
      };
    };

    const tryInvoice = async (): Promise<PublicVerificationResponse | null> => {
      const [inv] = await db
        .select()
        .from(invoices)
        .where(and(ilike(invoices.invoiceNumber, clean), isNull(invoices.deletedAt)))
        .limit(1);
      if (!inv) return null;

      let linkedShipment: typeof shipments.$inferSelect | undefined;
      if (inv.shipmentId) {
        const [s] = await db.select().from(shipments).where(eq(shipments.id, inv.shipmentId)).limit(1);
        linkedShipment = s;
      }

      const bal = Number(inv.balanceDue || 0);
      const isFree = linkedShipment?.isFree || false;

      return {
        found: true,
        kind: 'INVOICE',
        code: inv.invoiceNumber,
        verifiedAt,
        title: 'Official Cargo Invoice',
        subtitle: linkedShipment
          ? `Linked Shipment: ${linkedShipment.cargoNumber}`
          : 'GALEYR Official Billing Document',
        status: isFree ? 'Paid (Complimentary)' : formatPublicStatusLabel(inv.status),
        badgeTone: isFree || inv.status === 'PAID' ? 'emerald' : inv.status === 'CANCELLED' ? 'rose' : 'amber',
        route: linkedShipment
          ? {
              origin: (linkedShipment.originCity || 'ORIGIN').trim(),
              destination: (linkedShipment.destinationCity || 'HUB').trim(),
            }
          : undefined,
        summaryFields: [
          { label: 'Invoice Number', value: inv.invoiceNumber },
          { label: 'Issue Date', value: inv.issueDate.toISOString().slice(0, 10) },
          {
            label: 'Shipment Reference',
            value: linkedShipment ? linkedShipment.cargoNumber : '—',
          },
          { label: 'Total Amount', value: isFree ? 'Complimentary' : `$${Number(inv.totalAmount).toFixed(2)}` },
          { label: 'Amount Paid', value: `$${Number(inv.amountPaid).toFixed(2)}` },
          {
            label: 'Balance Due',
            value: isFree ? '$0.00' : `$${bal.toFixed(2)}`,
          },
          {
            label: 'Recipient',
            value: linkedShipment ? maskNameForPublic(linkedShipment.receiverName) : '—',
          },
          {
            label: 'Weight & Pieces',
            value: linkedShipment
              ? `${Number(linkedShipment.totalWeight || 0).toFixed(2)} kg · ${linkedShipment.packagesCount} pcs`
              : '—',
          },
        ],
        lineItems: [],
        history: [],
        company,
      };
    };

    const tryReceipt = async (): Promise<PublicVerificationResponse | null> => {
      const [rct] = await db
        .select()
        .from(receipts)
        .where(and(ilike(receipts.receiptNumber, clean), isNull(receipts.deletedAt)))
        .limit(1);

      if (rct) {
        return {
          found: true,
          kind: 'RECEIPT',
          code: rct.receiptNumber,
          verifiedAt,
          title: 'Verified Official Payment Receipt',
          subtitle: 'GALEYR Receipt / Voucher Confirmation',
          status: rct.isVoided ? 'VOIDED' : 'OFFICIAL RECEIPT VERIFIED',
          badgeTone: rct.isVoided ? 'rose' : 'emerald',
          summaryFields: [
            { label: 'Receipt Number', value: rct.receiptNumber },
            { label: 'Receipt Date', value: rct.receiptDate.toISOString().slice(0, 10) },
            { label: 'Amount Received', value: `$${Number(rct.amount).toFixed(2)}` },
            { label: 'Payment Method', value: rct.paymentMethod },
            {
              label: 'Payer / Customer (Masked)',
              value: `${maskNameForPublic(rct.payerName || rct.customerName)} ${maskPhoneForPublic(rct.customerPhone)}`.trim(),
            },
            { label: 'Details', value: rct.description || 'Cargo Payment Receipt' },
          ],
          lineItems: [],
          history: [],
          company,
        };
      }

      // Also check passenger ticket payment receipts (RCT-...)
      const [ticketPay] = await db
        .select()
        .from(passengerTicketPayments)
        .where(ilike(passengerTicketPayments.receiptNumber, clean))
        .limit(1);

      if (!ticketPay) return null;

      const [ticket] = await db
        .select()
        .from(passengerTickets)
        .where(eq(passengerTickets.id, ticketPay.ticketId))
        .limit(1);

      return {
        found: true,
        kind: 'RECEIPT',
        code: ticketPay.receiptNumber,
        verifiedAt,
        title: 'Verified Ticket Payment Receipt',
        subtitle: ticket ? `Ticket Ref: ${ticket.ticketCode}` : 'Passenger Ticket Payment',
        status: 'OFFICIAL RECEIPT VERIFIED',
        badgeTone: 'emerald',
        summaryFields: [
          { label: 'Receipt Number', value: ticketPay.receiptNumber },
          { label: 'Payment Number', value: ticketPay.paymentNumber },
          { label: 'Payment Date', value: ticketPay.paidAt.toISOString().slice(0, 10) },
          { label: 'Amount Received', value: `$${Number(ticketPay.amount).toFixed(2)}` },
          { label: 'Payment Method', value: ticketPay.method },
          {
            label: 'Passenger (Masked)',
            value: ticket ? maskNameForPublic(ticket.passengerName) : '—',
          },
        ],
        lineItems: [],
        history: [],
        company,
      };
    };

    const tryQuotation = async (): Promise<PublicVerificationResponse | null> => {
      const [qtn] = await db
        .select()
        .from(quotations)
        .where(and(ilike(quotations.quotationNumber, clean), isNull(quotations.deletedAt)))
        .limit(1);
      if (!qtn) return null;

      return {
        found: true,
        kind: 'QUOTATION',
        code: qtn.quotationNumber,
        verifiedAt,
        title: 'Official Price Quotation',
        subtitle: 'GALEYR Cargo Cost Estimate',
        status: formatPublicStatusLabel(qtn.status),
        badgeTone: qtn.status === 'CONVERTED' || qtn.status === 'ACCEPTED' ? 'emerald' : 'navy',
        route: {
          origin: (qtn.originCity || 'ORIGIN').trim(),
          destination: (qtn.destinationCity || 'HUB').trim(),
        },
        summaryFields: [
          { label: 'Quotation Number', value: qtn.quotationNumber },
          { label: 'Customer', value: maskNameForPublic(qtn.customerName) },
          {
            label: 'Weight & Pieces',
            value: `${Number(qtn.weightKg).toFixed(2)} kg · ${qtn.packagesCount} pcs`,
          },
          { label: 'Estimated Total', value: `$${Number(qtn.totalAmount).toFixed(2)}` },
          { label: 'Valid Until', value: qtn.validUntil || '—' },
        ],
        lineItems: [],
        history: [],
        company,
      };
    };

    const tryManifest = async (): Promise<PublicVerificationResponse | null> => {
      const [mnf] = await db
        .select()
        .from(cargoManifests)
        .where(and(ilike(cargoManifests.manifestNumber, clean), isNull(cargoManifests.deletedAt)))
        .limit(1);
      if (!mnf) return null;

      const ids = Array.isArray(mnf.shipmentIds) ? mnf.shipmentIds.slice(0, 60) : [];
      const rows = ids.length
        ? await db
            .select({
              cargoNumber: shipments.cargoNumber,
              destinationCity: shipments.destinationCity,
              totalWeight: shipments.totalWeight,
              balanceDue: shipments.balanceDue,
              isFree: shipments.isFree,
              goodsStatus: shipments.goodsStatus,
            })
            .from(shipments)
            .where(and(inArray(shipments.id, ids), isNull(shipments.deletedAt)))
        : [];

      return {
        found: true,
        kind: 'MANIFEST',
        code: mnf.manifestNumber,
        verifiedAt,
        title: 'Official Cargo Manifest',
        subtitle: mnf.routeLabel,
        status: `${mnf.totalParcels} Parcels Verified`,
        badgeTone: 'navy',
        summaryFields: [
          { label: 'Manifest Number', value: mnf.manifestNumber },
          { label: 'Date Issued', value: mnf.dateIssued },
          { label: 'Period', value: `${mnf.periodStart} to ${mnf.periodEnd}` },
          { label: 'Route', value: mnf.routeLabel },
          { label: 'Total Parcels', value: String(mnf.totalParcels) },
          { label: 'Total Weight', value: `${Number(mnf.totalWeightKg).toFixed(1)} kg` },
          {
            label: 'Balance Summary',
            value: `$${Number(mnf.totalOutstandingBalance).toFixed(2)}`,
          },
          { label: 'Verification', value: 'Confirmed Official Record' },
        ],
        lineItems: rows.map((r) => ({
          code: r.cargoNumber,
          label: `${r.cargoNumber} · ${r.destinationCity || 'HUB'}`,
          meta: `${Number(r.totalWeight || 0).toFixed(1)} kg`,
          status: r.isFree
            ? 'Complimentary'
            : Number(r.balanceDue || 0) <= 0
            ? 'Paid'
            : `Bal $${Number(r.balanceDue).toFixed(2)}`,
        })),
        history: [],
        company,
      };
    };

    const tryTicket = async (): Promise<PublicVerificationResponse | null> => {
      const [tkt] = await db
        .select()
        .from(passengerTickets)
        .where(and(ilike(passengerTickets.ticketCode, clean), isNull(passengerTickets.deletedAt)))
        .limit(1);
      if (!tkt) return null;

      return {
        found: true,
        kind: 'TICKET',
        code: tkt.ticketCode,
        verifiedAt,
        title: 'Air Passenger Ticket',
        subtitle: 'GALEYR Air Tickets & Travel',
        status: formatPublicStatusLabel(tkt.paymentStatus),
        badgeTone: tkt.paymentStatus === 'PAID' ? 'emerald' : 'amber',
        route: {
          origin: (tkt.departureCity || 'ORIGIN').trim(),
          destination: (tkt.destination || 'DEST').trim(),
        },
        summaryFields: [
          { label: 'Ticket Code', value: tkt.ticketCode },
          { label: 'Passenger', value: maskNameForPublic(tkt.passengerName) },
          { label: 'Airline & PNR', value: `${tkt.airline || 'Carrier'} · ${tkt.bookingReference || '—'}` },
          { label: 'Flight Date', value: tkt.flightDate || tkt.registrationDate },
          { label: 'Ticket Fare', value: `$${Number(tkt.ticketPrice).toFixed(2)}` },
          { label: 'Amount Paid', value: `$${Number(tkt.amountPaid).toFixed(2)}` },
          { label: 'Balance Due', value: `$${Number(tkt.balanceDue).toFixed(2)}` },
        ],
        lineItems: [],
        history: [],
        company,
      };
    };

    const orderedCheckers: Array<() => Promise<PublicVerificationResponse | null>> =
      kindHint === 'INVOICE'
        ? [tryInvoice, tryShipment]
        : kindHint === 'RECEIPT'
        ? [tryReceipt]
        : kindHint === 'QUOTATION'
        ? [tryQuotation]
        : kindHint === 'MANIFEST'
        ? [tryManifest]
        : kindHint === 'TICKET'
        ? [tryTicket]
        : [tryShipment, tryInvoice, tryReceipt, tryQuotation, tryManifest, tryTicket];

    for (const check of orderedCheckers) {
      const hit = await check();
      if (hit) return hit;
    }

    throw new AppError(404, `No verified GALEYR document or shipment found for "${clean}".`);
  } catch (err) {
    sanitizeCargoDbError('publicVerifyDocument', err);
  }
}
