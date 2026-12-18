import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { db, createPool } from '../db/index.ts';
import {
  branches,
  companySettings,
  documentSettings,
  numberingSettings,
  permissions,
  roles,
} from '../db/schema.ts';
import { ensurePhase1Seeded, STANDARD_PERMISSIONS } from '../db/seed.ts';
import { generateNextNumber } from './numbering.service.ts';

test('PostgreSQL Phase 1 seed populates branches, 7 roles, all standard permissions, singletons, and 7 numbering rows', async () => {
  await ensurePhase1Seeded();

  const branchRows = await db.select().from(branches);
  const roleRows = await db.select().from(roles);
  const permRows = await db.select().from(permissions);
  const companyRows = await db.select().from(companySettings);
  const docRows = await db.select().from(documentSettings);
  const numRows = await db.select().from(numberingSettings);

  assert.ok(branchRows.length >= 1, 'Expected at least 1 branch');
  assert.ok(branchRows.some((b) => b.isMain), 'Expected main branch');
  assert.equal(roleRows.length, 7);
  assert.equal(permRows.length, STANDARD_PERMISSIONS.length);
  assert.equal(companyRows.length, 1);
  assert.ok(docRows.length === 1);
  assert.ok(numRows.length >= 7);
});

test('PostgreSQL row-locked numbering generates 50 unique sequential numbers under parallel concurrency', async () => {
  await ensurePhase1Seeded();

  const [before] = await db
    .select()
    .from(numberingSettings)
    .where(eq(numberingSettings.entity, 'CARGO'))
    .limit(1);
  const startSeq = before.nextNumber;

  const issued = await Promise.all(
    Array.from({ length: 50 }, () =>
      db.transaction(async (tx) => generateNextNumber(tx, 'CARGO'))
    )
  );

  const formattedSet = new Set(issued.map((r) => r.formatted));
  const seqs = issued.map((r) => r.sequence).sort((a, b) => a - b);

  assert.equal(issued.length, 50);
  assert.equal(formattedSet.size, 50, 'All 50 concurrent numbers must be strictly unique');
  assert.equal(seqs[0], startSeq);
  assert.equal(seqs[49], startSeq + 49);

  // Restore sequence counter back to clean initial value after test
  await db
    .update(numberingSettings)
    .set({ nextNumber: startSeq, updatedAt: new Date() })
    .where(eq(numberingSettings.entity, 'CARGO'));
});

test.after(async () => {
  await createPool().end();
});
