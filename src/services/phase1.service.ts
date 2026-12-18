import { and, asc, desc, eq, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { db } from '../db/index.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  branches,
  companySettings,
  documentSettings,
  permissions,
  rolePermissions,
  roles,
  sessions,
  users,
} from '../db/schema.ts';
import type { AuthContextUser } from '../middleware/auth.middleware.ts';
import { writeAuditLog, writeSecurityEvent } from './audit.service.ts';
import {
  generateNextNumber,
  listNumberingSettings,
  updateNumberingSetting,
  type NumberingEntity,
} from './numbering.service.ts';
import { evaluateAccountLock, resolveBranchScope } from '../utils/phase1Logic.ts';
import {
  PRIVILEGED_ROLE_SLUGS,
  buildTotpUri,
  decryptMfaSecret,
  encryptMfaSecret,
  generateBackupCodes,
  generateBase32Secret,
  hasPrivilegedPermissions,
  hashBackupCode,
  validateSafeAssetUrl,
  validateSafeWebsiteUrl,
  verifyAndConsumeBackupCode,
  verifyTotpCode,
} from '../utils/security.ts';

function sanitizeDbError(context: string, err: unknown): never {
  console.error(`${context}:`, err);
  if (err instanceof AppError) throw err;
  const pgCode = (err as { code?: string } | undefined)?.code;
  if (pgCode === '23505') {
    throw new AppError(409, 'A record with the same unique code, name, or email already exists.');
  }
  if (pgCode === '23503') {
    throw new AppError(400, 'Referenced record does not exist or cannot be removed while linked.');
  }
  throw new AppError(500, 'Database operation failed. Please try again later.');
}

export class AppError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

// ============================================================================
// BRANCHES SERVICE
// ============================================================================

export async function listBranches(
  actor: AuthContextUser,
  query: {
    search?: string;
    includeDeleted?: boolean;
    page?: number;
    pageSize?: number;
  }
) {
  try {
    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize || 25));
    const offset = (page - 1) * pageSize;

    const scope = resolveBranchScope(actor);
    const conditions = [];

    if (!query.includeDeleted) conditions.push(isNull(branches.deletedAt));
    if (scope.scopedBranchId !== null) {
      conditions.push(eq(branches.id, scope.scopedBranchId));
    }
    if (query.search?.trim()) {
      const p = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(branches.code, p),
          ilike(branches.name, p),
          ilike(branches.city, p),
          ilike(branches.managerName, p)
        )
      );
    }

    const whereClause = conditions.length ? and(...conditions) : undefined;
    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(branches)
      .where(whereClause);

    const items = await db
      .select()
      .from(branches)
      .where(whereClause)
      .orderBy(desc(branches.isMain), asc(branches.name))
      .limit(pageSize)
      .offset(offset);

    return { items, total: countRow?.count || 0, page, pageSize };
  } catch (err) {
    sanitizeDbError('listBranches', err);
  }
}

export async function createBranch(
  actor: AuthContextUser,
  input: {
    code: string;
    name: string;
    city: string;
    region?: string;
    country?: string;
    phone?: string;
    email?: string;
    address?: string;
    managerName?: string;
    isMain?: boolean;
    isActive?: boolean;
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      if (input.isMain) {
        await tx.update(branches).set({ isMain: false, updatedAt: new Date() });
      }
      const [created] = await tx
        .insert(branches)
        .values({
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          city: input.city.trim(),
          region: (input.region || '').trim(),
          country: (input.country || 'Somaliland').trim(),
          phone: (input.phone || '').trim(),
          email: (input.email || '').trim(),
          address: (input.address || '').trim(),
          managerName: (input.managerName || '').trim(),
          isMain: Boolean(input.isMain),
          isActive: input.isActive ?? true,
        })
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: created.id,
        module: 'branches',
        action: 'CREATE_BRANCH',
        entityType: 'branches',
        entityId: created.id,
        newValues: created,
        req,
      });
      return created;
    });
  } catch (err) {
    sanitizeDbError('createBranch', err);
  }
}

export async function updateBranch(
  actor: AuthContextUser,
  id: number,
  input: {
    code?: string;
    name?: string;
    city?: string;
    region?: string;
    country?: string;
    phone?: string;
    email?: string;
    address?: string;
    managerName?: string;
    isMain?: boolean;
    isActive?: boolean;
    version: number;
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(branches)
        .where(and(eq(branches.id, id), isNull(branches.deletedAt)))
        .limit(1);

      if (!existing) throw new AppError(404, 'Branch not found');
      if (existing.version !== input.version) {
        throw new AppError(409, 'Branch was modified by another user. Reload and retry.');
      }
      if (input.isMain) {
        await tx.update(branches).set({ isMain: false, updatedAt: new Date() });
      }

      const [updated] = await tx
        .update(branches)
        .set({
          code: input.code ? input.code.trim().toUpperCase() : existing.code,
          name: input.name ? input.name.trim() : existing.name,
          city: input.city ? input.city.trim() : existing.city,
          region: input.region !== undefined ? input.region.trim() : existing.region,
          country: input.country !== undefined ? input.country.trim() : existing.country,
          phone: input.phone !== undefined ? input.phone.trim() : existing.phone,
          email: input.email !== undefined ? input.email.trim() : existing.email,
          address: input.address !== undefined ? input.address.trim() : existing.address,
          managerName:
            input.managerName !== undefined ? input.managerName.trim() : existing.managerName,
          isMain: input.isMain !== undefined ? input.isMain : existing.isMain,
          isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(branches.id, id), eq(branches.version, input.version)))
        .returning();

      if (!updated) throw new AppError(409, 'Concurrent update detected.');

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: updated.id,
        module: 'branches',
        action: 'UPDATE_BRANCH',
        entityType: 'branches',
        entityId: updated.id,
        oldValues: existing,
        newValues: updated,
        req,
      });
      return updated;
    });
  } catch (err) {
    sanitizeDbError('updateBranch', err);
  }
}

