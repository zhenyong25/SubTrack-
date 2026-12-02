import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ExternalLink, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { CARD_GRADES, latestPokemonPrices, safeMarketUrl, type PokemonTrackedCard, type PokemonPrice } from '../services/pokemonCardService';
import { openPokemonCardStore } from '../services/pokemonCardStorage';
import { removeSlabPhotos, slabPhotoUrls } from '../services/pokemonPhotoService';
import { cachedOwnedQuote } from '../services/pokemonMarketService';
import { cachedPptPrices, fetchPptPrices, latestOwnedPoint } from '../services/pptPriceService';
import { fallbackRate, fetchUsdRate } from '../services/fxService';
import PokemonPptPrices, { formatMoney, type Fx } from './PokemonPptPrices';
import PokemonCardPicker from './PokemonCardPicker';
import PokemonMarketPanel from './PokemonMarketPanel';
import { PokemonCollectionCharts } from './PokemonCollectionCharts';
import { CardTile, GradeBadge, Modal, SlabPhotoFields, SlabViewer, psaCertUrl } from './PokemonSlabPhotos';

const input = 'w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-textMain';
const button = 'inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-bold hover:border-primary disabled:opacity-40';
const iconButton = 'rounded-full p-2 text-secondary hover:bg-background hover:text-textMain disabled:opacity-30';
const money = (value: number, currency: string) => `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${currency}`;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const blankCard = (): PokemonTrackedCard => ({ id: crypto.randomUUID(), name: '', set: '', number: '', language: '', grade: 'Raw', certificate: '', notes: '', prices: [] });
const gradeValue = (grade: string) => grade === 'Raw' ? 0 : Number(grade.replace('PSA ', ''));
const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => <label className="grid gap-1 text-xs font-bold text-secondary">{label}{children}</label>;
const FILTERS = [{ id: 'All', label: 'All' }, { id: 'PSA', label: 'Slabs' }, { id: 'Raw', label: 'Raw' }];
const SORTS = [{ id: 'added', label: 'Recently added' }, { id: 'name', label: 'Name' }, { id: 'grade', label: 'Grade' }];

