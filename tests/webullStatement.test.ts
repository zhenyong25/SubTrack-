import assert from 'node:assert/strict';
import test from 'node:test';
import { closedTrades, periodCosts, performance, profitBridge, type Cell } from '../services/brokerStatementParser';
import { isWebullStatement, parseWebullStatement } from '../services/webullStatementParser';

// Made-up Webull statements in Webull's layout (fictional name, address, account and bank numbers).
function statement(month: string, opening: [number, number], closing: [number, number], extra: (row: (y: number, ...c: Array<[number, string]>) => void) => void): Cell[] {
  const cells: Cell[] = [];
  let page = 1;
  const row = (y: number, ...items: Array<[number, string]>) => items.forEach(([x, s]) => cells.push({ page, x, y, s }));
  const [mm, yyyy] = month.split('/');
  row(459, [42, 'Monthly Account Statement']);
  row(444, [42, `Period:30/${mm}/${yyyy} - 01/${mm}/${yyyy}`]);
  row(400, [42, 'TEST PERSON']);
  row(381, [42, 'Address : 1 EXAMPLE ROAD'], [333, 'Account No. : CSG9998888']);
  row(367, [333, 'Account Type : CASH']);
  row(353, [333, 'Base Currency : SGD']);
  row(339, [333, 'Base Currency Rate : HKD/SGD = 0.172']);
  row(310, [407, 'USD/SGD = 1.35']);
  row(300, [42, 'Webull Securities (Singapore) Pte. Ltd.']);
  row(278, [42, 'NET ACCOUNT VALUE (SGD)']);
  row(261, [98, 'Total Cash'], [164, 'Market Value (Stocks)'], [267, 'Market Value (Options)'], [614, 'Accrued Interest'], [694, 'Accrued Dividend'], [770, 'Total Value']);
  row(249, [44, 'Opening'], [120, opening[0].toFixed(2)], [214, opening[1].toFixed(2)], [328, '0.00'], [655, '0.00'], [739, '0.00'], [786, (opening[0] + opening[1]).toFixed(2)]);
  row(238, [44, 'Closing'], [120, closing[0].toFixed(2)], [214, closing[1].toFixed(2)], [328, '0.00'], [655, '0.00'], [739, '0.00'], [786, (closing[0] + closing[1]).toFixed(2)]);
  row(206, [42, 'CASH REPORT SUMMARY']);
  page = 2;
  row(551, [440, 'SGD'], [550, 'USD'], [769, 'Total (SGD)']);
  extra(row);
  return cells;
}

