// Planning maths for the Loans tab. Loans already being repaid are tracked in loanService.
import type { LoanInterestMethod, LoanKind } from '../types';
import { standardInstalment } from './loanService';

const SETTLED = 0.005;
export const MAX_TERM_MONTHS = 600;

export interface YearRow { year: number; paid: number; interest: number; principal: number; balance: number }
export interface Repayment { instalment: number; months: number; totalInterest: number; totalPaid: number; years: YearRow[] }

// Month-by-month reducing-balance repayment at a fixed payment, grouped by year. Null when the
// payment never clears the loan.
export const repay = (principal: number, annualRate: number, payment: number): Repayment | null => {
  const r = annualRate / 1200;
  if (!(principal > 0) || !(payment > principal * r)) return null;
  const years: YearRow[] = [];
  let balance = principal;
  let months = 0;
  let totalInterest = 0;
  while (balance > SETTLED) {
    if (months >= MAX_TERM_MONTHS * 2) return null;
    const interest = balance * r;
    // A few leftover cents, from a payment rounded to the cent, go into the last payment
    // instead of adding a month.
    const due = balance + interest;
    const paid = due <= payment * 1.01 ? due : payment;
    balance = Math.max(0, balance + interest - paid);
    if (months % 12 === 0) years.push({ year: months / 12 + 1, paid: 0, interest: 0, principal: 0, balance });
    const row = years[years.length - 1];
    row.paid += paid; row.interest += interest; row.principal += paid - interest; row.balance = balance;
    totalInterest += interest;
    months += 1;
  }
  return { instalment: payment, months, totalInterest, totalPaid: principal + totalInterest, years };
};

// A new loan over a fixed term. Flat interest is charged on the full amount and spread evenly.
export const repayment = (principal: number, annualRate: number, termMonths: number, method: LoanInterestMethod): Repayment | null => {
  const instalment = standardInstalment({ principal, annualRate, termMonths, interestMethod: method });
  if (!instalment) return null;
  const years: YearRow[] = [];
  let totalInterest = 0;
  let balance = principal;
  for (let month = 0; month < termMonths; month += 1) {
    const interest = method === 'Flat' ? (principal * annualRate) / 1200 : (balance * annualRate) / 1200;
    balance = Math.max(0, balance + interest - instalment);
    if (month === termMonths - 1) balance = 0;
    if (month % 12 === 0) years.push({ year: month / 12 + 1, paid: 0, interest: 0, principal: 0, balance });
    const row = years[years.length - 1];
    row.paid += instalment; row.interest += interest; row.principal += instalment - interest; row.balance = balance;
    totalInterest += interest;
  }
  return { instalment, months: termMonths, totalInterest, totalPaid: principal + totalInterest, years };
};

// The most that can be borrowed for a given monthly payment.
export const loanForPayment = (payment: number, annualRate: number, months: number) => {
  if (!(payment > 0) || !(months > 0)) return 0;
  const r = annualRate / 1200;
  return r === 0 ? payment * months : (payment * (1 - Math.pow(1 + r, -months))) / r;
};

// The yearly reducing-balance rate (monthly rate x 12) at which the payments equal the cash
// received, so fees and flat interest show up in one comparable number. Undefined when the
// payments don't add up to the amount received.
export const effectiveRate = (received: number, payment: number, months: number): number | undefined => {
  if (!(received > 0) || !(payment > 0) || !(months > 0)) return undefined;
  const surplus = payment * months - received;
  if (surplus < -0.01) return undefined;
  if (surplus <= 0.01) return 0;
  let low = 0;
  let high = 1200;
  for (let i = 0; i < 100; i += 1) {
    const mid = (low + high) / 2;
    if (loanForPayment(payment, mid, months) > received) low = mid; else high = mid;
  }
  return (low + high) / 2;
};

export interface Offer { annualRate: number; method: LoanInterestMethod; fee: number }
// What an offer really costs. The fee is treated as paid upfront.
export const offerCost = (principal: number, months: number, offer: Offer) => {
  const plan = repayment(principal, offer.annualRate, months, offer.method);
  if (!plan) return null;
  return { instalment: plan.instalment, totalCost: plan.totalInterest + offer.fee, effective: effectiveRate(principal - offer.fee, plan.instalment, months) };
};

export const extraPayments = (balance: number, annualRate: number, payment: number, extraMonthly: number, lumpSum: number) => {
  const current = repay(balance, annualRate, payment);
  if (!current) return null;
  const left = balance - lumpSum;
  const faster = left <= SETTLED ? null : repay(left, annualRate, payment + extraMonthly);
  return { current, faster, monthsSaved: current.months - (faster?.months ?? 0), interestSaved: current.totalInterest - (faster?.totalInterest ?? 0) };
};

