import { num, toRows, type BrokerStatement, type CashBlock, type CashEntry, type Cell, type CorporateAction, type FeeLine, type InKindTransfer, type Position, type SummaryLine, type Trade } from './brokerStatementParser';

// Tiger Brokers (Singapore) statements, for any period (daily, monthly or a custom range such as a
// year), into the same shape as moomoo's so every chart works the same. Like the moomoo parser it
// keeps only figures: no name or address, and only the last 4 digits of the account number.
//
// What Tiger prints, and where it goes:
//   Account Overview (cash, stock, funds in transit, accruals; start and end) -> balances
//   Cash Report per currency                     -> cash blocks and the cash summary
//   Trades > Stock (comm + GST + realized P/L)   -> trades and fee lines
//   Deposits & Withdrawals, Allowance (rebates)  -> dated cash entries
//   Transfer (shares moved in or out)            -> in-kind transfers (count like deposits)
//   Holdings (end only)                          -> positions
//   Base Currency Exchange Rate                  -> rates to the base currency

type Row = { page: number; y: number; cells: Cell[] };
const HEADINGS = new Set(['Account Information', 'Account Overview', 'Cash Report', 'Transfer', 'Trades', 'Deposits & Withdrawals', 'Holdings', 'Others', 'Allowance', 'Corporate Actions', 'Financial Instrument Information', 'Base Currency Exchange Rate', 'Notes:', 'Dividends', 'Interest', 'Fees']);
const SUBHEADINGS = /^(Currency: .+|Forex|Stock|Options|Funds|Futures|Bonds|Note:)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(\d{2}:\d{2}:\d{2})/;
const CCY = /^[A-Z]{3}$/;
const isNum = (c: Cell) => num(c.s) !== null;
const numbers = (row: Row) => row.cells.filter(isNum).map(c => num(c.s)!);

export const isTigerStatement = (cells: Cell[]) => cells.some(c => /Tiger Brokers/i.test(c.s)) && cells.some(c => /Statement Period/i.test(c.s));

