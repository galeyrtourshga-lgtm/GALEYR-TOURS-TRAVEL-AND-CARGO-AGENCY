import { Router } from 'express';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { verifyFirebaseIdToken } from '../lib/firebase-admin.ts';
import { sessions } from '../db/schema.ts';
import {
  bootstrapSuperAdminWithToken,
  getBootstrapStatus,
  requireAuth,
  requireMfaIfEnabled,
  requirePermission,
  type AuthenticatedRequest,
} from '../middleware/auth.middleware.ts';
import { queryAuditLogs, writeAuditLog, writeSecurityEvent } from '../services/audit.service.ts';
import {
  AppError,
  confirmMfaEnable,
  createBranch,
  createCustomRole,
  createOrInviteUser,
  disableMfaForUser,
  getAllSettings,
  getUserMfaStatus,
  initiateMfaSetup,
  listActiveSessions,
  listBranches,
  listRolesWithPermissions,
  listUsers,
  logoutAllUserSessions,
  restoreBranch,
  revokeSessionById,
  runNumberingConcurrencyVerification,
  softDeleteBranch,
  softDeleteUser,
  updateBranch,
  updateCompanySettings,
  updateDocumentSettings,
  updateNumberingConfig,
  updateRolePermissions,
  updateUserRecord,
  verifyMfaChallenge,
} from '../services/phase1.service.ts';

export const phase1Router = Router();

function handleError(res: Parameters<Parameters<Router['get']>[1]>[1], err: unknown) {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return;
  }
  console.error('Unhandled API error:', err);
  res.status(500).json({ error: 'Internal server error' });
}

// ============================================================================
// AUTH & SESSIONS
// ============================================================================

phase1Router.get('/auth/bootstrap-status', async (_req, res) => {
  try {
    const status = await getBootstrapStatus();
    res.json(status);
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.post('/auth/bootstrap', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Missing authentication token.' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Empty token.' });
      return;
    }

    const decoded = await verifyFirebaseIdToken(token);
    const body = z
      .object({
        bootstrapSecret: z.string().max(256).optional(),
      })
      .parse(req.body || {});
    const headerSecret =
      typeof req.headers['x-bootstrap-secret'] === 'string'
        ? req.headers['x-bootstrap-secret']
        : undefined;

    const outcome = await bootstrapSuperAdminWithToken(
      {
        uid: decoded.uid,
        email: decoded.email,
        email_verified: decoded.email_verified,
        name: decoded.name,
        auth_time: decoded.auth_time,
        iat: decoded.iat,
        exp: decoded.exp,
      },
      headerSecret || body.bootstrapSecret,
      req
    );

    if (outcome.error) {
      res.status(outcome.statusCode).json({ error: outcome.error });
      return;
    }

    res.status(201).json({
      ok: true,
      user: {
        id: outcome.user?.id,
        email: outcome.user?.email,
        fullName: outcome.user?.fullName,
        employeeCode: outcome.user?.employeeCode,
      },
    });
  } catch (err) {
    await writeSecurityEvent({
      action: 'BOOTSTRAP_TOKEN_FAILED',
      entityType: 'users',
      req,
    });
    handleError(res, err);
  }
});

