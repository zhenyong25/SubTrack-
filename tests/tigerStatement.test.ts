import assert from 'node:assert/strict';
import test from 'node:test';
import { analyseStatement, classifyCash, closedTradeStats, closedTrades, corporateActionGroups, periodCosts, positionChangesOf, profitBridge, statementPnl, symbolPerformance, type Cell } from '../services/brokerStatementParser';
import { isTigerStatement, parseTigerStatement } from '../services/tigerStatementParser';

// A made-up Tiger Brokers statement in Tiger's layout (fictional name, address and account).
const cells: Cell[] = [];
const row = (page: number, y: number, ...items: Array<[number, string]>) => items.forEach(([x, s]) => cells.push({ page, x, y, s }));
row(1, 764, [870, 'Tiger Brokers (Singapore) PTE.LTD.']);
row(1, 628, [38, 'TEST PERSON']);
row(1, 614, [956, 'Statement Period:2021-03-08 - 2022-02-28']);
row(1, 531, [37, 'Account Information']);
row(1, 469, [45, 'Account'], [855, 'Address'], [957, 'Account Category'], [1088, 'Base Currency']);
row(1, 437, [45, '99998888'], [435, '1 EXAMPLE ROAD'], [1004, 'Cash'], [1126, 'USD']);
row(1, 364, [37, 'Account Overview']);
row(1, 302, [378, 'Cash'], [469, 'Stock'], [606, 'Funds in Transit'], [789, 'Interest Accruals'], [981, 'Dividend Accruals'], [1125, 'Total']);
row(1, 270, [45, 'Beginning Of The Period'], [378, '0.00'], [471, '0.00'], [650, '0.00'], [836, '0.00'], [1032, '0.00'], [1125, '0.00']);
row(1, 237, [45, 'End Of The Period'], [378, '60.00'], [465, '50.00'], [650, '0.00'], [836, '0.00'], [1032, '0.00'], [1119, '110.00']);
row(1, 25, [37, 'Cash Report']);
row(1, 14, [38, 'This statement also serves as a Tax Invoice for GST purpose.'], [1131, '1 70/']);
// Cash report: USD and SGD.
row(2, 673, [38, 'Currency: USD']);
row(2, 632, [900, 'Total'], [1106, 'Securities']);
row(2, 600, [45, 'Starting Cash'], [900, '0.00'], [1125, '0.00']);
row(2, 567, [45, 'Commissions'], [885, '-3.98'], [1110, '-3.98']);
row(2, 534, [45, 'GST'], [891, '-0.28'], [1116, '-0.28']);
row(2, 501, [45, 'Net Trades (Sales)'], [889, '120.00'], [1114, '120.00']);
row(2, 469, [45, 'Net Trades (Purchase)'], [872, '-205.74'], [1097, '-205.74']);
row(2, 436, [45, 'Allowance'], [888, '0.99'], [1113, '0.99']);
row(2, 403, [45, 'Ending Cash'], [900, '-89.01'], [1125, '-89.01']);
row(2, 360, [38, 'Currency: SGD']);
row(2, 330, [851, 'Total'], [1106, 'Securities']);
row(2, 300, [45, 'Starting Cash'], [851, '0.00'], [1125, '0.00']);
row(2, 270, [45, 'Deposits'], [846, '200'], [1120, '200']);
row(2, 240, [45, 'Net Trades (Purchase)'], [828, '-200.00'], [1103, '-200.00']);
row(2, 210, [45, 'Ending Cash'], [851, '0.00'], [1125, '0.00']);
// Transfer and trades.
row(3, 418, [37, 'Transfer']);
row(3, 356, [45, 'Product'], [173, 'Symbol'], [392, 'Date'], [455, 'Transfer Method'], [841, 'Transfer Qty'], [1050, 'Market Value'], [1110, 'Currency']);
row(3, 324, [45, 'Stock'], [183, 'UBS'], [273, '2021-04-21, 16:01:11, GMT+8'], [457, 'EXTERNAL IN'], [712, '99998888'], [841, '1'], [902, '0'], [952, '0.0100'], [1050, '15.46'], [1126, 'USD']);
row(3, 184, [37, 'Trades']);
row(3, 136, [38, 'Stock']);
row(3, 95, [45, 'Symbol'], [139, 'Market'], [334, 'Quantity'], [393, 'Trade Price'], [466, 'Amount'], [661, 'Comm/Fee'], [742, 'GST'], [786, 'Realized P/L'], [970, 'Trade Time'], [1110, 'Currency']);
row(3, 62, [963, '2021-03-19']);
row(4, 681, [45, 'AAA'], [154, 'US'], [355, '50'], [401, '4.00000'], [466, '200.00'], [683, '-1.99'], [735, '-0.14'], [816, '0.00'], [918, '09:32:32, US/Eastern'], [1126, 'USD']);
row(4, 648, [963, '2021-03-22']);
row(4, 641, [45, 'AAA'], [154, 'US'], [352, '-30'], [401, '4.00000'], [463, '-120.00'], [615, '0.00'], [683, '-1.99'], [735, '-0.14'], [810, '-4.26'], [1126, 'USD']);
row(4, 634, [918, '10:00:00, US/Eastern']);
row(4, 601, [45, 'Total AAA'], [361, '20'], [469, '80.00'], [683, '-3.98'], [735, '-0.28'], [810, '-4.26'], [1126, 'USD']);
row(4, 460, [37, 'Deposits & Withdrawals']);
row(4, 398, [45, 'Date'], [636, 'Description'], [892, 'Amount'], [1110, 'Currency']);
row(4, 366, [45, '2021-03-08'], [646, 'Deposit'], [891, '200.00'], [1125, 'SGD']);
row(4, 330, [37, 'Holdings']);
row(4, 300, [38, 'Stock']);
row(4, 270, [45, 'Symbol'], [234, 'Quantity'], [326, 'Multiplier'], [441, 'Cost Price'], [548, 'Close Price'], [646, 'Value'], [746, 'Unrealized P/L'], [1110, 'Currency']);
row(4, 240, [45, 'AAA'], [255, '20'], [349, '1.0'], [433, '4.0000000'], [555, '2.50000'], [643, '50.00'], [778, '-30.00'], [907, '0.00'], [1032, '0.00'], [1126, 'USD']);
row(4, 200, [37, 'Allowance']);
row(4, 170, [45, '2021-03-19'], [646, 'Commission Rebate for Order 123'], [991, '0.99'], [1126, 'USD']);
row(5, 760, [37, 'Financial Instrument Information']);
row(5, 740, [38, 'Stock']);
row(5, 720, [45, 'AAA'], [681, 'Alpha Corp'], [879, '1']);
row(5, 600, [37, 'Base Currency Exchange Rate']);
row(5, 300, [45, 'USD'], [1140, '1']);
row(5, 280, [45, 'SGD'], [1107, '0.75000']);

