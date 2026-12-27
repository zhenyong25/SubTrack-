import React, { useMemo, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dcf, ratios, type Financials, type Ratios } from '../../services/fundamentalsMath';
import { chartChrome, slotColor, useDarkMode } from '../SeriesChart';
import { BOX, Formula, H3, LessonList, NOTE, NumberField, Quiz, Slider, Source, Stat, money, pct, signedPct, tone, type Lesson, type Question } from './LearnKit';
import { Figures } from './LearnCharts';

const LESSONS: Lesson[] = [
  {
    id: 'fa-statements', title: 'The three financial statements', summary: 'Income statement, balance sheet and cash flow, and how they connect.',
    body: <>
      <ul>
        <li><b>Income statement</b> covers a period: revenue − costs = profit. Read it from the top line (revenue) through gross profit and operating income down to net income.</li>
        <li><b>Balance sheet</b> is a snapshot on one date: what the company owns (assets), owes (liabilities) and what's left for shareholders (equity). Assets = liabilities + equity.</li>
        <li><b>Cash flow statement</b> shows the cash that actually moved: operating, investing (e.g. capex) and financing (debt, buybacks, dividends).</li>
      </ul>
      <p>Profit includes accounting estimates, while cash is harder to dress up. A company that reports rising profit while its operating cash flow falls deserves a closer look.</p>
      <p>Where to find them: annual reports (10-K) and quarterly reports (10-Q) on <Source href="https://www.sec.gov/edgar/search/">SEC EDGAR</Source> for US companies, or the investor-relations page and the exchange's announcements (SGX, HKEX, Bursa) elsewhere.</p>
    </>,
    takeaway: 'Start with revenue growth, margins and cash flow, then check that the balance sheet can survive a bad year.',
  },
  {
    id: 'fa-profit', title: 'Profitability: margins and ROE', summary: 'How much of each dollar of sales becomes profit, and how well capital is used.',
    body: <>
      <Formula>Gross margin = gross profit ÷ revenue · Operating margin = operating income ÷ revenue · Net margin = net income ÷ revenue</Formula>
      <ul>
        <li><b>Gross margin</b> reflects pricing power and production cost. Software can run at 70–80%; supermarkets are often under 30%. Compare within an industry.</li>
        <li><b>Operating margin</b> is after running costs (staff, marketing, R&D). Rising margins as sales grow show <b>operating leverage</b>.</li>
        <li><b>Return on equity (ROE)</b> = net income ÷ shareholders' equity. A high, steady ROE can indicate a strong business, but debt also inflates ROE (less equity), so check it alongside debt.</li>
      </ul>
    </>,
    takeaway: 'Look for margins that are stable or rising over several years, not one good year.',
  },
  {
    id: 'fa-valuation', title: 'Valuation multiples', summary: 'P/E, P/S, P/B, EV/EBIT and PEG: what you pay for what you get.',
    body: <>
      <Formula>P/E = price ÷ earnings per share · EV = market cap + debt − cash · EV/EBIT = EV ÷ operating income · PEG = P/E ÷ growth %</Formula>
      <ul>
        <li><b>P/E</b> is how many years of current earnings the price represents. It's meaningless when earnings are negative.</li>
        <li><b>EV/EBIT</b> includes debt, so it compares companies with different borrowing more fairly than P/E.</li>
        <li><b>P/S</b> is useful for young, unprofitable companies. <b>P/B</b> is useful for banks and asset-heavy firms.</li>
        <li><b>PEG</b> adjusts P/E for growth. Around 1 has traditionally been read as "fair". It depends heavily on the growth estimate you put in.</li>
      </ul>
      <p>There is no universal "good" multiple. Compare a company with its <b>own history</b> and its <b>direct peers</b>, and ask why it's cheaper or dearer.</p>
    </>,
    takeaway: 'A low multiple is not automatically cheap: the market may be expecting earnings to fall.',
  },
  {
    id: 'fa-health', title: 'Balance sheet strength', summary: 'Debt, cash and whether the company can survive a downturn.',
    body: <>
      <ul>
        <li><b>Debt-to-equity</b> = total debt ÷ equity. Higher means more financial risk, but normal levels differ by industry (utilities borrow more than software firms).</li>
        <li><b>Net debt</b> = debt − cash. Net cash (negative net debt) gives the company room to manoeuvre.</li>
        <li>Check when the debt is due and whether operating cash flow comfortably covers the interest.</li>
        <li>Watch for share count growth (<b>dilution</b>): it shrinks your slice of the business.</li>
      </ul>
    </>,
    takeaway: 'Companies rarely go bust from low profits alone. They go bust when debt falls due and the cash isn\'t there.',
  },
  {
    id: 'fa-cash', title: 'Free cash flow and dividends', summary: 'The cash a business can actually return to owners.',
    body: <>
      <Formula>Free cash flow (FCF) = operating cash flow − capital expenditure · FCF yield = FCF ÷ market cap</Formula>
      <ul>
        <li><b>FCF</b> is what's left after keeping the business running and growing. It funds dividends, buybacks and debt repayment.</li>
        <li><b>Cash conversion</b> = operating cash flow ÷ net income. Consistently above 1 suggests good-quality earnings; consistently well below 1 is a warning sign.</li>
        <li><b>Payout ratio</b> = dividends ÷ earnings. Above 100% for long means the dividend is being paid from somewhere other than earnings.</li>
      </ul>
    </>,
    takeaway: 'Dividends and buybacks are only as safe as the free cash flow behind them.',
  },
  {
    id: 'fa-dcf', title: 'Intrinsic value with a DCF', summary: 'A business is worth the cash it will produce, discounted to today.',
    body: <>
      <p>A <b>discounted cash flow (DCF)</b> estimates future free cash flows, then discounts each one back to today at your <b>required return</b>, because $1 in ten years is worth less than $1 now.</p>
      <Formula>Value = Σ FCFₜ ÷ (1 + r)ᵗ + terminal value ÷ (1 + r)ᴺ · terminal value = FCFₙ × (1 + g) ÷ (r − g)</Formula>
      <ul>
        <li>The <b>terminal value</b> (everything after the forecast years) is often more than half the total, so small changes in r or g swing the answer a lot. Watch the sensitivity table in the lab.</li>
        <li>The terminal growth rate should be modest (around long-run inflation or GDP growth) and must be below r.</li>
        <li>Buy with a <b>margin of safety</b>: a price well below your estimate, because the estimate will be wrong.</li>
      </ul>
    </>,
    takeaway: 'A DCF doesn\'t give you the answer. It shows which assumptions the price depends on.',
  },
  {
    id: 'fa-quality', title: 'Beyond the numbers', summary: 'Moat, management and the story behind the figures.',
    body: <>
      <ul>
        <li><b>Moat:</b> what stops competitors? Examples are brand, network effects, switching costs, low-cost production and patents.</li>
        <li><b>Management:</b> track record, how they allocate capital, whether they own shares, and how candid their reports are.</li>
        <li><b>Industry:</b> is it growing? Is it being disrupted? Who has pricing power?</li>
        <li><b>Risks:</b> read the "Risk factors" section of the annual report, including customer concentration, regulation and currency.</li>
      </ul>
    </>,
    takeaway: 'The numbers tell you what happened; the moat and management tell you whether it can continue.',
  },
];

