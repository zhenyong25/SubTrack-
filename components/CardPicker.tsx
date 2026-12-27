import React, { useEffect, useId, useRef, useState } from 'react';
import { Banknote, Check, ChevronDown, CreditCard } from 'lucide-react';
import { PaymentCard } from '../types';
import { findBank } from '../services/bankLogoService';
import BankLogo from './BankLogo';
import CardLogo from './CardLogo';

interface Props {
  id: string;
  labelId: string;
  cards: PaymentCard[];
  value: string;
  onChange: (cardId: string) => void;
  cashOption?: boolean;
}

const KIND_LABEL: Record<PaymentCard['kind'], string> = { Credit: 'Credit', Debit: 'Debit', MultiCurrency: 'Multi-currency' };

const CardOption: React.FC<{ card?: PaymentCard; cashOption?: boolean }> = ({ card, cashOption }) => {
  if (!card && cashOption) return <>
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
      <Banknote size={20} aria-hidden="true" />
    </span>
    <span className="flex-1 text-sm font-semibold">Cash or other</span>
  </>;
  const icon = (
    <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${card ? 'bg-primary/10 text-primary' : 'border border-dashed border-border text-secondary'}`}>
      <CreditCard size={16} />
    </span>
  );
  if (!card) return <>{icon}<span className="min-w-0 flex-1 truncate text-sm">No card linked</span></>;

  const bank = findBank(card.name);
  return (
    <>
      <BankLogo bank={bank} className="h-8 w-8" fallback={icon} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold leading-tight">{card.name}</span>
        <span className="mt-1 block truncate text-xs leading-tight text-secondary">
          {KIND_LABEL[card.kind] ?? card.kind}
          {card.last4Digits && <span className="tabular-nums"> · •••• {card.last4Digits}</span>}
        </span>
      </span>
      {card.type && card.type !== 'Other' && (
        <span role="img" aria-label={card.type} className="flex h-7 min-w-11 shrink-0 items-center justify-center rounded-md border border-border bg-white px-1.5 [color-scheme:light] [&>*]:mr-0 [&>span.text-textMain]:text-slate-900">
          <CardLogo type={card.type} name={card.name} />
        </span>
      )}
    </>
  );
};

// A card dropdown with bank and network logos, which a native <select> can't show.
export default function CardPicker({ id, labelId, cards, value, onChange, cashOption }: Props) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const options: Array<PaymentCard | undefined> = [undefined, ...cards];
  const selectedIndex = Math.max(0, options.findIndex(card => card?.id === value));

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const show = () => { setActive(selectedIndex); setOpen(true); };
  const select = (index: number) => { onChange(options[index]?.id ?? ''); setOpen(false); };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show(); }
      return;
    }
    const last = options.length - 1;
    if (event.key === 'ArrowDown') setActive(index => Math.min(last, index + 1));
    else if (event.key === 'ArrowUp') setActive(index => Math.max(0, index - 1));
    else if (event.key === 'Home') setActive(0);
    else if (event.key === 'End') setActive(last);
    else if (event.key === 'Enter' || event.key === ' ') select(active);
    else if (event.key === 'Escape') setOpen(false);
    else return;
    event.preventDefault();
  };

  return (
    <div ref={root} className="relative" onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
    }}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={`${labelId} ${id}`}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={handleKeyDown}
        className="flex h-16 w-full min-w-0 items-center gap-2.5 rounded-xl border border-border bg-surface px-3 text-left text-textMain outline-none transition-colors hover:border-primary/50 focus:border-primary focus:ring-2 focus:ring-primary/20"
      >
        <CardOption card={options[selectedIndex]} cashOption={cashOption} />
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-secondary transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div ref={list} id={listId} role="listbox" aria-labelledby={labelId} className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-xl">
          {options.map((card, index) => (
            <div
              key={card?.id ?? 'none'}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === selectedIndex}
              onMouseDown={event => event.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => select(index)}
              className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2.5 text-textMain ${index === active ? 'bg-primary/10' : ''}`}
            >
              <CardOption card={card} cashOption={cashOption} />
              <Check size={16} aria-hidden="true" className={`shrink-0 text-primary ${index === selectedIndex ? '' : 'invisible'}`} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