export async function softDeleteBranch(actor: AuthContextUser, id: number, req: Request) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(branches)
        .where(and(eq(branches.id, id), isNull(branches.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Branch not found');
      if (existing.isMain) throw new AppError(400, 'Main head office branch cannot be deleted.');

      const [deleted] = await tx
        .update(branches)
        .set({ deletedAt: new Date(), isActive: false, updatedAt: new Date() })
        .where(eq(branches.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: id,
        module: 'branches',
        action: 'DELETE_BRANCH',
        entityType: 'branches',
        entityId: id,
        oldValues: existing,
        req,
      });
      return deleted;
    });
  } catch (err) {
    sanitizeDbError('softDeleteBranch', err);
  }
}

export async function restoreBranch(actor: AuthContextUser, id: number, req: Request) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(branches)
        .where(and(eq(branches.id, id), isNotNull(branches.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'Deleted branch not found');

      const [restored] = await tx
        .update(branches)
        .set({ deletedAt: null, isActive: true, updatedAt: new Date() })
        .where(eq(branches.id, id))
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: id,
        module: 'branches',
        action: 'RESTORE_BRANCH',
        entityType: 'branches',
        entityId: id,
        newValues: restored,
        req,
      });
      return restored;
    });
  } catch (err) {
    sanitizeDbError('restoreBranch', err);
  }
}

// ============================================================================
// ROLES & PERMISSIONS SERVICE
// ============================================================================

export async function listRolesWithPermissions() {
  try {
    const roleRows = await db.select().from(roles).orderBy(asc(roles.id));
    const permRows = await db.select().from(permissions).orderBy(asc(permissions.module), asc(permissions.id));
    const links = await db.select().from(rolePermissions);

    const permById = new Map(permRows.map((p) => [p.id, p]));
    const items = roleRows.map((role) => {
      const assigned = links
        .filter((l) => l.roleId === role.id)
        .map((l) => permById.get(l.permissionId)?.code)
        .filter((c): c is string => Boolean(c));
      return {
        ...role,
        permissions: assigned,
      };
    });

    return { items, allPermissions: permRows };
  } catch (err) {
    sanitizeDbError('listRolesWithPermissions', err);
  }
}

export async function createCustomRole(
  actor: AuthContextUser,
  input: {
    name: string;
    description?: string;
    hasAllBranches?: boolean;
    permissionCodes: string[];
  },
  req: Request
) {
  try {
    const slug = input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');

    if (!slug || PRIVILEGED_ROLE_SLUGS.has(slug)) {
      throw new AppError(403, 'Forbidden: Cannot create a role using a reserved system role name.');
    }

    if (actor.roleSlug !== 'super_admin') {
      if (hasPrivilegedPermissions(input.permissionCodes)) {
        await writeSecurityEvent({
          userId: actor.id,
          branchId: actor.branchId,
          action: 'ROLE_ESCALATION_BLOCKED',
          entityType: 'roles',
          newValues: { attemptedPermissions: input.permissionCodes },
          req,
        });
        throw new AppError(
          403,
          'Forbidden: Only a Super Admin can grant administrative or security permissions.'
        );
      }
      if (input.hasAllBranches && !actor.hasAllBranches) {
        throw new AppError(
          403,
          'Forbidden: Cannot create a cross-branch role from a single-branch account.'
        );
      }
    }

    return await db.transaction(async (tx) => {
      const [role] = await tx
        .insert(roles)
        .values({
          name: input.name.trim(),
          slug,
          description: (input.description || '').trim(),
          isSystem: false,
          hasAllBranches: Boolean(input.hasAllBranches),
        })
        .returning();

      const allPerms = await tx.select().from(permissions);
      const permMap = new Map(allPerms.map((p) => [p.code, p.id]));
      const pairs = input.permissionCodes
        .map((c) => permMap.get(c))
        .filter((id): id is number => typeof id === 'number')
        .map((permissionId) => ({ roleId: role.id, permissionId }));

      if (pairs.length > 0) {
        await tx.insert(rolePermissions).values(pairs).onConflictDoNothing();
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'roles',
        action: 'CREATE_ROLE',
        entityType: 'roles',
        entityId: role.id,
        newValues: { ...role, permissions: input.permissionCodes },
        req,
      });
      return { ...role, permissions: input.permissionCodes };
    });
  } catch (err) {
    sanitizeDbError('createCustomRole', err);
  }
}

