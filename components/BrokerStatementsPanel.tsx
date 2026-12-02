import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, FileUp, Loader2, Trash2 } from 'lucide-react';
import { FEE_LABELS, accountKey, analyseStatement, monthlyCosts, navHistory, rateSpikes, rateTo, type BrokerStatement } from '../services/brokerStatementParser';
import { openBrokerStatementStore } from '../services/brokerStatementStore';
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

export default function BrokerStatementsPanel() {
  const [store, setStore] = useState<Store | null>(null);
  const [statements, setStatements] = useState<BrokerStatement[]>([]);
  const [notice, setNotice] = useState('Opening your statements…');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [account, setAccount] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const dark = useDarkMode();

  useEffect(() => {
    let active = true;
    openBrokerStatementStore().then(result => { if (!active) return; setStore(result); setStatements(result.statements); setNotice(result.notice); })
      .catch(e => { if (active) setErrors([e instanceof Error ? e.message : 'Your statements could not be opened.']); });
    return () => { active = false; };
  }, []);

  const accounts = useMemo(() => {
    const map = new Map<string, { key: string; label: string; base: string; count: number }>();
    statements.forEach(s => { const key = accountKey(s); const entry = map.get(key) || { key, label: s.accountName, base: s.baseCurrency, count: 0 }; entry.count += 1; map.set(key, entry); });
    return [...map.values()];
  }, [statements]);
  const currentAccount = accounts.some(a => a.key === account) ? account : accounts[0]?.key || '';
  const forAccount = useMemo(() => statements.filter(s => accountKey(s) === currentAccount), [statements, currentAccount]);
  const selected = forAccount.find(s => s.id === selectedId) || forAccount[0] || null;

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
  async function remove(statement: BrokerStatement) {
    if (!store || !window.confirm(`Remove the ${statement.periodLabel} ${statement.kind} statement?`)) return;
    const result = await store.remove(statement.id);
    setStatements(result.statements); setNotice(result.notice);
  }

  return <section className="space-y-4" aria-labelledby="statements-heading">
    <div className={BOX}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="statements-heading" className="text-lg font-extrabold text-textMain">Brokerage statements</h2>
          <p className="mt-0.5 text-xs text-secondary">Upload moomoo daily or monthly statements (PDF). They are read in your browser; only the figures are saved, not the PDF, your name or address. · <span role="status">{notice}</span></p>
        </div>
        <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white hover:opacity-90 ${!store || busy ? 'pointer-events-none opacity-50' : ''}`}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <FileUp size={15} />}{busy ? 'Reading…' : 'Upload PDFs'}
          <input ref={input} type="file" accept="application/pdf,.pdf" multiple className="sr-only" onChange={e => void upload(e.target.files)} disabled={!store || busy} />
        </label>
      </div>
      {errors.length > 0 && <ul role="alert" className="mt-3 space-y-1 text-xs text-red-500">{errors.map(e => <li key={e}>{e}</li>)}</ul>}
      {accounts.length > 0 && <div className="mt-4 flex flex-wrap items-center gap-2">
        {accounts.map(a => <button key={a.key} type="button" aria-pressed={a.key === currentAccount} onClick={() => { setAccount(a.key); setSelectedId(''); }}
          className={`rounded-full border px-3 py-1.5 text-xs font-bold ${a.key === currentAccount ? 'border-primary bg-primary text-white' : 'border-border bg-background text-secondary hover:text-textMain'}`}>{a.label} · {a.base} <span className="opacity-70">({a.count})</span></button>)}
        <select aria-label="Statement" className="ml-auto rounded-xl border border-border bg-background px-3 py-2 text-xs font-semibold text-textMain" value={selected?.id || ''} onChange={e => setSelectedId(e.target.value)}>
          {forAccount.map(s => <option key={s.id} value={s.id}>{s.kind === 'monthly' ? 'Monthly' : 'Daily'} · {s.periodLabel}</option>)}
        </select>
      </div>}
    </div>

    {!store && !errors.length && <div className={`${BOX} flex items-center justify-center gap-2 text-sm text-secondary`}><Loader2 size={16} className="animate-spin" />Opening…</div>}
    {store && !statements.length && <div className={`${BOX} p-10 text-center`}>
      <FileUp size={28} className="mx-auto text-secondary" />
      <p className="mt-3 text-sm font-bold text-textMain">See what your brokerage account really costs</p>
      <p className="mx-auto mt-1 max-w-md text-xs text-secondary">Upload a monthly or daily statement to see your asset mix, every trading fee, stock-borrowing interest by day and how your cash moved. Upload several to compare months.</p>
    </div>}

    {selected && <StatementDashboard statement={selected} all={forAccount} dark={dark} onRemove={() => void remove(selected)} />}
  </section>;
}

const StatementDashboard: React.FC<{ statement: BrokerStatement; all: BrokerStatement[]; dark: boolean; onRemove: () => void }> = ({ statement: s, all, dark, onRemove }) => {
  const f = moneyFormatters(s.baseCurrency);
  const insight = useMemo(() => analyseStatement(s), [s]);
  const { composition: c, trading: t, borrowing: b } = insight;
  const otherFees = insight.cashFlows.filter(line => /fee|gst|tax/i.test(line.label) && !/^(Buy|Sell) Fee$/.test(line.label) && line.base < 0).reduce((sum, line) => sum - line.base, 0);
  const marginInterest = insight.interestCharged.filter(e => !/borrowing/i.test(e.type)).reduce((sum, e) => sum - e.base, 0);
  const totalCost = t.totalFee + b.total + otherFees + marginInterest;
  const navChange = s.navStart ? s.nav - s.navStart.total : null;
  const spikes = useMemo(() => rateSpikes([s]), [s]);

  return <div className="space-y-4">
    {/* Snapshot */}
    <div className={BOX}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={H}>{s.kind === 'monthly' ? 'Monthly' : 'Daily'} statement · {s.periodLabel} · {s.accountName}</p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums text-textMain">{f.money(s.nav)}</p>
          <p className="mt-0.5 text-xs text-secondary">Net asset value on {longDate(s.endDate)}{navChange !== null && <> · <span className={`font-bold ${navChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-300'}`}>{f.signed(navChange)} ({pct(navChange / (s.navStart!.total || 1))})</span> since {shortDate(s.startDate)}</>}</p>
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

    {/* Costs */}
    <div className={BOX}>
      <p className={H}>What this statement cost you</p>
      <div className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-2">
        <div><p className="text-2xl font-extrabold tabular-nums text-textMain">{f.money(totalCost)}</p><p className="text-xs text-secondary">{s.nav ? `${pct(totalCost / s.nav, 2)} of net asset value` : ''}</p></div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
          {[['Trading fees', t.totalFee], ['Stock borrowing', b.total], ['Other fees (ADR, GST)', otherFees], ['Margin interest', marginInterest]].map(([label, value]) => <div key={label as string}><dt className="text-secondary">{label}</dt><dd className="font-bold tabular-nums text-textMain">{f.money(value as number)}</dd></div>)}
        </dl>
      </div>
      <ul className="mt-3 space-y-1 text-xs text-secondary">
        {t.orders > 0 && <li>• {t.orders} order{t.orders === 1 ? '' : 's'} ({t.transactions} fills) traded {f.money(t.traded)}; fees averaged <b className="text-textMain">{f.money(t.perOrder)}</b> an order, {pct(t.feeRate, 2)} of the amount traded{t.byFee[0] ? `. ${FEE_LABELS[t.byFee[0].key]} are ${pct(t.byFee[0].amount / (t.totalFee || 1), 0)} of fees` : ''}.</li>}
        {b.bySymbol[0] && <li>• Borrowing to short cost {f.money(b.total)} over {new Set(s.borrowing.map(d => d.date)).size} days; {b.bySymbol[0].symbol} was the largest at {f.money(b.bySymbol[0].fee)} ({b.bySymbol[0].avgRate.toFixed(2)}% a year on average).</li>}
        {spikes[0] && <li className="text-amber-600 dark:text-amber-400">• {spikes[0].symbol} was hard to borrow on {shortDate(spikes[0].date)}: {spikes[0].rate.toFixed(2)}% a year, {f.money(spikes[0].base)} that day{spikes.length > 1 ? ` (${spikes.length} expensive days in all)` : ''}.</li>}
        {insight.interestCharged.filter(e => /borrowing/i.test(e.type)).map(e => <li key={`${e.date}${e.amount}`}>• {f.money(-e.base)} of borrowing interest was taken from cash on {shortDate(e.date || s.endDate)}{e.comment ? ` (“${e.comment}”)` : ''}: that pays for an earlier month's borrowing, so it is not counted again above.</li>)}
        {insight.missingRates.length > 0 && <li className="text-amber-600 dark:text-amber-400">• No exchange rate printed for {insight.missingRates.join(', ')}, so those amounts count as zero.</li>}
      </ul>
    </div>

    <div className="grid gap-4 lg:grid-cols-2">
      <TradingFees statement={s} dark={dark} />
      <Borrowing statement={s} dark={dark} />
    </div>

    <CashChanges statement={s} dark={dark} />

    {all.length > 0 && <AcrossStatements statements={all} base={s.baseCurrency} dark={dark} />}

    <Details statement={s} />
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
          <thead className="text-secondary"><tr><th className="py-1.5 pr-2 font-semibold">As printed</th>{s.feeLines.map((line, i) => <th key={i} className="py-1.5 pr-2 text-right font-semibold">{line.side} · {line.currency}</th>)}</tr></thead>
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

const AcrossStatements: React.FC<{ statements: BrokerStatement[]; base: string; dark: boolean }> = ({ statements, base, dark }) => {
  const f = moneyFormatters(base);
  const months = useMemo(() => monthlyCosts(statements), [statements]);
  const nav = useMemo(() => navHistory(statements), [statements]);
  const [hidden, toggle] = useHiddenSeries();
  const chrome = chartChrome(dark);
  const parts = [{ key: 'tradingFees', label: 'Trading fees' }, { key: 'borrowFees', label: 'Stock borrowing' }, { key: 'otherFees', label: 'Other fees' }, { key: 'marginInterest', label: 'Margin interest' }]
    .filter(p => months.some(m => (m as unknown as Record<string, number>)[p.key] > 0)).map((p, i) => ({ ...p, color: slotColor(i, dark) }));
  const navSeries: ChartSeries[] = [{ key: 'nav', label: 'Net asset value', color: slotColor(0, dark) }, { key: 'portfolio', label: 'Portfolio', color: slotColor(1, dark) }, { key: 'cash', label: 'Cash', color: slotColor(2, dark) }];
  return <div className="grid gap-4 lg:grid-cols-2">
    <div className={BOX}>
      <p className={H}>Costs by month</p>
      <p className="mt-0.5 text-xs text-secondary">From every statement you uploaded for this account; trades and borrowing days in both a daily and a monthly statement count once.</p>
      {months.length ? <>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">{parts.map(p => <span key={p.key} className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={p.color} />{p.label}</span>)}</div>
        <div className="mt-2 h-52"><ResponsiveContainer width="100%" height="100%">
          <BarChart data={months} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
            <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
            <XAxis dataKey="month" tickFormatter={monthName} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} />
            <YAxis width={76} tickFormatter={f.axis} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} />
            <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} content={({ active, payload, label }) => active && payload?.length ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
              <p className="mb-1 font-semibold text-secondary">{monthName(String(label))}</p>
              {payload.map(item => <p key={String(item.dataKey)} className="flex justify-between gap-4"><span className="flex items-center gap-2 text-textMain"><Swatch color={String(item.color)} />{item.name}</span><b className="tabular-nums text-textMain">{f.money(Number(item.value))}</b></p>)}
            </div> : null} />
            {parts.map((p, i) => <Bar key={p.key} dataKey={p.key} name={p.label} stackId="cost" fill={p.color} stroke="var(--color-surface, #fff)" strokeWidth={1} radius={i === parts.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer></div>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[420px] text-left text-xs">
          <thead className="text-secondary"><tr>{['Month', 'Trading fees', 'Orders', 'Borrowing', 'Other', 'Total', 'Borrowing paid'].map(h => <th key={h} className="py-1.5 pr-2 font-semibold last:text-right">{h}</th>)}</tr></thead>
          <tbody className="tabular-nums text-textMain">{[...months].reverse().map(m => <tr key={m.month} className="border-t border-border">
            <td className="py-1.5 pr-2">{monthName(m.month)}{!m.complete && <span className="ml-1 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300" title="Only daily statements for this month: days without one are missing">partial</span>}</td><td className="py-1.5 pr-2">{f.money(m.tradingFees)}</td><td className="py-1.5 pr-2">{m.orders}</td><td className="py-1.5 pr-2">{f.money(m.borrowFees)}</td><td className="py-1.5 pr-2">{f.money(m.otherFees + m.marginInterest)}</td><td className="py-1.5 pr-2 font-bold">{f.money(m.total)}</td><td className="py-1.5 text-right text-secondary">{m.borrowPaid ? f.money(m.borrowPaid) : '—'}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="mt-2 text-[11px] text-secondary">“Partial” months have only daily statements; upload the monthly statement for the full figures. “Borrowing paid” is moomoo taking the previous month's borrowing interest from cash; it is a payment, not a new cost.</p>
      </> : <p className="mt-2 text-xs text-secondary">No dated trades or borrowing yet.</p>}
    </div>
    <div className={BOX}>
      <p className={H}>Net asset value over time</p>
      {nav.length > 1 ? <>
        <div className="mt-3"><SeriesChips series={navSeries} latest={nav.at(-1) as unknown as Record<string, number>} hidden={hidden} onToggle={toggle} format={f.money} /></div>
        <div className="mt-2 h-64"><SeriesChart id="nav" data={nav} xKey="date" series={navSeries} hidden={hidden} dark={dark} format={f.money} axisFormat={f.axis} tickFormat={shortDate} labelFormat={longDate} zeroLine={nav.some(p => p.cash < 0 || p.portfolio < 0)} /></div>
        <p className="mt-1 text-[11px] text-secondary">One point per statement end date ({nav.length} so far). Upload daily statements for a day-by-day line.</p>
      </> : <p className="mt-2 text-xs text-secondary">Upload a second statement for this account to see the trend.</p>}
    </div>
  </div>;
};

const Details: React.FC<{ statement: BrokerStatement }> = ({ statement: s }) => {
  const f = moneyFormatters(s.baseCurrency);
  const spikes = rateSpikes([s]);
  return <div className="grid gap-4 lg:grid-cols-2">
    <details className={BOX}>
      <summary className="cursor-pointer select-none text-sm font-bold text-textMain">Trades ({s.trades.length})</summary>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[460px] text-left text-xs">
        <thead className="text-secondary"><tr>{['Date', 'Symbol', 'Side', 'Qty', 'Price', 'Amount', 'Fee'].map(h => <th key={h} className="py-1.5 pr-2 font-semibold">{h}</th>)}</tr></thead>
        <tbody className="tabular-nums text-textMain">{s.trades.map((t, i) => <tr key={i} className="border-t border-border"><td className="whitespace-nowrap py-1 pr-2">{t.date ? shortDate(t.date) : ''}</td><td className="py-1 pr-2 font-semibold" title={t.name}>{t.symbol}</td><td className="whitespace-nowrap py-1 pr-2">{t.side}{t.effect ? ` to ${t.effect.toLowerCase()}` : ''}</td><td className="py-1 pr-2">{t.quantity}</td><td className="py-1 pr-2">{t.price}</td><td className="py-1 pr-2">{t.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} {t.currency}</td><td className="py-1">{t.fee?.toFixed(2) ?? '—'}</td></tr>)}</tbody>
      </table></div>
    </details>
    <details className={BOX}>
      <summary className="cursor-pointer select-none text-sm font-bold text-textMain">Ending positions ({s.positions.length})</summary>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[420px] text-left text-xs">
        <thead className="text-secondary"><tr>{['Symbol', 'Qty', 'Close', 'Market value', `In ${s.baseCurrency}`].map(h => <th key={h} className="py-1.5 pr-2 font-semibold">{h}</th>)}</tr></thead>
        <tbody className="tabular-nums text-textMain">{s.positions.map(p => <tr key={p.symbol + p.exchange} className="border-t border-border"><td className="py-1 pr-2 font-semibold" title={p.name}>{p.symbol}</td><td className="py-1 pr-2">{p.quantity}</td><td className="py-1 pr-2">{p.close}</td><td className="py-1 pr-2">{p.marketValue.toLocaleString(undefined, { minimumFractionDigits: 2 })} {p.currency}</td><td className="py-1">{f.money(p.baseValue)}</td></tr>)}</tbody>
      </table></div>
    </details>
    {s.borrowing.length > 0 && <details className={`${BOX} lg:col-span-2`}>
      <summary className="cursor-pointer select-none text-sm font-bold text-textMain">Securities borrowing, day by day ({s.borrowing.length}){spikes.length > 0 && <span className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400"><AlertTriangle size={12} />{spikes.length} expensive day{spikes.length === 1 ? '' : 's'}</span>}</summary>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs">
        <thead className="text-secondary"><tr>{['Date', 'Symbol', 'Qty', 'Price', 'Amount', 'Rate', 'Fee', 'Month to date'].map(h => <th key={h} className="py-1.5 pr-2 font-semibold">{h}</th>)}</tr></thead>
        <tbody className="tabular-nums text-textMain">{[...s.borrowing].sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol)).map((d, i) => { const spike = spikes.some(x => x.date === d.date && x.symbol === d.symbol); return <tr key={i} className={`border-t border-border ${spike ? 'bg-amber-500/10' : ''}`}><td className="whitespace-nowrap py-1 pr-2">{shortDate(d.date)}</td><td className="py-1 pr-2 font-semibold" title={d.name}>{d.symbol}</td><td className="py-1 pr-2">{d.quantity}</td><td className="py-1 pr-2">{d.price}</td><td className="py-1 pr-2">{d.amount.toLocaleString()}</td><td className="py-1 pr-2">{d.rate}%{spike && <AlertTriangle size={11} className="ml-1 inline text-amber-500" aria-label="Expensive to borrow" />}</td><td className="py-1 pr-2">{d.fee.toFixed(2)}</td><td className="py-1">{d.monthToDate.toFixed(2)} {d.currency}</td></tr>; })}</tbody>
      </table></div>
    </details>}
  </div>;
};