const QUESTIONS: Question[] = [
  { q: 'Price $60, earnings per share $3, expected growth 15% a year. The PEG ratio is…', options: ['0.75', '1.33', '20', '4'], answer: 1, why: 'P/E = 60 ÷ 3 = 20. PEG = 20 ÷ 15 ≈ 1.33.' },
  { q: 'Net income keeps rising but operating cash flow has fallen for three years. The best response?', options: ['Ignore it, profit is what matters', 'Investigate: earnings quality may be weak', 'Buy more, it\'s cheap on P/E', 'It means the company is debt-free'], answer: 1, why: 'Profit includes accruals and estimates. Persistently weaker cash than profit (low cash conversion) can mean receivables or inventory are building up, or aggressive accounting.' },
  { q: 'Why can EV/EBIT compare companies more fairly than P/E?', options: ['It ignores taxes and debt', 'It includes debt and cash in the price', 'It uses revenue instead of profit', 'It is always lower'], answer: 1, why: 'Enterprise value adds debt and subtracts cash, so two firms with the same business but different borrowing look comparable.' },
  { q: 'In a DCF, raising the discount rate (r) will…', options: ['Raise the value', 'Lower the value', 'Not change it', 'Only change the terminal growth'], answer: 1, why: 'Future cash is divided by (1 + r)ᵗ, so a higher required return shrinks every discounted flow, and especially the terminal value.' },
  { q: 'A company has ROE of 35%, but its debt-to-equity is 4×. What should you keep in mind?', options: ['High ROE always means a great business', 'Leverage can inflate ROE', 'ROE ignores net income', 'Debt lowers ROE'], answer: 1, why: 'ROE = net income ÷ equity. Borrowing shrinks equity relative to assets, which pushes ROE up while adding risk. Compare with return on assets and with peers.' },
];