export async function updateRolePermissions(
  actor: AuthContextUser,
  roleId: number,
  input: {
    name?: string;
    description?: string;
    hasAllBranches?: boolean;
    permissionCodes: string[];
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(roles).where(eq(roles.id, roleId)).limit(1);
      if (!existing) throw new AppError(404, 'Role not found');
      if (existing.slug === 'super_admin') {
        throw new AppError(400, 'Super Admin permissions cannot be restricted.');
      }

      if (actor.roleSlug !== 'super_admin') {
        if (PRIVILEGED_ROLE_SLUGS.has(existing.slug)) {
          await writeSecurityEvent({
            userId: actor.id,
            branchId: actor.branchId,
            action: 'ADMIN_ROLE_MODIFICATION_BLOCKED',
            entityType: 'roles',
            entityId: roleId,
            req,
          });
          throw new AppError(403, 'Forbidden: Only Super Admin can modify Administrator roles.');
        }

        const currentLinks = await tx
          .select({ code: permissions.code })
          .from(rolePermissions)
          .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
          .where(eq(rolePermissions.roleId, roleId));
        const currentCodes = new Set(currentLinks.map((l) => l.code));
        const nextCodes = new Set(input.permissionCodes);

        const addingPrivileged = input.permissionCodes.some(
          (code) => !currentCodes.has(code) && hasPrivilegedPermissions([code])
        );
        const removingPrivileged = [...currentCodes].some(
          (code) => !nextCodes.has(code) && hasPrivilegedPermissions([code])
        );

        if (addingPrivileged || removingPrivileged) {
          await writeSecurityEvent({
            userId: actor.id,
            branchId: actor.branchId,
            action: 'ROLE_PRIVILEGE_ESCALATION_BLOCKED',
            entityType: 'roles',
            entityId: roleId,
            newValues: { attemptedPermissions: input.permissionCodes },
            req,
          });
          throw new AppError(
            403,
            'Forbidden: Only Super Admin can assign or revoke administrative permissions.'
          );
        }

        if (input.hasAllBranches === true && !existing.hasAllBranches && !actor.hasAllBranches) {
          throw new AppError(403, 'Forbidden: Cannot grant cross-branch access.');
        }
      }

      const [updated] = await tx
        .update(roles)
        .set({
          name: input.name && !existing.isSystem ? input.name.trim() : existing.name,
          description: input.description !== undefined ? input.description.trim() : existing.description,
          hasAllBranches:
            input.hasAllBranches !== undefined ? input.hasAllBranches : existing.hasAllBranches,
          updatedAt: new Date(),
        })
        .where(eq(roles.id, roleId))
        .returning();

      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      const allPerms = await tx.select().from(permissions);
      const permMap = new Map(allPerms.map((p) => [p.code, p.id]));
      const pairs = input.permissionCodes
        .map((c) => permMap.get(c))
        .filter((id): id is number => typeof id === 'number')
        .map((permissionId) => ({ roleId, permissionId }));
      if (pairs.length > 0) {
        await tx.insert(rolePermissions).values(pairs).onConflictDoNothing();
      }

      // Immediately revoke active sessions of users assigned to this role so new permissions take effect cleanly
      const affectedUsers = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.roleId, roleId), isNull(users.deletedAt)));
      for (const u of affectedUsers) {
        await tx
          .update(sessions)
          .set({ revokedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(sessions.userId, u.id), isNull(sessions.revokedAt)));
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'roles',
        action: 'UPDATE_ROLE_PERMISSIONS',
        entityType: 'roles',
        entityId: roleId,
        newValues: { role: updated.name, permissions: input.permissionCodes },
        req,
      });

      return { ...updated, permissions: input.permissionCodes };
    });
  } catch (err) {
    sanitizeDbError('updateRolePermissions', err);
  }
}

// ============================================================================
// USERS & SESSIONS SERVICE
// ============================================================================

export async function listUsers(
  actor: AuthContextUser,
  query: {
    search?: string;
    status?: string;
    branchId?: string;
    includeDeleted?: boolean;
    page?: number;
    pageSize?: number;
  }
) {
  try {
    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize || 25));
    const offset = (page - 1) * pageSize;

    const scope = resolveBranchScope(actor, query.branchId);
    if (!scope.allowed) {
      throw new AppError(403, 'Access denied for requested branch.');
    }

    const conditions = [];
    if (!query.includeDeleted) conditions.push(isNull(users.deletedAt));
    if (scope.scopedBranchId !== null) conditions.push(eq(users.branchId, scope.scopedBranchId));
    if (query.status && ['ACTIVE', 'INACTIVE', 'SUSPENDED'].includes(query.status)) {
      conditions.push(eq(users.status, query.status as 'ACTIVE' | 'INACTIVE' | 'SUSPENDED'));
    }
    if (query.search?.trim()) {
      const p = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(users.fullName, p),
          ilike(users.email, p),
          ilike(users.employeeCode, p),
          ilike(users.phone, p)
        )
      );
    }

    const whereClause = conditions.length ? and(...conditions) : undefined;

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(whereClause);

    const rows = await db
      .select({
        id: users.id,
        uid: users.uid,
        employeeCode: users.employeeCode,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        roleId: users.roleId,
        roleName: roles.name,
        roleSlug: roles.slug,
        branchId: users.branchId,
        branchName: branches.name,
        status: users.status,
        hasAllBranches: users.hasAllBranches,
        lastLoginAt: users.lastLoginAt,
        version: users.version,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
        deletedAt: users.deletedAt,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .leftJoin(branches, eq(users.branchId, branches.id))
      .where(whereClause)
      .orderBy(desc(users.createdAt), asc(users.id))
      .limit(pageSize)
      .offset(offset);

    return { items: rows, total: countRow?.count || 0, page, pageSize };
  } catch (err) {
    sanitizeDbError('listUsers', err);
  }
}

