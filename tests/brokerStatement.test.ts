import assert from 'node:assert/strict';
import test from 'node:test';
import { dividendTransactions, statementDividends, tickerKey } from '../services/statementDividends';
import { missingMonths, nonOverlapping, performance, profitBridge, statementPnl, symbolPerformance } from '../services/brokerStatementParser';
import { analyseStatement, classifyCash, itemsToCells, monthlyCosts, navHistory, num, parseBrokerStatement, periodCosts, rateSpikes, type Cell } from '../services/brokerStatementParser';

// A made-up statement laid out the way moomoo's PDFs are (positions in PDF points, y grows upward).
// Names, addresses and account numbers are fictional.
const cells: Cell[] = [];
const row = (page: number, y: number, ...items: Array<[number, string]>) => items.forEach(([x, s]) => cells.push({ page, x, y, s }));

// Page 1: header, net asset value, summary tables.
row(1, 576, [669, 'Monthly Statement of Margin Account (1234) - Securities']);
row(1, 569, [776, 'Nov 2026']);
row(1, 554, [44, 'Account Information']);
row(1, 533, [50, 'Name'], [163, 'TEST PERSON'], [427, 'Account Name'], [540, 'Margin Account (1234) - Securities']);
row(1, 514, [50, 'Account Number'], [163, '9999000011111234'], [427, 'Account Type'], [540, 'Margin']);
row(1, 495, [50, 'Address'], [163, '1 Example Street']);
row(1, 474, [50, 'Net Asset Value:10,000.00'], [301, 'Assets in Transit'], [493, 'Portfolio Value'], [683, 'Cash Balance']);
row(1, 466, [50, 'Base Currency: SGD'], [318, '0.00'], [498, '6,000.00'], [686, '4,000.00']);
row(1, 441, [44, 'Changes in Net Asset Value']);
row(1, 421, [54, 'Starting Net Asset Value 20261030']);
row(1, 409, [201, 'SGD'], [306, 'USD']);
row(1, 403, [80, 'Equal to(SGD)']);
row(1, 395, [190, '1,000.00'], [294, '7,000.00']);
row(1, 390, [82, '9,960.00']);
row(1, 383, [168, 'exchange rate :1.000000'], [274, 'exchange rate :1.280000']);
row(1, 364, [54, 'Ending Net Asset Value 20261130']);
row(1, 352, [201, 'SGD'], [306, 'USD']);
row(1, 347, [80, 'Equal to(SGD)']);
row(1, 339, [190, '0.00'], [295, '7,692.31']);
row(1, 334, [82, '10,000.00']);
row(1, 326, [168, 'exchange rate :-'], [275, 'exchange rate :1.300000']);
row(1, 305, [48, '+ Changes in Cash'], [289, 'SGD'], [387, 'USD']);
row(1, 289, [48, 'Buy Amount'], [292, '0.00'], [382, '-1,000.00']);
row(1, 274, [48, 'Buy Fee'], [292, '0.00'], [385, '-2.00']);
row(1, 259, [48, 'Securities Borrowing Interest'], [292, '0.00'], [383, '-50.00']);
row(1, 244, [48, 'Total'], [289, '0.00'], [380, '-1,052.00']);
row(1, 230, [48, '+ Changes in Position Value'], [289, 'SGD'], [387, 'USD']);
row(1, 215, [48, 'TSLA Tesla'], [292, '0.00'], [383, '-30.00']);
row(1, 204, [48, 'SOXL Direxion Daily Semiconductor Bull 3x Shares']);
row(1, 200, [292, '0.00'], [383, '+80.00']);
row(1, 196, [48, 'ETF']);
row(1, 185, [48, 'Total'], [289, '0.00'], [380, '+50.00']);
row(1, 22, [44, 'Preparation Date: 2026/12/01'], [762, 'Page1of3']);
row(1, 10, [44, 'Client Name: TEST PERSON'], [159, 'Account Number: 9999000011111234']);

