import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateAccountLock,
  formatAutoNumber,
  hasPermission,
  resolveBranchScope,
  type RbacSubject,
} from './phase1Logic.ts';

test('formatAutoNumber formats configurable prefixes and zero padding', () => {
  assert.equal(formatAutoNumber('CUS-', 1, 6), 'CUS-000001');
  assert.equal(formatAutoNumber('CGO-', 42, 6), 'CGO-000042');
  assert.equal(formatAutoNumber('INV-', 1234567, 6), 'INV-1234567');
  assert.equal(formatAutoNumber('RCT-', 5, 4), 'RCT-0005');
});

test('hasPermission enforces ACTIVE status, Super Admin override, and granular permissions', () => {
  const employee: RbacSubject = {
    roleSlug: 'employee',
    status: 'ACTIVE',
    branchId: 2,
    hasAllBranches: false,
    permissions: ['customers.view', 'shipments.view', 'shipments.create'],
  };
  assert.equal(hasPermission(employee, 'shipments.create'), true);
  assert.equal(hasPermission(employee, 'users.manage'), false);

  const suspendedEmployee: RbacSubject = { ...employee, status: 'SUSPENDED' };
  assert.equal(hasPermission(suspendedEmployee, 'shipments.create'), false);

  const superAdmin: RbacSubject = {
    roleSlug: 'super_admin',
    status: 'ACTIVE',
    branchId: 1,
    hasAllBranches: true,
    permissions: [],
  };
  assert.equal(hasPermission(superAdmin, 'settings.manage'), true);
});

test('resolveBranchScope isolates branch users and permits global users to filter any branch', () => {
  const branchUser: RbacSubject = {
    roleSlug: 'manager',
    status: 'ACTIVE',
    branchId: 3,
    hasAllBranches: false,
    permissions: ['shipments.view'],
  };
  assert.deepEqual(resolveBranchScope(branchUser), { allowed: true, scopedBranchId: 3 });
  assert.deepEqual(resolveBranchScope(branchUser, '3'), { allowed: true, scopedBranchId: 3 });
  assert.deepEqual(resolveBranchScope(branchUser, '2'), { allowed: false, scopedBranchId: 3 });

  const globalAdmin: RbacSubject = {
    roleSlug: 'admin',
    status: 'ACTIVE',
    branchId: 1,
    hasAllBranches: true,
    permissions: ['branches.manage'],
  };
  assert.deepEqual(resolveBranchScope(globalAdmin, 'all'), { allowed: true, scopedBranchId: null });
  assert.deepEqual(resolveBranchScope(globalAdmin, '2'), { allowed: true, scopedBranchId: 2 });
});

test('evaluateAccountLock locks account after 5 failed attempts and reports remaining seconds', () => {
  const now = new Date('2026-12-11T10:00:00Z');
  const fourth = evaluateAccountLock(3, null, now);
  assert.equal(fourth.isLocked, false);
  assert.equal(fourth.nextFailedCount, 4);
  assert.equal(fourth.nextLockedUntil, null);

  const fifth = evaluateAccountLock(4, null, now);
  assert.equal(fifth.nextFailedCount, 5);
  assert.ok(fifth.nextLockedUntil !== null);

  const duringLock = evaluateAccountLock(5, fifth.nextLockedUntil, new Date('2026-12-11T10:05:00Z'));
  assert.equal(duringLock.isLocked, true);
  assert.equal(duringLock.remainingSeconds, 600);
});
