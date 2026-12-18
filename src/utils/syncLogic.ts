export type SyncEntityType =
  | 'customer'
  | 'shipment'
  | 'expense'
  | 'pricing_rule'
  | 'manifest'
  | 'ticket'
  | 'invoice'
  | 'branch';

export type SyncMutationAction = 'CREATE' | 'UPDATE' | 'DELETE';

export interface SyncMutationEnvelope {
  clientMutationId: string;
  entityType: SyncEntityType;
  action: SyncMutationAction;
  recordId?: number | null;
  baseVersion?: number | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type SyncMutationOutcome =
  | 'APPLIED'
  | 'DUPLICATE_SKIPPED'
  | 'CONFLICT'
  | 'REJECTED';

export interface SyncMutationResult {
  clientMutationId: string;
  entityType: SyncEntityType;
  outcome: SyncMutationOutcome;
  recordId?: number | null;
  serverVersion?: number | null;
  serverRecord?: Record<string, unknown> | null;
  message?: string;
}

export interface ConflictDetectionResult {
  hasConflict: boolean;
  reason?: string;
}

/**
 * Checks whether an incoming desktop offline mutation conflicts with the
 * authoritative online record version.
 * Never overwrites a newer server version blindly.
 */
export function detectVersionConflict(
  action: SyncMutationAction,
  baseVersion: number | null | undefined,
  serverVersion: number | null | undefined
): ConflictDetectionResult {
  if (action === 'CREATE') {
    return { hasConflict: false };
  }
  if (typeof serverVersion !== 'number' || !Number.isFinite(serverVersion)) {
    return { hasConflict: true, reason: 'Record no longer exists on server.' };
  }
  if (typeof baseVersion !== 'number' || !Number.isFinite(baseVersion)) {
    return {
      hasConflict: true,
      reason: 'Missing base version for safe conflict detection.',
    };
  }
  if (serverVersion > baseVersion) {
    return {
      hasConflict: true,
      reason: `Server record is newer (server v${serverVersion} vs local v${baseVersion}).`,
    };
  }
  return { hasConflict: false };
}

/**
 * Strictly validates the desktop app's configured central backend API URL.
 * Requires HTTPS in production; allows HTTP strictly on localhost / 127.0.0.1.
 */
export function validateDesktopApiBaseUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('Server URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid HTTPS server URL.');
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Desktop app requires a secure https:// server URL.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Server URL must not include embedded credentials.');
  }
  return parsed.origin;
}

/**
 * Parses an optional ISO `since` cursor for delta synchronization.
 * Returns null if absent or invalid.
 */
export function parseSinceCursor(raw: string | undefined): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

/**
 * Computes a deterministic client mutation ID for idempotency checks.
 */
export function isValidMutationId(id: string): boolean {
  const clean = String(id || '').trim();
  return clean.length >= 8 && clean.length <= 120 && /^[a-zA-Z0-9._:-]+$/.test(clean);
}
