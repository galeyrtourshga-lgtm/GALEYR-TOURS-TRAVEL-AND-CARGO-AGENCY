import { DatabaseSync } from 'node:sqlite';
import type {
  ConflictLogRow,
  LocalRecordRow,
  QueuedMutationRow,
  SyncEntityType,
  SyncMutationAction,
} from './types';

/**
 * Local SQLite database backing GALEYR Desktop offline cache,
 * idempotent sync queue, and conflict audit log.
 * Uses Node.js built-in node:sqlite (zero native C++ rebuild required on Windows).
 */
export class GaleyrSqliteStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS local_records (
        entity_type TEXT NOT NULL,
        record_id INTEGER NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        PRIMARY KEY (entity_type, record_id)
      );

      CREATE INDEX IF NOT EXISTS idx_local_records_type
        ON local_records (entity_type, deleted_at);

      CREATE TABLE IF NOT EXISTS sync_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_mutation_id TEXT NOT NULL UNIQUE,
        entity_type TEXT NOT NULL,
        action TEXT NOT NULL,
        record_id INTEGER,
        base_version INTEGER,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sync_queue_status
        ON sync_queue (status, created_at);

      CREATE TABLE IF NOT EXISTS conflict_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_mutation_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        record_id INTEGER,
        reason TEXT NOT NULL,
        local_payload_json TEXT NOT NULL,
        server_snapshot_json TEXT,
        resolved INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_meta (
        meta_key TEXT PRIMARY KEY,
        meta_value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  getMeta(key: string): string | null {
    const row = this.db
      .prepare('SELECT meta_value FROM sync_meta WHERE meta_key = ?')
      .get(key) as { meta_value?: string } | undefined;
    return row?.meta_value ?? null;
  }

  setMeta(key: string, value: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO sync_meta (meta_key, meta_value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(meta_key) DO UPDATE SET meta_value = excluded.meta_value, updated_at = excluded.updated_at`
      )
      .run(key, value, now);
  }

  upsertSnapshot(
    syncedAt: string,
    entities: Partial<Record<SyncEntityType, Array<Record<string, unknown>>>>
  ): number {
    const stmt = this.db.prepare(
      `INSERT INTO local_records (entity_type, record_id, version, data_json, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(entity_type, record_id) DO UPDATE SET
         version = excluded.version,
         data_json = excluded.data_json,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at`
    );

    let count = 0;
    this.db.exec('BEGIN TRANSACTION;');
    try {
      for (const [entityType, rows] of Object.entries(entities)) {
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          const id = Number(row.id);
          if (!Number.isInteger(id) || id <= 0) continue;
          const version = Number(row.version ?? 1) || 1;
          const updatedAt =
            typeof row.updatedAt === 'string' ? row.updatedAt : syncedAt;
          const deletedAt =
            typeof row.deletedAt === 'string' ? row.deletedAt : null;
          stmt.run(
            entityType,
            id,
            version,
            JSON.stringify(row),
            updatedAt,
            deletedAt
          );
          count += 1;
        }
      }
      this.setMeta('last_synced_at', syncedAt);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return count;
  }

  getCachedEntities(entityType: SyncEntityType): LocalRecordRow[] {
    const rows = this.db
      .prepare(
        `SELECT entity_type, record_id, version, data_json, updated_at, deleted_at
         FROM local_records
         WHERE entity_type = ? AND deleted_at IS NULL
         ORDER BY updated_at DESC`
      )
      .all(entityType) as Array<{
      entity_type: SyncEntityType;
      record_id: number;
      version: number;
      data_json: string;
      updated_at: string;
      deleted_at: string | null;
    }>;

    return rows.map((r) => ({
      entityType: r.entity_type,
      recordId: r.record_id,
      version: r.version,
      data: JSON.parse(r.data_json) as Record<string, unknown>,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    }));
  }

  enqueueMutation(input: {
    clientMutationId: string;
    entityType: SyncEntityType;
    action: SyncMutationAction;
    recordId?: number | null;
    baseVersion?: number | null;
    payload: Record<string, unknown>;
  }): { queued: boolean; id: number | null } {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO sync_queue
          (client_mutation_id, entity_type, action, record_id, base_version, payload_json, status, retry_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0, ?)`
      )
      .run(
        input.clientMutationId,
        input.entityType,
        input.action,
        input.recordId ?? null,
        input.baseVersion ?? null,
        JSON.stringify(input.payload || {}),
        now
      );

    if (res.changes === 0) {
      return { queued: false, id: null };
    }
    return { queued: true, id: Number(res.lastInsertRowid) };
  }

  getPendingMutations(): QueuedMutationRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, client_mutation_id, entity_type, action, record_id, base_version, payload_json, status, retry_count, last_error, created_at
         FROM sync_queue
         WHERE status = 'PENDING'
         ORDER BY id ASC`
      )
      .all() as Array<{
      id: number;
      client_mutation_id: string;
      entity_type: SyncEntityType;
      action: SyncMutationAction;
      record_id: number | null;
      base_version: number | null;
      payload_json: string;
      status: 'PENDING' | 'SYNCED' | 'CONFLICT' | 'FAILED';
      retry_count: number;
      last_error: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      clientMutationId: r.client_mutation_id,
      entityType: r.entity_type,
      action: r.action,
      recordId: r.record_id,
      baseVersion: r.base_version,
      payload: JSON.parse(r.payload_json) as Record<string, unknown>,
      status: r.status,
      retryCount: r.retry_count,
      lastError: r.last_error,
      createdAt: r.created_at,
    }));
  }

  markMutationResult(input: {
    clientMutationId: string;
    status: 'SYNCED' | 'CONFLICT' | 'FAILED';
    error?: string | null;
    serverSnapshot?: Record<string, unknown> | null;
  }): void {
    const row = this.db
      .prepare(
        `SELECT entity_type, record_id, payload_json FROM sync_queue WHERE client_mutation_id = ?`
      )
      .get(input.clientMutationId) as
      | { entity_type: SyncEntityType; record_id: number | null; payload_json: string }
      | undefined;

    this.db
      .prepare(
        `UPDATE sync_queue
         SET status = ?, last_error = ?, retry_count = retry_count + 1
         WHERE client_mutation_id = ?`
      )
      .run(input.status, input.error ?? null, input.clientMutationId);

    if (input.status === 'CONFLICT' && row) {
      this.db
        .prepare(
          `INSERT INTO conflict_log
            (client_mutation_id, entity_type, record_id, reason, local_payload_json, server_snapshot_json, resolved, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
        )
        .run(
          input.clientMutationId,
          row.entity_type,
          row.record_id,
          input.error || 'Server version conflict detected.',
          row.payload_json,
          input.serverSnapshot ? JSON.stringify(input.serverSnapshot) : null,
          new Date().toISOString()
        );
    }

    if (input.serverSnapshot && row) {
      this.upsertSnapshot(new Date().toISOString(), {
        [row.entity_type]: [input.serverSnapshot],
      });
    }
  }

  getConflicts(): ConflictLogRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, client_mutation_id, entity_type, record_id, reason, local_payload_json, server_snapshot_json, resolved, created_at
         FROM conflict_log
         WHERE resolved = 0
         ORDER BY id DESC`
      )
      .all() as Array<{
      id: number;
      client_mutation_id: string;
      entity_type: SyncEntityType;
      record_id: number | null;
      reason: string;
      local_payload_json: string;
      server_snapshot_json: string | null;
      resolved: number;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      clientMutationId: r.client_mutation_id,
      entityType: r.entity_type,
      recordId: r.record_id,
      reason: r.reason,
      localPayload: JSON.parse(r.local_payload_json) as Record<string, unknown>,
      serverSnapshot: r.server_snapshot_json
        ? (JSON.parse(r.server_snapshot_json) as Record<string, unknown>)
        : null,
      resolved: r.resolved === 1,
      createdAt: r.created_at,
    }));
  }

  resolveConflict(conflictId: number): void {
    this.db
      .prepare('UPDATE conflict_log SET resolved = 1 WHERE id = ?')
      .run(conflictId);
  }

  getSummary(): {
    pendingCount: number;
    conflictCount: number;
    cachedRecordCount: number;
    lastSyncedAt: string | null;
  } {
    const pending = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM sync_queue WHERE status = 'PENDING'")
      .get() as { cnt: number };
    const conflicts = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM conflict_log WHERE resolved = 0')
      .get() as { cnt: number };
    const cached = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM local_records WHERE deleted_at IS NULL')
      .get() as { cnt: number };

    return {
      pendingCount: Number(pending?.cnt || 0),
      conflictCount: Number(conflicts?.cnt || 0),
      cachedRecordCount: Number(cached?.cnt || 0),
      lastSyncedAt: this.getMeta('last_synced_at'),
    };
  }

  close(): void {
    this.db.close();
  }
}
