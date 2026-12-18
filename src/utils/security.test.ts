import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTotpUri,
  decryptMfaSecret,
  encryptMfaSecret,
  generateBackupCodes,
  generateBase32Secret,
  generateTotpCode,
  hashBackupCode,
  hasPrivilegedPermissions,
  isSessionIdleExpired,
  isSessionInvalid,
  redactSensitiveValues,
  timingSafeEqualStr,
  validateSafeAssetUrl,
  validateSafeWebsiteUrl,
  verifyAndConsumeBackupCode,
  verifyBootstrapSecret,
  verifyTotpCode,
} from './security.ts';

test('AES-256-GCM MFA secret encryption and decryption round-trip + tamper detection', () => {
  const prevKey = process.env.MFA_ENCRYPTION_KEY;
  process.env.MFA_ENCRYPTION_KEY = 'unit-test-mfa-encryption-key-32-chars!!';
  try {
    const secret = generateBase32Secret(20);
    assert.match(secret, /^[A-Z2-7]+$/);
    const encrypted = encryptMfaSecret(secret);
    assert.ok(encrypted.startsWith('v1:'));
    assert.notEqual(encrypted, secret);
    assert.equal(decryptMfaSecret(encrypted), secret);

    const parts = encrypted.split(':');
    parts[3] = Buffer.from('tampered-ciphertext').toString('base64');
    assert.throws(() => decryptMfaSecret(parts.join(':')));
  } finally {
    if (prevKey === undefined) delete process.env.MFA_ENCRYPTION_KEY;
    else process.env.MFA_ENCRYPTION_KEY = prevKey;
  }
});

test('RFC-6238 TOTP generation, verification window, and URI construction', () => {
  const secret = 'JBSWY3DPEHPK3PXP';
  const nowMs = 1_765_000_000_000;
  const code = generateTotpCode(secret, nowMs);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code, 1, nowMs), true);
  // Neighboring 30-second step within window=1
  assert.equal(verifyTotpCode(secret, code, 1, nowMs + 25_000), true);
  // Outside window (120s later)
  assert.equal(verifyTotpCode(secret, code, 1, nowMs + 120_000), false);
  // Invalid format rejected
  assert.equal(verifyTotpCode(secret, 'abcdef', 1, nowMs), false);

  const uri = buildTotpUri({ secret, email: 'admin@galeyrcargo.com' });
  assert.ok(uri.startsWith('otpauth://totp/'));
  assert.ok(uri.includes(`secret=${secret}`));
});

test('Single-use MFA backup codes hash and consume strictly once', () => {
  const codes = generateBackupCodes(4);
  assert.equal(codes.length, 4);
  const hashes = codes.map(hashBackupCode);

  const firstAttempt = verifyAndConsumeBackupCode(codes[1], hashes);
  assert.equal(firstAttempt.valid, true);
  assert.equal(firstAttempt.remainingHashes.length, 3);

  // Replay of same backup code fails
  const replayAttempt = verifyAndConsumeBackupCode(codes[1], firstAttempt.remainingHashes);
  assert.equal(replayAttempt.valid, false);
  assert.equal(replayAttempt.remainingHashes.length, 3);
});

test('Bootstrap secret requires 16+ char server secret and timing-safe equality', () => {
  const prev = process.env.ADMIN_BOOTSTRAP_SECRET;
  try {
    delete process.env.ADMIN_BOOTSTRAP_SECRET;
    assert.equal(verifyBootstrapSecret('anything').allowed, false);

    process.env.ADMIN_BOOTSTRAP_SECRET = 'short-secret';
    assert.equal(verifyBootstrapSecret('short-secret').allowed, false);

    process.env.ADMIN_BOOTSTRAP_SECRET = 'GaleyrStrongBootstrapSecret2026!';
    assert.equal(verifyBootstrapSecret('wrong-secret').allowed, false);
    assert.equal(verifyBootstrapSecret('GaleyrStrongBootstrapSecret2026!').allowed, true);
    assert.equal(timingSafeEqualStr('alpha', 'alpha'), true);
    assert.equal(timingSafeEqualStr('alpha', 'beta'), false);
  } finally {
    if (prev === undefined) delete process.env.ADMIN_BOOTSTRAP_SECRET;
    else process.env.ADMIN_BOOTSTRAP_SECRET = prev;
  }
});

