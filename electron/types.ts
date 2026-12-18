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

export interface LocalRecordRow {
  entityType: SyncEntityType;
  recordId: number;
  version: number;
  data: Record<string, unknown>;
  updatedAt: string;
  deletedAt: string | null;
}

export interface QueuedMutationRow {
  id: number;
  clientMutationId: string;
  entityType: SyncEntityType;
  action: SyncMutationAction;
  recordId: number | null;
  baseVersion: number | null;
  payload: Record<string, unknown>;
  status: 'PENDING' | 'SYNCED' | 'CONFLICT' | 'FAILED';
  retryCount: number;
  lastError: string | null;
  createdAt: string;
}

export interface ConflictLogRow {
  id: number;
  clientMutationId: string;
  entityType: SyncEntityType;
  recordId: number | null;
  reason: string;
  localPayload: Record<string, unknown>;
  serverSnapshot: Record<string, unknown> | null;
  resolved: boolean;
  createdAt: string;
}

export interface DesktopConfig {
  serverUrl: string;
  deviceId: string;
  lastSyncedAt: string | null;
  exportsDir: string;
  appVersion: string;
}

export interface DesktopSyncStatusSummary {
  pendingCount: number;
  conflictCount: number;
  cachedRecordCount: number;
  lastSyncedAt: string | null;
  serverUrl: string;
}

export interface GaleyrDesktopAPI {
  isDesktop: true;
  getConfig: () => Promise<DesktopConfig>;
  setServerUrl: (url: string) => Promise<{ ok: boolean; serverUrl: string }>;
  checkServerHealth: (url?: string) => Promise<{ ok: boolean; serverTime?: string; error?: string }>;
  getSyncSummary: () => Promise<DesktopSyncStatusSummary>;
  saveSnapshot: (payload: {
    syncedAt: string;
    entities: Partial<Record<SyncEntityType, Array<Record<string, unknown>>>>;
  }) => Promise<{ savedCount: number }>;
  getCachedEntities: (entityType: SyncEntityType) => Promise<LocalRecordRow[]>;
  enqueueMutation: (input: {
    clientMutationId: string;
    entityType: SyncEntityType;
    action: SyncMutationAction;
    recordId?: number | null;
    baseVersion?: number | null;
    payload: Record<string, unknown>;
  }) => Promise<{ queued: boolean; id: number | null }>;
  getPendingMutations: () => Promise<QueuedMutationRow[]>;
  markMutationResult: (input: {
    clientMutationId: string;
    status: 'SYNCED' | 'CONFLICT' | 'FAILED';
    error?: string | null;
    serverSnapshot?: Record<string, unknown> | null;
  }) => Promise<{ ok: boolean }>;
  getConflicts: () => Promise<ConflictLogRow[]>;
  resolveConflict: (conflictId: number) => Promise<{ ok: boolean }>;
  saveCurrentViewAsPdf: (suggestedName?: string) => Promise<{ saved: boolean; filePath?: string }>;
  saveBinaryFile: (input: {
    suggestedName: string;
    base64Data: string;
  }) => Promise<{ saved: boolean; filePath?: string }>;
  openExportsFolder: () => Promise<{ ok: boolean }>;
  printCurrentView: () => Promise<{ ok: boolean }>;
  showNotification: (title: string, body: string) => Promise<{ ok: boolean }>;
  onMenuAction: (callback: (action: string) => void) => () => void;
}
