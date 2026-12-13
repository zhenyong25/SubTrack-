import React, { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ExternalLink, Loader2, Search, TrendingDown, TrendingUp } from 'lucide-react';
import type { PokemonTrackedCard, PptMatch } from '../services/pokemonCardService';
import { fallbackRate, fetchUsdRate } from '../services/fxService';
import { cachedPptPrices, fetchPptPrices, matchPptCard, matchPptCardById, parsePptId, pptLanguage, type PptCandidate, type PptPoint, type PptPrices } from '../services/pptPriceService';

export interface Fx { currency: string; rate: number; live: boolean } // units of `currency` per USD
// A set can render hundreds of prices for each quantity change.
const moneyFormats = new Map<string, Intl.NumberFormat>();
export const formatMoney = (usd: number, fx: Fx) => {
  try {
    const digits = usd * fx.rate >= 1000 ? 0 : 2;
    const key = fx.currency + digits;
    let format = moneyFormats.get(key);
    if (!format) {
      format = new Intl.NumberFormat(undefined, { style: 'currency', currency: fx.currency, maximumFractionDigits: digits });
      moneyFormats.set(key, format);
    }
    return format.format(usd * fx.rate);
  }
  catch { return `${(usd * fx.rate).toFixed(2)} ${fx.currency}`; }
};
// A quote in any currency, shown in your currency. `rates` holds live units-per-USD for other
// currencies (useUsdRates); without one the app's fixed table is used.
export const quoteToUsd = (amount: number, currency: string, fx: Fx, rates: Record<string, number> = {}) => {
  const code = currency.toUpperCase();
  const perUsd = code === 'USD' ? 1 : code === fx.currency ? fx.rate : rates[code] ?? fallbackRate(code).rate;
  return amount / perUsd;
};
export const formatQuote = (amount: number, currency: string, fx: Fx, rates?: Record<string, number>) => formatMoney(quoteToUsd(amount, currency, fx, rates), fx);
export const formatOriginal = (amount: number, currency: string) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount); }
  catch { return `${amount.toFixed(2)} ${currency}`; }
};
export function useUsdRates(currencies: string[]) {
  const [rates, setRates] = useState<Record<string, number>>({});
  const wanted = [...new Set(currencies.map(c => c.toUpperCase()))].filter(c => c !== 'USD').sort().join(',');
  useEffect(() => {
    let active = true;
    Promise.all(wanted.split(',').filter(Boolean).map(async code => [code, (await fetchUsdRate(code)).rate] as const))
      .then(list => { if (active) setRates(Object.fromEntries(list)); });
    return () => { active = false; };
  }, [wanted]);
  return rates;
}
// Axis labels: already converted amounts, whole units, e.g. "SGD 54" / "$1.2K".
const compactMoney = (amount: number, currency: string) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, notation: amount >= 10000 ? 'compact' : 'standard', maximumFractionDigits: amount >= 100 ? 0 : 1 }).format(amount); }
  catch { return amount.toFixed(0); }
};
const usd = (amount: number) => `US$${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const GRADE_ORDER = ['Raw', 'PSA 7', 'PSA 8', 'PSA 9', 'PSA 10'];
const input = 'w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-textMain';
const button = 'inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-bold hover:border-primary disabled:opacity-40';

type PanelProps = { card: PokemonTrackedCard; fx: Fx; onMatch: (match: PptMatch | null) => Promise<boolean>; onPrices: () => void };
const PokemonPptPrices: React.FC<PanelProps> = ({ card, fx, onMatch, onPrices }) => {
  const language = pptLanguage(card.language);
  if (!language) return <div className="rounded-2xl border border-border bg-background p-4 text-sm text-secondary">Live prices cover English and Japanese cards. This card is {card.language || 'in another language'}.</div>;
  return card.ppt ? <Prices key={`${card.ppt.language}:${card.ppt.tcgPlayerId}`} card={card} fx={fx} onUnmatch={() => void onMatch(null)} onPrices={onPrices} /> : <Matcher card={card} onMatch={onMatch} />;
};
export default PokemonPptPrices;

function Matcher({ card, onMatch }: { card: PokemonTrackedCard; onMatch: (match: PptMatch) => Promise<boolean> }) {
  const [name, setName] = useState(card.englishSpeciesName || card.name);
  const [number, setNumber] = useState(card.number);
  const [mode, setMode] = useState<'search' | 'id'>('search');
  const [idText, setIdText] = useState('');
  const [state, setState] = useState<{ busy: boolean; error: string; candidates: PptCandidate[] | null; setName: string | null; byId?: string }>({ busy: false, error: '', candidates: null, setName: null });
  async function run(lookup: () => Promise<{ candidates: PptCandidate[]; setName: string | null }>, byId?: string) {
    setState(current => ({ ...current, busy: true, error: '' }));
    try { const found = await lookup(); setState({ busy: false, error: '', candidates: found.candidates, setName: found.setName, byId }); }
    catch (e) { setState(current => ({ ...current, busy: false, error: e instanceof Error ? e.message : 'Search failed.' })); }
  }
  function search() {
    // Digits alone in the number box with no name is almost certainly a PPT ID - look it up exactly.
    const typedId = !name.trim() && /^\d{5,12}$/.test(number.trim()) ? number.trim() : null;
    if (typedId) { setMode('id'); setIdText(typedId); void run(() => matchPptCardById(card, typedId), typedId); return; }
    void run(() => matchPptCard(card, { name, number }));
  }
  function lookUpId() {
    const id = parsePptId(idText);
    if (!id) { setState(current => ({ ...current, error: 'Enter the number shown beside the card on PokemonPriceTracker, e.g. 594625.', candidates: null })); return; }
    void run(() => matchPptCardById(card, id), id);
  }
  const tab = (id: 'search' | 'id', label: string) => <button type="button" aria-pressed={mode === id} onClick={() => { setMode(id); setState(current => ({ ...current, error: '', candidates: null })); }}
    className={`rounded-lg px-3 py-1 text-xs font-semibold ${mode === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{label}</button>;
  return <div className="space-y-3 rounded-2xl border border-primary/30 bg-background p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0"><h4 className="font-bold">Connect live prices</h4><p className="text-xs text-secondary">Find this card on PokemonPriceTracker once - prices, PSA sales and the chart follow from then on.</p></div>
      <div className="flex gap-1 rounded-xl border border-border bg-surface p-1" role="group" aria-label="How to find the card">{tab('search', 'Search')}{tab('id', 'Enter ID')}</div>
    </div>
    {card.variant && <p className="text-xs font-semibold text-secondary">Only connect a listing that explicitly matches {card.variant}. Some listings combine finishes.</p>}
    {mode === 'search' ? <>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_110px_auto]">
        <input className={input} aria-label="Card name to search" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search(); }} placeholder="Card name in English, e.g. Pikachu" />
        <input className={input} aria-label="Card number to search" value={number} onChange={e => setNumber(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search(); }} placeholder="e.g. 001" />
        <button type="button" className={`${button} border-primary bg-primary text-white`} disabled={state.busy || !(name.trim() || number.trim())} onClick={search}>{state.busy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}Search</button>
      </div>
      <p className="text-[11px] text-secondary">Uses 5 of the app's 90 free daily lookups. Can't find it? Use <button type="button" className="font-semibold text-primary" onClick={() => setMode('id')}>Enter ID</button> instead.</p>
    </> : <>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <input className={input} inputMode="numeric" aria-label="PokemonPriceTracker card ID" value={idText} onChange={e => setIdText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') lookUpId(); }} placeholder="e.g. 594625, or paste the card's link" />
        <button type="button" className={`${button} border-primary bg-primary text-white`} disabled={state.busy || !idText.trim()} onClick={lookUpId}>{state.busy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}Look up</button>
      </div>
      <p className="text-[11px] text-secondary">On pokemonpricetracker.com, open the card - the ID is the number at the top right, beside the copy icon. Uses 1 lookup.</p>
    </>}
    {state.error && <p role="alert" className="text-xs text-red-500">{state.error}</p>}
    {state.candidates && (state.candidates.length ? <>
      <p className="text-[11px] text-secondary">{state.byId ? `PokemonPriceTracker ID ${state.byId}. Check it's your card:` : `${state.setName ? `In ${state.setName}. ` : 'Searched all sets. '}Pick the exact printing:`}</p>
      <ul className="grid gap-2 sm:grid-cols-2">{state.candidates.map(candidate => <li key={candidate.tcgPlayerId}>
        <button type="button" disabled={state.busy} onClick={async () => { setState(current => ({ ...current, busy: true })); if (!(await onMatch({ tcgPlayerId: candidate.tcgPlayerId, language: pptLanguage(card.language)!, name: candidate.name, setName: candidate.setName, cardNumber: candidate.cardNumber, imageUrl: candidate.imageUrl }))) setState(current => ({ ...current, busy: false })); }}
          className="flex w-full items-center gap-3 rounded-xl border border-border bg-surface p-2 text-left hover:border-primary disabled:opacity-50">
          {candidate.imageUrl ? <img src={candidate.imageUrl} alt="" className="h-16 w-12 shrink-0 rounded object-contain" loading="lazy" /> : <span className="h-16 w-12 shrink-0 rounded bg-border" />}
          <span className="min-w-0 text-xs"><span className="block font-bold text-textMain">{candidate.name}</span><span className="block text-secondary">#{candidate.cardNumber}{candidate.rarity ? ` · ${candidate.rarity}` : ''}</span><span className="block truncate text-secondary">{candidate.setName}</span>{candidate.rawPrice && <span className="block font-semibold text-textMain">Raw {usd(candidate.rawPrice)}</span>}</span>
        </button>
      </li>)}</ul>
    </> : <p className="text-xs text-secondary">{state.byId ? `No ${card.language} card has PokemonPriceTracker ID ${state.byId}. Check the number, and that the card's language in SubTrack matches.` : <>No match. Try the English name, or <button type="button" className="font-semibold text-primary" onClick={() => setMode('id')}>enter the card's ID</button>.</>}</p>)}
  </div>;
}

const Prices: React.FC<{ card: PokemonTrackedCard; fx: Fx; onUnmatch: () => void; onPrices: () => void }> = ({ card, fx, onUnmatch, onPrices }) => {
  const [prices, setPrices] = useState<PptPrices | null>(() => cachedPptPrices(card));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    fetchPptPrices(card, { signal: controller.signal })
      .then(result => { setPrices(result); onPrices(); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Live prices are unavailable.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  const byGrade = useMemo(() => {
    const map = new Map<string, PptPoint[]>();
    (prices?.points || []).forEach(point => map.set(point.grade, [...(map.get(point.grade) || []), point]));
    return map;
  }, [prices]);
  const grades = [...byGrade.keys()].sort((a, b) => (GRADE_ORDER.indexOf(b) - GRADE_ORDER.indexOf(a)) || b.localeCompare(a));
  const [chartGrade, setChartGrade] = useState(card.grade);
  const shown = byGrade.has(chartGrade) ? chartGrade : byGrade.has(card.grade) ? card.grade : grades[0];
  const series = (byGrade.get(shown) || []).map(point => ({ day: shortDay(point.day), value: Math.round(point.amount * fx.rate * 100) / 100 }));
  const owned = byGrade.get(card.grade);
  const latest = owned?.[owned.length - 1];
  const first = owned?.[0];
  const change = latest && first && owned!.length > 1 ? (latest.amount - first.amount) / first.amount : null;

  return <div className="space-y-4 rounded-2xl border border-border bg-background p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Value · {card.grade === 'Raw' ? 'raw, near mint' : card.grade}</p>
        {latest ? <>
          <p className="mt-1 text-3xl font-extrabold tabular-nums">{formatMoney(latest.amount, fx)}</p>
          <p className="text-xs text-secondary">{fx.currency !== 'USD' && `${usd(latest.amount)} · `}{latest.sales ? `${latest.sales.toLocaleString()} sales` : 'TCGplayer market'}{latest.lastSale ? ` · last sold ${shortDay(latest.lastSale)}` : ''}{latest.confidence ? ` · ${latest.confidence} confidence` : ''}</p>
          {change !== null && <p className={`mt-1 inline-flex items-center gap-1 text-xs font-bold ${change >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>{change >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}{(change * 100).toFixed(1)}% since {shortDay(first!.day)}</p>}
        </> : <p className="mt-1 text-sm text-secondary">{loading ? 'Fetching today\'s prices…' : `No ${card.grade} price on PokemonPriceTracker yet.`}</p>}
      </div>
      {loading && <Loader2 size={16} className="animate-spin text-secondary" />}
    </div>

    {grades.length > 0 && <div className="flex flex-wrap gap-2" role="group" aria-label="Chart grade">
      {grades.map(grade => { const list = byGrade.get(grade)!; const point = list[list.length - 1]; return <button key={grade} type="button" aria-pressed={shown === grade} onClick={() => setChartGrade(grade as PokemonTrackedCard['grade'])}
        className={`rounded-xl border px-3 py-2 text-left ${shown === grade ? 'border-primary bg-primary/10' : 'border-border bg-surface hover:border-primary'}`}>
        <span className="block text-[10px] font-bold uppercase text-secondary">{grade}{grade === card.grade ? ' · yours' : ''}</span>
        <span className="block text-sm font-extrabold tabular-nums">{formatMoney(point.amount, fx)}</span>
        {point.sales ? <span className="block text-[10px] text-secondary">{point.sales.toLocaleString()} sales</span> : null}
      </button>; })}
    </div>}

    {/* SVG attributes can't read CSS variables, so the line takes the theme colour via currentColor. */}
    {series.length > 1 ? <div className="h-48 w-full text-primary" aria-label={`${shown} price history`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} vertical={false} />
          <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} width={64} domain={['auto', 'auto']} tickFormatter={value => compactMoney(value, fx.currency)} />
          <Tooltip formatter={(value: number) => [formatMoney(value / fx.rate, fx), shown]} contentStyle={{ borderRadius: 12, fontSize: 12, color: '#0f172a' }} />
          <Line type="monotone" dataKey="value" stroke="currentColor" strokeWidth={2.5} dot={series.length < 20 ? { r: 3, fill: 'currentColor' } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div> : grades.length > 0 && <p className="rounded-xl border border-dashed border-border p-3 text-xs text-secondary">The chart starts today. A price point is saved each day this card is refreshed, so the line builds up over time.</p>}

    {(error || prices?.message) && <p role="status" className="text-xs text-amber-600 dark:text-amber-400">{error || prices?.message}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-secondary">
      <span>PokemonPriceTracker · {card.ppt!.name} #{card.ppt!.cardNumber}. Raw is TCGplayer's near-mint market price; PSA prices come from eBay and Fanatics sales of that grade.{fx.currency !== 'USD' && ` Converted from USD at ${fx.rate.toFixed(4)}${fx.live ? '' : ' (fixed rate)'}.`}</span>
      <span className="flex gap-3">
        {prices?.url && <a href={prices.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary">TCGplayer<ExternalLink size={11} /></a>}
        <button type="button" className="font-semibold text-primary" onClick={onUnmatch}>Change match</button>
      </span>
    </div>
  </div>;
};