export default function PokemonCardPanel({ baseCurrency }: { baseCurrency: string }) {
  const [store, setStore] = useState<Awaited<ReturnType<typeof openPokemonCardStore>> | null>(null);
  const [cards, setCards] = useState<PokemonTrackedCard[]>([]);
  const [notice, setNotice] = useState('Loading your collection…');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<PokemonTrackedCard | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [sort, setSort] = useState('added');
  const [showRecorded, setShowRecorded] = useState(false);
  const [priceTick, setPriceTick] = useState(0); // re-read tile prices after the market panel fetches
  const [urls, setUrls] = useState<Record<string, string>>({}); // photo path -> signed link or local preview
  const requested = useRef(new Set<string>());
  const uploads = useRef<string[]>([]); // photos uploaded while the open form is unsaved
  const [fx, setFx] = useState<Fx>(() => ({ currency: baseCurrency, ...fallbackRate(baseCurrency) }));
  useEffect(() => { let active = true; fetchUsdRate(baseCurrency).then(rate => { if (active) setFx({ currency: baseCurrency, ...rate }); }); return () => { active = false; }; }, [baseCurrency]);

  // The daily price pipeline: when the collection opens, refresh matched cards not yet fetched
  // today, one at a time and at most 10. The server's ledger refuses anything past the free budget
  // and answers repeats from the stored history at no cost.
  const refreshed = useRef(false);
  useEffect(() => {
    if (!store || refreshed.current) return;
    refreshed.current = true;
    const today = new Date().toISOString().slice(0, 10);
    const due = cards.filter(card => card.ppt && cachedPptPrices(card)?.cachedOn !== today).slice(0, 10);
    void (async () => { for (const card of due) { try { await fetchPptPrices(card); setPriceTick(n => n + 1); } catch { break; } } })();
  }, [store]);

  // Sign links for photos not shown yet. Signed links last an hour - longer than a typical visit.
  const missing = [...cards, ...(draft ? [draft] : [])].flatMap(card => (card.photos || []).map(photo => photo.path)).filter(path => !requested.current.has(path));
  useEffect(() => {
    if (!missing.length) return;
    missing.forEach(path => requested.current.add(path));
    slabPhotoUrls(missing).then(found => setUrls(current => ({ ...found, ...current }))).catch(e => setError(e instanceof Error ? e.message : 'Could not load your card photos.'));
  }, [missing.join('|')]);

  useEffect(() => {
    let active = true;
    openPokemonCardStore().then(result => { if (active) { setStore(result); setCards(result.cards); setNotice(result.notice); } }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);

  function openForm(card: PokemonTrackedCard) { uploads.current = []; setDraft({ ...card }); setError(''); }
  // Cancel discards this form's uploads; Save also deletes the saved photos it replaced or removed.
  function closeForm(saved?: PokemonTrackedCard) {
    const previous = cards.find(c => c.id === (saved || draft)?.id)?.photos?.map(photo => photo.path) || [];
    const keep = new Set(saved ? saved.photos?.map(photo => photo.path) : previous);
    void removeSlabPhotos([...uploads.current, ...previous].filter(path => !keep.has(path)));
    uploads.current = [];
    setDraft(null);
  }
  async function persist(next: PokemonTrackedCard[]) {
    if (!store || busy) return false;
    setBusy(true); setError('');
    try { const message = await store.save(next); setCards(next); setNotice(message); return true; }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save cards.'); return false; }
    finally { setBusy(false); }
  }
  async function remove(card: PokemonTrackedCard) {
    if (!window.confirm(`Delete ${card.name} and its price history?`)) return;
    if (await persist(cards.filter(c => c.id !== card.id))) { void removeSlabPhotos((card.photos || []).map(photo => photo.path)); setOpenId(null); }
  }
  function backup() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(cards, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `pokemon-cards-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = cards.filter(card => `${card.name} ${card.set} ${card.number} ${card.language} ${card.certificate}`.toLowerCase().includes(q)
      && (filter === 'All' || (filter === 'PSA' ? card.grade !== 'Raw' : card.grade === 'Raw')));
    if (sort === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'grade') return [...list].sort((a, b) => gradeValue(b.grade) - gradeValue(a.grade));
    return [...list].reverse(); // cards are appended as they are added
  }, [cards, query, filter, sort]);
  // Live value per card in USD (PokemonPriceTracker), for tiles and totals.
  const values = useMemo(() => Object.fromEntries(cards.map(card => [card.id, latestOwnedPoint(card)?.amount ?? null])), [cards, priceTick]);
  const prices = useMemo(() => Object.fromEntries(cards.map(card => {
    if (values[card.id] !== null) return [card.id, formatMoney(values[card.id]!, fx)];
    const quote = cachedOwnedQuote(card);
    return [card.id, quote ? money(quote.amount, quote.currency) : null];
  })), [cards, values, fx]);
  const slabs = cards.filter(card => card.grade !== 'Raw');
  const total = (list: PokemonTrackedCard[]) => list.reduce((sum, card) => sum + (values[card.id] ?? 0), 0);
  const slabTotal = total(slabs);
  const collectionTotal = total(cards);
  const priced = cards.filter(card => values[card.id] !== null).length;
  const slabsPriced = slabs.filter(card => values[card.id] !== null).length;

  const openIndex = visible.findIndex(card => card.id === openId);
  const open = openIndex >= 0 ? visible[openIndex] : null;
  const step = (by: number) => { if (open && visible.length > 1) { setOpenId(visible[(openIndex + by + visible.length) % visible.length].id); setShowRecorded(false); } };
  const closeDetail = () => { setOpenId(null); setShowRecorded(false); setPriceTick(n => n + 1); };

  return <section className="space-y-5 rounded-3xl border border-border bg-surface p-4 text-textMain sm:p-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-xl font-extrabold">My card collection</h2>
        <p className="mt-1 text-sm text-secondary">{cards.length} {cards.length === 1 ? 'card' : 'cards'}{slabs.length ? ` · ${slabs.length} graded` : ''} · <span role="status">{notice}</span></p>
      </div>
      <div className="flex gap-2">
        <button className={button} onClick={backup} disabled={!cards.length} title="Download a JSON backup"><Download size={15} /><span className="hidden sm:inline">Backup</span></button>
        <button className={`${button} border-primary bg-primary text-white hover:opacity-90`} disabled={!store || busy} onClick={() => openForm(blankCard())}><Plus size={15} />Add card</button>
      </div>
    </div>

    {cards.length > 0 && <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-2xl border border-border bg-background p-4 sm:col-span-2">
        <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Slabs value</p>
        <p className="mt-1 text-3xl font-extrabold tabular-nums">{formatMoney(slabTotal, fx)}</p>
        <p className="mt-1 text-xs text-secondary">{slabs.length ? `${slabsPriced} of ${slabs.length} slabs priced` : 'No graded cards yet'}{slabsPriced < slabs.length ? ' - open a slab to connect its live price' : ''}{fx.currency !== 'USD' ? ` · US$${slabTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : ''}</p>
      </div>
      <div className="rounded-2xl border border-border bg-background p-4">
        <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Whole collection</p>
        <p className="mt-1 text-xl font-extrabold tabular-nums">{formatMoney(collectionTotal, fx)}</p>
        <p className="mt-1 text-xs text-secondary">{priced} of {cards.length} priced · {fx.currency}{fx.currency !== 'USD' && !fx.live ? ' (fixed rate)' : ''}</p>
      </div>
    </div>}

    <PokemonCollectionCharts cards={cards} values={values} fx={fx} priceTick={priceTick} />

    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[180px] flex-1">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary" />
        <input className={`${input} pl-8`} aria-label="Search your cards" placeholder="Search name, set, number or cert" value={query} onChange={e => setQuery(e.target.value)} />
      </div>
      <div className="flex gap-1 rounded-xl border border-border bg-background p-1" role="group" aria-label="Show">
        {FILTERS.map(option => <button key={option.id} type="button" aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${filter === option.id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{option.label}</button>)}
      </div>
      <select className={`${input} !w-auto text-xs font-semibold`} aria-label="Sort cards" value={sort} onChange={e => setSort(e.target.value)}>
        {SORTS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </div>

    {error && !draft && <p role="alert" className="text-sm text-red-500">{error}</p>}

    {visible.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
      {visible.map(card => <CardTile key={card.id} card={card} urls={urls} price={prices[card.id]} onOpen={() => setOpenId(card.id)} />)}
    </div> : <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-secondary">
      {cards.length ? 'No cards match.' : <>Your collection is empty. <button type="button" className="font-bold text-primary" onClick={() => openForm(blankCard())}>Add your first card</button></>}
    </div>}

    <p className="text-[11px] text-secondary">Market prices are reference quotes from free sources. They don't change your portfolio total or net worth.</p>

    {open && !draft && <Modal title={open.name} wide onClose={closeDetail}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Card {openIndex + 1} of {visible.length}</p>
          <h3 className="truncate text-base font-extrabold sm:text-lg">{open.name}</h3>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {visible.length > 1 && <><button type="button" className={iconButton} aria-label="Previous card" onClick={() => step(-1)}><ChevronLeft size={18} /></button><button type="button" className={iconButton} aria-label="Next card" onClick={() => step(1)}><ChevronRight size={18} /></button></>}
          <button type="button" className={iconButton} aria-label="Close" onClick={closeDetail}><X size={18} /></button>
        </div>
      </div>
      <div className="grid gap-6 overflow-y-auto p-4 sm:p-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]"
        onKeyDown={e => { if ((e.target as HTMLElement).closest('input,textarea,select')) return; if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); }}>
        <SlabViewer card={open} urls={urls} />
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <GradeBadge grade={open.grade} />
              <p className="text-sm text-secondary">{[open.set, open.number && `#${open.number}`, open.language].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="flex gap-2">
              <button disabled={busy} className={button} onClick={() => openForm(open)}><Pencil size={14} />Edit</button>
              <button disabled={busy} className={`${button} text-red-500`} aria-label={`Delete ${open.name}`} onClick={() => void remove(open)}><Trash2 size={14} /></button>
            </div>
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 rounded-2xl border border-border bg-background p-3 text-xs">
            {open.certificate && <><dt className="text-secondary">PSA cert</dt><dd><a className="inline-flex items-center gap-1 font-semibold text-primary hover:underline" href={psaCertUrl(open.certificate)} target="_blank" rel="noopener noreferrer">{open.certificate}<ExternalLink size={11} /></a></dd></>}
            {open.rarity && <><dt className="text-secondary">Rarity</dt><dd className="font-semibold">{open.rarity}</dd></>}
            {open.englishSpeciesName && <><dt className="text-secondary">English name</dt><dd className="font-semibold">{open.englishSpeciesName}</dd></>}
            {safeMarketUrl(open.catalogSourceUrl || '') && <><dt className="text-secondary">Catalog</dt><dd><a className="text-primary hover:underline" href={safeMarketUrl(open.catalogSourceUrl || '')} target="_blank" rel="noopener noreferrer">Card identity source</a></dd></>}
            {open.notes && <><dt className="text-secondary">Notes</dt><dd className="whitespace-pre-wrap">{open.notes}</dd></>}
          </dl>
          <PokemonPptPrices key={open.id} card={open} fx={fx} onPrices={() => setPriceTick(n => n + 1)}
            onMatch={match => persist(cards.map(c => c.id === open.id ? { ...c, ppt: match || undefined } : c))} />
          <details className="rounded-2xl border border-border">
            <summary className="cursor-pointer select-none px-4 py-3 text-xs font-bold text-secondary">Other free sources</summary>
            <div className="px-2 pb-2"><PokemonMarketPanel key={open.id} card={open} /></div>
          </details>
          <RecordedPrices card={open} open={showRecorded} onToggle={() => setShowRecorded(value => !value)} busy={busy}
            onDelete={id => { if (window.confirm('Delete this price observation?')) void persist(cards.map(c => c.id === open.id ? { ...c, prices: c.prices.filter(item => item.id !== id) } : c)); }} />
        </div>
      </div>
    </Modal>}

    {draft && <Modal title={cards.some(c => c.id === draft.id) ? 'Edit card' : 'Add a card'} dismissible={false} onClose={() => closeForm()}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h3 className="text-base font-bold">{cards.some(c => c.id === draft.id) ? 'Edit card' : 'Add a card'}</h3>
        <button type="button" disabled={busy} onClick={() => closeForm()} aria-label="Close form" className={iconButton}><X size={18} /></button>
      </div>
      <form className="space-y-4 overflow-y-auto p-5" onSubmit={async e => {
        e.preventDefault(); const raw = draft.grade === 'Raw';
        const clean = { ...draft, name: draft.name.trim(), set: draft.set.trim(), certificate: raw ? '' : draft.certificate.trim(), photos: (draft.photos || []).filter(photo => !raw || photo.slot === 'front' || photo.slot === 'back') };
        if (!clean.name || !clean.set) { setError('Enter a card name and set.'); return; }
        if (clean.certificate && !/^\d{5,12}$/.test(clean.certificate)) { setError('The PSA certificate number is the 5-12 digits printed on the label.'); return; }
        if (await persist(cards.some(c => c.id === clean.id) ? cards.map(c => c.id === clean.id ? clean : c) : [...cards, clean])) closeForm(clean);
      }}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Grade"><select className={input} value={draft.grade} onChange={e => setDraft({ ...draft, grade: e.target.value as PokemonTrackedCard['grade'] })}>{CARD_GRADES.map(g => <option key={g} value={g}>{g === 'Raw' ? 'Raw / ungraded' : g}</option>)}</select></Field>
          {draft.grade !== 'Raw' && <div className="sm:col-span-2"><Field label="PSA certificate number">
            <input inputMode="numeric" className={input} value={draft.certificate} placeholder="e.g. 170066420" onChange={e => setDraft({ ...draft, certificate: e.target.value.replace(/\D/g, '') })} />
          </Field></div>}
        </div>
        <p className="text-xs text-secondary">{draft.grade === 'Raw' ? 'Choose the card below, or enter its details if the catalog is missing it.' : 'Pick the card from the catalog below so prices match the exact printing. PSA no longer offers public lookups, so check the cert on PSA\'s site after saving.'}</p>
        <PokemonCardPicker key={draft.id} card={draft} onChange={patch => setDraft(current => current ? { ...current, ...patch } : current)} />
        <SlabPhotoFields card={draft} urls={urls}
          onUploaded={(photo, preview) => { uploads.current.push(photo.path); requested.current.add(photo.path); setUrls(current => ({ ...current, [photo.path]: preview })); setDraft(current => current && { ...current, photos: [...(current.photos || []).filter(p => p.slot !== photo.slot), photo] }); }}
          onRemove={slot => setDraft(current => current && { ...current, photos: (current.photos || []).filter(p => p.slot !== slot) })} />
        <Field label="Notes"><textarea className={input} value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} placeholder="e.g. Near mint, reverse holo, first edition" /></Field>
        {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button disabled={busy} className={button} type="button" onClick={() => closeForm()}>Cancel</button>
          <button disabled={busy} className={`${button} border-primary bg-primary text-white hover:opacity-90`} type="submit">{busy ? 'Saving…' : 'Save card'}</button>
        </div>
      </form>
    </Modal>}
  </section>;
}

// Prices entered by hand before automatic quotes existed. Shown only when a card has some.
function RecordedPrices({ card, open, onToggle, onDelete, busy }: { card: PokemonTrackedCard; open: boolean; onToggle: () => void; onDelete: (id: string) => void; busy: boolean }) {
  if (!card.prices.length) return null;
  const groups = new Map<string, PokemonPrice[]>();
  latestPokemonPrices(card.prices).forEach(p => { const key = `${p.grade} · ${p.currency} · ${p.kind}`; groups.set(key, [...(groups.get(key) || []), p]); });
  return <div className="space-y-3 rounded-2xl border border-border p-4">
    <button type="button" className="text-xs font-bold text-primary" aria-expanded={open} onClick={onToggle}>{open ? 'Hide' : 'Show'} prices you recorded ({card.prices.length})</button>
    {open && <>
      <div className="grid gap-3 sm:grid-cols-2">{[...groups].map(([key, list]) => {
        const values = list.map(p => p.amount);
        return <div key={key} className="rounded-xl border border-border bg-background p-3"><p className="text-xs font-bold text-secondary">{key}</p><p className="mt-1 font-bold">{money(Math.min(...values), list[0].currency)}{Math.max(...values) !== Math.min(...values) && ` – ${money(Math.max(...values), list[0].currency)}`}</p></div>;
      })}</div>
      <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="text-secondary">{['Date', 'Source', 'Grade', 'Type', 'Price', ''].map((h, i) => <th key={i} className="p-2">{h}</th>)}</tr></thead><tbody>
        {[...card.prices].sort((a, b) => b.date.localeCompare(a.date)).map(p => <tr key={p.id} className="border-t border-border"><td className="whitespace-nowrap p-2">{p.date}</td><td className="p-2">{safeMarketUrl(p.url) ? <a className="text-primary underline" href={safeMarketUrl(p.url)} target="_blank" rel="noopener noreferrer">{p.source}</a> : p.source}</td><td className="whitespace-nowrap p-2">{p.grade}</td><td className="p-2">{p.kind}</td><td className="whitespace-nowrap p-2">{money(p.amount, p.currency)}</td><td className="p-2"><button className="text-red-500" disabled={busy} aria-label={`Delete ${p.source} ${p.grade} price from ${p.date}`} onClick={() => onDelete(p.id)}><Trash2 size={13} /></button></td></tr>)}
      </tbody></table></div>
    </>}
  </div>;
}
