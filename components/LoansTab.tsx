import React, { useId, useMemo, useState } from 'react';
import { CurrencySelect } from './CurrencySelect';
import { ArrowRight, Calculator, Car, CircleDollarSign, House, Info, Wallet } from 'lucide-react';
import { CURRENCIES } from '../types';
import type { Loan, LoanInterestMethod, LoanPayment } from '../types';
import { convertCurrency } from '../services/storageService';
import { dateKeyToUtc } from '../services/portfolioAnalyticsService';
import { isStatementLoan, loanInstalment, loanStatus, projectPayoff } from '../services/loanService';
import {
  affordability, carLoanPercent, effectiveRate, extraPayments, MAX_TERM_MONTHS, offerCost, propertyLoanPercent, propertyMaxMonths,
  refinance, repayment, SG, type PropertyType,
} from '../services/loanCalculators';
import { moneyFormatters, SeriesChart, slotColor, useDarkMode } from './SeriesChart';

interface Props {
  baseCurrency: string;
  loans: Loan[];
  payments: LoanPayment[];
  onOpenDebts: () => void;
}

type Money = (value: number) => string;
interface TrackedLoan { id: string; name: string; currency: string; balance: number; annualRate: number; payment: number; months: number }
interface ToolProps { money: Money; currency: string }
interface TrackedToolProps extends ToolProps { tracked: TrackedLoan[]; onCurrency: (currency: string) => void }

const TOOLS = [
  { id: 'repay', label: 'Repayments' },
  { id: 'afford', label: 'Home budget' },
  { id: 'extra', label: 'Pay off faster' },
  { id: 'refinance', label: 'Refinance' },
  { id: 'compare', label: 'Compare offers' },
  { id: 'rate', label: 'True rate' },
] as const;
type ToolId = typeof TOOLS[number]['id'];

const FIELD = 'h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm text-textMain outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';
const LABEL = 'mb-1.5 block text-xs font-semibold text-secondary';
const PANEL = 'rounded-2xl border border-border bg-surface p-4 sm:p-5';

// Blank or invalid fields are NaN, so a result only shows once everything it needs is filled in.
const num = (value: string) => (value.trim() === '' ? NaN : Number(value));
const orZero = (value: string) => (value.trim() === '' ? 0 : Number(value));
const nonNegative = (...values: number[]) => values.every(value => Number.isFinite(value) && value >= 0);
const validTerm = (months: number) => Number.isInteger(months) && months > 0 && months <= MAX_TERM_MONTHS;
const validRate = (rate: number) => nonNegative(rate) && rate <= 100;
const percent = (value: number) => `${value.toFixed(2)}%`;
const duration = (months: number) => {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [years ? `${years} yr` : '', rest || !years ? `${rest} mo` : ''].filter(Boolean).join(' ');
};

const Field: React.FC<{ label: string; value: string; onChange: (value: string) => void; suffix?: string; hint?: string }> = ({ label, value, onChange, suffix, hint }) => {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <div className="relative">
        <input id={id} type="number" inputMode="decimal" min="0" step="any" value={value} onChange={event => onChange(event.target.value)}
          aria-describedby={hint ? `${id}-hint` : undefined} className={`${FIELD} no-spinner ${suffix ? 'pr-14' : ''}`} />
        {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-secondary">{suffix}</span>}
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1 text-[11px] text-secondary">{hint}</p>}
    </div>
  );
};

const Select: React.FC<{ label: string; value: string; onChange: (value: string) => void; options: Array<[string, string]> }> = ({ label, value, onChange, options }) => {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value)} className={`${FIELD} [color-scheme:light] dark:[color-scheme:dark]`}>
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </div>
  );
};
const METHODS: Array<[string, string]> = [['Reducing', 'Reducing balance'], ['Flat', 'Flat rate']];

