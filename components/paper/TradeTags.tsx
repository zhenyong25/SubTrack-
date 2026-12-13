import React from 'react';
import { METHODS, type Method } from '../../services/paperTrading';

// What skill is this trade practising? Method + setup + a written reason, so the scorecard can
// tell you which of the things you learned actually work for you.
export interface Tags { method?: Method; setup?: string; note: string }
export const EMPTY_TAGS: Tags = { method: undefined, setup: undefined, note: '' };

const SELECT = 'mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-textMain';

export const TradeTags: React.FC<{ value: Tags; onChange: (tags: Tags) => void; lockMethod?: Method }> = ({ value, onChange, lockMethod }) => {
  const method = lockMethod ?? value.method;
  const setups = METHODS.find(m => m.id === method)?.setups ?? [];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-trade-tags>
      <label className="block text-xs text-secondary"><span className="font-semibold">Method</span>
        <select value={method ?? ''} disabled={!!lockMethod} onChange={e => onChange({ ...value, method: (e.target.value || undefined) as Method | undefined, setup: undefined })} className={SELECT}>
          <option value="">Choose…</option>
          {METHODS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select></label>
      <label className="block text-xs text-secondary"><span className="font-semibold">Setup</span>
        <select value={value.setup ?? ''} disabled={!method} onChange={e => onChange({ ...value, method, setup: e.target.value || undefined })} className={SELECT}>
          <option value="">{method ? 'Choose…' : 'Pick a method first'}</option>
          {setups.map(s => <option key={s} value={s}>{s}</option>)}
        </select></label>
      <label className="col-span-2 block text-xs text-secondary sm:col-span-1"><span className="font-semibold">Why this trade?</span>
        <input value={value.note} onChange={e => onChange({ ...value, note: e.target.value })} maxLength={200} placeholder="e.g. hammer at the 50-day" className="mt-1 w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-textMain" /></label>
    </div>
  );
};
