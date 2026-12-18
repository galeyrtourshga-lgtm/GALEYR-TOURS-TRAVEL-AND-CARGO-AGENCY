import type { Request } from 'express';
import { and, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { db, type AppDatabase } from '../db/index.ts';
import { auditLogs, users } from '../db/schema.ts';
import { redactSensitiveValues } from '../utils/security.ts';

type DbExecutor = Parameters<Parameters<AppDatabase['transaction']>[0]>[0] | AppDatabase;

export interface AuditLogInput {
  userId?: number | null;
  branchId?: number | null;
  module: string;
  action: string;
  entityType: string;
  entityId?: number | null;
  oldValues?: unknown;
  newValues?: unknown;
  req?: Request;
}

export async function writeAuditLog(executor: DbExecutor, input: AuditLogInput): Promise<void> {
  const ip =
    (input.req?.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
    input.req?.ip ||
    '';
  const ua = String(input.req?.headers['user-agent'] || '').slice(0, 300);

  await executor.insert(auditLogs).values({
    userId: input.userId ?? null,
    branchId: input.branchId ?? null,
    module: input.module,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    oldValues: redactSensitiveValues(input.oldValues ?? null),
    newValues: redactSensitiveValues(input.newValues ?? null),
    ipAddress: ip,
    userAgent: ua,
  });
}

export async function writeSecurityEvent(
  input: Omit<AuditLogInput, 'module'> & { module?: string }
): Promise<void> {
  try {
    await writeAuditLog(db, {
      ...input,
      module: input.module || 'security',
    });
  } catch (err) {
    console.error('Security audit logging failed:', err);
  }
}

export async function queryAuditLogs(filters: {
  module?: string;
  action?: string;
  userId?: number;
  branchId?: number | null;
  from?: string;
  to?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, filters.page || 1);
  const pageSize = Math.min(100, Math.max(1, filters.pageSize || 25));
  const offset = (page - 1) * pageSize;

  const conditions = [];
  if (filters.module) conditions.push(eq(auditLogs.module, filters.module));
  if (filters.action) conditions.push(eq(auditLogs.action, filters.action));
  if (filters.userId) conditions.push(eq(auditLogs.userId, filters.userId));
  if (filters.branchId) conditions.push(eq(auditLogs.branchId, filters.branchId));
  if (filters.from) conditions.push(gte(auditLogs.createdAt, new Date(filters.from)));
  if (filters.to) conditions.push(lte(auditLogs.createdAt, new Date(filters.to)));
  if (filters.search) {
    const pattern = `%${filters.search}%`;
    conditions.push(
      or(
        ilike(auditLogs.module, pattern),
        ilike(auditLogs.action, pattern),
        ilike(auditLogs.entityType, pattern)
      )
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(whereClause);

  const rows = await db
    .select({
      id: auditLogs.id,
      userId: auditLogs.userId,
      userFullName: users.fullName,
      userEmail: users.email,
      branchId: auditLogs.branchId,
      module: auditLogs.module,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      oldValues: auditLogs.oldValues,
      newValues: auditLogs.newValues,
      ipAddress: auditLogs.ipAddress,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.userId, users.id))
    .where(whereClause)
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(pageSize)
    .offset(offset);

  return {
    items: rows,
    total: countRow?.count || 0,
    page,
    pageSize,
  };
}
