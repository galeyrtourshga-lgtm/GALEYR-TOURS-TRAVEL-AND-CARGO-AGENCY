import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { db } from '../db/index.ts';
import {
  branches,
  cargoManifests,
  cargoTransfers,
  customers,
  expenses,
  passengerTicketPayments,
  passengerTickets,
  pricingRuleHistory,
  pricingRules,
  quotations,
  shipments,
  shipmentStatusHistory,
} from '../db/schema.ts';
import type { AuthContextUser } from '../middleware/auth.middleware.ts';
import { writeAuditLog } from './audit.service.ts';
import { createRegistrationShipment } from './cargo.service.ts';
import { generateNextNumber } from './numbering.service.ts';
import { AppError } from './phase1.service.ts';
import { resolveBranchScope } from '../utils/phase1Logic.ts';
import {
  calculateEnginePrice,
  computeExpenseLedgerSummary,
  computeManifestSummary,
  derivePaymentSummary,
  roundMoney,
  type DbPricingUnit,
} from '../utils/erpLogic.ts';

function sanitizeModuleError(context: string, err: unknown): never {
  console.error(`${context}:`, err);
  if (err instanceof AppError) throw err;
  const pgCode = (err as { code?: string } | undefined)?.code;
  if (pgCode === '23505') {
    throw new AppError(409, 'A record with the same unique code or number already exists.');
  }
  if (pgCode === '23503') {
    throw new AppError(400, 'Referenced shipment, customer, or branch does not exist.');
  }
  throw new AppError(500, 'Database operation failed.');
}

// ============================================================================
// 1. CARGO PRICE LIST & PRICING ENGINE
// ============================================================================

export async function listPricingRules(query: {
  destination?: string;
  itemCategory?: string;
  search?: string;
  activeOnly?: boolean;
}) {
  try {
    const conds = [isNull(pricingRules.deletedAt)];
    if (query.activeOnly) {
      conds.push(eq(pricingRules.active, true));
    }
    if (query.destination && query.destination !== 'ALL') {
      conds.push(ilike(pricingRules.destination, query.destination.trim()));
    }
    if (query.itemCategory && query.itemCategory !== 'ALL') {
      conds.push(ilike(pricingRules.itemCategory, query.itemCategory.trim()));
    }
    if (query.search?.trim()) {
      const p = `%${query.search.trim()}%`;
      conds.push(
        or(
          ilike(pricingRules.itemCode, p),
          ilike(pricingRules.itemName, p),
          ilike(pricingRules.itemCategory, p),
          ilike(pricingRules.destination, p)
        )!
      );
    }

    const items = await db
      .select()
      .from(pricingRules)
      .where(and(...conds))
      .orderBy(asc(pricingRules.destination), asc(pricingRules.itemCategory), asc(pricingRules.itemCode));

    const destinations = Array.from(new Set(items.map((r) => r.destination))).sort();
    const categories = Array.from(new Set(items.map((r) => r.itemCategory))).sort();

    return { items, total: items.length, destinations, categories };
  } catch (err) {
    sanitizeModuleError('listPricingRules', err);
  }
}

export async function getPricingRuleHistory(ruleId: number) {
  try {
    return await db
      .select()
      .from(pricingRuleHistory)
      .where(eq(pricingRuleHistory.pricingRuleId, ruleId))
      .orderBy(desc(pricingRuleHistory.version), desc(pricingRuleHistory.createdAt));
  } catch (err) {
    sanitizeModuleError('getPricingRuleHistory', err);
  }
}

export async function createPricingRule(
  actor: AuthContextUser,
  input: {
    itemCode: string;
    itemCategory: string;
    itemName: string;
    destination: string;
    pricingUnit: DbPricingUnit;
    unitRate: number;
    minCharge?: number;
    handlingFee?: number;
    bulkDiscountPct?: number;
    handlingNotes?: string;
    active?: boolean;
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(pricingRules)
        .values({
          itemCode: input.itemCode.trim().toUpperCase(),
          itemCategory: input.itemCategory.trim(),
          itemName: input.itemName.trim(),
          destination: input.destination.trim().toUpperCase(),
          pricingUnit: input.pricingUnit,
          unitRate: Math.max(0, Number(input.unitRate) || 0).toFixed(2),
          minCharge: Math.max(0, Number(input.minCharge) || 0).toFixed(2),
          handlingFee: Math.max(0, Number(input.handlingFee) || 0).toFixed(2),
          bulkDiscountPct: Math.min(100, Math.max(0, Number(input.bulkDiscountPct) || 0)).toFixed(2),
          handlingNotes: (input.handlingNotes || '').trim(),
          active: input.active ?? true,
        })
        .returning();

      await tx.insert(pricingRuleHistory).values({
        pricingRuleId: created.id,
        itemCode: created.itemCode,
        destination: created.destination,
        pricingUnit: created.pricingUnit,
        unitRate: created.unitRate,
        minCharge: created.minCharge,
        handlingFee: created.handlingFee,
        version: created.version,
        changeReason: 'Initial rate created',
        changedBy: actor.id,
      });

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'pricing',
        action: 'CREATE_PRICING_RULE',
        entityType: 'pricing_rules',
        entityId: created.id,
        newValues: created,
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeModuleError('createPricingRule', err);
  }
}

export async function updatePricingRule(
  actor: AuthContextUser,
  id: number,
  input: {
    itemCategory?: string;
    itemName?: string;
    destination?: string;
    pricingUnit?: DbPricingUnit;
    unitRate?: number;
    minCharge?: number;
    handlingFee?: number;
    bulkDiscountPct?: number;
    handlingNotes?: string;
    active?: boolean;
    changeReason?: string;
    version: number;
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(pricingRules)
        .where(and(eq(pricingRules.id, id), isNull(pricingRules.deletedAt)))
        .limit(1);

      if (!existing) throw new AppError(404, 'Pricing rule not found');
      if (existing.version !== input.version) {
        throw new AppError(409, 'Pricing rule was modified concurrently. Refresh and retry.');
      }

      const [updated] = await tx
        .update(pricingRules)
        .set({
          itemCategory: input.itemCategory ? input.itemCategory.trim() : existing.itemCategory,
          itemName: input.itemName ? input.itemName.trim() : existing.itemName,
          destination: input.destination
            ? input.destination.trim().toUpperCase()
            : existing.destination,
          pricingUnit: input.pricingUnit ?? existing.pricingUnit,
          unitRate:
            input.unitRate !== undefined
              ? Math.max(0, Number(input.unitRate) || 0).toFixed(2)
              : existing.unitRate,
          minCharge:
            input.minCharge !== undefined
              ? Math.max(0, Number(input.minCharge) || 0).toFixed(2)
              : existing.minCharge,
          handlingFee:
            input.handlingFee !== undefined
              ? Math.max(0, Number(input.handlingFee) || 0).toFixed(2)
              : existing.handlingFee,
          bulkDiscountPct:
            input.bulkDiscountPct !== undefined
              ? Math.min(100, Math.max(0, Number(input.bulkDiscountPct) || 0)).toFixed(2)
              : existing.bulkDiscountPct,
          handlingNotes:
            input.handlingNotes !== undefined
              ? input.handlingNotes.trim()
              : existing.handlingNotes,
          active: input.active !== undefined ? input.active : existing.active,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(pricingRules.id, id), eq(pricingRules.version, input.version)))
        .returning();

      if (!updated) throw new AppError(409, 'Concurrent pricing update conflict.');

      await tx.insert(pricingRuleHistory).values({
        pricingRuleId: updated.id,
        itemCode: updated.itemCode,
        destination: updated.destination,
        pricingUnit: updated.pricingUnit,
        unitRate: updated.unitRate,
        minCharge: updated.minCharge,
        handlingFee: updated.handlingFee,
        version: updated.version,
        changeReason: (input.changeReason || 'Tariff update').trim(),
        changedBy: actor.id,
      });

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'pricing',
        action: 'UPDATE_PRICING_RULE',
        entityType: 'pricing_rules',
        entityId: updated.id,
        oldValues: existing,
        newValues: updated,
        req,
      });

      return updated;
    });
  } catch (err) {
    sanitizeModuleError('updatePricingRule', err);
  }
}

