import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, CreditCard, Landmark, Link2, Search } from 'lucide-react';
import type { CashAccount, FinancialAccount, PaymentCard } from '../types';

// Pieces shared by the Accounts table, cards and form.
export const cardLabel = (card: PaymentCard) => `${card.name}${card.last4Digits ? ` ••${card.last4Digits}` : ''}`;
export const tagClass = 'inline-flex max-w-full items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary';
const REVEAL_MS = 30_000;

/** Off by default, and turns itself off after 30 seconds or when the page is hidden. */
export function useReveal() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const hide = () => setShown(false);
    const onVisibility = () => { if (document.hidden) hide(); };
    const timer = setTimeout(hide, REVEAL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [shown]);
  return [shown, () => setShown(value => !value)] as const;
}

type TagPatch = Partial<Pick<FinancialAccount, 'cardIds' | 'cashAccountIds' | 'linkedAccountIds'>>;
const SEARCH_FROM = 8;

/** A searchable checklist of everything an account can be tagged to. It scrolls inside its parent's height. */
export function AccountTagPicker({ item, cards, cashAccounts, accounts, disabled, onChange }: { item: FinancialAccount; cards: PaymentCard[]; cashAccounts: CashAccount[]; accounts: FinancialAccount[]; disabled: boolean; onChange: (patch: TagPatch) => void }) {
  const [query, setQuery] = useState('');
  // Links made from the other account are managed there.
  const linkedFrom = accounts.filter(other => other.id !== item.id && other.linkedAccountIds.includes(item.id) && !item.linkedAccountIds.includes(other.id));
  const groups = [
    { title: 'Cards', Icon: CreditCard, selected: item.cardIds, options: cards.map(card => ({ id: card.id, label: cardLabel(card) })), save: (cardIds: string[]) => onChange({ cardIds }) },
    { title: 'Net worth accounts', Icon: Landmark, selected: item.cashAccountIds, options: cashAccounts.filter(account => !account.isArchived || item.cashAccountIds.includes(account.id)).map(account => ({ id: account.id, label: account.name })), save: (cashAccountIds: string[]) => onChange({ cashAccountIds }) },
    { title: 'Other accounts', Icon: Link2, selected: item.linkedAccountIds, options: accounts.filter(other => other.id !== item.id && !linkedFrom.includes(other)).map(other => ({ id: other.id, label: other.name })), save: (linkedAccountIds: string[]) => onChange({ linkedAccountIds }) },
  ];
  const total = groups.reduce((sum, group) => sum + group.options.length, 0);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = groups.map(group => ({ ...group, options: group.options.filter(option => words.every(word => option.label.toLowerCase().includes(word))) })).filter(group => group.options.length);
  return <div className="flex min-h-0 flex-1 flex-col">
    {total >= SEARCH_FROM && <label className="relative block shrink-0 border-b border-border">
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary" />
      <input aria-label="Search tags" autoComplete="off" value={query} disabled={disabled} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} placeholder="Search cards and accounts" className="w-full bg-transparent py-2.5 pl-9 pr-3 text-sm text-textMain outline-none placeholder:text-secondary" />
    </label>}
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
      {shown.map(({ title, Icon, selected, options, save }) => <div key={title} role="group" aria-label={title} className="pb-1.5 last:pb-0">
        <p className="px-2 py-1 text-[11px] font-semibold text-secondary">{title}</p>
        {options.map(option => {
          const on = selected.includes(option.id);
          return <button key={option.id} type="button" disabled={disabled} aria-pressed={on} onClick={() => save(on ? selected.filter(id => id !== option.id) : [...selected, option.id])}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${on ? 'font-semibold text-primary' : 'text-textMain'}`}>
            <Icon size={14} className={`shrink-0 ${on ? '' : 'text-secondary'}`} /><span className="min-w-0 flex-1 truncate">{option.label}</span>{on && <Check size={15} className="shrink-0" />}
          </button>;
        })}
      </div>)}
      {!shown.length && <p className="px-2 py-3 text-xs text-secondary">{total ? 'No matches.' : 'Add a card or another account first, then tag it here.'}</p>}
    </div>
    {linkedFrom.length > 0 && <p className="shrink-0 border-t border-border px-3 py-2 text-[11px] text-secondary">Already tagged from: {linkedFrom.map(other => other.name).join(', ')}. Edit that account to remove the tag.</p>}
  </div>;
}

/** A small panel attached to a button, drawn above the page so the table can't clip it. */
export function Popover({ anchor, label, onClose, children }: { anchor: React.RefObject<HTMLElement>; label: string; onClose: () => void; children?: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = onClose;
  const [style, setStyle] = useState<React.CSSProperties>({ top: 0, left: 0, opacity: 0 });
  useLayoutEffect(() => {
    const place = () => {
      if (!anchor.current) return;
      const rect = anchor.current.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 16);
      const below = window.innerHeight - rect.bottom - 12; const above = rect.top - 12;
      const under = below >= 300 || below >= above;
      setStyle({
        width, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), maxHeight: Math.max(160, Math.min(380, under ? below : above)),
        ...(under ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }),
      });
    };
    place();
    // Focus after placing it, so the browser doesn't scroll the page to find the panel.
    (panel.current?.querySelector<HTMLElement>('input, button') || panel.current)?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { const target = event.target as Node; if (!panel.current?.contains(target) && !anchor.current?.contains(target)) close.current(); };
    const resized = new ResizeObserver(place); // the cell grows as tags are added
    if (anchor.current) resized.observe(anchor.current);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { resized.disconnect(); document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchor]);
  return createPortal(<div ref={panel} role="dialog" aria-label={label} tabIndex={-1} style={style}
    onKeyDown={event => { if (event.key !== 'Escape') return; event.preventDefault(); event.stopPropagation(); onClose(); anchor.current?.focus(); }}
    onBlur={event => { const next = event.relatedTarget as Node | null; if (next && !event.currentTarget.contains(next) && !anchor.current?.contains(next)) onClose(); }}
    className="fixed z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-surface text-textMain shadow-2xl outline-none">{children}</div>, document.body);
}
