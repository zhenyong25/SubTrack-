import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckSquare, Copy, ExternalLink, Gift, Link2, Loader2, Mail, MessageCircle, Pencil, Plus, RefreshCw, Search, Send, Share2, Square, Trash2, X } from 'lucide-react';
import type { ReferralCode } from '../types';
import ReferralLogo from './ReferralLogo';
import { buildGmailComposeUrl, buildMailtoUrl, buildReferralMessage, buildWhatsAppUrl, isExpired, isHttpUrl, MAILTO_SAFE_LENGTH, matchesSearch, normalizeReferral, REFERRAL_CATEGORIES, sortReferrals, validateReferral, type ReferralMessageTemplate } from '../services/referralMath';
import { deleteReferral, loadMessageTemplate, loadReferrals, saveMessageTemplate, saveReferral } from '../services/referralService';
import { useRemoteRefresh } from '../services/crossTabSync';

const inputClass = 'mt-1 block w-full min-w-0 rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-textMain outline-none focus:border-primary disabled:opacity-50';
const labelClass = 'block text-xs font-semibold text-secondary';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';
const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  try {
    const area = document.createElement('textarea');
    area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.appendChild(area); area.select();
    const ok = document.execCommand('copy');
    area.remove(); return ok;
  } catch { return false; }
}

/** Shows a short "Copied" tick on whichever button was used last. */
export function useCopyFeedback() {
  const [copied, setCopied] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(async (key: string, text: string) => {
    const ok = await copyText(text);
    setCopied(ok ? key : `failed:${key}`);
    clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(''), 1800);
    return ok;
  }, []);
  return { copied, copy };
}

export function Modal({ title, busy = false, onClose, wide = false, children }: { title: string; busy?: boolean; onClose: () => void; wide?: boolean; children?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy); const closeRef = useRef(onClose); busyRef.current = busy; closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    (ref.current?.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled])') || ref.current)?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); event.stopPropagation(); closeRef.current(); }
      if (event.key === 'Tab') {
        const nodes = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled])') || [])].filter(node => node.getClientRects().length);
        if (!nodes.length) { event.preventDefault(); ref.current?.focus(); return; }
        if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1)?.focus(); }
        else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.removeEventListener('keydown', keydown); document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus(); };
  }, []);
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6" onClick={() => { if (!busy) onClose(); }}>
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="referral-modal-title" className={`flex max-h-[90dvh] w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} flex-col overflow-hidden rounded-3xl border border-border bg-surface text-textMain shadow-2xl`} onClick={event => event.stopPropagation()}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4"><h2 id="referral-modal-title" className="text-base font-bold">{title}</h2><button type="button" disabled={busy} onClick={onClose} aria-label="Close dialog" className="rounded-full p-2 text-secondary hover:bg-background disabled:opacity-30"><X size={18} /></button></div>
      {children}
    </div>
  </div>;
}

