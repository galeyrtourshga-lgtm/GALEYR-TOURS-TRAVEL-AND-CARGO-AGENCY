import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectVersionConflict,
  isValidMutationId,
  parseSinceCursor,
  validateDesktopApiBaseUrl,
} from './syncLogic.ts';

describe('detectVersionConflict', () => {
  it('never flags CREATE actions as version conflicts', () => {
    assert.deepEqual(detectVersionConflict('CREATE', null, null), { hasConflict: false });
    assert.deepEqual(detectVersionConflict('CREATE', 1, 5), { hasConflict: false });
  });

  it('flags UPDATE when server version is newer than local base version', () => {
    const res = detectVersionConflict('UPDATE', 2, 4);
    assert.equal(res.hasConflict, true);
    assert.match(res.reason || '', /server v4 vs local v2/i);
  });

  it('allows UPDATE/DELETE when server version matches or is older than local base version', () => {
    assert.deepEqual(detectVersionConflict('UPDATE', 3, 3), { hasConflict: false });
    assert.deepEqual(detectVersionConflict('DELETE', 3, 2), { hasConflict: false });
  });

  it('flags conflict when server record is missing or base version is absent', () => {
    assert.equal(detectVersionConflict('UPDATE', 1, null).hasConflict, true);
    assert.equal(detectVersionConflict('UPDATE', null, 1).hasConflict, true);
  });
});

describe('validateDesktopApiBaseUrl', () => {
  it('accepts valid HTTPS URLs and strips paths/trailing slashes to origin', () => {
    assert.equal(
      validateDesktopApiBaseUrl('https://galeyr.example.com/api/health/'),
      'https://galeyr.example.com'
    );
  });

  it('allows HTTP only for localhost or 127.0.0.1 development servers', () => {
    assert.equal(
      validateDesktopApiBaseUrl('http://localhost:3000'),
      'http://localhost:3000'
    );
    assert.equal(
      validateDesktopApiBaseUrl('http://127.0.0.1:3000/test'),
      'http://127.0.0.1:3000'
    );
  });

  it('rejects insecure HTTP remote URLs, blank strings, and URLs with credentials', () => {
    assert.throws(() => validateDesktopApiBaseUrl(''), /required/i);
    assert.throws(() => validateDesktopApiBaseUrl('http://example.com'), /https/i);
    assert.throws(
      () => validateDesktopApiBaseUrl('https://user:pass@example.com'),
      /credentials/i
    );
    assert.throws(() => validateDesktopApiBaseUrl('not-a-url'), /valid/i);
  });
});

describe('parseSinceCursor', () => {
  it('returns valid Date for ISO timestamp and null for empty/invalid values', () => {
    const iso = '2026-12-18T10:00:00.000Z';
    const parsed = parseSinceCursor(iso);
    assert.ok(parsed instanceof Date);
    assert.equal(parsed.toISOString(), iso);
    assert.equal(parseSinceCursor(undefined), null);
    assert.equal(parseSinceCursor('   '), null);
    assert.equal(parseSinceCursor('not-a-date'), null);
  });
});

describe('isValidMutationId', () => {
  it('accepts safe deterministic mutation IDs and rejects short or unsafe strings', () => {
    assert.equal(isValidMutationId('desktop-12345-abcd:v1'), true);
    assert.equal(isValidMutationId('short'), false);
    assert.equal(isValidMutationId('bad id with spaces'), false);
    assert.equal(isValidMutationId('bad/slash/id'), false);
  });
});
