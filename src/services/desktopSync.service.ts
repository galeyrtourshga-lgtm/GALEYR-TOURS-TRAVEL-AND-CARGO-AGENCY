import { EventEmitter } from 'node:events';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { db } from '../db/index.ts';
import {
  auditLogs,
  branches,
  cargoManifests,
  companySettings,
  customers,
  expenses,
  invoices,
  passengerTickets,
  pricingRules,
  shipments,
} from '../db/schema.ts';
import type { AuthContextUser } from '../middleware/auth.middleware.ts';
import { resolveBranchScope, hasPermission } from '../utils/phase1Logic.ts';
import { writeAuditLog } from './audit.service.ts';
import { AppError } from './phase1.service.ts';
import {
  detectVersionConflict,
  isValidMutationId,
  parseSinceCursor,
  type SyncEntityType,
  type SyncMutationEnvelope,
  type SyncMutationResult,
} from '../utils/syncLogic.ts';

export interface DesktopSyncEvent {
  type: 'SYNC_CHANGE';
  entityType: SyncEntityType | 'payment' | 'settings';
  action: string;
  branchId: number | null;
  recordId: number | null;
  timestamp: string;
}

const syncEmitter = new EventEmitter();
syncEmitter.setMaxListeners(200);

export function broadcastDesktopSyncEvent(event: Omit<DesktopSyncEvent, 'type' | 'timestamp'>): void {
  const payload: DesktopSyncEvent = {
    type: 'SYNC_CHANGE',
    timestamp: new Date().toISOString(),
    ...event,
  };
  syncEmitter.emit('change', payload);
}

export function subscribeDesktopSyncEvents(listener: (event: DesktopSyncEvent) => void): () => void {
  syncEmitter.on('change', listener);
  return () => {
    syncEmitter.off('change', listener);
  };
}

function toRbacSubject(actor: AuthContextUser) {
  return {
    roleSlug: actor.roleSlug,
    status: actor.status,
    branchId: actor.branchId,
    hasAllBranches: actor.hasAllBranches,
    permissions: actor.permissions,
  };
}

function serializeDates<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}

export async function getDesktopBootstrapSnapshot(actor: AuthContextUser) {
  const scope = resolveBranchScope(toRbacSubject(actor));
  const syncedAt = new Date().toISOString();

  const branchRows = await db
    .select()
    .from(branches)
    .where(isNull(branches.deletedAt))
    .orderBy(branches.id);

  const [company] = await db
    .select()
    .from(companySettings)
    .where(eq(companySettings.singletonKey, 'DEFAULT'))
    .limit(1);

  const customerWhere =
    scope.scopedBranchId !== null
      ? and(eq(customers.branchId, scope.scopedBranchId), isNull(customers.deletedAt))
      : isNull(customers.deletedAt);

  const shipmentWhere =
    scope.scopedBranchId !== null
      ? and(eq(shipments.branchId, scope.scopedBranchId), isNull(shipments.deletedAt))
      : isNull(shipments.deletedAt);

  const expenseWhere =
    scope.scopedBranchId !== null
      ? and(eq(expenses.branchId, scope.scopedBranchId), isNull(expenses.deletedAt))
      : isNull(expenses.deletedAt);

  const manifestWhere =
    scope.scopedBranchId !== null
      ? and(eq(cargoManifests.branchId, scope.scopedBranchId), isNull(cargoManifests.deletedAt))
      : isNull(cargoManifests.deletedAt);

  const ticketWhere =
    scope.scopedBranchId !== null
      ? and(eq(passengerTickets.branchId, scope.scopedBranchId), isNull(passengerTickets.deletedAt))
      : isNull(passengerTickets.deletedAt);

  const invoiceWhere =
    scope.scopedBranchId !== null
      ? and(eq(invoices.branchId, scope.scopedBranchId), isNull(invoices.deletedAt))
      : isNull(invoices.deletedAt);

  const [
    customerRows,
    shipmentRows,
    expenseRows,
    pricingRows,
    manifestRows,
    ticketRows,
    invoiceRows,
  ] = await Promise.all([
    db.select().from(customers).where(customerWhere).orderBy(desc(customers.updatedAt)).limit(2000),
    db.select().from(shipments).where(shipmentWhere).orderBy(desc(shipments.updatedAt)).limit(3000),
    db.select().from(expenses).where(expenseWhere).orderBy(desc(expenses.updatedAt)).limit(2000),
    db.select().from(pricingRules).where(isNull(pricingRules.deletedAt)).limit(1000),
    db.select().from(cargoManifests).where(manifestWhere).orderBy(desc(cargoManifests.updatedAt)).limit(1000),
    db.select().from(passengerTickets).where(ticketWhere).orderBy(desc(passengerTickets.updatedAt)).limit(1500),
    db.select().from(invoices).where(invoiceWhere).orderBy(desc(invoices.updatedAt)).limit(2000),
  ]);

  return {
    syncedAt,
    branchScopeId: scope.scopedBranchId,
    company: company ? serializeDates(company as unknown as Record<string, unknown>) : null,
    entities: {
      branch: branchRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      customer: customerRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      shipment: shipmentRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      expense: expenseRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      pricing_rule: pricingRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      manifest: manifestRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      ticket: ticketRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      invoice: invoiceRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
    },
  };
}

