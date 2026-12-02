import assert from 'node:assert/strict';
import test from 'node:test';
import { closedTrades, symbolActivity, type BrokerStatement, type Trade } from '../services/brokerStatementParser';

// Minimal moomoo-style statements (USD base) to check first-in first-out matching.
const base: BrokerStatement = {
  id: 'a', broker: 'moomoo', kind: 'monthly', accountName: 'Margin Account (1234)', accountLast4: '1234', accountType: 'Margin', baseCurrency: 'USD',
  periodLabel: 'Jan 2026', startDate: '2025-12-31', endDate: '2026-01-30', nav: 0, assetsInTransit: 0, portfolioValue: 0, cashBalance: 0,
  navStart: null, navEnd: { date: '2026-01-30', total: 0, byCurrency: { USD: { amount: 0, rate: 1 } } }, cashSummary: [], positionChanges: [],
  trades: [], feeLines: [], cash: [], borrowing: [], positions: [], fileName: '', importedAt: '',
};
const trade = (date: string, side: Trade['side'], quantity: number, price: number, fee: number, symbol = 'AAA'): Trade =>
  ({ side, effect: null, symbol, name: symbol, exchange: 'US', currency: 'USD', date, time: '10:00:00', price, quantity, amount: quantity * price, fee });
const position = (symbol: string, quantity: number, marketValue: number) => ({ symbol, name: symbol, exchange: 'US', currency: 'USD', quantity, close: marketValue / quantity, marketValue, fxRate: 1, baseValue: marketValue });

test('shares held at the start are valued at the starting price; fees on both sides count', () => {
  // End: 5 shares worth 60; value change -40, so the 10 held at the start were worth 100 (10 each).
  const jan = { ...base, trades: [trade('2026-01-10', 'Sell', 5, 12, 1)], positions: [position('AAA', 5, 60)], positionChanges: [{ symbol: 'AAA', label: 'AAA', byCurrency: { USD: -40 } }] };
  const [sale] = closedTrades([jan]);
  assert.equal(sale.source, 'matched');
  assert.equal(sale.realizedPnl, (12 - 10) * 5 - 1);
  // A later buy and sale: the opening fee is part of the cost.
  const feb = { ...base, id: 'b', periodLabel: 'Feb 2026', startDate: '2026-01-30', endDate: '2026-02-27', trades: [trade('2026-02-02', 'Buy', 5, 20, 1), trade('2026-02-03', 'Sell', 10, 21, 2)], positions: [] };
  const sales = closedTrades([jan, feb]).filter(c => c.date === '2026-02-03');
  // Sells 5 of the old shares (cost 10) and 5 new ones (cost 20 + 0.2 fee/share), less the 2 fee.
  assert.equal(sales[0].realizedPnl, Math.round(((21 - 10) * 5 + (21 - 20.2) * 5 - 2) * 100) / 100);
});

test('a gap between statements resets the shares tracked, so a later short is not matched to them', () => {
  const jun = { ...base, id: 'jun', startDate: '2025-05-30', endDate: '2025-06-30', positions: [position('AMD', 17, 1700)], positionChanges: [{ symbol: 'AMD', label: 'AMD', byCurrency: { USD: 100 } }] };
  // July is missing (the 17 shares were sold there); August starts with none.
  const nov = { ...base, id: 'nov', startDate: '2026-10-30', endDate: '2026-11-30', trades: [trade('2026-11-20', 'Sell', 3, 20, 0.3, 'AMD'), trade('2026-11-23', 'Buy', 3, 18, 0.3, 'AMD')] };
  const [cover] = closedTrades([jun, nov]);
  assert.equal(cover.side, 'Buy');
  // Short opened at 20 less its fee, covered at 18, less the closing fee.
  assert.equal(cover.realizedPnl, Math.round(((20 - 0.1) - 18) * 3 * 100 - 0.3 * 100) / 100);
});

test('activity for one stock lists every trade with its profit when it closed something', () => {
  const jan = { ...base, trades: [trade('2026-01-05', 'Buy', 2, 10, 1), trade('2026-01-09', 'Sell', 2, 15, 1)] };
  const a = symbolActivity([jan], ['AAA']);
  assert.deepEqual(a.trades.map(t => [t.side, t.realized, t.source]), [['Buy', null, null], ['Sell', (15 - 10.5) * 2 - 1, 'matched']]);
});