const s = parseTigerStatement(cells, 'Statement_99998888_20210301_20220228.pdf');

test('recognised as Tiger; header, period and privacy', () => {
  assert.ok(isTigerStatement(cells));
  assert.equal(s.broker, 'tiger');
  assert.equal(s.kind, 'period');
  assert.equal(s.periodLabel, 'Mar 2021 – Feb 2022');
  assert.deepEqual([s.accountName, s.accountLast4, s.baseCurrency], ['Cash Account (8888)', '8888', 'USD']);
  assert.equal(s.fileName, 'Statement_…8888_20210301_20220228.pdf');
  assert.ok(!JSON.stringify(s).includes('99998888') && !JSON.stringify(s).includes('TEST PERSON'));
  assert.deepEqual([s.navStart?.total, s.nav, s.portfolioValue, s.cashBalance], [0, 110, 50, 60]);
});

test('trades: side from the sign, dates from the line above, fee = comm + GST, realized P/L kept', () => {
  assert.deepEqual(s.trades.map(t => [t.side, t.effect, t.symbol, t.name, t.date, t.time, t.quantity, t.price, t.amount, t.fee?.toFixed(2), t.realizedPnl]),
    [['Buy', 'Open', 'AAA', 'Alpha Corp', '2021-03-19', '09:32:32', 50, 4, 200, '2.13', 0], ['Sell', 'Close', 'AAA', 'Alpha Corp', '2021-03-22', '10:00:00', 30, 4, 120, '2.13', -4.26]]);
  assert.deepEqual(s.feeLines.map(l => [l.side, l.totalFee, l.transactions, l.fees.commission, l.fees.gst]), [['Buy', 2.13, 1, 1.99, 0.14], ['Sell', 2.13, 1, 1.99, 0.14]]);
});

test('cash: dated deposits and rebates replace the report lines; every currency adds up', () => {
  for (const b of s.cash) assert.equal((b.starting + b.total).toFixed(2), b.ending.toFixed(2), b.currency);
  const sgd = s.cash.find(b => b.currency === 'SGD')!;
  assert.deepEqual(sgd.entries.map(e => [e.date, e.type, e.amount]), [[null, 'Net Trades (Purchase)', -200], ['2021-03-08', 'Deposit', 200]]);
  const usd = s.cash.find(b => b.currency === 'USD')!;
  assert.ok(usd.entries.some(e => e.type === 'Rebate' && e.date === '2021-03-19' && e.amount === 0.99));
  assert.ok(usd.entries.some(e => e.type === 'Trading GST'));
});