// Page 2: two trades (one order of two fills), the fee totals, and cash.
row(2, 576, [669, 'Monthly Statement of Margin Account (1234) - Securities']);
row(2, 569, [776, 'Nov 2026']);
row(2, 554, [44, 'Trades - Securities']);
row(2, 535, [50, 'Direction'], [127, 'Symbol'], [211, 'Exchange'], [294, 'Order Capacity'], [378, 'Currency'], [462, 'Date/Time'], [614, 'Price'], [687, 'Quantity'], [768, 'Amount']);
row(2, 514, [127, 'Direxion Daily Semiconductor'], [462, '2026/11/06']);
row(2, 511, [50, 'Buy to Open'], [127, 'Bull 3x Shares ETF'], [211, 'EDGX'], [294, 'Agency'], [378, 'USD'], [607, '50.0000'], [710, '10'], [773, '500.00']);
row(2, 507, [127, 'SOXL'], [462, '17:42:28']);
// This one prints its direction 3 points above its numbers, as some real rows do.
row(2, 485, [50, 'Buy to Open'], [127, 'Direxion Daily Semiconductor'], [462, '2026/11/06']);
row(2, 482, [127, 'Bull 3x Shares ETF'], [211, 'EDGX'], [294, 'Agency'], [378, 'USD'], [607, '50.0000'], [710, '10'], [773, '500.00']);
row(2, 478, [127, 'SOXL'], [462, '17:42:29']);
row(2, 456, [50, 'Subtotal:2.00'], [132, 'Number of Transactions:2'], [214, 'Transaction Amount:1,000.00'], [297, 'Net Transaction Amount:-'], [379, 'Platform Fees:1.80'], [461, 'Settlement Fees:0.04'], [543, 'Consolidated Audit Trail Fees:'], [626, 'Consumption Tax:0.16']);
row(2, 451, [297, '1,002.00'], [543, '0.00']);
row(2, 420, [48, 'USD Total']);
row(2, 405, [79, 'Total of Transaction Fee:2.00'], [169, 'Number of Transactions:2'], [259, 'Number of Orders:1'], [349, 'Transactions Amount:1,000.00'], [439, 'Net Transactions Amount:-'], [529, 'Platform Fees:1.80'], [619, 'Settlement Fees:0.04'], [709, 'Consolidated Audit Trail Fees:0.00']);
row(2, 400, [54, 'Buy'], [439, '1,002.00']);
row(2, 392, [50, 'Consumption Tax:0.16']);
row(2, 360, [44, 'Changes in Cash']);
row(2, 340, [53, 'USD'], [287, 'Date/Time'], [418, 'Type'], [549, 'Amount'], [680, 'Comment']);
row(2, 323, [287, '-'], [418, 'Buy Amount'], [549, '-1,000.00']);
row(2, 316, [53, 'Starting Cash'], [230, '2,000.00']);
row(2, 306, [287, '-'], [418, 'Buy Fee'], [549, '-2.00']);
row(2, 292, [53, 'Ending Cash'], [229, '948.00']);
row(2, 280, [680, 'LOAN FEES']);
row(2, 272, [287, '2026/11/02 20:50:19'], [418, 'Securities Borrowing Interest'], [549, '-50.00'], [680, 'FOR OCT.']);
row(2, 250, [418, 'USD Total'], [549, '-1,052.00']);

// Page 3: borrowing (one wrapped symbol) and ending positions.
row(3, 576, [669, 'Monthly Statement of Margin Account (1234) - Securities']);
row(3, 569, [776, 'Nov 2026']);
row(3, 554, [44, 'Securities Borrowing Overview']);
row(3, 534, [50, 'Date'], [125, 'Symbol'], [200, 'Exchange'], [275, 'Currency'], [391, 'Quantity'], [438, 'Settlement Price'], [505, 'Settlement Amount'], [603, 'Interest Rate'], [707, 'Fees'], [743, 'Month to Date']);
row(3, 514, [50, '2026/11/01'], [125, 'TSLA(Tesla)'], [200, 'US'], [275, 'USD'], [414, '-10'], [474, '400.00'], [543, '4,000.00'], [627, '3.80%'], [710, '0.42'], [778, '0.42']);
row(3, 492, [125, 'TSLA(Tesla)']);
row(3, 488, [50, '2026/11/02'], [200, 'US'], [275, 'USD'], [414, '-10'], [474, '400.00'], [543, '4,000.00'], [627, '3.80%'], [710, '0.42'], [778, '0.84']);
row(3, 466, [125, 'RIOT(Riot']);
row(3, 462, [50, '2026/11/02'], [200, 'US'], [275, 'USD'], [406, '-190'], [479, '21.00'], [543, '3,990.00'], [619, '1174.50%'], [704, '130.17'], [772, '130.17']);
row(3, 458, [125, 'Platforms)']);
row(3, 420, [44, 'Ending Positions']);
row(3, 405, [50, 'Securities']);
row(3, 391, [752, 'Convert to Base']);
row(3, 388, [50, 'Symbol'], [112, 'Exchange'], [175, 'Currency'], [253, 'Settled Quantity'], [310, 'Unsettled Quantity'], [399, 'Quantity'], [459, 'Multiplier'], [513, 'Closing Price'], [639, 'Market Value'], [699, 'Exchange Rate'], [755, 'Currency(SGD)']);
row(3, 370, [50, 'POP MART']);
row(3, 365, [112, 'SEHK'], [175, 'HKD'], [289, '9'], [352, '0'], [415, '9'], [480, '1'], [517, '139.9000'], [647, '1,259.10'], [706, '0.170000'], [773, '214.05']);
row(3, 360, [50, '09992']);
row(3, 340, [50, 'Tesla']);
row(3, 335, [112, 'US'], [175, 'USD'], [285, '-10'], [352, '0'], [411, '-10'], [480, '1'], [518, '413.7300'], [644, '-4,137.30'], [707, '1.300000'], [762, '-5,378.49']);
row(3, 330, [50, 'TSLA']);
row(3, 310, [50, 'Total'], [677, 'Number: 2'], [766, '-5,164.44']);

