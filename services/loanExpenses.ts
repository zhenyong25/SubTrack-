import type { Loan, LoanPayment } from '../types';
import { addMonthsClamped, dueStatus, isStatementLoan, loanInstalment, paymentsForLoan, projectPayoff } from './loanService';
import { dateKeyToUtc } from './portfolioAnalyticsService';

export const LOAN_EXPENSE_CATEGORY = 'Loans';

export interface LoanExpense {
  id: string;
  loanId: string;
  name: string;
  amount: number;
  currency: string;
  color: string;
  date: string; // YYYY-MM-DD
  logged: boolean; // a payment that was recorded, rather than one the loan expects
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dateKey = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);

// Credit cards are left out: what was bought on the card is already an expense, so its bill
// would count the same money twice.
export const countsInExpenses = (loan: Loan) => !isStatementLoan(loan) && loan.inExpenses !== false;

// A payment can cover a due date in its own month, or one it's a little early or late for.
const EARLY_DAYS = 10;
const LATE_DAYS = 20;
const sameMonth = (a: number, b: number) => dateKey(a).slice(0, 7) === dateKey(b).slice(0, 7);
const canCover = (paid: number, due: number) => {
  const days = (paid - due) / DAY_MS;
  return sameMonth(paid, due) || (days >= -EARLY_DAYS && days <= LATE_DAYS);
};

// The instalments a loan still expects up to `end`: every due date without a payment close to it.
// Unlike dueStatus, which counts a late payment against the oldest due date, this keeps each
// payment in its own month, so months nobody logged don't push it onto the next one. Payments
// near no open due date are extras and only bring the last instalment forward.
const expectedInstalments = (loan: Loan, own: LoanPayment[], end: number): Array<{ date: number; amount: number }> => {
  const instalment = loanInstalment(loan);
  if (!instalment || loan.isArchived) return [];
  // Without a due day, assume the day the money was borrowed.
  const dated = loan.paymentDay ? loan : { ...loan, paymentDay: Number(loan.startDate.slice(8, 10)) };
  const projection = projectPayoff(dated, own, end);
  const first = dueStatus(dated, own.filter(payment => payment.entryType === 'statement'), end);
  if (!projection || projection.months === 0 || !first) return [];

  const paid = paymentsForLoan(dated, own).map(payment => dateKeyToUtc(payment.paymentDate));
  const lastPaid = Math.max(-Infinity, ...paid);
  const dues: number[] = [];
  for (let month = 0; ; month += 1) {
    const date = addMonthsClamped(first.nextDue, month, dated.paymentDay);
    if (date > Math.max(end, lastPaid + 31 * DAY_MS)) break;
    dues.push(date);
  }
  const covered = new Set<number>();
  paid.forEach(date => {
    // Its own month comes first, then the closest date.
    const nearest = dues.filter(due => !covered.has(due) && canCover(date, due))
      .sort((a, b) => Number(sameMonth(date, b)) - Number(sameMonth(date, a)) || Math.abs(a - date) - Math.abs(b - date))[0];
    if (nearest !== undefined) covered.add(nearest);
  });

  // What's still owed is spread over the dates after the latest covered one, then it's paid off.
  const lastCovered = Math.max(-Infinity, ...covered);
  let left = projection.totalRemaining;
  return dues.filter(due => !covered.has(due)).flatMap(date => {
    if (date < lastCovered) return [{ date, amount: instalment }];
    if (left < instalment * 0.01) return [];
    const amount = Math.min(instalment, left);
    left -= amount;
    return [{ date, amount }];
  }).filter(due => due.date <= end);
};

// What loans take out of each month between two dates (inclusive): payments that were logged,
// and the instalments still expected.
export const loanExpenses = (loans: Loan[], payments: LoanPayment[], from: string, to: string): LoanExpense[] =>
  loans.filter(countsInExpenses).flatMap((loan): LoanExpense[] => {
    const entry = (id: string, date: string, amount: number, logged: boolean): LoanExpense =>
      ({ id, loanId: loan.id, name: loan.name, amount, currency: loan.currency, color: loan.color, date, logged });
    const own = payments.filter(payment => payment.loanId === loan.id);
    return [
      ...own.filter(payment => payment.entryType !== 'statement').map(payment => entry(payment.id, payment.paymentDate.slice(0, 10), payment.amount, true)),
      ...expectedInstalments(loan, own, dateKeyToUtc(to)).map(due => entry(`${loan.id}:${dateKey(due.date)}`, dateKey(due.date), due.amount, false)),
    ].filter(item => item.date >= from && item.date <= to);
  }).sort((a, b) => a.date.localeCompare(b.date));

// Loans whose payment also looks like it was entered by hand: same currency and month, and the
// same name or the same amount.
export const possibleDuplicates = (entries: LoanExpense[], others: Array<{ name: string; amount: number; currency: string }>) =>
  [...new Set(entries.filter(entry => others.some(other => other.currency === entry.currency
    && (other.name.trim().toLowerCase() === entry.name.trim().toLowerCase() || Math.abs(other.amount - entry.amount) < 0.5))).map(entry => entry.name))];
