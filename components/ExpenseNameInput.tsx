import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Expense } from '../types';
import { suggestExpenses } from '../services/expenseSuggestions';
import { getExpenseCategoryColor } from '../services/storageService';

interface Props {
  id: string;
  value: string;
  expenses: Expense[];
  className: string;
  onChange: (value: string) => void;
  onPick: (expense: Expense) => void;
}

// Expense name field that offers matching past expenses while typing.
export default function ExpenseNameInput({ id, value, expenses, className, onChange, onPick }: Props) {
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const suggestions = useMemo(() => (open ? suggestExpenses(value, expenses) : []), [open, value, expenses]);
  const visible = suggestions.length > 0;

  useEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const close = () => { setOpen(false); setActive(-1); };
  const pick = (expense: Expense) => { close(); onPick(expense); };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (!visible) {
      if (event.key === 'ArrowDown') setOpen(true);
      return;
    }
    if (event.key === 'ArrowDown') setActive(index => (index + 1) % suggestions.length);
    else if (event.key === 'ArrowUp') setActive(index => (index <= 0 ? suggestions.length - 1 : index - 1));
    else if (event.key === 'Enter' && active >= 0) pick(suggestions[active].expense);
    else if (event.key === 'Escape') close();
    else return;
    event.preventDefault();
  };

  return (
    <div className="relative">
      <input
        id={id}
        required
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={listId}
        aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={value}
        onChange={event => { onChange(event.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={handleKeyDown}
        onBlur={close}
        placeholder="e.g. Lunch, groceries, Netflix"
        className={className}
      />
      {visible && (
        <div ref={list} id={listId} role="listbox" aria-label="Past expenses" className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-xl">
          {suggestions.map(({ expense, count }, index) => (
            <div
              key={expense.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={event => event.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => pick(expense)}
              className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-textMain ${index === active ? 'bg-primary/10' : ''}`}
            >
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: getExpenseCategoryColor(expense.category) }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold leading-tight">{expense.name}</span>
                <span className="mt-1 block truncate text-xs leading-tight text-secondary">{expense.category}{count > 1 && ` · ${count} times`}</span>
              </span>
              <span className="shrink-0 text-xs tabular-nums text-secondary">{expense.amount.toFixed(2)} {expense.currency}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
