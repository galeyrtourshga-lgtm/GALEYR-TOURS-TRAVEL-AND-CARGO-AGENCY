import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { verifyFirebaseIdToken } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import {
  branches,
  permissions,
  rolePermissions,
  roles,
  sessions,
  users,
} from '../db/schema.ts';
import { ensurePhase1Seeded } from '../db/seed.ts';
import { evaluateAccountLock, hasPermission } from '../utils/phase1Logic.ts';
import {
  decryptMfaSecret,
  getSessionIdleMinutes,
  isSessionInvalid,
  verifyAndConsumeBackupCode,
  verifyBootstrapSecret,
  verifyTotpCode,
} from '../utils/security.ts';
import { writeAuditLog, writeSecurityEvent } from '../services/audit.service.ts';

export interface AuthContextUser {
  id: number;
  uid: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string;
  roleId: number;
  roleName: string;
  roleSlug: string;
  branchId: number | null;
  branchName: string | null;
  hasAllBranches: boolean;
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  mfaEnabled: boolean;
  permissions: string[];
  sessionId: number;
  tokenHash: string;
}

export interface VerifiedTokenIdentity {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  auth_time?: number;
  iat?: number;
  exp?: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthContextUser;
}

export function hashSessionKey(uid: string, authTime: number): string {
  return crypto.createHash('sha256').update(`${uid}:${authTime}`).digest('hex');
}

async function loadPermissionsForRole(roleId: number): Promise<string[]> {
  const rows = await db
    .select({ code: permissions.code })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(eq(rolePermissions.roleId, roleId));
  return rows.map((r) => r.code);
}

/**
 * Returns whether the initial Super Admin account has already been provisioned.
 * Never exposes admin emails, user counts, or internal configuration.
 */
export async function getBootstrapStatus(): Promise<{ initialized: boolean }> {
  await ensurePhase1Seeded();
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(and(eq(roles.slug, 'super_admin'), isNull(users.deletedAt)));
  return { initialized: (row?.count || 0) > 0 };
}

/**
 * One-time atomic Super Admin initialization guarded by:
 * 1) Verified Firebase ID token with email_verified === true
 * 2) Server-side ADMIN_BOOTSTRAP_SECRET verified via timing-safe comparison
 * 3) PostgreSQL transaction advisory lock + super_admin count === 0 invariant
 */