export async function softDeletePricingRule(actor: AuthContextUser, id: number, req: Request) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(pricingRules)
        .where(and(eq(pricingRules.id, id), isNull(pricingRules.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Pricing rule not found');

      const [deleted] = await tx
        .update(pricingRules)
        .set({ deletedAt: new Date(), active: false, updatedAt: new Date() })
        .where(eq(pricingRules.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'pricing',
        action: 'DELETE_PRICING_RULE',
        entityType: 'pricing_rules',
        entityId: id,
        oldValues: existing,
        req,
      });

      return deleted;
    });
  } catch (err) {
    sanitizeModuleError('softDeletePricingRule', err);
  }
}

export async function calculatePricingQuote(input: {
  ruleId?: number;
  itemCategory?: string;
  destination?: string;
  weightKg: number;
  quantity: number;
  manualAdjustment?: number;
  discountPct?: number;
}) {
  try {
    let rule;
    if (input.ruleId) {
      const [found] = await db
        .select()
        .from(pricingRules)
        .where(and(eq(pricingRules.id, input.ruleId), isNull(pricingRules.deletedAt)))
        .limit(1);
      rule = found;
    } else if (input.itemCategory && input.destination) {
      const [found] = await db
        .select()
        .from(pricingRules)
        .where(
          and(
            ilike(pricingRules.itemCategory, input.itemCategory.trim()),
            ilike(pricingRules.destination, input.destination.trim()),
            eq(pricingRules.active, true),
            isNull(pricingRules.deletedAt)
          )
        )
        .limit(1);
      rule = found;
    }

    if (!rule) {
      throw new AppError(404, 'No active pricing rule matches the selected category and destination.');
    }

    const quote = calculateEnginePrice({
      rule: {
        id: rule.id,
        pricingUnit: rule.pricingUnit,
        unitRate: Number(rule.unitRate),
        minCharge: Number(rule.minCharge),
        handlingFee: Number(rule.handlingFee),
        bulkDiscountPct: Number(rule.bulkDiscountPct),
      },
      weightKg: input.weightKg,
      quantity: input.quantity,
      manualAdjustment: input.manualAdjustment,
      discountPct: input.discountPct,
    });

    return { rule, quote };
  } catch (err) {
    sanitizeModuleError('calculatePricingQuote', err);
  }
}

// ============================================================================
// 2. DAY-TO-DAY EXPENSES
// ============================================================================

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export async function listExpenses(
  actor: AuthContextUser,
  query: {
    dateFrom?: string;
    dateTo?: string;
    recordedByName?: string;
    category?: string;
    branchId?: string;
    paymentMethod?: string;
    shipmentId?: number;
    search?: string;
  }
) {
  try {
    const scope = resolveBranchScope(actor, query.branchId);
    if (!scope.allowed) throw new AppError(403, 'Access denied for selected branch');

    const conds = [isNull(expenses.deletedAt)];
    if (scope.scopedBranchId !== null) {
      conds.push(eq(expenses.branchId, scope.scopedBranchId));
    }
    if (query.recordedByName && query.recordedByName !== 'ALL') {
      conds.push(ilike(expenses.recordedByName, `%${query.recordedByName.trim()}%`));
    }
    if (query.category && query.category !== 'ALL') {
      conds.push(ilike(expenses.category, query.category.trim()));
    }
    if (query.paymentMethod && query.paymentMethod !== 'ALL') {
      conds.push(
        eq(
          expenses.paymentMethod,
          query.paymentMethod as 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD'
        )
      );
    }
    if (query.shipmentId) {
      conds.push(eq(expenses.shipmentId, query.shipmentId));
    }
    if (query.dateFrom) {
      conds.push(sql`date(${expenses.expenseDate}) >= ${query.dateFrom}`);
    }
    if (query.dateTo) {
      conds.push(sql`date(${expenses.expenseDate}) <= ${query.dateTo}`);
    }
    if (query.search?.trim()) {
      const p = `%${query.search.trim()}%`;
      conds.push(
        or(
          ilike(expenses.expenseNumber, p),
          ilike(expenses.description, p),
          ilike(expenses.category, p),
          ilike(expenses.recordedByName, p),
          ilike(expenses.routeLabel, p),
          ilike(expenses.receiptRef, p)
        )!
      );
    }

    const items = await db
      .select({
        id: expenses.id,
        expenseNumber: expenses.expenseNumber,
        branchId: expenses.branchId,
        branchName: branches.name,
        shipmentId: expenses.shipmentId,
        cargoNumber: shipments.cargoNumber,
        category: expenses.category,
        description: expenses.description,
        amount: expenses.amount,
        paymentMethod: expenses.paymentMethod,
        expenseDate: expenses.expenseDate,
        expenseDay: expenses.expenseDay,
        recordedByName: expenses.recordedByName,
        routeLabel: expenses.routeLabel,
        receiptRef: expenses.receiptRef,
        notes: expenses.notes,
        status: expenses.status,
        version: expenses.version,
        createdAt: expenses.createdAt,
      })
      .from(expenses)
      .leftJoin(branches, eq(expenses.branchId, branches.id))
      .leftJoin(shipments, eq(expenses.shipmentId, shipments.id))
      .where(and(...conds))
      .orderBy(desc(expenses.expenseDate), desc(expenses.id))
      .limit(500);

    const summary = computeExpenseLedgerSummary(
      items.map((item) => ({
        amount: item.amount,
        recordedByName: item.recordedByName,
        category: item.category,
        expenseDate: item.expenseDate,
        branchName: item.branchName,
      }))
    );

    return { items, summary };
  } catch (err) {
    sanitizeModuleError('listExpenses', err);
  }
}

export async function createExpense(
  actor: AuthContextUser,
  input: {
    branchId?: number;
    shipmentId?: number | null;
    category: string;
    description: string;
    amount: number;
    paymentMethod?: 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD';
    expenseDate?: string;
    recordedByName: string;
    routeLabel?: string;
    receiptRef?: string;
    notes?: string;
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

      if (input.shipmentId) {
        const [linkedShip] = await tx
          .select({ id: shipments.id, branchId: shipments.branchId })
          .from(shipments)
          .where(and(eq(shipments.id, input.shipmentId), isNull(shipments.deletedAt)))
          .limit(1);
        if (!linkedShip) throw new AppError(404, 'Referenced shipment not found');
        if (!resolveBranchScope(actor, linkedShip.branchId).allowed) {
          throw new AppError(403, 'Access denied for referenced shipment branch');
        }
      }

      const num = await generateNextNumber(tx, 'EXPENSE');
      const dt = input.expenseDate ? new Date(`${input.expenseDate.slice(0, 10)}T12:00:00Z`) : new Date();
      const validDate = Number.isNaN(dt.getTime()) ? new Date() : dt;
      const expenseDay = WEEKDAYS[validDate.getUTCDay()];

      const [created] = await tx
        .insert(expenses)
        .values({
          expenseNumber: num.formatted,
          branchId: resolvedBranchId,
          shipmentId: input.shipmentId || null,
          category: input.category.trim(),
          description: input.description.trim(),
          amount: roundMoney(Math.max(0.01, Number(input.amount) || 0)).toFixed(2),
          paymentMethod: input.paymentMethod || 'CASH',
          expenseDate: validDate,
          expenseDay,
          recordedByName: input.recordedByName.trim(),
          routeLabel: (input.routeLabel || '').trim(),
          receiptRef: (input.receiptRef || '').trim(),
          notes: (input.notes || '').trim(),
          status: 'APPROVED',
          createdBy: actor.id,
          approvedBy: actor.id,
          approvedAt: new Date(),
        })
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: resolvedBranchId,
        module: 'expenses',
        action: 'CREATE_EXPENSE',
        entityType: 'expenses',
        entityId: created.id,
        newValues: created,
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeModuleError('createExpense', err);
  }
}

