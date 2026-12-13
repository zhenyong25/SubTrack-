import React, { useMemo, useState } from 'react';
import { CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Loader2 } from 'lucide-react';
import { fetchStockQuote } from '../../services/stockQuoteService';
import { blackScholes, CONTRACT, strategyLegs, strategyPnl, summarizeStrategy, type Leg, type OptionType, type StrategyId } from '../../services/optionsLearnMath';
import { chartChrome, slotColor, Swatch, useDarkMode } from '../SeriesChart';
import { BOX, Formula, H3, LessonList, NOTE, NumberField, Quiz, Segmented, Slider, Source, Stat, money, pct, tone, type Lesson, type Question } from './LearnKit';

const LESSONS: Lesson[] = [
  {
    id: 'opt-basics', title: 'Calls and puts', summary: 'The right, not the obligation, to buy or sell at a set price.',
    body: <>
      <ul>
        <li>A <b>call</b> gives the buyer the right to <b>buy</b> 100 shares at the <b>strike price</b> until <b>expiry</b>. You buy calls when you expect the price to rise.</li>
        <li>A <b>put</b> gives the right to <b>sell</b> 100 shares at the strike. You buy puts when you expect a fall, or to insure shares you own.</li>
        <li>The buyer pays a <b>premium</b>. Quotes are per share, so a $2.50 premium costs $250 for one contract (US stock options cover 100 shares).</li>
        <li>The <b>seller (writer)</b> collects the premium and takes on the obligation. If the buyer exercises, the seller must deliver (call) or buy (put) the shares.</li>
      </ul>
      <Formula>Call at expiry = max(stock − strike, 0) · Put at expiry = max(strike − stock, 0)</Formula>
    </>,
    takeaway: 'Buyers risk only the premium. Sellers keep the premium but carry the obligation, which for a naked call has no upper limit.',
  },
  {
    id: 'opt-value', title: 'Intrinsic value, time value and moneyness', summary: 'What an option is worth now, and what you pay for time.',
    body: <>
      <ul>
        <li><b>In the money (ITM):</b> exercising now would pay, e.g. a $100 call with the stock at $110. <b>At the money (ATM):</b> strike ≈ stock price. <b>Out of the money (OTM):</b> exercising now pays nothing.</li>
        <li><b>Intrinsic value</b> is what exercising now would pay: $10 for that $100 call.</li>
        <li><b>Time value</b> is everything above that: the chance that the option becomes worth more before expiry. A call priced at $13 has $3 of time value.</li>
        <li>Time value shrinks as expiry nears (<b>time decay</b>), slowly at first, then fast in the last few weeks. At expiry only intrinsic value is left.</li>
      </ul>
    </>,
    takeaway: 'OTM options are pure time value. If the stock doesn\'t move enough, soon enough, they expire worthless.',
  },
  {
    id: 'opt-greeks', title: 'The Greeks', summary: 'How the price reacts to the stock, time, volatility and rates.',
    body: <>
      <ul>
        <li><b>Delta</b> is the change in option price per $1 move in the stock. Calls run from 0 to 1, puts from −1 to 0. An ATM option is about ±0.5. Delta is also a rough guide to the chance of finishing in the money.</li>
        <li><b>Gamma</b> is how fast delta changes. It is highest for ATM options near expiry, which is why those can swing wildly.</li>
        <li><b>Theta</b> is the value lost per day from time passing, all else equal. It is negative for buyers and works in sellers' favour.</li>
        <li><b>Vega</b> is the change in price per 1-point change in implied volatility.</li>
        <li><b>Rho</b> is sensitivity to interest rates. It's small for short-dated options.</li>
      </ul>
      <p>Use the pricer below to see each one move as you change the inputs.</p>
    </>,
    takeaway: 'Buying options means paying theta every day in exchange for delta and gamma. Selling options is the reverse.',
  },
  {
    id: 'opt-iv', title: 'Implied volatility', summary: 'The market\'s price of uncertainty, and why options get "expensive".',
    body: <>
      <p><b>Implied volatility (IV)</b> is the volatility that, put into a pricing model like Black-Scholes, gives the option's market price. High IV means the market expects big moves, so options cost more.</p>
      <ul>
        <li>IV usually rises before <b>earnings</b> and other known events, then drops sharply after them (<b>IV crush</b>). You can be right about direction and still lose money if IV collapses.</li>
        <li>A 30% IV suggests a one-standard-deviation yearly move of about 30%. For N days, scale it by √(N/365): 30% × √(30/365) ≈ 8.6% over a month.</li>
        <li>Compare a stock's IV with its own history (IV rank or percentile) rather than with other stocks.</li>
      </ul>
      <Formula>Expected 1-σ move ≈ price × IV × √(days ÷ 365)</Formula>
    </>,
    takeaway: 'When you buy an option you are also buying volatility. Check whether IV is high or low before you buy or sell.',
  },
  {
    id: 'opt-strategies', title: 'Core strategies', summary: 'From a single call to spreads and income trades.',
    body: <>
      <ul>
        <li><b>Long call / long put:</b> a directional bet with risk capped at the premium. Needs a big enough move, soon enough.</li>
        <li><b>Covered call:</b> own 100 shares and sell a call above the price. You earn income, but your upside is capped at the strike.</li>
        <li><b>Cash-secured put:</b> sell a put with cash set aside to buy the shares. You're paid to wait to buy at a lower price, and you take on the stock's downside below the strike.</li>
        <li><b>Protective put:</b> own the shares and buy a put. This is insurance with a known floor.</li>
        <li><b>Vertical spreads</b> (bull call, bear put): buy one option and sell another further out. They're cheaper, with both profit and loss capped.</li>
        <li><b>Straddle:</b> buy a call and a put at the same strike. This profits from a big move either way but loses if the stock stays put.</li>
        <li><b>Iron condor:</b> sell an OTM put spread and an OTM call spread. You collect a credit if the stock stays in a range, and risk is capped.</li>
      </ul>
      <p>Build each one in the strategy lab and look at its shape before you trade it.</p>
    </>,
    takeaway: 'Every strategy is a trade-off between cost, maximum loss, maximum gain and how far the stock must move.',
  },
  {
    id: 'opt-risks', title: 'Risks beginners miss', summary: 'Assignment, liquidity, leverage and expiry.',
    body: <>
      <ul>
        <li><b>Leverage cuts both ways:</b> a small premium controls 100 shares, and most short-dated OTM options expire worthless.</li>
        <li><b>Early assignment:</b> US stock options are American style, so a short option can be exercised against you at any time. This often happens just before a dividend on short calls.</li>
        <li><b>Liquidity:</b> wide bid-ask spreads quietly cost you money. Prefer liquid strikes and use limit orders.</li>
        <li><b>Naked short calls</b> have unlimited risk. Brokers require approval levels and margin before you can sell options.</li>
        <li>Read the official <i>Characteristics and Risks of Standardized Options</i> document before you trade. Your broker must provide it.</li>
      </ul>
      <p><Source href="https://www.optionseducation.org/">Options Industry Council (free courses)</Source> · <Source href="https://www.investor.gov/">Investor.gov (SEC)</Source></p>
    </>,
    takeaway: 'Know your maximum loss and what happens at expiry and on assignment before you place the trade.',
  },
];

