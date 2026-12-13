import React, { useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { expectancy, positionSize, recoveryNeeded } from '../../services/fundamentalsMath';
import { chartChrome, slotColor, useDarkMode } from '../SeriesChart';
import { BOX, Formula, H3, LessonList, NOTE, NumberField, Quiz, Slider, Stat, money, pct, tone, type Lesson, type Question } from './LearnKit';

const LESSONS: Lesson[] = [
  {
    id: 'risk-sizing', title: 'Position sizing', summary: 'Decide how much you can lose before deciding how much to buy.',
    body: <>
      <p>Professional traders start from the <b>loss</b>, not the gain. A common rule is to risk <b>1–2% of your account</b> on any one trade, meaning the amount you'd lose if your stop is hit.</p>
      <Formula>Shares = (account × risk %) ÷ (entry − stop)</Formula>
      <ul>
        <li>A wider stop means fewer shares; a tighter stop allows more. Either way the dollar risk stays the same.</li>
        <li>At 1% risk, ten losers in a row cost about 10% of the account. That is painful but survivable.</li>
        <li>Stops can be jumped: a stock can gap through your stop overnight, so your real loss can be bigger. Size with that in mind.</li>
      </ul>
    </>,
    takeaway: 'Your position size, not your stock pick, decides how much a mistake costs.',
  },
  {
    id: 'risk-rr', title: 'Reward-to-risk and the break-even win rate', summary: 'Why you can be wrong most of the time and still make money.',
    body: <>
      <Formula>Reward : risk = (target − entry) ÷ (entry − stop) · Break-even win rate = 1 ÷ (1 + reward:risk)</Formula>
      <ul>
        <li>At 1:1 you need to win more than 50% of trades. At 3:1 you break even winning only 25%.</li>
        <li>Targets should be realistic (e.g. the next resistance level), not chosen just to make the ratio look good.</li>
        <li><b>Expectancy</b> combines both: win rate × average win − loss rate × average loss. Positive expectancy is the goal.</li>
      </ul>
    </>,
    takeaway: 'Win rate alone means nothing. A 70% win rate loses money if the losses are much bigger than the wins.',
  },
  {
    id: 'risk-drawdown', title: 'The maths of losses', summary: 'Losses hurt more than equal gains help.',
    body: <>
      <Formula>Gain needed to recover = loss ÷ (1 − loss)</Formula>
      <ul>
        <li>−10% needs +11% to recover; −25% needs +33%; −50% needs +100%; −80% needs +400%.</li>
        <li>This is why cutting losses early and avoiding big drawdowns matters more than finding the next big winner.</li>
        <li>Leverage and margin multiply this effect, and can force you to sell at the worst time (a margin call).</li>
      </ul>
    </>,
    takeaway: 'Protecting your capital comes first. Big losses are mathematically hard to come back from.',
  },
  {
    id: 'risk-diversify', title: 'Diversification and correlation', summary: 'Owning things that don\'t all fall together.',
    body: <>
      <ul>
        <li>Ten tech stocks are not ten independent bets. They tend to move together (high <b>correlation</b>).</li>
        <li>Spread across sectors, regions and asset types (stocks, bonds, cash). Broad index funds diversify cheaply.</li>
        <li>Cap any single position (many investors use 5–10% of the portfolio) so one bad surprise can't sink you.</li>
        <li>Correlations rise in a crisis: diversification helps, but it doesn't make you immune.</li>
      </ul>
    </>,
    takeaway: 'Diversification is the only free lunch in investing: lower risk for a similar expected return.',
  },
  {
    id: 'risk-mind', title: 'Behaviour: the biggest risk is you', summary: 'Common biases and how a plan protects you from them.',
    body: <>
      <ul>
        <li><b>Loss aversion:</b> holding losers too long hoping to get back to even, and selling winners too early.</li>
        <li><b>Confirmation bias:</b> reading only the news that agrees with you.</li>
        <li><b>Overconfidence after a winning streak:</b> size creeps up just before the inevitable loss.</li>
        <li><b>FOMO:</b> chasing a stock after a big run, with no plan for where you're wrong.</li>
      </ul>
      <p>The fix is a written plan made <b>before</b> you trade (entry, stop, target, size), plus a journal you review. The Trade view's journal and this app's trade analysis help with both.</p>
    </>,
    takeaway: 'Decide your exit before you enter, while you are still calm.',
  },
];

const QUESTIONS: Question[] = [
  { q: '$20,000 account, 1% risk, entry $40, stop $38. How many shares?', options: ['50', '100', '200', '500'], answer: 1, why: 'Risk = 1% × 20,000 = $200. Risk per share = 40 − 38 = $2. 200 ÷ 2 = 100 shares (a $4,000 position).' },
  { q: 'With a 2:1 reward-to-risk, what win rate do you need to break even?', options: ['50%', '33%', '66%', '25%'], answer: 1, why: 'Break-even = 1 ÷ (1 + 2) ≈ 33%. Win more often than that and the strategy makes money (before costs).' },
  { q: 'Your portfolio falls 40%. What gain gets you back to where you started?', options: ['40%', '50%', '67%', '80%'], answer: 2, why: '0.40 ÷ (1 − 0.40) ≈ 0.667: you need about +67%.' },
  { q: 'Win rate 60%, average win $100, average loss $200. The expectancy per trade is…', options: ['+$20', '−$20', '+$60', '$0'], answer: 1, why: '0.6 × 100 − 0.4 × 200 = 60 − 80 = −$20 a trade. A high win rate with bigger losses still loses money.' },
  { q: 'Which portfolio is most diversified?', options: ['Five semiconductor stocks', 'Three bank stocks and two REITs', 'A global index fund plus a bond fund', 'One stock you know well'], answer: 2, why: 'A global equity index spreads across thousands of companies, sectors and countries, and bonds behave differently from stocks.' },
];

const RiskLab: React.FC = () => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const [account, setAccount] = useState(20000);
  const [riskPct, setRiskPct] = useState(1);
  const [entry, setEntry] = useState(50);
  const [stop, setStop] = useState(47);
  const [target, setTarget] = useState(59);
  const size = positionSize({ account, riskPct: riskPct / 100, entry, stop, target });
  const [winRate, setWinRate] = useState(45);
  const [avgWin, setAvgWin] = useState(300);
  const [avgLoss, setAvgLoss] = useState(150);
  const edge = expectancy(winRate / 100, avgWin, avgLoss);
  const losses = [10, 20, 30, 40, 50, 60, 70, 80].map(loss => ({ loss: `−${loss}%`, needed: recoveryNeeded(loss / 100) }));

  return (
    <>
      <section className={BOX} aria-labelledby="sizing-lab" data-sizing-lab>
        <h3 id="sizing-lab" className={H3}>Position size calculator</h3>
        <p className={NOTE}>Set the stop below the entry for a long trade, or above it for a short.</p>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <NumberField label="Account size" value={account} onChange={setAccount} step={1000} min={0} suffix="$" />
          <NumberField label="Risk per trade" value={riskPct} onChange={setRiskPct} step={0.25} min={0.1} max={10} suffix="%" />
          <NumberField label="Entry" value={entry} onChange={setEntry} step={0.5} min={0.01} suffix="$" />
          <NumberField label="Stop loss" value={stop} onChange={setStop} step={0.5} min={0.01} suffix="$" />
          <NumberField label="Target" value={target} onChange={setTarget} step={0.5} min={0.01} suffix="$" />
        </div>
        {!size ? <p className="mt-3 text-xs text-red-600 dark:text-red-300">The stop must differ from the entry.</p> : <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Shares" value={size.shares.toLocaleString()} note={`${size.long ? 'long' : 'short'} · ${money(size.perShare)} risk each`} />
            <Stat label="Position" value={money(size.positionValue, 0)} note={`${pct(size.positionPct, 0)} of the account`} />
            <Stat label="Lose if stopped" value={<span className={tone(-1)}>{money(-size.shares * size.perShare, 0)}</span>} note={`${riskPct}% of ${money(account, 0)}`} />
            <Stat label="Reward : risk" value={size.rewardRisk !== undefined ? `${size.rewardRisk.toFixed(2)} : 1` : '—'} note={size.breakEvenWinRate !== undefined ? `break even winning ${pct(size.breakEvenWinRate, 0)}` : 'target is on the wrong side'} />
          </div>
          {size.positionPct > 1 && <p className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">This position is bigger than the account: the stop is very tight. It would need margin, and a gap past the stop would cost far more than {riskPct}%.</p>}
        </>}
      </section>

      <section className={BOX} aria-labelledby="edge-lab" data-edge-lab>
        <h3 id="edge-lab" className={H3}>Is your system profitable? (expectancy)</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Slider label="Win rate" value={winRate} min={5} max={95} onChange={setWinRate} format={v => `${v}%`} />
          <Slider label="Average win" value={avgWin} min={10} max={1000} step={10} onChange={setAvgWin} format={v => money(v, 0)} />
          <Slider label="Average loss" value={avgLoss} min={10} max={1000} step={10} onChange={setAvgLoss} format={v => money(v, 0)} />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label="Expectancy per trade" value={<span className={tone(edge)}>{edge >= 0 ? '+' : ''}{money(edge)}</span>} />
          <Stat label="Over 100 trades" value={<span className={tone(edge)}>{edge >= 0 ? '+' : ''}{money(edge * 100, 0)}</span>} note="before costs" />
          <Stat label="Break-even win rate" value={pct(avgLoss / (avgWin + avgLoss), 0)} note={`for ${(avgWin / avgLoss).toFixed(2)} : 1 wins to losses`} />
        </div>
      </section>

      <section className={BOX} aria-labelledby="recovery-lab">
        <h3 id="recovery-lab" className={H3}>Gain needed to recover from a loss</h3>
        <div className="mt-2 h-48"><ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={losses} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
            <XAxis dataKey="loss" tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
            <YAxis width={48} tickFormatter={v => `${Math.round(Number(v) * 100)}%`} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
            <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as { loss: string; needed: number } | undefined : undefined; return row ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><b className="text-textMain">After {row.loss}</b> <span className="text-secondary">you need +{Math.round(row.needed * 100)}% to get back</span></div> : null; }} />
            <Bar dataKey="needed" fill={slotColor(0, dark)} radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} label={{ position: 'top', fontSize: 10, fill: chrome.axis, formatter: (v: number) => `+${Math.round(v * 100)}%` }} />
          </ComposedChart>
        </ResponsiveContainer></div>
        <p className={NOTE}>Each bar is the gain needed after the loss below it. The climb gets steep past −50%.</p>
      </section>
    </>
  );
};

const RiskLearn: React.FC = () => (
  <div className="space-y-4">
    <LessonList lessons={LESSONS} />
    <RiskLab />
    <Quiz id="risk" questions={QUESTIONS} />
  </div>
);

export const RISK_LESSONS = LESSONS;
export default RiskLearn;
