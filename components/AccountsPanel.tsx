import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, CreditCard, Eye, EyeOff, KeyRound, Landmark, Link2, Loader2, Pencil, Plus, RefreshCw, Search, LayoutGrid, Table2, Trash2, X } from 'lucide-react';
import type { CashAccount, FinancialAccount, PaymentCard } from '../types';
import { ACCOUNT_CATEGORIES, accountMatches, deleteFinancialAccount, loadFinancialAccounts, maskValue, MAX_LOGIN_IDS, normalizeAccount, relatedAccounts, saveFinancialAccount, sortAccounts, validateAccount } from '../services/financialAccountService';
import { useRemoteRefresh } from '../services/crossTabSync';
import { AccountTagPicker, cardLabel, tagClass, useReveal } from './AccountParts';
import AccountsTable, { type AccountDraft } from './AccountsTable';
import ReferralLogo from './ReferralLogo';
import { Modal, useCopyFeedback } from './ReferralsTab';

const inputClass = 'mt-1 block w-full min-w-0 rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-textMain outline-none focus:border-primary disabled:opacity-50';
const labelClass = 'block text-xs font-semibold text-secondary';
const iconButton = 'shrink-0 rounded-lg p-2 text-secondary hover:bg-surface hover:text-primary disabled:opacity-40';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';
const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
function SecretRow({ value, masked, label }: { key?: React.Key; value: string; masked: string; label: string }) {
  const [shown, toggle] = useReveal();
  const { copied, copy } = useCopyFeedback();
  return <div className="flex items-center gap-1 rounded-xl border border-border bg-background py-0.5 pl-3 pr-1">
    <span className="min-w-0 flex-1 break-all font-mono text-sm text-textMain">{shown ? value : masked}</span>
    <button type="button" onClick={toggle} aria-pressed={shown} aria-label={`${shown ? 'Hide' : 'Show'} ${label}`} title={shown ? 'Hide' : 'Show'} className={iconButton}>{shown ? <EyeOff size={15} /> : <Eye size={15} />}</button>
    <button type="button" onClick={() => void copy('value', value)} aria-label={`Copy ${label}`} title={copied === 'failed:value' ? 'Copy failed' : 'Copy'} className={iconButton}>{copied === 'value' ? <Check size={15} className="text-emerald-500" /> : copied === 'failed:value' ? <X size={15} className="text-red-500" /> : <Copy size={15} />}</button>
  </div>;
}

interface Links { cards: PaymentCard[]; cashAccounts: CashAccount[]; accounts: FinancialAccount[] }

