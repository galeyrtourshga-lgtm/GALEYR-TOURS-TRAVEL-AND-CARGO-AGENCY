import { asc, eq, sql } from 'drizzle-orm';
import { db, type AppDatabase } from '../db/index.ts';
import { numberingSettings } from '../db/schema.ts';
import { formatAutoNumber } from '../utils/phase1Logic.ts';

export type NumberingEntity =
  | 'CUSTOMER'
  | 'CARGO'
  | 'REGISTRATION'
  | 'INVOICE'
  | 'RECEIPT'
  | 'PAYMENT'
  | 'DELIVERY'
  | 'EXPENSE'
  | 'TICKET'
  | 'TRANSFER'
  | 'QUOTATION'
  | 'MANIFEST';

type DbTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0] | AppDatabase;

/**
 * Generates the next sequential document/record number inside the caller's PostgreSQL
 * transaction using an atomic UPDATE ... RETURNING row lock so concurrent requests
 * never receive duplicate sequence numbers.
 */
export async function generateNextNumber(
  tx: DbTransaction,
  entity: NumberingEntity
): Promise<{ formatted: string; sequence: number; prefix: string }> {
  const updated = await tx
    .update(numberingSettings)
    .set({
      nextNumber: sql`${numberingSettings.nextNumber} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(numberingSettings.entity, entity))
    .returning({
      prefix: numberingSettings.prefix,
      padding: numberingSettings.padding,
      issuedSeq: sql<number>`${numberingSettings.nextNumber} - 1`,
    });

  if (!updated[0]) {
    throw new Error(`Numbering configuration missing for entity ${entity}`);
  }

  const { prefix, padding, issuedSeq } = updated[0];
  return {
    formatted: formatAutoNumber(prefix, issuedSeq, padding),
    sequence: issuedSeq,
    prefix,
  };
}

export async function listNumberingSettings() {
  return db.select().from(numberingSettings).orderBy(asc(numberingSettings.entity));
}

export async function updateNumberingSetting(
  entity: NumberingEntity,
  input: { prefix: string; padding: number; nextNumber: number; resetYearly: boolean }
) {
  const [updated] = await db
    .update(numberingSettings)
    .set({
      prefix: input.prefix,
      padding: input.padding,
      nextNumber: input.nextNumber,
      resetYearly: input.resetYearly,
      updatedAt: new Date(),
    })
    .where(eq(numberingSettings.entity, entity))
    .returning();

  return updated || null;
}