export async function updateExpense(
  actor: AuthContextUser,
  id: number,
  input: {
    branchId?: number;
    category?: string;
    description?: string;
    amount?: number;
    paymentMethod?: 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD';
    expenseDate?: string;
    recordedByName?: string;
    routeLabel?: string;
    receiptRef?: string;
    notes?: string;
    version: number;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor);
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(expenses)
        .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Expense record not found');
      if (scope.scopedBranchId !== null && existing.branchId !== scope.scopedBranchId) {
        throw new AppError(403, 'Access denied for this branch expense');
      }
      if (existing.version !== input.version) {
        throw new AppError(409, 'Expense modified concurrently. Reload and retry.');
      }
      if (input.branchId !== undefined && !resolveBranchScope(actor, input.branchId).allowed) {
        throw new AppError(403, 'Access denied: Cannot reassign expense to another branch.');
      }

      let nextDate = existing.expenseDate;
      let nextDay = existing.expenseDay;
      if (input.expenseDate) {
        const dt = new Date(`${input.expenseDate.slice(0, 10)}T12:00:00Z`);
        if (!Number.isNaN(dt.getTime())) {
          nextDate = dt;
          nextDay = WEEKDAYS[dt.getUTCDay()];
        }
      }

      const [updated] = await tx
        .update(expenses)
        .set({
          branchId: input.branchId ?? existing.branchId,
          category: input.category ? input.category.trim() : existing.category,
          description: input.description ? input.description.trim() : existing.description,
          amount:
            input.amount !== undefined
              ? roundMoney(Math.max(0.01, Number(input.amount) || 0)).toFixed(2)
              : existing.amount,
          paymentMethod: input.paymentMethod ?? existing.paymentMethod,
          expenseDate: nextDate,
          expenseDay: nextDay,
          recordedByName: input.recordedByName ? input.recordedByName.trim() : existing.recordedByName,
          routeLabel: input.routeLabel !== undefined ? input.routeLabel.trim() : existing.routeLabel,
          receiptRef: input.receiptRef !== undefined ? input.receiptRef.trim() : existing.receiptRef,
          notes: input.notes !== undefined ? input.notes.trim() : existing.notes,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(expenses.id, id), eq(expenses.version, input.version)))
        .returning();

      if (!updated) throw new AppError(409, 'Concurrent expense update conflict');

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: updated.branchId,
        module: 'expenses',
        action: 'UPDATE_EXPENSE',
        entityType: 'expenses',
        entityId: id,
        oldValues: existing,
        newValues: updated,
        req,
      });

      return updated;
    });
  } catch (err) {
    sanitizeModuleError('updateExpense', err);
  }
}

export async function softDeleteExpense(actor: AuthContextUser, id: number, req: Request) {
  try {
    const scope = resolveBranchScope(actor);
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(expenses)
        .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Expense record not found');
      if (scope.scopedBranchId !== null && existing.branchId !== scope.scopedBranchId) {
        throw new AppError(403, 'Access denied for this branch expense');
      }

      const [deleted] = await tx
        .update(expenses)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(expenses.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: existing.branchId,
        module: 'expenses',
        action: 'DELETE_EXPENSE',
        entityType: 'expenses',
        entityId: id,
        oldValues: existing,
        req,
      });

      return deleted;
    });
  } catch (err) {
    sanitizeModuleError('softDeleteExpense', err);
  }
}

// ============================================================================
// 3. GOBOLADA INTER-BRANCH TRANSFERS & REGIONAL OFFICE PERFORMANCE
// ============================================================================

export async function listCargoTransfers(
  actor: AuthContextUser,
  query: { status?: string; search?: string }
) {
  try {
    const scope = resolveBranchScope(actor);
    const branchRows = await db.select().from(branches);
    const branchMap = new Map(branchRows.map((b) => [b.id, b]));

    const conds = [];
    if (scope.scopedBranchId !== null) {
      conds.push(
        or(
          eq(cargoTransfers.fromBranchId, scope.scopedBranchId),
          eq(cargoTransfers.toBranchId, scope.scopedBranchId)
        )!
      );
    }
    if (query.status && query.status !== 'ALL') {
      conds.push(eq(cargoTransfers.transferStatus, query.status));
    }

    const rows = await db
      .select({
        id: cargoTransfers.id,
        transferNumber: cargoTransfers.transferNumber,
        shipmentId: cargoTransfers.shipmentId,
        cargoNumber: shipments.cargoNumber,
        receiverName: shipments.receiverName,
        itemDescription: shipments.itemDescription,
        totalWeight: shipments.totalWeight,
        fromBranchId: cargoTransfers.fromBranchId,
        toBranchId: cargoTransfers.toBranchId,
        vehicleOrFlight: cargoTransfers.vehicleOrFlight,
        transferStatus: cargoTransfers.transferStatus,
        dispatchedBy: cargoTransfers.dispatchedBy,
        receivedBy: cargoTransfers.receivedBy,
        dispatchedAt: cargoTransfers.dispatchedAt,
        receivedAt: cargoTransfers.receivedAt,
        notes: cargoTransfers.notes,
      })
      .from(cargoTransfers)
      .innerJoin(shipments, eq(cargoTransfers.shipmentId, shipments.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(cargoTransfers.dispatchedAt), desc(cargoTransfers.id))
      .limit(200);

    let mapped = rows.map((r) => ({
      ...r,
      fromBranchName: branchMap.get(r.fromBranchId)?.name || 'Origin Branch',
      fromCity: branchMap.get(r.fromBranchId)?.city || '',
      toBranchName: branchMap.get(r.toBranchId)?.name || 'Destination Branch',
      toCity: branchMap.get(r.toBranchId)?.city || '',
    }));

    if (query.search?.trim()) {
      const q = query.search.trim().toLowerCase();
      mapped = mapped.filter(
        (m) =>
          m.transferNumber.toLowerCase().includes(q) ||
          m.cargoNumber.toLowerCase().includes(q) ||
          m.toCity.toLowerCase().includes(q) ||
          m.fromCity.toLowerCase().includes(q) ||
          m.receiverName.toLowerCase().includes(q)
      );
    }

    return { items: mapped, total: mapped.length };
  } catch (err) {
    sanitizeModuleError('listCargoTransfers', err);
  }
}

export async function createCargoTransfer(
  actor: AuthContextUser,
  input: {
    shipmentId: number;
    fromBranchId?: number;
    toBranchId: number;
    vehicleOrFlight?: string;
    dispatchedBy?: string;
    notes?: string;
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [shipment] = await tx
        .select()
        .from(shipments)
        .where(and(eq(shipments.id, input.shipmentId), isNull(shipments.deletedAt)))
        .limit(1);
      if (!shipment) throw new AppError(404, 'Shipment not found');

      const fromBranchId = input.fromBranchId || shipment.branchId;
      if (
        !resolveBranchScope(actor, shipment.branchId).allowed ||
        !resolveBranchScope(actor, fromBranchId).allowed
      ) {
        throw new AppError(403, 'Access denied for this branch shipment transfer.');
      }
      if (fromBranchId === input.toBranchId) {
        throw new AppError(400, 'Destination branch must be different from origin branch.');
      }

      const [toBranch] = await tx
        .select()
        .from(branches)
        .where(and(eq(branches.id, input.toBranchId), isNull(branches.deletedAt)))
        .limit(1);
      if (!toBranch) throw new AppError(404, 'Destination regional branch not found');

      const trfNum = await generateNextNumber(tx, 'TRANSFER');
      const [created] = await tx
        .insert(cargoTransfers)
        .values({
          transferNumber: trfNum.formatted,
          shipmentId: shipment.id,
          fromBranchId,
          toBranchId: toBranch.id,
          vehicleOrFlight: (input.vehicleOrFlight || '').trim(),
          transferStatus: 'DISPATCHED',
          dispatchedBy: (input.dispatchedBy || actor.fullName).trim(),
          notes: (input.notes || '').trim(),
        })
        .returning();

      await tx
        .update(shipments)
        .set({
          destinationBranchId: toBranch.id,
          destinationCity: toBranch.city.toUpperCase(),
          goodsStatus: 'In Transit',
          status: 'IN_TRANSIT',
          dispatched: true,
          dispatchedAt: shipment.dispatchedAt || new Date(),
          version: shipment.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(shipments.id, shipment.id));

      await tx.insert(shipmentStatusHistory).values({
        shipmentId: shipment.id,
        status: 'IN_TRANSIT',
        location: `${toBranch.city} (${toBranch.code})`,
        notes: `Inter-branch transfer ${created.transferNumber} dispatched to ${toBranch.name}`,
        changedBy: actor.id,
      });

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: fromBranchId,
        module: 'transfers',
        action: 'CREATE_CARGO_TRANSFER',
        entityType: 'cargo_transfers',
        entityId: created.id,
        newValues: created,
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeModuleError('createCargoTransfer', err);
  }
}

export async function receiveCargoTransfer(
  actor: AuthContextUser,
  transferId: number,
  input: { receivedBy?: string; notes?: string },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(cargoTransfers)
        .where(eq(cargoTransfers.id, transferId))
        .limit(1);
      if (!transfer) throw new AppError(404, 'Transfer record not found');
      if (!resolveBranchScope(actor, transfer.toBranchId).allowed) {
        throw new AppError(
          403,
          'Access denied: Only destination branch or All-Branches staff can mark this transfer received.'
        );
      }
      if (transfer.transferStatus === 'RECEIVED') {
        throw new AppError(400, 'Transfer has already been marked as received.');
      }

      const receiver = (input.receivedBy || actor.fullName).trim();
      const [updated] = await tx
        .update(cargoTransfers)
        .set({
          transferStatus: 'RECEIVED',
          receivedBy: receiver,
          receivedAt: new Date(),
          notes: input.notes ? `${transfer.notes} · ${input.notes}`.trim() : transfer.notes,
          updatedAt: new Date(),
        })
        .where(eq(cargoTransfers.id, transferId))
        .returning();

      const [toBranch] = await tx
        .select()
        .from(branches)
        .where(eq(branches.id, transfer.toBranchId))
        .limit(1);

      const [shipment] = await tx
        .select()
        .from(shipments)
        .where(eq(shipments.id, transfer.shipmentId))
        .limit(1);

      if (shipment) {
        await tx
          .update(shipments)
          .set({
            goodsStatus: 'Arrived',
            status: 'ARRIVED',
            receivedByName: receiver,
            version: shipment.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(shipments.id, shipment.id));

        await tx.insert(shipmentStatusHistory).values({
          shipmentId: shipment.id,
          status: 'ARRIVED',
          location: toBranch?.city || shipment.destinationCity,
          notes: `Transfer ${transfer.transferNumber} received at ${toBranch?.name || 'branch'} by ${receiver}`,
          changedBy: actor.id,
        });
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: transfer.toBranchId,
        module: 'transfers',
        action: 'RECEIVE_CARGO_TRANSFER',
        entityType: 'cargo_transfers',
        entityId: transferId,
        newValues: updated,
        req,
      });

      return updated;
    });
  } catch (err) {
    sanitizeModuleError('receiveCargoTransfer', err);
  }
}