const Results: React.FC<{ label: string; value: string; note?: string; rows: Array<[string, string]>; children?: React.ReactNode }> = ({ label, value, note, rows, children }) => (
  <div className={PANEL} aria-live="polite">
    <p className="text-xs font-semibold text-secondary">{label}</p>
    <p className="mt-1 break-words text-3xl font-extrabold tabular-nums text-textMain">{value}</p>
    {note && <p className="mt-1 text-xs text-secondary">{note}</p>}
    <dl className="mt-4 divide-y divide-border border-t border-border text-sm">
      {rows.map(([name, text]) => (
        <div key={name} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="text-secondary">{name}</dt>
          <dd className="text-right font-bold tabular-nums text-textMain">{text}</dd>
        </div>
      ))}
    </dl>
    {children}
  </div>
);
const Waiting: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <div className={`${PANEL} flex min-h-40 items-center justify-center text-center text-sm text-secondary`} role="status"><p className="max-w-xs">{children}</p></div>
);
const Note: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <p className="mt-3 flex items-start gap-2 rounded-xl border border-border bg-background p-3 text-xs text-secondary"><Info size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" /><span>{children}</span></p>
);
const Layout: React.FC<{ intro: string; form: React.ReactNode; result: React.ReactNode }> = ({ intro, form, result }) => (
  <div className="grid items-start gap-4 lg:grid-cols-2">
    <div className={PANEL}><p className="mb-4 text-sm text-secondary">{intro}</p><div className="space-y-4">{form}</div></div>
    <div className="min-w-0 space-y-4">{result}</div>
  </div>
);
const Pair: React.FC<{ children?: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;
const NEED_VALUES = `Fill in the fields to see the result. Terms can be up to ${MAX_TERM_MONTHS / 12} years.`;

const TrackedPicker: React.FC<{ tracked: TrackedLoan[]; onPick: (loan: TrackedLoan) => void }> = ({ tracked, onPick }) => {
  const [value, setValue] = useState('');
  if (!tracked.length) return null;
  return <Select label="Fill in from a loan in Debts" value={value} onChange={id => {
    setValue(id);
    const loan = tracked.find(item => item.id === id);
    if (loan) onPick(loan);
  }} options={[['', 'Enter my own numbers'], ...tracked.map((loan): [string, string] => [loan.id, loan.name])]} />;
};

// ---------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------

type LoanType = 'home' | 'car' | 'other';
const LOAN_TYPES: Array<{ id: LoanType; label: string; icon: typeof House }> = [
  { id: 'home', label: 'Home', icon: House }, { id: 'car', label: 'Car', icon: Car }, { id: 'other', label: 'Personal', icon: Wallet },
];
const EXAMPLES: Record<LoanType, { price: string; deposit: string; rate: string; years: string; method: LoanInterestMethod }> = {
  home: { price: '600000', deposit: '25', rate: '3', years: '25', method: 'Reducing' },
  car: { price: '120000', deposit: '40', rate: '2.5', years: '7', method: 'Flat' },
  other: { price: '20000', deposit: '0', rate: '6', years: '3', method: 'Reducing' },
};

const RepaymentTool: React.FC<ToolProps> = ({ money, currency }) => {
  const [type, setType] = useState<LoanType>('home');
  const [forms, setForms] = useState(EXAMPLES);
  const [omv, setOmv] = useState('');
  const dark = useDarkMode();
  const form = forms[type];
  const set = (change: Partial<typeof form>) => setForms(current => ({ ...current, [type]: { ...current[type], ...change } }));

  const price = num(form.price);
  const depositPercent = type === 'other' ? 0 : orZero(form.deposit);
  const rate = num(form.rate);
  const months = Math.round(num(form.years) * 12);
  const principal = price * (1 - depositPercent / 100);
  const valid = nonNegative(price, depositPercent) && principal > 0 && validRate(rate) && validTerm(months);
  const plan = useMemo(() => (valid ? repayment(principal, rate, months, form.method) : null), [valid, principal, rate, months, form.method]);
  const effective = plan && effectiveRate(principal, plan.instalment, months);
  const chart = useMemo(() => {
    if (!plan) return [];
    let interest = 0;
    return [{ year: 0, balance: principal, interest: 0 }, ...plan.years.map(row => {
      interest += row.interest;
      return { year: Math.min(row.year, months / 12), balance: row.balance, interest };
    })];
  }, [plan, principal, months]);
  const axis = moneyFormatters(currency).axis;

  const limits: string[] = [];
  if (plan && currency === 'SGD') {
    const share = 100 - depositPercent;
    if (type === 'car') {
      if (months > SG.carMaxMonths) limits.push('Car loans in Singapore can run for at most 7 years.');
      const cap = omv.trim() && nonNegative(num(omv)) ? carLoanPercent(num(omv)) : 70;
      if (share > cap + 1e-9) limits.push(`${omv.trim() ? 'With this OMV, a' : 'A'} car loan in Singapore can cover at most ${cap}% of the price.`);
    }
    if (type === 'home') {
      if (months > propertyMaxMonths('Private')) limits.push('Home loans in Singapore can run for at most 35 years, or 30 for an HDB flat.');
      if (share > 75 + 1e-9) limits.push('A first home loan from a bank in Singapore can cover at most 75% of the price.');
    }
  }

  return <Layout intro="Work out the monthly payment and what the loan costs in total. The starting numbers are only examples."
    form={<>
      <div role="group" aria-label="Loan type" className="grid grid-cols-3 gap-2">
        {LOAN_TYPES.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" aria-pressed={type === id} onClick={() => setType(id)}
            className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-semibold ${type === id ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-background text-secondary hover:border-primary/50'}`}>
            <Icon size={16} aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      <Field label={type === 'home' ? 'Property price' : type === 'car' ? 'Car price, including COE' : 'Amount to borrow'} value={form.price} onChange={value => set({ price: value })} suffix={currency} />
      {type !== 'other' && <Field label="Down payment" value={form.deposit} onChange={value => set({ deposit: value })} suffix="%"
        hint={principal > 0 && depositPercent >= 0 ? `Pay ${money(price - principal)}, borrow ${money(principal)}` : undefined} />}
      {type === 'car' && currency === 'SGD' && <Field label="Open market value (OMV), optional" value={omv} onChange={setOmv} suffix="SGD" hint="Sets how much of the price you can borrow in Singapore." />}
      <Pair>
        <Field label="Interest rate" value={form.rate} onChange={value => set({ rate: value })} suffix="% / yr" />
        <Field label="Loan term" value={form.years} onChange={value => set({ years: value })} suffix="years" />
      </Pair>
      <Select label="How interest is charged" value={form.method} onChange={value => set({ method: value as LoanInterestMethod })} options={METHODS} />
      <p className="text-[11px] text-secondary">Home loans usually charge on what you still owe (reducing balance). Car loans usually charge on the full amount for the whole term (flat rate).</p>
    </>}
    result={!plan ? <Waiting>{NEED_VALUES}</Waiting> : <>
      <Results label="Monthly payment" value={money(plan.instalment)} note={`For ${duration(months)}`} rows={[
        ['Amount borrowed', money(principal)],
        ['Total interest', money(plan.totalInterest)],
        ['Total repaid', money(plan.totalPaid)],
        ...(form.method === 'Flat' && effective !== undefined ? [['True yearly rate', percent(effective)] as [string, string]] : []),
      ]}>
        {form.method === 'Flat' && effective !== undefined && rate > 0 && <Note>A {rate}% flat rate costs the same as {percent(effective)} on a reducing balance, because you pay interest on the full amount even as you repay it.</Note>}
        {limits.map(text => <Note key={text}>{text}</Note>)}
      </Results>
      <div className={PANEL}>
        <h3 className="text-sm font-bold text-textMain">Balance over time</h3>
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-secondary">
          {['Still owed', 'Interest paid so far'].map((label, index) => <span key={label} className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: slotColor(index, dark) }} />{label}</span>)}
        </div>
        <div className="mt-3 h-56">
          <SeriesChart id="loan-balance" data={chart} xKey="year" dark={dark} format={money} axisFormat={axis}
            tickFormat={value => `Yr ${Number(Number(value).toFixed(1))}`} labelFormat={value => `After ${duration(Math.round(Number(value) * 12))}`}
            series={[{ key: 'balance', label: 'Still owed', color: slotColor(0, dark) }, { key: 'interest', label: 'Interest paid so far', color: slotColor(1, dark) }]} />
        </div>
        <details className="mt-3 border-t border-border pt-3">
          <summary className="cursor-pointer text-sm font-semibold text-primary">Year-by-year table</summary>
          <div className="mt-3 max-h-80 overflow-auto">
            <table className="w-full text-right text-xs tabular-nums">
              <thead className="text-secondary"><tr><th className="py-2 text-left">Year</th><th className="px-2">Interest</th><th className="px-2">Principal</th><th className="pl-2">Still owed</th></tr></thead>
              <tbody>{plan.years.map(row => <tr key={row.year} className="border-t border-border text-textMain"><td className="py-2 text-left">{row.year}</td><td className="px-2">{money(row.interest)}</td><td className="px-2">{money(row.principal)}</td><td className="pl-2">{money(row.balance)}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      </div>
    </>} />;
};

const AffordTool: React.FC<ToolProps & { trackedInstalments: number }> = ({ money, currency, trackedInstalments }) => {
  const [form, setForm] = useState({ type: 'HDB' as PropertyType, income: '', debts: '', deposit: '', rate: String(SG.stressRate), years: '25', age: '', homeLoans: '0' });
  const set = (change: Partial<typeof form>) => setForm(current => ({ ...current, ...change }));
  const input = {
    type: form.type, income: num(form.income), debts: orZero(form.debts), deposit: num(form.deposit), stressRate: num(form.rate),
    months: Math.round(num(form.years) * 12), age: num(form.age), existingHomeLoans: Number(form.homeLoans),
  };
  const tooLong = input.months > propertyMaxMonths(form.type);
  const valid = nonNegative(input.income, input.debts, input.deposit) && input.income > 0 && input.age > 0 && validRate(input.stressRate) && validTerm(input.months);
  const result = valid && !tooLong ? affordability(input) : null;
  const reasons = {
    deposit: 'Your down payment is what limits the price. More cash or CPF would raise it.',
    msr: `The ${SG.msr}% limit on home loan payments for HDB flats is what limits the price.`,
    tdsr: `The ${SG.tdsr}% limit on all your monthly debt payments is what limits the price.`,
  };
  return <Layout intro="Estimate the most you could borrow from a bank for a home in Singapore, using MAS limits."
    form={<>
      <Pair>
        <Select label="Property" value={form.type} onChange={value => set({ type: value as PropertyType })} options={[['HDB', 'HDB flat'], ['Private', 'Private property']]} />
        <Select label="Home loans you already have" value={form.homeLoans} onChange={value => set({ homeLoans: value })} options={[['0', 'None'], ['1', 'One'], ['2', 'Two or more']]} />
      </Pair>
      <Field label="Monthly income before CPF and tax" value={form.income} onChange={value => set({ income: value })} suffix={currency} hint="Banks usually count only part of variable income, such as commission." />
      <Field label="Other monthly debt payments" value={form.debts} onChange={value => set({ debts: value })} suffix={currency} hint="Include car, study and personal loans, and credit cards." />
      {trackedInstalments > 0 && <button type="button" onClick={() => set({ debts: trackedInstalments.toFixed(2) })} className="text-left text-xs font-semibold text-primary hover:underline">Use {money(trackedInstalments)} from Debts (credit cards not included)</button>}
      <Field label="Cash and CPF for the down payment" value={form.deposit} onChange={value => set({ deposit: value })} suffix={currency} />
      <Pair>
        <Field label="Your age" value={form.age} onChange={value => set({ age: value })} suffix="years" />
        <Field label="Loan term" value={form.years} onChange={value => set({ years: value })} suffix="years" />
      </Pair>
      <Field label="Interest rate used for the check" value={form.rate} onChange={value => set({ rate: value })} suffix="% / yr" hint={`Banks check at ${SG.stressRate}% or the loan's own rate, whichever is higher.`} />
    </>}
    result={tooLong ? <Waiting>{form.type === 'HDB' ? 'Loans for HDB flats can run for at most 30 years.' : 'Loans for private property can run for at most 35 years.'}</Waiting>
      : !result ? <Waiting>Enter your income, down payment and age to see your budget.</Waiting>
        : <Results label="Highest property price" value={money(result.price)} note={reasons[result.limitedBy]} rows={[
          ['Loan amount', money(result.loan)],
          ['Most you can borrow on your income', money(result.incomeLoan)],
          ['Highest monthly payment allowed', money(result.maxPayment)],
          ['Most a bank can lend', `${result.percent}% of the price`],
        ]}>
          {result.reduced && <Note>The bank can lend a smaller share because the loan is longer than {form.type === 'HDB' ? 25 : 30} years or runs past age 65. A shorter term could raise it to {propertyLoanPercent(form.type, input.existingHomeLoans, 12, 0).percent}%.</Note>}
          {input.stressRate < SG.stressRate && <Note>Banks check at {SG.stressRate}% or more, so they may lend less than this.</Note>}
          <Note>This is an estimate, not a loan approval. It leaves out stamp duty, legal fees and the part of the down payment that must be in cash. Loans from HDB itself follow different rules, and executive condos can have the 30% limit too.</Note>
          <p className="mt-3 text-[11px] text-secondary">Limits checked with <a className="font-semibold text-primary hover:underline" href="https://www.mas.gov.sg/regulation/explainers/new-housing-loans" target="_blank" rel="noopener noreferrer">MAS</a> in December 2026.</p>
        </Results>} />;
};

const ExtraTool: React.FC<TrackedToolProps> = ({ money, currency, tracked, onCurrency }) => {
  const [form, setForm] = useState({ balance: '', rate: '', payment: '', extra: '', lump: '' });
  const set = (change: Partial<typeof form>) => setForm(current => ({ ...current, ...change }));
  const balance = num(form.balance), rate = num(form.rate), payment = num(form.payment), extra = orZero(form.extra), lump = orZero(form.lump);
  const valid = nonNegative(balance, payment, extra, lump) && balance > 0 && payment > 0 && validRate(rate);
  const result = valid ? extraPayments(balance, rate, payment, extra, Math.min(lump, balance)) : null;
  return <Layout intro="See how much time and interest you save by paying more than you have to."
    form={<>
      <TrackedPicker tracked={tracked} onPick={loan => { onCurrency(loan.currency); set({ balance: loan.balance.toFixed(2), rate: String(loan.annualRate), payment: loan.payment.toFixed(2) }); }} />
      <Field label="Amount still owed" value={form.balance} onChange={value => set({ balance: value })} suffix={currency} />
      <Pair>
        <Field label="Interest rate" value={form.rate} onChange={value => set({ rate: value })} suffix="% / yr" />
        <Field label="Monthly payment" value={form.payment} onChange={value => set({ payment: value })} suffix={currency} />
      </Pair>
      <Pair>
        <Field label="Extra each month" value={form.extra} onChange={value => set({ extra: value })} suffix={currency} />
        <Field label="One-time payment now" value={form.lump} onChange={value => set({ lump: value })} suffix={currency} />
      </Pair>
      <p className="text-[11px] text-secondary">For loans that charge interest on what you still owe. On a flat-rate loan the interest is fixed, so paying extra saves only what your lender agrees to refund.</p>
    </>}
    result={!valid ? <Waiting>Enter what you owe, the rate and your monthly payment.</Waiting>
      : !result ? <Waiting>This monthly payment is too low to pay off the loan. It has to be more than {money(balance * rate / 1200)}, the first month's interest.</Waiting>
        : <Results label="Interest saved" value={money(result.interestSaved)} note={result.monthsSaved > 0 ? `Debt-free ${duration(result.monthsSaved)} sooner` : 'Add an extra payment to see what you save.'} rows={[
          ['Time left now', duration(result.current.months)],
          ['Time left with extra', result.faster ? duration(result.faster.months) : 'Paid off now'],
          ['Interest left now', money(result.current.totalInterest)],
          ['Interest left with extra', money(result.faster?.totalInterest ?? 0)],
        ]}><Note>Check whether your lender charges a fee for paying early.</Note></Results>} />;
};

const RefinanceTool: React.FC<TrackedToolProps> = ({ money, currency, tracked, onCurrency }) => {
  const [form, setForm] = useState({ balance: '', rate: '', months: '', newRate: '', newMonths: '', costs: '' });
  const set = (change: Partial<typeof form>) => setForm(current => ({ ...current, ...change }));
  const balance = num(form.balance), rate = num(form.rate), months = num(form.months), newRate = num(form.newRate), costs = orZero(form.costs);
  const newMonths = form.newMonths.trim() ? num(form.newMonths) : months;
  const valid = nonNegative(balance, costs) && balance > 0 && validRate(rate) && validRate(newRate) && validTerm(months) && validTerm(newMonths);
  const result = valid ? refinance(balance, rate, months, newRate, newMonths, costs) : null;
  const verdict = !result ? '' : result.totalSaving > 0
    ? result.breakEvenMonths === undefined ? 'Monthly payments are not lower, but you pay less overall.'
      : result.breakEvenMonths > newMonths ? 'You pay less overall.' : costs > 0 ? `Lower payments cover the switching costs after ${duration(result.breakEvenMonths)}.` : 'Payments are lower from the first month.'
    : result.monthlySaving > 0 ? 'Monthly payments are lower, but you pay more overall.' : 'Switching costs you more.';
  return <Layout intro="Check whether moving to a new rate is worth the cost of switching."
    form={<>
      <TrackedPicker tracked={tracked} onPick={loan => { onCurrency(loan.currency); set({ balance: loan.balance.toFixed(2), rate: String(loan.annualRate), months: String(loan.months) }); }} />
      <Field label="Amount still owed" value={form.balance} onChange={value => set({ balance: value })} suffix={currency} />
      <Pair>
        <Field label="Current rate" value={form.rate} onChange={value => set({ rate: value })} suffix="% / yr" />
        <Field label="Time left" value={form.months} onChange={value => set({ months: value })} suffix="months" />
        <Field label="New rate" value={form.newRate} onChange={value => set({ newRate: value })} suffix="% / yr" />
        <Field label="New term, optional" value={form.newMonths} onChange={value => set({ newMonths: value })} suffix="months" hint="Blank keeps the time left." />
      </Pair>
      <Field label="Switching costs" value={form.costs} onChange={value => set({ costs: value })} suffix={currency} hint="Legal, valuation and early repayment fees, less any cash rebate." />
    </>}
    result={!result ? <Waiting>Enter what you owe, both rates and the months left.</Waiting>
      : <Results label={result.totalSaving >= 0 ? 'Total saved after costs' : 'Total extra cost'} value={money(Math.abs(result.totalSaving))} note={verdict} rows={[
        ['Current monthly payment', money(result.current.instalment)],
        ['New monthly payment', money(result.next.instalment)],
        [result.monthlySaving >= 0 ? 'Lower each month by' : 'Higher each month by', money(Math.abs(result.monthlySaving))],
        ['Current interest left', money(result.current.totalInterest)],
        ['New interest plus costs', money(result.next.totalInterest + costs)],
      ]}><Note>This assumes both rates stay the same for the whole term. Many home loan rates change after the first few years.</Note></Results>} />;
};

const CompareTool: React.FC<ToolProps> = ({ money, currency }) => {
  const [amount, setAmount] = useState('');
  const [years, setYears] = useState('');
  const [offers, setOffers] = useState([1, 2, 3].map(id => ({ id, rate: '', method: 'Reducing' as LoanInterestMethod, fee: '' })));
  const principal = num(amount), months = Math.round(num(years) * 12);
  const ready = nonNegative(principal) && principal > 0 && validTerm(months);
  const costs = offers.map(offer => {
    const annualRate = num(offer.rate), fee = orZero(offer.fee);
    return ready && validRate(annualRate) && nonNegative(fee) && fee < principal ? offerCost(principal, months, { annualRate, method: offer.method, fee }) : null;
  });
  const filled = costs.filter(cost => cost !== null);
  const best = filled.length > 1 ? Math.min(...filled.map(cost => cost!.totalCost)) : undefined;
  return (
    <div className="space-y-4">
      <div className={PANEL}>
        <p className="mb-4 text-sm text-secondary">Put up to three offers side by side for the same amount and term.</p>
        <div className="grid grid-cols-2 gap-3 sm:max-w-md"><Field label="Amount to borrow" value={amount} onChange={setAmount} suffix={currency} /><Field label="Loan term" value={years} onChange={setYears} suffix="years" /></div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {offers.map((offer, index) => {
          const cost = costs[index];
          const isBest = cost && best !== undefined && cost.totalCost - best < 0.005;
          const set = (change: Partial<typeof offer>) => setOffers(current => current.map(item => (item.id === offer.id ? { ...item, ...change } : item)));
          return (
            <section key={offer.id} aria-label={`Offer ${offer.id}`} className={`${PANEL} ${isBest ? 'ring-2 ring-primary' : ''}`}>
              <div className="mb-3 flex min-h-6 items-center justify-between"><h3 className="text-sm font-bold text-textMain">Offer {offer.id}</h3>{isBest && <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">Lowest cost</span>}</div>
              <div className="space-y-3">
                <Field label="Interest rate" value={offer.rate} onChange={value => set({ rate: value })} suffix="% / yr" />
                <Select label="How interest is charged" value={offer.method} onChange={value => set({ method: value as LoanInterestMethod })} options={METHODS} />
                <Field label="Fees paid upfront" value={offer.fee} onChange={value => set({ fee: value })} suffix={currency} />
              </div>
              <dl className="mt-4 space-y-2 border-t border-border pt-3 text-sm" aria-live="polite">
                {([['Monthly payment', cost ? money(cost.instalment) : '–'], ['Interest and fees', cost ? money(cost.totalCost) : '–'], ['True yearly rate', cost?.effective !== undefined ? percent(cost.effective) : '–']] as Array<[string, string]>).map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-3"><dt className="text-secondary">{label}</dt><dd className="text-right font-bold tabular-nums text-textMain">{value}</dd></div>
                ))}
              </dl>
            </section>
          );
        })}
      </div>
    </div>
  );
};

const RateTool: React.FC<ToolProps> = ({ money, currency }) => {
  const [form, setForm] = useState({ amount: '', payment: '', months: '', fee: '' });
  const set = (change: Partial<typeof form>) => setForm(current => ({ ...current, ...change }));
  const amount = num(form.amount), payment = num(form.payment), months = num(form.months), fee = orZero(form.fee);
  const valid = nonNegative(amount, payment, fee) && amount > fee && payment > 0 && validTerm(months);
  const effective = valid ? effectiveRate(amount - fee, payment, months) : undefined;
  const interest = payment * months - amount;
  return <Layout intro="Quoted a monthly payment? Find the yearly rate you would really pay, including fees."
    form={<>
      <Field label="Loan amount" value={form.amount} onChange={value => set({ amount: value })} suffix={currency} />
      <Pair>
        <Field label="Monthly payment" value={form.payment} onChange={value => set({ payment: value })} suffix={currency} />
        <Field label="Number of payments" value={form.months} onChange={value => set({ months: value })} suffix="months" />
      </Pair>
      <Field label="Fees paid upfront" value={form.fee} onChange={value => set({ fee: value })} suffix={currency} />
    </>}
    result={!valid ? <Waiting>Enter the loan amount, monthly payment and number of payments.</Waiting>
      : effective === undefined ? <Waiting>These payments add up to less than the loan. Check the numbers.</Waiting>
        : <Results label="True yearly rate" value={percent(effective)} note="On a reducing balance, including fees" rows={[
          ['Same as a flat rate of', interest >= 0 ? percent(interest / amount / (months / 12) * 100) : '–'],
          ['Total repaid', money(payment * months)],
          ['Interest and fees', money(interest + fee)],
        ]}><Note>Use the true yearly rate to compare loans. Lenders call it the effective interest rate (EIR). Theirs may differ slightly, depending on how they compound it.</Note></Results>} />;
};

// ---------------------------------------------------------------------------------------------
// Tab
// ---------------------------------------------------------------------------------------------

const LoansTab: React.FC<Props> = ({ baseCurrency, loans, payments, onOpenDebts }) => {
  const [tool, setTool] = useState<ToolId>('repay');
  const [currency, setCurrency] = useState(baseCurrency);
  const money = useMemo(() => moneyFormatters(currency).money, [currency]);
  const currencies = CURRENCIES.includes(currency) ? CURRENCIES : [currency, ...CURRENCIES];

  const active = useMemo(() => loans.filter(loan => !loan.isArchived && !isStatementLoan(loan) && !loanStatus(loan, payments).cleared), [loans, payments]);
  // Extra payments and refinancing only make sense where interest follows the balance.
  const tracked = useMemo(() => {
    const asOf = dateKeyToUtc(new Date().toLocaleDateString('en-CA'));
    return active.filter(loan => loan.interestMethod === 'Reducing').flatMap((loan): TrackedLoan[] => {
      const payment = loanInstalment(loan);
      const projection = projectPayoff(loan, payments, asOf);
      if (!payment || !projection || !Number.isFinite(projection.months)) return [];
      return [{ id: loan.id, name: loan.name, currency: loan.currency, balance: loanStatus(loan, payments).outstanding, annualRate: loan.annualRate, payment, months: projection.months }];
    });
  }, [active, payments]);
  const trackedInstalments = active.reduce((sum, loan) => sum + convertCurrency(loanInstalment(loan) ?? 0, loan.currency, currency), 0);

  const shared = { money, currency };
  const panels: Record<ToolId, React.ReactNode> = {
    repay: <RepaymentTool {...shared} />,
    afford: <AffordTool {...shared} trackedInstalments={trackedInstalments} />,
    extra: <ExtraTool {...shared} tracked={tracked} onCurrency={setCurrency} />,
    refinance: <RefinanceTool {...shared} tracked={tracked} onCurrency={setCurrency} />,
    compare: <CompareTool {...shared} />,
    rate: <RateTool {...shared} />,
  };

  return (
    <div className="space-y-4 pb-24 animate-fade-in">
      <header className="flex flex-col gap-4 rounded-3xl border border-border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="rounded-2xl bg-primary/10 p-3 text-primary"><Calculator size={24} aria-hidden="true" /></span>
          <div>
            <h2 className="text-xl font-bold text-textMain">Loan calculators</h2>
            <p className="mt-1 text-xs text-secondary">Plan a home, car or personal loan before you sign.</p>
            <button type="button" onClick={onOpenDebts} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">Track loans you already have in Debts <ArrowRight size={12} aria-hidden="true" /></button>
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs font-semibold text-secondary"><CircleDollarSign size={16} aria-hidden="true" />Currency
          <CurrencySelect value={currency} onChange={event => setCurrency(event.target.value)} codes={currencies} compact />
        </label>
      </header>
      <div role="group" aria-label="Loan calculators" className="flex flex-wrap gap-2">
        {TOOLS.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={tool === id} onClick={() => setTool(id)}
            className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${tool === id ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-secondary hover:border-primary/50 hover:text-textMain'}`}>{label}</button>
        ))}
      </div>
      {/* All tools stay mounted so switching between them keeps what was typed. */}
      {TOOLS.map(({ id }) => <div key={id} hidden={tool !== id}>{panels[id]}</div>)}
    </div>
  );
};

export default LoansTab;
