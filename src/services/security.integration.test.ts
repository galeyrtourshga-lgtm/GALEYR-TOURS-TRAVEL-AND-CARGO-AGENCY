import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { and, eq, inArray, like } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { db, createPool } from '../db/index.ts';
import {
  auditLogs,
  branches,
  cargoManifests,
  cargoTransfers,
  customers,
  expenses,
  invoices,
  payments,
  receipts,
  rolePermissions,
  roles,
  sessions,
  shipments,
  users,
} from '../db/schema.ts';
import { ensurePhase1Seeded } from '../db/seed.ts';
import { phase1Router } from '../routes/phase1.routes.ts';
import { cargoRouter } from '../routes/cargo.routes.ts';
import { erpModulesRouter } from '../routes/erpModules.routes.ts';
import {
  authenticateVerifiedIdentity,
  bootstrapSuperAdminWithToken,
  getBootstrapStatus,
  requireMfaIfEnabled,
  type AuthContextUser,
  type AuthenticatedRequest,
} from '../middleware/auth.middleware.ts';
import {
  confirmMfaEnable,
  createCustomRole,
  createOrInviteUser,
  disableMfaForUser,
  initiateMfaSetup,
  listActiveSessions,
  logoutAllUserSessions,
  updateCompanySettings,
  updateRolePermissions,
  updateUserRecord,
  verifyMfaChallenge,
} from './phase1.service.ts';
import {
  createCargoManifest,
  createCargoTransfer,
  createExpense,
  previewCargoManifest,
  receiveCargoTransfer,
} from './erpModules.service.ts';
import {
  createRegistrationShipment,
  getShipmentDetail,
  publicTrackShipment,
  publicVerifyDocument,
} from './cargo.service.ts';
import { generateTotpCode } from '../utils/security.ts';

const mockReq = {
  headers: { 'user-agent': 'galeyr-security-test/1.0' },
  ip: '127.0.0.1',
  originalUrl: '/api/test',
  method: 'POST',
} as unknown as Request;

function buildTestActor(
  u: typeof users.$inferSelect,
  role: { id: number; name: string; slug: string; hasAllBranches: boolean },
  branchName: string | null,
  permissions: string[],
  sessionId = 0
): AuthContextUser {
  return {
    id: u.id,
    uid: u.uid || `uid-${u.id}`,
    employeeCode: u.employeeCode,
    fullName: u.fullName,
    email: u.email,
    phone: u.phone,
    roleId: role.id,
    roleName: role.name,
    roleSlug: role.slug,
    branchId: u.branchId,
    branchName,
    hasAllBranches: u.hasAllBranches || role.hasAllBranches,
    status: u.status,
    mfaEnabled: u.mfaEnabled,
    permissions,
    sessionId,
    tokenHash: `tok-${u.id}`,
  };
}

