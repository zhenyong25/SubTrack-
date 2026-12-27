import type { CryptoTransaction } from '../types';
import { parseCsv } from './statementCsvService';

// HTX (Huobi) spot trade export: Orders → Spot & Margin → Details/Order History → Export (the last
// four months), or the full-history sheets HTX sends on request. Its API only reaches back 120
// days, so older trades come from these files.
//
// HTX has changed the export's layout over the years and offers it in English and Chinese, so the
// columns are found by name: time, trading pair, side, price, amount, total and fee. A file whose
// columns can't be matched is refused with the columns it does have, so it can be checked.

const IMPORT_LIMIT = 20_000;
const PREFIX = 'spot-csv:'; // shared with the Binance import: these rows are file imports

const ALIASES: Record<string, string[]> = {
  time: ['time', 'date', 'trade time', 'deal time', 'transaction time', 'filled time', 'order time', 'created time', 'create time', 'time(utc+8)', '成交时间', '时间', '日期', '下单时间', '创建时间'],
  pair: ['pair', 'symbol', 'trading pair', 'market', 'coin pair', '交易对', '币对', '市场'],
  side: ['side', 'direction', 'order side', 'trade type', 'type', 'buy/sell', '方向', '买卖', '买卖方向', '交易方向', '类型'],
  price: ['price', 'deal price', 'filled price', 'avg price', 'average price', 'avg. price', 'executed price', '成交价格', '成交均价', '成交价', '价格'],
  amount: ['amount', 'quantity', 'filled', 'filled amount', 'filled quantity', 'deal amount', 'executed', 'executed amount', 'volume', '成交数量', '成交量', '数量'],
  total: ['total', 'turnover', 'filled total', 'deal total', 'total amount', 'executed value', 'filled value', 'value', '成交金额', '成交额', '金额', '总额'],
  fee: ['fee', 'fees', 'commission', 'transaction fee', 'trading fee', 'fee amount', '手续费'],
  feeAsset: ['fee currency', 'fee coin', 'fee asset', 'fee unit', '手续费币种', '手续费单位'],
  order: ['order id', 'order no', 'order no.', 'order number', 'id', 'trade id', '订单号', '订单id', '成交id'],
};
const REQUIRED = ['time', 'pair', 'side'];
// Quote currencies, longest first, for pairs written without a separator ("btcusdt").
const QUOTES = ['USDT', 'USDC', 'HUSD', 'USDD', 'BUSD', 'TUSD', 'BTC', 'ETH', 'HT', 'TRX', 'EUR', 'USD'];

const normalize = (header: string) => header.replace(/^﻿/, '').trim().toLowerCase().replace(/\s+/g, ' ');
// "0.5 BTC", "1,234.5", "0.001BTC" -> number text and its unit.
function amountOf(text: string): { value?: string; unit?: string } {
  const match = text.replace(/,/g, '').trim().match(/^(-?\d+(?:\.\d+)?(?:e-?\d+)?)\s*([A-Za-z0-9]*)$/i);
  if (!match) return {};
  const value = Number(match[1]);
  return Number.isFinite(value) ? { value: String(Math.abs(value)), unit: match[2] ? match[2].toUpperCase() : undefined } : {};
}
export function splitPair(text: string): [string, string] | undefined {
  const pair = text.trim().toUpperCase();
  const parts = pair.split(/[/_\-:\s]+/).filter(Boolean);
  if (parts.length === 2 && parts.every(part => /^[A-Z0-9]{1,15}$/.test(part))) return [parts[0], parts[1]];
  if (!/^[A-Z0-9]{3,30}$/.test(pair)) return undefined;
  const quote = QUOTES.find(q => pair.endsWith(q) && pair.length > q.length);
  return quote ? [pair.slice(0, -quote.length), quote] : undefined;
}
const sideOf = (text: string) => {
  const value = text.trim().toLowerCase();
  if (/sell|卖/.test(value)) return 'SELL';
  if (/buy|买/.test(value)) return 'BUY';
  return undefined;
};
function timeOf(text: string, offset: string): number {
  const value = text.trim();
  if (/^\d{12,13}$/.test(value)) return Number(value.length === 12 ? Number(value) * 10 : value);
  if (/^\d{10}$/.test(value)) return Number(value) * 1000;
  const match = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  if (!match) return NaN;
  const [, y, mo, d, h, mi, s = '00'] = match;
  return Date.parse(`${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${mi}:${s.padStart(2, '0')}${offset}`);
}