const statement = parseBrokerStatement(cells, '9999000011111234-6-20261130-1796178820032.pdf');

test('numbers: thousands, signs and percentages; dashes are not numbers', () => {
  assert.equal(num('1,174.50%'), 1174.5);
  assert.equal(num('+9,185.52'), 9185.52);
  assert.equal(num('-'), null);
  assert.equal(num('3x'), null);
});

test('pdf items that touch become one cell', () => {
  const merged = itemsToCells(1, [{ str: 'Platform ', x: 10, y: 100, width: 30 }, { str: 'Fees:0.99', x: 41, y: 100.5, width: 30 }, { str: 'USD', x: 120, y: 100, width: 15 }]);
  assert.deepEqual(merged.map(c => c.s), ['Platform Fees:0.99', 'USD']);
});

test('header: kind, period, base currency, balances; only the last 4 account digits are kept', () => {
  assert.equal(statement.kind, 'monthly');
  assert.equal(statement.accountName, 'Margin Account (1234)');
  assert.equal(statement.accountLast4, '1234');
  assert.ok(!JSON.stringify(statement).includes('9999000011111234'), 'full account number is not stored');
  assert.ok(!JSON.stringify(statement).includes('TEST PERSON'), 'name is not stored');
  assert.equal(statement.fileName, '…1234-6-20261130-…0032.pdf');
  assert.equal(statement.baseCurrency, 'SGD');
  assert.equal(statement.periodLabel, 'Nov 2026');
  assert.deepEqual([statement.startDate, statement.endDate], ['2026-10-30', '2026-11-30']);
  assert.deepEqual([statement.nav, statement.portfolioValue, statement.cashBalance, statement.assetsInTransit], [10000, 6000, 4000, 0]);
  assert.equal(statement.navStart?.total, 9960);
  assert.deepEqual(statement.navEnd?.byCurrency.USD, { amount: 7692.31, rate: 1.3 });
  assert.equal(statement.navEnd?.byCurrency.SGD.rate, null);
});

test('summary tables, including a name that wraps around its numbers', () => {
  assert.deepEqual(statement.cashSummary.map(l => [l.label, l.byCurrency.USD]), [['Buy Amount', -1000], ['Buy Fee', -2], ['Securities Borrowing Interest', -50]]);
  assert.deepEqual(statement.positionChanges.map(l => [l.symbol, l.byCurrency.USD]), [['TSLA', -30], ['SOXL', 80]]);
  assert.equal(statement.positionChanges[1].label, 'Direxion Daily Semiconductor Bull 3x Shares ETF');
});

test('trades: symbol from the wrapped name column, date and time, fee shared across fills', () => {
  assert.equal(statement.trades.length, 2);
  const [first, second] = statement.trades;
  assert.deepEqual([first.side, first.effect, first.symbol, first.exchange, first.currency, first.date, first.time, first.price, first.quantity, first.amount], ['Buy', 'Open', 'SOXL', 'EDGX', 'USD', '2026-11-06', '17:42:28', 50, 10, 500]);
  assert.equal(first.name, 'Direxion Daily Semiconductor Bull 3x Shares ETF');
  assert.equal(second.time, '17:42:29');
  assert.deepEqual([first.fee, second.fee], [1, 1]);
});