function ReferralForm({ item, isNew, onSaved, onClose }: { key?: string; item: ReferralCode; isNew: boolean; onSaved: (item: ReferralCode) => void; onClose: () => void }) {
  const [app, setApp] = useState(item.app);
  const [code, setCode] = useState(item.code || '');
  const [link, setLink] = useState(item.link || '');
  const [reward, setReward] = useState(item.reward || '');
  const [category, setCategory] = useState(item.category || '');
  const [expiresOn, setExpiresOn] = useState(item.expiresOn || '');
  const [notes, setNotes] = useState(item.notes || '');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <Modal title={isNew ? 'Add a referral code' : `Edit ${item.app}`} busy={busy} onClose={onClose}>
    <form className="space-y-4 overflow-y-auto p-5" onSubmit={async event => {
      event.preventDefault(); if (busy) return; setError('');
      const updated = normalizeReferral({ ...item, app, code, link, reward, category, expiresOn, notes });
      try { validateReferral(updated); setBusy(true); onSaved(await saveReferral(updated)); }
      catch (err) { setError(errorText(err)); setBusy(false); }
    }}>
      <div className="flex items-end gap-3">
        <span className="mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-white p-1.5">{app.trim() ? <ReferralLogo app={app} link={link} /> : <Gift size={18} className="text-secondary" />}</span>
        <label className={`${labelClass} flex-1`}>App or service<input required maxLength={80} value={app} disabled={busy} onChange={event => setApp(event.target.value)} placeholder="Revolut, Grab, Shopee, Trust Bank..." className={inputClass} /></label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelClass}>Referral code<input maxLength={200} value={code} disabled={busy} onChange={event => {
          const value = event.target.value;
          // A pasted invite URL belongs in the link field.
          if (!link && isHttpUrl(value.trim())) { setLink(value.trim()); setCode(''); } else setCode(value);
        }} placeholder="e.g. JOHN1234" className={`${inputClass} font-mono`} autoCapitalize="characters" spellCheck={false} /></label>
        <label className={labelClass}>Invite link<input type="url" maxLength={1000} value={link} disabled={busy} onChange={event => setLink(event.target.value)} placeholder="https://..." className={inputClass} spellCheck={false} /></label>
      </div>
      <p className="-mt-2 text-[11px] text-secondary">Add a code, a link, or both.</p>
      <label className={labelClass}>What your friend gets<input maxLength={300} value={reward} disabled={busy} onChange={event => setReward(event.target.value)} placeholder="S$10 after their first top-up" className={inputClass} /></label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelClass}>Category<input list="referral-categories" maxLength={40} value={category} disabled={busy} onChange={event => setCategory(event.target.value)} placeholder="Banking" className={inputClass} /><datalist id="referral-categories">{REFERRAL_CATEGORIES.map(name => <option key={name} value={name} />)}</datalist></label>
        <label className={labelClass}>Expires on <span className="font-normal">(optional)</span><input type="date" value={expiresOn} disabled={busy} onChange={event => setExpiresOn(event.target.value)} className={inputClass} /></label>
      </div>
      <label className={labelClass}>Private notes <span className="font-normal">(not included when sharing)</span><textarea maxLength={1000} rows={2} value={notes} disabled={busy} onChange={event => setNotes(event.target.value)} placeholder="Promo ends after 3 referrals, minimum spend..." className={inputClass} /></label>
      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" disabled={busy} onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-secondary hover:bg-background">Cancel</button>
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60">{busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}{isNew ? 'Add code' : 'Save'}</button>
      </div>
    </form>
  </Modal>;
}

