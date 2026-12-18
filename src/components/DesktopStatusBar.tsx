import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  FileDown,
  FolderOpen,
  RefreshCw,
  Server,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, authFetch } from '../lib/firebase.ts';
import {
  getDesktopBridge,
  initDesktopApiBaseUrl,
  resolveApiUrl,
  setCachedDesktopApiBaseUrl,
} from '../lib/desktopClient.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { validateDesktopApiBaseUrl } from '../utils/syncLogic.ts';
import type {
  ConflictLogRow,
  DesktopSyncStatusSummary,
  SyncEntityType,
} from '../../electron/types.ts';

interface DesktopStatusBarProps {
  onToast: (msg: string, isError?: boolean) => void;
}

export const DesktopStatusBar: React.FC<DesktopStatusBarProps> = ({ onToast }) => {
  const bridge = getDesktopBridge();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const browserOnline = useOnlineStatus();

  const [syncState, setSyncState] = useState<'ONLINE' | 'OFFLINE' | 'SYNCING'>('ONLINE');
  const [signedInUid, setSignedInUid] = useState<string | null>(
    () => auth.currentUser?.uid ?? null
  );
  const [summary, setSummary] = useState<DesktopSyncStatusSummary>({
    pendingCount: 0,
    conflictCount: 0,
    cachedRecordCount: 0,
    lastSyncedAt: null,
    serverUrl: '',
  });
  const [showServerModal, setShowServerModal] = useState(false);
  const [showConflictsModal, setShowConflictsModal] = useState(false);
  const [serverInput, setServerInput] = useState('');
  const [serverStatus, setServerStatus] = useState('');
  const [conflicts, setConflicts] = useState<ConflictLogRow[]>([]);

  const refreshSummary = useCallback(async () => {
    if (!bridge) return;
    const s = await bridge.getSyncSummary();
    setSummary(s);
  }, [bridge]);

  const runSync = useCallback(
    async (silent = false) => {
      if (!bridge) return;
      if (!auth.currentUser) {
        if (!silent) onToast('Sign in to synchronize online data.', true);
        return;
      }

      setSyncState('SYNCING');
      try {
        // 1. Push any queued offline mutations with idempotency & version checks
        const pending = await bridge.getPendingMutations();
        if (pending.length > 0) {
          const pushRes = await authFetch<{
            syncedAt: string;
            results: Array<{
              clientMutationId: string;
              outcome: 'APPLIED' | 'DUPLICATE_SKIPPED' | 'CONFLICT' | 'REJECTED';
              message?: string;
              serverRecord?: Record<string, unknown> | null;
            }>;
          }>('/api/desktop/sync/push', {
            method: 'POST',
            body: JSON.stringify({
              mutations: pending.map((p) => ({
                clientMutationId: p.clientMutationId,
                entityType: p.entityType,
                action: p.action,
                recordId: p.recordId,
                baseVersion: p.baseVersion,
                payload: p.payload,
                createdAt: p.createdAt,
              })),
            }),
          });

          for (const r of pushRes.results) {
            if (r.outcome === 'APPLIED' || r.outcome === 'DUPLICATE_SKIPPED') {
              await bridge.markMutationResult({
                clientMutationId: r.clientMutationId,
                status: 'SYNCED',
                serverSnapshot: r.serverRecord ?? null,
              });
            } else if (r.outcome === 'CONFLICT') {
              await bridge.markMutationResult({
                clientMutationId: r.clientMutationId,
                status: 'CONFLICT',
                error: r.message || 'Version conflict detected.',
                serverSnapshot: r.serverRecord ?? null,
              });
            } else {
              await bridge.markMutationResult({
                clientMutationId: r.clientMutationId,
                status: 'FAILED',
                error: r.message || 'Mutation rejected by server.',
              });
            }
          }
        }

        // 2. Pull fresh delta changes (or initial bootstrap snapshot) into local SQLite
        const currentSummary = await bridge.getSyncSummary();
        const pullPath = currentSummary.lastSyncedAt
          ? `/api/desktop/sync/changes?since=${encodeURIComponent(currentSummary.lastSyncedAt)}`
          : '/api/desktop/sync/bootstrap';

        const snap = await authFetch<{
          syncedAt: string;
          entities: Partial<Record<SyncEntityType, Array<Record<string, unknown>>>>;
        }>(pullPath);

        const { savedCount } = await bridge.saveSnapshot({
          syncedAt: snap.syncedAt,
          entities: snap.entities,
        });

        await refreshSummary();
        setSyncState('ONLINE');

        if (savedCount > 0) {
          qc.invalidateQueries();
        }
        if (!silent) {
          onToast(`Synchronized with online database (${savedCount} updates).`);
          bridge.showNotification(
            'GALEYR Sync Complete',
            `Synced with online server (${savedCount} updates).`
          );
        }
      } catch (err) {
        setSyncState('OFFLINE');
        if (!silent) {
          onToast(
            err instanceof Error
              ? `Offline mode: ${err.message}`
              : 'Unable to reach server. Offline cache active.',
            true
          );
        }
      }
    },
    [bridge, onToast, qc, refreshSummary]
  );

  // Track Firebase auth state transitions so desktop sync starts immediately upon login
  useEffect(() => {
    if (!bridge) return;
    return onAuthStateChanged(auth, (user) => {
      setSignedInUid(user?.uid ?? null);
    });
  }, [bridge]);

  // Initialize desktop server URL and sync summary
  useEffect(() => {
    if (!bridge) return;
    initDesktopApiBaseUrl().then((url) => {
      setServerInput(url);
      refreshSummary();
      if (signedInUid) {
        runSync(true);
      }
    });
  }, [bridge, refreshSummary, runSync, signedInUid]);

  // Listen to browser/OS connectivity transitions
  useEffect(() => {
    if (!bridge) return;
    if (!browserOnline) {
      setSyncState('OFFLINE');
    } else if (signedInUid) {
      runSync(true);
    } else {
      setSyncState('ONLINE');
    }
  }, [bridge, browserOnline, runSync, signedInUid]);

  // Real-time Server-Sent Events (SSE) subscription for live Web <-> Desktop updates
  useEffect(() => {
    if (!bridge || !browserOnline || !signedInUid) return;
    let active = true;
    const controller = new AbortController();

    const connectSse = async () => {
      try {
        const token = await auth.currentUser?.getIdToken();
        if (!token || !active) return;
        const url = resolveApiUrl('/api/desktop/sync/events');
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (active) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            if (!frame.startsWith('data:')) continue;
            const jsonText = frame.slice(5).trim();
            if (!jsonText) continue;
            try {
              const evt = JSON.parse(jsonText) as { type?: string };
              if (evt.type === 'SYNC_CHANGE') {
                runSync(true);
              }
            } catch {
              // ignore heartbeat parse
            }
          }
        }
      } catch {
        // SSE auto-reconnect handled on next sync/focus
      }
    };

    connectSse();
    return () => {
      active = false;
      controller.abort();
    };
  }, [bridge, browserOnline, runSync, signedInUid]);

  // Native Electron menu action wiring
  useEffect(() => {
    if (!bridge) return;
    return bridge.onMenuAction(async (action) => {
      if (action === 'sync-now') {
        runSync(false);
      } else if (action === 'export-pdf') {
        const res = await bridge.saveCurrentViewAsPdf();
        if (res.saved) onToast(`PDF saved to ${res.filePath}`);
      } else if (action === 'open-server-settings') {
        const cfg = await bridge.getConfig();
        setServerInput(cfg.serverUrl);
        setShowServerModal(true);
      } else if (action === 'open-conflicts') {
        const list = await bridge.getConflicts();
        setConflicts(list);
        setShowConflictsModal(true);
      } else if (action.startsWith('nav:')) {
        navigate(action.slice(4));
      }
    });
  }, [bridge, navigate, onToast, runSync]);

  if (!bridge) return null;

  const handleSaveServerUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerStatus('Checking connection...');
    try {
      const safe = validateDesktopApiBaseUrl(serverInput);
      const health = await bridge.checkServerHealth(safe);
      if (!health.ok) {
        setServerStatus(`Cannot reach server: ${health.error || 'Unavailable'}`);
        return;
      }
      await bridge.setServerUrl(safe);
      setCachedDesktopApiBaseUrl(safe);
      setServerStatus('Connected & saved securely.');
      await refreshSummary();
      onToast('Desktop server connection updated.');
      setShowServerModal(false);
      runSync(true);
    } catch (err) {
      setServerStatus(err instanceof Error ? err.message : 'Invalid URL.');
    }
  };

  return (
    <>
      <div className="no-print bg-[#08172A] text-slate-200 border-b border-white/10 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 font-semibold ${
              syncState === 'ONLINE'
                ? 'text-emerald-300'
                : syncState === 'SYNCING'
                ? 'text-amber-300'
                : 'text-rose-300'
            }`}
          >
            {syncState === 'ONLINE' ? (
              <Wifi className="w-3.5 h-3.5" />
            ) : syncState === 'SYNCING' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            <span>
              {syncState === 'ONLINE'
                ? 'Online · Synced'
                : syncState === 'SYNCING'
                ? 'Synchronizing...'
                : 'Offline · Local SQLite Active'}
            </span>
          </span>

          <span className="text-slate-500 hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="text-slate-400 hidden sm:inline tabular-nums">
            {summary.cachedRecordCount} cached records
          </span>

          {summary.pendingCount > 0 && (
            <span className="text-amber-300 font-semibold tabular-nums">
              {summary.pendingCount} pending sync
            </span>
          )}

          {summary.conflictCount > 0 && (
            <button
              type="button"
              onClick={async () => {
                setConflicts(await bridge.getConflicts());
                setShowConflictsModal(true);
              }}
              className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200 font-semibold cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{summary.conflictCount} conflicts</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => runSync(false)}
            disabled={syncState === 'SYNCING'}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-medium cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${syncState === 'SYNCING' ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const res = await bridge.saveCurrentViewAsPdf();
              if (res.saved) onToast(`PDF saved to ${res.filePath}`);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-medium cursor-pointer"
          >
            <FileDown className="w-3 h-3" />
            <span>Save PDF</span>
          </button>
          <button
            type="button"
            onClick={() => bridge.openExportsFolder()}
            className="hidden md:inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-medium cursor-pointer"
          >
            <FolderOpen className="w-3 h-3" />
            <span>Exports</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const cfg = await bridge.getConfig();
              setServerInput(cfg.serverUrl);
              setServerStatus('');
              setShowServerModal(true);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-amber-300 font-medium cursor-pointer"
          >
            <Server className="w-3 h-3" />
            <span>Server</span>
          </button>
        </div>
      </div>

      {/* Server Connection Modal */}
      {showServerModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onSubmit={handleSaveServerUrl}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4 text-slate-900 dark:text-slate-100"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Central Server Connection</h2>
              <button
                type="button"
                onClick={() => setShowServerModal(false)}
                aria-label="Close server settings"
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                GALEYR Online API URL (HTTPS)
              </label>
              <input
                value={serverInput}
                onChange={(e) => setServerInput(e.target.value)}
                placeholder="https://your-galeyr-domain.ai.studio"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
              />
            </div>
            {serverStatus && (
              <div className="text-xs text-amber-700 dark:text-amber-300">{serverStatus}</div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowServerModal(false)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0B6E5B] text-white text-xs font-semibold cursor-pointer"
              >
                Test &amp; Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sync Conflicts Modal */}
      {showConflictsModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4 text-slate-900 dark:text-slate-100 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Synchronization Conflicts</h2>
              <button
                type="button"
                onClick={() => setShowConflictsModal(false)}
                aria-label="Close conflicts dialog"
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {conflicts.length === 0 ? (
              <div className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2 py-4">
                <CheckCircle2 className="w-4 h-4" />
                <span>No unresolved sync conflicts.</span>
              </div>
            ) : (
              <div className="space-y-3">
                {conflicts.map((c) => (
                  <div
                    key={c.id}
                    className="border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-2 text-xs"
                  >
                    <div className="font-semibold">
                      {c.entityType} #{c.recordId ?? 'new'} — {c.reason}
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={async () => {
                          await bridge.resolveConflict(c.id);
                          setConflicts(await bridge.getConflicts());
                          await refreshSummary();
                          onToast('Accepted latest server record and cleared conflict.');
                        }}
                        className="px-3 py-1.5 rounded bg-[#0F294A] text-white font-semibold cursor-pointer"
                      >
                        Keep Server Version
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