export async function getBranchPerformanceReport(actor: AuthContextUser) {
  try {
    const scope = resolveBranchScope(actor);
    const branchConds = [isNull(branches.deletedAt)];
    if (scope.scopedBranchId !== null) {
      branchConds.push(eq(branches.id, scope.scopedBranchId));
    }

    const branchList = await db
      .select()
      .from(branches)
      .where(and(...branchConds))
      .orderBy(desc(branches.isMain), asc(branches.city));

    const shipAggConds = [isNull(shipments.deletedAt)];
    if (scope.scopedBranchId !== null) {
      shipAggConds.push(eq(shipments.branchId, scope.scopedBranchId));
    }

    const shipAgg = await db
      .select({
        branchId: shipments.branchId,
        shipmentsCount: sql<number>`count(*)::int`,
        totalWeightKg: sql<string>`COALESCE(sum(${shipments.totalWeight}), 0)::text`,
        billedRevenue: sql<string>`COALESCE(sum(${shipments.totalAmount}), 0)::text`,
        collectedRevenue: sql<string>`COALESCE(sum(${shipments.amountPaid}), 0)::text`,
        balanceDue: sql<string>`COALESCE(sum(${shipments.balanceDue}), 0)::text`,
      })
      .from(shipments)
      .where(and(...shipAggConds))
      .groupBy(shipments.branchId);

    const expAggConds = [isNull(expenses.deletedAt)];
    if (scope.scopedBranchId !== null) {
      expAggConds.push(eq(expenses.branchId, scope.scopedBranchId));
    }

    const expAgg = await db
      .select({
        branchId: expenses.branchId,
        expensesCount: sql<number>`count(*)::int`,
        expensesTotal: sql<string>`COALESCE(sum(${expenses.amount}), 0)::text`,
      })
      .from(expenses)
      .where(and(...expAggConds))
      .groupBy(expenses.branchId);

    const shipMap = new Map(shipAgg.map((s) => [s.branchId, s]));
    const expMap = new Map(expAgg.map((e) => [e.branchId, e]));

    const items = branchList.map((b) => {
      const s = shipMap.get(b.id);
      const e = expMap.get(b.id);
      const billedRevenue = roundMoney(Number(s?.billedRevenue || 0));
      const collectedRevenue = roundMoney(Number(s?.collectedRevenue || 0));
      const expensesTotal = roundMoney(Number(e?.expensesTotal || 0));
      return {
        branchId: b.id,
        code: b.code,
        name: b.name,
        city: b.city,
        region: b.region,
        country: b.country,
        phone: b.phone,
        managerName: b.managerName,
        isMain: b.isMain,
        shipmentsCount: s?.shipmentsCount || 0,
        totalWeightKg: roundMoney(Number(s?.totalWeightKg || 0)),
        billedRevenue,
        collectedRevenue,
        balanceDue: roundMoney(Number(s?.balanceDue || 0)),
        expensesCount: e?.expensesCount || 0,
        expensesTotal,
        netContribution: roundMoney(collectedRevenue - expensesTotal),
      };
    });

    return { items };
  } catch (err) {
    sanitizeModuleError('getBranchPerformanceReport', err);
  }
}

// ============================================================================
// 4. PASSENGER TICKET REGISTRATION (DIB U DIWAN GELIN)
// ============================================================================

export async function listPassengerTickets(
  actor: AuthContextUser,
  query: {
    search?: string;
    paymentStatus?: string;
    flightDateFrom?: string;
    flightDateTo?: string;
    branchId?: string;
  }
) {
  try {
    const scope = resolveBranchScope(actor, query.branchId);
    if (!scope.allowed) throw new AppError(403, 'Access denied for selected branch');

    const conds = [isNull(passengerTickets.deletedAt)];
    if (scope.scopedBranchId !== null) {
      conds.push(eq(passengerTickets.branchId, scope.scopedBranchId));
    }
    if (query.paymentStatus && query.paymentStatus !== 'ALL') {
      conds.push(eq(passengerTickets.paymentStatus, query.paymentStatus));
    }
    if (query.flightDateFrom) {
      conds.push(sql`${passengerTickets.flightDate} >= ${query.flightDateFrom}`);
    }
    if (query.flightDateTo) {
      conds.push(sql`${passengerTickets.flightDate} <= ${query.flightDateTo}`);
    }
    if (query.search?.trim()) {
      const p = `%${query.search.trim()}%`;
      conds.push(
        or(
          ilike(passengerTickets.ticketCode, p),
          ilike(passengerTickets.passengerName, p),
          ilike(passengerTickets.telephone, p),
          ilike(passengerTickets.destination, p),
          ilike(passengerTickets.airline, p),
          ilike(passengerTickets.bookingReference, p)
        )!
      );
    }

    const rows = await db
      .select({
        id: passengerTickets.id,
        ticketCode: passengerTickets.ticketCode,
        branchId: passengerTickets.branchId,
        branchName: branches.name,
        registrationDate: passengerTickets.registrationDate,
        passengerName: passengerTickets.passengerName,
        telephone: passengerTickets.telephone,
        departureCity: passengerTickets.departureCity,
        destination: passengerTickets.destination,
        airline: passengerTickets.airline,
        bookingReference: passengerTickets.bookingReference,
        flightDate: passengerTickets.flightDate,
        ticketPrice: passengerTickets.ticketPrice,
        amountPaid: passengerTickets.amountPaid,
        balanceDue: passengerTickets.balanceDue,
        paymentStatus: passengerTickets.paymentStatus,
        remarks: passengerTickets.remarks,
        recordedByName: passengerTickets.recordedByName,
        version: passengerTickets.version,
        createdAt: passengerTickets.createdAt,
      })
      .from(passengerTickets)
      .leftJoin(branches, eq(passengerTickets.branchId, branches.id))
      .where(and(...conds))
      .orderBy(desc(passengerTickets.id))
      .limit(300);

    const paymentRows = await db
      .select()
      .from(passengerTicketPayments)
      .orderBy(desc(passengerTicketPayments.paidAt));

    const paymentsByTicket = new Map<number, typeof paymentRows>();
    for (const p of paymentRows) {
      const list = paymentsByTicket.get(p.ticketId) || [];
      list.push(p);
      paymentsByTicket.set(p.ticketId, list);
    }

    const items = rows.map((r) => ({
      ...r,
      payments: paymentsByTicket.get(r.id) || [],
    }));

    const summary = items.reduce(
      (acc, t) => {
        acc.totalTickets += 1;
        acc.totalBilled = roundMoney(acc.totalBilled + Number(t.ticketPrice));
        acc.totalPaid = roundMoney(acc.totalPaid + Number(t.amountPaid));
        acc.totalBalanceDue = roundMoney(acc.totalBalanceDue + Number(t.balanceDue));
        if (t.paymentStatus === 'PAID') acc.paidCount += 1;
        else if (t.paymentStatus === 'PARTIAL') acc.partialCount += 1;
        else acc.unpaidCount += 1;
        return acc;
      },
      {
        totalTickets: 0,
        totalBilled: 0,
        totalPaid: 0,
        totalBalanceDue: 0,
        paidCount: 0,
        partialCount: 0,
        unpaidCount: 0,
      }
    );

    return { items, summary };
  } catch (err) {
    sanitizeModuleError('listPassengerTickets', err);
  }
}

