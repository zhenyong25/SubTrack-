import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, FileUp, Info, Layers, Loader2, Receipt, Trash2, TrendingDown } from 'lucide-react';
import { BROKER_NAMES, CASH_KIND_LABELS, FEE_LABELS, statementPnl, accountKey, analyseStatement, performance, periodCosts, type Convert, type Period, navHistory, rateSpikes, rateTo, type BrokerStatement } from '../services/brokerStatementParser';
import { openBrokerStatementStore } from '../services/brokerStatementStore';
import { StatementDetails } from './BrokerStatementDetails';
import BrokerageLogo from './BrokerageLogo';
import { BrokerPerformance } from './BrokerPerformance';
import { convertCurrency } from '../services/storageService';

const ALL = '__all__';
const kindLabel = (s: Pick<BrokerStatement, 'kind'>) => s.kind === 'monthly' ? 'Monthly' : s.kind === 'daily' ? 'Daily' : 'Statement';
const Logo: React.FC<{ broker?: BrokerStatement['broker']; className?: string }> = ({ broker, className = 'h-5 w-5' }) =>
  broker ? <BrokerageLogo account={{ broker: BROKER_NAMES[broker], name: BROKER_NAMES[broker], color: '#64748b' } as never} className={`${className} !rounded-md !p-0.5`} /> : null;
import { RankedBars, SegmentedBar, SeriesChart, SeriesChips, Swatch, chartChrome, moneyFormatters, slotColor, useDarkMode, useHiddenSeries, type ChartSeries } from './SeriesChart';

// Investments > Stocks > Statements: upload moomoo daily or monthly statements (read in the
// browser) and see what the account holds, what trading and borrowing cost, and how cash moved.

