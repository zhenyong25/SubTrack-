// Reads a moomoo securities statement (daily or monthly, Singapore or Malaysia layout) from the
// positioned text pdf.js gives us. Nothing leaves the browser. The parser works on cells (a piece
// of text with its page and x/y position) because the statements are tables: columns are found by
// their header's x position, and multi-line names are matched to the nearest data row.
//
// What it keeps is the money: balances, cash movements, trades and their fees, daily stock
// borrowing fees and ending positions. It never keeps the holder's name or address, and keeps
// only the last 4 digits of the account number.

export interface Cell { page: number; x: number; y: number; s: string }
interface Row { page: number; y: number; cells: Cell[] }

export type FeeKey = 'commission' | 'platform' | 'settlement' | 'sec' | 'cat' | 'consumptionTax' | 'stampDuty' | 'taf' | 'gst' | 'other';
export const FEE_LABELS: Record<FeeKey, string> = {
  commission: 'Commission', platform: 'Platform fees', settlement: 'Settlement fees', sec: 'SEC fees', cat: 'Consolidated audit trail fees',
  consumptionTax: 'Consumption tax', stampDuty: 'Stamp duty', taf: 'Trading activity fee', gst: 'GST', other: 'Other fees',
};
export interface FeeLine {
  side: 'Buy' | 'Sell';
  currency: string;
  totalFee: number;
  transactions: number;
  orders: number;
  amount: number; // traded amount
  netAmount: number;
  fees: Partial<Record<FeeKey, number>>;
}
// realizedPnl: the broker's own figure for a closing trade (Tiger prints it, FIFO, after fees).
export interface Trade { side: 'Buy' | 'Sell'; effect: 'Open' | 'Close' | null; symbol: string; name: string; exchange: string; currency: string; date: string; time: string; price: number; quantity: number; amount: number; fee: number | null; realizedPnl?: number }
export interface CashEntry { date: string | null; type: string; amount: number; comment: string }
export interface CashBlock { currency: string; starting: number; ending: number; settled: number | null; unsettled: number | null; entries: CashEntry[]; total: number | null }
export interface BorrowDay { date: string; symbol: string; name: string; currency: string; quantity: number; price: number; amount: number; rate: number; fee: number; monthToDate: number }
export interface Position { symbol: string; name: string; exchange: string; currency: string; quantity: number; close: number; marketValue: number; fxRate: number; baseValue: number; costPrice?: number; unrealizedPnl?: number }
// Shares moved in or out of the account (not bought or sold): their value counts like a deposit.
export interface InKindTransfer { date: string; symbol: string; quantity: number; value: number; currency: string }
// A split, spin-off, merger or rename, as the broker lists it.
export interface CorporateAction { symbol: string; date: string; description: string; quantity: number | null; amount: number | null; currency: string }
export type Broker = 'moomoo' | 'tiger' | 'webull';
export const BROKER_NAMES: Record<Broker, string> = { moomoo: 'moomoo', tiger: 'Tiger', webull: 'Webull' };
export interface NavSnapshot { date: string; total: number; byCurrency: Record<string, { amount: number; rate: number | null }> }
export interface SummaryLine { label: string; byCurrency: Record<string, number> }

export interface BrokerStatement {
  id: string;
  broker: Broker;
  // 'period': a custom range, e.g. a yearly Tiger statement.
  kind: 'daily' | 'monthly' | 'period';
  accountName: string; // e.g. "Margin Account (6681)"
  accountLast4: string;
  accountType: string;
  baseCurrency: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  nav: number;
  assetsInTransit: number;
  portfolioValue: number;
  cashBalance: number;
  navStart: NavSnapshot | null;
  navEnd: NavSnapshot | null;
  cashSummary: SummaryLine[]; // "+ Changes in Cash" by type and currency
  positionChanges: Array<SummaryLine & { symbol: string }>;
  trades: Trade[];
  feeLines: FeeLine[]; // by side and currency, from the statement's own totals
  cash: CashBlock[];
  borrowing: BorrowDay[];
  positions: Position[];
  inKind?: InKindTransfer[];
  corporateActions?: CorporateAction[];
  // Every name the broker gives each symbol (a renamed or merged company can have several).
  instruments?: Record<string, string[]>;
  // Tiger prints holdings only at the end; when the account started with shares, their values
  // come from the previous statement (see positionChangesOf).
  startStockValue?: number;
  fileName: string;
  importedAt: string;
}

