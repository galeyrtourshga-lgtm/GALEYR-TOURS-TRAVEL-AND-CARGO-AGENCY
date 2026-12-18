import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatMoneyDisplay,
  mapOperationalStatusToEnum,
  parseBalanceCell,
  parseMainCargoCsv,
} from './cargoSheetParser.ts';

test('parseBalanceCell handles FREE, $15.00, 10$ GAAS, 29.5$ GAAS, and GAAS 15$', () => {
  assert.deepEqual(parseBalanceCell('FREE'), { amount: 0, isFree: true, note: 'FREE' });
  assert.deepEqual(parseBalanceCell('$15.00'), { amount: 15, isFree: false, note: '' });
  assert.deepEqual(parseBalanceCell('10$ GAAS'), { amount: 10, isFree: false, note: 'GAAS' });
  assert.deepEqual(parseBalanceCell('29.5$ GAAS '), { amount: 29.5, isFree: false, note: 'GAAS' });
  assert.deepEqual(parseBalanceCell('GAAS 15$'), { amount: 15, isFree: false, note: 'GAAS' });
  assert.deepEqual(parseBalanceCell(''), { amount: 0, isFree: false, note: '' });
});

test('parseMainCargoCsv parses real uploaded Galeyr CSV skipping blank template & divider rows', () => {
  const csvPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/1_Galeyr_Cargo_Management_System_Upgraded_5_22a5de16'
  );
  const csvText = fs.readFileSync(csvPath, 'utf8');
  const parsed = parseMainCargoCsv(csvText);

  assert.ok(parsed.length >= 80, `Expected >= 80 populated cargo rows, got ${parsed.length}`);

  const crg1001 = parsed.find((r) => r.trackingId === 'CRG-1001');
  assert.ok(crg1001);
  assert.equal(crg1001.senderName, 'KOBOC CARGO');
  assert.equal(crg1001.originCity, 'NAIROBI');
  assert.equal(crg1001.weightKg, 14.5);
  assert.equal(crg1001.balanceAmount, 15);
  assert.equal(crg1001.dispatched, true);
  assert.equal(crg1001.goodsStatus, 'OUT');
  assert.equal(crg1001.destinationCity, 'MOGADISHU');

  const crg1027 = parsed.find((r) => r.trackingId === 'CRG-1027');
  assert.ok(crg1027);
  assert.equal(crg1027.weightKg, 5.6);
  assert.equal(crg1027.balanceAmount, 15);
  assert.equal(crg1027.balanceNote, 'GAAS');
  assert.equal(crg1027.receiverPhone, '634525487');

  // Template empty rows like CRG-1009..CRG-1015 should not clutter the live database
  assert.equal(parsed.find((r) => r.trackingId === 'CRG-1009'), undefined);
});

test('mapOperationalStatusToEnum and formatMoneyDisplay map statuses and balances accurately', () => {
  assert.equal(mapOperationalStatusToEnum('Package in', ''), 'IN_WAREHOUSE');
  assert.equal(mapOperationalStatusToEnum('OUT', ''), 'OUT_FOR_DELIVERY');
  assert.equal(mapOperationalStatusToEnum('OUT', 'Waa La Wareejiyay'), 'DELIVERED');
  assert.equal(formatMoneyDisplay(0, true, 'FREE'), 'FREE');
  assert.equal(formatMoneyDisplay(29.5, false, 'GAAS'), '$29.50 (GAAS)');
});
