import test from 'node:test';
import assert from 'node:assert/strict';
import { affordability, carLoanPercent, effectiveRate, extraPayments, loanForPayment, offerCost, propertyLoanPercent, refinance, repay, repayment } from '../services/loanCalculators';

const near = (actual: number | undefined, expected: number, tolerance = 0.01) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test('reducing and flat repayments', () => {
  const home = repayment(100000, 6, 360, 'Reducing')!;
  near(home.instalment, 599.55);
  near(home.totalInterest, 115838.19, 0.5);
  assert.equal(home.years.length, 30);
  assert.equal(home.years.at(-1)!.balance, 0);
  near(home.years.reduce((sum, row) => sum + row.principal, 0), 100000, 0.01);
  const car = repayment(70000, 2.5, 84, 'Flat')!;
  near(car.totalInterest, 12250);
  near(car.instalment, 82250 / 84);
  near(repayment(12000, 0, 12, 'Reducing')!.instalment, 1000);
});

test('a payment that only covers interest never clears the loan', () => {
  assert.equal(repay(100000, 12, 1000), null);
  assert.equal(repay(100000, 6, 599.55)!.months, 360);
  assert.equal(repay(300000, 4, 1583.51)!.months, 300);
});

test('effective rate undoes the instalment and counts fees', () => {
  near(effectiveRate(100000, repayment(100000, 6, 360, 'Reducing')!.instalment, 360), 6, 1e-6);
  assert.equal(effectiveRate(1200, 100, 12), 0);
  assert.equal(effectiveRate(1200, 50, 12), undefined);
  const free = offerCost(10000, 36, { annualRate: 5, method: 'Reducing', fee: 0 })!;
  const fee = offerCost(10000, 36, { annualRate: 5, method: 'Reducing', fee: 200 })!;
  near(free.effective, 5, 1e-6);
  assert.ok(fee.effective! > 6);
  near(fee.totalCost - free.totalCost, 200);
});

test('extra payments and refinancing', () => {
  const payment = repayment(300000, 4, 300, 'Reducing')!.instalment;
  const same = extraPayments(300000, 4, payment, 0, 0)!;
  assert.equal(same.monthsSaved, 0);
  assert.ok(extraPayments(300000, 4, payment, 300, 0)!.interestSaved > 20000);
  const cleared = extraPayments(300000, 4, payment, 0, 300000)!;
  assert.equal(cleared.faster, null);
  near(cleared.interestSaved, cleared.current.totalInterest);
  const move = refinance(300000, 4, 300, 3, 300, 3000)!;
  assert.equal(move.breakEvenMonths, Math.ceil(3000 / move.monthlySaving));
  near(move.totalSaving, move.monthlySaving * 300 - 3000, 0.5);
  assert.equal(refinance(300000, 3, 300, 4, 300, 0)!.breakEvenMonths, undefined);
});

test('Singapore limits', () => {
  assert.equal(propertyLoanPercent('Private', 0, 360, 35).percent, 75);
  assert.equal(propertyLoanPercent('Private', 0, 360, 36).percent, 55);
  assert.equal(propertyLoanPercent('HDB', 0, 312, 30).percent, 55);
  assert.equal(propertyLoanPercent('Private', 1, 300, 30).percent, 45);
  assert.equal(carLoanPercent(20000), 70);
  assert.equal(carLoanPercent(20001), 60);
});

test('affordability uses the tightest limit', () => {
  const base = { income: 10000, debts: 0, deposit: 1e7, stressRate: 4, months: 300, age: 30, existingHomeLoans: 0 };
  const hdb = affordability({ ...base, type: 'HDB' });
  assert.equal(hdb.limitedBy, 'msr');
  near(hdb.loan, loanForPayment(3000, 4, 300), 0.01);
  near(affordability({ ...base, type: 'HDB', debts: 4000 }).maxPayment, 1500);
  const priv = affordability({ ...base, type: 'Private', deposit: 100000 });
  assert.equal(priv.limitedBy, 'deposit');
  near(priv.price, 400000);
  near(priv.loan, 300000);
  assert.equal(affordability({ ...base, type: 'Private', debts: 9000 }).loan, 0);
});