export async function createOrInviteUser(
  actor: AuthContextUser,
  input: {
    fullName: string;
    email: string;
    phone?: string;
    roleId: number;
    branchId?: number | null;
    hasAllBranches?: boolean;
    status?: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, input.roleId)).limit(1);
      if (!role) throw new AppError(400, 'Selected role does not exist.');

      const rolePerms = await tx
        .select({ code: permissions.code })
        .from(rolePermissions)
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(eq(rolePermissions.roleId, role.id));
      const rolePermCodes = rolePerms.map((p) => p.code);

      if (actor.roleSlug !== 'super_admin') {
        if (PRIVILEGED_ROLE_SLUGS.has(role.slug) || hasPrivilegedPermissions(rolePermCodes)) {
          await writeSecurityEvent({
            userId: actor.id,
            branchId: actor.branchId,
            action: 'PRIVILEGED_USER_CREATION_BLOCKED',
            entityType: 'users',
            newValues: { targetEmail: input.email, targetRole: role.slug },
            req,
          });
          throw new AppError(
            403,
            'Forbidden: Only Super Admin can create Super Admin or Administrator accounts.'
          );
        }
        if ((input.hasAllBranches || role.hasAllBranches) && !actor.hasAllBranches) {
          throw new AppError(403, 'Forbidden: Cannot grant cross-branch access.');
        }
      }

      const targetBranchId = input.branchId !== undefined ? input.branchId : actor.branchId ?? null;
      const scope = resolveBranchScope(actor, targetBranchId);
      if (!scope.allowed) {
        throw new AppError(403, 'Forbidden: You cannot provision staff outside your branch.');
      }

      const resolvedAllBranches =
        actor.roleSlug === 'super_admin' || actor.hasAllBranches
          ? input.hasAllBranches ?? role.hasAllBranches
          : false;

      const [countRow] = await tx.select({ count: sql<number>`count(*)::int` }).from(users);
      const nextEmpSeq = (countRow?.count || 0) + 1;
      const employeeCode = `EMP-${String(nextEmpSeq).padStart(4, '0')}`;

      const [created] = await tx
        .insert(users)
        .values({
          employeeCode,
          fullName: input.fullName.trim(),
          email: input.email.trim().toLowerCase(),
          phone: (input.phone || '').trim(),
          roleId: input.roleId,
          branchId: scope.scopedBranchId ?? targetBranchId,
          hasAllBranches: resolvedAllBranches,
          status: input.status || 'ACTIVE',
        })
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'users',
        action: 'CREATE_USER',
        entityType: 'users',
        entityId: created.id,
        newValues: created,
        req,
      });

      return created;
    });
  } catch (err) {
    sanitizeDbError('createOrInviteUser', err);
  }
}

