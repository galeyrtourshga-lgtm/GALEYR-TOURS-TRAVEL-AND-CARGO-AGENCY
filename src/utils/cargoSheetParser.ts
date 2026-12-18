import { normalizeExcelDate, normalizePhone, normalizeWeightKg, roundMoney } from './erpLogic.ts';

export interface ParsedBalanceCell {
  amount: number;
  isFree: boolean;
  note: string;
}

export interface ParsedMainCargoRow {
  trackingId: string;
  shipmentDate: string;
  senderName: string;
  originCity: string;
  receiverName: string;
  receiverPhone: string;
  itemDescription: string;
  weightKg: number;
  balanceAmount: number;
  balanceNote: string;
  isFree: boolean;
  dispatched: boolean;
  goodsStatus: 'Package in' | 'OUT';
  destinationCity: string;
  dispatchedAt: string | null;
  callStatus: string;
  cargoCondition: string;
}

export function parseBalanceCell(raw: unknown): ParsedBalanceCell {
  if (raw === null || raw === undefined) {
    return { amount: 0, isFree: false, note: '' };
  }
  const str = String(raw).trim();
  if (!str) {
    return { amount: 0, isFree: false, note: '' };
  }
  if (/^free$/i.test(str)) {
    return { amount: 0, isFree: true, note: 'FREE' };
  }
  if (/^paid$/i.test(str)) {
    return { amount: 0, isFree: false, note: '' };
  }

  const numMatch = str.match(/(\d+(?:\.\d+)?)/);
  const amount = numMatch ? roundMoney(parseFloat(numMatch[1])) : 0;
  const cleanedNote = str
    .replace(/\$?\s*\d+(?:\.\d+)?\s*\$?/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    amount,
    isFree: amount === 0 && /free/i.test(cleanedNote),
    note: cleanedNote,
  };
}

export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

export function parseMainCargoCsv(csvText: string): ParsedMainCargoRow[] {
  const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const rows: ParsedMainCargoRow[] = [];

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const cols = splitCsvLine(rawLine);
    const trackingId = (cols[0] || '').trim().toUpperCase();

    // Skip repeated section headers, date divider lines, and completely blank rows
    if (!trackingId || trackingId === 'TRACKING ID' || !/^[A-Z]{2,6}-\d+/i.test(trackingId)) {
      continue;
    }

    const shipmentDate = normalizeExcelDate(cols[1]) || new Date().toISOString().slice(0, 10);
    const senderName = (cols[2] || '').trim();
    const originCity = (cols[3] || '').trim().toUpperCase();
    const receiverName = (cols[4] || '').trim();
    const receiverPhone = normalizePhone(cols[5] || '');
    const itemDescription = (cols[6] || '').trim();
    const weightKg = normalizeWeightKg(cols[7]) ?? 0;
    const parsedBalance = parseBalanceCell(cols[8]);
    const dispatchRaw = (cols[9] || '').trim().toUpperCase();
    const statusRaw = (cols[10] || '').trim();
    const dispatched = dispatchRaw === 'TRUE' || /^out$/i.test(statusRaw);
    const goodsStatus: 'Package in' | 'OUT' = dispatched ? 'OUT' : 'Package in';
    const destinationCity = (cols[11] || '').trim().toUpperCase();
    const timeRaw = (cols[12] || '').trim();

    let dispatchedAt: string | null = null;
    if (dispatched) {
      if (timeRaw && !Number.isNaN(Date.parse(timeRaw.replace(' ', 'T')))) {
        dispatchedAt = new Date(timeRaw.replace(' ', 'T')).toISOString();
      } else {
        dispatchedAt = new Date().toISOString();
      }
    }

    const callStatus = (cols[14] || '').trim();
    const cargoCondition = (cols[15] || '').trim();

    // Skip pre-allocated empty spreadsheet template rows (e.g. CRG-1009..CRG-1015 with no sender, receiver, item, or balance)
    const hasBusinessContent = Boolean(
      senderName || receiverName || receiverPhone || itemDescription || weightKg > 0 || parsedBalance.amount > 0 || destinationCity || dispatched
    );
    if (!hasBusinessContent) {
      continue;
    }

    rows.push({
      trackingId,
      shipmentDate,
      senderName,
      originCity,
      receiverName,
      receiverPhone,
      itemDescription,
      weightKg,
      balanceAmount: parsedBalance.amount,
      balanceNote: parsedBalance.note,
      isFree: parsedBalance.isFree,
      dispatched,
      goodsStatus,
      destinationCity,
      dispatchedAt,
      callStatus,
      cargoCondition,
    });
  }

  return rows;
}

export function mapOperationalStatusToEnum(
  goodsStatus: string,
  cargoCondition?: string
): 'IN_WAREHOUSE' | 'IN_TRANSIT' | 'ARRIVED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' {
  if (goodsStatus === 'Delivered' || cargoCondition === 'Waa La Wareejiyay') return 'DELIVERED';
  if (goodsStatus === 'Arrived') return 'ARRIVED';
  if (goodsStatus === 'In Transit' || cargoCondition === 'Waddada Ayay Ku Jirtaa') return 'IN_TRANSIT';
  if (goodsStatus === 'OUT' || goodsStatus === 'Ready for Collection') return 'OUT_FOR_DELIVERY';
  return 'IN_WAREHOUSE';
}

export function formatMoneyDisplay(amount: number, isFree: boolean, balanceNote?: string): string {
  if (isFree || (amount <= 0 && balanceNote?.toUpperCase() === 'FREE')) {
    return 'FREE';
  }
  const formatted = `$${roundMoney(amount).toFixed(2)}`;
  const cleanNote = (balanceNote || '').trim();
  if (cleanNote && cleanNote.toUpperCase() !== 'FREE') {
    return `${formatted} (${cleanNote})`;
  }
  return formatted;
}
