import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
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

function TagPicker({ title, options, selected, disabled, onChange }: { title: string; options: Array<{ id: string; label: string }>; selected: string[]; disabled: boolean; onChange: (ids: string[]) => void }) {
  if (!options.length) return null;
  return <fieldset disabled={disabled}>
    <legend className="block text-xs font-semibold text-secondary">{title}</legend>
    <div className="mt-1.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
      {options.map(option => {
        const on = selected.includes(option.id);
        return <button key={option.id} type="button" aria-pressed={on} onClick={() => onChange(on ? selected.filter(id => id !== option.id) : [...selected, option.id])}
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${on ? 'border-primary bg-primary text-white' : 'border-border bg-background text-secondary hover:border-primary/50 hover:text-textMain'}`}>{on && <Check size={12} />}{option.label}</button>;
      })}
    </div>
  </fieldset>;
}

type TagPatch = Partial<Pick<FinancialAccount, 'cardIds' | 'cashAccountIds' | 'linkedAccountIds'>>;

export function AccountTagPickers({ item, cards, cashAccounts, accounts, disabled, onChange }: { item: FinancialAccount; cards: PaymentCard[]; cashAccounts: CashAccount[]; accounts: FinancialAccount[]; disabled: boolean; onChange: (patch: TagPatch) => void }) {
  // Links made from the other account are managed there.
  const linkedFrom = accounts.filter(other => other.id !== item.id && other.linkedAccountIds.includes(item.id) && !item.linkedAccountIds.includes(other.id));
  return <>
    <TagPicker title="Tag to cards" options={cards.map(card => ({ id: card.id, label: cardLabel(card) }))} selected={item.cardIds} disabled={disabled} onChange={cardIds => onChange({ cardIds })} />
    <TagPicker title="Tag to Net worth accounts" options={cashAccounts.filter(account => !account.isArchived || item.cashAccountIds.includes(account.id)).map(account => ({ id: account.id, label: account.name }))} selected={item.cashAccountIds} disabled={disabled} onChange={cashAccountIds => onChange({ cashAccountIds })} />
    <TagPicker title="Tag to other accounts" options={accounts.filter(other => other.id !== item.id && !linkedFrom.includes(other)).map(other => ({ id: other.id, label: other.name }))} selected={item.linkedAccountIds} disabled={disabled} onChange={linkedAccountIds => onChange({ linkedAccountIds })} />
    {linkedFrom.length > 0 && <p className="text-[11px] text-secondary">Already tagged from: {linkedFrom.map(other => other.name).join(', ')}. Edit that account to remove the tag.</p>}
  </>;
}