test('URL validation blocks XSS payloads, SVG data URIs, traversal, and insecure schemes', () => {
  assert.equal(validateSafeAssetUrl('/galeyr-logo.png'), '/galeyr-logo.png');
  assert.equal(validateSafeAssetUrl('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
  assert.equal(
    validateSafeAssetUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=').startsWith('data:image/png;base64,'),
    true
  );

  assert.throws(() => validateSafeAssetUrl('javascript:alert(1)'));
  assert.throws(() => validateSafeAssetUrl('vbscript:msgbox(1)'));
  assert.throws(() => validateSafeAssetUrl('data:image/svg+xml;base64,PHN2Zz4='));
  assert.throws(() => validateSafeAssetUrl('http://cdn.example.com/logo.png'));
  assert.throws(() => validateSafeAssetUrl('//evil.example.com/x.png'));
  assert.throws(() => validateSafeAssetUrl('/../../etc/passwd'));

  assert.equal(validateSafeWebsiteUrl('https://galeyrcargo.com'), 'https://galeyrcargo.com');
  assert.throws(() => validateSafeWebsiteUrl('javascript:alert(document.cookie)'));
});

test('Audit redaction strips secret, token, hash, and MFA key properties recursively', () => {
  const redacted = redactSensitiveValues({
    email: 'staff@galeyrcargo.com',
    mfaSecretEncrypted: 'v1:iv:tag:secret',
    mfaBackupCodesHash: ['hash1', 'hash2'],
    tokenHash: 'abc123',
    nested: {
      password: 'plain',
      authorization: 'Bearer xyz',
      safeField: 'HARGEISA',
    },
  }) as Record<string, unknown>;

  assert.equal(redacted.email, 'staff@galeyrcargo.com');
  assert.equal(redacted.mfaSecretEncrypted, '[REDACTED]');
  assert.equal(redacted.mfaBackupCodesHash, '[REDACTED]');
  assert.equal(redacted.tokenHash, '[REDACTED]');
  const nested = redacted.nested as Record<string, unknown>;
  assert.equal(nested.password, '[REDACTED]');
  assert.equal(nested.authorization, '[REDACTED]');
  assert.equal(nested.safeField, 'HARGEISA');
});

test('Session expiration checks enforce revocation, absolute expiry, and idle timeout', () => {
  const now = new Date('2026-12-17T12:00:00.000Z');
  assert.equal(
    isSessionInvalid({
      revokedAt: null,
      expiresAt: new Date('2026-12-17T13:00:00.000Z'),
      lastActivityAt: new Date('2026-12-17T11:45:00.000Z'),
    }, now, 30).invalid,
    false
  );

  assert.equal(
    isSessionInvalid({
      revokedAt: new Date('2026-12-17T11:50:00.000Z'),
      expiresAt: new Date('2026-12-17T13:00:00.000Z'),
      lastActivityAt: now,
    }, now, 30).invalid,
    true
  );

  assert.equal(
    isSessionInvalid({
      revokedAt: null,
      expiresAt: new Date('2026-12-17T11:59:00.000Z'),
      lastActivityAt: now,
    }, now, 30).invalid,
    true
  );

  assert.equal(
    isSessionIdleExpired(new Date('2026-12-17T11:29:00.000Z'), now, 30),
    true
  );
  assert.equal(
    isSessionInvalid({
      revokedAt: null,
      expiresAt: new Date('2026-12-17T13:00:00.000Z'),
      lastActivityAt: new Date('2026-12-17T11:29:00.000Z'),
    }, now, 30).invalid,
    true
  );
});

test('Privileged permission detection identifies security/admin permissions', () => {
  assert.equal(hasPrivilegedPermissions(['shipments.view', 'shipments.create']), false);
  assert.equal(hasPrivilegedPermissions(['shipments.view', 'roles.manage']), true);
  assert.equal(hasPrivilegedPermissions(['audit.view']), true);
});

test('verifyFirebaseIdToken falls back to cryptographic check only on auth/internal-error and never bypasses real token rejections', async () => {
  const { resetFirebaseRevocationCache, verifyFirebaseIdToken } = await import('../lib/firebase-admin.ts');
  resetFirebaseRevocationCache();

  const fakeDecoded = { uid: 'uid-1', email: 'staff@galeyrcargo.com', email_verified: true } as any;
  const calls: boolean[] = [];

  // 1) Runtime ADC lacks Identity Toolkit permissions (auth/internal-error on checkRevoked=true, valid JWT on checkRevoked=false)
  const decoded1 = await verifyFirebaseIdToken(
    'valid-token',
    {
      async verifyIdToken(_token, checkRevoked = false) {
        calls.push(checkRevoked);
        if (checkRevoked) {
          const err = new Error('Identity Toolkit unavailable') as Error & { code?: string };
          err.code = 'auth/internal-error';
          throw err;
        }
        return fakeDecoded;
      },
    },
    true
  );
  assert.equal(decoded1.uid, 'uid-1');
  assert.deepEqual(calls, [true, false]);

  // 2) Subsequent calls use cached local cryptographic verification without repeating failing RPC
  const decoded2 = await verifyFirebaseIdToken(
    'valid-token',
    {
      async verifyIdToken(_token, checkRevoked = false) {
        calls.push(checkRevoked);
        return fakeDecoded;
      },
    },
    true
  );
  assert.equal(decoded2.uid, 'uid-1');
  assert.deepEqual(calls, [true, false, false]);

  // 3) Real revoked / expired tokens must NEVER fall back
  resetFirebaseRevocationCache();
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(
        'revoked-token',
        {
          async verifyIdToken() {
            const err = new Error('Token revoked') as Error & { code?: string };
            err.code = 'auth/id-token-revoked';
            throw err;
          },
        },
        true
      ),
    (err: Error & { code?: string }) => err.code === 'auth/id-token-revoked'
  );

  // 4) If both checkRevoked=true and checkRevoked=false fail with auth/internal-error, fail closed
  resetFirebaseRevocationCache();
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(
        'broken-token',
        {
          async verifyIdToken() {
            const err = new Error('Cert fetch failed') as Error & { code?: string };
            err.code = 'auth/internal-error';
            throw err;
          },
        },
        true
      ),
    (err: Error & { code?: string }) => err.code === 'auth/internal-error'
  );
});

