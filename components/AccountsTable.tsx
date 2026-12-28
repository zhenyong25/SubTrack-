import React, { useEffect, useRef, useState } from 'react';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Check, Copy, CreditCard, Eye, EyeOff, Landmark, Link2, Loader2, Maximize2, Plus, Trash2, X } from 'lucide-react';
import type { CashAccount, FinancialAccount, PaymentCard } from '../types';
import { ACCOUNT_CATEGORIES, maskValue, MAX_LOGIN_IDS, relatedAccounts } from '../services/financialAccountService';
import { AccountTagPicker, cardLabel, Popover, tagClass, useReveal } from './AccountParts';
import ReferralLogo from './ReferralLogo';
import { useCopyFeedback } from './ReferralsTab';

const cellInput = 'w-full min-w-0 rounded-md border border-primary bg-surface px-2 py-1.5 text-sm text-textMain outline-none ring-2 ring-primary/20';
const draftInput = 'w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 py-1.5 text-sm text-textMain outline-none placeholder:text-secondary hover:border-border focus:border-primary focus:bg-surface';
const smallButton = 'shrink-0 rounded-md p-1.5 text-secondary hover:bg-primary/10 hover:text-primary disabled:opacity-40';
const cell = 'border-b border-r border-border p-1 align-top last:border-r-0';

const CATEGORY_COLORS: Record<string, string> = {
  Bank: 'bg-blue-500/15 text-blue-700 dark:text-blue-300', Broker: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  Crypto: 'bg-amber-500/15 text-amber-700 dark:text-amber-300', 'E-wallet': 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  Government: 'bg-red-500/15 text-red-700 dark:text-red-300', Membership: 'bg-pink-500/15 text-pink-700 dark:text-pink-300',
};

function CategorySelect({ value, label, disabled, onChange }: { value: string; label: string; disabled?: boolean; onChange: (value: string) => void }) {
  return <select aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}
    className={`my-0.5 w-full cursor-pointer rounded-md border-0 px-2 py-1 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary ${CATEGORY_COLORS[value] || 'bg-slate-500/15 text-textMain'}`}>
    {[...new Set([...ACCOUNT_CATEGORIES, value])].map(name => <option key={name} className="bg-surface text-textMain">{name}</option>)}
  </select>;
}

/** Click to edit in place. Enter or leaving the cell saves; Escape cancels. */
function EditableCell({ value, display, label, maxLength, multiline = false, password = false, mono = false, disabled, placeholder = 'Empty', onSave }: {
  value: string; display?: string; label: string; maxLength: number; multiline?: boolean; password?: boolean; mono?: boolean; disabled?: boolean; placeholder?: string; onSave: (value: string) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false); const refocus = useRef(false);
  const editing = text !== null;
  useEffect(() => { if (!editing && refocus.current) { refocus.current = false; button.current?.focus(); } }, [editing]);
  if (!editing) return <button ref={button} type="button" disabled={disabled} aria-label={`Edit ${label}`} onClick={() => { cancelled.current = false; setText(value); }}
    className={`min-h-8 w-full min-w-0 cursor-text whitespace-pre-wrap break-words rounded-md px-2 py-1.5 text-left text-sm hover:bg-primary/5 ${mono ? 'break-all font-mono' : ''} ${value ? 'text-textMain' : 'text-secondary/70'}`}>{value ? display ?? value : placeholder}</button>;
  const props = {
    autoFocus: true, 'aria-label': label, value: text, maxLength, spellCheck: multiline, className: `${cellInput} ${mono ? 'font-mono' : ''}`,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(event.target.value),
    onBlur: () => { setText(null); if (!cancelled.current && text !== value) onSave(text); },
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) return;
      const save = event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey);
      if (!save && event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      cancelled.current = event.key === 'Escape'; refocus.current = true; event.currentTarget.blur();
    },
  };
  return multiline ? <textarea rows={3} {...props} /> : <input type={password ? 'password' : 'text'} autoComplete={password ? 'new-password' : 'off'} {...props} />;
}

