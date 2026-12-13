// Fundamental analysis and risk maths for the Learn tab: ratios from a company's statements, a
// discounted cash flow value, and position sizing. Inputs are whatever the learner types in from an
// annual report; any ratio whose inputs are missing (or would divide by zero) is undefined, never 0.
// Pure, so it's testable.

export interface Financials {
  price: number; // per share
  shares: number; // shares outstanding
  revenue: number;
  grossProfit: number;
  operatingIncome: number; // EBIT, roughly
  netIncome: number;
  equity: number; // total shareholders' equity
  debt: number; // total borrowings
  cash: number;
  operatingCashFlow: number;
  capex: number; // capital expenditure, as a positive number
  dividendsPerShare: number;
  growth: number; // expected yearly earnings growth, 0.1 = 10%
}

const div = (a: number, b: number) => (Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? a / b : undefined);

export function ratios(f: Financials) {
  const marketCap = f.price * f.shares;
  const eps = div(f.netIncome, f.shares);
  const pe = eps !== undefined && eps > 0 ? f.price / eps : undefined; // a loss has no meaningful P/E
  const fcf = f.operatingCashFlow - f.capex;
  const netDebt = f.debt - f.cash;
  const ev = marketCap + netDebt;
  return {
    marketCap, eps, pe, netDebt, ev, fcf,
    ps: div(marketCap, f.revenue),
    pb: f.equity > 0 ? div(marketCap, f.equity) : undefined,
    evEbit: f.operatingIncome > 0 ? div(ev, f.operatingIncome) : undefined,
    grossMargin: div(f.grossProfit, f.revenue),
    operatingMargin: div(f.operatingIncome, f.revenue),
    netMargin: div(f.netIncome, f.revenue),
    roe: f.equity > 0 ? div(f.netIncome, f.equity) : undefined,
    debtToEquity: f.equity > 0 ? div(f.debt, f.equity) : undefined,
    fcfYield: marketCap > 0 ? div(fcf, marketCap) : undefined,
    // PEG: P/E ÷ growth in percent (growth 0.15 → 15).
    peg: pe !== undefined && f.growth > 0 ? pe / (f.growth * 100) : undefined,
    dividendYield: f.price > 0 ? div(f.dividendsPerShare, f.price) : undefined,
    payoutRatio: eps !== undefined && eps > 0 ? f.dividendsPerShare / eps : undefined,
    cashConversion: f.netIncome > 0 ? div(f.operatingCashFlow, f.netIncome) : undefined,
  };
}
export type Ratios = ReturnType<typeof ratios>;

// ------------------------------------------------------------------------------------------- DCF

export interface DcfInput {
  fcf: number; // this year's free cash flow
  growth: number; // yearly growth for the first `years`
  years: number;
  fadeYears?: number; // then growth fades in a straight line to `terminalGrowth` over these years
  terminalGrowth: number;
  discount: number; // the return you require, e.g. 0.09
  netDebt: number; // subtracted from the business's value (net cash adds)
  shares: number;
}
export interface DcfResult { flows: Array<{ year: number; fcf: number; present: number }>; terminal: number; terminalPresent: number; enterprise: number; equity: number; perShare: number; terminalShare: number }

export function dcf({ fcf, growth, years, fadeYears = 0, terminalGrowth, discount, netDebt, shares }: DcfInput): DcfResult | undefined {
  if (!(discount > terminalGrowth) || shares <= 0) return undefined; // the formula needs r > g
  const flows: DcfResult['flows'] = [];
  let current = fcf;
  const total = years + fadeYears;
  for (let year = 1; year <= total; year++) {
    const g = year <= years ? growth : growth + (terminalGrowth - growth) * ((year - years) / (fadeYears + 1));
    current *= 1 + g;
    flows.push({ year, fcf: current, present: current / (1 + discount) ** year });
  }
  // Gordon growth: the cash flow after the last year, growing forever at terminalGrowth.
  const terminal = (current * (1 + terminalGrowth)) / (discount - terminalGrowth);
  const terminalPresent = terminal / (1 + discount) ** total;
  const enterprise = flows.reduce((sum, flow) => sum + flow.present, 0) + terminalPresent;
  const equity = enterprise - netDebt;
  return { flows, terminal, terminalPresent, enterprise, equity, perShare: equity / shares, terminalShare: enterprise > 0 ? terminalPresent / enterprise : 0 };
}

// --------------------------------------------------------------------------------------- risk

export interface SizingInput { account: number; riskPct: number; entry: number; stop: number; target?: number }
export function positionSize({ account, riskPct, entry, stop, target }: SizingInput) {
  const perShare = Math.abs(entry - stop);
  if (!(perShare > 0) || !(entry > 0) || !(account > 0)) return undefined;
  const riskAmount = account * riskPct;
  const shares = Math.floor(riskAmount / perShare);
  const long = stop < entry;
  const reward = target !== undefined && target > 0 ? (long ? target - entry : entry - target) : undefined;
  const rr = reward !== undefined && reward > 0 ? reward / perShare : undefined;
  return {
    riskAmount, perShare, shares, positionValue: shares * entry, positionPct: (shares * entry) / account, long,
    rewardRisk: rr,
    breakEvenWinRate: rr !== undefined ? 1 / (1 + rr) : undefined,
  };
}

// The gain needed to get back to even after a loss: −50% needs +100%.
export const recoveryNeeded = (loss: number) => (loss >= 1 ? Infinity : loss / (1 - loss));

// What a trade is worth on average: win rate × average win − loss rate × average loss.
export const expectancy = (winRate: number, avgWin: number, avgLoss: number) => winRate * avgWin - (1 - winRate) * Math.abs(avgLoss);