test('fee totals as printed, with values that wrapped onto the next line', () => {
  assert.equal(statement.feeLines.length, 1);
  assert.deepEqual(statement.feeLines[0], { side: 'Buy', currency: 'USD', totalFee: 2, transactions: 2, orders: 1, amount: 1000, netAmount: -1002, fees: { platform: 1.8, settlement: 0.04, cat: 0, consumptionTax: 0.16 } });
});

test('cash: balances and entries, with comment lines joined in reading order', () => {
  const usd = statement.cash.find(b => b.currency === 'USD')!;
  assert.deepEqual([usd.starting, usd.ending, usd.total], [2000, 948, -1052]);
  assert.equal(usd.entries.length, 3);
  assert.deepEqual(usd.entries[2], { date: '2026-11-02 20:50:19', type: 'Securities Borrowing Interest', amount: -50, comment: 'LOAN FEES FOR OCT.' });
});

test('borrowing: symbols on the row or wrapped above and below it', () => {
  assert.deepEqual(statement.borrowing.map(d => [d.date, d.symbol, d.rate, d.fee, d.monthToDate]), [['2026-11-01', 'TSLA', 3.8, 0.42, 0.42], ['2026-11-02', 'TSLA', 3.8, 0.42, 0.84], ['2026-11-02', 'RIOT', 1174.5, 130.17, 130.17]]);
  assert.equal(statement.borrowing[2].name, 'Riot Platforms');
});

test('ending positions, including a Hong Kong numeric ticker', () => {
  assert.deepEqual(statement.positions.map(p => [p.symbol, p.name, p.exchange, p.currency, p.quantity, p.marketValue, p.baseValue]), [['09992', 'POP MART', 'SEHK', 'HKD', 9, 1259.1, 214.05], ['TSLA', 'Tesla', 'US', 'USD', -10, -4137.3, -5378.49]]);
});

test('analysis: costs in the base currency, long vs short, spikes', () => {
  const a = analyseStatement(statement);
  assert.equal(a.trading.totalFee.toFixed(2), '2.60'); // USD 2.00 at 1.30
  assert.equal(a.trading.perOrder.toFixed(2), '2.60');
  assert.equal(a.trading.byFee[0].key, 'platform');
  assert.equal(a.borrowing.bySymbol[0].symbol, 'RIOT');
  assert.equal(a.borrowing.total.toFixed(2), (131.01 * 1.3).toFixed(2));
  assert.deepEqual([a.composition.longValue, a.composition.shortValue], [214.05, -5378.49]);
  assert.equal(a.interestCharged[0].base, -65);
  assert.deepEqual(a.missingRates, []);
  assert.deepEqual(rateSpikes([statement]).map(d => d.symbol), ['RIOT']);
});

test('across statements: a daily repeating the monthly is counted once; borrowing paid is not a new cost', () => {
  const daily = { ...statement, id: 'daily', kind: 'daily' as const, startDate: '2026-11-01', endDate: '2026-11-02', nav: 9990, borrowing: statement.borrowing.slice(1), trades: statement.trades.slice(0, 1) };
  const [nov] = monthlyCosts([daily, statement]);
  assert.equal(nov.month, '2026-11');
  assert.equal(nov.complete, true);
  assert.equal(monthlyCosts([daily])[0].complete, false);
  assert.equal(nov.orders, 2);
  assert.equal(nov.borrowDays, 3);
  assert.equal(nov.tradingFees.toFixed(2), '2.60');
  assert.equal(nov.borrowPaid, 65);
  assert.equal(nov.total.toFixed(2), (2.6 + 131.01 * 1.3).toFixed(2));
  assert.deepEqual(navHistory([statement, daily]).map(p => [p.date, p.nav]), [['2026-11-02', 9990], ['2026-11-30', 10000]]);
});

test('other PDFs are refused', () => {
  assert.throws(() => parseBrokerStatement([{ page: 1, x: 10, y: 500, s: 'Bank statement' }]), /moomoo/);
});

test('cash kinds: dividends, their fees and GST hide under Corporate Action / Asset Adjustment', () => {
  const kind = (type: string, comment: string, amount: number) => classifyCash({ type, comment, amount });
  assert.equal(kind('Corporate Action', 'FUTU 35.00000000 SHARES DIVIDENDS 2.59999999 USD PER SHARE', 91), 'dividend');
  assert.equal(kind('Corporate Action', 'FUTU DIVIDEND FEE -0.04999999 USD PER SHARE', -1.75), 'dividendFee');
  assert.equal(kind('Asset Adjustment', 'GST - FUTU DIVIDEND FEE - 0.04999999 USD PER SHARE', -0.16), 'gst');
  assert.equal(kind('Corporate Action', 'CHA 210.00000000 SHARES ADR FEE -0.02000000 USD PER SHARE', -4.2), 'adrFee');
  assert.equal(kind('Corporate Action', 'AAPL DIVIDEND WITHHOLDING TAX', -3), 'withholdingTax');
  assert.equal(kind('Securities Borrowing Interest', 'Loan Fees In Oct.', -412.55), 'borrowInterest');
  assert.equal(kind('Coupon', 'Trading Cash Coupon', 20), 'coupon');
  assert.equal(kind('Buy Fee', '', -2), 'trade');
});