/** A masked value with show and copy buttons, editable in place. */
function SecretCell({ value, masked, label, password = false, disabled, onSave }: { key?: React.Key; value: string; masked: string; label: string; password?: boolean; disabled?: boolean; onSave: (value: string) => void }) {
  const [shown, toggle] = useReveal();
  const { copied, copy } = useCopyFeedback();
  return <div className="flex items-start">
    <div className="min-w-0 flex-1"><EditableCell value={value} display={shown ? value : masked} label={label} maxLength={200} password={password && !shown} mono disabled={disabled} onSave={onSave} /></div>
    {value && <>
      {/* Keep focus in the cell, so showing the value mid-edit doesn't end the edit. */}
      <button type="button" onMouseDown={event => event.preventDefault()} onClick={toggle} aria-pressed={shown} aria-label={`${shown ? 'Hide' : 'Show'} ${label}`} title={shown ? 'Hide' : 'Show'} className={smallButton}>{shown ? <EyeOff size={14} /> : <Eye size={14} />}</button>
      <button type="button" onClick={() => void copy('value', value)} aria-label={`Copy ${label}`} title={copied === 'failed:value' ? 'Copy failed' : 'Copy'} className={smallButton}>{copied === 'value' ? <Check size={14} className="text-emerald-500" /> : copied === 'failed:value' ? <X size={14} className="text-red-500" /> : <Copy size={14} />}</button>
    </>}
  </div>;
}

interface Links { cards: PaymentCard[]; cashAccounts: CashAccount[]; accounts: FinancialAccount[] }

function AccountRow({ item, cards, cashAccounts, accounts, deleting, failed, onChange, onRetry, onOpen, onDelete }: Links & {
  key?: string; item: FinancialAccount; deleting: boolean; failed?: string; onChange: (patch: Partial<FinancialAccount>) => void; onRetry: () => void; onOpen: () => void; onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.id, disabled: deleting });
  const [tagging, setTagging] = useState(false);
  const tagButton = useRef<HTMLButtonElement>(null);
  const [addingId, setAddingId] = useState(false);
  const tags = [
    ...cards.filter(card => item.cardIds.includes(card.id)).map(card => ({ id: card.id, label: cardLabel(card), Icon: CreditCard })),
    ...cashAccounts.filter(account => item.cashAccountIds.includes(account.id)).map(account => ({ id: account.id, label: account.name, Icon: Landmark })),
    ...relatedAccounts(item, accounts).map(other => ({ id: other.id, label: other.name, Icon: Link2 })),
  ];
  const setId = (index: number, value: string) => onChange({ loginIds: item.loginIds.map((other, i) => i === index ? value : other) });
  return <>
    <tr ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? 'relative z-20 bg-surface shadow-lg outline outline-2 outline-primary' : deleting ? 'opacity-50' : undefined}>
      <th scope="row" className={`${cell} bg-surface text-left font-normal sm:sticky sm:left-0 sm:z-10`}>
        <div className="flex items-start gap-1">
          <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} disabled={deleting}
            aria-label={`Reorder ${item.name}`} title="Drag to reorder, or press Space and use the arrow keys"
            className="flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-secondary/60 hover:bg-primary/10 hover:text-primary focus-visible:text-primary active:cursor-grabbing">
            <GripVertical size={16} aria-hidden="true" />
          </button>
          <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-white p-0.5"><ReferralLogo app={item.name} /></span>
          <div className="min-w-0 flex-1 font-semibold"><EditableCell value={item.name} label={`${item.name} name`} maxLength={80} disabled={deleting} onSave={name => { if (name.trim()) onChange({ name }); }} /></div>
        </div>
        {failed && <p role="alert" className="px-2 pb-1 text-[11px] text-red-500">Not saved: {failed} <button type="button" onClick={onRetry} className="font-bold underline">Retry</button></p>}
      </th>
      <td className={cell}><CategorySelect value={item.category} label={`${item.name} category`} disabled={deleting} onChange={category => onChange({ category })} /></td>
      <td className={cell}>
        {item.loginIds.map((value, index) => <SecretCell key={value} value={value} masked={maskValue(value)} label={`${item.name} ID ${index + 1}`} disabled={deleting} onSave={next => setId(index, next)} />)}
        {!item.loginIds.length ? <EditableCell value="" label={`${item.name} ID`} maxLength={200} mono disabled={deleting} onSave={value => onChange({ loginIds: [value] })} />
          : addingId ? <input autoFocus aria-label={`New ID for ${item.name}`} autoComplete="off" spellCheck={false} maxLength={200} className={`${cellInput} font-mono`}
            onBlur={event => { const value = event.currentTarget.value; setAddingId(false); if (value.trim()) onChange({ loginIds: [...item.loginIds, value] }); }}
            onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Escape') event.currentTarget.value = ''; if (event.key === 'Escape' || event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
          : item.loginIds.length < MAX_LOGIN_IDS && <button type="button" disabled={deleting} onClick={() => setAddingId(true)} aria-label={`Add another ID to ${item.name}`} className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-secondary hover:text-primary"><Plus size={11} />Add ID</button>}
      </td>
      <td className={cell}><SecretCell value={item.password || ''} masked="••••••••" label={`${item.name} password`} password disabled={deleting} onSave={password => onChange({ password })} /></td>
      <td className={cell}>
        <button ref={tagButton} type="button" disabled={deleting} aria-haspopup="dialog" aria-expanded={tagging} aria-label={`Edit ${item.name} tags`} onClick={() => setTagging(value => !value)} className="flex min-h-8 w-full flex-wrap items-center gap-1 rounded-md px-2 py-1 text-left hover:bg-primary/5">
          {tags.length ? tags.map(({ id, label, Icon }) => <span key={id} className={tagClass}><Icon size={12} className="shrink-0" /><span className="truncate">{label}</span></span>) : <span className="text-sm text-secondary/70">Empty</span>}
        </button>
        {tagging && <Popover anchor={tagButton} label={`${item.name} tags`} onClose={() => setTagging(false)}><AccountTagPicker item={item} cards={cards} cashAccounts={cashAccounts} accounts={accounts} disabled={deleting} onChange={onChange} /></Popover>}
      </td>
      <td className={cell}><EditableCell value={item.notes || ''} label={`${item.name} remarks`} maxLength={1000} multiline disabled={deleting} onSave={notes => onChange({ notes })} /></td>
      <td className={cell}><div className="flex">
        <button type="button" disabled={deleting} onClick={onOpen} aria-label={`Open ${item.name} in a form`} title="Open in a form" className={smallButton}><Maximize2 size={14} /></button>
        <button type="button" disabled={deleting} onClick={onDelete} aria-label={`Delete ${item.name}`} title="Delete" className="shrink-0 rounded-md p-1.5 text-secondary hover:bg-red-500/10 hover:text-red-500">{deleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}</button>
      </div></td>
    </tr>
  </>;
}