export async function updateUserRecord(
  actor: AuthContextUser,
  userId: number,
  input: {
    fullName?: string;
    phone?: string;
    roleId?: number;
    branchId?: number | null;
    hasAllBranches?: boolean;
    status?: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
    version: number;
  },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'User not found');
      if (existing.version !== input.version) {
        throw new AppError(409, 'User record was modified concurrently. Refresh and retry.');
      }

      const existingScope = resolveBranchScope(actor, existing.branchId);
      if (!existingScope.allowed) {
        throw new AppError(403, 'Forbidden: Cannot manage staff outside your assigned branch.');
      }

      // Block all self-privilege or self-status tampering
      if (existing.id === actor.id) {
        if (input.status && input.status !== 'ACTIVE') {
          throw new AppError(400, 'You cannot deactivate or suspend your own active account.');
        }
        if (input.roleId !== undefined && input.roleId !== existing.roleId) {
          await writeSecurityEvent({
            userId: actor.id,
            branchId: actor.branchId,
            action: 'SELF_ROLE_ESCALATION_BLOCKED',
            entityType: 'users',
            entityId: userId,
            newValues: { attemptedRoleId: input.roleId },
            req,
          });
          throw new AppError(403, 'Forbidden: You cannot modify your own role assignment.');
        }
        if (input.hasAllBranches !== undefined && input.hasAllBranches !== existing.hasAllBranches) {
          throw new AppError(403, 'Forbidden: You cannot modify your own branch access scope.');
        }
        if (input.branchId !== undefined && input.branchId !== existing.branchId) {
          throw new AppError(403, 'Forbidden: You cannot reassign your own branch.');
        }
      }

      const [existingRole] = await tx.select().from(roles).where(eq(roles.id, existing.roleId)).limit(1);
      const targetRoleId = input.roleId ?? existing.roleId;
      const [targetRole] =
        targetRoleId === existing.roleId
          ? [existingRole]
          : await tx.select().from(roles).where(eq(roles.id, targetRoleId)).limit(1);
      if (!targetRole) throw new AppError(400, 'Selected role does not exist.');

      if (actor.roleSlug !== 'super_admin') {
        const existingIsPriv = existingRole && PRIVILEGED_ROLE_SLUGS.has(existingRole.slug);
        const targetIsPriv = PRIVILEGED_ROLE_SLUGS.has(targetRole.slug);

        const targetPerms = await tx
          .select({ code: permissions.code })
          .from(rolePermissions)
          .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
          .where(eq(rolePermissions.roleId, targetRole.id));
        const targetHasPrivPerms = hasPrivilegedPermissions(targetPerms.map((p) => p.code));

        if (existingIsPriv || targetIsPriv || (input.roleId !== undefined && targetHasPrivPerms)) {
          await writeSecurityEvent({
            userId: actor.id,
            branchId: actor.branchId,
            action: 'PRIVILEGE_ESCALATION_BLOCKED',
            entityType: 'users',
            entityId: userId,
            newValues: { targetRole: targetRole.slug },
            req,
          });
          throw new AppError(
            403,
            'Forbidden: Only Super Admin can manage Super Admin or Administrator privileges.'
          );
        }

        if (input.hasAllBranches === true && !actor.hasAllBranches) {
          throw new AppError(403, 'Forbidden: Cannot grant cross-branch access.');
        }
        if (input.branchId !== undefined && !resolveBranchScope(actor, input.branchId).allowed) {
          throw new AppError(403, 'Forbidden: Cannot move staff to an unauthorized branch.');
        }
      }

      const nextRoleId = input.roleId ?? existing.roleId;
      const nextBranchId = input.branchId !== undefined ? input.branchId : existing.branchId;
      const nextAllBranches =
        input.hasAllBranches !== undefined ? input.hasAllBranches : existing.hasAllBranches;
      const nextStatus = input.status ?? existing.status;

      const [updated] = await tx
        .update(users)
        .set({
          fullName: input.fullName ? input.fullName.trim() : existing.fullName,
          phone: input.phone !== undefined ? input.phone.trim() : existing.phone,
          roleId: nextRoleId,
          branchId: nextBranchId,
          hasAllBranches: nextAllBranches,
          status: nextStatus,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, userId), eq(users.version, input.version)))
        .returning();

      if (!updated) throw new AppError(409, 'Concurrent update conflict.');

      const privilegeOrStatusChanged =
        nextStatus !== 'ACTIVE' ||
        nextRoleId !== existing.roleId ||
        nextBranchId !== existing.branchId ||
        nextAllBranches !== existing.hasAllBranches;

      // Revoke active sessions immediately on suspension, inactivation, or any role/branch scope change
      if (privilegeOrStatusChanged) {
        await tx
          .update(sessions)
          .set({ revokedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
        if (nextStatus !== 'ACTIVE' && existing.uid) {
          try {
            await adminAuth.revokeRefreshTokens(existing.uid);
          } catch {
            // Firebase user may not exist for pre-provisioned records
          }
        }
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'users',
        action: 'UPDATE_USER',
        entityType: 'users',
        entityId: userId,
        oldValues: existing,
        newValues: updated,
        req,
      });

      return updated;
    });
  } catch (err) {
    sanitizeDbError('updateUserRecord', err);
  }
}

export async function softDeleteUser(actor: AuthContextUser, userId: number, req: Request) {
  try {
    if (actor.id === userId) throw new AppError(400, 'You cannot delete your own account.');
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .limit(1);
      if (!existing) throw new AppError(404, 'User not found');

      if (!resolveBranchScope(actor, existing.branchId).allowed) {
        throw new AppError(403, 'Forbidden: Cannot remove staff outside your assigned branch.');
      }

      const [existingRole] = await tx.select().from(roles).where(eq(roles.id, existing.roleId)).limit(1);
      if (actor.roleSlug !== 'super_admin' && existingRole && PRIVILEGED_ROLE_SLUGS.has(existingRole.slug)) {
        throw new AppError(403, 'Forbidden: Only Super Admin can remove administrative accounts.');
      }

      const [deleted] = await tx
        .update(users)
        .set({ deletedAt: new Date(), status: 'INACTIVE', updatedAt: new Date() })
        .where(eq(users.id, userId))
        .returning();

      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      if (existing.uid) {
        try {
          await adminAuth.revokeRefreshTokens(existing.uid);
        } catch {
          // Ignore if Firebase user is absent
        }
      }

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'users',
        action: 'DELETE_USER',
        entityType: 'users',
        entityId: userId,
        oldValues: existing,
        req,
      });
      return deleted;
    });
  } catch (err) {
    sanitizeDbError('softDeleteUser', err);
  }
}