const april = statement('04/2023', [0, 0], [0.1, 40.5], row => {
  row(539, [44, 'Opening Cash'], [442, '0.00'], [551, '0.00'], [793, '0.00']);
  row(527, [44, 'Deposits'], [442, '0.10'], [551, '0.00'], [793, '0.10']);
  row(388, [44, 'Closing Cash'], [442, '0.10'], [551, '0.00'], [793, '0.10']);
  row(345, [42, 'TRADE RECORDS']);
  row(315, [42, 'Stocks']);
  row(298, [42, 'Currency: USD']);
  row(281, [44, 'Symbol & Name'], [141, 'Trade Date'], [236, 'Time'], [339, 'Buy/Sell'], [379, 'Quantity'], [425, 'Traded Price'], [487, 'Gross Amount'], [551, 'Net Amount'], [610, 'Comm/Fee/Tax'], [670, 'GST'], [699, 'Exchange']);
  // Two identical free-share grants in the same second: both count.
  for (const y of [270, 240]) {
    row(y, [44, 'TSLA']);
    row(y - 4, [143, '14/04/2023'], [199, '02:03:25,GMT-04'], [291, '14/04/2023'], [351, 'BUY'], [394, '0.10'], [453, '0.00'], [521, '0.00'], [576, '0.00'], [645, '0.00'], [670, '0.00'], [716, 'NSQ']);
    row(y - 8, [44, 'TESLA INC']);
  }
  row(211, [42, 'PORTFOLIO SUMMARY']);
  row(181, [42, 'Stocks']);
  row(164, [44, 'Symbol & Name'], [162, 'Quantity'], [218, 'Multi'], [298, 'Average Price'], [396, 'Cost Basis'], [494, 'Closing Price'], [604, 'Unrealized P/L'], [696, 'Currency'], [775, 'Exchange']);
  row(152, [44, 'TSLA']);
  row(148, [176, '0.20'], [229, '1'], [330, '0.00'], [418, '0.00'], [516, '150.00'], [634, '30.00'], [712, 'USD'], [792, 'NSQ']);
  row(144, [44, 'TESLA INC']);
  row(93, [42, 'DEPOSIT & WITHDRAWAL RECORDS']);
  row(74, [42, 'Deposits']);
  row(60, [44, 'Date'], [394, 'Currency'], [781, 'Amount']);
  row(50, [44, '11/04/2023'], [409, 'SGD'], [793, '0.10']);
});
const june = statement('06/2023', [0.1, 40.5], [0, 0], row => {
  row(539, [44, 'Opening Cash'], [442, '0.10'], [551, '0.00'], [793, '0.10']);
  row(516, [44, 'Withdrawals'], [432, '-40.00'], [551, '0.00'], [784, '-40.00']);
  row(504, [44, 'Trades (Sold)'], [442, '0.00'], [543, '30.00'], [786, '40.50']);
  row(481, [44, 'Currency Exchange'], [434, '39.90'], [541, '-29.98'], [791, '-0.57']);
  row(469, [44, 'Comm/Fee/Tax'], [442, '0.00'], [549, '-0.02'], [791, '-0.03']);
  row(388, [44, 'Closing Cash'], [442, '0.00'], [551, '0.00'], [793, '0.00']);
  row(345, [42, 'TRADE RECORDS']);
  row(315, [42, 'Stocks']);
  row(298, [42, 'Currency: USD']);
  row(281, [44, 'Symbol & Name'], [141, 'Trade Date'], [236, 'Time'], [339, 'Buy/Sell'], [379, 'Quantity'], [425, 'Traded Price'], [487, 'Gross Amount'], [551, 'Net Amount'], [610, 'Comm/Fee/Tax'], [670, 'GST'], [699, 'Exchange']);
  row(270, [44, 'TSLA']);
  row(266, [143, '15/06/2023'], [199, '11:56:33,GMT-04'], [291, '20/06/2023'], [349, 'SELL'], [394, '0.20'], [446, '150.00'], [517, '30.00'], [573, '29.98'], [643, '-0.02'], [670, '0.00'], [716, 'NSQ']);
  row(262, [44, 'TESLA INC']);
  row(211, [42, 'DEPOSIT & WITHDRAWAL RECORDS']);
  row(191, [42, 'Withdrawals']);
  row(173, [44, 'Date'], [259, 'Bank Name'], [365, 'Bank Account No.'], [521, 'Currency'], [781, 'Amount']);
  // "DBS" looks like a currency code; the bank account number must not be kept.
  row(161, [44, '21/06/2023'], [282, 'DBS'], [386, '1234567890'], [536, 'SGD'], [784, '-40.00']);
});

const apr = parseWebullStatement(april, '2023-04.PDF');
const jun = parseWebullStatement(june, '2023-06.PDF');

test('recognised as Webull; dates, account and privacy', () => {
  assert.ok(isWebullStatement(april));
  assert.deepEqual([apr.broker, apr.kind, apr.periodLabel, apr.startDate, apr.endDate], ['webull', 'monthly', 'Apr 2023', '2023-04-01', '2023-04-30']);
  assert.deepEqual([apr.accountName, apr.accountLast4, apr.baseCurrency], ['Cash Account (8888)', '8888', 'SGD']);
  assert.equal(apr.navEnd?.byCurrency.USD.rate, 1.35);
  const text = JSON.stringify([apr, jun]);
  assert.ok(!text.includes('CSG9998888') && !text.includes('1234567890') && !text.includes('TEST PERSON'));
});

test('identical grants both count; holdings and cash add up', () => {
  assert.equal(apr.trades.length, 2);
  assert.deepEqual(apr.positions.map(p => [p.symbol, p.quantity, p.marketValue, p.unrealizedPnl]), [['TSLA', 0.2, 30, 30]]);
  for (const s of [apr, jun]) for (const b of s.cash) assert.ok(Math.abs(b.starting + b.total - b.ending) < 0.005, `${s.periodLabel} ${b.currency}`);
  const sgd = jun.cash.find(b => b.currency === 'SGD')!;
  assert.deepEqual(sgd.entries.find(e => e.type === 'Withdrawal'), { date: '2023-06-21', type: 'Withdrawal', amount: -40, comment: 'DBS' });
});

test('a sale of free shares is all profit; June starts from April holdings', () => {
  const [sale] = closedTrades([apr, jun]);
  assert.equal(sale.realizedPnl, 30 - 0.02);
  assert.equal(sale.source, 'matched');
  const months = performance([apr, jun], 'month');
  assert.deepEqual(months.map(m => [m.key, m.deposits]), [['2023-04', 0.1], ['2023-06', -40]]);
  const b = profitBridge([apr, jun]);
  assert.equal((b.stocks + b.tradingFees + b.currency).toFixed(2), b.total.toFixed(2));
  assert.equal(periodCosts([apr, jun], 'month').find(m => m.month === '2023-06')?.orders, 1);
});