export interface AccountDraft { name: string; category: string; loginId: string; password: string; notes: string }

/** The blank last row. Enter, or leaving the row, adds it once it has a name. */
function NewRow({ defaultCategory, nameRef, onAdd }: { defaultCategory: string; nameRef: React.RefObject<HTMLInputElement>; onAdd: (draft: AccountDraft) => void }) {
  const blank = { name: '', category: '', loginId: '', password: '', notes: '' };
  const [draft, setDraft] = useState<AccountDraft>(blank);
  const [needsName, setNeedsName] = useState(false);
  const [shown, toggle] = useReveal();
  const set = (patch: Partial<AccountDraft>) => { setDraft(current => ({ ...current, ...patch })); setNeedsName(false); };
  const add = () => {
    if (!draft.name.trim()) return false;
    onAdd({ ...draft, category: draft.category || defaultCategory }); setDraft(blank); return true;
  };
  return <tr
    onBlur={event => { if (document.hasFocus() && !event.currentTarget.contains(event.relatedTarget as Node | null)) add(); }}
    onKeyDown={event => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return;
      event.preventDefault();
      if (!add()) setNeedsName(Boolean(draft.loginId || draft.password || draft.notes));
      nameRef.current?.focus();
    }}>
    <td className={`${cell} bg-surface sm:sticky sm:left-0 sm:z-10`}><div className="flex items-center"><Plus size={15} className="ml-2 shrink-0 text-secondary" /><input ref={nameRef} aria-label="New account name" aria-invalid={needsName} autoComplete="off" maxLength={80} value={draft.name} onChange={event => set({ name: event.target.value })} placeholder="New account" className={`${draftInput} font-semibold`} /></div>
      {needsName && <p role="alert" className="px-2 pb-1 text-[11px] text-red-500">Enter a name to add this row.</p>}</td>
    <td className={cell}><CategorySelect value={draft.category || defaultCategory} label="New account category" onChange={category => set({ category })} /></td>
    <td className={cell}><input aria-label="New account ID" autoComplete="off" spellCheck={false} maxLength={200} value={draft.loginId} onChange={event => set({ loginId: event.target.value })} placeholder="User ID or number" className={`${draftInput} font-mono`} /></td>
    <td className={cell}><div className="flex items-start"><input aria-label="New account password" type={shown ? 'text' : 'password'} autoComplete="new-password" maxLength={200} value={draft.password} onChange={event => set({ password: event.target.value })} placeholder="Dummy or hint" className={`${draftInput} font-mono`} />
      {draft.password && <button type="button" onMouseDown={event => event.preventDefault()} onClick={toggle} aria-pressed={shown} aria-label={`${shown ? 'Hide' : 'Show'} new account password`} className={smallButton}>{shown ? <EyeOff size={14} /> : <Eye size={14} />}</button>}</div></td>
    <td className={cell}><span className="block px-2 py-1.5 text-xs text-secondary/70">Tag after adding</span></td>
    <td className={cell}><input aria-label="New account remarks" maxLength={1000} value={draft.notes} onChange={event => set({ notes: event.target.value })} placeholder="Remarks" className={draftInput} /></td>
    <td className={cell}><button type="button" disabled={!draft.name.trim()} onMouseDown={event => event.preventDefault()} onClick={() => { add(); nameRef.current?.focus(); }} aria-label="Add this row" title="Add this row (Enter)" className={smallButton}><Check size={15} /></button></td>
  </tr>;
}

