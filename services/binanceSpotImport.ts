import type { CryptoTransaction } from '../types';
import { parseCsv } from './statementCsvService';

const CSV_PREFIX = 'spot-csv:';
const FILE_LIMIT = 2_000_000;
const IMPORT_LIMIT = 10_000;
const csvId = (row: CryptoTransaction) => row.id.startsWith(`${row.sourceId}:${CSV_PREFIX}`);
const quantity = (text: string) => text.trim().toUpperCase().match(/^(\d+(?:\.\d+)?)\s*([A-Z0-9][A-Z0-9._-]*)$/);
const cleanAmount = (amount?: string) => {
  const [whole = '', decimal = ''] = (amount || '').split('.');
  return (whole.replace(/^0+(?=\d)/, '') || '0') + '.' + decimal.replace(/0+$/, '');
};
const fingerprint = (row: CryptoTransaction) => [
  row.time.slice(0, 19), row.inAsset, cleanAmount(row.inAmount), row.outAsset, cleanAmount(row.outAmount),
  Number(row.feeAmount) ? row.feeAsset : '', cleanAmount(row.feeAmount),
].join('|');

// Exports contain order numbers, while the API identifies individual fills.
// Match one API fill to one CSV fill, even when several fills look identical.
export function dedupeSpotImports(items: CryptoTransaction[]) {
  const api = new Map<string, number>();
  for (const row of items) {
    if (row.type !== 'trade' || csvId(row)) continue;
    const key = fingerprint(row);
    api.set(key, (api.get(key) || 0) + 1);
  }
  return items.filter(row => {
    if (!csvId(row)) return true;
    const key = fingerprint(row);
    const matched = api.get(key) ?? 0;
    if (!matched) return true;
    api.set(key, matched - 1);
    return false;
  });
}

export function spotReportOffset(filename: string) {
  const match = filename.match(/\(UTC([+-])(\d{1,2})(?::([0-5]\d))?\)/i);
  if (match) return `${match[1]}${match[2].padStart(2, '0')}:${match[3] || '00'}`;
  return /\(UTC\)/i.test(filename) ? '+00:00' : undefined;
}

export async function readSpotReport(file: File) {
  if (file.size > FILE_LIMIT) throw new Error('Choose a Binance CSV or ZIP smaller than 2 MB.');
  if (!/\.zip$/i.test(file.name)) return [await file.text()];
  const { unzipSync, strFromU8 } = await import('fflate');
  let size = 0;
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: entry => {
      if (!/\.csv$/i.test(entry.name)) return false;
      size += entry.originalSize;
      if (size > FILE_LIMIT) throw new Error('The ZIP contains more than 2 MB of CSV data.');
      return true;
    },
  });
  const files = Object.values(entries);
  if (!files.length) throw new Error('The ZIP does not contain a CSV.');
  return files.map(file => strFromU8(file));
}

export function parseBinanceSpotReport(csvs: string[], sourceId: string, utcOffset: string): CryptoTransaction[] {
  if (!/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(utcOffset)) throw new Error('Enter the report timezone as a UTC offset, such as +08:00.');
  const items: CryptoTransaction[] = [];
  const occurrence = new Map<string, number>();
  for (const csv of csvs) {
    const { headers, rows } = parseCsv(csv, ',', IMPORT_LIMIT);
    const columns = headers.map(header => header.toLowerCase());
    const required = ['order no', 'time', 'pair', 'side', 'executed', 'amount', 'fee'];
    if (required.some(name => !columns.includes(name))) {
      throw new Error('Choose the Binance Spot Trade History CSV. Asset History and Order History use different formats.');
    }
    if (items.length + rows.length > IMPORT_LIMIT) throw new Error('Choose up to 10,000 fills at a time.');
    rows.forEach((cells, index) => {
      const get = (name: string) => cells[columns.indexOf(name)] ?? '';
      const order = get('order no');
      const rawTime = get('time').replace(' ', 'T');
      const parsed = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(rawTime) ? Date.parse(rawTime + utcOffset) : NaN;
      const pair = get('pair').toUpperCase();
      const side = get('side').toUpperCase();
      const base = quantity(get('executed')), quote = quantity(get('amount'));
      const feeText = get('fee'), fee = quantity(feeText);
      if (!/^\d+$/.test(order) || !Number.isFinite(parsed) || !['BUY', 'SELL'].includes(side) ||
          !base || !quote || !Number(base[1]) || !Number(quote[1]) || base[2] + quote[2] !== pair || (feeText && !fee)) {
        throw new Error(`Could not read spot fill on CSV row ${index + 2}. Check the report format and timezone.`);
      }
      const [received, paid] = side === 'BUY' ? [base, quote] : [quote, base];
      const row: CryptoTransaction = {
        id: '', sourceId, type: 'trade', time: new Date(parsed).toISOString(),
        inAmount: received[1], inAsset: received[2], outAmount: paid[1], outAsset: paid[2],
        ...(fee && Number(fee[1]) ? { feeAmount: fee[1], feeAsset: fee[2] } : {}),
        note: `${base[2]}/${quote[2]}`,
      };
      const key = [order, fingerprint(row)].join(':');
      const number = (occurrence.get(key) ?? 0) + 1;
      occurrence.set(key, number);
      row.id = `${sourceId}:${CSV_PREFIX}${key}:${number}`;
      items.push(row);
    });
  }
  return items;
}