test('dividends count as income; their fees as other fees; by day, month and year', () => {
  const withDividend = { ...statement, cash: statement.cash.map(b => b.currency !== 'USD' ? b : { ...b, entries: [...b.entries,
    { date: '2026-11-20 08:00:00', type: 'Corporate Action', amount: 91, comment: 'FUTU 35.00000000 SHARES DIVIDENDS 2.59999999 USD PER SHARE' },
    { date: '2026-11-20 08:00:00', type: 'Corporate Action', amount: -1.75, comment: 'FUTU DIVIDEND FEE -0.04999999 USD PER SHARE' }] }) };
  const a = analyseStatement(withDividend);
  assert.equal(a.income.dividends.toFixed(2), (91 * 1.3).toFixed(2));
  assert.deepEqual(a.income.bySymbol.map(d => d.symbol), ['FUTU']);
  assert.equal(a.otherFees.total.toFixed(2), (1.75 * 1.3).toFixed(2));
  assert.ok(a.cashFlows.some(l => l.label === 'Dividends'));
  const [month] = periodCosts([withDividend], 'month');
  assert.equal(month.dividends.toFixed(2), (91 * 1.3).toFixed(2));
  assert.equal(month.otherFees.toFixed(2), (1.75 * 1.3).toFixed(2));
  const [year] = periodCosts([withDividend], 'year');
  assert.deepEqual([year.month, year.complete], ['2026', true]);
  assert.deepEqual(periodCosts([withDividend], 'day').map(d => d.month), ['2026-11-01', '2026-11-02', '2026-11-06', '2026-11-20']);
});

test('statement dividends become Dividend transactions on the matching holding, once', () => {
  const dividendEntry = { date: '2026-04-30 08:00:00', type: 'Corporate Action', amount: 91, comment: 'FUTU 35.00000000 SHARES DIVIDENDS 2.59999999 USD PER SHARE' };
  const withDividend = { ...statement, cash: statement.cash.map(b => b.currency !== 'USD' ? b : { ...b, entries: [...b.entries, dividendEntry] }) };
  const daily = { ...withDividend, id: 'daily', kind: 'daily' as const };
  const [d] = statementDividends([withDividend, daily]);
  assert.deepEqual([d.symbol, d.date, d.amount, d.currency, d.shares, d.perShare], ['FUTU', '2026-04-30', 91, 'USD', 35, 2.59999999]);
  assert.equal(statementDividends([withDividend, daily]).length, 1, 'repeated in two statements, counted once');

  const holding = (id: string, symbol: string, units = 10) => ({ id, kind: 'Stocks', symbol, name: symbol, units, isActive: true } as any);
  const { transactions, unmatched } = dividendTransactions([withDividend], [holding('h1', 'futu'), holding('h2', 'AAPL')], []);
  assert.deepEqual(transactions.map(t => [t.investmentId, t.transactionType, t.tradeDate, t.price, t.currency, t.units]), [['h1', 'Dividend', '2026-04-30', 91, 'USD', 35]]);
  assert.deepEqual(unmatched, []);
  // A dividend already logged by hand for that holding and day wins.
  const logged = [{ id: 'x', investmentId: 'h1', transactionType: 'Dividend', tradeDate: '2026-04-30', units: 0, price: 90, fees: 0, currency: 'USD' } as any];
  assert.equal(dividendTransactions([withDividend], [holding('h1', 'FUTU')], logged).transactions.length, 0);
  assert.deepEqual(dividendTransactions([withDividend], [holding('h2', 'AAPL')], []).unmatched.map(x => x.symbol), ['FUTU']);
  assert.equal(tickerKey('09992'), '9992.HK');
  assert.equal(tickerKey('9992.hk'), '9992.HK');
});