export default function AccountsTable({ items, onReorder, cards, cashAccounts, accounts, busyId, failures, defaultCategory, nameRef, onAdd, onChange, onRetry, onOpen, onDelete }: Links & {
  items: FinancialAccount[]; onReorder: (ids: string[]) => void; busyId: string; failures: Record<string, string>; defaultCategory: string; nameRef: React.RefObject<HTMLInputElement>;
  onAdd: (draft: AccountDraft) => void; onChange: (id: string, patch: Partial<FinancialAccount>) => void; onRetry: (id: string) => void; onOpen: (item: FinancialAccount) => void; onDelete: (item: FinancialAccount) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = items.map(item => item.id);
  return <div>
    <DndContext sensors={sensors} collisionDetection={closestCenter}
      modifiers={[({ transform }) => ({ ...transform, x: 0 })]}
      onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id) return;
        const from = ids.indexOf(String(active.id));
        const to = ids.indexOf(String(over.id));
        if (from >= 0 && to >= 0) onReorder(arrayMove(ids, from, to));
      }}>
      <div className="relative overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full min-w-[1080px] table-fixed border-separate border-spacing-0">
          <colgroup><col className="w-[19%]" /><col className="w-[11%]" /><col className="w-[18%]" /><col className="w-[15%]" /><col className="w-[17%]" /><col /><col className="w-[76px]" /></colgroup>
          <thead><tr className="text-left text-xs text-secondary">
            {['Account', 'Category', 'User ID / account number', 'Password', 'Tags', 'Remarks'].map((name, index) => <th key={name} scope="col" className={`border-b border-r border-border bg-surface px-3 py-2.5 font-semibold ${index ? '' : 'sm:sticky sm:left-0 sm:z-10'}`}>{name}</th>)}
            <th scope="col" className="border-b border-border"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              {items.map(item => <AccountRow key={item.id} item={item} cards={cards} cashAccounts={cashAccounts} accounts={accounts} deleting={busyId === item.id} failed={failures[item.id]}
                onChange={patch => onChange(item.id, patch)} onRetry={() => onRetry(item.id)} onOpen={() => onOpen(item)} onDelete={() => onDelete(item)} />)}
            </SortableContext>
            <NewRow defaultCategory={defaultCategory} nameRef={nameRef} onAdd={onAdd} />
          </tbody>
        </table>
      </div>
    </DndContext>
    <p className="mt-2 px-1 text-[11px] text-secondary">Drag the six dots to reorder rows. Type in the last row and press Enter to add it. Click any cell to edit; changes save when you leave the cell. Passwords are hidden but not encrypted, so use a hint or dummy value.</p>
  </div>;
}