const QUESTIONS: Question[] = [
  { q: 'You buy one call with a $3.20 premium. What does it cost?', options: ['$3.20', '$32', '$320', 'Nothing until expiry'], answer: 2, why: 'Premiums are quoted per share and a US equity contract covers 100 shares: 3.20 × 100 = $320 (plus fees).' },
  { q: 'Stock at $105. A $100 call trades at $8. Its intrinsic and time value are…', options: ['$8 intrinsic, $0 time', '$5 intrinsic, $3 time', '$3 intrinsic, $5 time', '$0 intrinsic, $8 time'], answer: 1, why: 'Intrinsic = 105 − 100 = $5. The rest, $3, is time value.' },
  { q: 'An option has a delta of 0.40. If the stock rises $2, the option price moves about…', options: ['+$0.40', '+$0.80', '+$2.00', '−$0.80'], answer: 1, why: 'Delta is the change per $1: 0.40 × 2 ≈ +$0.80 per share, about $80 per contract. Gamma makes this approximate for bigger moves.' },
  { q: 'You bought calls before earnings. The stock rose a little, but your calls lost value. The likely cause?', options: ['Delta turned negative', 'IV crush after the event', 'The strike changed', 'Rho'], answer: 1, why: 'IV is high before earnings and falls right after. The drop in vega value can outweigh a small favourable move.' },
  { q: 'Which position has unlimited potential loss?', options: ['Long put', 'Covered call', 'Naked short call', 'Bull call spread'], answer: 2, why: 'A short call with no shares owned has no cap: the stock can keep rising. A covered call is protected by the shares; spreads are capped by the long leg.' },
];