test('older PDFs draw bold text twice: one copy is kept', () => {
  const doubled = itemsToCells(1, [{ str: 'Net Asset Value:', x: 50, y: 475, width: 60 }, { str: 'Net Asset Value:', x: 50.3, y: 475.2, width: 60 }, { str: '27,242.42', x: 111, y: 475, width: 30 }, { str: '27,242.42', x: 111.3, y: 475.2, width: 30 }]);
  assert.deepEqual(doubled.map(c => c.s), ['Net Asset Value:27,242.42']);
  // Two real cells with the same text further apart both stay.
  assert.equal(itemsToCells(1, [{ str: '0.00', x: 300, y: 10, width: 15 }, { str: '0.00', x: 400, y: 10, width: 15 }]).length, 2);
});

test('a statement without an account number or dates is refused, not saved under an empty id', () => {
  const broken = cells.filter(c => !/Account Number|9999000011111234|Net Asset Value \d{8}/.test(c.s));
  assert.throws(() => parseBrokerStatement(broken), /account number, dates or base currency/);
});

test('performance: profit after deposits, dailies inside a monthly ignored, years chained', () => {
  const deposit = { date: '2026-11-19 20:18:17', type: 'Cash In Out', amount: 1000, comment: 'DEPOSIT' };
  const nov = { ...statement, cash: statement.cash.map(b => b.currency !== 'USD' ? b : { ...b, entries: [...b.entries, deposit] }) };
  const p = statementPnl(nov);
  assert.equal(p.deposits, 1300); // USD 1,000 at 1.30
  assert.equal(p.pnl.toFixed(2), (10000 - 9960 - 1300).toFixed(2));
  const daily = { ...statement, id: 'd', kind: 'daily' as const, startDate: '2026-11-01', endDate: '2026-11-02' };
  const dec = { ...statement, id: 'dec', startDate: '2026-11-30', endDate: '2026-12-31', navStart: { ...statement.navStart!, total: 10000 }, nav: 11000 };
  assert.deepEqual(nonOverlapping([daily, nov, dec]).map(s => s.id), [nov.id, 'dec']);
  const months = performance([daily, nov, dec], 'month');
  assert.deepEqual(months.map(m => [m.key, Math.round(m.pnl)]), [['2026-11', -1260], ['2026-12', 1000]]);
  const [year] = performance([nov, dec], 'year');
  assert.equal(year.key, '2026');
  assert.equal(year.pnl.toFixed(2), (-1260 + 1000).toFixed(2));
  assert.equal(year.returnPct.toFixed(4), ((1 + months[0].returnPct) * (1 + months[1].returnPct) - 1).toFixed(4));
  // Converted for "All accounts".
  assert.equal(performance([dec], 'month', amount => amount * 2)[0].pnl, 2000);
});

test('per-stock profit and where the result came from', () => {
  const stocks = symbolPerformance([statement]);
  const by = Object.fromEntries(stocks.map(s => [s.symbol, s]));
  assert.equal(by.SOXL.pnl.toFixed(2), ((80 - 1000 - 2) * 1.3).toFixed(2));
  assert.equal(by.TSLA.pnl.toFixed(2), ((-30 - 0.84) * 1.3).toFixed(2));
  assert.equal(by.RIOT.pnl.toFixed(2), (-130.17 * 1.3).toFixed(2));
  assert.deepEqual([by.SOXL.trades, by.SOXL.losses, by.SOXL.wins], [2, 1, 0]);
  const b = profitBridge([statement]);
  assert.equal(b.stocks.toFixed(2), ((80 - 30 - 1000) * 1.3).toFixed(2));
  assert.equal(b.tradingFees.toFixed(2), (-2 * 1.3).toFixed(2));
  assert.equal(b.borrowingPaid, -65);
  assert.equal(b.total.toFixed(2), '40.00');
  const parts = b.stocks + b.tradingFees + b.borrowingPaid + b.marginInterest + b.dividends + b.coupons + b.otherFees + b.currency;
  assert.equal(parts.toFixed(2), b.total.toFixed(2), 'the parts add up to the profit');
  assert.deepEqual(missingMonths([{ ...statement, startDate: '2025-05-30', endDate: '2025-06-30' }, { ...statement, id: 'x', startDate: '2025-07-31', endDate: '2025-08-29' }]), ['2025-07']);
  // A yearly statement covers every month in its range.
  assert.deepEqual(missingMonths([{ ...statement, kind: 'period', startDate: '2021-03-08', endDate: '2022-02-28' }, { ...statement, id: 'y', startDate: '2022-02-28', endDate: '2022-03-31' }]), []);
});
