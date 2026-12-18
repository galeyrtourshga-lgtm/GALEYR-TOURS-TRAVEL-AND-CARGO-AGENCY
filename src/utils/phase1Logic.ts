export interface RbacSubject {
  roleSlug: string;
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  branchId: number | null;
  hasAllBranches: boolean;
  permissions: string[];
}

/**
 * Formats a sequential integer using configurable prefix and zero-padding.
 * Example: formatAutoNumber('CGO-', 42, 6) => 'CGO-000042'
 */
export function formatAutoNumber(prefix: string, seq: number, padding = 6): string {
  const safePrefix = String(prefix || '').trim();
  const safePadding = Math.max(1, Math.min(12, Math.trunc(padding)));
  const safeSeq = Math.max(0, Math.trunc(seq));
  return `${safePrefix}${String(safeSeq).padStart(safePadding, '0')}`;
}

/**
 * Evaluates granular RBAC permissions. Super Admin bypasses module checks when active.
 */
export function hasPermission(subject: RbacSubject | null | undefined, code: string): boolean {
  if (!subject || subject.status !== 'ACTIVE') return false;
  if (subject.roleSlug === 'super_admin') return true;
  return subject.permissions.includes(code);
}

/**
 * Resolves branch access scope for multi-branch isolation.
 * Returns null if the user can view all branches and requestedBranchId is 'all' or omitted.
 */
export function resolveBranchScope(
  subject: RbacSubject,
  requestedBranchId?: string | number | null
): { allowed: boolean; scopedBranchId: number | null } {
  if (subject.hasAllBranches || subject.roleSlug === 'super_admin') {
    if (
      requestedBranchId === undefined ||
      requestedBranchId === null ||
      requestedBranchId === '' ||
      requestedBranchId === 'all'
    ) {
      return { allowed: true, scopedBranchId: null };
    }
    const parsed = Number(requestedBranchId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return { allowed: false, scopedBranchId: null };
    }
    return { allowed: true, scopedBranchId: parsed };
  }

  if (!subject.branchId) {
    return { allowed: false, scopedBranchId: null };
  }

  if (
    requestedBranchId !== undefined &&
    requestedBranchId !== null &&
    requestedBranchId !== '' &&
    requestedBranchId !== 'all' &&
    Number(requestedBranchId) !== subject.branchId
  ) {
    return { allowed: false, scopedBranchId: subject.branchId };
  }

  return { allowed: true, scopedBranchId: subject.branchId };
}

/**
 * Checks account lock thresholds (lock for 15 minutes after 5 failed attempts).
 */
export function evaluateAccountLock(
  failedAttempts: number,
  lockedUntil: Date | null,
  now: Date = new Date()
): { isLocked: boolean; remainingSeconds: number; nextFailedCount: number; nextLockedUntil: Date | null } {
  if (lockedUntil && lockedUntil.getTime() > now.getTime()) {
    const remainingSeconds = Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000);
    return {
      isLocked: true,
      remainingSeconds,
      nextFailedCount: failedAttempts,
      nextLockedUntil: lockedUntil,
    };
  }
  const nextFailedCount = failedAttempts + 1;
  const shouldLock = nextFailedCount >= 5;
  const nextLockedUntil = shouldLock ? new Date(now.getTime() + 15 * 60 * 1000) : null;
  return {
    isLocked: false,
    remainingSeconds: 0,
    nextFailedCount,
    nextLockedUntil,
  };
}
