import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Globe,
  Lock,
  ShieldCheck,
  Building2,
  LogIn,
  LogOut,
  RefreshCw,
  Search,
  PackageCheck,
  QrCode,
} from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';
import { resolveApiUrl } from '../lib/desktopClient.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface Phase1AuthScreenProps {
  authError: string;
  onRetrySync: () => void;
  signedInEmail?: string | null;
  isVerificationStuck?: boolean;
  onSignOutAndSwitch?: () => Promise<void> | void;
}

interface PublicTrackResult {
  tracking: {
    cargoNumber: string;
    shipmentDate: string;
    originCity: string;
    destinationCity: string;
    itemDescription: string;
    totalWeight: string;
    goodsStatus: string;
    cargoCondition: string;
    status: string;
    dispatchedAt: string | null;
    receiverInitials: string;
    receiverPhoneMasked: string;
  };
  history: Array<{
    id: number;
    status: string;
    location: string;
    notes: string;
    createdAt: string;
  }>;
}

export const Phase1AuthScreen: React.FC<Phase1AuthScreenProps> = ({
  authError,
  onRetrySync,
  signedInEmail = null,
  isVerificationStuck = false,
  onSignOutAndSwitch,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [localError, setLocalError] = useState('');
  const [trackCode, setTrackCode] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [trackResult, setTrackResult] = useState<PublicTrackResult | null>(null);

  const bootstrapQuery = useQuery({
    queryKey: ['auth-bootstrap-status'],
    queryFn: async () => {
      const res = await fetch(resolveApiUrl('/api/auth/bootstrap-status'));
      if (!res.ok) return { initialized: true };
      return (await res.json()) as { initialized: boolean };
    },
    staleTime: 60_000,
    retry: false,
  });

  const handleGoogleSignIn = async () => {
    if (signingIn) return;
    setLocalError('');
    setSigningIn(true);
    try {
      await signInWithGoogle();
      onRetrySync();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Sign-in was cancelled or failed. Please try again.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOutAndSwitch = async () => {
    if (switchingAccount || !onSignOutAndSwitch) return;
    setLocalError('');
    setSwitchingAccount(true);
    try {
      await onSignOutAndSwitch();
    } finally {
      setSwitchingAccount(false);
    }
  };

  const handlePublicTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = trackCode.trim();
    if (!q) return;
    setTrackLoading(true);
    setTrackError('');
    setTrackResult(null);
    try {
      const res = await fetch(resolveApiUrl(`/api/public/track/${encodeURIComponent(q)}`));
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Tracking number not found');
      setTrackResult(body);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Lookup failed');
    } finally {
      setTrackLoading(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-between">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <img
            src="/galeyr-logo.png"
            alt="GALEYR Corporate Logo"
            className="w-10 h-10 rounded-full object-contain border border-slate-200 dark:border-slate-700 bg-white p-0.5"
          />
          <div>
            <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
              GALEYR Tours &amp; Travel Agency LTD
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Air Tickets &amp; Cargo Logistics Platform
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <PWAInstallButton variant="auth" />
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-1 rounded-md">
            <Globe className="w-3.5 h-3.5" />
            <span>Online Multi-Branch Workspace</span>
          </span>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-6 gap-6">
        <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="md:col-span-7 bg-[#0F294A] text-white p-8 flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                GALEYR Cargo Management System
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold leading-tight">
                Sign In to GALEYR Online Operations
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Live Main Cargo ledger, Goods Shipment Registration, instant bilingual Invoices
                &amp; Receipts, Search &amp; Track, and Multi-Branch RBAC across Hargeisa, Mogadishu,
                and Nairobi.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-4 border-t border-white/15 text-xs">
              <div className="bg-white/10 rounded-xl p-3">
                <div className="text-slate-300 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>Multi-Branch Hubs</span>
                </div>
                <div className="font-semibold text-white mt-1">Hargeisa · Mogadishu · Nairobi</div>
              </div>
              <div className="bg-white/10 rounded-xl p-3">
                <div className="text-slate-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                  <span>Cargo &amp; Billing</span>
                </div>
                <div className="font-semibold text-white mt-1">CRG &amp; GTC Live Tracking</div>
              </div>
            </div>
          </div>

          <div className="md:col-span-5 p-8 flex flex-col justify-center space-y-5">
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Lock className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
                <span>Staff Authentication</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Sign in with your authorized corporate Google account to open the Cargo Operations workspace.
              </p>
            </div>

            {displayError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
              >
                {displayError}
              </div>
            )}

            {isVerificationStuck && !displayError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200"
              >
                Account verification took longer than expected. Retry verification or sign out to switch Google accounts.
              </div>
            )}

            {signedInEmail ? (
              <div className="space-y-2.5">
                <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                  Google session: <span className="font-mono font-semibold">{signedInEmail}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onRetrySync()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-semibold transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Verification</span>
                </button>
                {onSignOutAndSwitch && (
                  <button
                    type="button"
                    onClick={handleSignOutAndSwitch}
                    disabled={switchingAccount}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{switchingAccount ? 'Signing Out...' : 'Sign Out & Switch Account'}</span>
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl bg-[#0F294A] hover:bg-[#173b69] text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                <LogIn className="w-4 h-4" />
                <span>{signingIn ? 'Verifying Account...' : 'Sign In with Google'}</span>
              </button>
            )}

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {bootstrapQuery.data && !bootstrapQuery.data.initialized
                ? 'System bootstrap requires an administrator-provisioned server token via /api/auth/bootstrap.'
                : 'Staff accounts must be active and registered in Users & RBAC. Every dispatch, payment, and edit is logged.'}
            </p>
          </div>
        </div>

        {/* Public Customer Tracking Lookup */}
        <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
              <PackageCheck className="w-4 h-4 text-[#0B6E5B]" />
              <span>Public Customer Cargo Tracking</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-slate-500">
                Try <span className="font-mono font-semibold">CRG-1001</span> or{' '}
                <span className="font-mono font-semibold">GTC-2001</span>
              </span>
              <Link
                to="/verify"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-[#0F294A] dark:text-amber-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Verify QR / Document</span>
              </Link>
            </div>
          </div>

          <form onSubmit={handlePublicTrack} className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                aria-label="Track cargo by Tracking ID"
                value={trackCode}
                onChange={(e) => setTrackCode(e.target.value)}
                placeholder="Enter Tracking ID (e.g. CRG-1001 or GTC-2001)"
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono uppercase"
              />
            </div>
            <button
              type="submit"
              disabled={trackLoading}
              className="px-4 py-2 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold"
            >
              {trackLoading ? 'Checking...' : 'Track Shipment'}
            </button>
          </form>

          {trackError && (
            <div className="text-xs text-rose-600 font-medium">{trackError}</div>
          )}

          {trackResult && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50 dark:bg-slate-950/60 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono font-extrabold text-sm text-[#0F294A] dark:text-amber-400">
                  {trackResult.tracking.cargoNumber}
                </div>
                <span
                  className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                    trackResult.tracking.goodsStatus === 'OUT'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {trackResult.tracking.goodsStatus}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-500 block">Route</span>
                  <strong>
                    {trackResult.tracking.originCity || 'ORIGIN'} →{' '}
                    {trackResult.tracking.destinationCity || 'HUB'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Weight</span>
                  <strong className="font-mono">{Number(trackResult.tracking.totalWeight).toFixed(2)} KG</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Condition</span>
                  <strong>{trackResult.tracking.cargoCondition || trackResult.tracking.status}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Receiver</span>
                  <strong>
                    {trackResult.tracking.receiverInitials || '—'}
                    {trackResult.tracking.receiverPhoneMasked
                      ? ` (${trackResult.tracking.receiverPhoneMasked})`
                      : ''}
                  </strong>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 px-6 py-3 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
        <span>GALEYR Tours &amp; Travel Agency LTD · Cargo Management System</span>
        <span>Somalia / Somaliland &amp; East Africa Corridor</span>
      </footer>
    </div>
  );
};
