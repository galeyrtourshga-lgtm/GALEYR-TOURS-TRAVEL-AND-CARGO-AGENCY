import crypto from 'node:crypto';

export const PRIVILEGED_PERMISSION_CODES = new Set<string>([
  'roles.manage',
  'users.manage',
  'settings.manage',
  'audit.view',
  'branches.manage',
  'whatsapp.manage',
]);

export const PRIVILEGED_ROLE_SLUGS = new Set<string>(['super_admin', 'admin']);

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const SENSITIVE_KEY_PATTERN =
  /password|passwd|secret|token|authorization|cookie|mfa.*secret|backup.*code|private.*key|api.*key|hash/i;

let warnedDevMfaFallback = false;

export function timingSafeEqualStr(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Resolves the 32-byte AES-256-GCM key used to protect stored MFA TOTP secrets.
 * In production, MFA_ENCRYPTION_KEY or SESSION_SECRET must be provided.
 */
function resolveMfaEncryptionKey(): Buffer {
  const explicitKey =
    process.env.MFA_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim();
  if (explicitKey) {
    return crypto.createHash('sha256').update(`galeyr-mfa-v1:${explicitKey}`).digest();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('MFA_ENCRYPTION_KEY must be configured in production environments.');
  }
  if (!warnedDevMfaFallback) {
    warnedDevMfaFallback = true;
    console.warn(
      '[security] MFA_ENCRYPTION_KEY is not set; using non-production instance-derived key.'
    );
  }
  const devSeed = `${process.env.SQL_HOST || 'localhost'}:${process.env.SQL_DB_NAME || 'galeyr_dev'}:mfa`;
  return crypto.createHash('sha256').update(devSeed).digest();
}

export function encryptMfaSecret(plaintext: string): string {
  const key = resolveMfaEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptMfaSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted MFA payload format');
  }
  const key = resolveMfaEncryptionKey();
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const encrypted = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export function generateBase32Secret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(base32: string): Buffer {
  const cleaned = base32.replace(/[\s=-]+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error('Invalid Base32 character in TOTP secret');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function buildTotpUri(params: {
  secret: string;
  email: string;
  issuer?: string;
}): string {
  const issuer = params.issuer || 'GALEYR Cargo ERP';
  const label = `${issuer}:${params.email}`;
  const query = new URLSearchParams({
    secret: params.secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${encodeURIComponent(label)}?${query.toString()}`;
}

export function generateTotpCode(
  secretBase32: string,
  timestampMs = Date.now(),
  stepSeconds = 30,
  digits = 6
): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

export function verifyTotpCode(
  secretBase32: string,
  candidateCode: string,
  windowSteps = 1,
  timestampMs = Date.now()
): boolean {
  const normalized = candidateCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;

  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const stepTime = timestampMs + delta * 30_000;
    const expected = generateTotpCode(secretBase32, stepTime, 30, 6);
    if (timingSafeEqualStr(normalized, expected)) {
      return true;
    }
  }
  return false;
}

export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

export function hashBackupCode(code: string): string {
  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return crypto.createHash('sha256').update(`galeyr-backup:${normalized}`).digest('hex');
}

export function verifyAndConsumeBackupCode(
  candidateCode: string,
  storedHashes: string[]
): { valid: boolean; remainingHashes: string[] } {
  const hashed = hashBackupCode(candidateCode);
  const idx = storedHashes.findIndex((h) => timingSafeEqualStr(h, hashed));
  if (idx === -1) {
    return { valid: false, remainingHashes: storedHashes };
  }
  const remainingHashes = [...storedHashes.slice(0, idx), ...storedHashes.slice(idx + 1)];
  return { valid: true, remainingHashes };
}

/**
 * Verifies the server-side one-time Super Admin bootstrap secret.
 * Requires ADMIN_BOOTSTRAP_SECRET (>= 16 chars) in environment variables.
 */
export function verifyBootstrapSecret(providedSecret: string | undefined): {
  allowed: boolean;
  reason?: string;
} {
  const configured = process.env.ADMIN_BOOTSTRAP_SECRET?.trim() || '';
  if (configured.length < 16) {
    return {
      allowed: false,
      reason:
        'Super Admin web bootstrap is disabled. Configure ADMIN_BOOTSTRAP_SECRET (16+ chars) on the server or provision via server CLI.',
    };
  }
  const provided = (providedSecret || '').trim();
  if (!provided || !timingSafeEqualStr(provided, configured)) {
    return {
      allowed: false,
      reason: 'Invalid setup authorization secret.',
    };
  }
  return { allowed: true };
}

/**
 * Validates image/document URLs (company logo, stamp, signature) to block XSS/XSS-via-SVG/SSRF.
 * Allows empty string, safe root-relative paths, https:// URLs, and safe raster data URIs.
 */
export function validateSafeAssetUrl(raw: string, fieldLabel = 'URL'): string {
  const val = raw.trim();
  if (!val) return '';
  if (/[\u0000-\u001F\u007F]/.test(val)) {
    throw new Error(`${fieldLabel} contains invalid control characters.`);
  }
  if (val.startsWith('/')) {
    if (val.startsWith('//') || val.includes('..') || val.includes('\\')) {
      throw new Error(`${fieldLabel} relative path is invalid.`);
    }
    return val;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
    if (val.length > 350_000) {
      throw new Error(`${fieldLabel} embedded image exceeds maximum size.`);
    }
    return val;
  }
  let parsed: URL;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error(`${fieldLabel} must be a valid HTTPS URL or relative / path.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${fieldLabel} must use HTTPS or a root-relative / path.`);
  }
  return val;
}

export function validateSafeWebsiteUrl(raw: string): string {
  const val = raw.trim();
  if (!val) return '';
  if (/[\u0000-\u001F\u007F]/.test(val)) {
    throw new Error('Website URL contains invalid control characters.');
  }
  let parsed: URL;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error('Website must be a valid http(s) URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Website protocol must be https: or http:.');
  }
  return val;
}

export function redactSensitiveValues(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 8) return '[TRUNCATED]';
  if (typeof value === 'string') {
    return value.length > 2000 ? `${value.slice(0, 2000)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactSensitiveValues(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitiveValues(v, depth + 1);
    }
  }
  return out;
}

export function getSessionIdleMinutes(): number {
  const raw = Number(process.env.SESSION_IDLE_MINUTES);
  if (Number.isFinite(raw) && raw >= 5 && raw <= 480) {
    return Math.trunc(raw);
  }
  return 30;
}

export function isSessionIdleExpired(
  lastActivityAt: Date | null | undefined,
  now: Date = new Date(),
  idleMinutes: number = getSessionIdleMinutes()
): boolean {
  if (!lastActivityAt) return false;
  return now.getTime() - lastActivityAt.getTime() > idleMinutes * 60_000;
}

export function isSessionInvalid(
  session: {
    revokedAt: Date | null;
    expiresAt: Date;
    lastActivityAt?: Date | null;
  },
  now: Date = new Date(),
  idleMinutes: number = getSessionIdleMinutes()
): { invalid: boolean; reason?: string } {
  if (session.revokedAt) {
    return { invalid: true, reason: 'Session has been revoked. Please sign in again.' };
  }
  if (session.expiresAt.getTime() <= now.getTime()) {
    return { invalid: true, reason: 'Session expired. Please sign in again.' };
  }
  if (isSessionIdleExpired(session.lastActivityAt, now, idleMinutes)) {
    return {
      invalid: true,
      reason: 'Session timed out due to inactivity. Please sign in again.',
    };
  }
  return { invalid: false };
}

export function hasPrivilegedPermissions(permissionCodes: string[]): boolean {
  return permissionCodes.some((code) => PRIVILEGED_PERMISSION_CODES.has(code));
}
