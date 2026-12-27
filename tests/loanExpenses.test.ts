import test from 'node:test';
import assert from 'node:assert/strict';
import { loanExpenses, possibleDuplicates } from '../services/loanExpenses';
import { homeBudget, usualInterestMethod } from '../services/loanCalculators';
import type { Loan, LoanPayment } from '../types';

const loan = (overrides: Partial<Loan> = {}): Loan => ({
  id: 'l', name: 'Car', kind: 'Car', currency: 'MYR', principal: 12000, annualRate: 0, interestMethod: 'Reducing',
  termMonths: 12, startDate: '2026-01-10', paymentDay: 15, color: '#000', ...overrides,
});
const pay = (id: string, paymentDate: string, amount: number, extra: Partial<LoanPayment> = {}): LoanPayment => ({ id, loanId: 'l', paymentDate, amount, ...extra });
const year = (item: Loan, payments: LoanPayment[] = []) => loanExpenses([item], payments, '2026-01-01', '2026-12-31');

test('every due date in range counts once, and stops when the loan ends', () => {
  const entries = year(loan());
  assert.equal(entries.length, 12);
  assert.equal(entries[0].date, '2026-01-15');
  assert.ok(entries.every(entry => entry.amount === 1000 && !entry.logged && entry.currency === 'MYR'));
  assert.equal(loanExpenses([loan()], [], '2027-01-01', '2027-12-31').length, 0);
});

test('a logged payment replaces the expected one', () => {
  const entries = year(loan(), [pay('a', '2026-01-14', 1000), pay('b', '2026-02-16', 1000)]);
  assert.equal(entries.length, 12);
  assert.deepEqual(entries.slice(0, 3).map(entry => [entry.date, entry.logged]), [['2026-01-14', true], ['2026-02-16', true], ['2026-03-15', false]]);
});

test('a payment counts in its own month even when earlier ones were never logged', () => {
  const entries = year(loan(), [pay('a', '2026-05-27', 900)]);
  assert.equal(entries.length, 12);
  assert.deepEqual(entries.filter(entry => entry.date.startsWith('2026-05')).map(entry => [entry.amount, entry.logged]), [[900, true]]);
});

test('paying a day early covers the next due date, not two in one month', () => {
  const entries = year(loan({ paymentDay: 1 }), [pay('a', '2026-02-01', 1000), pay('b', '2026-02-28', 1000)]);
  assert.equal(entries.filter(entry => entry.date.startsWith('2026-03')).length, 0);
  assert.equal(entries.filter(entry => entry.date.startsWith('2026-04')).length, 1);
});

test('a payment early in the month covers a due date late in it', () => {
  const entries = year(loan({ paymentDay: 28 }), [pay('a', '2026-03-02', 1000), pay('b', '2026-04-02', 1000)]);
  assert.equal(entries.filter(entry => entry.date.startsWith('2026-04')).length, 1);
});

test('an extra payment leaves the next instalment in place and ends the loan sooner', () => {
  const entries = year(loan(), [pay('a', '2026-01-15', 1000), pay('b', '2026-01-31', 5000)]);
  assert.equal(entries.find(entry => entry.date === '2026-02-15')?.amount, 1000);
  assert.equal(entries.at(-1)!.date, '2026-07-15');
  assert.equal(entries.reduce((sum, entry) => sum + entry.amount, 0), 12000);
});

test('settled and archived loans keep only what was paid', () => {
  assert.equal(year(loan(), [pay('a', '2026-01-20', 12000)]).length, 1);
  assert.deepEqual(year(loan({ isArchived: true }), [pay('a', '2026-01-20', 500)]).map(entry => entry.amount), [500]);
});

test('cards and loans that opted out are not counted', () => {
  assert.equal(year(loan({ kind: 'Credit card' })).length, 0);
  assert.equal(year(loan({ inExpenses: false }), [pay('a', '2026-01-20', 500)]).length, 0);
});

test('no due day falls back to the start day; no instalment expects nothing', () => {
  assert.equal(year(loan({ paymentDay: undefined, startDate: '2026-01-31' }))[0].date, '2026-02-28');
  assert.equal(year(loan({ termMonths: undefined })).length, 0);
});

test('a loan that never clears still takes its instalment', () => {
  const entries = year(loan({ annualRate: 24, instalment: 100, termMonths: undefined }));
  assert.equal(entries.length, 12);
  assert.ok(entries.every(entry => entry.amount === 100));
});

test('spots payments that were also entered by hand', () => {
  const entries = loanExpenses([loan()], [], '2026-03-01', '2026-03-31');
  assert.deepEqual(possibleDuplicates(entries, [{ name: 'Monthly car', amount: 1000, currency: 'MYR' }]), ['Car']);
  assert.deepEqual(possibleDuplicates(entries, [{ name: 'Rent', amount: 1000, currency: 'SGD' }, { name: 'Food', amount: 12, currency: 'MYR' }]), []);
});

test('home budget outside Singapore uses the limits given', () => {
  const base = { income: 10000, debts: 1000, rate: 0, months: 100, debtShare: 60, loanPercent: 90 };
  const income = homeBudget({ ...base, deposit: 1e6 });
  assert.equal(income.maxPayment, 5000);
  assert.equal(income.loan, 500000);
  assert.equal(income.limitedBy, 'income');
  const deposit = homeBudget({ ...base, deposit: 20000 });
  assert.equal(deposit.limitedBy, 'deposit');
  assert.ok(Math.abs(deposit.price - 200000) < 0.01);
  assert.equal(homeBudget({ ...base, deposit: 0, loanPercent: 100 }).price, 500000);
});

test('Malaysian car loans are reducing balance from June 2026', () => {
  assert.equal(usualInterestMethod('Car', 'MYR', '2026-05-31'), 'Flat');
  assert.equal(usualInterestMethod('Car', 'MYR', '2026-06-01'), 'Reducing');
  assert.equal(usualInterestMethod('Car', 'SGD', '2026-12-01'), 'Flat');
  assert.equal(usualInterestMethod('Mortgage', 'MYR', '2026-12-01'), 'Reducing');
});