// ------------------------------------------------------------------------------------------- lab

// A made-up company, so every input is filled in to start with.
const EXAMPLE: Financials = {
  price: 48, shares: 500, revenue: 12000, grossProfit: 5400, operatingIncome: 2100, netIncome: 1500,
  equity: 7500, debt: 2500, cash: 1500, operatingCashFlow: 2000, capex: 600, dividendsPerShare: 1.2, growth: 0.1,
};
const FIELDS: Array<[keyof Financials, string, string?]> = [
  ['price', 'Share price', '$'], ['shares', 'Shares outstanding', 'm'], ['revenue', 'Revenue', '$m'], ['grossProfit', 'Gross profit', '$m'],
  ['operatingIncome', 'Operating income (EBIT)', '$m'], ['netIncome', 'Net income', '$m'], ['equity', 'Shareholders\' equity', '$m'], ['debt', 'Total debt', '$m'],
  ['cash', 'Cash', '$m'], ['operatingCashFlow', 'Operating cash flow', '$m'], ['capex', 'Capital expenditure', '$m'], ['dividendsPerShare', 'Dividend per share', '$'],
];

type RatioRow = [string, (r: Ratios) => string, string];
const x = (v?: number) => (v === undefined ? '—' : `${v.toFixed(1)}×`);
const GROUPS: Array<[string, RatioRow[]]> = [
  ['Valuation', [
    ['P/E', r => x(r.pe), 'Years of current earnings in the price. Blank if the company made a loss.'],
    ['EV / EBIT', r => x(r.evEbit), 'Like P/E but includes debt and cash: what buying the whole business costs ÷ operating profit.'],
    ['P/S', r => x(r.ps), 'Price ÷ sales. Useful before a company is profitable.'],
    ['P/B', r => x(r.pb), 'Price ÷ book value (equity). Mostly for banks and asset-heavy firms.'],
    ['PEG', r => (r.peg === undefined ? '—' : r.peg.toFixed(2)), 'P/E ÷ growth %. Only as good as the growth estimate.'],
    ['FCF yield', r => pct(r.fcfYield), 'Free cash flow ÷ market cap: the cash return if all FCF went to you.'],
  ]],
  ['Profitability', [
    ['Gross margin', r => pct(r.grossMargin), 'Pricing power and production cost.'],
    ['Operating margin', r => pct(r.operatingMargin), 'After running costs. Watch the trend.'],
    ['Net margin', r => pct(r.netMargin), 'What reaches shareholders from each $1 of sales.'],
    ['ROE', r => pct(r.roe), 'Profit ÷ equity. Inflated by debt, so read it with debt-to-equity.'],
  ]],
  ['Health & cash', [
    ['Debt / equity', r => x(r.debtToEquity), 'Borrowing relative to shareholders\' money.'],
    ['Net debt', r => (r.netDebt < 0 ? `${money(-r.netDebt, 0)}m net cash` : `${money(r.netDebt, 0)}m`), 'Debt − cash. Net cash is a cushion.'],
    ['Free cash flow', r => `${money(r.fcf, 0)}m`, 'Operating cash flow − capex.'],
    ['Cash conversion', r => x(r.cashConversion), 'Operating cash ÷ net income. Around or above 1 is reassuring.'],
    ['Dividend yield', r => pct(r.dividendYield), 'Dividend ÷ price.'],
    ['Payout ratio', r => pct(r.payoutRatio, 0), 'Dividend ÷ EPS. Persistently above 100% is unsustainable.'],
  ]],
];

