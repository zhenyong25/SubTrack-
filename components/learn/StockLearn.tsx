import React, { useState } from 'react';
import { Activity, ArrowRight, Building2, CandlestickChart, FlaskConical, GraduationCap, Layers, RotateCcw, ShieldCheck, Target } from 'lucide-react';
import TechnicalLearn, { TECHNICAL_LESSONS } from './TechnicalLearn';
import OptionsLearn, { OPTIONS_LESSONS } from './OptionsLearn';
import FundamentalsLearn, { FUNDAMENTAL_LESSONS } from './FundamentalsLearn';
import RiskLearn, { RISK_LESSONS } from './RiskLearn';
import CandlesLearn, { CANDLE_LESSONS } from './CandlesLearn';
import QuantLearn, { QUANT_LESSONS } from './QuantLearn';
import { useLearnProgress, type Lesson } from './LearnKit';

// Investments → Stocks → Learn: technical analysis, candlesticks, options, fundamentals, risk and
// quant, each as lessons, a hands-on lab with real calculations and a quiz. Practising it all with
// pretend money lives in the Paper trade tab next door. Progress stays in this browser.

type Topic = 'technical' | 'candles' | 'options' | 'fundamentals' | 'risk' | 'quant';
const TOPICS: Array<{ id: Topic; label: string; blurb: string; icon: typeof Activity; lessons: Lesson[] }> = [
  { id: 'technical', label: 'Technical', blurb: 'MACD, RSI, Bollinger Bands, ATR', icon: Activity, lessons: TECHNICAL_LESSONS },
  { id: 'candles', label: 'Candlesticks', blurb: 'Patterns, context, do they work?', icon: CandlestickChart, lessons: CANDLE_LESSONS },
  { id: 'options', label: 'Options', blurb: 'Calls, puts, Greeks, strategies', icon: Layers, lessons: OPTIONS_LESSONS },
  { id: 'fundamentals', label: 'Fundamentals', blurb: 'Statements, ratios, DCF', icon: Building2, lessons: FUNDAMENTAL_LESSONS },
  { id: 'risk', label: 'Risk & sizing', blurb: 'Position size, expectancy, drawdowns', icon: ShieldCheck, lessons: RISK_LESSONS },
  { id: 'quant', label: 'Quant', blurb: 'Strategies, backtests, overfitting', icon: FlaskConical, lessons: QUANT_LESSONS },
];
const TAB_KEY = 'subtrack.stockLearn.tab';

const StockLearn: React.FC<{ holdingSymbols?: string[]; onPractice?: () => void }> = ({ holdingSymbols = [], onPractice }) => {
  const [topic, setTopicState] = useState<Topic>(() => {
    try { const saved = localStorage.getItem(TAB_KEY); return TOPICS.some(t => t.id === saved) ? saved as Topic : 'technical'; } catch { return 'technical'; }
  });
  const setTopic = (next: Topic) => { setTopicState(next); try { localStorage.setItem(TAB_KEY, next); } catch { /* ignore */ } };
  const { progress, reset } = useLearnProgress();
  const defaultSymbol = holdingSymbols[0] || 'SPY';
  const total = TOPICS.reduce((sum, t) => sum + t.lessons.length, 0);
  const learned = TOPICS.reduce((sum, t) => sum + t.lessons.filter(l => progress.read.includes(l.id)).length, 0);

  return (
    <div className="space-y-4" data-stock-learn>
      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><GraduationCap size={20} /></span>
            <div>
              <h2 className="text-base font-bold text-textMain">Learn to analyse stocks</h2>
              <p className="text-xs text-secondary">Short lessons, labs that run real numbers, and a quiz for each topic. For education, not investment advice.</p>
            </div>
          </div>
          <div className="min-w-[10rem] text-right text-xs text-secondary">
            <p><b className="text-textMain">{learned} of {total}</b> lessons learned</p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-background ring-1 ring-border" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={learned} aria-label="Lessons learned">
              <div className="h-full rounded-full bg-primary" style={{ width: `${(learned / total) * 100}%` }} />
            </div>
            {(learned > 0 || Object.keys(progress.quiz).length > 0) && <button type="button" onClick={() => { if (window.confirm('Clear your lesson and quiz progress?')) reset(); }} className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold hover:text-textMain"><RotateCcw size={11} />Reset progress</button>}
          </div>
        </div>
        <div role="tablist" aria-label="Topics" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {TOPICS.map(({ id, label, blurb, icon: Icon, lessons }) => {
            const done = lessons.filter(l => progress.read.includes(l.id)).length;
            const quiz = progress.quiz[id];
            const active = topic === id;
            return (
              <button key={id} type="button" role="tab" aria-selected={active} onClick={() => setTopic(id)}
                className={`rounded-xl border p-3 text-left transition-colors ${active ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-background hover:border-primary/50'}`}>
                <span className="flex items-center gap-2 text-sm font-bold text-textMain"><Icon size={15} className={active ? 'text-primary' : 'text-secondary'} />{label}</span>
                <span className="mt-0.5 block text-[11px] text-secondary">{blurb}</span>
                <span className="mt-1.5 block text-[10px] font-semibold text-secondary">{done}/{lessons.length} lessons{quiz ? ` · quiz ${quiz.best}/${quiz.total}` : ''}</span>
              </button>
            );
          })}
        </div>
      </section>

      {onPractice && <button type="button" onClick={onPractice} data-practice-link className="flex w-full items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-3 text-left hover:border-primary">
        <Target size={18} className="shrink-0 text-primary" />
        <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-textMain">Put it into practice</span><span className="block text-xs text-secondary">Paper trade with a pretend $1,000: replay past charts, trade today's market, and see if you're ready for real money.</span></span>
        <ArrowRight size={16} className="shrink-0 text-primary" />
      </button>}

      <div role="tabpanel" aria-label={TOPICS.find(t => t.id === topic)!.label}>
        {topic === 'technical' && <TechnicalLearn defaultSymbol={defaultSymbol} />}
        {topic === 'options' && <OptionsLearn defaultSymbol={defaultSymbol} />}
        {topic === 'fundamentals' && <FundamentalsLearn />}
        {topic === 'candles' && <CandlesLearn defaultSymbol={defaultSymbol} />}
        {topic === 'risk' && <RiskLearn />}
        {topic === 'quant' && <QuantLearn defaultSymbol={defaultSymbol} />}
      </div>
    </div>
  );
};

export default StockLearn;