export async function getDesktopDeltaChanges(actor: AuthContextUser, sinceRaw?: string) {
  const since = parseSinceCursor(sinceRaw);
  if (!since) {
    return getDesktopBootstrapSnapshot(actor);
  }

  const scope = resolveBranchScope(toRbacSubject(actor));
  const syncedAt = new Date().toISOString();

  const branchRows = await db.select().from(branches).where(gt(branches.updatedAt, since));
  const customerWhere =
    scope.scopedBranchId !== null
      ? and(eq(customers.branchId, scope.scopedBranchId), gt(customers.updatedAt, since))
      : gt(customers.updatedAt, since);
  const shipmentWhere =
    scope.scopedBranchId !== null
      ? and(eq(shipments.branchId, scope.scopedBranchId), gt(shipments.updatedAt, since))
      : gt(shipments.updatedAt, since);
  const expenseWhere =
    scope.scopedBranchId !== null
      ? and(eq(expenses.branchId, scope.scopedBranchId), gt(expenses.updatedAt, since))
      : gt(expenses.updatedAt, since);
  const manifestWhere =
    scope.scopedBranchId !== null
      ? and(eq(cargoManifests.branchId, scope.scopedBranchId), gt(cargoManifests.updatedAt, since))
      : gt(cargoManifests.updatedAt, since);
  const ticketWhere =
    scope.scopedBranchId !== null
      ? and(eq(passengerTickets.branchId, scope.scopedBranchId), gt(passengerTickets.updatedAt, since))
      : gt(passengerTickets.updatedAt, since);
  const invoiceWhere =
    scope.scopedBranchId !== null
      ? and(eq(invoices.branchId, scope.scopedBranchId), gt(invoices.updatedAt, since))
      : gt(invoices.updatedAt, since);

  const [
    customerRows,
    shipmentRows,
    expenseRows,
    pricingRows,
    manifestRows,
    ticketRows,
    invoiceRows,
  ] = await Promise.all([
    db.select().from(customers).where(customerWhere),
    db.select().from(shipments).where(shipmentWhere),
    db.select().from(expenses).where(expenseWhere),
    db.select().from(pricingRules).where(gt(pricingRules.updatedAt, since)),
    db.select().from(cargoManifests).where(manifestWhere),
    db.select().from(passengerTickets).where(ticketWhere),
    db.select().from(invoices).where(invoiceWhere),
  ]);

  return {
    syncedAt,
    since: since.toISOString(),
    branchScopeId: scope.scopedBranchId,
    entities: {
      branch: branchRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      customer: customerRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      shipment: shipmentRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      expense: expenseRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      pricing_rule: pricingRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      manifest: manifestRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      ticket: ticketRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
      invoice: invoiceRows.map((r) => serializeDates(r as unknown as Record<string, unknown>)),
    },
  };
}