export async function listActiveSessions(actor: AuthContextUser) {
  try {
    const canManageUsers = actor.roleSlug === 'super_admin' || actor.permissions.includes('users.manage');
    const conds = [];
    if (!canManageUsers) {
      conds.push(eq(sessions.userId, actor.id));
    } else if (!actor.hasAllBranches && actor.roleSlug !== 'super_admin' && actor.branchId) {
      conds.push(eq(users.branchId, actor.branchId));
    }

    return await db
      .select({
        id: sessions.id,
        userId: sessions.userId,
        userFullName: users.fullName,
        userEmail: users.email,
        ipAddress: sessions.ipAddress,
        userAgent: sessions.userAgent,
        expiresAt: sessions.expiresAt,
        revokedAt: sessions.revokedAt,
        createdAt: sessions.createdAt,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(sessions.createdAt))
      .limit(50);
  } catch (err) {
    sanitizeDbError('listActiveSessions', err);
  }
}

export async function revokeSessionById(actor: AuthContextUser, sessionId: number, req: Request) {
  try {
    const [target] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    if (!target) throw new AppError(404, 'Session not found');
    const canManageUsers = actor.roleSlug === 'super_admin' || actor.permissions.includes('users.manage');
    if (target.userId !== actor.id && !canManageUsers) {
      throw new AppError(403, 'Not authorized to revoke this session');
    }

    if (target.userId !== actor.id) {
      const [targetUser] = await db
        .select({ branchId: users.branchId, roleSlug: roles.slug })
        .from(users)
        .innerJoin(roles, eq(users.roleId, roles.id))
        .where(eq(users.id, target.userId))
        .limit(1);
      if (targetUser && actor.roleSlug !== 'super_admin') {
        if (PRIVILEGED_ROLE_SLUGS.has(targetUser.roleSlug)) {
          throw new AppError(403, 'Forbidden: Cannot revoke a Super Admin or Admin session.');
        }
        if (!resolveBranchScope(actor, targetUser.branchId).allowed) {
          throw new AppError(403, 'Forbidden: Cannot revoke sessions from another branch.');
        }
      }
    }

    const [revoked] = await db
      .update(sessions)
      .set({ revokedAt: new Date(), updatedAt: new Date() })
      .where(eq(sessions.id, sessionId))
      .returning();

    await writeAuditLog(db, {
      userId: actor.id,
      branchId: actor.branchId,
      module: 'auth',
      action: 'REVOKE_SESSION',
      entityType: 'sessions',
      entityId: sessionId,
      req,
    });
    return revoked;
  } catch (err) {
    sanitizeDbError('revokeSessionById', err);
  }
}

export async function logoutAllUserSessions(actor: AuthContextUser, req: Request) {
  try {
    const now = new Date();
    const revokedRows = await db
      .update(sessions)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(sessions.userId, actor.id), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });

    try {
      await adminAuth.revokeRefreshTokens(actor.uid);
    } catch {
      // Ignore Firebase error if token belongs to deleted/test UID
    }

    await writeAuditLog(db, {
      userId: actor.id,
      branchId: actor.branchId,
      module: 'auth',
      action: 'LOGOUT_ALL_SESSIONS',
      entityType: 'users',
      entityId: actor.id,
      newValues: { revokedCount: revokedRows.length },
      req,
    });

    return { ok: true, revokedCount: revokedRows.length };
  } catch (err) {
    sanitizeDbError('logoutAllUserSessions', err);
  }
}

// ============================================================================
// TWO-FACTOR AUTHENTICATION (RFC-6238 TOTP MFA)
// ============================================================================

export async function getUserMfaStatus(actor: AuthContextUser) {
  try {
    const [row] = await db
      .select({
        mfaEnabled: users.mfaEnabled,
        mfaBackupCodesHash: users.mfaBackupCodesHash,
        lastReauthAt: users.lastReauthAt,
      })
      .from(users)
      .where(eq(users.id, actor.id))
      .limit(1);
    return {
      mfaEnabled: Boolean(row?.mfaEnabled),
      backupCodesRemaining: Array.isArray(row?.mfaBackupCodesHash)
        ? row.mfaBackupCodesHash.length
        : 0,
      lastReauthAt: row?.lastReauthAt ?? null,
    };
  } catch (err) {
    sanitizeDbError('getUserMfaStatus', err);
  }
}

export async function initiateMfaSetup(actor: AuthContextUser, req: Request) {
  try {
    const secret = generateBase32Secret(20);
    const encrypted = encryptMfaSecret(secret);
    const otpauthUri = buildTotpUri({
      secret,
      email: actor.email,
      issuer: 'GALEYR Cargo ERP',
    });

    await db
      .update(users)
      .set({
        mfaSecretEncrypted: encrypted,
        updatedAt: new Date(),
      })
      .where(eq(users.id, actor.id));

    await writeAuditLog(db, {
      userId: actor.id,
      branchId: actor.branchId,
      module: 'security',
      action: 'MFA_SETUP_INITIATED',
      entityType: 'users',
      entityId: actor.id,
      req,
    });

    return {
      secret,
      otpauthUri,
    };
  } catch (err) {
    sanitizeDbError('initiateMfaSetup', err);
  }
}

export async function confirmMfaEnable(
  actor: AuthContextUser,
  code: string,
  req: Request
) {
  try {
    const [row] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
    if (!row || !row.mfaSecretEncrypted) {
      throw new AppError(400, 'Start two-factor setup before verifying a code.');
    }

    const secret = decryptMfaSecret(row.mfaSecretEncrypted);
    const now = new Date();
    if (!verifyTotpCode(secret, code, 1, now.getTime())) {
      const lockEval = evaluateAccountLock(row.failedLoginAttempts, row.lockedUntil, now);
      await db
        .update(users)
        .set({
          failedLoginAttempts: lockEval.nextFailedCount,
          lockedUntil: lockEval.nextLockedUntil,
          updatedAt: now,
        })
        .where(eq(users.id, actor.id));
      await writeSecurityEvent({
        userId: actor.id,
        branchId: actor.branchId,
        action: 'MFA_ENABLE_FAILED',
        entityType: 'users',
        entityId: actor.id,
        req,
      });
      throw new AppError(400, 'Invalid authenticator code. Please check your device clock and retry.');
    }

    const backupCodes = generateBackupCodes(8);
    const backupHashes = backupCodes.map(hashBackupCode);

    await db
      .update(users)
      .set({
        mfaEnabled: true,
        mfaBackupCodesHash: backupHashes,
        lastReauthAt: now,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: now,
      })
      .where(eq(users.id, actor.id));

    await writeAuditLog(db, {
      userId: actor.id,
      branchId: actor.branchId,
      module: 'security',
      action: 'MFA_ENABLED',
      entityType: 'users',
      entityId: actor.id,
      newValues: { mfaEnabled: true, backupCodesCount: backupCodes.length },
      req,
    });

    return { mfaEnabled: true, backupCodes };
  } catch (err) {
    sanitizeDbError('confirmMfaEnable', err);
  }
}

