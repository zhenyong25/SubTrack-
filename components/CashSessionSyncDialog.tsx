import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import type { PokerCashSession } from '../types';
import { analyzeHands } from '../services/pokerHandAnalysis';
import { handSessionRecords, planSessionSync, type HandSessionRecord } from '../services/pokerCashAnalysis';
import { usePokerHands } from './usePokerHands';

// Builds cash sessions from the imported hand histories: one per table session, with the
// result from the hands. Sessions logged by hand on the same days can be replaced, so the
// same play isn't counted twice.

const usd = (value: number) => `${value > 0 ? '+' : value < 0 ? '-' : ''}$${Math.abs(value).toFixed(2)}`;
const profit = (s: { buyInUsd: number; cashOutUsd: number }) => Number(s.cashOutUsd || 0) - Number(s.buyInUsd || 0);
const day = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const CashSessionSyncDialog: React.FC<{
  sessions: PokerCashSession[];
  onSync: (incoming: PokerCashSession[], removeIds: string[]) => void | Promise<void>;
  onClose: () => void;
}> = ({ sessions, onSync, onClose }) => {
  const { loading, parsed } = usePokerHands('cash');
  const [records, setRecords] = useState<HandSessionRecord[] | null>(null);
  const [replaceManual, setReplaceManual] = useState(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (loading) return;
    const timer = window.setTimeout(() => setRecords(handSessionRecords(analyzeHands(parsed, 'cash').facts)), 0);
    return () => window.clearTimeout(timer);
  }, [loading, parsed]);
  const plan = useMemo(() => (records ? planSessionSync(records, sessions) : null), [records, sessions]);
  const handTotal = (records || []).reduce((sum, r) => sum + profit(r), 0);
  const manualTotal = (plan?.manualSameDay || []).reduce((sum, s) => sum + profit(s), 0);
  const removeIds = plan ? [...plan.stale.map(s => s.id), ...(replaceManual ? plan.manualSameDay.map(s => s.id) : [])] : [];
  const changes = plan ? plan.add.length + plan.update.length + removeIds.length : 0;

  const apply = async () => {
    if (!plan) return;
    setSaving(true);
    try { await onSync([...plan.add, ...plan.update] as PokerCashSession[], removeIds); onClose(); }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-2 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label="Sessions from hands" className="my-4 w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl" onClick={event => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border bg-background p-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-textMain">Sessions from your hands</h3>
            <p className="mt-0.5 text-xs text-secondary">One session per table, with the result from the hand histories.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-secondary hover:text-textMain"><X size={18} /></button>
        </div>
        <div className="space-y-3 p-4 text-sm">
          {loading || !plan || !records ? (
            <p className="flex items-center gap-2 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />Reading your hands…</p>
          ) : records.length === 0 ? (
            <p className="text-xs text-secondary">No cash hand histories imported yet. Import them under Cash games → Analysis or Hands first.</p>
          ) : (
            <>
              <p className="text-textMain">
                <span className="font-bold">{records.length}</span> session{records.length === 1 ? '' : 's'} in your hands, <span className={`font-bold ${handTotal >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>{usd(handTotal)}</span> after rake.
              </p>
              <ul className="space-y-1 text-xs text-secondary">
                <li>{plan.add.length} new · {plan.update.length} updated · {plan.unchanged} already up to date</li>
                {plan.stale.length > 0 && <li>{plan.stale.length} built earlier from hands you've since deleted: removed</li>}
                <li>The result of each session is exact; the buy-in is your stack at the first hand, as top-ups aren't in the files.</li>
              </ul>
              {plan.manualSameDay.length > 0 && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                  <label className="flex items-start gap-2 text-xs text-textMain">
                    <input type="checkbox" className="mt-0.5" checked={replaceManual} onChange={event => setReplaceManual(event.target.checked)} />
                    <span>
                      <span className="font-bold">Replace {plan.manualSameDay.length} session{plan.manualSameDay.length === 1 ? '' : 's'} you logged by hand on the same days</span> ({usd(manualTotal)}), so the same play isn't counted twice. Untick to keep them, for example if they were live games.
                    </span>
                  </label>
                  <ul className="mt-2 max-h-32 space-y-0.5 overflow-y-auto pl-6 text-[11px] text-secondary">
                    {plan.manualSameDay.map(s => <li key={s.id}>{day(s.sessionDate)} · {[s.game, s.venue].filter(Boolean).join(' · ') || 'Cash session'} · {usd(profit(s))}</li>)}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-border bg-background p-4">
          <button type="button" onClick={onClose} className="rounded-xl px-3 py-2 text-xs font-bold text-secondary hover:text-textMain">Cancel</button>
          <button type="button" disabled={!plan || changes === 0 || saving} onClick={() => void apply()} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90 disabled:opacity-50">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{changes === 0 && plan ? 'Up to date' : 'Update sessions'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default CashSessionSyncDialog;
