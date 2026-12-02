import { num, toRows, type BrokerStatement, type CashBlock, type CashEntry, type Cell, type FeeLine, type Position, type SummaryLine, type Trade } from './brokerStatementParser';

// Webull Securities (Singapore) monthly statements, into the same shape as moomoo's and Tiger's.
// Kept: figures only. Not kept: name, address, bank account numbers, or the account number beyond
// its last 4 characters.
//
//   Net Account Value (opening/closing)   -> balances
//   Cash Report Summary per currency      -> cash blocks and summary (deposits/withdrawals dated)
//   Trade Records (Comm/Fee/Tax + GST)    -> trades and fee lines (profit is matched FIFO later)
//   Portfolio Summary (end holdings)      -> positions (start holdings come from the previous month)
//   Base Currency Rate (e.g. USD/SGD)     -> rates

type Row = { page: number; y: number; cells: Cell[] };
const CCY = /^[A-Z]{3}$/;
const DMY = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const iso = (dmy: string) => { const m = dmy.match(DMY); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
const isNum = (c: Cell) => num(c.s) !== null;
const HEADINGS = /^(NET ACCOUNT VALUE.*|CASH REPORT SUMMARY|TRADE RECORDS|PORTFOLIO SUMMARY|DEPOSIT & WITHDRAWAL RECORDS|CURRENCY EXCHANGE RECORDS|DIVIDEND RECORDS|INTEREST RECORDS|CORPORATE ACTION.*|FEE RECORDS|OTHER RECORDS|NOTES)$/;

export const isWebullStatement = (cells: Cell[]) => cells.some(c => /Webull Securities/i.test(c.s)) && cells.some(c => /Monthly Account Statement|Daily Account Statement/i.test(c.s));

export function parseWebullStatement(cells: Cell[], fileName = ''): BrokerStatement {
  const rows: Row[] = toRows(cells);
  const all = rows.map(r => r.cells.map(c => c.s).join(' ')).join('\n');
  const period = all.match(/Period:\s*(\d{2}\/\d{2}\/\d{4})\s*-\s*(\d{2}\/\d{2}\/\d{4})/);
  if (!period) throw new Error('This does not look like a Webull statement (no statement period).');
  // Webull prints the end date first; sort to be safe.
  const [startDate, endDate] = [iso(period[1]), iso(period[2])].sort();
  const accountNo = (all.match(/Account No\.\s*:\s*([A-Z0-9]+)/)?.[1] || '');
  const accountLast4 = accountNo.replace(/[^0-9A-Z]/g, '').slice(-4);
  const baseCurrency = all.match(/Base Currency\s*:\s*([A-Z]{3})/)?.[1] || '';
  const accountType = (all.match(/Account Type\s*:\s*([A-Z]+)/)?.[1] || 'Securities');
  if (!accountLast4 || !CCY.test(baseCurrency)) throw new Error('The account number or base currency could not be read from this Webull statement.');
  const category = accountType.charAt(0) + accountType.slice(1).toLowerCase();

  // Rates: "USD/SGD = 1.35" means 1 USD = 1.35 SGD.
  const rates: Record<string, number> = { [baseCurrency]: 1 };
  for (const m of all.matchAll(/([A-Z]{3})\/([A-Z]{3})\s*=\s*([\d.]+)/g)) if (m[2] === baseCurrency) rates[m[1]] = Number(m[3]);

  // Sections in reading order.
  let section = 'Header', sub = '', currency = '';
  const tagged: Array<{ section: string; sub: string; currency: string; row: Row }> = [];
  for (const row of rows) {
    const first = row.cells[0]?.s || '';
    if (row.cells.length === 1 && HEADINGS.test(first)) { section = first; sub = ''; currency = ''; continue; }
    if (row.cells.length === 1 && /^(Stocks|Options|Mutual Funds|Deposits|Withdrawals)$/.test(first)) { sub = first; continue; }
    if (row.cells.length === 1 && /^Currency: [A-Z]{3}$/.test(first)) { currency = first.slice(-3); continue; }
    if (/^(Page|Webull Securities|182 Cecil|Frasers Tower|Singapore 069547|GST Number)/.test(first)) continue;
    tagged.push({ section, sub, currency, row });
  }
  const inSection = (re: RegExp, s?: string) => tagged.filter(t => re.test(t.section) && (s === undefined || t.sub === s));

  // Net account value.
  const navRows = inSection(/^NET ACCOUNT VALUE/).map(t => t.row);
  const navHeader = navRows.find(r => r.cells.some(c => c.s === 'Total Value'))?.cells || [];
  const navLine = (label: string) => {
    const row = navRows.find(r => r.cells[0]?.s === label);
    const out: Record<string, number> = {};
    row?.cells.filter(isNum).forEach(c => { const col = [...navHeader].sort((a, b) => Math.abs(a.x - c.x) - Math.abs(b.x - c.x))[0]; if (col) out[col.s] = num(c.s)!; });
    return out;
  };
  const open = navLine('Opening'), close = navLine('Closing');
  const holdingsValue = (v: Record<string, number>) => (v['Market Value (Stocks)'] ?? 0) + (v['Market Value (Options)'] ?? 0) + (v['Market Value (Mutual Funds)'] ?? 0) + (v['Market Value (Moneybull)'] ?? 0);

  // Cash report: one row per item, a column per currency (the last column is the SGD total).
  const cashRows = inSection(/^CASH REPORT SUMMARY$/).map(t => t.row);
  const ccyHeader = cashRows.find(r => r.cells.length >= 2 && r.cells.every(c => CCY.test(c.s) || /^Total/.test(c.s)))?.cells.filter(c => CCY.test(c.s)) || [];
  const lines = new Map<string, Record<string, number>>();
  for (const r of cashRows) {
    const label = r.cells[0]?.s || '';
    if (!label || isNum(r.cells[0]) || CCY.test(label)) continue;
    const byCurrency: Record<string, number> = {};
    r.cells.filter(isNum).forEach(c => { const col = [...ccyHeader].sort((a, b) => Math.abs(a.x - c.x) - Math.abs(b.x - c.x))[0]; if (col && Math.abs(col.x - c.x) < 60) byCurrency[col.s] = num(c.s)!; });
    lines.set(label, byCurrency);
  }

  // Dated deposits and withdrawals (bank account numbers are not kept).
  const moves: Array<{ date: string; amount: number; currency: string; bank: string }> = [];
  for (const t of inSection(/^DEPOSIT & WITHDRAWAL RECORDS$/)) {
    const r = t.row;
    if (!DMY.test(r.cells[0]?.s || '')) continue;
    // A bank name such as "DBS" looks like a currency code: only codes this statement uses count.
    const known = (code: string) => code in rates || ccyHeader.some(c => c.s === code);
    const ccy = [...r.cells].reverse().find(c => CCY.test(c.s) && known(c.s))?.s || baseCurrency;
    const amount = num(r.cells.filter(isNum).at(-1)?.s || '') ?? 0;
    const bank = r.cells.find((c, i) => i > 0 && !isNum(c) && !(CCY.test(c.s) && known(c.s)) && !/^\d{6,}$/.test(c.s))?.s || '';
    moves.push({ date: iso(r.cells[0].s), amount: t.sub === 'Withdrawals' ? -Math.abs(amount) : amount, currency: ccy, bank });
  }

  const currencies = ccyHeader.map(c => c.s);
  const skip = /^(Opening Cash|Closing Cash|Closing Cash \(Settled\)|Deposits|Withdrawals)$/;
  const cash: CashBlock[] = currencies.map(ccy => {
    const get = (label: string) => lines.get(label)?.[ccy];
    const entries: CashEntry[] = [...lines].filter(([label, v]) => !skip.test(label) && v[ccy]).map(([label, v]) => ({ date: null, type: label === 'GST' ? 'Trading GST' : label, amount: v[ccy], comment: '' }));
    moves.filter(m => m.currency === ccy).forEach(m => entries.push({ date: m.date, type: m.amount < 0 ? 'Withdrawal' : 'Deposit', amount: m.amount, comment: m.bank }));
    return { currency: ccy, starting: get('Opening Cash') ?? 0, ending: get('Closing Cash') ?? 0, settled: get('Closing Cash (Settled)') ?? null, unsettled: null, entries, total: entries.reduce((s, e) => s + e.amount, 0) };
  }).filter(b => b.starting || b.ending || b.entries.length);
  const cashSummary: SummaryLine[] = [...lines].filter(([label]) => !/^(Opening Cash|Closing Cash|Closing Cash \(Settled\))$/.test(label))
    .map(([label, byCurrency]) => ({ label, byCurrency: Object.fromEntries(Object.entries(byCurrency).filter(([, v]) => v)) }))
    .filter(l => Object.keys(l.byCurrency).length);

  // Trades: the symbol is on the line above the data row, the company name on the line below.
  const tradeRows = inSection(/^TRADE RECORDS$/);
  const trades: Trade[] = [];
  tradeRows.forEach((t, i) => {
    const r = t.row;
    const dateCell = r.cells.find(c => DMY.test(c.s));
    const side = r.cells.find(c => /^(BUY|SELL)$/.test(c.s))?.s;
    if (!dateCell || !side) return;
    const above = tradeRows[i - 1]?.row, below = tradeRows[i + 1]?.row;
    const symbol = above && above.cells.length === 1 ? above.cells[0].s : '';
    const name = below && below.cells.length === 1 ? below.cells[0].s : symbol;
    // Quantity, price, gross, net, comm/fee/tax, GST (after the dates and side).
    const nums = r.cells.filter(c => isNum(c) && c.x > (r.cells.find(x => x.s === side)?.x ?? 0)).map(c => num(c.s)!);
    if (nums.length < 6) return;
    const [quantity, price, gross, , comm, gst] = nums;
    const time = r.cells.find(c => /^\d{2}:\d{2}:\d{2}/.test(c.s))?.s.slice(0, 8) || '';
    trades.push({
      side: side === 'BUY' ? 'Buy' : 'Sell', effect: null, symbol, name: name || symbol,
      exchange: r.cells.filter(c => !isNum(c)).at(-1)?.s || '', currency: t.currency || 'USD',
      date: iso(dateCell.s), time, price, quantity, amount: gross, fee: -(comm + gst),
    });
  });
  const groups = new Map<string, FeeLine>();
  for (const t of trades) {
    const key = `${t.side}|${t.currency}`;
    const line = groups.get(key) || { side: t.side, currency: t.currency, totalFee: 0, transactions: 0, orders: 0, amount: 0, netAmount: 0, fees: {} };
    line.totalFee += t.fee ?? 0; line.transactions += 1; line.orders += 1; line.amount += t.amount;
    line.netAmount += t.side === 'Sell' ? t.amount - (t.fee ?? 0) : -(t.amount + (t.fee ?? 0));
    groups.set(key, line);
  }
  // Comm/Fee/Tax and GST per side.
  tradeRows.forEach(t => {
    const r = t.row; const side = r.cells.find(c => /^(BUY|SELL)$/.test(c.s))?.s;
    if (!side) return;
    const nums = r.cells.filter(c => isNum(c) && c.x > (r.cells.find(x => x.s === side)?.x ?? 0)).map(c => num(c.s)!);
    const line = groups.get(`${side === 'BUY' ? 'Buy' : 'Sell'}|${t.currency || 'USD'}`);
    if (!line || nums.length < 6) return;
    line.fees.commission = (line.fees.commission || 0) - nums[4];
    line.fees.gst = (line.fees.gst || 0) - nums[5];
  });
  const round = (v: number) => Math.round(v * 100) / 100;
  const feeLines = [...groups.values()].map(l => ({ ...l, totalFee: round(l.totalFee), amount: round(l.amount), netAmount: round(l.netAmount), fees: Object.fromEntries(Object.entries(l.fees).map(([k, v]) => [k, round(v!)])) }));

  // Holdings at the end (value = quantity x closing price x multiplier).
  const holdRows = inSection(/^PORTFOLIO SUMMARY$/);
  const positions: Position[] = [];
  holdRows.forEach((t, i) => {
    const r = t.row;
    const nums = r.cells.filter(isNum);
    if (nums.length < 6 || r.cells[0] && !isNum(r.cells[0])) return;
    const above = holdRows[i - 1]?.row, below = holdRows[i + 1]?.row;
    const symbol = above && above.cells.length === 1 ? above.cells[0].s : '';
    const [quantity, multi, avg, , close, unrealized] = nums.map(c => num(c.s)!);
    const ccy = r.cells.find(c => CCY.test(c.s))?.s || 'USD';
    const marketValue = quantity * close * (multi || 1);
    positions.push({ symbol, name: below && below.cells.length === 1 ? below.cells[0].s : symbol, exchange: r.cells.filter(c => !isNum(c)).at(-1)?.s || '', currency: ccy, quantity, close, marketValue, fxRate: rates[ccy] ?? 0, baseValue: marketValue * (rates[ccy] ?? 0), costPrice: avg, unrealizedPnl: unrealized });
  });

  const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000;
  const kind: BrokerStatement['kind'] = days < 1 ? 'daily' : days <= 31 ? 'monthly' : 'period';
  const month = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const startHoldings = holdingsValue(open);
  return {
    id: `webull:${accountLast4}:${kind}:${startDate}:${endDate}`,
    broker: 'webull', kind, accountName: `${category} Account (${accountLast4})`, accountLast4, accountType: category, baseCurrency,
    periodLabel: kind === 'monthly' ? month(endDate) : kind === 'daily' ? endDate : `${month(startDate)} – ${month(endDate)}`, startDate, endDate,
    nav: close['Total Value'] ?? 0, assetsInTransit: 0, portfolioValue: holdingsValue(close),
    cashBalance: (close['Total Cash'] ?? 0) + (close['Accrued Interest'] ?? 0) + (close['Accrued Dividend'] ?? 0),
    navStart: { date: startDate, total: open['Total Value'] ?? 0, byCurrency: {} },
    navEnd: { date: endDate, total: close['Total Value'] ?? 0, byCurrency: Object.fromEntries(Object.entries(rates).map(([c, rate]) => [c, { amount: cash.find(b => b.currency === c)?.ending ?? 0, rate }])) },
    cashSummary, positionChanges: startHoldings === 0 ? positions.map(p => ({ symbol: p.symbol, label: p.name, byCurrency: { [p.currency]: p.marketValue } })) : [],
    trades, feeLines, cash, borrowing: [], positions, startStockValue: startHoldings,
    fileName: fileName.split(accountNo).join(`…${accountLast4}`).slice(0, 160), importedAt: new Date().toISOString(),
  };
}