const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';
const H = 'text-[11px] font-bold uppercase tracking-wider text-secondary';
const day = (value: string | number) => new Date(`${String(value).slice(0, 10)}T00:00:00`);
const shortDate = (value: string | number) => day(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const longDate = (value: string | number) => day(value).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const monthName = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const pct = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;

type Store = Awaited<ReturnType<typeof openBrokerStatementStore>>;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const AccountCard: React.FC<{ active: boolean; onClick: () => void; icon: React.ReactNode; title: string; subtitle: string; meta: string }> = ({ active, onClick, icon, title, subtitle, meta }) =>
  <button type="button" aria-pressed={active} title={`${title} · ${subtitle}`} onClick={onClick}
    className={`flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${active ? 'border-primary bg-primary/10 ring-1 ring-primary' : 'border-border bg-background hover:border-primary/50'}`}>
    {icon}
    <span className="min-w-0 flex-1">
      <span className={`block truncate text-sm font-bold ${active ? 'text-primary' : 'text-textMain'}`}>{title}</span>
      <span className="block truncate text-xs text-secondary">{subtitle}</span>
    </span>
    <span className="shrink-0 text-right text-[11px] font-semibold text-secondary">{meta.split(' · ').map(part => <span key={part} className="block">{part}</span>)}</span>
  </button>;

// One account's statements: grouped by kind in the dropdown, with buttons to step to the
// previous or next statement of the same kind.
const KIND_ORDER: BrokerStatement['kind'][] = ['monthly', 'daily', 'period'];
const KIND_GROUP: Record<BrokerStatement['kind'], string> = { monthly: 'Monthly', daily: 'Daily', period: 'Other periods' };
const StatementPicker: React.FC<{ statements: BrokerStatement[]; selected: BrokerStatement; onSelect: (id: string) => void }> = ({ statements, selected, onSelect }) => {
  const sameKind = statements.filter(s => s.kind === selected.kind); // newest first
  const at = sameKind.findIndex(s => s.id === selected.id);
  const older = sameKind[at + 1], newer = sameKind[at - 1];
  const step = 'grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-border bg-background text-secondary hover:text-textMain disabled:opacity-40 disabled:hover:text-secondary';
  return <div className="flex flex-wrap items-center gap-2">
    <span className="text-xs font-bold text-secondary">Statement</span>
    <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
      <button type="button" className={step} disabled={!older} onClick={() => older && onSelect(older.id)} aria-label="Older statement" title={older ? `Older: ${older.periodLabel}` : 'No older statement'}><ChevronLeft size={16} /></button>
      <div className="relative min-w-0 flex-1 sm:w-72 sm:flex-none">
        <select aria-label="Statement" className="h-9 w-full appearance-none truncate rounded-xl border border-border bg-background pl-3 pr-9 text-sm font-semibold text-textMain" value={selected.id} onChange={e => onSelect(e.target.value)}>
          {KIND_ORDER.map(kind => { const list = statements.filter(s => s.kind === kind); return list.length ? <optgroup key={kind} label={`${KIND_GROUP[kind]} (${list.length})`}>{list.map(s => <option key={s.id} value={s.id}>{s.periodLabel}</option>)}</optgroup> : null; })}
        </select>
        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-secondary" />
      </div>
      <button type="button" className={step} disabled={!newer} onClick={() => newer && onSelect(newer.id)} aria-label="Newer statement" title={newer ? `Newer: ${newer.periodLabel}` : 'No newer statement'}><ChevronRight size={16} /></button>
    </div>
    <span className="rounded-full bg-border/50 px-2 py-0.5 text-[11px] font-bold text-secondary">{kindLabel(selected)} · {at + 1} of {sameKind.length}</span>
  </div>;
};

export default function BrokerStatementsPanel({ baseCurrency = 'SGD' }: { baseCurrency?: string }) {
  const [store, setStore] = useState<Store | null>(null);
  const [statements, setStatements] = useState<BrokerStatement[]>([]);
  const [notice, setNotice] = useState('Opening your statements…');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [account, setAccount] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [unreadable, setUnreadable] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const input = useRef<HTMLInputElement>(null);
  const dark = useDarkMode();

  useEffect(() => {
    let active = true;
    openBrokerStatementStore().then(result => { if (!active) return; setStore(result); setStatements(result.statements); setUnreadable(result.unreadable); setNotice(result.notice); })
      .catch(e => { if (active) setErrors([e instanceof Error ? e.message : 'Your statements could not be opened.']); });
    return () => { active = false; };
  }, []);

  const accounts = useMemo(() => {
    const map = new Map<string, { key: string; label: string; name: string; base: string; count: number; broker?: BrokerStatement['broker'] }>();
    statements.forEach(s => { const key = accountKey(s); const entry = map.get(key) || { key, label: `${BROKER_NAMES[s.broker] || s.broker} · ${s.accountName}`, name: s.accountName, base: s.baseCurrency, count: 0, broker: s.broker }; entry.count += 1; map.set(key, entry); });
    return [...map.values()];
  }, [statements]);
  const currentAccount = account === ALL && accounts.length > 1 ? ALL : accounts.some(a => a.key === account) ? account : accounts[0]?.key || '';
  const convert = useMemo<Convert>(() => (amount, from) => convertCurrency(amount, from, baseCurrency), [baseCurrency]);
  const forAccount = useMemo(() => currentAccount === ALL ? statements : statements.filter(s => accountKey(s) === currentAccount), [statements, currentAccount]);
  const selected = currentAccount === ALL ? null : forAccount.find(s => s.id === selectedId) || forAccount[0] || null;

  async function upload(files: FileList | null) {
    if (!files?.length || !store) return;
    setBusy(true); setErrors([]);
    const { readBrokerStatementPdf } = await import('../services/brokerStatementPdf');
    const parsed: BrokerStatement[] = []; const failed: string[] = [];
    for (const file of [...files].slice(0, 60)) {
      try { parsed.push(await readBrokerStatementPdf(file)); }
      catch (e) { failed.push(`${file.name}: ${e instanceof Error ? e.message : 'could not be read.'}`); }
    }
    try {
      if (parsed.length) {
        const result = await store.add(parsed);
        setStatements(result.statements); setNotice(`${parsed.length} statement${parsed.length === 1 ? '' : 's'} imported. ${result.notice}`);
        const latest = [...parsed].sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
        setAccount(accountKey(latest)); setSelectedId(latest.id);
      }
    } catch (e) { failed.push(e instanceof Error ? e.message : 'The statements could not be saved.'); }
    setErrors(failed); setBusy(false);
    if (input.current) input.current.value = '';
  }
  async function remove(ids: string[], options: { unreadable?: boolean; label?: string } = {}) {
    if (!store || busy) return;
    const what = options.label || `${ids.length} statement${ids.length === 1 ? '' : 's'}`;
    if (!window.confirm(`Remove ${what}? You can upload ${ids.length === 1 && !options.unreadable ? 'it' : 'them'} again later.`)) return;
    setBusy(true);
    try {
      const result = await store.remove(ids, { unreadable: options.unreadable });
      setStatements(result.statements); setNotice(result.notice); setPicked(new Set());
      if (options.unreadable) setUnreadable(0);
    } catch (e) { setErrors([e instanceof Error ? e.message : 'The statements could not be removed.']); }
    setBusy(false);
  }
  const togglePick = (id: string) => setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return <section className="space-y-4" aria-labelledby="statements-heading">
    <div className={BOX}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 id="statements-heading" className="text-lg font-extrabold text-textMain">Brokerage statements</h2>
          <p className="mt-0.5 text-xs text-secondary">Upload moomoo, Tiger Brokers or Webull statements (PDF): daily, monthly or a longer period. They are read in your browser; only the figures are saved, not the PDF, your name or address. · <span role="status">{notice}</span></p>
        </div>
        <label className={`inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-white hover:opacity-90 sm:w-auto ${!store || busy ? 'pointer-events-none opacity-50' : ''}`}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <FileUp size={15} />}{busy ? 'Reading…' : 'Upload PDFs'}
          <input ref={input} type="file" accept="application/pdf,.pdf" multiple className="sr-only" onChange={e => void upload(e.target.files)} disabled={!store || busy} />
        </label>
      </div>
      {errors.length > 0 && <ul role="alert" className="mt-3 space-y-1 text-xs text-red-500">{errors.map(e => <li key={e}>{e}</li>)}</ul>}
      {unreadable > 0 && <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
        <span>{unreadable} statement{unreadable === 1 ? ' was' : 's were'} saved before older PDFs could be read properly (no account number or dates), so {unreadable === 1 ? 'it is' : 'they are'} hidden. Remove {unreadable === 1 ? 'it' : 'them'}, then upload those PDFs again.</span>
        <button type="button" disabled={busy} onClick={() => void remove([], { unreadable: true, label: `${unreadable} unreadable statement${unreadable === 1 ? '' : 's'}` })} className="rounded-lg bg-amber-600 px-3 py-1.5 font-bold text-white hover:opacity-90 disabled:opacity-50">Remove unreadable</button>
      </div>}
      {accounts.length > 0 && <div className="mt-4 space-y-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Account">
          {accounts.length > 1 && <AccountCard active={currentAccount === ALL} onClick={() => { setAccount(ALL); setSelectedId(''); }}
            icon={<span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Layers size={16} /></span>}
            title="All accounts" subtitle={`${accounts.length} accounts combined`} meta={`${baseCurrency} · ${plural(statements.length, 'statement')}`} />}
          {accounts.map(a => <AccountCard key={a.key} active={a.key === currentAccount} onClick={() => { setAccount(a.key); setSelectedId(''); }}
            icon={a.broker ? <Logo broker={a.broker} className="h-8 w-8 shrink-0" /> : null}
            title={a.broker ? BROKER_NAMES[a.broker] || a.broker : a.label} subtitle={a.name} meta={`${a.base} · ${plural(a.count, 'statement')}`} />)}
        </div>
        {selected && <StatementPicker statements={forAccount} selected={selected} onSelect={setSelectedId} />}
      </div>}
    </div>

    {!store && !errors.length && <div className={`${BOX} flex items-center justify-center gap-2 text-sm text-secondary`}><Loader2 size={16} className="animate-spin" />Opening…</div>}
    {store && !statements.length && <div className={`${BOX} p-10 text-center`}>
      <FileUp size={28} className="mx-auto text-secondary" />
      <p className="mt-3 text-sm font-bold text-textMain">See what your brokerage account really costs</p>
      <p className="mx-auto mt-1 max-w-md text-xs text-secondary">Upload a monthly or daily statement to see your asset mix, every trading fee, stock-borrowing interest by day and how your cash moved. Upload several to compare months.</p>
    </div>}

    {currentAccount === ALL && <>
      <BrokerPerformance statements={statements} currency={baseCurrency} convert={convert} dark={dark} title={`All accounts · in ${baseCurrency}`} />
      <AcrossStatements statements={statements} base={baseCurrency} convert={convert} dark={dark} />
    </>}
    {selected && <StatementDashboard statement={selected} all={forAccount} dark={dark} onRemove={() => void remove([selected.id], { label: `the ${selected.periodLabel} ${selected.kind} statement` })} />}

    {currentAccount !== ALL && forAccount.length > 0 && <details className={BOX}>
      <summary className="cursor-pointer select-none text-sm font-bold text-textMain">Manage statements ({forAccount.length})</summary>
      <p className="mt-1 text-xs text-secondary">Tick the ones you uploaded by mistake and remove them. Uploading the same statement again replaces it, so there are no duplicates.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <button type="button" className="font-bold text-primary" onClick={() => setPicked(picked.size === forAccount.length ? new Set() : new Set(forAccount.map(x => x.id)))}>{picked.size === forAccount.length ? 'Clear selection' : 'Select all'}</button>
        <button type="button" disabled={!picked.size || busy} onClick={() => void remove([...picked])} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 px-3 py-1.5 font-bold text-red-600 hover:bg-red-500/10 disabled:opacity-40 dark:text-red-400"><Trash2 size={13} />Remove {picked.size || ''} selected</button>
      </div>
      <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
        {forAccount.map(x => <li key={x.id} className="flex items-center gap-3 px-3 py-2 text-xs">
          <input type="checkbox" aria-label={`Select ${x.periodLabel} ${x.kind}`} checked={picked.has(x.id)} onChange={() => togglePick(x.id)} className="h-4 w-4 accent-[var(--color-primary,#2563eb)]" />
          <button type="button" onClick={() => setSelectedId(x.id)} className="min-w-0 flex-1 text-left">
            <span className="font-semibold text-textMain">{x.periodLabel}</span> <span className="text-secondary">· {kindLabel(x)} · {x.startDate} to {x.endDate}</span>
          </button>
          <span className="hidden tabular-nums text-secondary sm:inline">{x.baseCurrency} {x.nav.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
          <button type="button" disabled={busy} aria-label={`Remove ${x.periodLabel} ${x.kind}`} onClick={() => void remove([x.id], { label: `the ${x.periodLabel} ${x.kind} statement` })} className="rounded-lg p-1.5 text-secondary hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40"><Trash2 size={14} /></button>
        </li>)}
      </ul>
    </details>}
  </section>;
}

const StatementDashboard: React.FC<{ statement: BrokerStatement; all: BrokerStatement[]; dark: boolean; onRemove: () => void }> = ({ statement: s, all, dark, onRemove }) => {
  const f = moneyFormatters(s.baseCurrency);
  const insight = useMemo(() => analyseStatement(s), [s]);
  const { composition: c, trading: t, borrowing: b } = insight;
  const navChange = s.navStart ? s.nav - s.navStart.total : null;

  return <div className="space-y-4">
    {/* Snapshot */}
    <div className={BOX}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={`${H} flex items-center gap-1.5`}><Logo broker={s.broker} className="h-4 w-4" />{BROKER_NAMES[s.broker] || s.broker} · {kindLabel(s)}{s.kind === 'period' ? '' : ' statement'} · {s.periodLabel} · {s.accountName}</p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums text-textMain">{f.money(s.nav)}</p>
          <p className="mt-0.5 text-xs text-secondary">Net asset value on {longDate(s.endDate)}{navChange !== null && <> · <span className={`font-bold ${navChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-300'}`}>{f.signed(navChange)}{(s.navStart?.total ?? 0) > 0 ? ` (${pct(navChange / s.navStart!.total)})` : ''}</span> since {shortDate(s.startDate)}{(() => { const p = statementPnl(s); return Math.abs(p.deposits) > 0.005 ? <> · profit after {f.money(Math.abs(p.deposits))} of net {p.deposits < 0 ? "withdrawals" : "deposits"} <span className={`font-bold ${p.pnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-300'}`}>{f.signed(p.pnl)}</span></> : null; })()}</>}</p>
        </div>
        <button type="button" onClick={onRemove} className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-xs font-bold text-secondary hover:text-red-500"><Trash2 size={13} />Remove</button>
      </div>
      <div className="mt-4 grid gap-5 lg:grid-cols-2">
        <SegmentedBar title="What the net asset value is made of" format={f.money} empty="No balances"
          parts={[{ key: 'portfolio', label: 'Portfolio', value: Math.max(0, c.portfolio), color: slotColor(0, dark) }, { key: 'cash', label: 'Cash', value: Math.max(0, c.cash), color: slotColor(1, dark) }, { key: 'transit', label: 'In transit', value: Math.max(0, c.transit), color: slotColor(2, dark) }]} />
        <div>
          <SegmentedBar title="Positions: long vs short" format={value => f.money(value)} empty="No positions"
            parts={[{ key: 'long', label: 'Long', value: c.longValue, color: slotColor(0, dark) }, { key: 'short', label: 'Short', value: -c.shortValue, color: slotColor(1, dark) }]} />
          {c.shortValue < 0 && <p className="mt-1.5 text-xs text-secondary">Short positions are {pct(-c.shortValue / (s.nav || 1))} of net asset value; the portfolio value of {f.money(c.portfolio)} is long minus short.</p>}
        </div>
      </div>
      {(c.portfolio < 0 || c.cash < 0) && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{c.cash < 0 ? `Cash is negative (${f.money(c.cash)}): you are borrowing on margin.` : 'Portfolio value is negative: shorts are larger than longs.'} The bar shows only the positive parts.</p>}
    </div>

    <CostCard statement={s} dark={dark} />

    <div className="grid gap-4 lg:grid-cols-2">
      <TradingFees statement={s} dark={dark} />
      <Borrowing statement={s} dark={dark} />
    </div>

    <CashChanges statement={s} dark={dark} />

    {all.length > 0 && <BrokerPerformance statements={all} currency={s.baseCurrency} dark={dark} title={`Performance · ${s.accountName}`} />}
    {all.length > 0 && <AcrossStatements statements={all} base={s.baseCurrency} dark={dark} />}

    <StatementDetails statement={s} dark={dark} />
  </div>;
};

// Costs, income and what they net to, then the few facts worth acting on.
const CostCard: React.FC<{ statement: BrokerStatement; dark: boolean }> = ({ statement: s, dark }) => {
  const f = moneyFormatters(s.baseCurrency);
  const a = useMemo(() => analyseStatement(s), [s]);
  const spikes = useMemo(() => rateSpikes([s]), [s]);
  const { trading: t, borrowing: b } = a;
  const parts = [
    { key: 'trading', label: 'Trading fees', value: t.totalFee },
    { key: 'borrow', label: 'Stock borrowing', value: b.total },
    { key: 'other', label: a.otherFees.byKind.length ? a.otherFees.byKind.map(k => CASH_KIND_LABELS[k.kind].replace(' on fees', '')).join(', ') : 'Other fees', value: a.otherFees.total },
    { key: 'margin', label: 'Margin interest', value: a.marginInterest },
  ].map((part, i) => ({ ...part, color: slotColor(i, dark) }));
  const cost = parts.reduce((sum, p) => sum + p.value, 0);
  const income = a.income.dividends + a.income.coupons;
  const net = income - cost;
  const paid = a.interestCharged.filter(e => /borrowing/i.test(e.type));
  const facts: Array<{ icon: React.ElementType; title: string; value: string; text: string; warn?: boolean }> = [];
  if (t.orders) facts.push({ icon: Receipt, title: 'Fees per order', value: f.money(t.perOrder), text: `${t.orders} order${t.orders === 1 ? '' : 's'} · ${pct(t.feeRate, 2)} of ${f.money(t.traded)} traded${t.byFee[0] ? ` · ${FEE_LABELS[t.byFee[0].key].toLowerCase()} ${pct(t.byFee[0].amount / (t.totalFee || 1), 0)}` : ''}` });
  const commission = t.byFee.find(x => x.key === 'commission')?.amount ?? 0;
  if (a.income.coupons > 0 && t.totalFee > 0) facts.push({ icon: Receipt, title: s.broker === 'tiger' ? 'Rebates back' : 'Coupons back', value: f.money(a.income.coupons), text: commission ? `${pct(a.income.coupons / commission, 0)} of ${f.money(commission)} commission · ${pct(a.income.coupons / t.totalFee, 0)} of all trading fees` : `${pct(a.income.coupons / t.totalFee, 0)} of ${f.money(t.totalFee)} trading fees` });
  if (b.bySymbol[0]) facts.push({ icon: TrendingDown, title: 'Largest borrowing cost', value: `${b.bySymbol[0].symbol} ${f.money(b.bySymbol[0].fee)}`, text: `${b.bySymbol[0].avgRate.toFixed(2)}% a year on average · ${pct(b.bySymbol[0].fee / (b.total || 1), 0)} of ${f.money(b.total)} borrowing` });
  if (spikes[0]) facts.push({ icon: AlertTriangle, warn: true, title: 'Hard to borrow', value: `${spikes[0].symbol} ${spikes[0].rate.toFixed(2)}%`, text: `${shortDate(spikes[0].date)}: ${f.money(spikes[0].base)} that day${spikes.length > 1 ? ` · ${spikes.length} expensive days` : ''}` });
  paid.forEach(e => facts.push({ icon: Info, title: 'Borrowing interest paid', value: f.money(-e.base), text: `${shortDate(e.date || s.endDate)}${e.comment ? ` · “${e.comment}”` : ''}. Pays an earlier month's borrowing, so it isn't counted again.` }));
  if (a.missingRates.length) facts.push({ icon: AlertTriangle, warn: true, title: 'Missing exchange rate', value: a.missingRates.join(', '), text: 'No rate is printed for these, so their amounts count as zero.' });

  return <div className={BOX}>
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <p className={H}>What this statement cost you</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3"><p className="text-3xl font-extrabold tabular-nums text-textMain">{f.money(cost)}</p><p className="text-xs text-secondary">{s.nav > 0 && cost / s.nav <= 1 ? `${pct(cost / s.nav, 2)} of net asset value` : t.traded > 0 ? `${pct(cost / t.traded, 2)} of the amount traded` : ''}</p></div>
        <div className="mt-3"><SegmentedBar parts={parts} format={f.money} empty="No costs in this statement" /></div>
      </div>
      <div className="rounded-xl border border-border bg-background p-3">
        <p className={H}>Income</p>
        <p className="mt-1 text-xl font-extrabold tabular-nums text-textMain">{f.money(income)}</p>
        <dl className="mt-2 space-y-1 text-xs">
          <div className="flex justify-between gap-2"><dt className="text-secondary">Dividends</dt><dd className="tabular-nums text-textMain">{f.money(a.income.dividends)}</dd></div>
          {a.income.bySymbol.map(d => <div key={d.symbol} className="flex justify-between gap-2 pl-3"><dt className="text-secondary">{d.symbol}</dt><dd className="tabular-nums text-secondary">{f.money(d.amount)}</dd></div>)}
          <div className="flex justify-between gap-2"><dt className="text-secondary">{s.broker === 'tiger' ? 'Commission & voucher rebates' : 'Trading coupons'}</dt><dd className="tabular-nums text-textMain">{f.money(a.income.coupons)}</dd></div>
        </dl>
        <div className="mt-3 flex items-baseline justify-between gap-2 border-t border-border pt-2 text-xs">
          <span className="font-semibold text-secondary">{net >= 0 ? 'Income beat costs by' : 'Net cost'}</span>
          <span className={`text-sm font-extrabold tabular-nums ${net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-textMain'}`}>{f.money(Math.abs(net))}</span>
        </div>
      </div>
    </div>
    {facts.length > 0 && <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {facts.map(fact => { const Icon = fact.icon; return <div key={fact.title + fact.value} className={`flex gap-3 rounded-xl border p-3 ${fact.warn ? 'border-amber-500/40 bg-amber-500/10' : 'border-border bg-background'}`}>
        <Icon size={16} className={`mt-0.5 shrink-0 ${fact.warn ? 'text-amber-600 dark:text-amber-400' : 'text-secondary'}`} />
        <div className="min-w-0"><p className="text-[11px] font-semibold text-secondary">{fact.title}</p><p className="text-sm font-bold tabular-nums text-textMain">{fact.value}</p><p className="mt-0.5 text-[11px] leading-snug text-secondary">{fact.text}</p></div>
      </div>; })}
    </div>}
  </div>;
};

const TradingFees: React.FC<{ statement: BrokerStatement; dark: boolean }> = ({ statement: s, dark }) => {
  const f = moneyFormatters(s.baseCurrency);
  const t = analyseStatement(s).trading;
  return <div className={BOX}>
    <p className={H}>Trading fees</p>
    {s.feeLines.length ? <>
      <p className="mt-1 text-2xl font-extrabold tabular-nums text-textMain">{f.money(t.totalFee)}</p>
      <p className="text-xs text-secondary">Buys {f.money(t.buyFee)} · Sells {f.money(t.sellFee)}</p>
      <div className="mt-4"><RankedBars color={slotColor(0, dark)} format={f.money} rows={t.byFee.map(fee => ({ key: fee.key, label: FEE_LABELS[fee.key], value: fee.amount, note: pct(fee.amount / (t.totalFee || 1), 0) }))} /></div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-xs">
          <thead className="text-secondary"><tr><th className="py-1.5 pr-2 font-semibold">{s.broker !== 'moomoo' ? 'From each trade' : 'As printed'}</th>{s.feeLines.map((line, i) => <th key={i} className="py-1.5 pr-2 text-right font-semibold">{line.side} · {line.currency}</th>)}</tr></thead>
          <tbody className="tabular-nums text-textMain">
            {([['Transactions', l => String(l.transactions)], ['Orders', l => String(l.orders)], ['Amount traded', l => l.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })], ['Net amount', l => l.netAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })], ['Total fees', l => l.totalFee.toFixed(2)]] as Array<[string, (l: BrokerStatement['feeLines'][number]) => string]>)
              .concat((Object.keys(FEE_LABELS) as Array<keyof typeof FEE_LABELS>).filter(k => s.feeLines.some(l => l.fees[k] !== undefined)).map(k => [FEE_LABELS[k], l => (l.fees[k] ?? 0).toFixed(2)]))
              .map(([label, value]) => <tr key={label} className="border-t border-border"><td className="py-1.5 pr-2 text-secondary">{label}</td>{s.feeLines.map((line, i) => <td key={i} className="py-1.5 pr-2 text-right">{value(line)}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
    </> : <p className="mt-2 text-xs text-secondary">No trades in this statement.</p>}
  </div>;
};

const Borrowing: React.FC<{ statement: BrokerStatement; dark: boolean }> = ({ statement: s, dark }) => {
  const f = moneyFormatters(s.baseCurrency);
  const b = analyseStatement(s).borrowing;
  const [hidden, toggle] = useHiddenSeries();
  const top = b.bySymbol.slice(0, 2);
  const series: ChartSeries[] = [{ key: 'total', label: 'Total', color: slotColor(0, dark) }, ...top.map((sym, i) => ({ key: sym.symbol, label: sym.symbol, color: slotColor(i + 1, dark) }))];
  // Month-to-date cost, built day by day.
  const rows = useMemo(() => {
    const dates = [...new Set(s.borrowing.map(d => d.date))].sort();
    const running: Record<string, number> = { total: 0 };
    return dates.map(date => {
      for (const d of s.borrowing.filter(x => x.date === date)) {
        const v = d.fee * (rateTo(s, d.currency) ?? 0);
        running.total += v;
        if (top.some(t => t.symbol === d.symbol)) running[d.symbol] = (running[d.symbol] || 0) + v;
      }
      return { date, ...Object.fromEntries(series.map(x => [x.key, running[x.key] || 0])) };
    });
  }, [s, dark]);
  return <div className={BOX}>
    <p className={H}>Stock borrowing (shorts)</p>
    {s.borrowing.length ? <>
      <p className="mt-1 text-2xl font-extrabold tabular-nums text-textMain">{f.money(b.total)}</p>
      <p className="text-xs text-secondary">{s.kind === 'monthly' ? 'Month to date' : 'In this statement'} · {s.borrowing.length} position-days</p>
      {rows.length > 1 && <>
        <div className="mt-3"><SeriesChips series={series} latest={rows.at(-1) as unknown as Record<string, number>} hidden={hidden} onToggle={toggle} format={f.money} /></div>
        <div className="mt-2 h-48"><SeriesChart id="borrow" data={rows} xKey="date" series={series} hidden={hidden} dark={dark} format={f.money} axisFormat={f.axis} tickFormat={shortDate} labelFormat={longDate} /></div>
      </>}
      <div className="mt-4"><RankedBars color={slotColor(1, dark)} format={f.money} rows={b.bySymbol.map(sym => ({ key: sym.symbol, label: `${sym.symbol} · ${sym.name}`, value: sym.fee, note: `${sym.days} d · ${sym.avgRate.toFixed(2)}%` }))} /></div>
    </> : <p className="mt-2 text-xs text-secondary">No borrowed shares in this statement.</p>}
  </div>;
};

const CashChanges: React.FC<{ statement: BrokerStatement; dark: boolean }> = ({ statement: s, dark }) => {
  const f = moneyFormatters(s.baseCurrency);
  const flows = analyseStatement(s).cashFlows;
  const blocks = s.cash.filter(block => block.starting || block.ending || block.entries.some(e => e.amount));
  const max = Math.max(1, ...flows.map(line => Math.abs(line.base)));
  return <div className={BOX}>
    <p className={H}>Changes in cash</p>
    <div className="mt-3 grid gap-5 lg:grid-cols-2">
      <div>
        <p className="mb-2 text-xs text-secondary">Where cash went, in {s.baseCurrency} <span className="inline-flex items-center gap-1"><Swatch color={slotColor(0, dark)} />in</span> <span className="inline-flex items-center gap-1"><Swatch color={slotColor(1, dark)} />out</span></p>
        {flows.length ? <ul className="space-y-1.5">{flows.map(line => <li key={line.label} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-2 text-xs">
          <span className="truncate text-textMain">{line.label}</span>
          <span className="relative h-2 rounded-full bg-border/50"><span className="absolute top-0 h-2 rounded-full" style={{ left: line.base < 0 ? `${50 - Math.abs(line.base) / max * 50}%` : '50%', width: `${Math.abs(line.base) / max * 50}%`, background: slotColor(line.base < 0 ? 1 : 0, dark) }} /><span className="absolute left-1/2 top-[-2px] h-3 w-px bg-secondary/60" /></span>
          <span className="tabular-nums text-textMain">{f.signed(line.base)}</span>
        </li>)}</ul> : <p className="text-xs text-secondary">No cash movements.</p>}
      </div>
      <div className="space-y-3">
        {blocks.map(block => <details key={block.currency} className="rounded-xl border border-border bg-background p-3" open={blocks.length === 1}>
          <summary className="cursor-pointer select-none text-xs"><span className="font-bold text-textMain">{block.currency}</span> <span className="tabular-nums text-secondary">{block.starting.toLocaleString(undefined, { minimumFractionDigits: 2 })} → <b className="text-textMain">{block.ending.toLocaleString(undefined, { minimumFractionDigits: 2 })}</b>{block.unsettled ? ` · ${block.unsettled.toLocaleString()} unsettled` : ''}</span></summary>
          <table className="mt-2 w-full text-left text-xs"><tbody>
            {block.entries.filter(e => e.amount).map((e, i) => <tr key={i} className="border-t border-border align-top"><td className="whitespace-nowrap py-1 pr-2 text-secondary">{e.date ? shortDate(e.date) : '—'}</td><td className="py-1 pr-2 text-textMain">{e.type}{e.comment && <span className="block text-[11px] text-secondary">{e.comment}</span>}</td><td className="whitespace-nowrap py-1 text-right tabular-nums text-textMain">{e.amount > 0 ? '+' : ''}{e.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td></tr>)}
          </tbody></table>
        </details>)}
      </div>
    </div>
  </div>;
};

const PERIODS: Array<{ id: Period; label: string }> = [{ id: 'day', label: 'Day' }, { id: 'month', label: 'Month' }, { id: 'year', label: 'Year' }];
const periodName = (key: string, period: Period) => period === 'year' ? key : period === 'month' ? monthName(key) : shortDate(key);
const Pill: React.FC<{ active: boolean; onClick: () => void; children: React.ReactNode }> = ({ active, onClick, children }) =>
  <button type="button" aria-pressed={active} onClick={onClick} className={`rounded-full border px-3 py-1 text-xs font-semibold ${active ? 'border-primary bg-primary text-white' : 'border-border bg-background text-secondary hover:text-textMain'}`}>{children}</button>;

// History across every uploaded statement: costs and income per day, month or year, and the
// net asset value, for all years or one.
const AcrossStatements: React.FC<{ statements: BrokerStatement[]; base: string; dark: boolean; convert?: Convert }> = ({ statements, base, dark, convert }) => {
  const combined = new Set(statements.map(accountKey)).size > 1;
  const f = moneyFormatters(base);
  const [period, setPeriod] = useState<Period>('month');
  const [year, setYear] = useState('all');
  const [hidden, toggle] = useHiddenSeries();
  const chrome = chartChrome(dark);
  const years = useMemo(() => [...new Set(statements.map(s => s.endDate.slice(0, 4)).filter(Boolean))].sort(), [statements]);
  const inYear = (key: string) => year === 'all' || key.startsWith(year);
  const rows = useMemo(() => periodCosts(statements, period, convert).filter(r => inYear(r.month)), [statements, period, year, convert]);
  const nav = useMemo(() => {
    // Accounts' statements end on different days, so combined value is taken per month.
    const points = combined
      ? performance(statements, period === 'day' ? 'day' : 'month', convert).map(r => ({ date: r.key.length === 7 ? `${r.key}-28` : r.key, nav: r.endNav, portfolio: 0, cash: 0 })).filter(p => inYear(p.date))
      : navHistory(statements).filter(p => inYear(p.date));
    if (period === 'day') return points;
    const last = new Map<string, typeof points[number]>();
    points.forEach(p => last.set(p.date.slice(0, period === 'month' ? 7 : 4), p)); // the last point in each period
    return [...last.values()];
  }, [statements, period, year]);
  const parts = [{ key: 'tradingFees', label: 'Trading fees' }, { key: 'borrowFees', label: 'Stock borrowing' }, { key: 'otherFees', label: 'Other fees' }, { key: 'marginInterest', label: 'Margin interest' }]
    .filter(p => rows.some(m => (m as unknown as Record<string, number>)[p.key] > 0)).map((p, i) => ({ ...p, color: slotColor(i, dark) }));
  const navSeries: ChartSeries[] = combined ? [{ key: 'nav', label: 'Net asset value', color: slotColor(0, dark) }] : [{ key: 'nav', label: 'Net asset value', color: slotColor(0, dark) }, { key: 'portfolio', label: 'Portfolio', color: slotColor(1, dark) }, { key: 'cash', label: 'Cash', color: slotColor(2, dark) }];
  const totals = rows.reduce((t, r) => ({ cost: t.cost + r.total, income: t.income + r.dividends + r.coupons, trading: t.trading + r.tradingFees, borrowing: t.borrowing + r.borrowFees }), { cost: 0, income: 0, trading: 0, borrowing: 0 });
  const tooltip = ({ active, payload, label }: { active?: boolean; payload?: Array<{ dataKey?: string | number; name?: string; value?: number; color?: string }>; label?: string }) => active && payload?.length ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
    <p className="mb-1 font-semibold text-secondary">{periodName(String(label), period)}</p>
    {payload.map(item => <p key={String(item.dataKey)} className="flex justify-between gap-4"><span className="flex items-center gap-2 text-textMain"><Swatch color={String(item.color)} />{item.name}</span><b className="tabular-nums text-textMain">{f.money(Number(item.value))}</b></p>)}
  </div> : null;
  const groupName = period === 'day' ? 'Day' : period === 'month' ? 'Month' : 'Year';

  return <div className={BOX}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className={H}>History</p><p className="mt-0.5 text-xs text-secondary">Every statement you uploaded for this account. A trade or borrowing day in both a daily and a monthly statement counts once.</p></div>
      <div className="flex gap-1 rounded-full border border-border bg-background p-0.5" role="group" aria-label="Group by">
        {PERIODS.map(p => <button key={p.id} type="button" aria-pressed={period === p.id} onClick={() => setPeriod(p.id)} className={`rounded-full px-3 py-1 text-xs font-bold ${period === p.id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{p.label}</button>)}
      </div>
    </div>
    {years.length > 1 && <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Year">
      <Pill active={year === 'all'} onClick={() => setYear('all')}>All years</Pill>
      {years.map(y => <Pill key={y} active={year === y} onClick={() => setYear(y)}>{y}</Pill>)}
    </div>}

    <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {([['Total costs', totals.cost], ['Trading fees', totals.trading], ['Stock borrowing', totals.borrowing], ['Dividends & coupons', totals.income]] as Array<[string, number]>).map(([label, value]) =>
        <div key={label} className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">{label}</dt><dd className="mt-0.5 text-base font-extrabold tabular-nums text-textMain">{f.money(value)}</dd></div>)}
    </dl>

    <div className="mt-4 grid gap-5 lg:grid-cols-2">
      <div className="min-w-0">
        <p className="text-xs font-bold text-textMain">Costs by {period}</p>
        {rows.length ? <>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">{parts.map(p => <span key={p.key} className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={p.color} />{p.label}</span>)}</div>
          <div className="mt-2 h-56"><ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
              <XAxis dataKey="month" tickFormatter={key => periodName(String(key), period)} minTickGap={24} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} />
              <YAxis width={76} tickFormatter={f.axis} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]} />
              <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} content={tooltip as never} />
              {parts.map((p, i) => <Bar key={p.key} dataKey={p.key} name={p.label} stackId="cost" fill={p.color} stroke="var(--color-surface, #fff)" strokeWidth={1} radius={i === parts.length - 1 ? [4, 4, 0, 0] : 0} maxBarSize={56} isAnimationActive={false} />)}
            </BarChart>
          </ResponsiveContainer></div>
        </> : <p className="mt-2 text-xs text-secondary">No dated trades, borrowing or cash entries{year === 'all' ? '' : ` in ${year}`}.</p>}
      </div>
      <div className="min-w-0">
        <p className="text-xs font-bold text-textMain">Net asset value</p>
        {nav.length > 1 ? <>
          <div className="mt-2"><SeriesChips series={navSeries} latest={nav.at(-1) as unknown as Record<string, number>} hidden={hidden} onToggle={toggle} format={f.money} /></div>
          <div className="mt-2 h-56"><SeriesChart id="nav" data={nav} xKey="date" series={navSeries} hidden={hidden} dark={dark} format={f.money} axisFormat={f.axis}
            tickFormat={value => period === 'year' ? String(value).slice(0, 4) : period === 'month' ? monthName(String(value).slice(0, 7)) : shortDate(value)} labelFormat={combined && period !== 'day' ? (v => monthName(String(v).slice(0, 7))) : longDate} zeroLine={nav.some(p => p.cash < 0 || p.portfolio < 0)} /></div>
          <p className="mt-1 text-[11px] text-secondary">{period === 'day' ? 'One point per statement' : `The last statement in each ${period}`} · {nav.length} points</p>
        </> : <p className="mt-2 text-xs text-secondary">Upload another statement{year === 'all' ? '' : ` from ${year}`} to see the trend.</p>}
      </div>
    </div>

    {rows.length > 0 && <div className="mt-4 max-h-[26rem] overflow-auto rounded-xl border border-border">
      <table className="w-full min-w-[560px] text-left text-xs">
        <thead className="sticky top-0 bg-surface text-secondary"><tr>{[groupName, 'Trading fees', 'Orders', 'Borrowing', 'Other', 'Total cost', 'Income', 'Borrowing paid'].map((h, i) => <th key={h} className={`px-3 py-2 font-semibold ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody className="tabular-nums text-textMain">{[...rows].reverse().map(m => <tr key={m.month} className="border-t border-border">
          <td className="whitespace-nowrap px-3 py-1.5">{periodName(m.month, period)}{!m.complete && <span className="ml-1.5 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300" title="Some of this period has only daily statements">partial</span>}</td>
          <td className="px-3 py-1.5 text-right">{f.money(m.tradingFees)}</td>
          <td className="px-3 py-1.5 text-right">{m.orders}</td>
          <td className="px-3 py-1.5 text-right">{f.money(m.borrowFees)}</td>
          <td className="px-3 py-1.5 text-right">{f.money(m.otherFees + m.marginInterest)}</td>
          <td className="px-3 py-1.5 text-right font-bold">{f.money(m.total)}</td>
          <td className="px-3 py-1.5 text-right">{m.dividends + m.coupons ? f.money(m.dividends + m.coupons) : '—'}</td>
          <td className="px-3 py-1.5 text-right text-secondary">{m.borrowPaid ? f.money(m.borrowPaid) : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    <p className="mt-2 text-[11px] text-secondary">“Partial” means some of that period has only daily statements; upload the monthly statement for full figures. “Borrowing paid” is moomoo taking the previous month's borrowing interest from cash: a payment, not a new cost.</p>
  </div>;
};