export async function verifyMfaChallenge(
  actor: AuthContextUser,
  code: string,
  req: Request
) {
  try {
    const [row] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
    if (!row || !row.mfaEnabled || !row.mfaSecretEncrypted) {
      throw new AppError(400, 'Two-factor authentication is not enabled on this account.');
    }

    const now = new Date();
    const secret = decryptMfaSecret(row.mfaSecretEncrypted);
    const totpOk = verifyTotpCode(secret, code, 1, now.getTime());

    let backupOk = false;
    let remainingHashes = row.mfaBackupCodesHash || [];
    if (!totpOk && remainingHashes.length > 0) {
      const check = verifyAndConsumeBackupCode(code, remainingHashes);
      backupOk = check.valid;
      remainingHashes = check.remainingHashes;
    }

    if (!totpOk && !backupOk) {
      const lockEval = evaluateAccountLock(row.failedLoginAttempts, row.lockedUntil, now);
      await db
        .update(users)
        .set({
          failedLoginAttempts: lockEval.nextFailedCount,
          lockedUntil: lockEval.nextLockedUntil,
          updatedAt: now,
        })
        .where(eq(users.id, actor.id));

      await writeSecurityEvent({
        userId: actor.id,
        branchId: actor.branchId,
        action: 'MFA_VERIFY_FAILED',
        entityType: 'users',
        entityId: actor.id,
        req,
      });

      throw new AppError(
        lockEval.nextLockedUntil ? 423 : 403,
        lockEval.nextLockedUntil
          ? 'Too many failed MFA attempts. Account locked for 15 minutes.'
          : 'Invalid two-factor authentication code.'
      );
    }

    await db
      .update(users)
      .set({
        lastReauthAt: now,
        failedLoginAttempts: 0,
        lockedUntil: null,
        mfaBackupCodesHash: remainingHashes,
        updatedAt: now,
      })
      .where(eq(users.id, actor.id));

    await writeAuditLog(db, {
      userId: actor.id,
      branchId: actor.branchId,
      module: 'security',
      action: 'MFA_VERIFIED',
      entityType: 'users',
      entityId: actor.id,
      newValues: { method: totpOk ? 'TOTP' : 'BACKUP_CODE' },
      req,
    });

    return { verified: true, backupCodesRemaining: remainingHashes.length };
  } catch (err) {
    sanitizeDbError('verifyMfaChallenge', err);
  }
}

export async function disableMfaForUser(
  actor: AuthContextUser,
  code: string,
  req: Request
) {
  try {
    await verifyMfaChallenge(actor, code, req);

    await db
      .update(users)
      .set({
        mfaEnabled: false,
        mfaSecretEncrypted: '',
        mfaBackupCodesHash: [],
        lastReauthAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, actor.id));

    await writeAuditLog(db, {
      userId: actor.id,
      branchId: actor.branchId,
      module: 'security',
      action: 'MFA_DISABLED',
      entityType: 'users',
      entityId: actor.id,
      req,
    });

    return { mfaEnabled: false };
  } catch (err) {
    sanitizeDbError('disableMfaForUser', err);
  }
}

// ============================================================================
// COMPANY SETTINGS, DOCUMENT SETTINGS, NUMBERING SETTINGS
// ============================================================================

export async function getAllSettings() {
  try {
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
    const numbering = await listNumberingSettings();

    return { company, documents, numbering };
  } catch (err) {
    sanitizeDbError('getAllSettings', err);
  }
}

