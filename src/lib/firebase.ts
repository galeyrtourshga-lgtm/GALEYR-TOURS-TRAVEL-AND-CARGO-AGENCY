import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { resolveApiUrl } from './desktopClient.ts';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

function mapFirebaseSignInError(err: unknown): Error {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return new Error('Google sign-in popup was closed before completing. Please try again.');
  }
  if (code === 'auth/popup-blocked') {
    return new Error('Browser blocked the Google sign-in popup. Please allow popups and try again.');
  }
  if (code === 'auth/network-request-failed') {
    return new Error('Network error while contacting Google authentication. Check your connection.');
  }
  if (err instanceof Error) return err;
  return new Error('Google sign-in failed. Please try again.');
}

export async function signInWithGoogle() {
  const timeoutMs = 20_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      signInWithPopup(auth, googleAuthProvider),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Google sign-in timed out after 20 seconds. Please retry.'));
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    throw mapFirebaseSignInError(err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const logOutFirebase = () => signOut(auth);

/**
 * Fetches a fresh short-lived Firebase ID token from memory and calls backend APIs.
 * Never persists auth tokens or business data in browser storage.
 */
export async function authFetch<T = unknown>(input: string, init: RequestInit = {}): Promise<T> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(resolveApiUrl(input), { ...init, headers });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(res.ok ? 'Invalid server response' : `HTTP ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(
      typeof parsed.error === 'string' ? parsed.error : `Request failed (${res.status})`
    );
  }
  return parsed as T;
}

export async function authUploadFetch<T = unknown>(
  input: string,
  formData: FormData
): Promise<T> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in.');
  }
  const token = await user.getIdToken();
  const res = await fetch(resolveApiUrl(input), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(res.ok ? 'Invalid server response' : `HTTP ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(
      typeof parsed.error === 'string' ? parsed.error : `Upload failed (${res.status})`
    );
  }
  return parsed as T;
}

export async function authBlobFetch(input: string): Promise<Blob> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required.');
  }
  const token = await user.getIdToken();
  const res = await fetch(resolveApiUrl(input), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Media fetch failed (${res.status})`);
  }
  return res.blob();
}