const Fundamentals: React.FC = () => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const [f, setF] = useState<Financials>(EXAMPLE);
  const r = ratios(f);
  const set = (key: keyof Financials) => (value: number) => setF(prev => ({ ...prev, [key]: value }));

  // DCF, seeded from the statements above.
  const [growth, setGrowth] = useState(10);
  const [discount, setDiscount] = useState(9);
  const [terminal, setTerminal] = useState(2.5);
  const run = (rate: number, g: number) => dcf({ fcf: r.fcf, growth: growth / 100, years: 5, fadeYears: 5, terminalGrowth: g / 100, discount: rate / 100, netDebt: r.netDebt, shares: f.shares });
  const result = run(discount, terminal);
  const safety = result ? 1 - f.price / result.perShare : undefined;
  const grid = useMemo(() => [discount - 1, discount, discount + 1].map(rate => ({ rate, values: [terminal - 0.5, terminal, terminal + 0.5].map(g => run(rate, g)?.perShare) })), [f, growth, discount, terminal]); // eslint-disable-line react-hooks/exhaustive-deps
  const bars = result ? [...result.flows.map(flow => ({ label: `Y${flow.year}`, value: flow.present })), { label: 'Terminal', value: result.terminalPresent }] : [];

  return (
    <>
      <section className={BOX} aria-labelledby="ratio-lab" data-ratio-lab>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h3 id="ratio-lab" className={H3}>Ratio calculator</h3>
            <p className={NOTE}>Filled in with a made-up company. Replace the numbers with a real one from its annual report (all in the same currency; millions are fine).</p></div>
          <button type="button" onClick={() => setF(EXAMPLE)} className="rounded-lg border border-border px-2.5 py-1 text-xs font-bold text-secondary hover:text-textMain">Reset example</button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {FIELDS.map(([key, label, unit]) => <NumberField key={key} label={label} value={f[key]} onChange={set(key)} suffix={unit} step={key === 'price' || key === 'dividendsPerShare' ? 0.1 : 10} />)}
          <NumberField label="Expected EPS growth" value={Math.round(f.growth * 1000) / 10} onChange={v => set('growth')(v / 100)} suffix="%" step={1} hint="for PEG" />
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {GROUPS.map(([title, rows]) => <div key={title}>
            <p className="text-[11px] font-bold uppercase tracking-wide text-secondary">{title}</p>
            <dl className="mt-1 divide-y divide-border">
              {rows.map(([label, value, help]) => <div key={label} className="py-1.5">
                <div className="flex items-baseline justify-between gap-2 text-xs"><dt className="font-semibold text-textMain">{label}</dt><dd className="font-bold tabular-nums text-textMain">{value(r)}</dd></div>
                <p className="text-[10px] text-secondary">{help}</p>
              </div>)}
            </dl>
          </div>)}
        </div>
        <p className={`${NOTE} mt-2`}>Market cap {money(r.marketCap, 0)}m · EPS {money(r.eps)} · Enterprise value {money(r.ev, 0)}m.</p>
      </section>

      <section className={BOX} aria-labelledby="dcf-lab" data-dcf-lab>
        <h3 id="dcf-lab" className={H3}>DCF valuation</h3>
        <p className={NOTE}>Starts from the free cash flow above ({money(r.fcf, 0)}m): your growth rate for 5 years, fading to the terminal rate over the next 5, then growing at the terminal rate forever.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Slider label="Growth, years 1–5" value={growth} min={-10} max={40} step={0.5} onChange={setGrowth} format={v => `${v}%`} />
          <Slider label="Discount rate (required return)" value={discount} min={5} max={15} step={0.5} onChange={setDiscount} format={v => `${v}%`} />
          <Slider label="Terminal growth" value={terminal} min={0} max={4} step={0.5} onChange={setTerminal} format={v => `${v}%`} />
        </div>
        {!result || r.fcf <= 0 ? <p className="mt-3 rounded-xl border border-dashed border-border p-3 text-xs text-secondary">{r.fcf <= 0 ? 'Free cash flow is zero or negative, so a cash-flow valuation doesn\'t work here. Young companies are usually valued on revenue and expected future margins instead.' : 'The discount rate must be above terminal growth.'}</p> : <>
          <Figures className="mt-3">
            <Stat label="Value per share" value={money(result.perShare)} note={`vs price ${money(f.price)}`} />
            <Stat label="Margin of safety" value={<span className={tone(safety)}>{signedPct(safety, 0)}</span>} note={safety !== undefined && safety > 0 ? 'price is below the estimate' : 'price is above the estimate'} />
            <Stat label="From terminal value" value={pct(result.terminalShare, 0)} note="of the business's value" />
            <Stat label="Equity value" value={`${money(result.equity, 0)}m`} note={`business ${money(result.enterprise, 0)}m − net debt`} />
          </Figures>
          <p className="mt-4 text-xs font-bold text-textMain">Where the value comes from <span className="font-normal text-secondary">· each year's cash flow in today's money</span></p>
          <div className="mt-1 h-44"><ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={bars} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} interval={0} />
              <YAxis width={56} tickFormatter={v => `$${Number(v).toLocaleString(undefined, { notation: 'compact' })}m`} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as { label: string; value: number } | undefined : undefined; return row ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><b className="text-textMain">{row.label}</b> <span className="text-secondary">{money(row.value, 0)}m today</span></div> : null; }} />
              <Bar dataKey="value" fill={slotColor(0, dark)} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer></div>
          <p className="mt-4 text-xs font-bold text-textMain">Sensitivity <span className="font-normal text-secondary">· value per share as the two biggest assumptions change</span></p>
          <div className="mt-1 overflow-x-auto"><table className="w-full min-w-[320px] text-center text-xs tabular-nums">
            <thead><tr className="text-secondary"><th className="py-1.5 text-left font-semibold">Discount ↓ · terminal →</th>{grid[0].values.map((_, i) => <th key={i} className="py-1.5 font-semibold">{(terminal - 0.5 + i * 0.5).toFixed(1)}%</th>)}</tr></thead>
            <tbody>{grid.map(row => <tr key={row.rate} className="border-t border-border">
              <th className="py-1.5 text-left font-semibold text-secondary">{row.rate.toFixed(1)}%</th>
              {row.values.map((value, i) => <td key={i} className={`py-1.5 ${row.rate === discount && i === 1 ? 'font-black text-textMain' : 'text-textMain'} ${value !== undefined && value > f.price ? 'bg-emerald-500/10' : value !== undefined ? 'bg-red-500/10' : ''}`}>{money(value)}</td>)}
            </tr>)}</tbody>
          </table></div>
          <p className={`${NOTE} mt-1`}>Green cells are above today's price, red below. If the answer flips between green and red within this small grid, the price depends heavily on those assumptions.</p>
        </>}
      </section>
    </>
  );
};

const FundamentalsLearn: React.FC = () => (
  <div className="space-y-4">
    <LessonList lessons={LESSONS} />
    <Fundamentals />
    <Quiz id="fundamentals" questions={QUESTIONS} />
  </div>
);

export const FUNDAMENTAL_LESSONS = LESSONS;
export default FundamentalsLearn;