export async function createPassengerTicket(
  actor: AuthContextUser,
  input: {
    branchId?: number;
    registrationDate?: string;
    passengerName: string;
    telephone?: string;
    departureCity?: string;
    destination: string;
    airline?: string;
    bookingReference?: string;
    flightDate?: string;
    ticketPrice: number;
    amountPaid?: number;
    paymentMethod?: 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD';
    remarks?: string;
    recordedByName?: string;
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

      const tktNum = await generateNextNumber(tx, 'TICKET');
      const billing = derivePaymentSummary(input.ticketPrice, input.amountPaid || 0);
      const statusUpper = billing.paymentStatus.toUpperCase();

      const [created] = await tx
        .insert(passengerTickets)
        .values({
          ticketCode: tktNum.formatted,
          branchId: resolvedBranchId,
          registrationDate: input.registrationDate || new Date().toISOString().slice(0, 10),
          passengerName: input.passengerName.trim(),
          telephone: (input.telephone || '').trim(),
          departureCity: (input.departureCity || 'HARGEISA').trim().toUpperCase(),
          destination: input.destination.trim().toUpperCase(),
          airline: (input.airline || '').trim(),
          bookingReference: (input.bookingReference || '').trim().toUpperCase(),
          flightDate: (input.flightDate || '').trim(),
          ticketPrice: billing.totalAmount.toFixed(2),
          amountPaid: billing.amountPaid.toFixed(2),
          balanceDue: billing.balanceDue.toFixed(2),
          paymentStatus: statusUpper,
          remarks: (input.remarks || '').trim(),
          recordedByName: (input.recordedByName || actor.fullName).trim(),
          createdBy: actor.id,
        })
        .returning();

      let paymentRecord = null;
      if (billing.amountPaid > 0) {
        const payNum = await generateNextNumber(tx, 'PAYMENT');
        const rctNum = await generateNextNumber(tx, 'RECEIPT');
        const [payRow] = await tx
          .insert(passengerTicketPayments)
          .values({
            ticketId: created.id,
            paymentNumber: payNum.formatted,
            receiptNumber: rctNum.formatted,
            amount: billing.amountPaid.toFixed(2),
            method: input.paymentMethod || 'CASH',
            remarks: `Initial payment on registration (${created.ticketCode})`,
            receivedBy: actor.id,
          })
          .returning();
        paymentRecord = payRow;
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: resolvedBranchId,
        module: 'tickets',
        action: 'CREATE_PASSENGER_TICKET',
        entityType: 'passenger_tickets',
        entityId: created.id,
        newValues: created,
        req,
      });

      return { ticket: created, payment: paymentRecord };
    });
  } catch (err) {
    sanitizeModuleError('createPassengerTicket', err);
  }
}

export async function recordPassengerTicketPayment(
  actor: AuthContextUser,
  ticketId: number,
  input: {
    amount: number;
    method: 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD';
    remarks?: string;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor);
    const payAmt = roundMoney(Math.max(0, Number(input.amount) || 0));
    if (payAmt <= 0) throw new AppError(400, 'Payment amount must be greater than zero.');

    return await db.transaction(async (tx) => {
      const [ticket] = await tx
        .select()
        .from(passengerTickets)
        .where(and(eq(passengerTickets.id, ticketId), isNull(passengerTickets.deletedAt)))
        .limit(1);
      if (!ticket) throw new AppError(404, 'Passenger ticket not found');
      if (scope.scopedBranchId !== null && ticket.branchId !== scope.scopedBranchId) {
        throw new AppError(403, 'Access denied for this branch ticket');
      }

      const nextPaid = roundMoney(Number(ticket.amountPaid) + payAmt);
      const totalPrice = Math.max(Number(ticket.ticketPrice), nextPaid);
      const billing = derivePaymentSummary(totalPrice, nextPaid);
      const statusUpper = billing.paymentStatus.toUpperCase();

      const payNum = await generateNextNumber(tx, 'PAYMENT');
      const rctNum = await generateNextNumber(tx, 'RECEIPT');

      const [payment] = await tx
        .insert(passengerTicketPayments)
        .values({
          ticketId: ticket.id,
          paymentNumber: payNum.formatted,
          receiptNumber: rctNum.formatted,
          amount: payAmt.toFixed(2),
          method: input.method,
          remarks: (input.remarks || `Payment for ${ticket.ticketCode}`).trim(),
          receivedBy: actor.id,
        })
        .returning();

      const [updated] = await tx
        .update(passengerTickets)
        .set({
          ticketPrice: billing.totalAmount.toFixed(2),
          amountPaid: billing.amountPaid.toFixed(2),
          balanceDue: billing.balanceDue.toFixed(2),
          paymentStatus: statusUpper,
          version: ticket.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(passengerTickets.id, ticket.id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: ticket.branchId,
        module: 'tickets',
        action: 'RECORD_PASSENGER_TICKET_PAYMENT',
        entityType: 'passenger_ticket_payments',
        entityId: payment.id,
        newValues: {
          ticketCode: ticket.ticketCode,
          amount: payAmt,
          method: input.method,
          receiptNumber: payment.receiptNumber,
          balanceDue: updated.balanceDue,
        },
        req,
      });

      return { ticket: updated, payment };
    });
  } catch (err) {
    sanitizeModuleError('recordPassengerTicketPayment', err);
  }
}

export async function softDeletePassengerTicket(
  actor: AuthContextUser,
  ticketId: number,
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor);
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(passengerTickets)
        .where(and(eq(passengerTickets.id, ticketId), isNull(passengerTickets.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Passenger ticket not found');
      if (scope.scopedBranchId !== null && existing.branchId !== scope.scopedBranchId) {
        throw new AppError(403, 'Access denied for this branch ticket');
      }

      const [deleted] = await tx
        .update(passengerTickets)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(passengerTickets.id, ticketId))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: existing.branchId,
        module: 'tickets',
        action: 'DELETE_PASSENGER_TICKET',
        entityType: 'passenger_tickets',
        entityId: ticketId,
        oldValues: existing,
        req,
      });

      return deleted;
    });
  } catch (err) {
    sanitizeModuleError('softDeletePassengerTicket', err);
  }
}

// ============================================================================
// 5. QUOTATIONS (QOUTION BUILDER + CONVERT TO ALAAB DIRIS SHIPMENT)
// ============================================================================

