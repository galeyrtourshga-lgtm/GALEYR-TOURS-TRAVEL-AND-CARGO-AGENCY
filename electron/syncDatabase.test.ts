import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GaleyrSqliteStore } from './syncDatabase.ts';

describe('GaleyrSqliteStore (real node:sqlite)', () => {
  it('hydrates snapshots, excludes soft-deleted rows, and tracks summary metadata', () => {
    const store = new GaleyrSqliteStore(':memory:');
    try {
      const syncedAt = '2026-12-18T10:30:00.000Z';
      const saved = store.upsertSnapshot(syncedAt, {
        shipment: [
          { id: 101, trackingCode: 'CRG-101', version: 2, updatedAt: '2026-12-18T10:20:00.000Z' },
          {
            id: 102,
            trackingCode: 'CRG-102',
            version: 1,
            updatedAt: '2026-12-18T10:25:00.000Z',
            deletedAt: '2026-12-18T10:26:00.000Z',
          },
        ],
        customer: [{ id: 1, fullName: 'Ahmed Ali', version: 1, updatedAt: '2026-12-18T10:00:00.000Z' }],
      });

      assert.equal(saved, 3);
      const shipments = store.getCachedEntities('shipment');
      assert.equal(shipments.length, 1);
      assert.equal(shipments[0].recordId, 101);
      assert.equal(shipments[0].data.trackingCode, 'CRG-101');

      const summary = store.getSummary();
      assert.equal(summary.cachedRecordCount, 2);
      assert.equal(summary.pendingCount, 0);
      assert.equal(summary.conflictCount, 0);
      assert.equal(summary.lastSyncedAt, syncedAt);
    } finally {
      store.close();
    }
  });

  it('enforces idempotency on offline mutation queue entries', () => {
    const store = new GaleyrSqliteStore(':memory:');
    try {
      const first = store.enqueueMutation({
        clientMutationId: 'mut-offline-0001',
        entityType: 'customer',
        action: 'CREATE',
        payload: { fullName: 'Fatima Hassan' },
      });
      const dup = store.enqueueMutation({
        clientMutationId: 'mut-offline-0001',
        entityType: 'customer',
        action: 'CREATE',
        payload: { fullName: 'Fatima Hassan' },
      });

      assert.equal(first.queued, true);
      assert.equal(dup.queued, false);
      assert.equal(store.getPendingMutations().length, 1);
      assert.equal(store.getSummary().pendingCount, 1);
    } finally {
      store.close();
    }
  });

  it('logs conflicts safely, preserves authoritative server snapshot, and supports resolution', () => {
    const store = new GaleyrSqliteStore(':memory:');
    try {
      store.enqueueMutation({
        clientMutationId: 'mut-conflict-0001',
        entityType: 'shipment',
        action: 'UPDATE',
        recordId: 500,
        baseVersion: 2,
        payload: { status: 'DELIVERED' },
      });

      store.markMutationResult({
        clientMutationId: 'mut-conflict-0001',
        status: 'CONFLICT',
        error: 'Server record is newer (server v3 vs local v2).',
        serverSnapshot: {
          id: 500,
          trackingCode: 'CRG-500',
          status: 'IN_TRANSIT',
          version: 3,
          updatedAt: '2026-12-18T11:00:00.000Z',
        },
      });

      assert.equal(store.getPendingMutations().length, 0);
      const conflicts = store.getConflicts();
      assert.equal(conflicts.length, 1);
      assert.equal(conflicts[0].recordId, 500);
      assert.equal(conflicts[0].serverSnapshot?.status, 'IN_TRANSIT');

      const cached = store.getCachedEntities('shipment');
      assert.equal(cached.length, 1);
      assert.equal(cached[0].version, 3);
      assert.equal(cached[0].data.status, 'IN_TRANSIT');

      store.resolveConflict(conflicts[0].id);
      assert.equal(store.getConflicts().length, 0);
      assert.equal(store.getSummary().conflictCount, 0);
    } finally {
      store.close();
    }
  });
});