// ------------------------------------------------------------------------------------- pricer

const greekText = (type: OptionType, q: ReturnType<typeof blackScholes>) => [
  ['Delta', q.delta.toFixed(3), `If the stock rises $1, this ${type} ${q.delta >= 0 ? 'gains' : 'loses'} about ${money(Math.abs(q.delta) * CONTRACT)} per contract.`],
  ['Gamma', q.gamma.toFixed(4), `After a $1 rise, delta becomes about ${(q.delta + q.gamma).toFixed(3)}.`],
  ['Theta', q.theta.toFixed(3), `Each day that passes costs the holder about ${money(Math.abs(q.theta) * CONTRACT)} per contract.`],
  ['Vega', q.vega.toFixed(3), `If implied volatility rises 1 point, the price rises about ${money(q.vega * CONTRACT)} per contract.`],
  ['Rho', q.rho.toFixed(3), `A 1-point rise in interest rates changes the price by about ${money(q.rho * CONTRACT)} per contract.`],
] as const;

const Pricer: React.FC<{ spot: number; setSpot: (v: number) => void }> = ({ spot, setSpot }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const [type, setType] = useState<OptionType>('call');
  const [strike, setStrike] = useState(Math.round(spot));
  const [days, setDays] = useState(30);
  const [iv, setIv] = useState(30);
  const [rate, setRate] = useState(4);
  const input = { spot, strike, years: days / 365, vol: iv / 100, rate: rate / 100 };
  const q = blackScholes(type, input);
  // Time decay: the option's value as expiry approaches, with the stock unchanged.
  const decay = useMemo(() => Array.from({ length: Math.max(2, days + 1) }, (_, i) => {
    const left = days - i;
    return { day: i, left, value: blackScholes(type, { ...input, years: left / 365 }).price };
  }), [type, spot, strike, days, iv, rate]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = spot * (iv / 100) * Math.sqrt(days / 365);
  const moneyness = Math.abs(spot - strike) < spot * 0.005 ? 'at the money' : (type === 'call' ? spot > strike : spot < strike) ? 'in the money' : 'out of the money';

  return (
    <section className={BOX} aria-labelledby="pricer" data-option-pricer>
      <h3 id="pricer" className={H3}>Option pricer</h3>
      <p className={NOTE}>Black-Scholes, the standard model for European options. Real US stock options are American style and trade at market prices; this shows how the inputs drive the price.</p>
      <div className="mt-3"><Segmented label="Option type" value={type} onChange={setType} options={[['call', 'Call'], ['put', 'Put']]} /></div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
        <NumberField label="Stock price" value={spot} onChange={setSpot} step={0.5} min={0.01} suffix="$" />
        <NumberField label="Strike" value={strike} onChange={setStrike} step={0.5} min={0.01} suffix="$" />
        <NumberField label="Days to expiry" value={days} onChange={v => setDays(Math.round(v))} min={0} max={1095} />
        <NumberField label="Implied volatility" value={iv} onChange={setIv} min={1} max={300} suffix="%" />
        <NumberField label="Interest rate" value={rate} onChange={setRate} step={0.25} min={0} max={20} suffix="%" />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Price per share" value={money(q.price)} note={`${money(q.price * CONTRACT)} per contract`} />
        <Stat label="Intrinsic / time" value={<>{money(q.intrinsic)} <span className="text-secondary">/</span> {money(q.timeValue)}</>} note={moneyness} />
        <Stat label="Chance ITM at expiry" value={pct(q.probItm, 0)} note="risk-neutral N(d2), a rough guide" />
        <Stat label="Expected move" value={`±${money(move)}`} note={`1 standard deviation by expiry (±${pct(move / spot)})`} />
      </div>
      <dl className="mt-3 divide-y divide-border rounded-xl border border-border text-xs">
        {greekText(type, q).map(([name, value, text]) => <div key={name} className="grid grid-cols-[4.5rem_4.5rem_1fr] items-baseline gap-2 px-3 py-2">
          <dt className="font-bold text-textMain">{name}</dt><dd className="tabular-nums text-textMain">{value}</dd><dd className="text-secondary">{text}</dd>
        </div>)}
      </dl>
      {days > 1 && <>
        <p className="mt-4 text-xs font-bold text-textMain">Time decay <span className="font-normal text-secondary">· this option's value each day to expiry, if the stock stays at {money(spot)}</span></p>
        <div className="mt-1 h-40"><ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={decay} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
            <XAxis dataKey="left" reversed type="number" domain={[0, days]} tickFormatter={v => `${v}d`} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
            <YAxis width={48} tickFormatter={v => `$${Number(v).toFixed(Number(v) < 10 ? 2 : 0)}`} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
            <Tooltip content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as { left: number; value: number } | undefined : undefined; return row ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><b className="text-textMain">{row.left} days left</b> <span className="text-secondary">{money(row.value)} · {money(row.value * CONTRACT)} per contract</span></div> : null; }} />
            <Line dataKey="value" stroke={slotColor(0, dark)} strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer></div>
        <p className={NOTE}>Notice the curve steepens near expiry: time value melts fastest in the last weeks, especially at the money.</p>
      </>}
    </section>
  );
};