function ComposeDialog({ items, onClose }: { items: ReferralCode[]; onClose: () => void }) {
  const [template, setTemplate] = useState<ReferralMessageTemplate>(loadMessageTemplate);
  const [to, setTo] = useState('');
  const { copied, copy } = useCopyFeedback();
  useEffect(() => { saveMessageTemplate(template); }, [template]);
  const body = useMemo(() => buildReferralMessage(items, template), [items, template]);
  const mailto = buildMailtoUrl(template.subject, body, to);
  const tooLongForMailto = mailto.length > MAILTO_SAFE_LENGTH;
  const expiredApps = items.filter(item => isExpired(item)).map(item => item.app);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const field = (key: keyof ReferralMessageTemplate) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setTemplate(current => ({ ...current, [key]: event.target.value }));
  const actionClass = 'inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 py-2.5 text-sm font-semibold text-textMain hover:border-primary hover:text-primary';
  return <Modal title={`Share ${items.length} referral ${items.length === 1 ? 'code' : 'codes'}`} onClose={onClose} wide>
    <div className="grid gap-5 overflow-y-auto p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="space-y-3">
        <label className={labelClass}>To <span className="font-normal">(optional, for email)</span><input type="email" multiple value={to} onChange={event => setTo(event.target.value)} placeholder="friend@example.com" className={inputClass} /></label>
        <label className={labelClass}>Email subject<input value={template.subject} onChange={field('subject')} className={inputClass} /></label>
        <label className={labelClass}>Opening line<textarea rows={3} value={template.intro} onChange={field('intro')} className={inputClass} /></label>
        <label className={labelClass}>Sign-off<input value={template.signOff} onChange={field('signOff')} className={inputClass} /></label>
        <p className="text-[11px] text-secondary">Your wording is remembered on this device. Private notes are never included.</p>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0 flex-1">
          <p className={labelClass}>Preview</p>
          <pre aria-label="Message preview" className="mt-1 max-h-72 min-h-[12rem] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-background p-3 font-sans text-sm text-textMain">{body}</pre>
        </div>
        <button type="button" onClick={() => void copy('message', body)} className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white hover:opacity-90">
          {copied === 'message' ? <Check size={16} /> : <Copy size={16} />}{copied === 'message' ? 'Copied: paste it anywhere' : copied === 'failed:message' ? 'Copy failed: select the preview text' : 'Copy message'}
        </button>
        <div className="grid grid-cols-2 gap-2">
          <a href={mailto} className={actionClass}><Mail size={15} />Email draft</a>
          <a href={buildGmailComposeUrl(template.subject, body, to)} target="_blank" rel="noopener noreferrer" className={actionClass}><Send size={15} />Gmail</a>
          <a href={buildWhatsAppUrl(body)} target="_blank" rel="noopener noreferrer" className={actionClass}><MessageCircle size={15} />WhatsApp</a>
          {canShare
            ? <button type="button" onClick={() => { void navigator.share({ title: template.subject, text: body }).catch(() => undefined); }} className={actionClass}><Share2 size={15} />More…</button>
            : <button type="button" onClick={() => void copy('subject', template.subject)} className={actionClass}>{copied === 'subject' ? <Check size={15} /> : <Copy size={15} />}Copy subject</button>}
        </div>
        {expiredApps.length > 0 && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-600 dark:text-amber-400">{expiredApps.join(', ')} {expiredApps.length === 1 ? 'has' : 'have'} passed {expiredApps.length === 1 ? 'its' : 'their'} expiry date. Check {expiredApps.length === 1 ? 'it still works' : 'they still work'} before sending.</p>}
        {tooLongForMailto && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-600 dark:text-amber-400">This is a long message, and some mail apps cut off long drafts. If the email draft looks incomplete, use Copy message and paste it into the email.</p>}
      </div>
    </div>
  </Modal>;
}

function ReferralCard({ item, selected, busy, onToggle, onEdit, onDelete, onShare }: { key?: string; item: ReferralCode; selected: boolean; busy: boolean; onToggle: () => void; onEdit: () => void; onDelete: () => void; onShare: () => void }) {
  const { copied, copy } = useCopyFeedback();
  const expired = isExpired(item);
  const iconButton = 'rounded-lg p-2 text-secondary hover:bg-background hover:text-primary disabled:opacity-40';
  return <article className={`flex flex-col gap-3 rounded-2xl border bg-surface p-4 transition-colors ${selected ? 'border-primary ring-1 ring-primary/40' : 'border-border'} ${expired ? 'opacity-70' : ''}`}>
    <div className="flex items-start gap-3">
      <button type="button" onClick={onToggle} aria-pressed={selected} aria-label={`${selected ? 'Deselect' : 'Select'} ${item.app}`} className={`mt-2.5 shrink-0 ${selected ? 'text-primary' : 'text-secondary hover:text-textMain'}`}>{selected ? <CheckSquare size={18} /> : <Square size={18} />}</button>
      <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-white p-1.5"><ReferralLogo app={item.app} link={item.link} /></span>
      <div className="min-w-0 flex-1">
        <h3 className="break-words text-base font-bold leading-tight">{item.app}</h3>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {item.category && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">{item.category}</span>}
          {expired ? <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-semibold text-red-500">Expired {item.expiresOn}</span>
            : item.expiresOn && <span className="rounded-full bg-background px-2 py-0.5 text-[10px] font-semibold text-secondary">Until {item.expiresOn}</span>}
        </div>
      </div>
      <div className="flex shrink-0 items-center">
        <button type="button" disabled={busy} onClick={onEdit} aria-label={`Edit ${item.app}`} className={iconButton}><Pencil size={14} /></button>
        <button type="button" disabled={busy} onClick={onDelete} aria-label={`Delete ${item.app}`} className="rounded-lg p-2 text-secondary hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40">{busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}</button>
      </div>
    </div>
    {item.code && <button type="button" onClick={() => void copy('code', item.code!)} title="Copy code" className="group flex items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-background px-3 py-2.5 text-left hover:border-primary">
      <span className="min-w-0 break-all font-mono text-sm font-semibold tracking-wide">{item.code}</span>
      <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${copied === 'code' ? 'text-emerald-500' : 'text-secondary group-hover:text-primary'}`}>{copied === 'code' ? <><Check size={14} />Copied</> : <><Copy size={14} />Copy</>}</span>
    </button>}
    {item.link && <div className="flex items-center gap-2 rounded-xl bg-background px-3 py-2">
      <Link2 size={14} className="shrink-0 text-secondary" />
      <span className="min-w-0 flex-1 truncate text-xs text-secondary" title={item.link}>{item.link.replace(/^https?:\/\//, '')}</span>
      <button type="button" onClick={() => void copy('link', item.link!)} aria-label={`Copy ${item.app} invite link`} className={`shrink-0 rounded p-1 ${copied === 'link' ? 'text-emerald-500' : 'text-secondary hover:text-primary'}`}>{copied === 'link' ? <Check size={14} /> : <Copy size={14} />}</button>
      {isHttpUrl(item.link) && <a href={item.link} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.app} invite link`} className="shrink-0 rounded p-1 text-secondary hover:text-primary"><ExternalLink size={14} /></a>}
    </div>}
    {item.reward && <p className="text-xs text-textMain"><span className="font-semibold text-emerald-600 dark:text-emerald-400">Friend gets:</span> {item.reward}</p>}
    {item.notes && <p className="break-words text-[11px] text-secondary">{item.notes}</p>}
    <div className="mt-auto flex gap-2 pt-1">
      <button type="button" onClick={() => void copy('message', buildReferralMessage([item], { intro: '', signOff: '' }))} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-secondary hover:border-primary hover:text-primary">
        {copied === 'message' ? <><Check size={13} />Copied</> : <><Copy size={13} />Copy details</>}
      </button>
      <button type="button" onClick={onShare} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-secondary hover:border-primary hover:text-primary"><Share2 size={13} />Share</button>
    </div>
  </article>;
}

const blankReferral = (): ReferralCode => { const now = new Date().toISOString(); return { id: newId(), app: '', createdAt: now, updatedAt: now }; };

export default function ReferralsTab() {
  const [items, setItems] = useState<ReferralCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<{ item: ReferralCode; isNew: boolean } | null>(null);
  const [composeIds, setComposeIds] = useState<string[] | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    const data = await loadReferrals();
    if (!alive.current) return;
    setItems(data); setLoadError('');
    setSelected(current => new Set([...current].filter(id => data.some(item => item.id === id))));
  }, []);
  useEffect(() => {
    alive.current = true;
    void refresh().catch(error => { if (alive.current) setLoadError(errorText(error)); }).finally(() => { if (alive.current) setLoading(false); });
    return () => { alive.current = false; };
  }, [refresh]);
  useRemoteRefresh(['referral_codes'], () => { void refresh().catch(() => undefined); });

  const categories = useMemo(() => [...new Set(items.map(item => item.category).filter((value): value is string => Boolean(value)))].sort(), [items]);
  const visible = useMemo(() => items.filter(item => (category === 'All' || item.category === category) && matchesSearch(item, query)), [items, category, query]);
  const selectedItems = useMemo(() => items.filter(item => selected.has(item.id)), [items, selected]);
  const composeItems = useMemo(() => composeIds ? items.filter(item => composeIds.includes(item.id)) : [], [items, composeIds]);
  const allVisibleSelected = visible.length > 0 && visible.every(item => selected.has(item.id));
  useEffect(() => { if (category !== 'All' && !categories.includes(category)) setCategory('All'); }, [categories, category]);

  const toggle = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleAllVisible = () => setSelected(current => {
    const next = new Set(current);
    if (allVisibleSelected) visible.forEach(item => next.delete(item.id)); else visible.forEach(item => { if (!isExpired(item)) next.add(item.id); });
    return next;
  });

  return <div className="space-y-4 pb-24 animate-fade-in">
    <header className="flex flex-col gap-3 rounded-3xl border border-border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3"><span className="rounded-2xl bg-primary/10 p-3 text-primary"><Gift size={24} /></span><div><h2 className="text-xl font-bold">Referral codes</h2><p className="mt-1 text-xs text-secondary">Keep every app's invite code in one place, then copy them or send them to friends in one message.</p></div></div>
      <button type="button" onClick={() => setForm({ item: blankReferral(), isNew: true })} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90"><Plus size={16} />Add code</button>
    </header>

    {loadError && <div role="alert" className="flex flex-col gap-2 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-500 sm:flex-row sm:items-center sm:justify-between"><span>{loadError}</span><button type="button" onClick={() => { setLoading(true); void refresh().catch(error => setLoadError(errorText(error))).finally(() => setLoading(false)); }} className="inline-flex items-center gap-1.5 self-start rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-semibold"><RefreshCw size={13} />Retry</button></div>}
    {actionError && <p role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">{actionError}</p>}

    {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-secondary"><Loader2 size={18} className="animate-spin" />Loading referral codes…</div>
      : !items.length && !loadError ? <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-border bg-surface px-6 py-14 text-center">
        <Gift size={32} className="text-primary" />
        <p className="text-base font-bold">No referral codes yet</p>
        <p className="max-w-sm text-sm text-secondary">Add the invite codes or links from apps like banks, brokers, delivery and ride-hailing apps. Then select a few and send them to a friend in one message or email draft.</p>
        <button type="button" onClick={() => setForm({ item: blankReferral(), isNew: true })} className="mt-1 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90"><Plus size={16} />Add your first code</button>
      </div>
      : items.length > 0 && <>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative flex-1"><span className="sr-only">Search referral codes</span><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search apps, codes, rewards…" className="w-full rounded-xl border border-border bg-surface py-2.5 pl-9 pr-3 text-sm text-textMain outline-none focus:border-primary" /></label>
          <button type="button" onClick={toggleAllVisible} disabled={!visible.length} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-sm font-semibold text-secondary hover:text-textMain disabled:opacity-40">{allVisibleSelected ? <CheckSquare size={15} /> : <Square size={15} />}{allVisibleSelected ? 'Deselect shown' : 'Select shown'}</button>
        </div>
        {categories.length > 0 && <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
          {['All', ...categories].map(name => <button key={name} type="button" aria-pressed={category === name} onClick={() => setCategory(name)} className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${category === name ? 'bg-primary text-white' : 'border border-border bg-surface text-secondary hover:text-textMain'}`}>{name}{name !== 'All' && <span className="ml-1 opacity-70">{items.filter(item => item.category === name).length}</span>}</button>)}
        </div>}
        {visible.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map(item => <ReferralCard key={item.id} item={item} selected={selected.has(item.id)} busy={busyId === item.id}
            onToggle={() => toggle(item.id)}
            onEdit={() => setForm({ item, isNew: false })}
            onShare={() => setComposeIds([item.id])}
            onDelete={async () => {
              if (!confirm(`Delete the ${item.app} referral code?`)) return;
              setBusyId(item.id); setActionError('');
              try { await deleteReferral(item.id); setItems(current => current.filter(other => other.id !== item.id)); setSelected(current => { const next = new Set(current); next.delete(item.id); return next; }); }
              catch (error) { setActionError(errorText(error)); }
              finally { setBusyId(''); }
            }} />)}
        </div> : <p className="rounded-2xl border border-border bg-surface px-4 py-8 text-center text-sm text-secondary">No referral codes match this search.</p>}
      </>}

    {selectedItems.length > 0 && <div className="sticky bottom-28 z-30 lg:bottom-4">
      <div className="mx-auto flex max-w-xl items-center justify-between gap-3 rounded-2xl border border-primary/40 bg-surface/95 px-4 py-3 shadow-2xl backdrop-blur">
        <span className="text-sm font-semibold">{selectedItems.length} selected</span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setSelected(new Set())} className="rounded-xl px-3 py-2 text-xs font-semibold text-secondary hover:bg-background">Clear</button>
          <button type="button" onClick={() => setComposeIds(selectedItems.map(item => item.id))} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white hover:opacity-90"><Send size={15} />Share selected</button>
        </div>
      </div>
    </div>}

    {form && <ReferralForm key={form.item.id} item={form.item} isNew={form.isNew} onClose={() => setForm(null)} onSaved={saved => {
      setItems(current => sortReferrals(current.some(item => item.id === saved.id) ? current.map(item => item.id === saved.id ? saved : item) : [...current, saved]));
      setActionError(''); setForm(null);
    }} />}
    {composeIds && composeItems.length > 0 && <ComposeDialog items={composeItems} onClose={() => setComposeIds(null)} />}
  </div>;
}
