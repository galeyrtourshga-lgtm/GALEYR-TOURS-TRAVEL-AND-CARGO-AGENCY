var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var syncDatabase_exports = {};
__export(syncDatabase_exports, {
  GaleyrSqliteStore: () => GaleyrSqliteStore
});
module.exports = __toCommonJS(syncDatabase_exports);
var import_node_sqlite = require("node:sqlite");
class GaleyrSqliteStore {
  constructor(dbPath) {
    this.db = new import_node_sqlite.DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.initializeSchema();
  }
  initializeSchema() {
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
  getMeta(key) {
    const row = this.db.prepare("SELECT meta_value FROM sync_meta WHERE meta_key = ?").get(key);
    return row?.meta_value ?? null;
  }
  setMeta(key, value) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    this.db.prepare(
      `INSERT INTO sync_meta (meta_key, meta_value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(meta_key) DO UPDATE SET meta_value = excluded.meta_value, updated_at = excluded.updated_at`
    ).run(key, value, now);
  }
  upsertSnapshot(syncedAt, entities) {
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
    this.db.exec("BEGIN TRANSACTION;");
    try {
      for (const [entityType, rows] of Object.entries(entities)) {
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          const id = Number(row.id);
          if (!Number.isInteger(id) || id <= 0) continue;
          const version = Number(row.version ?? 1) || 1;
          const updatedAt = typeof row.updatedAt === "string" ? row.updatedAt : syncedAt;
          const deletedAt = typeof row.deletedAt === "string" ? row.deletedAt : null;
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
      this.setMeta("last_synced_at", syncedAt);
      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }
    return count;
  }
  getCachedEntities(entityType) {
    const rows = this.db.prepare(
      `SELECT entity_type, record_id, version, data_json, updated_at, deleted_at
         FROM local_records
         WHERE entity_type = ? AND deleted_at IS NULL
         ORDER BY updated_at DESC`
    ).all(entityType);
    return rows.map((r) => ({
      entityType: r.entity_type,
      recordId: r.record_id,
      version: r.version,
      data: JSON.parse(r.data_json),
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at
    }));
  }
  enqueueMutation(input) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const res = this.db.prepare(
      `INSERT OR IGNORE INTO sync_queue
          (client_mutation_id, entity_type, action, record_id, base_version, payload_json, status, retry_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0, ?)`
    ).run(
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
  getPendingMutations() {
    const rows = this.db.prepare(
      `SELECT id, client_mutation_id, entity_type, action, record_id, base_version, payload_json, status, retry_count, last_error, created_at
         FROM sync_queue
         WHERE status = 'PENDING'
         ORDER BY id ASC`
    ).all();
    return rows.map((r) => ({
      id: r.id,
      clientMutationId: r.client_mutation_id,
      entityType: r.entity_type,
      action: r.action,
      recordId: r.record_id,
      baseVersion: r.base_version,
      payload: JSON.parse(r.payload_json),
      status: r.status,
      retryCount: r.retry_count,
      lastError: r.last_error,
      createdAt: r.created_at
    }));
  }
  markMutationResult(input) {
    const row = this.db.prepare(
      `SELECT entity_type, record_id, payload_json FROM sync_queue WHERE client_mutation_id = ?`
    ).get(input.clientMutationId);
    this.db.prepare(
      `UPDATE sync_queue
         SET status = ?, last_error = ?, retry_count = retry_count + 1
         WHERE client_mutation_id = ?`
    ).run(input.status, input.error ?? null, input.clientMutationId);
    if (input.status === "CONFLICT" && row) {
      this.db.prepare(
        `INSERT INTO conflict_log
            (client_mutation_id, entity_type, record_id, reason, local_payload_json, server_snapshot_json, resolved, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
      ).run(
        input.clientMutationId,
        row.entity_type,
        row.record_id,
        input.error || "Server version conflict detected.",
        row.payload_json,
        input.serverSnapshot ? JSON.stringify(input.serverSnapshot) : null,
        (/* @__PURE__ */ new Date()).toISOString()
      );
    }
    if (input.serverSnapshot && row) {
      this.upsertSnapshot((/* @__PURE__ */ new Date()).toISOString(), {
        [row.entity_type]: [input.serverSnapshot]
      });
    }
  }
  getConflicts() {
    const rows = this.db.prepare(
      `SELECT id, client_mutation_id, entity_type, record_id, reason, local_payload_json, server_snapshot_json, resolved, created_at
         FROM conflict_log
         WHERE resolved = 0
         ORDER BY id DESC`
    ).all();
    return rows.map((r) => ({
      id: r.id,
      clientMutationId: r.client_mutation_id,
      entityType: r.entity_type,
      recordId: r.record_id,
      reason: r.reason,
      localPayload: JSON.parse(r.local_payload_json),
      serverSnapshot: r.server_snapshot_json ? JSON.parse(r.server_snapshot_json) : null,
      resolved: r.resolved === 1,
      createdAt: r.created_at
    }));
  }
  resolveConflict(conflictId) {
    this.db.prepare("UPDATE conflict_log SET resolved = 1 WHERE id = ?").run(conflictId);
  }
  getSummary() {
    const pending = this.db.prepare("SELECT COUNT(*) AS cnt FROM sync_queue WHERE status = 'PENDING'").get();
    const conflicts = this.db.prepare("SELECT COUNT(*) AS cnt FROM conflict_log WHERE resolved = 0").get();
    const cached = this.db.prepare("SELECT COUNT(*) AS cnt FROM local_records WHERE deleted_at IS NULL").get();
    return {
      pendingCount: Number(pending?.cnt || 0),
      conflictCount: Number(conflicts?.cnt || 0),
      cachedRecordCount: Number(cached?.cnt || 0),
      lastSyncedAt: this.getMeta("last_synced_at")
    };
  }
  close() {
    this.db.close();
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  GaleyrSqliteStore
});