// ------------------------------------------------------------------------------------ strategies

const STRATEGIES: Array<[StrategyId, string, string]> = [
  ['long-call', 'Long call', 'Bullish. Risk the premium for open-ended upside.'],
  ['long-put', 'Long put', 'Bearish. Gains as the stock falls toward zero.'],
  ['covered-call', 'Covered call', 'Own 100 shares, sell a call: income, upside capped.'],
  ['cash-secured-put', 'Cash-secured put', 'Get paid to agree to buy lower.'],
  ['protective-put', 'Protective put', 'Shares plus insurance: a floor under your loss.'],
  ['bull-call-spread', 'Bull call spread', 'Cheaper bullish bet; gain and loss both capped.'],
  ['bear-put-spread', 'Bear put spread', 'Cheaper bearish bet; gain and loss both capped.'],
  ['long-straddle', 'Long straddle', 'Bet on a big move, either way.'],
  ['iron-condor', 'Iron condor', 'Bet the stock stays in a range; capped risk.'],
];
const legName = (leg: Leg) => `${leg.side === 'long' ? 'Buy' : 'Sell'} ${leg.kind === 'stock' ? '100 shares' : `${leg.strike} ${leg.kind}`}`;

const StrategyLab: React.FC<{ spot: number }> = ({ spot }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const [id, setId] = useState<StrategyId>('long-call');
  const [days, setDays] = useState(30);
  const [iv, setIv] = useState(30);
  const [custom, setCustom] = useState<Record<number, number>>({}); // leg index -> strike
  const base = useMemo(() => strategyLegs(id, spot), [id, spot]);
  const legs = base.map((leg, i) => (custom[i] !== undefined && leg.kind !== 'stock' ? { ...leg, strike: custom[i] } : leg));
  const market = { spot, years: days / 365, vol: iv / 100, rate: 0.04 };
  const summary = summarizeStrategy(legs, market);
  const halfway = days / 2 / 365;
  const curve = useMemo(() => {
    const strikes = legs.filter(l => l.strike).map(l => l.strike!);
    const lo = Math.max(0, Math.min(spot, ...strikes) * 0.7), hi = Math.max(spot, ...strikes) * 1.3;
    return Array.from({ length: 121 }, (_, i) => {
      const price = lo + ((hi - lo) * i) / 120;
      return { price, expiry: strategyPnl(legs, market, price) * CONTRACT, mid: strategyPnl(legs, market, price, halfway) * CONTRACT };
    });
  }, [JSON.stringify(legs), spot, days, iv]); // eslint-disable-line react-hooks/exhaustive-deps
  const about = STRATEGIES.find(s => s[0] === id)!;
  const limit = (v: number | 'unlimited') => (v === 'unlimited' ? 'Unlimited' : money(v * CONTRACT));

  return (
    <section className={BOX} aria-labelledby="strategy-lab" data-strategy-lab>
      <h3 id="strategy-lab" className={H3}>Strategy lab</h3>
      <p className={NOTE}>One contract of each leg, priced with Black-Scholes at the stock price above. Change the strikes to reshape the payoff.</p>
      <label className="mt-3 block text-xs font-semibold text-secondary">Strategy
        <select value={id} onChange={e => { setId(e.target.value as StrategyId); setCustom({}); }} className="mt-1 block w-full rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-textMain sm:w-72">
          {STRATEGIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <p className="mt-1 text-xs text-textMain">{about[2]}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Slider label="Days to expiry" value={days} min={1} max={365} onChange={setDays} format={v => `${v} days`} />
        <Slider label="Implied volatility" value={iv} min={5} max={150} onChange={setIv} format={v => `${v}%`} />
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {legs.map((leg, i) => {
          const price = leg.kind === 'stock' ? spot : blackScholes(leg.kind, { spot, strike: leg.strike!, years: market.years, vol: market.vol, rate: market.rate }).price;
          return <li key={i} className="flex items-center justify-between gap-2 rounded-xl bg-background px-3 py-2 text-xs">
            <span className="font-bold text-textMain">{legName(leg)}</span>
            <span className="flex items-center gap-2 text-secondary">
              {leg.kind !== 'stock' && <input type="number" aria-label={`Strike for leg ${i + 1}`} value={leg.strike} step={0.5} min={0.5} onChange={e => { const v = Number(e.target.value); if (v > 0) setCustom(c => ({ ...c, [i]: v })); }} className="w-20 rounded-md border border-border bg-surface px-1.5 py-1 text-right tabular-nums text-textMain" />}
              <span className="tabular-nums">{leg.side === 'long' ? 'pay' : 'get'} {money(price)}</span>
            </span>
          </li>;
        })}
      </ul>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={summary.cost >= 0 ? 'Cost to open' : 'Credit received'} value={money(Math.abs(summary.cost) * CONTRACT)} note={summary.cost >= 0 ? 'you pay (debit)' : 'you collect (credit)'} />
        <Stat label="Max profit" value={<span className={tone(1)}>{limit(summary.maxProfit)}</span>} note="at expiry" />
        <Stat label="Max loss" value={<span className={tone(-1)}>{summary.maxLoss === 'unlimited' ? 'Unlimited' : money(-(summary.maxLoss as number) * CONTRACT)}</span>} note="at expiry" />
        <Stat label="Breakeven" value={summary.breakevens.length ? summary.breakevens.map(b => money(b)).join(' / ') : '—'} note="stock price at expiry" />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-textMain">
        <span className="inline-flex items-center gap-1.5"><Swatch color={slotColor(0, dark)} />At expiry</span>
        <span className="inline-flex items-center gap-1.5"><Swatch color={slotColor(1, dark)} />Halfway ({Math.round(days / 2)} days left)</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-px" style={{ background: chrome.axis }} />Stock today</span>
      </div>
      <div className="mt-1 h-60"><ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={curve} margin={{ top: 6, right: 8, left: 4, bottom: 0 }}>
          <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
          <XAxis dataKey="price" type="number" domain={['dataMin', 'dataMax']} tickFormatter={v => `$${Number(v).toFixed(0)}`} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
          <YAxis width={56} tickFormatter={v => `${Number(v) < 0 ? '−' : ''}$${Math.abs(Number(v)).toLocaleString(undefined, { maximumFractionDigits: 0 })}`} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
          <ReferenceLine y={0} stroke={chrome.zero} />
          <ReferenceLine x={spot} stroke={chrome.axis} strokeDasharray="4 3" />
          <Tooltip content={({ active, payload }) => {
            const row = active ? payload?.[0]?.payload as { price: number; expiry: number; mid: number } | undefined : undefined;
            return row ? <div className="min-w-[180px] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
              <p className="mb-1 font-semibold text-secondary">Stock at {money(row.price)}</p>
              <p className="flex justify-between gap-4"><span className="text-textMain">At expiry</span><b className={`tabular-nums ${tone(row.expiry)}`}>{money(row.expiry)}</b></p>
              <p className="flex justify-between gap-4"><span className="text-textMain">Halfway</span><span className={`tabular-nums ${tone(row.mid)}`}>{money(row.mid)}</span></p>
            </div> : null;
          }} />
          <Line dataKey="mid" stroke={slotColor(1, dark)} strokeWidth={1.5} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
          <Line dataKey="expiry" stroke={slotColor(0, dark)} strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer></div>
      <p className={NOTE}>Profit or loss for one set of contracts (100 shares each), before commissions. Before expiry the curve is smoother because time value remains.</p>
    </section>
  );
};

const OptionsLearn: React.FC<{ defaultSymbol: string }> = ({ defaultSymbol }) => {
  const [spot, setSpot] = useState(100);
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState<string>();
  const [loaded, setLoaded] = useState(0); // bumps when a ticker's price is loaded, to re-centre the strike
  const loadPrice = async () => {
    setLoading(true); setNote(undefined);
    try { const quote = await fetchStockQuote(symbol); setSpot(Math.round(quote.price * 100) / 100); setLoaded(n => n + 1); setNote(`Using ${quote.symbol} at ${money(quote.price)}${quote.currency && quote.currency !== 'USD' ? ` (${quote.currency})` : ''}.`); }
    catch (error) { setNote(error instanceof Error ? error.message : 'Could not get a price.'); }
    finally { setLoading(false); }
  };
  return (
    <div className="space-y-4">
      <LessonList lessons={LESSONS} />
      <section className={`${BOX} flex flex-wrap items-end gap-3`}>
        <div className="min-w-0 flex-1"><p className={H3}>Practise on a real stock</p><p className={NOTE}>Load a stock's price into both labs, or type any price.</p>{note && <p className="mt-1 text-xs text-textMain">{note}</p>}</div>
        <input value={symbol} onChange={e => setSymbol(e.target.value)} aria-label="Ticker for the option labs" className="w-28 rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm uppercase text-textMain" />
        <button type="button" onClick={() => void loadPrice()} disabled={loading} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60">{loading && <Loader2 size={13} className="animate-spin" />}Use its price</button>
      </section>
      <Pricer key={loaded} spot={spot} setSpot={setSpot} />
      <StrategyLab spot={spot} />
      <Quiz id="options" questions={QUESTIONS} />
    </div>
  );
};

export const OPTIONS_LESSONS = LESSONS;
export default OptionsLearn;