export function parseTigerStatement(cells: Cell[], fileName = ''): BrokerStatement {
  const all = toRows(cells);
  const text = (row: Row) => row.cells.map(c => c.s).join(' ');
  const period = all.map(text).join('\n').match(/Statement Period:\s*(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})/);
  if (!period) throw new Error('This does not look like a Tiger Brokers statement (no statement period).');
  const [startDate, endDate] = [period[1], period[2]];
  const rows = all.filter(row => !/^Tiger Brokers/.test(row.cells[0]?.s || '') && !/^This statement also serves/.test(row.cells[0]?.s || '') && !/^(Address:|GST registration|Statement Issuance|Statement Period)/.test(row.cells.at(-1)?.s || ''));

  // Sections and sub-sections, in reading order.
  const sections: Array<{ name: string; sub: string; rows: Row[] }> = [];
  let name = 'Header', sub = '';
  for (const row of rows) {
    const first = row.cells[0]?.s || '';
    if (row.cells.length === 1 && HEADINGS.has(first)) { name = first; sub = ''; continue; }
    if (row.cells.length === 1 && SUBHEADINGS.test(first)) { sub = first; continue; }
    sections.push({ name, sub, rows: [row] });
  }
  const section = (n: string, s?: string) => sections.filter(x => x.name === n && (s === undefined || x.sub === s)).map(x => x.rows[0]);

  // Account number, category and base currency.
  const info = section('Account Information');
  const header = info.find(r => r.cells[0]?.s === 'Account');
  const values = header ? info[info.indexOf(header) + 1] : undefined;
  const accountNumber = (values?.cells[0]?.s || '').replace(/\D/g, '');
  const baseCurrency = values?.cells.at(-1)?.s || '';
  const category = values && values.cells.length >= 3 ? values.cells.at(-2)!.s : 'Securities';
  if (!accountNumber || !CCY.test(baseCurrency)) throw new Error('The account number or base currency could not be read from this Tiger statement.');
  const accountLast4 = accountNumber.slice(-4);

  // Account overview: cash, stock, in transit and accruals at the start and end.
  const overview = section('Account Overview');
  const columns = overview.find(r => r.cells.some(c => c.s === 'Total'))?.cells || [];
  const overviewRow = (label: RegExp) => {
    const row = overview.find(r => label.test(r.cells[0]?.s || ''));
    const out: Record<string, number> = {};
    row?.cells.filter(isNum).forEach(c => { const col = [...columns].sort((a, b) => Math.abs(a.x - c.x) - Math.abs(b.x - c.x))[0]; if (col) out[col.s] = num(c.s)!; });
    return out;
  };
  const begin = overviewRow(/^Beginning/), end = overviewRow(/^End/);

  // Exchange rates: units of the base currency per unit of each currency, at the end date.
  const rates: Record<string, number> = { [baseCurrency]: 1 };
  section('Base Currency Exchange Rate').forEach(r => { const c = r.cells[0]?.s || ''; const v = num(r.cells.at(-1)?.s || ''); if (CCY.test(c) && v) rates[c] = v; });

  // Cash report per currency (the base-currency summary is a total of these).
  const blocks = new Map<string, { lines: Array<[string, number]> }>();
  for (const x of sections.filter(x => x.name === 'Cash Report' && /^Currency: /.test(x.sub))) {
    const currency = x.sub.replace('Currency: ', '');
    if (!CCY.test(currency)) continue;
    const row = x.rows[0];
    const label = row.cells[0]?.s || '';
    const value = numbers(row)[0];
    if (value === undefined || /^(Total|Securities)$/.test(label)) continue;
    const block = blocks.get(currency) || { lines: [] };
    block.lines.push([label, value]);
    blocks.set(currency, block);
  }

  // Dated money movements.
  const dated = (rowsOf: Row[]) => rowsOf.filter(r => DATE.test(r.cells[0]?.s || '')).map(r => {
    const currency = r.cells.find(c => CCY.test(c.s) && c !== r.cells[0])?.s || baseCurrency;
    const amount = numbers(r).at(-1) ?? 0;
    const description = r.cells.slice(1).filter(c => !isNum(c) && !CCY.test(c.s)).map(c => c.s).join(' ');
    return { date: r.cells[0].s, description, amount, currency };
  });
  const deposits = dated(section('Deposits & Withdrawals'));
  const allowances = dated(section('Allowance'));
  // "Others": GST already counted with each trade appears here with an amount of 0; anything
  // with an amount is a separate fee or charge.
  const others = section('Others').filter(r => DATE.test(r.cells[0]?.s || '')).map(r => {
    const nums = numbers(r);
    const currency = r.cells.find(c => CCY.test(c.s))?.s || baseCurrency;
    return { date: r.cells[0].s, description: r.cells.slice(1).filter(c => !isNum(c) && !CCY.test(c.s)).map(c => c.s).join(' '), amount: nums[0] ?? 0, gst: nums[1] ?? 0, currency };
  }).filter(o => o.amount !== 0);

  // Cash blocks: the report's lines, with deposits, withdrawals and rebates replaced by their
  // dated entries (same totals, but with dates).
  const datedTypes = /^(Deposits|Withdrawals|Allowance|Other Fees)$/;
  const cash: CashBlock[] = [...blocks].map(([currency, { lines }]) => {
    const line = (label: RegExp) => lines.find(([l]) => label.test(l))?.[1];
    const entries: CashEntry[] = lines.filter(([l]) => !/^(Starting Cash|Ending Cash|Ending Settled Cash)$/.test(l) && !datedTypes.test(l))
      .map(([l, v]) => ({ date: null, type: l === 'GST' ? 'Trading GST' : l, amount: v, comment: '' }));
    deposits.filter(d => d.currency === currency).forEach(d => entries.push({ date: d.date, type: d.amount < 0 ? 'Withdrawal' : 'Deposit', amount: d.amount, comment: d.description }));
    allowances.filter(d => d.currency === currency).forEach(d => entries.push({ date: d.date, type: 'Rebate', amount: d.amount, comment: d.description }));
    others.filter(d => d.currency === currency).forEach(d => entries.push({ date: d.date, type: d.description || 'Other fee', amount: d.amount + d.gst, comment: d.gst ? `incl. GST ${d.gst}` : '' }));
    const total = entries.reduce((sum, e) => sum + e.amount, 0);
    return { currency, starting: line(/^Starting Cash$/) ?? 0, ending: line(/^Ending Cash$/) ?? 0, settled: line(/^Ending Settled Cash$/) ?? null, unsettled: null, entries, total };
  });
  // Cash summary by type, as moomoo's "+ Changes in Cash".
  const summary = new Map<string, Record<string, number>>();
  for (const [currency, { lines }] of blocks) for (const [label, value] of lines) {
    if (/^(Starting Cash|Ending Cash|Ending Settled Cash)$/.test(label) || !value) continue;
    const byCurrency = summary.get(label) || {};
    byCurrency[currency] = (byCurrency[currency] || 0) + value;
    summary.set(label, byCurrency);
  }
  const cashSummary: SummaryLine[] = [...summary].map(([label, byCurrency]) => ({ label, byCurrency }));

  // Company names, from the instrument list.
  const names = new Map<string, string>();
  const instruments: Record<string, string[]> = {};
  section('Financial Instrument Information', 'Stock').forEach(r => {
    const sym = r.cells[0]?.s; const desc = r.cells.find((c, i) => i > 0 && !isNum(c))?.s;
    if (!sym || !desc || sym === 'Symbol') return;
    if (!names.has(sym)) names.set(sym, desc);
    (instruments[sym] ||= []).includes(desc) || instruments[sym].push(desc);
  });

  // Corporate actions: quantity and amount are told apart by their column.
  const caRows = section('Corporate Actions');
  const caHeader = caRows.find(r => r.cells[0]?.s === 'Symbol')?.cells || [];
  const colX = (label: string) => caHeader.find(c => c.s === label)?.x;
  const corporateActions: CorporateAction[] = caRows.filter(r => DATE.test(r.cells[1]?.s || '')).map(r => {
    const cell = (label: string) => { const x = colX(label); return x === undefined ? undefined : r.cells.filter(isNum).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x)).find(c => Math.abs(c.x - x) < 60); };
    const qty = cell('Quantity'), amount = cell('Amount');
    return { symbol: r.cells[0].s, date: r.cells[1].s, currency: r.cells.find(c => CCY.test(c.s))?.s || baseCurrency, description: r.cells.filter((c, i) => i > 1 && !isNum(c) && !CCY.test(c.s)).map(c => c.s).join(' '), quantity: qty && qty !== amount ? num(qty.s) : null, amount: amount ? num(amount.s) : null };
  });

  // Stock trades. Dates sit on the line above a row (or at the bottom of the previous page),
  // times on the row itself or the line below.
  const tradeRows = sections.filter(x => x.name === 'Trades' && x.sub === 'Stock').map(x => x.rows[0]);
  const trades: Trade[] = [];
  let lastDate = '';
  tradeRows.forEach((row, i) => {
    const date = row.cells.find(c => DATE.test(c.s));
    if (date && row.cells.length === 1) { lastDate = date.s; return; }
    const symbol = row.cells[0]?.s || '';
    if (!symbol || symbol === 'Symbol' || /^Total/.test(symbol)) return;
    const nums = row.cells.filter(c => isNum(c) && c.x > 300).map(c => num(c.s)!);
    if (nums.length < 6) return;
    // Quantity, price, amount, [accrued interest], comm/fee, GST, realized P/L.
    const [quantity, price, amount] = nums;
    const [commission, gst, realized] = nums.slice(-3);
    const time = row.cells.find(c => TIME.test(c.s))?.s.match(TIME)?.[1] || tradeRows[i + 1]?.cells.find(c => TIME.test(c.s))?.s.match(TIME)?.[1] || '';
    trades.push({
      side: quantity < 0 ? 'Sell' : 'Buy', effect: realized !== 0 ? 'Close' : 'Open', symbol, name: names.get(symbol) || symbol,
      exchange: row.cells.find(c => /^(US|HK|SG|CN|AU|JP)$/.test(c.s))?.s || '', currency: row.cells.filter(c => CCY.test(c.s)).at(-1)?.s || baseCurrency,
      date: date?.s || lastDate, time, price, quantity: Math.abs(quantity), amount: Math.abs(amount),
      fee: -(commission + gst), realizedPnl: realized,
    });
  });

  // Fee totals per side and currency, built from the trades (Tiger prints one grand total).
  const feeGroups = new Map<string, FeeLine>();
  for (const t of trades) {
    const key = `${t.side}|${t.currency}`;
    const line = feeGroups.get(key) || { side: t.side, currency: t.currency, totalFee: 0, transactions: 0, orders: 0, amount: 0, netAmount: 0, fees: {} };
    line.totalFee += t.fee ?? 0; line.transactions += 1; line.orders += 1; line.amount += t.amount;
    line.netAmount += t.side === 'Sell' ? t.amount - (t.fee ?? 0) : -(t.amount + (t.fee ?? 0));
    feeGroups.set(key, line);
  }
  // Commission and GST per side, from the trade rows.
  tradeRows.forEach(row => {
    const symbol = row.cells[0]?.s || '';
    if (!symbol || /^Total|Symbol/.test(symbol)) return;
    const nums = row.cells.filter(c => isNum(c) && c.x > 300).map(c => num(c.s)!);
    if (nums.length < 6) return;
    const [commission, gst] = nums.slice(-3);
    const line = feeGroups.get(`${nums[0] < 0 ? 'Sell' : 'Buy'}|${row.cells.filter(c => CCY.test(c.s)).at(-1)?.s || baseCurrency}`);
    if (!line) return;
    line.fees.commission = (line.fees.commission || 0) - commission;
    line.fees.gst = (line.fees.gst || 0) - gst;
  });
  const round = (v: number) => Math.round(v * 100) / 100;
  const feeLines = [...feeGroups.values()].map(l => ({ ...l, totalFee: round(l.totalFee), amount: round(l.amount), netAmount: round(l.netAmount), fees: Object.fromEntries(Object.entries(l.fees).map(([k, v]) => [k, round(v!)])) }));

  // Holdings at the end.
  const positions: Position[] = section('Holdings', 'Stock').filter(r => !/^(Symbol|Total)/.test(r.cells[0]?.s || '') && numbers(r).length >= 5).map(r => {
    const [quantity, , cost, close, value, unrealized] = numbers(r);
    const symbol = r.cells[0].s;
    const currency = r.cells.filter(c => CCY.test(c.s)).at(-1)?.s || baseCurrency;
    return { symbol, name: names.get(symbol) || symbol, exchange: '', currency, quantity, close, marketValue: value, fxRate: rates[currency] ?? 0, baseValue: value * (rates[currency] ?? 0), costPrice: cost, unrealizedPnl: unrealized };
  });

  // Shares transferred in or out.
  const inKind: InKindTransfer[] = section('Transfer').filter(r => r.cells[0]?.s === 'Stock').map(r => {
    const out = r.cells.some(c => /OUT$/.test(c.s));
    const nums = numbers(r).filter((_, i, all) => i >= all.length - 4); // qty, fee qty, cost, market value
    const [quantity, , , value] = nums;
    return { date: (r.cells.find(c => /^\d{4}-\d{2}-\d{2}/.test(c.s))?.s || '').slice(0, 10), symbol: r.cells[1]?.s || '', quantity: out ? -quantity : quantity, value: out ? -value : value, currency: r.cells.filter(c => CCY.test(c.s)).at(-1)?.s || baseCurrency };
  });

  const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000;
  const kind: BrokerStatement['kind'] = days <= 1 ? 'daily' : days <= 31 ? 'monthly' : 'period';
  const month = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const byCurrency = Object.fromEntries(Object.entries(rates).map(([ccy, rate]) => [ccy, { amount: cash.find(b => b.currency === ccy)?.ending ?? 0, rate }]));
  return {
    id: `tiger:${accountLast4}:${kind}:${startDate}:${endDate}`,
    broker: 'tiger', kind, accountName: `${category} Account (${accountLast4})`, accountLast4, accountType: category, baseCurrency,
    periodLabel: kind === 'daily' ? endDate : kind === 'monthly' ? month(endDate) : `${month(startDate)} – ${month(endDate)}`,
    startDate, endDate,
    nav: end.Total ?? 0, assetsInTransit: end['Funds in Transit'] ?? 0, portfolioValue: end.Stock ?? 0,
    cashBalance: (end.Cash ?? 0) + (end['Interest Accruals'] ?? 0) + (end['Dividend Accruals'] ?? 0),
    navStart: { date: startDate, total: begin.Total ?? 0, byCurrency: {} }, navEnd: { date: endDate, total: end.Total ?? 0, byCurrency },
    cashSummary, positionChanges: (begin.Stock ?? 0) === 0 ? positions.map(p => ({ symbol: p.symbol, label: p.name, byCurrency: { [p.currency]: p.marketValue } })) : [],
    trades, feeLines, cash, borrowing: [], positions, inKind, startStockValue: begin.Stock ?? 0, corporateActions, instruments,
    fileName: fileName.split(accountNumber).join(`…${accountLast4}`).slice(0, 160), importedAt: new Date().toISOString(),
  };
}