export async function listQuotations(
  actor: AuthContextUser,
  query: { search?: string; status?: string; branchId?: string }
) {
  try {
    const scope = resolveBranchScope(actor, query.branchId);
    if (!scope.allowed) throw new AppError(403, 'Access denied for selected branch');

    const conds = [isNull(quotations.deletedAt)];
    if (scope.scopedBranchId !== null) {
      conds.push(eq(quotations.branchId, scope.scopedBranchId));
    }
    if (query.status && query.status !== 'ALL') {
      conds.push(eq(quotations.status, query.status));
    }
    if (query.search?.trim()) {
      const p = `%${query.search.trim()}%`;
      conds.push(
        or(
          ilike(quotations.quotationNumber, p),
          ilike(quotations.customerName, p),
          ilike(quotations.customerPhone, p),
          ilike(quotations.destinationCity, p),
          ilike(quotations.itemDescription, p)
        )!
      );
    }

    const items = await db
      .select({
        id: quotations.id,
        quotationNumber: quotations.quotationNumber,
        branchId: quotations.branchId,
        branchName: branches.name,
        shipmentId: quotations.shipmentId,
        convertedShipmentId: quotations.convertedShipmentId,
        customerName: quotations.customerName,
        customerPhone: quotations.customerPhone,
        originCity: quotations.originCity,
        destinationCity: quotations.destinationCity,
        itemDescription: quotations.itemDescription,
        packagesCount: quotations.packagesCount,
        weightKg: quotations.weightKg,
        ratePerKg: quotations.ratePerKg,
        shippingFee: quotations.shippingFee,
        handlingFee: quotations.handlingFee,
        otherCharges: quotations.otherCharges,
        discountAmount: quotations.discountAmount,
        totalAmount: quotations.totalAmount,
        validUntil: quotations.validUntil,
        status: quotations.status,
        notes: quotations.notes,
        version: quotations.version,
        createdAt: quotations.createdAt,
        updatedAt: quotations.updatedAt,
      })
      .from(quotations)
      .leftJoin(branches, eq(quotations.branchId, branches.id))
      .where(and(...conds))
      .orderBy(desc(quotations.id))
      .limit(200);

    return { items, total: items.length };
  } catch (err) {
    sanitizeModuleError('listQuotations', err);
  }
}

export async function createQuotation(
  actor: AuthContextUser,
  input: {
    branchId?: number;
    shipmentId?: number | null;
    customerName: string;
    customerPhone?: string;
    originCity?: string;
    destinationCity: string;
    itemDescription: string;
    packagesCount?: number;
    weightKg?: number;
    ratePerKg?: number;
    shippingFee?: number;
    handlingFee?: number;
    otherCharges?: number;
    discountAmount?: number;
    validUntil?: string;
    status?: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'EXPIRED';
    notes?: string;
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

      if (input.shipmentId) {
        const [linkedShip] = await tx
          .select({ id: shipments.id, branchId: shipments.branchId })
          .from(shipments)
          .where(and(eq(shipments.id, input.shipmentId), isNull(shipments.deletedAt)))
          .limit(1);
        if (!linkedShip) throw new AppError(404, 'Referenced shipment not found');
        if (!resolveBranchScope(actor, linkedShip.branchId).allowed) {
          throw new AppError(403, 'Access denied for referenced shipment branch');
        }
      }

      const qtnNum = await generateNextNumber(tx, 'QUOTATION');
      const weightKg = Math.max(0, Number(input.weightKg) || 0);
      const ratePerKg = Math.max(0, Number(input.ratePerKg) || 0);
      const shippingFee = roundMoney(
        input.shippingFee !== undefined ? Math.max(0, Number(input.shippingFee) || 0) : weightKg * ratePerKg
      );
      const handlingFee = roundMoney(Math.max(0, Number(input.handlingFee) || 0));
      const otherCharges = roundMoney(Math.max(0, Number(input.otherCharges) || 0));
      const discountAmount = roundMoney(Math.max(0, Number(input.discountAmount) || 0));
      const totalAmount = roundMoney(
        Math.max(0, shippingFee + handlingFee + otherCharges - discountAmount)
      );

      const defaultValid = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);

      const [created] = await tx
        .insert(quotations)
        .values({
          quotationNumber: qtnNum.formatted,
          branchId: resolvedBranchId,
          shipmentId: input.shipmentId || null,
          customerName: input.customerName.trim(),
          customerPhone: (input.customerPhone || '').trim(),
          originCity: (input.originCity || 'HARGEISA').trim().toUpperCase(),
          destinationCity: input.destinationCity.trim().toUpperCase(),
          itemDescription: input.itemDescription.trim(),
          packagesCount: Math.max(1, Number(input.packagesCount) || 1),
          weightKg: weightKg.toFixed(3),
          ratePerKg: ratePerKg.toFixed(2),
          shippingFee: shippingFee.toFixed(2),
          handlingFee: handlingFee.toFixed(2),
          otherCharges: otherCharges.toFixed(2),
          discountAmount: discountAmount.toFixed(2),
          totalAmount: totalAmount.toFixed(2),
          validUntil: (input.validUntil || defaultValid).trim(),
          status: input.status || 'SENT',
          notes: (input.notes || '').trim(),
          createdBy: actor.id,
        })
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: resolvedBranchId,
        module: 'quotations',
        action: 'CREATE_QUOTATION',
        entityType: 'quotations',
        entityId: created.id,
        newValues: created,
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeModuleError('createQuotation', err);
  }
}

export async function updateQuotation(
  actor: AuthContextUser,
  id: number,
  input: {
    customerName?: string;
    customerPhone?: string;
    originCity?: string;
    destinationCity?: string;
    itemDescription?: string;
    packagesCount?: number;
    weightKg?: number;
    ratePerKg?: number;
    shippingFee?: number;
    handlingFee?: number;
    otherCharges?: number;
    discountAmount?: number;
    validUntil?: string;
    status?: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'CONVERTED' | 'EXPIRED';
    notes?: string;
    version: number;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor);
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(quotations)
        .where(and(eq(quotations.id, id), isNull(quotations.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Quotation not found');
      if (scope.scopedBranchId !== null && existing.branchId !== scope.scopedBranchId) {
        throw new AppError(403, 'Access denied for this branch quotation');
      }
      if (existing.version !== input.version) {
        throw new AppError(409, 'Quotation was modified concurrently. Reload and retry.');
      }

      const weightKg =
        input.weightKg !== undefined ? Math.max(0, Number(input.weightKg) || 0) : Number(existing.weightKg);
      const ratePerKg =
        input.ratePerKg !== undefined ? Math.max(0, Number(input.ratePerKg) || 0) : Number(existing.ratePerKg);
      const shippingFee = roundMoney(
        input.shippingFee !== undefined
          ? Math.max(0, Number(input.shippingFee) || 0)
          : input.weightKg !== undefined || input.ratePerKg !== undefined
          ? weightKg * ratePerKg
          : Number(existing.shippingFee)
      );
      const handlingFee = roundMoney(
        input.handlingFee !== undefined
          ? Math.max(0, Number(input.handlingFee) || 0)
          : Number(existing.handlingFee)
      );
      const otherCharges = roundMoney(
        input.otherCharges !== undefined
          ? Math.max(0, Number(input.otherCharges) || 0)
          : Number(existing.otherCharges)
      );
      const discountAmount = roundMoney(
        input.discountAmount !== undefined
          ? Math.max(0, Number(input.discountAmount) || 0)
          : Number(existing.discountAmount)
      );
      const totalAmount = roundMoney(
        Math.max(0, shippingFee + handlingFee + otherCharges - discountAmount)
      );

      const [updated] = await tx
        .update(quotations)
        .set({
          customerName: input.customerName ? input.customerName.trim() : existing.customerName,
          customerPhone:
            input.customerPhone !== undefined ? input.customerPhone.trim() : existing.customerPhone,
          originCity: input.originCity
            ? input.originCity.trim().toUpperCase()
            : existing.originCity,
          destinationCity: input.destinationCity
            ? input.destinationCity.trim().toUpperCase()
            : existing.destinationCity,
          itemDescription: input.itemDescription
            ? input.itemDescription.trim()
            : existing.itemDescription,
          packagesCount:
            input.packagesCount !== undefined
              ? Math.max(1, Number(input.packagesCount) || 1)
              : existing.packagesCount,
          weightKg: weightKg.toFixed(3),
          ratePerKg: ratePerKg.toFixed(2),
          shippingFee: shippingFee.toFixed(2),
          handlingFee: handlingFee.toFixed(2),
          otherCharges: otherCharges.toFixed(2),
          discountAmount: discountAmount.toFixed(2),
          totalAmount: totalAmount.toFixed(2),
          validUntil: input.validUntil !== undefined ? input.validUntil.trim() : existing.validUntil,
          status: input.status || existing.status,
          notes: input.notes !== undefined ? input.notes.trim() : existing.notes,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(quotations.id, id), eq(quotations.version, input.version)))
        .returning();

      if (!updated) throw new AppError(409, 'Concurrent quotation update conflict');

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: existing.branchId,
        module: 'quotations',
        action: 'UPDATE_QUOTATION',
        entityType: 'quotations',
        entityId: id,
        oldValues: existing,
        newValues: updated,
        req,
      });

      return updated;
    });
  } catch (err) {
    sanitizeModuleError('updateQuotation', err);
  }
}