test('profit: transferred-in shares count as a deposit; parts add up; fees not double counted', () => {
  assert.deepEqual(s.inKind, [{ date: '2021-04-21', symbol: 'UBS', quantity: 1, value: 15.46, currency: 'USD' }]);
  const p = statementPnl(s);
  assert.equal(p.deposits.toFixed(2), (200 * 0.75 + 15.46).toFixed(2));
  assert.equal(p.pnl.toFixed(2), (110 - 150 - 15.46).toFixed(2));
  const b = profitBridge([s]);
  assert.equal(b.tradingFees.toFixed(2), '-4.26');
  assert.equal(b.otherFees, 0, 'GST on trades is in the trade fee, not counted again');
  assert.equal(b.coupons, 0.99);
  assert.equal((b.stocks + b.tradingFees + b.coupons + b.currency).toFixed(2), b.total.toFixed(2));
  const a = analyseStatement(s);
  assert.deepEqual(a.trading.byFee.map(f => f.key), ['commission', 'gst']);
  assert.equal(symbolPerformance([s])[0].pnl.toFixed(2), (50 + 120 - 200 - 4.26).toFixed(2));
});

test('a later statement takes its starting holdings from the previous one', () => {
  const next = { ...s, id: 'next', startDate: '2022-02-28', endDate: '2023-02-28', startStockValue: 50, positions: [{ ...s.positions[0], marketValue: 70 }] };
  assert.deepEqual(positionChangesOf(next, [s, next])?.map(l => [l.symbol, l.byCurrency.USD]), [['AAA', 20]]);
  assert.equal(positionChangesOf(next, [next]), null, 'unknown without the earlier statement');
});

test('closed trades: only closing trades with realized profit, counted once', () => {
  const trades = closedTrades([s, { ...s, id: 'copy' }]);
  assert.equal(trades.length, 1);
  const stats = closedTradeStats([...trades, { ...trades[0], value: 10, time: 'x' }, { ...trades[0], value: 0, time: 'y' }]);
  assert.deepEqual([stats.count, stats.wins, stats.losses, stats.flat], [3, 1, 1, 1]);
  assert.equal(stats.winRate, 0.5);
  assert.equal(stats.profitFactor?.toFixed(3), (10 / 4.26).toFixed(3));
  assert.equal(stats.best?.value, 10);
  assert.equal(stats.worst?.value, -4.26);
});

test('corporate actions: companies sharing a name become one line, with the cash paid', () => {
  const merged = {
    ...s, id: 'ca',
    instruments: { OLD: ['Torch Energy Inc.'], NEWP: ['Torch Energy Inc.', 'Meta Things Inc.'], NEW: ['Meta Things Inc.'], AAA: ['Alpha Corp'] },
    corporateActions: [{ symbol: 'OLD', date: '2021-06-28', description: '2 Reverse Split to 1', quantity: null, amount: 4.95, currency: 'USD' }],
    trades: [{ ...s.trades[0], symbol: 'OLD', name: 'Torch', amount: 100, fee: 2 }, { ...s.trades[1], symbol: 'NEW', name: 'Meta', amount: 40, fee: 1 }],
    positions: [{ ...s.positions[0], symbol: 'NEWP', name: 'Meta pref', marketValue: 30 }],
    positionChanges: [{ symbol: 'NEWP', label: 'Meta pref', byCurrency: { USD: 30 } }],
  };
  assert.deepEqual(corporateActionGroups([merged]).get('OLD'), ['NEW', 'NEWP', 'OLD']);
  const family = symbolPerformance([merged]).find(x => x.members)!;
  assert.equal(family.symbol, 'OLD → NEW, NEWP');
  assert.equal(family.pnl.toFixed(2), (30 + 40 - 100 - 3 + 4.95).toFixed(2));
  assert.equal(classifyCash({ type: 'Cash Change Due to Company Action', comment: '', amount: 4.95 }), 'corporate');
});

test('identical rebates on one day all count; a repeat statement does not double them', () => {
  const rebate = { date: '2021-06-08', type: 'Rebate', amount: 0.99, comment: 'Commission Rebate' };
  const twice = { ...s, cash: s.cash.map(b => b.currency !== 'USD' ? b : { ...b, entries: [...b.entries.filter(e => e.type !== 'Rebate'), rebate, rebate] }) };
  const [june] = periodCosts([twice], 'month').filter(m => m.month === '2021-06');
  assert.equal(june.coupons.toFixed(2), '1.98');
  const [again] = periodCosts([twice, { ...twice, id: 'dup', kind: 'daily' as const }], 'month').filter(m => m.month === '2021-06');
  assert.equal(again.coupons.toFixed(2), '1.98');
});