export async function bootstrapSuperAdminWithToken(
  decoded: VerifiedTokenIdentity,
  providedSecret: string | undefined,
  req: Request
): Promise<{ statusCode: number; error?: string; user?: typeof users.$inferSelect }> {
  if (!decoded.uid || !decoded.email) {
    return { statusCode: 401, error: 'Unauthorized: Verified account must provide email.' };
  }
  if (decoded.email_verified !== true) {
    await writeSecurityEvent({
      action: 'BOOTSTRAP_UNVERIFIED_EMAIL_BLOCKED',
      entityType: 'users',
      newValues: { email: decoded.email },
      req,
    });
    return { statusCode: 403, error: 'Forbidden: Email address must be verified before setup.' };
  }

  const secretCheck = verifyBootstrapSecret(providedSecret);
  if (!secretCheck.allowed) {
    await writeSecurityEvent({
      action: 'BOOTSTRAP_INVALID_SECRET',
      entityType: 'users',
      newValues: { email: decoded.email },
      req,
    });
    return { statusCode: 403, error: secretCheck.reason || 'Forbidden: Invalid setup secret.' };
  }

  await ensurePhase1Seeded();
  const email = decoded.email.trim().toLowerCase();
  const displayName = (decoded.name || email.split('@')[0] || 'GALEYR Super Admin').trim();

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(94827101)`);

    const [superAdminCount] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(and(eq(roles.slug, 'super_admin'), isNull(users.deletedAt)));

    if ((superAdminCount?.count || 0) > 0) {
      return { conflict: true as const };
    }

    const [superRole] = await tx
      .select()
      .from(roles)
      .where(eq(roles.slug, 'super_admin'))
      .limit(1);
    const [mainBranch] = await tx
      .select()
      .from(branches)
      .where(eq(branches.isMain, true))
      .limit(1);

    if (!superRole) {
      throw new Error('System roles not initialized');
    }

    const [created] = await tx
      .insert(users)
      .values({
        uid: decoded.uid,
        employeeCode: 'EMP-0001',
        fullName: displayName,
        email,
        roleId: superRole.id,
        branchId: mainBranch?.id ?? null,
        status: 'ACTIVE',
        hasAllBranches: true,
        lastLoginAt: new Date(),
      })
      .returning();

    await writeAuditLog(tx, {
      userId: created.id,
      branchId: created.branchId,
      module: 'auth',
      action: 'BOOTSTRAP_SUPER_ADMIN',
      entityType: 'users',
      entityId: created.id,
      newValues: { email: created.email, role: 'Super Admin' },
      req,
    });

    return { conflict: false as const, user: created };
  });

  if (result.conflict) {
    await writeSecurityEvent({
      action: 'BOOTSTRAP_ALREADY_INITIALIZED_BLOCKED',
      entityType: 'users',
      newValues: { email },
      req,
    });
    return {
      statusCode: 410,
      error: 'Super Admin initialization is permanently closed.',
    };
  }

  return { statusCode: 201, user: result.user };
}

/**
 * Core post-token identity, binding, status, session, and RBAC loader.
 * Separated cleanly so both Express middleware and security integration tests exercise identical DB logic.
 */
export async function authenticateVerifiedIdentity(
  decoded: VerifiedTokenIdentity,
  req: Request
): Promise<
  | { ok: true; user: AuthContextUser }
  | { ok: false; statusCode: number; error: string }
> {
  const uid = decoded.uid;
  const email = (decoded.email || '').trim().toLowerCase();
  const displayName = (decoded.name || email.split('@')[0] || 'GALEYR User').trim();

  if (!uid || !email) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Unauthorized: Verified account must provide email',
    };
  }

  if (decoded.email_verified !== true) {
    await writeSecurityEvent({
      action: 'UNVERIFIED_EMAIL_REJECTED',
      entityType: 'users',
      newValues: { email },
      req,
    });
    return {
      ok: false,
      statusCode: 403,
      error: 'Email verification required before accessing GALEYR Cargo ERP.',
    };
  }

  await ensurePhase1Seeded();

  let [userRow] = await db
    .select()
    .from(users)
    .where(and(eq(users.uid, uid), isNull(users.deletedAt)))
    .limit(1);

  if (!userRow) {
    const [byEmail] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);

    if (byEmail) {
      // Prevent account takeover if an email row is already bound to a different UID
      if (byEmail.uid && byEmail.uid !== uid) {
        await writeSecurityEvent({
          userId: byEmail.id,
          branchId: byEmail.branchId,
          action: 'UID_MISMATCH_BLOCKED',
          entityType: 'users',
          entityId: byEmail.id,
          newValues: { email, expectedUidPresent: true },
          req,
        });
        return {
          ok: false,
          statusCode: 403,
          error: 'Account identity mismatch detected. Contact your Super Admin.',
        };
      }

      const [linked] = await db
        .update(users)
        .set({
          uid,
          fullName: byEmail.fullName || displayName,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, byEmail.id), isNull(users.uid)))
        .returning();

      if (!linked) {
        return {
          ok: false,
          statusCode: 403,
          error: 'Account identity could not be bound cleanly. Retry or contact Super Admin.',
        };
      }
      userRow = linked;

      await writeSecurityEvent({
        userId: userRow.id,
        branchId: userRow.branchId,
        module: 'auth',
        action: 'FIRST_LOGIN_UID_BOUND',
        entityType: 'users',
        entityId: userRow.id,
        newValues: { email: userRow.email },
        req,
      });
    } else {
      await writeSecurityEvent({
        action: 'UNPROVISIONED_LOGIN_DENIED',
        entityType: 'users',
        newValues: { email },
        req,
      });
      return {
        ok: false,
        statusCode: 403,
        error:
          'Account not provisioned. Ask your Super Admin to register your email in Users & RBAC.',
      };
    }
  }

  // Enforce active status
  if (userRow.status !== 'ACTIVE') {
    await writeSecurityEvent({
      userId: userRow.id,
      branchId: userRow.branchId,
      action: 'INACTIVE_ACCOUNT_LOGIN_DENIED',
      entityType: 'users',
      entityId: userRow.id,
      newValues: { status: userRow.status },
      req,
    });
    return {
      ok: false,
      statusCode: 403,
      error: `Account is ${userRow.status}. Contact an Administrator.`,
    };
  }

  const now = new Date();
  if (userRow.lockedUntil && userRow.lockedUntil.getTime() > now.getTime()) {
    const remainingMin = Math.ceil((userRow.lockedUntil.getTime() - now.getTime()) / 60_000);
    await writeSecurityEvent({
      userId: userRow.id,
      branchId: userRow.branchId,
      action: 'LOCKED_ACCOUNT_ACCESS_BLOCKED',
      entityType: 'users',
      entityId: userRow.id,
      newValues: { lockedUntil: userRow.lockedUntil.toISOString() },
      req,
    });
    return {
      ok: false,
      statusCode: 423,
      error: `Account temporarily locked due to repeated verification failures. Try again in ${remainingMin} minute(s).`,
    };
  }

  const authTime = typeof decoded.auth_time === 'number' ? decoded.auth_time : decoded.iat || 0;
  const tokenHash = hashSessionKey(uid, authTime);
  const expiresAt = new Date(
    decoded.exp ? decoded.exp * 1000 : now.getTime() + 3600 * 1000
  );
  const ipAddress =
    (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
    req.ip ||
    '';
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 300);

  let [sessionRow] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);

  if (!sessionRow) {
    if (expiresAt.getTime() <= now.getTime()) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Session expired. Please sign in again.',
      };
    }

    const [createdSession] = await db
      .insert(sessions)
      .values({
        userId: userRow.id,
        tokenHash,
        ipAddress,
        userAgent,
        expiresAt,
        lastActivityAt: now,
      })
      .onConflictDoUpdate({
        target: sessions.tokenHash,
        set: { updatedAt: now },
      })
      .returning();
    sessionRow = createdSession;
  }

  const sessionCheck = isSessionInvalid(sessionRow, now, getSessionIdleMinutes());
  if (sessionCheck.invalid) {
    if (!sessionRow.revokedAt) {
      await db
        .update(sessions)
        .set({ revokedAt: now, updatedAt: now })
        .where(eq(sessions.id, sessionRow.id));
    }
    return {
      ok: false,
      statusCode: 401,
      error: sessionCheck.reason || 'Session is no longer valid. Please sign in again.',
    };
  }

  // Refresh sliding activity timestamp at most once every 60s to preserve throughput
  if (now.getTime() - sessionRow.lastActivityAt.getTime() > 60_000) {
    await db
      .update(sessions)
      .set({ lastActivityAt: now, updatedAt: now })
      .where(eq(sessions.id, sessionRow.id));
  }

  const [roleRow] = await db.select().from(roles).where(eq(roles.id, userRow.roleId)).limit(1);
  if (!roleRow) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Assigned role no longer exists',
    };
  }

  const [branchRow] = userRow.branchId
    ? await db.select().from(branches).where(eq(branches.id, userRow.branchId)).limit(1)
    : [undefined];

  const permCodes = await loadPermissionsForRole(roleRow.id);

  return {
    ok: true,
    user: {
      id: userRow.id,
      uid,
      employeeCode: userRow.employeeCode,
      fullName: userRow.fullName,
      email: userRow.email,
      phone: userRow.phone,
      roleId: roleRow.id,
      roleName: roleRow.name,
      roleSlug: roleRow.slug,
      branchId: userRow.branchId,
      branchName: branchRow?.name ?? null,
      hasAllBranches: userRow.hasAllBranches || roleRow.hasAllBranches,
      status: userRow.status,
      mfaEnabled: userRow.mfaEnabled,
      permissions: permCodes,
      sessionId: sessionRow.id,
      tokenHash,
    },
  };
}

/**
 * Middleware verifying Firebase ID Token (with revocation check) on every protected API request,
 * synchronizing user identity atomically in PostgreSQL, checking ACTIVE user status,
 * verifying session revocation, expiry, and idle timeout, and loading role permissions.
 */
export const requireAuth = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Empty token' });
      return;
    }

    const decoded = await verifyFirebaseIdToken(token);
    const result = await authenticateVerifiedIdentity(
      {
        uid: decoded.uid,
        email: decoded.email,
        email_verified: decoded.email_verified,
        name: decoded.name,
        auth_time: decoded.auth_time,
        iat: decoded.iat,
        exp: decoded.exp,
      },
      req
    );

    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    req.user = result.user;
    next();
  } catch (error) {
    const errCode = (error as { code?: string } | undefined)?.code || 'auth/invalid-token';
    console.error('Authentication middleware error:', errCode);
    await writeSecurityEvent({
      action: 'TOKEN_VERIFICATION_FAILED',
      entityType: 'sessions',
      newValues: { code: errCode, path: req.originalUrl },
      req,
    });
    res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication token' });
  }
};

export const requirePermission = (permissionCode: string) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (!hasPermission(user, permissionCode)) {
      void writeSecurityEvent({
        userId: user.id,
        branchId: user.branchId,
        action: 'PERMISSION_DENIED',
        entityType: 'rbac',
        newValues: {
          requiredPermission: permissionCode,
          method: req.method,
          path: req.originalUrl,
        },
        req,
      });
      res.status(403).json({ error: `Forbidden: Missing permission "${permissionCode}"` });
      return;
    }
    next();
  };
};

const REAUTH_WINDOW_MS = 10 * 60_000;

/**
 * Enforces TOTP MFA step-up verification on sensitive security actions when MFA is enabled on the account.
 */
export const requireMfaIfEnabled = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const actor = req.user;
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (!actor.mfaEnabled) {
      next();
      return;
    }

    const [userRow] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, actor.id), isNull(users.deletedAt)))
      .limit(1);

    if (!userRow || !userRow.mfaEnabled || !userRow.mfaSecretEncrypted) {
      next();
      return;
    }

    const now = new Date();
    if (userRow.lastReauthAt && now.getTime() - userRow.lastReauthAt.getTime() <= REAUTH_WINDOW_MS) {
      next();
      return;
    }

    const mfaCode = String(req.headers['x-mfa-code'] || '').trim();
    if (!mfaCode) {
      res.status(403).json({
        error: 'Two-factor authentication code required in X-MFA-Code for this security action.',
        mfaRequired: true,
      });
      return;
    }

    const secret = decryptMfaSecret(userRow.mfaSecretEncrypted);
    const totpOk = verifyTotpCode(secret, mfaCode, 1, now.getTime());

    let backupOk = false;
    let remainingHashes = userRow.mfaBackupCodesHash || [];
    if (!totpOk && remainingHashes.length > 0) {
      const check = verifyAndConsumeBackupCode(mfaCode, remainingHashes);
      backupOk = check.valid;
      remainingHashes = check.remainingHashes;
    }

    if (!totpOk && !backupOk) {
      const lockEval = evaluateAccountLock(userRow.failedLoginAttempts, userRow.lockedUntil, now);
      await db
        .update(users)
        .set({
          failedLoginAttempts: lockEval.nextFailedCount,
          lockedUntil: lockEval.nextLockedUntil,
          updatedAt: now,
        })
        .where(eq(users.id, userRow.id));

      await writeSecurityEvent({
        userId: userRow.id,
        branchId: userRow.branchId,
        action: 'MFA_STEP_UP_FAILED',
        entityType: 'users',
        entityId: userRow.id,
        newValues: { lockedUntil: lockEval.nextLockedUntil?.toISOString() ?? null },
        req,
      });

      res.status(403).json({
        error: lockEval.nextLockedUntil
          ? 'Too many invalid MFA attempts. Account locked for 15 minutes.'
          : 'Invalid two-factor authentication code.',
        mfaRequired: true,
      });
      return;
    }

    await db
      .update(users)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastReauthAt: now,
        mfaBackupCodesHash: remainingHashes,
        updatedAt: now,
      })
      .where(eq(users.id, userRow.id));

    next();
  } catch (err) {
    console.error('MFA step-up error:', err);
    res.status(403).json({ error: 'MFA verification failed.' });
  }
};
