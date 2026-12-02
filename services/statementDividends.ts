import type { InvestmentHolding, InvestmentTransaction } from '../types';
import { accountKey, classifyCash, type BrokerStatement } from './brokerStatementParser';

// Dividends read from uploaded brokerage statements, as Dividend transactions on the matching
// holding, so Portfolio insights counts them without anyone typing them in. They are derived
// each time (never saved), and a dividend already logged by hand for that holding and day wins.

export interface StatementDividend { symbol: string; date: string; amount: number; currency: string; shares: number | null; perShare: number | null; account: string; comment: string }

// "FUTU 35.00000000 SHARES DIVIDENDS 2.59999999 USD PER SHARE" -> FUTU, 35 shares, 2.60 a share.
export function statementDividends(statements: BrokerStatement[]): StatementDividend[] {
  const seen = new Set<string>();
  const out: StatementDividend[] = [];
  for (const s of statements) for (const block of s.cash) for (const e of block.entries) {
    if (!e.date || classifyCash(e) !== 'dividend' || e.amount <= 0) continue;
    const key = `${accountKey(s)}|${block.currency}|${e.date}|${e.amount}|${e.comment}`;
    if (seen.has(key)) continue; // the same payment in a daily and a monthly statement
    seen.add(key);
    const symbol = e.comment.trim().split(/\s+/)[0]?.toUpperCase() || '';
    const shares = Number(e.comment.match(/([\d.]+)\s+SHARES/i)?.[1]);
    const perShare = Number(e.comment.match(/DIVIDENDS?\s+([\d.]+)/i)?.[1]);
    out.push({ symbol, date: e.date.slice(0, 10), amount: e.amount, currency: block.currency, shares: Number.isFinite(shares) ? shares : null, perShare: Number.isFinite(perShare) ? perShare : null, account: accountKey(s), comment: e.comment });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// Hong Kong codes appear as 09992 on statements and 9992.HK on holdings.
export const tickerKey = (symbol = '') => {
  const t = symbol.trim().toUpperCase();
  const hk = t.match(/^0*(\d{1,6})(\.HK)?$/);
  return hk ? `${hk[1]}.HK` : t;
};

export function dividendTransactions(statements: BrokerStatement[], holdings: InvestmentHolding[], existing: InvestmentTransaction[]) {
  const stocks = holdings.filter(h => h.kind === 'Stocks' && h.symbol);
  const logged = new Set(existing.filter(t => t.transactionType === 'Dividend').map(t => `${t.investmentId}|${t.tradeDate.slice(0, 10)}`));
  const transactions: InvestmentTransaction[] = [];
  const unmatched: StatementDividend[] = [];
  for (const d of statementDividends(statements)) {
    const matches = stocks.filter(h => tickerKey(h.symbol) === tickerKey(d.symbol));
    const holding = matches.find(h => h.isActive && h.units > 0) || matches[0];
    if (!holding) { unmatched.push(d); continue; }
    if (logged.has(`${holding.id}|${d.date}`)) continue;
    transactions.push({
      id: `statement-dividend:${d.account}:${d.date}:${d.symbol}:${d.amount}`,
      investmentId: holding.id, transactionType: 'Dividend', tradeDate: d.date,
      units: d.shares ?? 0, price: d.amount, fees: 0, currency: d.currency, realizedPnl: d.amount,
      source: 'statement', notes: `From your moomoo statement: ${d.comment}`,
    });
  }
  return { transactions, unmatched };
}