export async function updateCompanySettings(
  actor: AuthContextUser,
  input: Partial<typeof companySettings.$inferInsert> & { version: number },
  req: Request
) {
  try {
    let safeWebsite = input.website;
    let safeLogoUrl = input.logoUrl;
    let safeStampUrl = input.stampUrl;
    let safeSignatureUrl = input.signatureUrl;

    try {
      if (input.website !== undefined) safeWebsite = validateSafeWebsiteUrl(input.website);
      if (input.logoUrl !== undefined) safeLogoUrl = validateSafeAssetUrl(input.logoUrl, 'Logo URL');
      if (input.stampUrl !== undefined) safeStampUrl = validateSafeAssetUrl(input.stampUrl, 'Stamp URL');
      if (input.signatureUrl !== undefined) {
        safeSignatureUrl = validateSafeAssetUrl(input.signatureUrl, 'Signature URL');
      }
    } catch (validationErr) {
      throw new AppError(
        400,
        validationErr instanceof Error ? validationErr.message : 'Invalid URL format.'
      );
    }

    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(companySettings)
        .where(eq(companySettings.singletonKey, 'DEFAULT'))
        .limit(1);
      if (!existing) throw new AppError(404, 'Company settings singleton missing');
      if (existing.version !== input.version) {
        throw new AppError(409, 'Company settings updated concurrently. Refresh and retry.');
      }

      const [updated] = await tx
        .update(companySettings)
        .set({
          companyName: input.companyName ?? existing.companyName,
          tagline: input.tagline ?? existing.tagline,
          phonePrimary: input.phonePrimary ?? existing.phonePrimary,
          phoneSecondary: input.phoneSecondary ?? existing.phoneSecondary,
          whatsapp: input.whatsapp ?? existing.whatsapp,
          email: input.email ?? existing.email,
          website: safeWebsite ?? existing.website,
          address: input.address ?? existing.address,
          city: input.city ?? existing.city,
          country: input.country ?? existing.country,
          defaultCurrency: input.defaultCurrency ?? existing.defaultCurrency,
          defaultLanguage: input.defaultLanguage ?? existing.defaultLanguage,
          taxRate: input.taxRate ?? existing.taxRate,
          logoUrl: safeLogoUrl ?? existing.logoUrl,
          stampUrl: safeStampUrl ?? existing.stampUrl,
          signatureUrl: safeSignatureUrl ?? existing.signatureUrl,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(companySettings.singletonKey, 'DEFAULT'),
            eq(companySettings.version, input.version)
          )
        )
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'settings',
        action: 'UPDATE_COMPANY_SETTINGS',
        entityType: 'company_settings',
        entityId: updated.id,
        oldValues: existing,
        newValues: updated,
        req,
      });
      return updated;
    });
  } catch (err) {
    sanitizeDbError('updateCompanySettings', err);
  }
}

export async function updateDocumentSettings(
  actor: AuthContextUser,
  input: Partial<typeof documentSettings.$inferInsert> & { version: number },
  req: Request
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(documentSettings)
        .where(eq(documentSettings.singletonKey, 'DEFAULT'))
        .limit(1);
      if (!existing) throw new AppError(404, 'Document settings singleton missing');
      if (existing.version !== input.version) {
        throw new AppError(409, 'Document settings updated concurrently. Refresh and retry.');
      }

      const [updated] = await tx
        .update(documentSettings)
        .set({
          receiptFooterEn: input.receiptFooterEn ?? existing.receiptFooterEn,
          receiptFooterSo: input.receiptFooterSo ?? existing.receiptFooterSo,
          invoiceFooterEn: input.invoiceFooterEn ?? existing.invoiceFooterEn,
          invoiceFooterSo: input.invoiceFooterSo ?? existing.invoiceFooterSo,
          waybillTerms: input.waybillTerms ?? existing.waybillTerms,
          showSomaliLabels:
            input.showSomaliLabels !== undefined
              ? input.showSomaliLabels
              : existing.showSomaliLabels,
          receiptPaperSize: input.receiptPaperSize ?? existing.receiptPaperSize,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(documentSettings.singletonKey, 'DEFAULT'),
            eq(documentSettings.version, input.version)
          )
        )
        .returning();

      await writeAuditLog(tx, {
        userId: actor.id,
        branchId: actor.branchId,
        module: 'settings',
        action: 'UPDATE_DOCUMENT_SETTINGS',
        entityType: 'document_settings',
        entityId: updated.id,
        oldValues: existing,
        newValues: updated,
        req,
      });
      return updated;
    });
  } catch (err) {
    sanitizeDbError('updateDocumentSettings', err);
  }
}

export async function updateNumberingConfig(
  actor: AuthContextUser,
  entity: NumberingEntity,
  input: { prefix: string; padding: number; nextNumber: number; resetYearly: boolean },
  req: Request
) {
  try {
    const updated = await updateNumberingSetting(entity, input);
    if (!updated) throw new AppError(404, 'Numbering entity not found');
    await writeAuditLog(db, {
      userId: actor.id,
      branchId: actor.branchId,
      module: 'settings',
      action: 'UPDATE_NUMBERING_SETTINGS',
      entityType: 'numbering_settings',
      entityId: updated.id,
      newValues: updated,
      req,
    });
    return updated;
  } catch (err) {
    sanitizeDbError('updateNumberingConfig', err);
  }
}

export async function runNumberingConcurrencyVerification(
  actor: AuthContextUser,
  entity: NumberingEntity,
  count: number,
  req: Request
) {
  try {
    const safeCount = Math.min(50, Math.max(1, count));
    const results = await Promise.all(
      Array.from({ length: safeCount }, () =>
        db.transaction(async (tx) => generateNextNumber(tx, entity))
      )
    );
    const numbers = results.map((r) => r.formatted);
    const uniqueCount = new Set(numbers).size;

    await writeAuditLog(db, {
      userId: actor.id,
      branchId: actor.branchId,
      module: 'settings',
      action: 'NUMBERING_CONCURRENCY_CHECK',
      entityType: 'numbering_settings',
      newValues: { entity, requested: safeCount, uniqueCount, sampleFirst: numbers[0], sampleLast: numbers[numbers.length - 1] },
      req,
    });

    return {
      entity,
      requested: safeCount,
      uniqueCount,
      duplicatesDetected: safeCount - uniqueCount,
      sampleFirst: numbers[0],
      sampleLast: numbers[numbers.length - 1],
    };
  } catch (err) {
    sanitizeDbError('runNumberingConcurrencyVerification', err);
  }
}