function AccountForm({ item, isNew, cards, cashAccounts, accounts, onSaved, onClose }: Links & { key?: string; item: FinancialAccount; isNew: boolean; onSaved: (item: FinancialAccount) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<FinancialAccount>({ ...item, loginIds: item.loginIds.length ? item.loginIds : [''] });
  const [showPassword, togglePassword] = useReveal();
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const set = (patch: Partial<FinancialAccount>) => setDraft(current => ({ ...current, ...patch }));
  const tagCount = cards.filter(card => draft.cardIds.includes(card.id)).length + cashAccounts.filter(account => draft.cashAccountIds.includes(account.id)).length + accounts.filter(other => draft.linkedAccountIds.includes(other.id)).length;
  return <Modal title={isNew ? 'Add an account' : `Edit ${item.name}`} busy={busy} onClose={onClose}>
    <form autoComplete="off" className="space-y-4 overflow-y-auto p-5" onSubmit={async event => {
      event.preventDefault(); if (busy) return; setError('');
      try { const updated = normalizeAccount(draft); validateAccount(updated); setBusy(true); onSaved(await saveFinancialAccount(updated)); }
      catch (err) { setError(errorText(err)); setBusy(false); }
    }}>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <label className={labelClass}>Account<input required maxLength={80} value={draft.name} disabled={busy} onChange={event => set({ name: event.target.value })} placeholder="DBS Bank Account, Tiger SG, Singpass..." className={inputClass} /></label>
        <label className={labelClass}>Category<select value={draft.category} disabled={busy} onChange={event => set({ category: event.target.value })} className={inputClass}>{[...new Set([...ACCOUNT_CATEGORIES, draft.category])].map(name => <option key={name}>{name}</option>)}</select></label>
      </div>
      <fieldset disabled={busy}>
        <legend className={labelClass}>User IDs or account numbers</legend>
        {draft.loginIds.map((value, index) => <div key={index} className="flex items-center gap-1">
          <input aria-label={`User ID or account number ${index + 1}`} autoComplete="off" spellCheck={false} maxLength={200} value={value} onChange={event => set({ loginIds: draft.loginIds.map((other, i) => i === index ? event.target.value : other) })} className={`${inputClass} font-mono`} />
          {draft.loginIds.length > 1 && <button type="button" aria-label={`Remove user ID or account number ${index + 1}`} onClick={() => set({ loginIds: draft.loginIds.filter((_, i) => i !== index) })} className="mt-1 shrink-0 rounded-lg p-2 text-secondary hover:text-red-500"><X size={15} /></button>}
        </div>)}
        {draft.loginIds.length < MAX_LOGIN_IDS && <button type="button" onClick={() => set({ loginIds: [...draft.loginIds, ''] })} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary"><Plus size={13} />Add another</button>}
      </fieldset>
      <div>
        <label htmlFor="financial-account-password" className={labelClass}>Password or hint</label>
        <div className="relative">
          <input id="financial-account-password" aria-describedby="financial-account-password-help" type={showPassword ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} maxLength={200} value={draft.password || ''} disabled={busy} onChange={event => set({ password: event.target.value })} className={`${inputClass} pr-11 font-mono`} />
          <button type="button" onClick={togglePassword} aria-pressed={showPassword} aria-label={showPassword ? 'Hide password' : 'Show password'} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-2 text-secondary hover:text-primary">{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
        </div>
        <p id="financial-account-password-help" className="mt-1 text-[11px] text-secondary">Hidden on screen but not encrypted. Use a hint or dummy value, not a real password, PIN or wallet key.</p>
      </div>
      <div>
        <p className={labelClass}>Tags{tagCount > 0 && ` (${tagCount} selected)`}</p>
        <div className="mt-1 flex max-h-56 flex-col overflow-hidden rounded-xl border border-border bg-background"><AccountTagPicker item={draft} cards={cards} cashAccounts={cashAccounts} accounts={accounts} disabled={busy} onChange={set} /></div>
      </div>
      <label className={labelClass}>Remarks<textarea rows={3} maxLength={1000} value={draft.notes || ''} disabled={busy} onChange={event => set({ notes: event.target.value })} placeholder="Minimum balance, hotline, fee waiver date..." className={inputClass} /></label>
      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" disabled={busy} onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-secondary hover:bg-background">Cancel</button>
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60">{busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}{isNew ? 'Add account' : 'Save'}</button>
      </div>
    </form>
  </Modal>;
}

const LogoTile = ({ name }: { name: string }) => <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-white p-1.5"><ReferralLogo app={name} /></span>;

function AccountCard({ item, cards, cashAccounts, accounts, busy, onViewCard, onEdit, onDelete }: Links & { key?: string; item: FinancialAccount; busy: boolean; onViewCard: (card: PaymentCard) => void; onEdit: () => void; onDelete: () => void }) {
  const taggedCards = cards.filter(card => item.cardIds.includes(card.id));
  const taggedCash = cashAccounts.filter(account => item.cashAccountIds.includes(account.id));
  const related = relatedAccounts(item, accounts);
  return <article className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
    <div className="flex items-start gap-3">
      <LogoTile name={item.name} />
      <div className="min-w-0 flex-1"><h3 className="break-words text-base font-bold leading-tight text-textMain">{item.name}</h3><p className="mt-1 text-xs text-secondary">{item.category}</p></div>
      <div className="flex shrink-0">
        <button type="button" disabled={busy} onClick={onEdit} aria-label={`Edit ${item.name}`} className="rounded-lg p-2 text-secondary hover:bg-background hover:text-primary disabled:opacity-40"><Pencil size={14} /></button>
        <button type="button" disabled={busy} onClick={onDelete} aria-label={`Delete ${item.name}`} className="rounded-lg p-2 text-secondary hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40">{busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}</button>
      </div>
    </div>
    {item.loginIds.length > 0 && <div className="space-y-1.5"><p className={labelClass}>User ID / account number</p>{item.loginIds.map((value, index) => <SecretRow key={value} value={value} masked={maskValue(value)} label={`${item.name} ID ${index + 1}`} />)}</div>}
    {item.password && <div className="space-y-1.5"><p className={labelClass}>Password</p><SecretRow value={item.password} masked="••••••••" label={`${item.name} password`} /></div>}
    {taggedCards.length + taggedCash.length + related.length > 0 && <div className="flex flex-wrap gap-1.5">
      {taggedCards.map(card => <button key={card.id} type="button" onClick={() => onViewCard(card)} title="Open card" className={`${tagClass} hover:bg-primary/20`}><CreditCard size={12} className="shrink-0" /><span className="truncate">{cardLabel(card)}</span></button>)}
      {taggedCash.map(account => <span key={account.id} title="Net worth account" className={tagClass}><Landmark size={12} className="shrink-0" /><span className="truncate">{account.name}</span></span>)}
      {related.map(other => <span key={other.id} title="Linked account" className={tagClass}><Link2 size={12} className="shrink-0" /><span className="truncate">{other.name}</span></span>)}
    </div>}
    {item.notes && <p className="whitespace-pre-wrap break-words text-xs text-secondary">{item.notes}</p>}
  </article>;
}

const blankAccount = (): FinancialAccount => { const now = new Date().toISOString(); return { id: newId(), name: '', category: 'Bank', loginIds: [], cardIds: [], cashAccountIds: [], linkedAccountIds: [], createdAt: now, updatedAt: now }; };

export default function AccountsPanel({ owner = 'local', cards, cashAccounts, onViewCard }: { key?: string; owner?: string; cards: PaymentCard[]; cashAccounts: CashAccount[]; onViewCard: (card: PaymentCard) => void }) {
  const [items, setItems] = useState<FinancialAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(''); const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [query, setQuery] = useState(''); const [category, setCategory] = useState('All');
  const [form, setForm] = useState<{ item: FinancialAccount; isNew: boolean } | null>(null);
  const [view, setView] = useState<'table' | 'cards'>(() => { try { return localStorage.getItem('subtrack_accounts_view') === 'cards' ? 'cards' : 'table'; } catch { return 'table'; } });
  const orderKey = 'subtrack_accounts_order_v1:' + owner;
  const [order, setOrder] = useState<string[]>(() => {
    try {
      const ids = JSON.parse(localStorage.getItem(orderKey) || '[]');
      return Array.isArray(ids) && ids.every(id => typeof id === 'string') ? ids : [];
    } catch { return []; }
  });
  const chooseView = (next: 'table' | 'cards') => { setView(next); try { localStorage.setItem('subtrack_accounts_view', next); } catch { /* storage blocked */ } };
  const newRowName = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  // The latest list, readable by queued saves before React re-renders.
  const latest = useRef<FinancialAccount[]>([]);
  const commit = useCallback((next: FinancialAccount[]) => { latest.current = next; if (alive.current) setItems(next); }, []);
  // Table edits show at once and save in the background, one at a time per account so an older
  // edit can't land after a newer one. A failed edit stays on screen with a retry.
  const [failures, setFailures] = useState<Record<string, string>>({});
  const failed = useRef(new Set<string>());
  const queue = useRef(new Map<string, Promise<void>>());
  const revision = useRef(0);
  const reloadLater = useRef(false);

  const refresh = useCallback(async () => {
    const started = revision.current;
    try {
      const data = await loadFinancialAccounts();
      // Never replace edits that are unsaved or newer than what was just read.
      if (queue.current.size || failed.current.size || started !== revision.current) reloadLater.current = true;
      else { reloadLater.current = false; commit(data); }
      if (alive.current) setLoadError('');
    }
    catch (error) { if (alive.current) setLoadError(errorText(error)); }
    finally { if (alive.current) setLoading(false); }
  }, [commit]);
  useEffect(() => { alive.current = true; void refresh(); return () => { alive.current = false; }; }, [refresh]);
  useRemoteRefresh(['financial_accounts'], () => void refresh());

  const setFailure = (id: string, message?: string) => {
    if (message) failed.current.add(id); else failed.current.delete(id);
    if (alive.current) setFailures(current => { const { [id]: _, ...rest } = current; return message ? { ...rest, [id]: message } : rest; });
  };
  const queueSave = (id: string) => {
    revision.current++;
    const run = (queue.current.get(id) || Promise.resolve()).then(async () => {
      const item = latest.current.find(other => other.id === id);
      if (!item) return;
      try { await saveFinancialAccount(item); setFailure(id); }
      catch (error) { setFailure(id, errorText(error)); }
    }).then(() => {
      if (queue.current.get(id) === run) queue.current.delete(id);
      if (alive.current && reloadLater.current && !queue.current.size && !failed.current.size) void refresh();
    });
    queue.current.set(id, run);
  };
  const editRow = (id: string, patch: Partial<FinancialAccount>) => {
    commit(latest.current.map(item => item.id === id ? normalizeAccount({ ...item, ...patch }) : item));
    queueSave(id);
  };
  const addRow = ({ loginId, ...draft }: AccountDraft) => {
    const item = normalizeAccount({ ...blankAccount(), ...draft, loginIds: [loginId] });
    commit([...latest.current, item]); setQuery(''); // so the new row isn't filtered out
    if (activeCategory !== 'All' && item.category !== activeCategory) setCategory('All');
    queueSave(item.id);
  };

  const categories = useMemo(() => [...new Set(items.map(item => item.category))].sort(), [items]);
  const activeCategory = categories.includes(category) ? category : 'All';
  const alphabetical = sortAccounts(items);
  const positions = new Map(order.map((id, index) => [id, index]));
  const ordered = [...alphabetical].sort((a, b) =>
    (positions.get(a.id) ?? order.length) - (positions.get(b.id) ?? order.length)
    || Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const visible = (view === 'table' ? ordered : alphabetical).filter(item => (activeCategory === 'All' || item.category === activeCategory) && accountMatches(item, query, [
    ...cards.filter(card => item.cardIds.includes(card.id)).map(cardLabel),
    ...cashAccounts.filter(account => item.cashAccountIds.includes(account.id)).map(account => account.name),
    ...relatedAccounts(item, items).map(other => other.name),
  ]));
  const reorder = (ids: string[]) => {
    // Replace only visible slots so filtered-out accounts keep their positions.
    const moved = new Set(ids);
    let index = 0;
    const next = ordered.map(item => moved.has(item.id) ? ids[index++] : item.id);
    setOrder(next);
    try { localStorage.setItem(orderKey, JSON.stringify(next)); }
    catch { setActionError('Could not save the row order on this device.'); }
  };
  const add = () => { if (view === 'table') newRowName.current?.focus(); else setForm({ item: blankAccount(), isNew: true }); };
  const remove = async (item: FinancialAccount) => {
    if (!confirm(`Delete “${item.name}” from your accounts?`)) return;
    setBusyId(item.id); setActionError('');
    try { await queue.current.get(item.id); await deleteFinancialAccount(item.id); revision.current++; commit(latest.current.filter(other => other.id !== item.id)); setFailure(item.id); }
    catch (error) { setActionError(errorText(error)); }
    finally { setBusyId(''); }
  };

  return <div className="space-y-4">
    <header className="flex flex-col gap-3 rounded-3xl border border-border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3"><span className="rounded-2xl bg-primary/10 p-3 text-primary"><KeyRound size={24} /></span><div><h2 className="text-xl font-bold text-textMain">Accounts</h2><p className="mt-1 text-xs text-secondary">Your logins and account numbers, tagged to the cards and accounts they belong to.</p></div></div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Accounts layout" className="flex rounded-xl border border-border bg-background p-1">
          {([['table', 'Table', Table2], ['cards', 'Cards', LayoutGrid]] as const).map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => chooseView(id)} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${view === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}><Icon size={14} />{label}</button>)}
        </div>
        <button type="button" disabled={loading || Boolean(loadError)} onClick={add} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"><Plus size={16} />Add account</button>
      </div>
    </header>
    {loadError && <div role="alert" className="flex flex-col gap-2 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500 sm:flex-row sm:items-center sm:justify-between"><span>{loadError}</span><button type="button" onClick={() => { setLoading(true); void refresh(); }} className="inline-flex items-center gap-1.5 self-start rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-semibold"><RefreshCw size={13} />Retry</button></div>}
    {actionError && <p role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">{actionError}</p>}
    {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-secondary"><Loader2 size={18} className="animate-spin" />Loading accounts…</div>
      : loadError && !items.length ? null : !items.length && view === 'cards' ? <p className="rounded-3xl border border-dashed border-border bg-surface px-6 py-14 text-center text-sm text-secondary">No accounts yet. Add a bank, broker, wallet or membership, then tag it to a card.</p>
      : <>
        {items.length > 0 && <><label className="relative block"><span className="sr-only">Search accounts</span><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary" /><input type="search" autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search accounts, IDs, cards, remarks…" className="w-full rounded-xl border border-border bg-surface py-2.5 pl-9 pr-3 text-sm text-textMain outline-none focus:border-primary" /></label>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
          {['All', ...categories].map(name => <button key={name} type="button" aria-pressed={activeCategory === name} onClick={() => setCategory(name)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${activeCategory === name ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-secondary hover:text-textMain'}`}>{name}</button>)}
        </div>
        </>}
        {view === 'table' ? <>
          {items.length > 0 && !visible.length && <p className="text-sm text-secondary">No accounts match this search.</p>}
          <AccountsTable items={visible} onReorder={reorder} cards={cards} cashAccounts={cashAccounts} accounts={items} busyId={busyId} failures={failures} defaultCategory={activeCategory === 'All' ? 'Bank' : activeCategory} nameRef={newRowName}
            onAdd={addRow} onChange={editRow} onRetry={queueSave} onOpen={item => setForm({ item, isNew: false })} onDelete={item => void remove(item)} />
        </> : visible.length ? <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map(item => <AccountCard key={item.id} item={item} cards={cards} cashAccounts={cashAccounts} accounts={items} busy={busyId === item.id} onViewCard={onViewCard} onEdit={() => setForm({ item, isNew: false })} onDelete={() => void remove(item)} />)}
        </div> : <p className="rounded-2xl border border-border bg-surface px-4 py-8 text-center text-sm text-secondary">No accounts match this search.</p>}
      </>}
    {form && <AccountForm key={form.item.id} item={form.item} isNew={form.isNew} cards={cards} cashAccounts={cashAccounts} accounts={items} onClose={() => setForm(null)} onSaved={saved => {
      revision.current++; commit([...latest.current.filter(other => other.id !== saved.id), saved]); setFailure(saved.id); setActionError(''); setForm(null);
    }} />}
  </div>;
}

/** The accounts tagged to one card, for its detail page. Shows nothing when there are none. */
export function CardLinkedAccounts({ cardId }: { cardId: string }) {
  const [items, setItems] = useState<FinancialAccount[]>([]);
  useEffect(() => {
    let current = true;
    // Optional extra on this page: load problems are reported in the Accounts view.
    loadFinancialAccounts().then(data => { if (current) setItems(data); }).catch(() => undefined);
    return () => { current = false; };
  }, [cardId]);
  const tagged = items.filter(item => item.cardIds.includes(cardId));
  if (!tagged.length) return null;
  return <section aria-label="Linked accounts" className="mb-6 rounded-xl border border-border bg-surface p-4">
    <h3 className="text-sm font-bold text-textMain">Linked accounts</h3>
    <div className="mt-3 space-y-3">{tagged.map(item => <div key={item.id} className="flex items-start gap-3">
      <LogoTile name={item.name} />
      <div className="min-w-0 flex-1 space-y-1.5"><p className="text-sm font-semibold text-textMain">{item.name} <span className="font-normal text-secondary">· {item.category}</span></p>{item.loginIds.map((value, index) => <SecretRow key={value} value={value} masked={maskValue(value)} label={`${item.name} ID ${index + 1}`} />)}</div>
    </div>)}</div>
  </section>;
}