const NUM = /^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?%?$/;
export const num = (text: string): number | null => {
  const t = text.replace(/\s/g, '');
  return NUM.test(t) ? Number.parseFloat(t.replace(/[,%]/g, '')) : null;
};
const isNum = (cell: Cell) => num(cell.s) !== null;
const isTicker = (cell: Cell) => /^\d{4,6}$/.test(cell.s); // Hong Kong codes such as 09992
const DATE = /^(\d{4})\/(\d{2})\/(\d{2})$/;
const isoDate = (text: string) => { const m = text.trim().match(/^(\d{4})\/?(\d{2})\/?(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : ''; };
const CCY = /^[A-Z]{3}$/;
const HEADINGS = new Set(['Account Information', 'Changes in Net Asset Value', 'Changes in Position Value', 'Trades - Securities', 'Changes in Cash', 'Securities Borrowing Overview', 'Ending Positions', 'Important Notice']);

// pdf.js text items -> cells. Some generators emit a word as several items; join items on one line
// that touch (a gap under 3 points) so "Platform Fees:" and "0.99" become one cell.
export function itemsToCells(page: number, items: Array<{ str: string; x: number; y: number; width: number }>): Cell[] {
  const lines: Array<{ y: number; items: typeof items }> = [];
  for (const item of items) {
    if (!item.str.trim()) continue;
    const line = lines.find(l => Math.abs(l.y - item.y) <= 2.5);
    // Older statements draw bold text twice, a fraction of a point apart: keep one copy.
    if (line?.items.some(other => other.str === item.str && Math.abs(other.x - item.x) < 2 && Math.abs(other.y - item.y) < 2)) continue;
    if (line) line.items.push(item); else lines.push({ y: item.y, items: [item] });
  }
  const cells: Cell[] = [];
  for (const line of lines) {
    let current: (Cell & { end: number }) | null = null;
    for (const item of line.items.sort((a, b) => a.x - b.x)) {
      if (current && item.x - current.end < 3) { current.s += item.str; current.end = item.x + item.width; continue; }
      if (current) cells.push({ page, x: current.x, y: current.y, s: current.s.trim() });
      current = { page, x: item.x, y: line.y, s: item.str, end: item.x + item.width };
    }
    if (current) cells.push({ page, x: current.x, y: current.y, s: current.s.trim() });
  }
  return cells;
}

export function toRows(cells: Cell[]): Row[] {
  const rows: Row[] = [];
  const pages = [...new Set(cells.map(cell => cell.page))].sort((a, b) => a - b);
  for (const page of pages) {
    const pageRows: Row[] = [];
    for (const cell of cells.filter(c => c.page === page && c.s.trim())) {
      let row = pageRows.find(r => Math.abs(r.y - cell.y) <= 2.5);
      if (!row) pageRows.push(row = { page, y: cell.y, cells: [] });
      row.cells.push({ ...cell, s: cell.s.trim() });
    }
    pageRows.forEach(row => row.cells.sort((a, b) => a.x - b.x));
    rows.push(...pageRows.sort((a, b) => b.y - a.y));
  }
  return rows;
}

// "Platform Fees:0.99" -> [key, value]. A value the PDF wrapped onto the next line ("Net
// Transaction Amount:-" then "206.10" below it) is picked up from the cell under the label.
function keyValues(block: Row[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  block.forEach((row, index) => row.cells.forEach(cell => {
    const m = cell.s.match(/^([A-Za-z][A-Za-z .()/&-]*?)\s*:\s*(.*)$/);
    if (!m) return;
    let value = m[2].trim();
    if (value === '' || value === '-') {
      const below = block.slice(index + 1, index + 3).flatMap(r => r.cells).find(c => Math.abs(c.x - cell.x) < 8 && isNum(c));
      if (below) value = (value === '-' ? '-' : '') + below.s;
    }
    pairs.push([m[1].trim(), value]);
  }));
  return pairs;
}

function feeLine(pairs: Array<[string, string]>, side: FeeLine['side'], currency: string): FeeLine {
  const line: FeeLine = { side, currency, totalFee: 0, transactions: 0, orders: 0, amount: 0, netAmount: 0, fees: {} };
  for (const [key, raw] of pairs) {
    const value = num(raw);
    if (value === null) continue;
    const k = key.toLowerCase();
    if (k === 'subtotal' || k === 'total of transaction fee') line.totalFee = value;
    else if (k === 'number of transactions') line.transactions = value;
    else if (k === 'number of orders') line.orders = value;
    else if (k === 'transaction amount' || k === 'transactions amount') line.amount = value;
    else if (k === 'net transaction amount' || k === 'net transactions amount') line.netAmount = value;
    else {
      const fee: FeeKey = k.startsWith('commission') ? 'commission' : k.startsWith('platform fee') ? 'platform' : k.startsWith('settlement fee') ? 'settlement'
        : k.startsWith('sec fee') ? 'sec' : k.startsWith('consolidated audit trail') ? 'cat' : k.startsWith('consumption tax') ? 'consumptionTax'
        : k.startsWith('stamp duty') ? 'stampDuty' : k.startsWith('trading activity fee') ? 'taf' : k === 'gst' ? 'gst' : 'other';
      line.fees[fee] = (line.fees[fee] || 0) + value;
    }
  }
  if (!line.orders && line.transactions) line.orders = 1;
  return line;
}

const sectionOf = (rows: Row[]) => {
  const sections = new Map<string, Row[]>();
  let current = 'Header';
  for (const row of rows) {
    const first = row.cells[0]?.s || '';
    if (row.cells.length === 1 && HEADINGS.has(first)) { current = first; if (!sections.has(current)) sections.set(current, []); continue; }
    if (!sections.has(current)) sections.set(current, []);
    sections.get(current)!.push(row);
  }
  return sections;
};

// The symbol column holds a name (one or more lines) and, last, the ticker. Give each such cell to
// the nearest data row on its page.
function symbolsFor(dataRows: Row[], candidates: Cell[]) {
  const byRow = new Map<Row, Cell[]>(dataRows.map(row => [row, []]));
  for (const cell of candidates) {
    let best: Row | null = null;
    for (const row of dataRows) if (row.page === cell.page && Math.abs(row.y - cell.y) <= 30 && (!best || Math.abs(row.y - cell.y) < Math.abs(best.y - cell.y))) best = row;
    if (best) byRow.get(best)!.push(cell);
  }
  return (row: Row) => {
    const cells = (byRow.get(row) || []).sort((a, b) => b.y - a.y || a.x - b.x);
    const tickerIndex = cells.map(c => /^[A-Z0-9][A-Z0-9.]{0,9}$/.test(c.s)).lastIndexOf(true);
    const symbol = tickerIndex >= 0 ? cells[tickerIndex].s : '';
    return { symbol, name: cells.filter((_, i) => i !== tickerIndex).map(c => c.s).join(' ') || symbol };
  };
}

const TRADE = /^(Buy|Sell)(?: to (Open|Close))?$/;

export function parseBrokerStatement(cells: Cell[], fileName = ''): BrokerStatement {
  // Drop the repeated page title and footer.
  const all = toRows(cells);
  const titleRows = new Map<number, number>();
  all.forEach(row => { if (row.cells.some(c => /Statement of .+ - Securities/.test(c.s)) && !titleRows.has(row.page)) titleRows.set(row.page, row.y); });
  const title = all.find(row => row.cells.some(c => /Statement of .+ - Securities/.test(c.s)));
  const titleText = title?.cells.find(c => /Statement of/.test(c.s))?.s || '';
  const titleMatch = titleText.match(/^(Daily|Monthly) Statement of (.+?) - Securities/);
  if (!titleMatch || !all.some(row => row.cells.some(c => /moomoo/i.test(c.s)) || row.cells.some(c => /Net Asset Value/.test(c.s)))) {
    throw new Error('This does not look like a moomoo securities statement.');
  }
  const periodRow = title ? all[all.indexOf(title) + 1] : undefined;
  const rows = all.filter(row => {
    const top = titleRows.get(row.page);
    if (top !== undefined && row.y >= top - 10) return false;
    const first = row.cells[0]?.s || '';
    return !/^(Preparation Date|Client Name)/.test(first);
  });
  const sections = sectionOf(rows);
  const header = sections.get('Account Information') || [];
  const nextCell = (label: string) => { for (const row of header) { const i = row.cells.findIndex(c => c.s === label); if (i >= 0) return row.cells[i + 1]?.s || ''; } return ''; };
  const accountNumber = nextCell('Account Number').replace(/\D/g, '');
  const accountType = nextCell('Account Type');
  const kv = new Map(keyValues(header));
  const baseCurrency = (kv.get('Base Currency') || '').trim();
  const nav = num(kv.get('Net Asset Value') || '') ?? 0;
  const labelRow = header.find(row => row.cells.some(c => c.s === 'Portfolio Value'));
  const valueRow = header.find(row => row.cells.some(c => c.s.startsWith('Base Currency')));
  const valueUnder = (label: string) => { const at = labelRow?.cells.find(c => c.s === label); const v = at && valueRow?.cells.filter(isNum).sort((a, b) => Math.abs(a.x - at.x) - Math.abs(b.x - at.x))[0]; return v ? num(v.s)! : 0; };

  // Net asset value at the start and end, per currency.
  const navRows = sections.get('Changes in Net Asset Value') || [];
  const snapshot = (which: 'Starting' | 'Ending'): NavSnapshot | null => {
    const start = navRows.findIndex(row => new RegExp(`^${which} Net Asset Value \\d{8}$`).test(row.cells[0]?.s || ''));
    if (start < 0) return null;
    const date = isoDate(navRows[start].cells[0].s.slice(-8));
    const after = navRows.slice(start + 1, start + 8);
    const ccyRow = after.find(row => row.cells.length && row.cells.every(c => CCY.test(c.s)));
    const currencies = ccyRow?.cells.map(c => c.s) || [];
    const amountRow = after.find(row => row !== ccyRow && row.cells.length === currencies.length && row.cells.every(isNum));
    const totalRow = after.find(row => row.cells.length === 1 && isNum(row.cells[0]));
    const rateRow = after.find(row => row.cells.some(c => /exchange rate/.test(c.s)));
    const byCurrency: NavSnapshot['byCurrency'] = {};
    currencies.forEach((currency, i) => { byCurrency[currency] = { amount: num(amountRow?.cells[i]?.s || '') ?? 0, rate: num((rateRow?.cells[i]?.s || '').split(':').pop() || '') }; });
    return { date, total: num(totalRow?.cells[0].s || '') ?? 0, byCurrency };
  };
  const navStart = snapshot('Starting');
  const navEnd = snapshot('Ending');

  // "+ Changes in ..." summary tables.
  // A long name wraps: its lines sit just above and below the row of numbers.
  const summaries = new Map<string, SummaryLine[]>();
  const tables: Array<{ name: string; header: Cell[]; rows: Row[] }> = [];
  for (const row of navRows) {
    const first = row.cells[0]?.s || '';
    if (first.startsWith('+ ')) { tables.push({ name: first.slice(2), header: row.cells.slice(1), rows: [] }); continue; }
    tables.at(-1)?.rows.push(row);
  }
  for (const { name, header: ccyCells, rows: tableRows } of tables) {
    const labelLimit = Math.min(...ccyCells.map(c => c.x)) - 20;
    const labelOf = (row: Row) => row.cells.filter(c => c.x < labelLimit).map(c => c.s).join(' ');
    const valuesOf = (row: Row) => row.cells.filter(c => c.x >= labelLimit && isNum(c));
    const used = new Set<Row>();
    const lines: SummaryLine[] = [];
    const lineOf = new Map<Row, SummaryLine>();
    for (const row of tableRows) {
      const values = valuesOf(row);
      if (!values.length) continue;
      let label = labelOf(row);
      if (!label) {
        const around = tableRows.filter(r => r !== row && r.page === row.page && Math.abs(r.y - row.y) <= 10 && !valuesOf(r).length && labelOf(r));
        around.forEach(r => used.add(r));
        label = around.sort((a, b) => b.y - a.y).map(labelOf).join(' ');
      }
      used.add(row);
      if (/^Total/.test(label)) continue;
      const byCurrency: Record<string, number> = {};
      for (const cell of values) {
        const currency = [...ccyCells].sort((a, b) => Math.abs(a.x - cell.x) - Math.abs(b.x - cell.x))[0]?.s;
        const v = num(cell.s);
        if (currency && v) byCurrency[currency] = v;
      }
      lines.push({ label, byCurrency });
      lineOf.set(row, lines.at(-1)!);
    }
    // A wrapped line that is not beside a row of numbers continues the line above it.
    let last: SummaryLine | undefined;
    for (const row of tableRows) {
      const line = lineOf.get(row);
      if (line) { last = line; continue; }
      if (!used.has(row) && last && labelOf(row)) last.label += ` ${labelOf(row)}`;
    }
    summaries.set(name, lines);
  }
  const positionChanges = (summaries.get('Changes in Position Value') || []).map(line => ({ ...line, symbol: line.label.split(' ')[0], label: line.label.split(' ').slice(1).join(' ') || line.label }));

  // Trades, their fees and the fee totals.
  // Some rows print the direction a few points above its numbers: put them back on one row.
  const tradeRows = [...(sections.get('Trades - Securities') || [])];
  for (let i = 0; i < tradeRows.length - 1; i++) {
    const row = tradeRows[i], next = tradeRows[i + 1];
    if (TRADE.test(row.cells[0]?.s || '') && row.cells.filter(isNum).length < 3 && next.page === row.page && row.y - next.y <= 6
      && next.cells.filter(isNum).length >= 3 && !TRADE.test(next.cells[0]?.s || '')) {
      tradeRows[i] = { ...row, cells: [...row.cells, ...next.cells].sort((a, b) => a.x - b.x) };
      tradeRows.splice(i + 1, 1);
    }
  }
  const columns: Record<string, number> = {};
  tradeRows.forEach(row => { if (row.cells[0]?.s === 'Direction') row.cells.forEach(c => { columns[c.s] = c.x; }); });
  const symbolX = columns.Symbol ?? 120, exchangeX = columns.Exchange ?? columns['Exchange/Market'] ?? 200, dateX = columns['Date/Time'] ?? 420, currencyX = columns.Currency ?? 330;
  const dataRows = tradeRows.filter(row => TRADE.test(row.cells[0]?.s || '') && row.cells.filter(isNum).length >= 3);
  const candidates = tradeRows.filter(row => row.cells[0]?.s !== 'Direction')
    .flatMap(row => row.cells).filter(c => c.x >= symbolX - 8 && c.x < Math.min(exchangeX, dateX) - 8 && !c.s.includes(':') && (!isNum(c) || isTicker(c)));
  const symbolOf = symbolsFor(dataRows, candidates);
  const dateCells = tradeRows.flatMap(row => row.cells).filter(c => Math.abs(c.x - dateX) < 12 && (DATE.test(c.s) || /^\d{2}:\d{2}:\d{2}$/.test(c.s)));
  const trades: Trade[] = dataRows.map(row => {
    const [side, effect] = (row.cells[0].s.match(TRADE) || []).slice(1) as ['Buy' | 'Sell', 'Open' | 'Close' | undefined];
    const numbers = row.cells.filter(isNum);
    const near = dateCells.filter(c => c.page === row.page && Math.abs(c.y - row.y) <= 12);
    const { symbol, name } = symbolOf(row);
    return {
      side, effect: effect || null, symbol, name,
      exchange: row.cells.find(c => Math.abs(c.x - exchangeX) < 15 && !isNum(c))?.s || '',
      currency: row.cells.find(c => Math.abs(c.x - currencyX) < 20 && CCY.test(c.s))?.s || row.cells.find(c => CCY.test(c.s))?.s || baseCurrency,
      date: isoDate(near.find(c => DATE.test(c.s))?.s || ''), time: near.find(c => c.s.includes(':'))?.s || '',
      price: num(numbers.at(-3)!.s)!, quantity: num(numbers.at(-2)!.s)!, amount: num(numbers.at(-1)!.s)!, fee: null,
    };
  });
  // Each order's "Subtotal" block follows its trade rows; it carries that order's fees.
  let pending: Trade[] = [];
  let tradeIndex = 0;
  const isBlockStart = (row: Row) => row.cells.some(c => c.s.startsWith('Subtotal:') || c.s.startsWith('Total of Transaction Fee:'));
  const blockFrom = (index: number) => {
    const block = [tradeRows[index]];
    for (let j = index + 1; j < tradeRows.length; j++) {
      const row = tradeRows[j]; const prev = block.at(-1)!;
      if (row.page !== prev.page || prev.y - row.y > 14 || isBlockStart(row) || dataRows.includes(row)) break;
      block.push(row);
    }
    return block;
  };
  const sideBadges = tradeRows.flatMap(row => row.cells).filter(c => c.x < 100 && /^(Buy|Sell)$/.test(c.s));
  const feeLines: FeeLine[] = [];
  let totalsCurrency = '';
  tradeRows.forEach((row, index) => {
    if (dataRows.includes(row)) { pending.push(trades[tradeIndex++]); return; }
    if (row.cells.length === 1 && /^[A-Z]{3} Total$/.test(row.cells[0].s)) totalsCurrency = row.cells[0].s.slice(0, 3);
    const subtotal = row.cells.find(c => c.s.startsWith('Subtotal:'));
    const total = row.cells.find(c => c.s.startsWith('Total of Transaction Fee:'));
    if (!subtotal && !total) return;
    const block = blockFrom(index);
    const equivalent = block.some(r => r.cells.some(c => /Equivalent$/.test(c.s)));
    if (subtotal && !equivalent && pending.length) {
      const fee = num(subtotal.s.split(':')[1]) ?? 0;
      const amount = pending.reduce((sum, t) => sum + t.amount, 0) || 1;
      pending.forEach(t => { t.fee = fee * t.amount / amount; });
      pending = [];
    }
    if (total && !equivalent) {
      const badge = sideBadges.filter(c => c.page === row.page).sort((a, b) => Math.abs(a.y - row.y) - Math.abs(b.y - row.y))[0];
      const currency = block.flatMap(r => r.cells).find(c => c.x < 120 && CCY.test(c.s))?.s || totalsCurrency || trades[0]?.currency || baseCurrency;
      feeLines.push(feeLine(keyValues(block), (badge?.s as FeeLine['side']) || 'Buy', currency));
    }
  });
  // Statements without a totals block: add up the orders instead.
  if (!feeLines.length && trades.length) {
    const groups = new Map<string, FeeLine>();
    tradeRows.forEach((row, index) => {
      if (!row.cells.some(c => c.s.startsWith('Subtotal:'))) return;
      const block = blockFrom(index);
      if (block.some(r => r.cells.some(c => /Equivalent$/.test(c.s)))) return;
      const before = trades.filter((_, i) => tradeRows.indexOf(dataRows[i]) < index).at(-1);
      if (!before) return;
      const line = feeLine(keyValues(block), before.side, before.currency);
      const key = `${line.side}:${line.currency}`;
      const sum = groups.get(key);
      if (!sum) { groups.set(key, line); return; }
      sum.totalFee += line.totalFee; sum.transactions += line.transactions; sum.orders += line.orders; sum.amount += line.amount; sum.netAmount += line.netAmount;
      (Object.keys(line.fees) as FeeKey[]).forEach(k => { sum.fees[k] = (sum.fees[k] || 0) + line.fees[k]!; });
    });
    feeLines.push(...groups.values());
  }

  // Changes in cash, per currency.
  const cash: CashBlock[] = [];
  let block: (CashBlock & { cols: Record<string, number>; rows: Array<{ row: Row; entry?: CashEntry }> }) | null = null;
  const finishBlock = () => {
    if (!block) return;
    // Comment lines sit above and below their entry's row: give each to the nearest entry.
    const entries = block.rows.filter(r => r.entry);
    block.rows.filter(r => !r.entry).forEach(({ row }) => {
      const comment = row.cells.filter(c => c.x >= block!.cols.Comment - 15).map(c => c.s).join(' ');
      if (!comment) return;
      const nearest = entries.filter(e => e.row.page === row.page).sort((a, b) => Math.abs(a.row.y - row.y) - Math.abs(b.row.y - row.y))[0];
      if (nearest && Math.abs(nearest.row.y - row.y) < 20) (nearest as any).extra = [...((nearest as any).extra || []), { y: row.y, s: comment }];
    });
    entries.forEach(e => {
      const parts = [...((e as any).extra || []), ...(e.entry!.comment ? [{ y: e.row.y, s: e.entry!.comment }] : [])].sort((a, b) => b.y - a.y);
      e.entry!.comment = parts.map(p => p.s).join(' ').replace(/\s+/g, ' ').trim();
    });
    const { cols: _c, rows: _r, ...clean } = block;
    cash.push(clean);
    block = null;
  };
  for (const row of sections.get('Changes in Cash') || []) {
    const first = row.cells[0]?.s || '';
    if (CCY.test(first) && row.cells.some(c => c.s === 'Date/Time')) {
      finishBlock();
      const cols: Record<string, number> = {};
      row.cells.forEach(c => { cols[c.s] = c.x; });
      block = { currency: first, starting: 0, ending: 0, settled: null, unsettled: null, entries: [], total: null, cols, rows: [] };
      continue;
    }
    if (!block) continue;
    const left = row.cells.filter(c => c.x < block!.cols['Date/Time'] - 20);
    const label = left.find(c => !isNum(c))?.s, value = num(left.find(isNum)?.s || '');
    if (label && value !== null) {
      if (label === 'Starting Cash') block.starting = value;
      else if (label === 'Ending Cash') block.ending = value;
      else if (label === 'Ending Settled Cash') block.settled = value;
      else if (label === 'Ending Unsettled Cash') block.unsettled = value;
    }
    const type = row.cells.find(c => Math.abs(c.x - block!.cols.Type) < 15 && !isNum(c))?.s;
    const amount = row.cells.find(c => Math.abs(c.x - block!.cols.Amount) < 40 && isNum(c));
    if (type && amount) {
      if (/ Total$/.test(type)) { block.total = num(amount.s); block.rows.push({ row }); continue; }
      const date = row.cells.find(c => Math.abs(c.x - block!.cols['Date/Time']) < 15)?.s || '';
      const entry: CashEntry = { date: /^\d{4}\//.test(date) ? `${isoDate(date)}${date.length > 10 ? ` ${date.slice(11)}` : ''}` : null, type, amount: num(amount.s)!, comment: row.cells.filter(c => c.x >= block!.cols.Comment - 15).map(c => c.s).join(' ') };
      block.entries.push(entry);
      block.rows.push({ row, entry });
    } else block.rows.push({ row });
  }
  finishBlock();

  // Daily stock borrowing fees.
  const borrowRows = sections.get('Securities Borrowing Overview') || [];
  const borrowCols: Record<string, number> = {};
  borrowRows.forEach(row => { if (row.cells[0]?.s === 'Date') row.cells.forEach(c => { borrowCols[c.s] = c.x; }); });
  const borrowSymbolX = borrowCols.Symbol ?? 125;
  const symbolCells = borrowRows.flatMap(row => row.cells).filter(c => Math.abs(c.x - borrowSymbolX) < 12 && /^[A-Z0-9.]+\(/.test(c.s));
  const nameCells = borrowRows.flatMap(row => row.cells).filter(c => Math.abs(c.x - borrowSymbolX) < 12 && c.s !== 'Symbol');
  const borrowing: BorrowDay[] = borrowRows.filter(row => DATE.test(row.cells[0]?.s || '')).flatMap(row => {
    const numbers = row.cells.filter(c => isNum(c) && c.x > (borrowCols.Currency ?? 270));
    if (numbers.length < 6) return [];
    const own = symbolCells.filter(c => c.page === row.page && c.y >= row.y - 2 && c.y <= row.y + 12).sort((a, b) => Math.abs(a.y - row.y) - Math.abs(b.y - row.y))[0];
    const symbolText = own?.s || '';
    const rest = nameCells.filter(c => c.page === row.page && c !== own && c.y < (own?.y ?? row.y) && c.y >= row.y - 12 && !/^[A-Z0-9.]+\(/.test(c.s)).map(c => c.s);
    const full = [symbolText, ...rest].join(' ');
    const [qty, price, amount, rate, fee, mtd] = numbers.slice(-6).map(c => num(c.s)!);
    return [{ date: isoDate(row.cells[0].s), symbol: symbolText.split('(')[0], name: full.match(/\((.*?)\)?$/)?.[1]?.replace(/\)$/, '') || symbolText, currency: row.cells.find(c => CCY.test(c.s))?.s || 'USD', quantity: qty, price, amount, rate, fee, monthToDate: mtd }];
  });

  // Ending positions.
  const posRows = sections.get('Ending Positions') || [];
  const posCols: Record<string, number> = {};
  posRows.forEach(row => { if (row.cells[0]?.s === 'Symbol') row.cells.forEach(c => { posCols[c.s] = c.x; }); });
  const posExchangeX = posCols.Exchange ?? posCols['Exchange/Market'] ?? 110;
  const posData = posRows.filter(row => row.cells.filter(c => isNum(c) && c.x > posExchangeX + 20).length >= 8);
  const posCandidates = posRows.filter(row => row.cells[0]?.s !== 'Symbol' && !/^(Total|Securities)$/.test(row.cells[0]?.s || '')).flatMap(row => row.cells)
    .filter(c => c.x < posExchangeX - 5 && (!isNum(c) || isTicker(c)) && !/Convert to Base/.test(c.s));
  const posSymbol = symbolsFor(posData, posCandidates);
  const positions: Position[] = posData.map(row => {
    const numbers = row.cells.filter(c => isNum(c) && c.x > posExchangeX + 20).map(c => num(c.s)!);
    const [, , quantity, , close, marketValue, fxRate, baseValue] = numbers.slice(-8);
    const { symbol, name } = posSymbol(row);
    const after = row.cells.filter(c => c.x >= posExchangeX - 5 && !isNum(c));
    return { symbol, name, exchange: after[0]?.s || '', currency: after.find(c => CCY.test(c.s))?.s || '', quantity, close, marketValue, fxRate, baseValue };
  });

  const kind = titleMatch[1] === 'Daily' ? 'daily' : 'monthly';
  const startDate = navStart?.date || navEnd?.date || '';
  const endDate = navEnd?.date || startDate;
  const accountLast4 = accountNumber.slice(-4);
  // Without these the statement can't be told apart from others, so it isn't saved at all.
  if (!accountLast4 || !endDate || !baseCurrency) throw new Error('The account number, dates or base currency could not be read from this statement.');
  return {
    id: `moomoo:${accountLast4}:${kind}:${startDate}:${endDate}`,
    broker: 'moomoo', kind, accountName: titleMatch[2], accountLast4, accountType: accountType.replace(/\(.*$/, '').trim(), baseCurrency,
    periodLabel: periodRow?.cells.map(c => c.s).join(' ').trim() || endDate, startDate, endDate,
    nav, assetsInTransit: valueUnder('Assets in Transit'), portfolioValue: valueUnder('Portfolio Value'), cashBalance: valueUnder('Cash Balance'),
    navStart, navEnd, cashSummary: summaries.get('Changes in Cash') || [], positionChanges, trades, feeLines, cash, borrowing, positions,
    // moomoo names files after the full account number: keep only its last 4 digits.
    fileName: fileName.replace(/\d{12,}/g, digits => `…${digits.slice(-4)}`).slice(0, 160), importedAt: new Date().toISOString(),
  };
}

// --- Analysis -----------------------------------------------------------------------------

// Units of the statement's base currency per unit of `currency`, from the closing rates it prints.
export function rateTo(statement: BrokerStatement, currency: string): number | null {
  if (currency === statement.baseCurrency) return 1;
  const end = statement.navEnd?.byCurrency[currency]?.rate ?? statement.navStart?.byCurrency[currency]?.rate;
  if (end) return end;
  const fromPosition = statement.positions.find(p => p.currency === currency && p.fxRate)?.fxRate;
  return fromPosition ?? null;
}
const toBase = (statement: BrokerStatement, amount: number, currency: string) => amount * (rateTo(statement, currency) ?? 0);

// What a dated cash entry is. moomoo files dividends, dividend fees and ADR custody fees under
// "Corporate Action" and their GST under "Asset Adjustment", so the description decides.
export type CashKind = 'dividend' | 'withholdingTax' | 'dividendFee' | 'adrFee' | 'gst' | 'borrowInterest' | 'marginInterest' | 'coupon' | 'deposit' | 'fx' | 'trade' | 'corporate' | 'other';
export const CASH_KIND_LABELS: Record<CashKind, string> = {
  dividend: 'Dividends', withholdingTax: 'Dividend withholding tax', dividendFee: 'Dividend fees', adrFee: 'ADR custody fees', gst: 'GST on fees',
  borrowInterest: 'Borrowing interest paid', marginInterest: 'Margin interest', coupon: 'Trading coupons & rebates', corporate: 'Corporate actions (cash)', deposit: 'Deposits & withdrawals', fx: 'Currency exchange', trade: 'Buys & sells', other: 'Other',
};
export function classifyCash(entry: Pick<CashEntry, 'type' | 'comment' | 'amount'>): CashKind {
  const text = `${entry.type} ${entry.comment}`.toUpperCase();
  // moomoo: Buy/Sell Amount and Fee. Tiger: Net Trades, Commissions and the GST on them (already in each trade's fee).
  if (/^((BUY|SELL) (AMOUNT|FEE)|NET TRADES|TRADES \((SOLD|BOUGHT)\)|COMM\/FEE\/TAX|COMMISSIONS?$|TRADING GST)/.test(entry.type.toUpperCase())) return 'trade';
  if (/\bGST\b/.test(text)) return 'gst';
  if (/WITHHOLD|DIVIDEND TAX|\bWHT\b/.test(text)) return 'withholdingTax';
  if (/DIVIDEND.*FEE|FEE.*DIVIDEND/.test(text)) return 'dividendFee';
  if (/DIVIDEND/.test(text)) return entry.amount < 0 ? 'dividendFee' : 'dividend';
  if (/ADR FEE|ADR CUSTODY|DEPOSITARY/.test(text)) return 'adrFee';
  if (/BORROWING INTEREST|LOAN FEE/.test(text)) return 'borrowInterest';
  if (/COMPANY ACTION|CASH IN LIEU|CORPORATE ACTION\(CASH\)/.test(text)) return 'corporate';
  if (/INTEREST/.test(text)) return 'marginInterest';
  if (/COUPON|REBATE|CASHBACK/.test(text)) return 'coupon';
  if (/CURRENCY EXCHANGE|CONVERSION/.test(text)) return 'fx';
  if (/CASH IN OUT|DEPOSIT|WITHDRAW/.test(text)) return 'deposit';
  return 'other';
}
// Fees outside trading that the statement charges to cash.
export const OTHER_FEE_KINDS: CashKind[] = ['adrFee', 'gst', 'dividendFee', 'withholdingTax'];

export interface StatementInsights {
  composition: { portfolio: number; cash: number; transit: number; longValue: number; shortValue: number };
  trading: { totalFee: number; buyFee: number; sellFee: number; orders: number; transactions: number; traded: number; byFee: Array<{ key: FeeKey; amount: number }>; perOrder: number; feeRate: number };
  borrowing: { total: number; bySymbol: Array<{ symbol: string; name: string; fee: number; days: number; avgRate: number }>; daily: Array<{ date: string; fee: number }> };
  interestCharged: Array<CashEntry & { currency: string; base: number }>;
  cashFlows: Array<{ label: string; base: number }>;
  // Income the account received and fees charged to cash, from the dated entries.
  income: { dividends: number; coupons: number; bySymbol: Array<{ symbol: string; amount: number }> };
  otherFees: { total: number; byKind: Array<{ kind: CashKind; amount: number }> };
  marginInterest: number;
  missingRates: string[];
}

export function analyseStatement(statement: BrokerStatement): StatementInsights {
  const missing = new Set<string>();
  const base = (amount: number, currency: string) => { if (rateTo(statement, currency) === null) missing.add(currency); return toBase(statement, amount, currency); };
  const longValue = statement.positions.filter(p => p.baseValue > 0).reduce((s, p) => s + p.baseValue, 0);
  const shortValue = statement.positions.filter(p => p.baseValue < 0).reduce((s, p) => s + p.baseValue, 0);

  const byFee = new Map<FeeKey, number>();
  let buyFee = 0, sellFee = 0, orders = 0, transactions = 0, traded = 0;
  for (const line of statement.feeLines) {
    const fee = base(line.totalFee, line.currency);
    if (line.side === 'Buy') buyFee += fee; else sellFee += fee;
    orders += line.orders; transactions += line.transactions; traded += base(line.amount, line.currency);
    (Object.keys(line.fees) as FeeKey[]).forEach(key => byFee.set(key, (byFee.get(key) || 0) + base(line.fees[key]!, line.currency)));
  }
  const totalFee = buyFee + sellFee;

  // Each symbol's fee is its last month-to-date figure; a daily statement only has its own day.
  const symbols = new Map<string, { symbol: string; name: string; fee: number; days: number; rateSum: number; mtd: number }>();
  const daily = new Map<string, number>();
  for (const day of statement.borrowing) {
    const feeBase = base(day.fee, day.currency);
    const entry = symbols.get(day.symbol) || { symbol: day.symbol, name: day.name, fee: 0, days: 0, rateSum: 0, mtd: 0 };
    entry.fee += feeBase; entry.days += 1; entry.rateSum += day.rate;
    symbols.set(day.symbol, entry);
    daily.set(day.date, (daily.get(day.date) || 0) + feeBase);
  }
  const bySymbol = [...symbols.values()].map(s => ({ symbol: s.symbol, name: s.name, fee: s.fee, days: s.days, avgRate: s.rateSum / s.days })).sort((a, b) => b.fee - a.fee);

  const interestCharged = statement.cash.flatMap(block => block.entries.filter(e => /interest/i.test(e.type)).map(e => ({ ...e, currency: block.currency, base: base(e.amount, block.currency) })));

  const entries = statement.cash.flatMap(block => block.entries.map(e => ({ ...e, kind: classifyCash(e), base: base(e.amount, block.currency) })));
  const sumOf = (kinds: CashKind[]) => entries.filter(e => kinds.includes(e.kind)).reduce((sum, e) => sum + e.base, 0);
  const dividendsBySymbol = new Map<string, number>();
  entries.filter(e => e.kind === 'dividend').forEach(e => { const symbol = e.comment.trim().split(/\s+/)[0] || 'Other'; dividendsBySymbol.set(symbol, (dividendsBySymbol.get(symbol) || 0) + e.base); });
  // Where cash went, by kind (buys and sells keep their own lines).
  const flows = new Map<string, number>();
  entries.forEach(e => { const label = e.kind === 'trade' ? e.type : CASH_KIND_LABELS[e.kind]; flows.set(label, (flows.get(label) || 0) + e.base); });
  const cashFlows = [...flows].map(([label, value]) => ({ label, base: value })).filter(line => Math.abs(line.base) > 0.004);
  const feeKinds = OTHER_FEE_KINDS.map(kind => ({ kind, amount: -sumOf([kind]) })).filter(f => f.amount > 0.004).sort((a, b) => b.amount - a.amount);

  return {
    income: { dividends: sumOf(['dividend']), coupons: sumOf(['coupon']), bySymbol: [...dividendsBySymbol].map(([symbol, amount]) => ({ symbol, amount })).sort((a, b) => b.amount - a.amount) },
    otherFees: { total: feeKinds.reduce((sum, f) => sum + f.amount, 0), byKind: feeKinds },
    marginInterest: -sumOf(['marginInterest']),
    composition: { portfolio: statement.portfolioValue, cash: statement.cashBalance, transit: statement.assetsInTransit, longValue, shortValue },
    trading: { totalFee, buyFee, sellFee, orders, transactions, traded, byFee: [...byFee].map(([key, amount]) => ({ key, amount })).filter(f => f.amount > 0).sort((a, b) => b.amount - a.amount), perOrder: orders ? totalFee / orders : 0, feeRate: traded ? totalFee / traded : 0 },
    borrowing: { total: bySymbol.reduce((s, b) => s + b.fee, 0), bySymbol, daily: [...daily].sort((a, b) => a[0].localeCompare(b[0])).map(([date, fee]) => ({ date, fee })) },
    interestCharged,
    cashFlows,
    missingRates: [...missing],
  };
}

// --- Across statements ---------------------------------------------------------------------
// Daily and monthly statements overlap (a monthly statement repeats every trade and borrowing day
// of its dailies), so items are de-duplicated by what they are before being added up.

export const accountKey = (s: Pick<BrokerStatement, 'broker' | 'accountLast4'>) => `${s.broker}:${s.accountLast4}`;

// borrowFees is what borrowing cost that month (accrued daily). moomoo charges it to cash early the
// next month as "Securities Borrowing Interest" - that is borrowPaid, a payment of an earlier month's
// cost, so it is not added again. Other interest (margin financing) is a cost of its own month.
export interface MonthCosts { month: string; complete: boolean; // false: only daily statements, so days may be missing
  tradingFees: number; orders: number; traded: number; borrowFees: number; borrowDays: number; borrowPaid: number; marginInterest: number; otherFees: number; total: number;
  dividends: number; coupons: number }

export type Period = 'day' | 'month' | 'year';
// Every YYYY-MM from start to end (a monthly statement starting on the last day of the previous
// month covers only the month it ends in).
export function monthsBetween(start: string, end: string): string[] {
  if (!end) return [];
  const out: string[] = [];
  const from = new Date(`${(start || end).slice(0, 10)}T00:00:00Z`);
  if (from.getUTCDate() >= 28 && start.slice(0, 7) !== end.slice(0, 7)) from.setUTCDate(from.getUTCDate() + 4);
  for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); d.toISOString().slice(0, 7) <= end.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) out.push(d.toISOString().slice(0, 7));
  return out;
}
const PERIOD_LENGTH: Record<Period, number> = { day: 10, month: 7, year: 4 };
export const monthlyCosts = (statements: BrokerStatement[]) => periodCosts(statements, 'month');

// Costs per day, month or year. `month` holds the period key (2026-11-30, 2026-11 or 2026).
// A month is complete when its monthly statement is in; a year when all its months are.
export function periodCosts(statements: BrokerStatement[], period: Period, convert: (amount: number, from: string) => number = amount => amount): MonthCosts[] {
  const monthly = new Set(statements.filter(s => s.kind !== 'daily').flatMap(s => monthsBetween(s.startDate, s.endDate)));
  const months = new Map<string, MonthCosts & { seenMonths?: Set<string> }>();
  const month = (date: string) => {
    const key = date.slice(0, PERIOD_LENGTH[period]);
    if (!months.has(key)) months.set(key, { month: key, complete: period === 'day' || (period === 'month' ? monthly.has(key) : true), seenMonths: new Set(), tradingFees: 0, orders: 0, traded: 0, borrowFees: 0, borrowDays: 0, borrowPaid: 0, marginInterest: 0, otherFees: 0, total: 0, dividends: 0, coupons: 0 });
    const entry = months.get(key)!;
    if (period === 'year') { entry.seenMonths!.add(date.slice(0, 7)); entry.complete = [...entry.seenMonths!].every(m => monthly.has(m)); }
    return entry;
  };
  const seen = new Set<string>();
  const once = (key: string) => { if (seen.has(key)) return false; seen.add(key); return true; };
  // Monthly statements first: their figures are final.
  for (const s of [...statements].sort((a, b) => (a.kind !== 'daily' ? 0 : 1) - (b.kind !== 'daily' ? 0 : 1))) {
    const base = (amount: number, currency: string) => convert(amount * (rateTo(s, currency) ?? 0), s.baseCurrency);
    for (const t of s.trades) {
      if (!t.date || !once(`t|${tradeKey(s, t)}`)) continue;
      const m = month(t.date);
      m.tradingFees += base(t.fee ?? 0, t.currency); m.traded += base(t.amount, t.currency); m.orders += 1;
    }
    for (const d of s.borrowing) {
      if (!once(`b|${accountKey(s)}|${d.date}|${d.symbol}`)) continue;
      const m = month(d.date);
      m.borrowFees += base(d.fee, d.currency); m.borrowDays += 1;
    }
    // Identical entries in one statement are separate payments (e.g. several $0.99 rebates on one
    // day); the nth copy only matches the nth copy in another statement.
    const occurrence = new Map<string, number>();
    for (const block of s.cash) for (const e of block.entries) {
      if (!e.date) continue;
      const entryKey = `c|${accountKey(s)}|${block.currency}|${e.date}|${e.type}|${e.amount}|${e.comment}`;
      const n = (occurrence.get(entryKey) || 0) + 1;
      occurrence.set(entryKey, n);
      if (!once(`${entryKey}#${n}`)) continue;
      const m = month(e.date);
      const kind = classifyCash(e), v = base(e.amount, block.currency);
      if (kind === 'borrowInterest') m.borrowPaid -= v;
      else if (kind === 'marginInterest') m.marginInterest -= v;
      else if (OTHER_FEE_KINDS.includes(kind)) m.otherFees -= v;
      else if (kind === 'dividend') m.dividends += v;
      else if (kind === 'coupon') m.coupons += v;
    }
  }
  return [...months.values()].map(({ seenMonths: _seen, ...m }) => ({ ...m, total: m.tradingFees + m.borrowFees + m.marginInterest + m.otherFees })).sort((a, b) => a.month.localeCompare(b.month));
}

// Days where a stock was suddenly expensive to borrow: 20%+ a year, or 3x its usual rate.
export function rateSpikes(statements: BrokerStatement[]) {
  const days = new Map<string, BorrowDay & { base: number }>();
  for (const s of statements) for (const d of s.borrowing) days.set(`${accountKey(s)}|${d.date}|${d.symbol}`, { ...d, base: d.fee * (rateTo(s, d.currency) ?? 0) });
  const bySymbol = new Map<string, number[]>();
  days.forEach(d => bySymbol.set(d.symbol, [...(bySymbol.get(d.symbol) || []), d.rate]));
  const median = (list: number[]) => { const v = [...list].sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  return [...days.values()].filter(d => d.rate >= 20 || d.rate >= 3 * median(bySymbol.get(d.symbol)!)).sort((a, b) => b.base - a.base);
}

// Net asset value at the end of each statement, one point per day.
export function navHistory(statements: BrokerStatement[]) {
  const byDay = new Map<string, { date: string; nav: number; portfolio: number; cash: number }>();
  for (const s of statements) if (s.endDate) byDay.set(s.endDate, { date: s.endDate, nav: s.nav, portfolio: s.portfolioValue, cash: s.cashBalance });
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// --- Performance -------------------------------------------------------------------------------
// Profit is what the account gained beyond the money you put in: end value - start value - net
// deposits, statement by statement. Monthly statements are used where they exist; a daily
// statement counts only for days no monthly statement covers, so nothing is counted twice.
// `convert` turns an amount in a statement's base currency into the currency being shown.

export type Convert = (amount: number, from: string) => number;
const same: Convert = amount => amount;

export function nonOverlapping(statements: BrokerStatement[]): BrokerStatement[] {
  const monthly = statements.filter(s => s.kind !== 'daily');
  const covered = (d: BrokerStatement) => monthly.some(m => accountKey(m) === accountKey(d) && m.startDate < d.endDate && d.endDate <= m.endDate);
  const unique = new Map<string, BrokerStatement>();
  [...monthly, ...statements.filter(s => s.kind === 'daily' && !covered(s))].forEach(s => unique.set(s.id, s));
  return [...unique.values()].sort((a, b) => a.endDate.localeCompare(b.endDate));
}

// Change in each holding's value over a statement. moomoo prints it; for Tiger it is the end
// holdings minus the previous statement's (or nothing, when the account started without shares).
// null when the starting holdings aren't known (no earlier statement uploaded).
export function positionChangesOf(s: BrokerStatement, all: BrokerStatement[]): BrokerStatement['positionChanges'] | null {
  // moomoo prints each holding's change; Tiger and Webull print holdings only at the end.
  if (s.broker === 'moomoo') return s.positionChanges;
  const end = new Map<string, SummaryLine & { symbol: string }>();
  const add = (symbol: string, label: string, currency: string, value: number) => {
    const line = end.get(symbol) || { symbol, label, byCurrency: {} };
    line.byCurrency[currency] = (line.byCurrency[currency] || 0) + value;
    end.set(symbol, line);
  };
  s.positions.forEach(p => add(p.symbol, p.name, p.currency, p.marketValue));
  if ((s.startStockValue ?? 0) !== 0) {
    const previous = all.filter(o => o !== s && accountKey(o) === accountKey(s) && o.endDate <= s.startDate).sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
    if (!previous) return null;
    previous.positions.forEach(p => add(p.symbol, p.name, p.currency, -p.marketValue));
  }
  return [...end.values()];
}

// weight: the money that was at work over the statement (Modified Dietz): the start value plus
// each deposit for the share of the period it was in the account (half, when undated).
export interface StatementPnl { statement: BrokerStatement; startNav: number; endNav: number; deposits: number; pnl: number; weight: number }
export function statementPnl(s: BrokerStatement, convert: Convert = same): StatementPnl {
  const start = Date.parse(s.startDate), end = Date.parse(s.endDate), span = end - start;
  const share = (date: string | null) => { const t = date ? Date.parse(date.slice(0, 10)) : NaN; return span > 0 && Number.isFinite(t) ? Math.min(1, Math.max(0, (end - t) / span)) : 0.5; };
  const flows = [
    ...s.cash.flatMap(block => block.entries.filter(e => classifyCash(e) === 'deposit').map(e => ({ amount: e.amount * (rateTo(s, block.currency) ?? 0), date: e.date }))),
    ...(s.inKind || []).map(t => ({ amount: t.value * (rateTo(s, t.currency) ?? 0), date: t.date })),
  ];
  const deposits = flows.reduce((a, f) => a + f.amount, 0);
  const startNav = s.navStart?.total ?? s.nav, endNav = s.nav;
  const weight = startNav + flows.reduce((a, f) => a + f.amount * share(f.date), 0);
  return { statement: s, startNav: convert(startNav, s.baseCurrency), endNav: convert(endNav, s.baseCurrency), deposits: convert(deposits, s.baseCurrency), pnl: convert(endNav - startNav - deposits, s.baseCurrency), weight: convert(weight, s.baseCurrency) };
}

// spans: statements in this row that cover more than a month (e.g. a yearly Tiger statement);
// their whole result sits in the month or year they end in.
export interface PeriodPerformance { key: string; startNav: number; endNav: number; deposits: number; pnl: number; returnPct: number; statements: number; complete: boolean; spans: string[] }
export function performance(statements: BrokerStatement[], period: Period, convert: Convert = same): PeriodPerformance[] {
  const picked = nonOverlapping(statements);
  const monthlyMonths = new Set(statements.filter(s => s.kind !== 'daily').flatMap(s => monthsBetween(s.startDate, s.endDate).map(m => `${accountKey(s)}|${m}`)));
  // Months first (accounts added together), then months chained into years.
  const months = new Map<string, { start: Map<string, number>; end: Map<string, number>; deposits: number; pnl: number; weight: number; statements: number; complete: boolean; spans: string[] }>();
  for (const s of picked) {
    const p = statementPnl(s, convert);
    const key = s.endDate.slice(0, period === 'day' ? 10 : 7);
    const m = months.get(key) || { start: new Map(), end: new Map(), deposits: 0, pnl: 0, weight: 0, statements: 0, complete: true, spans: [] as string[] };
    if (s.kind === 'period') m.spans.push(`${BROKER_NAMES[s.broker]} ${s.periodLabel}`);
    const account = accountKey(s);
    if (!m.start.has(account)) m.start.set(account, p.startNav);
    m.end.set(account, p.endNav);
    m.deposits += p.deposits; m.pnl += p.pnl; m.weight += p.weight; m.statements += 1;
    if (period !== 'day' && !monthlyMonths.has(`${account}|${s.endDate.slice(0, 7)}`)) m.complete = false;
    months.set(key, m);
  }
  const sum = (map: Map<string, number>) => [...map.values()].reduce((a, b) => a + b, 0);
  const rows = [...months].sort((a, b) => a[0].localeCompare(b[0])).map(([key, m]) => ({ key, startNav: sum(m.start), endNav: sum(m.end), deposits: m.deposits, pnl: m.pnl, returnPct: m.weight > 0 ? m.pnl / m.weight : 0, statements: m.statements, complete: m.complete, spans: m.spans }));
  if (period !== 'year') return rows;
  const years = new Map<string, PeriodPerformance & { growth: number }>();
  for (const r of rows) {
    const key = r.key.slice(0, 4);
    const y = years.get(key);
    if (!y) { years.set(key, { ...r, key, growth: 1 + r.returnPct }); continue; }
    y.endNav = r.endNav; y.deposits += r.deposits; y.pnl += r.pnl; y.statements += r.statements; y.complete = y.complete && r.complete; y.growth *= 1 + r.returnPct; y.spans = [...y.spans, ...r.spans];
  }
  return [...years.values()].map(({ growth, ...y }) => ({ ...y, returnPct: growth - 1 }));
}

// Symbols tied together by a corporate action (merger, spin-off, rename). A symbol in the
// corporate-action list is linked to every symbol whose company name it shares, transitively:
// TRCH (Torchlight) -> MMTLP (Torchlight / Meta Materials) -> MMAT (Meta Materials).
const companyKey = (name: string) => name.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/)
  .filter(w => w && !/^(INC|CORP|CORPORATION|LTD|LIMITED|CO|PLC|GROUP|HOLDINGS?|PFD|SER|SERIES|A|B|CLASS|RIGHTS?|THE|SPONSORED|ADS|ADR)$/.test(w)).slice(0, 2).join(' ');
export function corporateActionGroups(statements: BrokerStatement[]): Map<string, string[]> {
  const names = new Map<string, Set<string>>(); // symbol -> company keys
  const seeds = new Set<string>();
  for (const s of statements) {
    Object.entries(s.instruments || {}).forEach(([symbol, list]) => { const set = names.get(symbol) || new Set(); list.forEach(n => { const k = companyKey(n); if (k) set.add(k); }); names.set(symbol, set); });
    (s.corporateActions || []).forEach(a => seeds.add(a.symbol));
  }
  const byName = new Map<string, Set<string>>();
  names.forEach((keys, symbol) => keys.forEach(k => { const set = byName.get(k) || new Set(); set.add(symbol); byName.set(k, set); }));
  const groups = new Map<string, string[]>();
  for (const seed of seeds) {
    if (groups.has(seed)) continue;
    const members = new Set([seed]), queue = [seed];
    while (queue.length) {
      const symbol = queue.pop()!;
      for (const k of names.get(symbol) || []) for (const other of byName.get(k) || []) if (!members.has(other)) { members.add(other); queue.push(other); }
    }
    if (members.size < 2) continue;
    const list = [...members].sort();
    list.forEach(m => groups.set(m, list));
  }
  return groups;
}

// Profit per stock: change in its position value + what selling brought in - what buying cost
// - its trading fees - its borrowing fees + its dividends, per statement, then added up.
// members: for a corporate-action family, the symbols it combines (e.g. TRCH, MMAT, MMTLP).
export interface SymbolPnl { symbol: string; name: string; pnl: number; trading: number; fees: number; borrow: number; dividends: number; corporate: number; periods: number; wins: number; losses: number; trades: number; members?: string[]; byPeriod: Array<{ key: string; pnl: number }> }
export function symbolPerformance(statements: BrokerStatement[], convert: Convert = same, period: Period = 'month'): SymbolPnl[] {
  const bySymbol = new Map<string, Omit<SymbolPnl, 'byPeriod'> & { byPeriod: Map<string, number>; seen: Set<string> }>();
  const families = corporateActionGroups(statements);
  const actionSymbols = new Set(statements.flatMap(s => (s.corporateActions || []).map(a => a.symbol)));
  const get = (raw: string, name = raw) => {
    const family = families.get(raw);
    const symbol = family ? `family:${family.join('+')}` : raw;
    if (!bySymbol.has(symbol)) bySymbol.set(symbol, { symbol: raw, name, pnl: 0, trading: 0, fees: 0, borrow: 0, dividends: 0, corporate: 0, periods: 0, wins: 0, losses: 0, trades: 0, byPeriod: new Map(), seen: new Set(), ...(family ? { members: [] } : {}) });
    const e = bySymbol.get(symbol)!;
    if (!family && e.name === raw && name !== raw) e.name = name;
    if (family && !e.seen.has(raw)) { e.seen.add(raw); e.members!.push(raw); }
    return e;
  };
  for (const s of nonOverlapping(statements)) {
    const key = s.endDate.slice(0, period === 'year' ? 4 : period === 'day' ? 10 : 7);
    const base = (amount: number, currency: string) => convert(amount * (rateTo(s, currency) ?? 0), s.baseCurrency);
    const add = (symbol: string, value: number, field: 'trading' | 'fees' | 'borrow' | 'dividends' | 'corporate', name?: string) => {
      if (!symbol || !value) return;
      const e = get(symbol, name);
      e[field] += field === 'fees' || field === 'borrow' ? -value : value;
      e.pnl += field === 'fees' || field === 'borrow' ? -value : value;
      e.byPeriod.set(key, (e.byPeriod.get(key) || 0) + (field === 'fees' || field === 'borrow' ? -value : value));
    };
    for (const line of positionChangesOf(s, statements) ?? []) for (const [ccy, v] of Object.entries(line.byCurrency)) add(line.symbol, base(v, ccy), 'trading', line.label);
    for (const t of s.trades) {
      add(t.symbol, base(t.side === 'Sell' ? t.amount : -t.amount, t.currency), 'trading', t.name);
      add(t.symbol, base(t.fee ?? 0, t.currency), 'fees');
      get(t.symbol, t.name).trades += 1;
    }
    for (const d of s.borrowing) add(d.symbol, base(d.fee, d.currency), 'borrow', d.name);
    for (const block of s.cash) for (const e of block.entries) {
      if (!e.date || classifyCash(e) !== 'dividend') continue;
      add(e.comment.trim().split(/\s+/)[0]?.toUpperCase() || '', base(e.amount, block.currency), 'dividends');
    }
    for (const a of s.corporateActions || []) if (a.amount) add(a.symbol, base(a.amount, a.currency), 'corporate');
  }
  return [...bySymbol.values()].map(({ byPeriod, seen: _seen, ...e }) => {
    const values = [...byPeriod.values()].filter(v => Math.abs(v) > 0.005);
    // The original company first (it has the corporate actions), then what it became.
    const ordered = e.members ? [...e.members].sort((a, b) => Number(!actionSymbols.has(a)) - Number(!actionSymbols.has(b)) || a.localeCompare(b)) : [];
    const family = e.members ? { symbol: `${ordered[0]} → ${ordered.slice(1).join(', ')}`, name: `Corporate action: ${ordered[0]} became ${ordered.slice(1).join(' and ')}`, members: ordered } : {};
    return { ...e, ...family, periods: values.length, wins: values.filter(v => v > 0).length, losses: values.filter(v => v < 0).length, byPeriod: [...byPeriod].filter(([, v]) => Math.abs(v) > 0.005).sort((a, b) => a[0].localeCompare(b[0])).map(([key, pnl]) => ({ key, pnl })) };
  }).filter(e => Math.abs(e.pnl) > 0.005 || e.trades).sort((a, b) => b.pnl - a.pnl);
}

// Where the profit came from. Each part is what reached the account's value; whatever is left
// (mostly exchange-rate moves on cash held in other currencies) is "Currency & other".
export interface ProfitBridge { stocks: number; tradingFees: number; borrowingPaid: number; marginInterest: number; dividends: number; coupons: number; otherFees: number; corporate: number; currency: number; total: number }
export function profitBridge(statements: BrokerStatement[], convert: Convert = same): ProfitBridge {
  const b: ProfitBridge = { stocks: 0, tradingFees: 0, borrowingPaid: 0, marginInterest: 0, dividends: 0, coupons: 0, otherFees: 0, corporate: 0, currency: 0, total: 0 };
  for (const s of nonOverlapping(statements)) {
    const base = (amount: number, currency: string) => convert(amount * (rateTo(s, currency) ?? 0), s.baseCurrency);
    for (const line of positionChangesOf(s, statements) ?? []) for (const [ccy, v] of Object.entries(line.byCurrency)) b.stocks += base(v, ccy);
    for (const t of s.trades) { b.stocks += base(t.side === 'Sell' ? t.amount : -t.amount, t.currency); b.tradingFees -= base(t.fee ?? 0, t.currency); }
    for (const block of s.cash) for (const e of block.entries) {
      const v = base(e.amount, block.currency), kind = classifyCash(e);
      if (kind === 'borrowInterest') b.borrowingPaid += v;
      else if (kind === 'marginInterest') b.marginInterest += v;
      else if (kind === 'dividend') b.dividends += v;
      else if (kind === 'coupon') b.coupons += v;
      else if (OTHER_FEE_KINDS.includes(kind)) b.otherFees += v;
      else if (kind === 'corporate') b.corporate += v;
    }
    b.total += statementPnl(s, convert).pnl;
  }
  b.currency = b.total - (b.stocks + b.tradingFees + b.borrowingPaid + b.marginInterest + b.dividends + b.coupons + b.otherFees + b.corporate);
  return b;
}

// Months with no statement between the first and last one, per account.
export function missingMonths(statements: BrokerStatement[]): string[] {
  const missing: string[] = [];
  const byAccount = new Map<string, Set<string>>();
  statements.forEach(s => { const set = byAccount.get(accountKey(s)) || new Set(); (s.kind === 'daily' ? [s.endDate.slice(0, 7)] : monthsBetween(s.startDate, s.endDate)).forEach(m => set.add(m)); byAccount.set(accountKey(s), set); });
  byAccount.forEach(months => {
    const sorted = [...months].sort();
    if (sorted.length < 2) return;
    for (let d = new Date(`${sorted[0]}-01T00:00:00Z`); d.toISOString().slice(0, 7) < sorted.at(-1)!; d.setUTCMonth(d.getUTCMonth() + 1)) {
      const key = d.toISOString().slice(0, 7);
      if (!months.has(key)) missing.push(key);
    }
  });
  return [...new Set(missing)].sort();
}

// --- Closed trades (from the broker's realized P/L) -------------------------------------------
// Tiger prints realized profit for every closing trade (FIFO, after fees). Each one counts once
// even if it appears in overlapping statements.
// source: 'broker' when the statement prints the profit (Tiger); 'matched' when it is worked out
// here by matching each closing trade to the earliest open shares (first in, first out).
export interface ClosedTrade extends Trade { value: number; account: string; broker: Broker; source: 'broker' | 'matched'; key: string }

// Identical trades in one statement are separate fills (e.g. three free-share grants in the same
// second), so each gets its occurrence number; the nth copy only matches the nth copy in another
// statement that repeats it.
const keyCache = new WeakMap<BrokerStatement, Map<Trade, string>>();
function tradeKey(s: BrokerStatement, t: Trade): string {
  let keys = keyCache.get(s);
  if (!keys) {
    keys = new Map();
    const count = new Map<string, number>();
    for (const x of s.trades) {
      const base = `${accountKey(s)}|${x.date}|${x.time}|${x.symbol}|${x.side}|${x.quantity}|${x.price}`;
      const n = (count.get(base) || 0) + 1;
      count.set(base, n);
      keys.set(x, `${base}#${n}`);
    }
    keyCache.set(s, keys);
  }
  return keys.get(t) ?? `${accountKey(s)}|${t.date}|${t.time}|${t.symbol}|${t.side}|${t.quantity}|${t.price}#1`;
}

// Every trade once, oldest first, with the statement it came from (monthly statements win over
// the daily statements they repeat).
export function uniqueTrades(statements: BrokerStatement[]): Array<{ s: BrokerStatement; t: Trade }> {
  const seen = new Set<string>();
  const out: Array<{ s: BrokerStatement; t: Trade }> = [];
  for (const s of nonOverlapping(statements)) for (const t of s.trades) {
    const key = tradeKey(s, t);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ s, t });
  }
  return out.sort((a, b) => `${a.t.date} ${a.t.time}`.localeCompare(`${b.t.date} ${b.t.time}`));
}

// Profit of each closing trade for brokers that don't print it (moomoo), first in, first out,
// with fees on both sides, as Tiger reports it. Shares already held when the first statement starts
// are valued at that statement's starting price, since their purchase isn't in any statement.
export function matchedRealized(statements: BrokerStatement[]): Map<string, number> {
  const realized = new Map<string, number>();
  const accounts = new Map<string, BrokerStatement[]>();
  nonOverlapping(statements).forEach(s => { if (s.broker !== 'tiger') accounts.set(accountKey(s), [...(accounts.get(accountKey(s)) || []), s]); });
  for (const list of accounts.values()) {
    list.sort((a, b) => a.endDate.localeCompare(b.endDate));
    // Open lots per symbol: positive quantity long, negative short; cost per share includes the opening fee.
    const lots = new Map<string, Array<{ qty: number; cost: number }>>();
    for (const s of list) {
      // Starting holdings, from this statement: end quantity minus its trades, valued at its
      // starting price. Tracked shares that disagree (a missing statement in between, a corporate
      // action) are replaced by what the statement says was held.
      const symbols = new Set([...lots.keys(), ...s.trades.map(t => t.symbol), ...s.positions.map(p => p.symbol)]);
      for (const symbol of symbols) {
        const end = s.positions.find(p => p.symbol === symbol);
        const traded = s.trades.filter(t => t.symbol === symbol).reduce((q, t) => q + (t.side === 'Buy' ? t.quantity : -t.quantity), 0);
        const startQty = (end?.quantity ?? 0) - traded;
        const held = (lots.get(symbol) || []).reduce((q, l) => q + l.qty, 0);
        if (Math.abs(held - startQty) < 1e-6) continue;
        if (Math.abs(startQty) < 1e-9) { lots.delete(symbol); continue; }
        const change = (positionChangesOf(s, statements) ?? []).find(l => l.symbol === symbol);
        const startValue = (end?.marketValue ?? 0) - (change ? Object.values(change.byCurrency).reduce((a, b) => a + b, 0) : 0);
        lots.set(symbol, [{ qty: startQty, cost: startValue / startQty }]);
      }
      const trades = uniqueTrades([s]).map(x => x.t);
      for (const t of trades) {
        const open = lots.get(t.symbol) || [];
        const sign = t.side === 'Buy' ? 1 : -1;
        const feePerShare = (t.fee ?? 0) / (t.quantity || 1);
        let remaining = t.quantity, pnl = 0, closedQty = 0;
        // Close lots on the other side first.
        while (remaining > 1e-9 && open.length && Math.sign(open[0].qty) === -sign) {
          const lot = open[0];
          const take = Math.min(remaining, Math.abs(lot.qty));
          // Long lot closed by a sale: (price - cost); short lot closed by a buy: (cost - price).
          pnl += lot.qty > 0 ? (t.price - lot.cost) * take : (lot.cost - t.price) * take;
          pnl -= feePerShare * take;
          closedQty += take;
          lot.qty += sign * take;
          remaining -= take;
          if (Math.abs(lot.qty) < 1e-9) open.shift();
        }
        // Whatever is left opens (or adds to) a position; the fee is part of its cost.
        if (remaining > 1e-9) open.push({ qty: sign * remaining, cost: t.price + (sign > 0 ? feePerShare : -feePerShare) });
        lots.set(t.symbol, open);
        if (closedQty > 0) realized.set(tradeKey(s, t), Math.round(pnl * 100) / 100);
      }
    }
  }
  return realized;
}

export function closedTrades(statements: BrokerStatement[], convert: Convert = same): ClosedTrade[] {
  const matched = matchedRealized(statements);
  const out: ClosedTrade[] = [];
  for (const { s, t } of uniqueTrades(statements)) {
    const fromBroker = t.realizedPnl !== undefined && s.broker === 'tiger';
    const pnl = fromBroker ? (t.effect === 'Close' ? t.realizedPnl! : undefined) : matched.get(tradeKey(s, t));
    if (pnl === undefined) continue;
    out.push({ ...t, realizedPnl: pnl, value: convert(pnl * (rateTo(s, t.currency) ?? 0), s.baseCurrency), account: accountKey(s), broker: s.broker, source: fromBroker ? 'broker' : 'matched', key: tradeKey(s, t) });
  }
  return out;
}

// Everything that happened to one stock (or corporate-action family), for the detail view.
export interface SymbolActivity { trades: Array<Trade & { value: number; feeValue: number; realized: number | null; source: 'broker' | 'matched' | null; account: string; broker: Broker }>; periods: Array<{ key: string; pnl: number }> }
export function symbolActivity(statements: BrokerStatement[], symbols: string[], convert: Convert = same, period: Period = 'month'): SymbolActivity {
  const wanted = new Set(symbols);
  const closed = new Map(closedTrades(statements, convert).map(c => [c.key, c]));
  const trades = uniqueTrades(statements).filter(({ t }) => wanted.has(t.symbol)).map(({ s, t }) => {
    const c = closed.get(tradeKey(s, t));
    const rate = rateTo(s, t.currency) ?? 0;
    return { ...t, value: convert(t.amount * rate, s.baseCurrency), feeValue: convert((t.fee ?? 0) * rate, s.baseCurrency), realized: c ? c.value : null, source: c ? c.source : null, account: accountKey(s), broker: s.broker };
  });
  const perf = symbolPerformance(statements, convert, period).find(x => (x.members ?? [x.symbol]).some(m => wanted.has(m)));
  return { trades, periods: perf?.byPeriod ?? [] };
}

export interface ClosedTradeStats { count: number; wins: number; losses: number; flat: number; winRate: number; grossWin: number; grossLoss: number; avgWin: number; avgLoss: number; profitFactor: number | null; expectancy: number; total: number; best: ClosedTrade | null; worst: ClosedTrade | null }
export function closedTradeStats(trades: ClosedTrade[]): ClosedTradeStats {
  const wins = trades.filter(t => t.value > 0.005), losses = trades.filter(t => t.value < -0.005);
  const grossWin = wins.reduce((a, t) => a + t.value, 0), grossLoss = -losses.reduce((a, t) => a + t.value, 0);
  const total = trades.reduce((a, t) => a + t.value, 0);
  const decided = wins.length + losses.length;
  return {
    count: trades.length, wins: wins.length, losses: losses.length, flat: trades.length - decided,
    winRate: decided ? wins.length / decided : 0, grossWin, grossLoss,
    avgWin: wins.length ? grossWin / wins.length : 0, avgLoss: losses.length ? -grossLoss / losses.length : 0,
    profitFactor: grossLoss ? grossWin / grossLoss : null, expectancy: trades.length ? total / trades.length : 0, total,
    best: trades.reduce<ClosedTrade | null>((b, t) => !b || t.value > b.value ? t : b, null),
    worst: trades.reduce<ClosedTrade | null>((b, t) => !b || t.value < b.value ? t : b, null),
  };
}
