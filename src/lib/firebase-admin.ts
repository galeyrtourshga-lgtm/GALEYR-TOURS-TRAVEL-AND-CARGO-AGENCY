import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

export const adminAuth = getAuth(adminApp);

const REVOCATION_RETRY_MS = 10 * 60_000;
let revocationCheckDisabledUntil = 0;

function getFirebaseErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String((err as { code?: unknown }).code || '');
  }
  return '';
}

export interface TokenVerifierAdapter {
  verifyIdToken: (token: string, checkRevoked?: boolean) => Promise<DecodedIdToken>;
}

export function resetFirebaseRevocationCache() {
  revocationCheckDisabledUntil = 0;
}

function shouldAttemptRemoteRevocation(): boolean {
  const flag = process.env.FIREBASE_CHECK_REVOKED?.trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim());
}

/**
 * Verifies a Firebase ID token cryptographically (RS256 signature, issuer, audience, expiry)
 * and checks Firebase-level revocation when Firebase Admin credentials are configured
 * (via GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_CHECK_REVOKED=true).
 * Falls back cleanly to cryptographic JWT verification (checkRevoked = false) if
 * remote Identity Toolkit lookup returns auth/internal-error, while PostgreSQL session
 * revocation in `sessions` remains strictly enforced on every request.
 */
export async function verifyFirebaseIdToken(
  token: string,
  verifier: TokenVerifierAdapter = adminAuth,
  checkRemoteRevocation: boolean = shouldAttemptRemoteRevocation()
): Promise<DecodedIdToken> {
  if (!checkRemoteRevocation || Date.now() < revocationCheckDisabledUntil) {
    return verifier.verifyIdToken(token, false);
  }

  try {
    return await verifier.verifyIdToken(token, true);
  } catch (err) {
    if (getFirebaseErrorCode(err) === 'auth/internal-error') {
      const decoded = await verifier.verifyIdToken(token, false);
      revocationCheckDisabledUntil = Date.now() + REVOCATION_RETRY_MS;
      return decoded;
    }
    throw err;
  }
}