export const refinance = (balance: number, currentRate: number, monthsLeft: number, newRate: number, newMonths: number, costs: number) => {
  const current = repayment(balance, currentRate, monthsLeft, 'Reducing');
  const next = repayment(balance, newRate, newMonths, 'Reducing');
  if (!current || !next) return null;
  const monthlySaving = current.instalment - next.instalment;
  return {
    current, next, monthlySaving,
    totalSaving: current.totalInterest - next.totalInterest - costs,
    // Months of lower payments needed to earn back the switching costs.
    breakEvenMonths: monthlySaving > 0.005 ? Math.ceil(costs / monthlySaving) : undefined,
  };
};

// ---------------------------------------------------------------------------------------------
// Singapore limits, from MAS (checked 27 Dec 2026):
// https://www.mas.gov.sg/regulation/explainers/new-housing-loans/loan-tenure-and-loan-to-value-limits
// https://www.mas.gov.sg/regulation/explainers/new-housing-loans/msr-and-tdsr-rules
// https://www.mas.gov.sg/regulation/explainers/motor-vehicle-loans
// They cover loans from banks; loans from HDB itself follow HDB's own rules.
// ---------------------------------------------------------------------------------------------
export const SG = { tdsr: 55, msr: 30, stressRate: 4, carOmvThreshold: 20000, carMaxMonths: 84 };
export type PropertyType = 'HDB' | 'Private';
export const propertyMaxMonths = (type: PropertyType) => (type === 'HDB' ? 30 : 35) * 12;
export const carLoanPercent = (omv: number) => (omv <= SG.carOmvThreshold ? 70 : 60);

// Share of the price a bank may lend. Lower for long loans or ones running past age 65.
export const propertyLoanPercent = (type: PropertyType, existingHomeLoans: number, months: number, age: number) => {
  const reduced = months > (type === 'HDB' ? 25 : 30) * 12 || age + months / 12 > 65;
  const limits = [[75, 55], [45, 25], [35, 15]][Math.min(2, Math.max(0, existingHomeLoans))];
  return { percent: limits[reduced ? 1 : 0], reduced };
};

export interface AffordInput { type: PropertyType; income: number; debts: number; deposit: number; stressRate: number; months: number; age: number; existingHomeLoans: number }
export const affordability = (input: AffordInput) => {
  const tdsrRoom = Math.max(0, (input.income * SG.tdsr) / 100 - input.debts);
  const msrRoom = input.type === 'HDB' ? (input.income * SG.msr) / 100 : Infinity;
  const maxPayment = Math.min(tdsrRoom, msrRoom);
  const incomeLoan = loanForPayment(maxPayment, input.stressRate, input.months);
  const { percent, reduced } = propertyLoanPercent(input.type, input.existingHomeLoans, input.months, input.age);
  const depositPrice = input.deposit / (1 - percent / 100);
  const price = Math.min(incomeLoan + input.deposit, depositPrice);
  return {
    maxPayment, incomeLoan, percent, reduced, price,
    loan: Math.max(0, price - input.deposit),
    limitedBy: depositPrice < incomeLoan + input.deposit ? 'deposit' as const : msrRoom < tdsrRoom ? 'msr' as const : 'tdsr' as const,
  };
};

// ---------------------------------------------------------------------------------------------
// Malaysia and everywhere else (checked 27 Dec 2026)
// Home loans run at most 35 years, and a third or later one covers at most 70% of the price
// (Bank Negara Malaysia). How much of your income can go to debt is each bank's own policy, so
// that share is only a starting value the user can change.
// ---------------------------------------------------------------------------------------------
export const MY = { homeMaxMonths: 420, thirdHomePercent: 70 };

// The Hire-Purchase (Amendment) Act 2026 ended flat-rate car loans in Malaysia on 1 June 2026.
export const MY_REDUCING_CAR_LOANS_FROM = '2026-06-01';
export const usualInterestMethod = (kind: LoanKind, currency: string, startDate: string): LoanInterestMethod => {
  if (kind === 'Car') return currency === 'MYR' && startDate >= MY_REDUCING_CAR_LOANS_FROM ? 'Reducing' : 'Flat';
  return kind === 'Instalment plan' ? 'Flat' : 'Reducing';
};

export interface HomeBudgetInput { income: number; debts: number; deposit: number; rate: number; months: number; debtShare: number; loanPercent: number }
export const homeBudget = (input: HomeBudgetInput) => {
  const maxPayment = Math.max(0, (input.income * input.debtShare) / 100 - input.debts);
  const incomeLoan = loanForPayment(maxPayment, input.rate, input.months);
  const depositPrice = input.loanPercent >= 100 ? Infinity : input.deposit / (1 - input.loanPercent / 100);
  const price = Math.min(incomeLoan + input.deposit, depositPrice);
  return { maxPayment, incomeLoan, price, loan: Math.max(0, price - input.deposit), limitedBy: depositPrice < incomeLoan + input.deposit ? 'deposit' as const : 'income' as const };
};