export async function convertQuotationToShipment(
  actor: AuthContextUser,
  id: number,
  input: {
    receiverName?: string;
    receiverPhone?: string;
    shipmentDate?: string;
    amountPaid?: number;
    paymentMethod?: 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD';
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor);
    const [existing] = await db
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), isNull(quotations.deletedAt)))
      .limit(1);
    if (!existing) throw new AppError(404, 'Quotation not found');
    if (scope.scopedBranchId !== null && existing.branchId !== scope.scopedBranchId) {
      throw new AppError(403, 'Access denied for this branch quotation');
    }
    if (existing.convertedShipmentId) {
      throw new AppError(400, 'Quotation has already been converted into an ALAAB DIRIS shipment.');
    }

    const weightKg = Number(existing.weightKg) || 0;
    const ratePerKg = Number(existing.ratePerKg) || 0;
    const shippingFee = Number(existing.shippingFee) || 0;
    const effectiveWeight = weightKg > 0 ? weightKg : 1;
    const effectiveRate = weightKg > 0 && ratePerKg > 0 ? ratePerKg : shippingFee;
    const extraFees = roundMoney(Number(existing.handlingFee) + Number(existing.otherCharges));

    const createdShipment = await createRegistrationShipment(
      actor,
      {
        shipmentDate: input.shipmentDate || new Date().toISOString().slice(0, 10),
        senderName: existing.customerName,
        senderPhone: existing.customerPhone,
        receiverName: (input.receiverName || existing.customerName).trim(),
        receiverPhone: (input.receiverPhone || existing.customerPhone || '—').trim(),
        originCity: existing.originCity,
        destinationCity: existing.destinationCity,
        itemDescription: existing.itemDescription,
        packagesCount: existing.packagesCount,
        weightKg: effectiveWeight,
        pricePerKg: effectiveRate,
        additionalExpenses: extraFees,
        discountAmount: Number(existing.discountAmount) || 0,
        amountPaid: input.amountPaid || 0,
        paymentMethod: input.paymentMethod || 'CASH',
        notes: `${existing.notes ? `${existing.notes} · ` : ''}Converted from Quotation ${existing.quotationNumber}`,
        branchId: existing.branchId,
      },
      req
    );

    const [updatedQuotation] = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(quotations)
        .set({
          status: 'CONVERTED',
          convertedShipmentId: createdShipment.id,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(quotations.id, existing.id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: existing.branchId,
        module: 'quotations',
        action: 'CONVERT_QUOTATION_TO_SHIPMENT',
        entityType: 'quotations',
        entityId: existing.id,
        oldValues: { status: existing.status },
        newValues: { status: 'CONVERTED', convertedShipmentId: createdShipment.id, cargoNumber: createdShipment.cargoNumber },
        req,
      });

      return [row];
    });

    return { quotation: updatedQuotation, shipment: createdShipment };
  } catch (err) {
    sanitizeModuleError('convertQuotationToShipment', err);
  }
}

export async function softDeleteQuotation(actor: AuthContextUser, id: number, req: Request) {
  try {
    const scope = resolveBranchScope(actor);
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(quotations)
        .where(and(eq(quotations.id, id), isNull(quotations.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Quotation not found');
      if (scope.scopedBranchId !== null && existing.branchId !== scope.scopedBranchId) {
        throw new AppError(403, 'Access denied for this branch quotation');
      }

      const [deleted] = await tx
        .update(quotations)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(quotations.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: existing.branchId,
        module: 'quotations',
        action: 'DELETE_QUOTATION',
        entityType: 'quotations',
        entityId: id,
        oldValues: existing,
        req,
      });

      return deleted;
    });
  } catch (err) {
    sanitizeModuleError('softDeleteQuotation', err);
  }
}

// ============================================================================
// 6. DAILY CARGO MANIFEST (STRICTLY ALAAB DIRIS / REGISTRATION ONLY)
// ============================================================================

export async function previewCargoManifest(
  actor: AuthContextUser,
  query: {
    dateFrom?: string;
    dateTo?: string;
    destination?: string;
    origin?: string;
    branchId?: string;
  }
) {
  try {
    const scope = resolveBranchScope(actor, query.branchId);
    if (!scope.allowed) throw new AppError(403, 'Access denied for selected branch');

    // STRICT INVARIANT: Manifests ONLY pull ALAAB DIRIS (sheetType = 'REGISTRATION'), NEVER MAIN_CARGO.
    const conds = [
      eq(shipments.sheetType, 'REGISTRATION'),
      isNull(shipments.deletedAt),
    ];
    if (scope.scopedBranchId !== null) {
      conds.push(eq(shipments.branchId, scope.scopedBranchId));
    }
    if (query.dateFrom) {
      conds.push(sql`${shipments.shipmentDate} >= ${query.dateFrom}`);
    }
    if (query.dateTo) {
      conds.push(sql`${shipments.shipmentDate} <= ${query.dateTo}`);
    }
    if (query.destination && query.destination !== 'ALL') {
      conds.push(ilike(shipments.destinationCity, query.destination.trim()));
    }
    if (query.origin && query.origin !== 'ALL') {
      conds.push(ilike(shipments.originCity, query.origin.trim()));
    }

    const items = await db
      .select({
        id: shipments.id,
        cargoNumber: shipments.cargoNumber,
        sheetType: shipments.sheetType,
        shipmentDate: shipments.shipmentDate,
        senderName: shipments.senderName,
        senderPhone: shipments.senderPhone,
        receiverName: shipments.receiverName,
        receiverPhone: shipments.receiverPhone,
        originCity: shipments.originCity,
        destinationCity: shipments.destinationCity,
        itemDescription: shipments.itemDescription,
        packagesCount: shipments.packagesCount,
        totalWeight: shipments.totalWeight,
        totalAmount: shipments.totalAmount,
        amountPaid: shipments.amountPaid,
        balanceDue: shipments.balanceDue,
        paymentStatus: shipments.paymentStatus,
        isFree: shipments.isFree,
        goodsStatus: shipments.goodsStatus,
      })
      .from(shipments)
      .where(and(...conds))
      .orderBy(asc(shipments.shipmentDate), asc(shipments.id))
      .limit(500);

    const filterConds = [eq(shipments.sheetType, 'REGISTRATION'), isNull(shipments.deletedAt)];
    if (scope.scopedBranchId !== null) {
      filterConds.push(eq(shipments.branchId, scope.scopedBranchId));
    }
    const allRegFilters = await db
      .select({
        originCity: shipments.originCity,
        destinationCity: shipments.destinationCity,
      })
      .from(shipments)
      .where(and(...filterConds));

    const origins = Array.from(
      new Set(allRegFilters.map((r) => (r.originCity || '').trim().toUpperCase()).filter(Boolean))
    ).sort();
    const destinations = Array.from(
      new Set(allRegFilters.map((r) => (r.destinationCity || '').trim().toUpperCase()).filter(Boolean))
    ).sort();

    const summary = computeManifestSummary(items);
    return { items, summary, origins, destinations };
  } catch (err) {
    sanitizeModuleError('previewCargoManifest', err);
  }
}

