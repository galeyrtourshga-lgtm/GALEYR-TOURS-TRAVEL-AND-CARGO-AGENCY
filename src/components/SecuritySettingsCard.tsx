import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { authFetch, logOutFirebase } from '../lib/firebase.ts';
import type { AuthUserProfile } from '../types/phase1.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface SecuritySettingsCardProps {
  currentUser: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

export const SecuritySettingsCard: React.FC<SecuritySettingsCardProps> = ({
  currentUser,
  onToast,
}) => {
  const qc = useQueryClient();
  const [setupData, setSetupData] = useState<{
    secret: string;
    otpauthUri: string;
    qrDataUrl: string;
  } | null>(null);
  const [enableCode, setEnableCode] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  const mfaStatusQuery = useQuery({
    queryKey: ['auth-mfa-status', currentUser.id],
    queryFn: () =>
      authFetch<{ mfaEnabled: boolean; backupCodesRemaining: number }>('/api/auth/mfa/status'),
  });

  useEffect(() => {
    setSetupData(null);
    setEnableCode('');
    setDisableCode('');
  }, [currentUser.id]);

  const setupMutation = useMutation({
    mutationFn: async () => {
      const res = await authFetch<{ secret: string; otpauthUri: string }>('/api/auth/mfa/setup', {
        method: 'POST',
      });
      const qrDataUrl = await QRCode.toDataURL(res.otpauthUri, {
        width: 200,
        margin: 1,
        color: { dark: '#0F294A', light: '#FFFFFF' },
      });
      return { ...res, qrDataUrl };
    },
    onSuccess: (data) => {
      setSetupData(data);
      setBackupCodes(null);
      onToast('Scan the QR code in your authenticator app and enter the 6-digit code to enable MFA.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'MFA setup failed', true),
  });

  const enableMutation = useMutation({
    mutationFn: () =>
      authFetch<{ mfaEnabled: boolean; backupCodes: string[] }>('/api/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: enableCode.trim() }),
      }),
    onSuccess: (data) => {
      setBackupCodes(data.backupCodes);
      setSetupData(null);
      setEnableCode('');
      qc.invalidateQueries({ queryKey: ['auth-mfa-status'] });
      qc.invalidateQueries({ queryKey: ['auth-me'] });
      onToast('Two-Factor Authentication enabled. Store your backup codes in a safe place.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Invalid verification code', true),
  });

  const verifyMutation = useMutation({
    mutationFn: () =>
      authFetch<{ verified: boolean; validForMinutes: number }>('/api/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: verifyCode.trim() }),
      }),
    onSuccess: (data) => {
      setVerifyCode('');
      qc.invalidateQueries({ queryKey: ['auth-mfa-status'] });
      onToast(`MFA verified for privileged actions (${data.validForMinutes} minutes).`);
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'MFA verification failed', true),
  });

  const disableMutation = useMutation({
    mutationFn: () =>
      authFetch<{ mfaEnabled: boolean }>('/api/auth/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({ code: disableCode.trim() }),
      }),
    onSuccess: () => {
      setDisableCode('');
      setBackupCodes(null);
      qc.invalidateQueries({ queryKey: ['auth-mfa-status'] });
      qc.invalidateQueries({ queryKey: ['auth-me'] });
      onToast('Two-Factor Authentication disabled.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Could not disable MFA', true),
  });

  const logoutAllMutation = useMutation({
    mutationFn: () => authFetch<{ ok: boolean; revokedCount: number }>('/api/auth/logout-all', { method: 'POST' }),
    onSuccess: async () => {
      setConfirmLogoutAll(false);
      await logOutFirebase();
      qc.clear();
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to revoke sessions', true),
  });

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} copied to clipboard.`);
    } catch {
      onToast(`Unable to copy ${label.toLowerCase()}.`, true);
    }
  };

  const mfaEnabled = mfaStatusQuery.data?.mfaEnabled ?? Boolean(currentUser.mfaEnabled);
  const backupRemaining = mfaStatusQuery.data?.backupCodesRemaining ?? 0;

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#0F294A] dark:text-amber-400" />
            <span>Account Security, MFA &amp; Sessions</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Signed in as <strong>{currentUser.email}</strong> ({currentUser.roleName}). Sessions expire automatically after 30 minutes of inactivity.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setConfirmLogoutAll(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out All Devices</span>
        </button>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <Smartphone className="w-5 h-5 text-[#0F294A] dark:text-amber-400 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Two-Factor Authentication (TOTP Authenticator)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Protects sensitive administrative actions (role changes, user provisioning, company settings, and session revocation) with a 6-digit authenticator code.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold ${
              mfaEnabled
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
            }`}
          >
            {mfaEnabled ? <CheckCircle2 className="w-3.5 h-3.5" /> : <ShieldAlert className="w-3.5 h-3.5" />}
            <span>{mfaEnabled ? 'MFA Active' : 'MFA Not Enabled'}</span>
          </span>
        </div>

        {!mfaEnabled && !setupData && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-600 dark:text-slate-300 max-w-xl">
              Use Google Authenticator, 1Password, Authy, or Microsoft Authenticator to protect your account against compromised credentials.
            </div>
            <button
              type="button"
              disabled={setupMutation.isPending}
              onClick={() => setupMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-semibold disabled:opacity-60"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{setupMutation.isPending ? 'Generating Secret...' : 'Enable Two-Factor Authentication'}</span>
            </button>
          </div>
        )}

        {setupData && !mfaEnabled && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="md:col-span-4 flex flex-col items-center justify-center bg-white p-4 rounded-xl border border-slate-200">
              <img
                src={setupData.qrDataUrl}
                alt="TOTP Authenticator Setup QR Code"
                className="w-44 h-44 object-contain"
              />
              <span className="text-[11px] text-slate-500 mt-2">Scan with Authenticator App</span>
            </div>

            <div className="md:col-span-8 space-y-4 text-xs">
              <div>
                <div className="font-bold text-slate-900 dark:text-white mb-1">
                  1. Enter Secret Manually (if unable to scan)
                </div>
                <div className="flex items-center gap-2">
                  <code className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono text-xs select-all break-all">
                    {setupData.secret}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText(setupData.secret, 'Authenticator secret')}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </button>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  enableMutation.mutate();
                }}
                className="space-y-2"
              >
                <label htmlFor="mfa-enable-code" className="block font-bold text-slate-900 dark:text-white">
                  2. Enter 6-Digit Verification Code to Activate
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="mfa-enable-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    minLength={6}
                    maxLength={20}
                    placeholder="123456"
                    value={enableCode}
                    onChange={(e) => setEnableCode(e.target.value)}
                    className="w-44 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-sm tracking-widest"
                  />
                  <button
                    type="submit"
                    disabled={enableMutation.isPending || enableCode.trim().length < 6}
                    className="px-4 py-2 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white font-semibold disabled:opacity-60"
                  >
                    {enableMutation.isPending ? 'Activating...' : 'Confirm & Enable MFA'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSetupData(null)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {backupCodes && backupCodes.length > 0 && (
          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-amber-900 dark:text-amber-200">
                Save Your One-Time Backup Codes (shown once only)
              </div>
              <button
                type="button"
                onClick={() => copyText(backupCodes.join('\n'), 'Backup codes')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-400 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy All</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {backupCodes.map((c) => (
                <div
                  key={c}
                  className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 font-mono font-semibold text-center select-all"
                >
                  {c}
                </div>
              ))}
            </div>
          </div>
        )}

        {mfaEnabled && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                verifyMutation.mutate();
              }}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2.5"
            >
              <div className="font-bold text-slate-900 dark:text-white">
                Step-Up Verification for Admin Actions
              </div>
              <p className="text-slate-500">
                Verify an authenticator or backup code ({backupRemaining} backup codes remaining) to unlock privileged changes for 10 minutes.
              </p>
              <div className="flex gap-2">
                <input
                  aria-label="Verify MFA code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  minLength={6}
                  maxLength={20}
                  placeholder="6-digit or backup code"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <button
                  type="submit"
                  disabled={verifyMutation.isPending || verifyCode.trim().length < 6}
                  className="px-3.5 py-2 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white font-semibold disabled:opacity-60"
                >
                  {verifyMutation.isPending ? 'Verifying...' : 'Verify Session'}
                </button>
              </div>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                disableMutation.mutate();
              }}
              className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 space-y-2.5"
            >
              <div className="font-bold text-rose-800 dark:text-rose-200">
                Disable Two-Factor Authentication
              </div>
              <p className="text-slate-600 dark:text-slate-400">
                Requires a valid 6-digit authenticator code or remaining backup code.
              </p>
              <div className="flex gap-2">
                <input
                  aria-label="Disable MFA verification code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  minLength={6}
                  maxLength={20}
                  placeholder="Enter code to disable"
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <button
                  type="submit"
                  disabled={disableMutation.isPending || disableCode.trim().length < 6}
                  className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-60"
                >
                  {disableMutation.isPending ? 'Disabling...' : 'Disable MFA'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmLogoutAll}
        title="Sign Out All Devices"
        message="This will immediately revoke every active session for your account across all browsers and devices and sign you out now."
        confirmLabel="Revoke All & Sign Out"
        busy={logoutAllMutation.isPending}
        onCancel={() => setConfirmLogoutAll(false)}
        onConfirm={() => logoutAllMutation.mutate()}
      />
    </div>
  );
};
