import React from 'react';
import { X } from 'lucide-react';
import { formatAmount } from '../services/formatting';
import type { getYearlyExpenseData } from '../services/storageService';
import SubscriptionLogo from './SubscriptionLogo';

type Month = ReturnType<typeof getYearlyExpenseData>[number];
const TOOLTIP_ROWS = 8;

const Row: React.FC<{ entry: Month['entries'][number] }> = ({ entry }) => (
  <li className="flex items-center gap-2.5 py-1">
    <span className="h-6 w-6 shrink-0 overflow-hidden rounded-md border border-border bg-white"><SubscriptionLogo name={entry.name} serviceId={entry.serviceId} logoUrl={entry.logoUrl} /></span>
    <span className="min-w-0 flex-1 truncate text-xs text-textMain">{entry.name}</span>
    <span className="shrink-0 text-xs font-semibold tabular-nums text-textMain">{formatAmount(entry.amount)}</span>
  </li>
);

// What's in the hovered month's bar: its total, then its biggest subscriptions.
export const MonthTooltip: React.FC<{ active?: boolean; payload?: Array<{ payload?: Month }>; year: number; currency: string; openMonth?: string }> = ({ active, payload, year, currency, openMonth }) => {
  const month = payload?.[0]?.payload;
  // The open month is already listed in full under the chart, where this would cover it.
  if (!active || !month || month.name === openMonth) return null;
  const rest = month.entries.slice(TOOLTIP_ROWS);
  return (
    <div className="w-60 rounded-xl border border-border bg-surface p-3 shadow-xl">
      <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2">
        <span className="text-xs font-semibold text-secondary">{month.name} {year}</span>
        <span className="text-sm font-bold tabular-nums text-primary">{formatAmount(month.total)} {currency}</span>
      </div>
      {month.entries.length === 0
        ? <p className="pt-2 text-xs text-secondary">No subscription payments</p>
        : <ul className="pt-1.5">{month.entries.slice(0, TOOLTIP_ROWS).map(entry => <Row key={entry.id} entry={entry} />)}</ul>}
      {rest.length > 0 && (
        <div className="mt-1 border-t border-border pt-2 text-xs text-secondary">
          <p className="flex justify-between gap-3"><span>{rest.length} more</span><span className="font-semibold tabular-nums">{formatAmount(rest.reduce((sum, entry) => sum + entry.amount, 0))}</span></p>
          <p className="mt-0.5">Select the bar to see all</p>
        </div>
      )}
    </div>
  );
};

// Every subscription in the clicked month, under the chart.
export const MonthBreakdown: React.FC<{ month: Month; year: number; currency: string; onClose: () => void }> = ({ month, year, currency, onClose }) => (
  <section aria-label={`${month.name} ${year} subscriptions`} className="mt-4 border-t border-border pt-4">
    <div className="mb-2 flex items-center gap-3">
      <h4 className="text-sm font-bold text-textMain">{month.name} {year}</h4>
      <span className="text-xs text-secondary">{month.entries.length} subscription{month.entries.length === 1 ? '' : 's'}</span>
      <span className="ml-auto text-sm font-bold tabular-nums text-primary">{formatAmount(month.total)} {currency}</span>
      <button type="button" onClick={onClose} aria-label="Close breakdown" className="rounded-lg p-1.5 text-secondary hover:bg-background hover:text-textMain"><X size={16} /></button>
    </div>
    {month.entries.length === 0
      ? <p className="text-xs text-secondary">No subscription payments this month.</p>
      : <ul className="grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">{month.entries.map(entry => <Row key={entry.id} entry={entry} />)}</ul>}
  </section>
);