export async function listCargoManifests(
  actor: AuthContextUser,
  query: { search?: string; branchId?: string }
) {
  try {
    const scope = resolveBranchScope(actor, query.branchId);
    if (!scope.allowed) throw new AppError(403, 'Access denied for selected branch');

    const conds = [isNull(cargoManifests.deletedAt)];
    if (scope.scopedBranchId !== null) {
      conds.push(eq(cargoManifests.branchId, scope.scopedBranchId));
    }
    if (query.search?.trim()) {
      const p = `%${query.search.trim()}%`;
      conds.push(
        or(
          ilike(cargoManifests.manifestNumber, p),
          ilike(cargoManifests.routeLabel, p),
          ilike(cargoManifests.destinationFilter, p),
          ilike(cargoManifests.preparedBy, p)
        )!
      );
    }

    const items = await db
      .select({
        id: cargoManifests.id,
        manifestNumber: cargoManifests.manifestNumber,
        branchId: cargoManifests.branchId,
        branchName: branches.name,
        originLabel: cargoManifests.originLabel,
        destinationFilter: cargoManifests.destinationFilter,
        routeLabel: cargoManifests.routeLabel,
        periodStart: cargoManifests.periodStart,
        periodEnd: cargoManifests.periodEnd,
        dateIssued: cargoManifests.dateIssued,
        shipmentIds: cargoManifests.shipmentIds,
        totalParcels: cargoManifests.totalParcels,
        totalWeightKg: cargoManifests.totalWeightKg,
        totalOutstandingBalance: cargoManifests.totalOutstandingBalance,
        preparedBy: cargoManifests.preparedBy,
        receivedByOffice: cargoManifests.receivedByOffice,
        notes: cargoManifests.notes,
        createdAt: cargoManifests.createdAt,
      })
      .from(cargoManifests)
      .leftJoin(branches, eq(cargoManifests.branchId, branches.id))
      .where(and(...conds))
      .orderBy(desc(cargoManifests.id))
      .limit(100);

    return { items, total: items.length };
  } catch (err) {
    sanitizeModuleError('listCargoManifests', err);
  }
}

export async function getCargoManifestDetail(actor: AuthContextUser, id: number) {
  try {
    const scope = resolveBranchScope(actor);
    const [manifest] = await db
      .select()
      .from(cargoManifests)
      .where(and(eq(cargoManifests.id, id), isNull(cargoManifests.deletedAt)))
      .limit(1);
    if (!manifest) throw new AppError(404, 'Cargo manifest not found');
    if (scope.scopedBranchId !== null && manifest.branchId !== scope.scopedBranchId) {
      throw new AppError(403, 'Access denied for this branch manifest');
    }

    const ids = Array.isArray(manifest.shipmentIds) ? manifest.shipmentIds : [];
    const rows =
      ids.length > 0
        ? await db
            .select({
              id: shipments.id,
              cargoNumber: shipments.cargoNumber,
              sheetType: shipments.sheetType,
              shipmentDate: shipments.shipmentDate,
              senderName: shipments.senderName,
              senderPhone: shipments.senderPhone,
              receiverName: shipments.receiverName,
              receiverPhone: shipments.receiverPhone,
              originCity: shipments.originCity,
              destinationCity: shipments.destinationCity,
              itemDescription: shipments.itemDescription,
              packagesCount: shipments.packagesCount,
              totalWeight: shipments.totalWeight,
              totalAmount: shipments.totalAmount,
              amountPaid: shipments.amountPaid,
              balanceDue: shipments.balanceDue,
              paymentStatus: shipments.paymentStatus,
              isFree: shipments.isFree,
              goodsStatus: shipments.goodsStatus,
            })
            .from(shipments)
            .where(
              and(
                inArray(shipments.id, ids),
                eq(shipments.sheetType, 'REGISTRATION'),
                isNull(shipments.deletedAt)
              )
            )
            .orderBy(asc(shipments.shipmentDate), asc(shipments.id))
        : [];

    return { manifest, items: rows };
  } catch (err) {
    sanitizeModuleError('getCargoManifestDetail', err);
  }
}

export async function createCargoManifest(
  actor: AuthContextUser,
  input: {
    branchId?: number;
    shipmentIds: number[];
    originLabel?: string;
    destinationFilter?: string;
    routeLabel?: string;
    periodStart: string;
    periodEnd: string;
    dateIssued?: string;
    preparedBy?: string;
    receivedByOffice?: string;
    notes?: string;
  },
  req: Request
) {
  try {
    const scope = resolveBranchScope(actor, input.branchId);
    if (!scope.allowed) throw new AppError(403, 'Access denied for selected branch');
    if (!input.shipmentIds || input.shipmentIds.length === 0) {
      throw new AppError(400, 'Select at least one ALAAB DIRIS shipment to generate a manifest.');
    }

    const uniqueIds = Array.from(new Set(input.shipmentIds.map((n) => Number(n)).filter((n) => n > 0)));
    if (uniqueIds.length === 0) {
      throw new AppError(400, 'Valid shipment IDs are required.');
    }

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

      const matched = await tx
        .select({
          id: shipments.id,
          branchId: shipments.branchId,
          sheetType: shipments.sheetType,
          totalWeight: shipments.totalWeight,
          balanceDue: shipments.balanceDue,
          amountPaid: shipments.amountPaid,
          totalAmount: shipments.totalAmount,
          paymentStatus: shipments.paymentStatus,
          isFree: shipments.isFree,
          destinationCity: shipments.destinationCity,
        })
        .from(shipments)
        .where(and(inArray(shipments.id, uniqueIds), isNull(shipments.deletedAt)));

      if (matched.length === 0) {
        throw new AppError(404, 'No matching shipments found.');
      }
      if (scope.scopedBranchId !== null && matched.some((s) => s.branchId !== scope.scopedBranchId)) {
        throw new AppError(403, 'Access denied: Selected shipments belong to another branch.');
      }
      if (matched.length !== uniqueIds.length) {
        throw new AppError(400, 'One or more selected shipment IDs do not exist.');
      }
      if (matched.some((s) => s.sheetType !== 'REGISTRATION')) {
        throw new AppError(
          400,
          'Cargo Manifest can strictly include ALAAB DIRIS (REGISTRATION) shipments only, not MAIN CARGO.'
        );
      }

      const summary = computeManifestSummary(matched);
      const mnfNum = await generateNextNumber(tx, 'MANIFEST');
      const uniqueDest = Array.from(
        new Set(matched.map((s) => s.destinationCity.trim().toUpperCase()).filter(Boolean))
      );
      const originLabel = (input.originLabel || 'Hargeisa (HGA)').trim();
      const destFilter = (input.destinationFilter || 'ALL').trim().toUpperCase();
      const computedRoute =
        input.routeLabel?.trim() ||
        (uniqueDest.length === 1
          ? `${originLabel} → ${uniqueDest[0]}`
          : `${originLabel} → Multiple Offices (${uniqueDest.slice(0, 4).join(' / ') || 'Regional'})`);

      const [created] = await tx
        .insert(cargoManifests)
        .values({
          manifestNumber: mnfNum.formatted,
          branchId: resolvedBranchId,
          originLabel,
          destinationFilter: destFilter,
          routeLabel: computedRoute,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          dateIssued: (input.dateIssued || new Date().toISOString().slice(0, 10)).trim(),
          shipmentIds: matched.map((s) => s.id),
          totalParcels: summary.totalParcels,
          totalWeightKg: summary.totalWeightKg.toFixed(3),
          totalOutstandingBalance: summary.totalOutstandingBalance.toFixed(2),
          preparedBy: (input.preparedBy || actor.fullName || '').trim(),
          receivedByOffice: (input.receivedByOffice || '').trim(),
          notes: (input.notes || '').trim(),
          createdBy: actor.id,
        })
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: resolvedBranchId,
        module: 'manifests',
        action: 'CREATE_CARGO_MANIFEST',
        entityType: 'cargo_manifests',
        entityId: created.id,
        newValues: {
          manifestNumber: created.manifestNumber,
          totalParcels: created.totalParcels,
          totalWeightKg: created.totalWeightKg,
          totalOutstandingBalance: created.totalOutstandingBalance,
        },
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeModuleError('createCargoManifest', err);
  }
}

export async function softDeleteCargoManifest(actor: AuthContextUser, id: number, req: Request) {
  try {
    const scope = resolveBranchScope(actor);
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(cargoManifests)
        .where(and(eq(cargoManifests.id, id), isNull(cargoManifests.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Cargo manifest not found');
      if (scope.scopedBranchId !== null && existing.branchId !== scope.scopedBranchId) {
        throw new AppError(403, 'Access denied for this branch manifest');
      }

      const [deleted] = await tx
        .update(cargoManifests)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(cargoManifests.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: existing.branchId,
        module: 'manifests',
        action: 'DELETE_CARGO_MANIFEST',
        entityType: 'cargo_manifests',
        entityId: id,
        oldValues: existing,
        req,
      });

      return deleted;
    });
  } catch (err) {
    sanitizeModuleError('softDeleteCargoManifest', err);
  }
}