export function parseHtxTradeReport(csvs: string[], sourceId: string, utcOffset: string): CryptoTransaction[] {
  if (!/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(utcOffset)) throw new Error('Enter the report timezone as a UTC offset, such as +08:00.');
  const items: CryptoTransaction[] = [];
  const occurrence = new Map<string, number>();
  for (const csv of csvs) {
    const text = csv.replace(/^﻿/, '');
    // Some exports use semicolons or tabs.
    const first = text.split(/\r?\n/, 1)[0] || '';
    const delimiter = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
    const { headers, rows } = parseCsv(text, delimiter, IMPORT_LIMIT);
    const columns = headers.map(normalize);
    const find = (key: string) => {
      const exact = ALIASES[key].map(alias => columns.indexOf(alias)).find(i => i >= 0);
      if (exact !== undefined) return exact;
      // "Price(USDT)", "Amount (BTC)", "Time(UTC+8)": match the name before the bracket.
      return columns.findIndex(column => ALIASES[key].includes(column.replace(/\s*[(（[].*$/, '').trim()));
    };
    const at = Object.fromEntries(Object.keys(ALIASES).map(key => [key, find(key)])) as Record<string, number>;
    const missing = REQUIRED.filter(key => at[key] < 0);
    if (at.amount < 0 && at.total < 0) missing.push('amount or total');
    if (missing.length) {
      throw new Error(`This doesn't look like an HTX spot trade export: no ${missing.join(', ')} column. Columns found: ${headers.slice(0, 15).join(', ') || 'none'}.`);
    }
    // A time column named with its zone, e.g. "Time(UTC+8)", overrides the offset entered.
    const zone = headers[at.time].match(/UTC\s*([+-])\s*(\d{1,2})(?::(\d{2}))?/i);
    const offset = zone ? `${zone[1]}${zone[2].padStart(2, '0')}:${zone[3] || '00'}` : utcOffset;
    if (items.length + rows.length > IMPORT_LIMIT) throw new Error(`Choose up to ${IMPORT_LIMIT.toLocaleString()} trades at a time.`);
    rows.forEach((cells, index) => {
      const get = (key: string) => (at[key] >= 0 ? cells[at[key]] ?? '' : '');
      const line = index + 2;
      const side = sideOf(get('side'));
      const pair = splitPair(get('pair'));
      const time = timeOf(get('time'), offset);
      if (!side && !get('pair').trim()) return; // a blank or summary row
      if (!side || !pair || !Number.isFinite(time)) throw new Error(`Could not read the trade on row ${line} (time, pair or side). Check the file and its timezone.`);
      const [base, quote] = pair;
      const price = Number(amountOf(get('price')).value);
      let amount = Number(amountOf(get('amount')).value);
      let total = Number(amountOf(get('total')).value);
      if (!(total > 0) && amount > 0 && price > 0) total = amount * price;
      if (!(amount > 0) && total > 0 && price > 0) amount = total / price;
      if (!(amount > 0) || !(total > 0)) {
        // Order-history exports also list orders that never filled: nothing changed hands.
        if (amount === 0 || total === 0) return;
        throw new Error(`Could not read the amounts on row ${line}.`);
      }
      const fee = amountOf(get('fee'));
      // HTX charges a buy's fee in the coin bought and a sell's in the quote coin.
      const feeAsset = (get('feeAsset').trim().toUpperCase() || fee.unit || (side === 'BUY' ? base : quote)).replace(/[^A-Z0-9]/g, '');
      const fixed = (n: number) => String(Number(n.toPrecision(12)));
      const [inAsset, inAmount, outAsset, outAmount] = side === 'BUY' ? [base, fixed(amount), quote, fixed(total)] : [quote, fixed(total), base, fixed(amount)];
      const row: CryptoTransaction = {
        id: '', sourceId, type: 'trade', time: new Date(time).toISOString(),
        inAsset, inAmount, outAsset, outAmount,
        ...(fee.value && Number(fee.value) ? { feeAmount: fee.value, feeAsset } : {}),
        note: `${base}/${quote}`,
      };
      const key = [get('order').trim() || 'row', row.time.slice(0, 19), inAsset, inAmount, outAsset, outAmount].join('|');
      const number = (occurrence.get(key) ?? 0) + 1;
      occurrence.set(key, number);
      row.id = `${sourceId}:${PREFIX}htx:${key}:${number}`;
      items.push(row);
    });
  }
  return items;
}