async function hasProcessedMutation(clientMutationId: string): Promise<boolean> {
  const [existing] = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, 'DESKTOP_SYNC_MUTATION'),
        sql`${auditLogs.newValues}->>'clientMutationId' = ${clientMutationId}`
      )
    )
    .limit(1);
  return Boolean(existing);
}

export async function pushDesktopMutations(
  actor: AuthContextUser,
  mutations: SyncMutationEnvelope[],
  req: Request
): Promise<{ syncedAt: string; results: SyncMutationResult[] }> {
  const scope = resolveBranchScope(toRbacSubject(actor));
  const rbacSubject = toRbacSubject(actor);
  const results: SyncMutationResult[] = [];

  for (const m of mutations.slice(0, 100)) {
    if (!isValidMutationId(m.clientMutationId)) {
      results.push({
        clientMutationId: String(m.clientMutationId || ''),
        entityType: m.entityType,
        outcome: 'REJECTED',
        message: 'Invalid clientMutationId.',
      });
      continue;
    }

    if (await hasProcessedMutation(m.clientMutationId)) {
      results.push({
        clientMutationId: m.clientMutationId,
        entityType: m.entityType,
        outcome: 'DUPLICATE_SKIPPED',
        recordId: m.recordId ?? null,
        message: 'Mutation already applied previously.',
      });
      continue;
    }

    try {
      if (m.entityType === 'customer' && m.action === 'UPDATE') {
        if (!hasPermission(rbacSubject, 'customers.manage') && !hasPermission(rbacSubject, 'shipments.edit')) {
          throw new AppError(403, 'Insufficient permissions to update customer.');
        }
        const recordId = Number(m.recordId);
        if (!Number.isInteger(recordId) || recordId <= 0) {
          throw new AppError(400, 'Invalid customer recordId.');
        }
        const [current] = await db
          .select()
          .from(customers)
          .where(eq(customers.id, recordId))
          .limit(1);
        if (!current) {
          results.push({
            clientMutationId: m.clientMutationId,
            entityType: m.entityType,
            outcome: 'CONFLICT',
            recordId,
            message: 'Customer record not found on server.',
          });
          continue;
        }
        if (scope.scopedBranchId !== null && current.branchId !== scope.scopedBranchId) {
          throw new AppError(403, 'Access denied for this branch customer.');
        }
        const conflict = detectVersionConflict(m.action, m.baseVersion, current.version);
        if (conflict.hasConflict) {
          results.push({
            clientMutationId: m.clientMutationId,
            entityType: m.entityType,
            outcome: 'CONFLICT',
            recordId,
            serverVersion: current.version,
            serverRecord: serializeDates(current as unknown as Record<string, unknown>),
            message: conflict.reason,
          });
          continue;
        }

        const p = m.payload || {};
        const nextValues: Partial<typeof customers.$inferInsert> = {
          version: current.version + 1,
          updatedAt: new Date(),
        };
        if (typeof p.fullName === 'string' && p.fullName.trim()) nextValues.fullName = p.fullName.trim().slice(0, 200);
        if (typeof p.phone === 'string' && p.phone.trim()) nextValues.phone = p.phone.trim().slice(0, 60);
        if (typeof p.email === 'string') nextValues.email = p.email.trim().slice(0, 200);
        if (typeof p.address === 'string') nextValues.address = p.address.trim().slice(0, 400);
        if (typeof p.city === 'string') nextValues.city = p.city.trim().slice(0, 120);
        if (typeof p.notes === 'string') nextValues.notes = p.notes.trim().slice(0, 1000);

        const [updated] = await db
          .update(customers)
          .set(nextValues)
          .where(eq(customers.id, recordId))
          .returning();

        await writeAuditLog(db, {
          req,
          userId: actor.id,
          branchId: updated.branchId,
          action: 'DESKTOP_SYNC_MUTATION',
          module: 'desktop_sync',
          entityType: 'customers',
          entityId: updated.id,
          newValues: { clientMutationId: m.clientMutationId, version: updated.version },
        });
        broadcastDesktopSyncEvent({
          entityType: 'customer',
          action: 'UPDATE',
          branchId: updated.branchId,
          recordId: updated.id,
        });

        results.push({
          clientMutationId: m.clientMutationId,
          entityType: m.entityType,
          outcome: 'APPLIED',
          recordId: updated.id,
          serverVersion: updated.version,
          serverRecord: serializeDates(updated as unknown as Record<string, unknown>),
        });
        continue;
      }

      if (m.entityType === 'shipment' && m.action === 'UPDATE') {
        if (!hasPermission(rbacSubject, 'shipments.edit')) {
          throw new AppError(403, 'Insufficient permissions to update shipment.');
        }
        const recordId = Number(m.recordId);
        if (!Number.isInteger(recordId) || recordId <= 0) {
          throw new AppError(400, 'Invalid shipment recordId.');
        }
        const [current] = await db
          .select()
          .from(shipments)
          .where(eq(shipments.id, recordId))
          .limit(1);
        if (!current) {
          results.push({
            clientMutationId: m.clientMutationId,
            entityType: m.entityType,
            outcome: 'CONFLICT',
            recordId,
            message: 'Shipment record not found on server.',
          });
          continue;
        }
        if (scope.scopedBranchId !== null && current.branchId !== scope.scopedBranchId) {
          throw new AppError(403, 'Access denied for this branch shipment.');
        }
        const conflict = detectVersionConflict(m.action, m.baseVersion, current.version);
        if (conflict.hasConflict) {
          results.push({
            clientMutationId: m.clientMutationId,
            entityType: m.entityType,
            outcome: 'CONFLICT',
            recordId,
            serverVersion: current.version,
            serverRecord: serializeDates(current as unknown as Record<string, unknown>),
            message: conflict.reason,
          });
          continue;
        }

        const p = m.payload || {};
        const nextValues: Partial<typeof shipments.$inferInsert> = {
          version: current.version + 1,
          updatedAt: new Date(),
        };
        if (typeof p.goodsStatus === 'string') nextValues.goodsStatus = p.goodsStatus.trim().slice(0, 80);
        if (typeof p.callStatus === 'string') nextValues.callStatus = p.callStatus.trim().slice(0, 80);
        if (typeof p.cargoCondition === 'string') nextValues.cargoCondition = p.cargoCondition.trim().slice(0, 80);
        if (typeof p.notes === 'string') nextValues.notes = p.notes.trim().slice(0, 1000);
        if (typeof p.receiverName === 'string') nextValues.receiverName = p.receiverName.trim().slice(0, 200);
        if (typeof p.receiverPhone === 'string') nextValues.receiverPhone = p.receiverPhone.trim().slice(0, 60);

        const [updated] = await db
          .update(shipments)
          .set(nextValues)
          .where(eq(shipments.id, recordId))
          .returning();

        await writeAuditLog(db, {
          req,
          userId: actor.id,
          branchId: updated.branchId,
          action: 'DESKTOP_SYNC_MUTATION',
          module: 'desktop_sync',
          entityType: 'shipments',
          entityId: updated.id,
          newValues: { clientMutationId: m.clientMutationId, version: updated.version },
        });
        broadcastDesktopSyncEvent({
          entityType: 'shipment',
          action: 'UPDATE',
          branchId: updated.branchId,
          recordId: updated.id,
        });

        results.push({
          clientMutationId: m.clientMutationId,
          entityType: m.entityType,
          outcome: 'APPLIED',
          recordId: updated.id,
          serverVersion: updated.version,
          serverRecord: serializeDates(updated as unknown as Record<string, unknown>),
        });
        continue;
      }

      results.push({
        clientMutationId: m.clientMutationId,
        entityType: m.entityType,
        outcome: 'REJECTED',
        message: `Offline sync mutation ${m.entityType}:${m.action} requires online processing.`,
      });
    } catch (err) {
      results.push({
        clientMutationId: m.clientMutationId,
        entityType: m.entityType,
        outcome: 'REJECTED',
        recordId: m.recordId ?? null,
        message: err instanceof AppError ? err.message : 'Unable to apply offline change.',
      });
    }
  }

  return {
    syncedAt: new Date().toISOString(),
    results,
  };
}