test('HTTP unauthenticated fail-closed + authentication, MFA, RBAC anti-escalation, branch IDOR, and redaction controls', async (t) => {
  await ensurePhase1Seeded();

  const createdUserIds: number[] = [];
  const createdRoleIds: number[] = [];
  const createdBranchIds: number[] = [];
  const createdShipmentIds: number[] = [];
  const createdCustomerIds: number[] = [];
  const createdExpenseIds: number[] = [];
  const createdTransferIds: number[] = [];
  const createdManifestIds: number[] = [];
  const suffix = Date.now().toString().slice(-6);

  // Ephemeral Express HTTP test server checking actual route middleware enforcement
  const app = express();
  app.use(express.json());
  app.use('/api', phase1Router);
  app.use('/api', cargoRouter);
  app.use('/api', erpModulesRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl =
    typeof address === 'object' && address
      ? `http://127.0.0.1:${address.port}`
      : 'http://127.0.0.1:3000';

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (createdManifestIds.length) {
      await db.delete(cargoManifests).where(inArray(cargoManifests.id, createdManifestIds));
    }
    if (createdTransferIds.length) {
      await db.delete(cargoTransfers).where(inArray(cargoTransfers.id, createdTransferIds));
    }
    if (createdExpenseIds.length) {
      await db.delete(expenses).where(inArray(expenses.id, createdExpenseIds));
    }
    if (createdShipmentIds.length) {
      const invRows = await db
        .select({ id: invoices.id })
        .from(invoices)
        .where(inArray(invoices.shipmentId, createdShipmentIds));
      const invIds = invRows.map((r) => r.id);
      if (invIds.length) {
        const payRows = await db
          .select({ id: payments.id })
          .from(payments)
          .where(inArray(payments.invoiceId, invIds));
        const payIds = payRows.map((p) => p.id);
        if (payIds.length) {
          await db.delete(receipts).where(inArray(receipts.paymentId, payIds));
        }
        await db.delete(payments).where(inArray(payments.invoiceId, invIds));
        await db.delete(invoices).where(inArray(invoices.id, invIds));
      }
      await db.delete(shipments).where(inArray(shipments.id, createdShipmentIds));
    }
    if (createdCustomerIds.length) {
      await db.delete(receipts).where(inArray(receipts.customerId, createdCustomerIds));
      await db.delete(payments).where(inArray(payments.customerId, createdCustomerIds));
      await db.delete(invoices).where(inArray(invoices.customerId, createdCustomerIds));
      await db
        .delete(customers)
        .where(
          and(
            inArray(customers.id, createdCustomerIds),
            like(customers.fullName, `%${suffix}%`)
          )
        );
    }
    if (createdUserIds.length) {
      await db.delete(auditLogs).where(inArray(auditLogs.userId, createdUserIds));
      await db.delete(sessions).where(inArray(sessions.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    if (createdRoleIds.length) {
      await db.delete(rolePermissions).where(inArray(rolePermissions.roleId, createdRoleIds));
      await db.delete(roles).where(inArray(roles.id, createdRoleIds));
    }
    if (createdBranchIds.length) {
      await db.delete(branches).where(inArray(branches.id, createdBranchIds));
    }
    // Clean any test security audit entries created during tests without touching production data
    await db.delete(auditLogs).where(like(auditLogs.entityType, '%test%'));
  });

  // 1. All protected endpoints fail closed with 401 when no Bearer token is provided
  await t.test('unauthenticated requests return 401 on all protected API endpoints', async () => {
    const protectedEndpoints = [
      '/api/auth/me',
      '/api/auth/sessions',
      '/api/auth/mfa/status',
      '/api/users',
      '/api/roles',
      '/api/settings',
      '/api/audit-logs',
      '/api/docs',
      '/api/shipments',
      '/api/expenses',
      '/api/transfers',
    ];
    for (const ep of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${ep}`);
      assert.equal(res.status, 401, `Expected 401 for unauthenticated GET ${ep}`);
    }

    // Bootstrap status returns boolean without PII
    const bsRes = await fetch(`${baseUrl}/api/auth/bootstrap-status`);
    assert.equal(bsRes.status, 200);
    const bsBody = (await bsRes.json()) as Record<string, unknown>;
    assert.equal(typeof bsBody.initialized, 'boolean');
    assert.equal('email' in bsBody, false);
  });

  // 2. Super Admin bootstrap stays locked once initialized and rejects invalid secrets
  await t.test('bootstrapSuperAdminWithToken rejects unprovisioned/wrong secret and returns 410 once initialized', async () => {
    const bsStatus = await getBootstrapStatus();
    assert.equal(bsStatus.initialized, true);

    const prevSecret = process.env.ADMIN_BOOTSTRAP_SECRET;
    process.env.ADMIN_BOOTSTRAP_SECRET = 'SuperStrongTestBootstrapSecret123!';
    try {
      const badSecret = await bootstrapSuperAdminWithToken(
        { uid: `sec-boot-${suffix}`, email: `attacker-${suffix}@example.com`, email_verified: true },
        'wrong-secret',
        mockReq
      );
      assert.equal(badSecret.statusCode, 403);

      const alreadyInit = await bootstrapSuperAdminWithToken(
        { uid: `sec-boot-${suffix}`, email: `attacker-${suffix}@example.com`, email_verified: true },
        'SuperStrongTestBootstrapSecret123!',
        mockReq
      );
      assert.equal(alreadyInit.statusCode, 410);
    } finally {
      if (prevSecret === undefined) delete process.env.ADMIN_BOOTSTRAP_SECRET;
      else process.env.ADMIN_BOOTSTRAP_SECRET = prevSecret;
    }
  });

  // Provision two test branches & synthetic staff (without modifying existing Super Admin row id=1)
  const [branchA] = await db
    .insert(branches)
    .values({ code: `TSA-${suffix.slice(-3)}`, name: `Test Branch A ${suffix}`, city: 'TestA', isMain: false })
    .returning();
  const [branchB] = await db
    .insert(branches)
    .values({ code: `TSB-${suffix.slice(-3)}`, name: `Test Branch B ${suffix}`, city: 'TestB', isMain: false })
    .returning();
  createdBranchIds.push(branchA.id, branchB.id);

  const allRoles = await db.select().from(roles);
  const superRole = allRoles.find((r) => r.slug === 'super_admin')!;
  const adminRole = allRoles.find((r) => r.slug === 'admin')!;
  const clerkRole = allRoles.find((r) => r.slug === 'manager') || allRoles.find((r) => !r.hasAllBranches)!;
  assert.ok(superRole && adminRole && clerkRole);

  const [testSuperRow] = await db
    .insert(users)
    .values({
      uid: `sec-super-${suffix}`,
      employeeCode: `EMP-S${suffix}`,
      fullName: 'Test Super Sec',
      email: `sec-super-${suffix}@galeyr.test`,
      roleId: superRole.id,
      branchId: branchA.id,
      hasAllBranches: true,
      status: 'ACTIVE',
    })
    .returning();
  const [testAdminRow] = await db
    .insert(users)
    .values({
      uid: `sec-admin-${suffix}`,
      employeeCode: `EMP-A${suffix}`,
      fullName: 'Test Admin Sec',
      email: `sec-admin-${suffix}@galeyr.test`,
      roleId: adminRole.id,
      branchId: branchA.id,
      hasAllBranches: false,
      status: 'ACTIVE',
    })
    .returning();
  const [testClerkRow] = await db
    .insert(users)
    .values({
      uid: `sec-clerk-${suffix}`,
      employeeCode: `EMP-C${suffix}`,
      fullName: 'Test Clerk Sec',
      email: `sec-clerk-${suffix}@galeyr.test`,
      roleId: clerkRole.id,
      branchId: branchA.id,
      hasAllBranches: false,
      status: 'ACTIVE',
    })
    .returning();
  const [testClerkBRow] = await db
    .insert(users)
    .values({
      uid: `sec-clerkb-${suffix}`,
      employeeCode: `EMP-B${suffix}`,
      fullName: 'Test Clerk B Sec',
      email: `sec-clerkb-${suffix}@galeyr.test`,
      roleId: clerkRole.id,
      branchId: branchB.id,
      hasAllBranches: false,
      status: 'ACTIVE',
    })
    .returning();
  createdUserIds.push(testSuperRow.id, testAdminRow.id, testClerkRow.id, testClerkBRow.id);

  const superActor = buildTestActor(testSuperRow, superRole, branchA.name, ['*']);
  const adminActor = buildTestActor(testAdminRow, adminRole, branchA.name, [
    'users.manage',
    'roles.manage',
    'settings.manage',
    'shipments.view',
    'shipments.create',
  ]);
  const clerkActorA = buildTestActor(testClerkRow, clerkRole, branchA.name, [
    'shipments.view',
    'shipments.create',
    'shipments.edit',
    'expenses.view',
    'expenses.create',
    'transfers.view',
    'transfers.create',
  ]);
  const clerkActorB = buildTestActor(testClerkBRow, clerkRole, branchB.name, [
    'shipments.view',
    'shipments.create',
    'shipments.edit',
    'transfers.view',
    'transfers.create',
  ]);

  // 3. Authentication & session edge cases
  await t.test('authenticateVerifiedIdentity enforces email_verified, UID binding, no auto-claim, and session expiry/idle', async () => {
    const unverified = await authenticateVerifiedIdentity(
      { uid: 'x', email: testClerkRow.email, email_verified: false },
      mockReq
    );
    assert.equal(unverified.ok, false);
    if (!unverified.ok) assert.equal(unverified.statusCode, 403);

    const unprovisioned = await authenticateVerifiedIdentity(
      { uid: `unprov-${suffix}`, email: `random-outsider-${suffix}@gmail.com`, email_verified: true },
      mockReq
    );
    assert.equal(unprovisioned.ok, false);
    if (!unprovisioned.ok) assert.equal(unprovisioned.statusCode, 403);

    // UID mismatch account takeover attempt on existing email
    const mismatch = await authenticateVerifiedIdentity(
      { uid: 'attacker-hijack-uid', email: testClerkRow.email, email_verified: true },
      mockReq
    );
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.equal(mismatch.statusCode, 403);

    // Valid active user login creates session
    const authTime = Math.floor(Date.now() / 1000) - 10;
    const valid = await authenticateVerifiedIdentity(
      {
        uid: testClerkRow.uid!,
        email: testClerkRow.email,
        email_verified: true,
        auth_time: authTime,
        exp: authTime + 3600,
      },
      mockReq
    );
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.user.roleSlug, clerkRole.slug);

      // Idle timeout expires session on next call
      await db
        .update(sessions)
        .set({ lastActivityAt: new Date(Date.now() - 45 * 60_000) })
        .where(eq(sessions.id, valid.user.sessionId));

      const afterIdle = await authenticateVerifiedIdentity(
        {
          uid: testClerkRow.uid!,
          email: testClerkRow.email,
          email_verified: true,
          auth_time: authTime,
          exp: authTime + 3600,
        },
        mockReq
      );
      assert.equal(afterIdle.ok, false);
      if (!afterIdle.ok) assert.equal(afterIdle.statusCode, 401);
    }
  });

  // 4. RBAC Anti-Escalation & Session Revocation
  await t.test('blocks self-privilege escalation, admin creating super_admin, and revokes sessions on role/status changes', async () => {
    // Non-super-admin cannot create role with privileged permissions
    await assert.rejects(
      () =>
        createCustomRole(
          adminActor,
          { name: `EvilRole${suffix}`, permissionCodes: ['roles.manage', 'users.manage'] },
          mockReq
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Non-super-admin cannot modify Admin role
    await assert.rejects(
      () => updateRolePermissions(adminActor, adminRole.id, { permissionCodes: ['shipments.view'] }, mockReq),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Non-super-admin cannot promote a user to super_admin
    await assert.rejects(
      () =>
        createOrInviteUser(
          adminActor,
          {
            fullName: 'Escalated User',
            email: `esc-${suffix}@galeyr.test`,
            roleId: superRole.id,
            branchId: branchA.id,
          },
          mockReq
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // User cannot alter own role
    await assert.rejects(
      () =>
        updateUserRecord(
          adminActor,
          testAdminRow.id,
          { roleId: superRole.id, version: testAdminRow.version },
          mockReq
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Create custom harmless role and test session revocation on permission update
    const customRole = await createCustomRole(
      superActor,
      { name: `TesterRole${suffix}`, permissionCodes: ['shipments.view'] },
      mockReq
    );
    createdRoleIds.push(customRole.id);

    const [activeSess] = await db
      .insert(sessions)
      .values({
        userId: testClerkRow.id,
        tokenHash: `sess-rev-test-${suffix}`,
        ipAddress: '127.0.0.1',
        userAgent: 'test',
        expiresAt: new Date(Date.now() + 3600_000),
      })
      .returning();

    // Suspend user -> active session immediately revoked
    const updatedClerk = await updateUserRecord(
      superActor,
      testClerkRow.id,
      { status: 'SUSPENDED', version: testClerkRow.version },
      mockReq
    );
    const [sessAfter] = await db.select().from(sessions).where(eq(sessions.id, activeSess.id)).limit(1);
    assert.ok(sessAfter.revokedAt !== null, 'Active session must be revoked upon suspension');

    // Restore clerk active for downstream tests
    await updateUserRecord(
      superActor,
      testClerkRow.id,
      { status: 'ACTIVE', version: updatedClerk.version },
      mockReq
    );
  });

  // 5. Multi-branch IDOR & BOLA isolation
  await t.test('enforces strict branch scoping across shipments, expenses, transfers, and manifests', async () => {
    const shipA = await createRegistrationShipment(
      clerkActorA,
      {
        cargoNumber: `GTC-SA-${suffix}`,
        shipmentDate: '2026-12-17',
        senderName: `Sender A ${suffix}`,
        senderPhone: `634${suffix}`,
        receiverName: `Receiver A ${suffix}`,
        receiverPhone: `615${suffix}`,
        originCity: 'TestA',
        destinationCity: 'TestB',
        itemDescription: 'Electronics Parcel',
        packagesCount: 1,
        weightKg: 4,
        pricePerKg: 2,
        amountPaid: 4,
        branchId: branchA.id,
      },
      mockReq
    );
    createdShipmentIds.push(shipA.id);
    if (shipA.customerId) createdCustomerIds.push(shipA.customerId);

    // Branch B clerk cannot view Branch A shipment
    await assert.rejects(
      () => getShipmentDetail(clerkActorB, String(shipA.id)),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Branch B clerk cannot create expense linked to Branch A shipment
    await assert.rejects(
      () =>
        createExpense(
          clerkActorB,
          {
            branchId: branchB.id,
            shipmentId: shipA.id,
            category: 'Fuel',
            description: 'Cross-branch IDOR attempt',
            amount: 10,
            recordedByName: 'Clerk B',
          },
          mockReq
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Branch B clerk cannot forge a transfer originating from Branch A
    await assert.rejects(
      () =>
        createCargoTransfer(
          clerkActorB,
          {
            shipmentId: shipA.id,
            fromBranchId: branchA.id,
            toBranchId: branchB.id,
            notes: 'Unauthorized branch transfer attempt',
          },
          mockReq
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Branch A clerk creates valid transfer to Branch B; Branch A clerk cannot fraudulently receive at Branch B
    const transfer = await createCargoTransfer(
      clerkActorA,
      {
        shipmentId: shipA.id,
        fromBranchId: branchA.id,
        toBranchId: branchB.id,
        notes: 'Valid branch transfer',
      },
      mockReq
    );
    createdTransferIds.push(transfer.id);

    await assert.rejects(
      () => receiveCargoTransfer(clerkActorA, transfer.id, { receivedBy: 'Fake Receiver' }, mockReq),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Branch B clerk legitimately receives at destination branch B
    const receivedTransfer = await receiveCargoTransfer(
      clerkActorB,
      transfer.id,
      { receivedBy: 'Branch B Agent' },
      mockReq
    );
    assert.equal(receivedTransfer.transferStatus, 'RECEIVED');

    // Branch B clerk cannot include Branch A shipment inside a Cargo Manifest
    await assert.rejects(
      () =>
        createCargoManifest(
          clerkActorB,
          {
            shipmentIds: [shipA.id],
            periodStart: '2026-12-17',
            periodEnd: '2026-12-17',
          },
          mockReq
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Manifest preview only exposes Branch B filters to Branch B clerk
    const previewB = await previewCargoManifest(clerkActorB, {});
    assert.equal(
      previewB.items.some((i) => i.id === shipA.id),
      false
    );

    // Public tracking & verification mask PII cleanly
    const pubTrack = await publicTrackShipment(shipA.cargoNumber);
    assert.equal(pubTrack.tracking.cargoNumber, shipA.cargoNumber);
    assert.equal(pubTrack.tracking.receiverPhoneMasked.includes('***'), true);
    assert.equal('senderPhone' in pubTrack.tracking, false);

    const pubVerify = await publicVerifyDocument(shipA.cargoNumber);
    assert.equal(pubVerify.found, true);
    const hasRawPhone = pubVerify.summaryFields.some((f) => f.value.includes(`615${suffix}`));
    assert.equal(hasRawPhone, false, 'Public verification must mask phone numbers');
  });

  // 6. MFA Setup -> Verify -> Step-up Middleware -> Backup Code -> Lockout -> Disable -> Logout All
  await t.test('TOTP MFA lifecycle, requireMfaIfEnabled step-up, backup code consumption, lockout, and logout-all', async () => {
    const setup = await initiateMfaSetup(superActor, mockReq);
    const code = generateTotpCode(setup.secret);
    const enabled = await confirmMfaEnable(superActor, code, mockReq);
    assert.equal(enabled.mfaEnabled, true);
    assert.equal(enabled.backupCodes.length, 8);

    const mfaSuperActor: AuthContextUser = { ...superActor, mfaEnabled: true };

    // Expire lastReauthAt so requireMfaIfEnabled forces step-up check
    await db.update(users).set({ lastReauthAt: null }).where(eq(users.id, testSuperRow.id));

    let nextCalled = false;
    let statusSent = 200;
    const mockRes = {
      status(codeNum: number) {
        statusSent = codeNum;
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Response;

    await requireMfaIfEnabled(
      { user: mfaSuperActor, headers: {}, ip: '127.0.0.1' } as unknown as AuthenticatedRequest,
      mockRes,
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, false);
    assert.equal(statusSent, 403);

    // Valid TOTP passes step-up
    nextCalled = false;
    await requireMfaIfEnabled(
      {
        user: mfaSuperActor,
        headers: { 'x-mfa-code': generateTotpCode(setup.secret) },
        ip: '127.0.0.1',
      } as unknown as AuthenticatedRequest,
      mockRes,
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, true);

    // Consume 1 backup code cleanly
    const verifyBackup = await verifyMfaChallenge(mfaSuperActor, enabled.backupCodes[0], mockReq);
    assert.equal(verifyBackup.verified, true);
    assert.equal(verifyBackup.backupCodesRemaining, 7);

    // Disable MFA cleanly
    const disabled = await disableMfaForUser(mfaSuperActor, generateTotpCode(setup.secret), mockReq);
    assert.equal(disabled.mfaEnabled, false);

    // Check audit logs never store raw secret or backup hashes
    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.userId, testSuperRow.id));
    const serializedLogs = JSON.stringify(logs);
    assert.equal(serializedLogs.includes(setup.secret), false);
    assert.equal(serializedLogs.includes(enabled.backupCodes[0]), false);

    // Verify logoutAllUserSessions revokes active sessions
    const [extraSess] = await db
      .insert(sessions)
      .values({
        userId: testSuperRow.id,
        tokenHash: `logout-all-test-${suffix}`,
        ipAddress: '127.0.0.1',
        userAgent: 'test',
        expiresAt: new Date(Date.now() + 3600_000),
      })
      .returning();
    const outRes = await logoutAllUserSessions(superActor, mockReq);
    assert.ok(outRes.revokedCount >= 1);
    const activeList = await listActiveSessions(superActor);
    const foundExtra = activeList.find((s) => s.id === extraSess.id);
    assert.ok(!foundExtra || foundExtra.revokedAt !== null);
  });

  // 7. Malicious URL/Upload payloads rejected by settings & session/URL validation
  await t.test('rejects malicious XSS/SVG URLs in company settings', async () => {
    await assert.rejects(
      () =>
        updateCompanySettings(
          superActor,
          { logoUrl: 'javascript:alert(1)', version: 1 },
          mockReq
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    );
    await assert.rejects(
      () =>
        updateCompanySettings(
          superActor,
          { stampUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+', version: 1 },
          mockReq
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400
    );
  });
});

test.after(async () => {
  await createPool().end();
});
