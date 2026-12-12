import React, { useMemo, useState } from 'react';
import { FileText, Link2, Loader2, Upload, X } from 'lucide-react';
import type { PokerMttTournament } from '../types';
import { fetchUsdRate, type FxRate } from '../services/fxService';
import { linkSummary, planGgImport, readZipTexts, summaryToTournament, type GgImportPlan } from '../services/ggTournamentImport';

// Import GGPoker tournament summaries (.txt, or the .zip PokerCraft downloads) as tournaments.
// Already-imported tournaments (same GG number) are skipped, so importing a month twice is safe;
// ones logged by hand are linked (GG details added to the entry) instead of added again.

const usd = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function readFiles(list: FileList | File[]) {
  const texts: { name: string; text: string }[] = [];
  for (const file of Array.from(list)) {
    if (/\.zip$/i.test(file.name)) texts.push(...await readZipTexts(await file.arrayBuffer()));
    else texts.push({ name: file.name, text: await file.text() });
  }
  return texts;
}

const PokerImportDialog: React.FC<{ existing: PokerMttTournament[]; onImport: (tournaments: PokerMttTournament[]) => void; onClose: () => void }> = ({ existing, onImport, onClose }) => {
  const [plan, setPlan] = useState<GgImportPlan | null>(null);
  const [rates, setRates] = useState<Record<string, FxRate>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);

  const load = async (files: FileList | File[]) => {
    if (!files.length) return;
    setBusy(true); setError('');
    try {
      const texts = await readFiles(files);
      // First pass finds the currencies; the second has their rates, so buy-ins compare in USD.
      const currencies = planGgImport(texts, existing).currencies;
      const fetched = Object.fromEntries(await Promise.all(currencies.map(async c => [c, await fetchUsdRate(c)] as const)));
      setRates(fetched);
      setPlan(planGgImport(texts, existing, Object.fromEntries(Object.entries(fetched).map(([c, r]) => [c, r.rate]))));
    } catch (failure) {
      setError(failure instanceof Error ? `Couldn't read those files: ${failure.message}` : 'Couldn\'t read those files.');
    } finally { setBusy(false); }
  };

  const rateOf = (currency: string) => (currency === 'USD' ? 1 : rates[currency]?.rate || 1);
  // Memoised so ids stay put between renders (they're the list keys and the saved ids).
  const preview = useMemo(() => (plan ? plan.fresh.map(summary => summaryToTournament(summary, rateOf(summary.currency))) : []), [plan, rates]);
  const linked = useMemo(() => (plan ? plan.matched.map(match => linkSummary(match.existing, match.summary, rateOf(match.summary.currency))) : []), [plan, rates]);
  const differing = plan ? plan.matched.filter(match => match.amountsDiffer) : [];
  const buyIns = preview.reduce((sum, t) => sum + t.buyInUsd, 0);
  const winnings = preview.reduce((sum, t) => sum + t.cashoutUsd + t.bountyUsd, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-2 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label="Import GG tournament summaries" className="my-4 w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl animate-scale-in" onClick={event => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border bg-background p-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-textMain">Import GG tournament summaries</h3>
            <p className="text-[11px] text-secondary">PokerCraft → Tournaments → download summaries (.txt files or the .zip)</p>
          </div>
          <button type="button" onClick={onClose} className="-mr-1 p-1 text-secondary hover:text-textMain" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="space-y-3 p-4">
          <label
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => { event.preventDefault(); setDragging(false); void load(event.dataTransfer.files); }}
            className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors ${dragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'}`}
          >
            {busy ? <Loader2 size={22} className="animate-spin text-primary" /> : <Upload size={22} className="text-primary" />}
            <span className="text-sm font-bold text-textMain">{busy ? 'Reading…' : 'Choose files or drop them here'}</span>
            <span className="text-[11px] text-secondary">Select every summary at once; ones you've already imported are skipped.</span>
            <input type="file" multiple accept=".txt,.zip,text/plain,application/zip" className="sr-only" onChange={event => { if (event.target.files) void load(event.target.files); event.target.value = ''; }} />
          </label>
          {error && <p role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>}
          {plan && (
            <div className="space-y-2 rounded-xl bg-background p-3 text-xs text-secondary">
              <p className="text-sm font-bold text-textMain">{plan.fresh.length} new tournament{plan.fresh.length === 1 ? '' : 's'}</p>
              {plan.fresh.length > 0 && <p>{preview.reduce((sum, t) => sum + t.entries, 0)} entries · {usd(buyIns)} in buy-ins · {usd(winnings)} won · <span className={winnings - buyIns >= 0 ? 'text-emerald-500' : 'text-red-500'}>{usd(winnings - buyIns)}</span></p>}
              {plan.matched.length > 0 && (
                <div className="rounded-lg border border-border bg-surface p-2">
                  <p className="flex items-center gap-1.5 font-bold text-textMain"><Link2 size={12} />{plan.matched.length} already logged by hand</p>
                  <p className="mt-0.5">Not added again: the GG details (finish, field size, start time) are added to your entries.{differing.length > 0 ? ` ${differing.length} differ from the summary in entries, buy-in or winnings; your figures are kept.` : ''}</p>
                  <ul className="mt-1.5 max-h-28 space-y-1 overflow-y-auto">
                    {plan.matched.map(match => (
                      <li key={match.summary.ggId} className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate" title={`${match.existing.tournamentName} ↔ ${match.summary.name}`}><span className="text-textMain">{match.existing.tournamentName}</span> ↔ {match.summary.name}</span>
                        <span className="shrink-0">{match.summary.date.slice(5)}</span>
                        {match.amountsDiffer && <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">differs</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {plan.duplicates.length > 0 && <p>{plan.duplicates.length} already imported, skipped.</p>}
              {plan.unreadable.length > 0 && <p title={plan.unreadable.join('\n')}>{plan.unreadable.length} file{plan.unreadable.length === 1 ? ' wasn\'t a' : 's weren\'t'} GG tournament summar{plan.unreadable.length === 1 ? 'y' : 'ies'}, skipped.</p>}
              {plan.currencies.map(currency => (
                <p key={currency}>{currency} events converted at 1 USD = {rateOf(currency).toFixed(4)} {currency} ({rates[currency]?.live ? 'live rate' : 'estimated rate'}).</p>
              ))}
              {preview.length > 0 && (
                <ul className="max-h-48 divide-y divide-border overflow-y-auto">
                  {preview.map(t => {
                    const result = t.cashoutUsd + t.bountyUsd - t.buyInUsd;
                    return (
                      <li key={t.id} className="flex items-center gap-2 py-1.5">
                        <FileText size={12} className="shrink-0" />
                        <span className="min-w-0 flex-1 truncate text-textMain">{t.tournamentName}</span>
                        <span className="shrink-0">{t.tournamentDate.slice(5)}{t.placement ? ` · #${t.placement}` : ''}</span>
                        <span className={`w-16 shrink-0 text-right font-bold tabular-nums ${result >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>{usd(result)}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-border py-3 text-sm font-bold text-secondary hover:text-textMain">Cancel</button>
            <button type="button" disabled={!preview.length && !linked.length} onClick={() => { onImport([...linked, ...preview]); onClose(); }} className="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-40">
              {[preview.length && `Import ${preview.length}`, linked.length && `link ${linked.length}`].filter(Boolean).join(' · ').replace(/^l/, 'L') || 'Import'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PokerImportDialog;