phase1Router.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const settings = await getAllSettings();
    res.json({
      user: req.user,
      company: settings.company,
      documents: settings.documents,
    });
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.post('/auth/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    if (req.user) {
      await db
        .update(sessions)
        .set({ revokedAt: new Date(), updatedAt: new Date() })
        .where(eq(sessions.id, req.user.sessionId));
      await writeAuditLog(db, {
        userId: req.user.id,
        branchId: req.user.branchId,
        module: 'auth',
        action: 'LOGOUT',
        entityType: 'sessions',
        entityId: req.user.sessionId,
        req,
      });
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.post('/auth/logout-all', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await logoutAllUserSessions(req.user!, req);
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.get('/auth/sessions', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const items = await listActiveSessions(req.user!);
    res.json({ items });
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.post(
  '/auth/sessions/:id/revoke',
  requireAuth,
  requireMfaIfEnabled,
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const revoked = await revokeSessionById(req.user!, id, req);
      res.json({ session: revoked });
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.get('/auth/mfa/status', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const status = await getUserMfaStatus(req.user!);
    res.json(status);
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.post('/auth/mfa/setup', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const setup = await initiateMfaSetup(req.user!, req);
    res.json(setup);
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.post('/auth/mfa/enable', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { code } = z.object({ code: z.string().min(6).max(20) }).parse(req.body);
    const result = await confirmMfaEnable(req.user!, code, req);
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.post('/auth/mfa/verify', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { code } = z.object({ code: z.string().min(6).max(20) }).parse(req.body);
    const result = await verifyMfaChallenge(req.user!, code, req);
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

phase1Router.post('/auth/mfa/disable', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { code } = z.object({ code: z.string().min(6).max(20) }).parse(req.body);
    const result = await disableMfaForUser(req.user!, code, req);
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

// ============================================================================
// BRANCHES
// ============================================================================

phase1Router.get('/branches', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const data = await listBranches(req.user!, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      includeDeleted: req.query.includeDeleted === 'true',
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || 50,
    });
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

const branchCreateSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(120),
  city: z.string().min(2).max(80),
  region: z.string().max(80).optional(),
  country: z.string().max(80).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().email().or(z.literal('')).optional(),
  address: z.string().max(240).optional(),
  managerName: z.string().max(120).optional(),
  isMain: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

phase1Router.post(
  '/branches',
  requireAuth,
  requirePermission('branches.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = branchCreateSchema.parse(req.body);
      const created = await createBranch(req.user!, parsed, req);
      res.status(201).json({ branch: created });
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.patch(
  '/branches/:id',
  requireAuth,
  requirePermission('branches.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = branchCreateSchema.partial().extend({ version: z.number().int().positive() }).parse(req.body);
      const updated = await updateBranch(req.user!, id, parsed, req);
      res.json({ branch: updated });
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.delete(
  '/branches/:id',
  requireAuth,
  requirePermission('branches.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const deleted = await softDeleteBranch(req.user!, id, req);
      res.json({ branch: deleted });
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.post(
  '/branches/:id/restore',
  requireAuth,
  requirePermission('branches.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const restored = await restoreBranch(req.user!, id, req);
      res.json({ branch: restored });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// ROLES & PERMISSIONS
// ============================================================================

phase1Router.get(
  '/roles',
  requireAuth,
  requirePermission('roles.manage'),
  async (_req, res) => {
    try {
      const data = await listRolesWithPermissions();
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.get(
  '/permissions',
  requireAuth,
  requirePermission('roles.manage'),
  async (_req, res) => {
    try {
      const data = await listRolesWithPermissions();
      res.json({ items: data.allPermissions });
    } catch (err) {
      handleError(res, err);
    }
  }
);

const roleSchema = z.object({
  name: z.string().min(2).max(60),
  description: z.string().max(240).optional(),
  hasAllBranches: z.boolean().optional(),
  permissionCodes: z.array(z.string()),
});

phase1Router.post(
  '/roles',
  requireAuth,
  requirePermission('roles.manage'),
  requireMfaIfEnabled,
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = roleSchema.parse(req.body);
      const created = await createCustomRole(req.user!, parsed, req);
      res.status(201).json({ role: created });
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.patch(
  '/roles/:id',
  requireAuth,
  requirePermission('roles.manage'),
  requireMfaIfEnabled,
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = roleSchema.partial().extend({ permissionCodes: z.array(z.string()) }).parse(req.body);
      const updated = await updateRolePermissions(req.user!, id, parsed, req);
      res.json({ role: updated });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// USERS
// ============================================================================

phase1Router.get(
  '/users',
  requireAuth,
  requirePermission('users.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await listUsers(req.user!, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
        includeDeleted: req.query.includeDeleted === 'true',
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 25,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

const createUserSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().max(40).optional(),
  roleId: z.coerce.number().int().positive(),
  branchId: z.coerce.number().int().positive().nullable().optional(),
  hasAllBranches: z.boolean().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional(),
});

phase1Router.post(
  '/users',
  requireAuth,
  requirePermission('users.manage'),
  requireMfaIfEnabled,
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = createUserSchema.parse(req.body);
      const created = await createOrInviteUser(req.user!, parsed, req);
      res.status(201).json({ user: created });
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.patch(
  '/users/:id',
  requireAuth,
  requirePermission('users.manage'),
  requireMfaIfEnabled,
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = createUserSchema
        .omit({ email: true })
        .partial()
        .extend({ version: z.number().int().positive() })
        .parse(req.body);
      const updated = await updateUserRecord(req.user!, id, parsed, req);
      res.json({ user: updated });
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.delete(
  '/users/:id',
  requireAuth,
  requirePermission('users.manage'),
  requireMfaIfEnabled,
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const deleted = await softDeleteUser(req.user!, id, req);
      res.json({ user: deleted });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// SETTINGS (COMPANY, DOCUMENT, NUMBERING)
// ============================================================================

phase1Router.get(
  '/settings',
  requireAuth,
  requirePermission('settings.manage'),
  async (_req, res) => {
    try {
      const data = await getAllSettings();
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

const companyUpdateSchema = z.object({
  companyName: z.string().min(2).max(160).optional(),
  tagline: z.string().max(160).optional(),
  phonePrimary: z.string().max(50).optional(),
  phoneSecondary: z.string().max(50).optional(),
  whatsapp: z.string().max(50).optional(),
  email: z.string().email().or(z.literal('')).optional(),
  website: z.string().max(160).optional(),
  address: z.string().max(240).optional(),
  city: z.string().max(80).optional(),
  country: z.string().max(80).optional(),
  defaultCurrency: z.string().min(3).max(6).optional(),
  defaultLanguage: z.enum(['en', 'so']).optional(),
  taxRate: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  logoUrl: z.string().max(500).optional(),
  stampUrl: z.string().max(500).optional(),
  signatureUrl: z.string().max(500).optional(),
  version: z.number().int().positive(),
});

phase1Router.patch(
  '/settings/company',
  requireAuth,
  requirePermission('settings.manage'),
  requireMfaIfEnabled,
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = companyUpdateSchema.parse(req.body);
      const company = await updateCompanySettings(req.user!, parsed, req);
      res.json({ company });
    } catch (err) {
      handleError(res, err);
    }
  }
);

const documentUpdateSchema = z.object({
  receiptFooterEn: z.string().max(240).optional(),
  receiptFooterSo: z.string().max(240).optional(),
  invoiceFooterEn: z.string().max(240).optional(),
  invoiceFooterSo: z.string().max(240).optional(),
  waybillTerms: z.string().max(800).optional(),
  showSomaliLabels: z.boolean().optional(),
  receiptPaperSize: z.enum(['A5', 'A4']).optional(),
  version: z.number().int().positive(),
});

phase1Router.patch(
  '/settings/documents',
  requireAuth,
  requirePermission('settings.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = documentUpdateSchema.parse(req.body);
      const documents = await updateDocumentSettings(req.user!, parsed, req);
      res.json({ documents });
    } catch (err) {
      handleError(res, err);
    }
  }
);

const numberingEntityEnum = z.enum([
  'CUSTOMER',
  'CARGO',
  'REGISTRATION',
  'INVOICE',
  'RECEIPT',
  'PAYMENT',
  'DELIVERY',
  'EXPENSE',
  'TICKET',
  'TRANSFER',
  'QUOTATION',
  'MANIFEST',
]);

phase1Router.patch(
  '/settings/numbering/:entity',
  requireAuth,
  requirePermission('settings.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const entity = numberingEntityEnum.parse(req.params.entity);
      const body = z
        .object({
          prefix: z.string().min(1).max(16),
          padding: z.coerce.number().int().min(3).max(10),
          nextNumber: z.coerce.number().int().min(1),
          resetYearly: z.boolean(),
        })
        .parse(req.body);
      const updated = await updateNumberingConfig(req.user!, entity, body, req);
      res.json({ numbering: updated });
    } catch (err) {
      handleError(res, err);
    }
  }
);

phase1Router.post(
  '/settings/numbering/:entity/concurrency-check',
  requireAuth,
  requirePermission('settings.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const entity = numberingEntityEnum.parse(req.params.entity);
      const { count } = z.object({ count: z.coerce.number().int().min(1).max(50).default(50) }).parse(req.body || {});
      const report = await runNumberingConcurrencyVerification(req.user!, entity, count, req);
      res.json({ report });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// AUDIT LOGS
// ============================================================================

phase1Router.get(
  '/audit-logs',
  requireAuth,
  requirePermission('audit.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await queryAuditLogs({
        module: typeof req.query.module === 'string' && req.query.module ? req.query.module : undefined,
        action: typeof req.query.action === 'string' && req.query.action ? req.query.action : undefined,
        userId: req.query.userId ? Number(req.query.userId) : undefined,
        branchId: req.user!.hasAllBranches
          ? req.query.branchId
            ? Number(req.query.branchId)
            : null
          : req.user!.branchId,
        from: typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined,
        to: typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined,
        search: typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined,
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 25,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// OPENAPI DOCUMENTATION (PHASE 1)
// ============================================================================

phase1Router.get(
  '/docs',
  requireAuth,
  requirePermission('audit.view'),
  (_req, res) => {
    res.json({
      openapi: '3.0.3',
      info: {
        title: 'GALEYR Cargo & Logistics ERP API',
        version: '2.0.0',
        description: 'Online PostgreSQL + Firebase Auth + TOTP MFA + RBAC + Numbering + Audit Foundation',
      },
      paths: {
        '/api/auth/bootstrap-status': { get: { summary: 'Check if Super Admin initialization is locked' } },
        '/api/auth/bootstrap': { post: { summary: 'One-time secret-protected Super Admin setup' } },
        '/api/auth/me': { get: { summary: 'Get authenticated profile, role permissions, and company settings' } },
        '/api/auth/logout': { post: { summary: 'Revoke current session in PostgreSQL' } },
        '/api/auth/logout-all': { post: { summary: 'Revoke all active user sessions & refresh tokens' } },
        '/api/auth/sessions': { get: { summary: 'List active user sessions' } },
        '/api/auth/mfa/status': { get: { summary: 'Get account TOTP MFA status' } },
        '/api/auth/mfa/setup': { post: { summary: 'Generate TOTP MFA setup URI & secret' } },
        '/api/auth/mfa/enable': { post: { summary: 'Verify TOTP code and enable MFA' } },
        '/api/branches': { get: { summary: 'List branches' }, post: { summary: 'Create branch' } },
        '/api/roles': { get: { summary: 'List roles and permissions' }, post: { summary: 'Create custom role' } },
        '/api/users': { get: { summary: 'List users' }, post: { summary: 'Create/invite user' } },
        '/api/settings': { get: { summary: 'Fetch company, document, and numbering settings' } },
        '/api/settings/company': { patch: { summary: 'Update company settings (optimistic lock)' } },
        '/api/settings/documents': { patch: { summary: 'Update document settings (optimistic lock)' } },
        '/api/settings/numbering/{entity}': { patch: { summary: 'Configure sequence numbering' } },
        '/api/audit-logs': { get: { summary: 'Query immutable audit log entries' } },
      },
    });
  }
);
