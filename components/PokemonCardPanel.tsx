import React, { useEffect, useMemo, useRef, useState } from 'react';
import PokemonRising from './PokemonRising';
import { ChartPie, TrendingUp, ChevronLeft, ChevronRight, Download, ExternalLink, LayoutGrid, Library, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { CARD_GRADES, copyToRemove, isPlainCopy, latestPokemonPrices, safeMarketUrl, type PokemonTrackedCard, type PokemonPrice } from '../services/pokemonCardService';
import { openPokemonCardStore } from '../services/pokemonCardStorage';
import { removeSlabPhotos, slabPhotoUrls } from '../services/pokemonPhotoService';
import { dailyRawHistory } from '../services/pokemonSetPrices';
import { fetchPokemonMarket, freeMarketDue, marketIdentityKey, readMarketSnapshots, saveMarketSnapshot } from '../services/pokemonMarketService';
import { findCardPictures } from '../services/pokemonCatalogService';
import { cachedPptPrices, fetchPptPrices, latestOwnedPoint, priceTrend } from '../services/pptPriceService';
import { loadPptPrices } from '../services/pptPriceStore';
import { fallbackRate, fetchUsdRate } from '../services/fxService';
import PokemonPptPrices, { formatMoney, type Fx } from './PokemonPptPrices';
import { VariantField } from './PokemonVariant';
import PokemonCardPicker from './PokemonCardPicker';
import { PokemonSetsView } from './PokemonSetsView';
import { PokemonSetDetail } from './PokemonSetDetail';
import { announcePokemonCards, useCardValuation } from './usePokemonCollectionValue';
import { SET_LANGUAGES, languageShort, setGroupKey, type SetInfo } from '../services/pokemonSetInfo';
import PokemonMarketPanel from './PokemonMarketPanel';
import { PokemonCollectionCharts } from './PokemonCollectionCharts';
import { CardTile, GradeBadge, Modal, SlabPhotoFields, SlabViewer, psaCertUrl } from './PokemonSlabPhotos';

const input = 'w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-textMain';
const button = 'inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-bold hover:border-primary disabled:opacity-40';
const iconButton = 'rounded-full p-2 text-secondary hover:bg-background hover:text-textMain disabled:opacity-30';
const money = (value: number, currency: string) => `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${currency}`;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const blankCard = (): PokemonTrackedCard => ({ id: crypto.randomUUID(), addedAt: new Date().toISOString(), name: '', set: '', number: '', language: '', grade: 'Raw', certificate: '', notes: '', prices: [] });
const gradeValue = (grade: string) => grade === 'Raw' ? 0 : Number(grade.replace('PSA ', ''));
const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => <label className="grid gap-1 text-xs font-bold text-secondary">{label}{children}</label>;
const FILTERS = [{ id: 'All', label: 'All' }, { id: 'PSA', label: 'Slabs' }, { id: 'Raw', label: 'Raw' }];
const SORTS = [{ id: 'added', label: 'Recently added' }, { id: 'name', label: 'Name' }, { id: 'grade', label: 'Grade' }, { id: 'value', label: 'Value' }];
const SET_SORTS = [{ id: 'release', label: 'Newest set' }, { id: 'progress', label: 'Most complete' }, { id: 'value', label: 'Value' }, { id: 'name', label: 'Name' }];

async function cacheDailyQuotes(card: PokemonTrackedCard) {
  const [daily, previous] = await dailyRawHistory(card);
  if (!daily) return false;
  const history = readMarketSnapshots(card);
  const last = history[0];
  try {
    if (!last || last.fetchedAt < daily.fetchedAt || !last.quotes.some(q => q.grade === 'Raw')) {
      saveMarketSnapshot(card, daily);
    }
    // Preserve any actual quote already recorded for that day.
    if (previous && !history.some(entry => entry.fetchedAt.slice(0, 10) === previous.fetchedAt.slice(0, 10))) {
      saveMarketSnapshot(card, previous);
    }
  } catch { /* device storage full */ }
  return true;
}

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
  const [view, setView] = useState<'overview' | 'cards' | 'sets' | 'rising'>('overview');
  const [setsSort, setSetsSort] = useState('release');
  const [language, setLanguage] = useState('All');
  const [chosenSet, setChosenSet] = useState('All');
  const [setsLanguage, setSetsLanguage] = useState('');
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [openSet, setOpenSet] = useState<{ language: string; info: SetInfo } | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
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
    void (async () => {
      // Bring back saved prices first, so only cards that still need one are fetched.
      await loadPptPrices(cards);
      setPriceTick(n => n + 1);
      const today = new Date().toISOString().slice(0, 10);
      const due = cards.filter(card => card.ppt && cachedPptPrices(card)?.cachedOn !== today).slice(0, 10);
      void (async () => { for (const card of due) { try { await fetchPptPrices(card); setPriceTick(n => n + 1); } catch { break; } } })();
      // Copies share one history. Bulk quotes cover the whole collection in at most
      // two downloads. Only misses and slabs need individual requests.
      const unique = new Map<string, { raw?: PokemonTrackedCard; slab?: PokemonTrackedCard }>();
      for (const card of cards) {
        if (!card.name || latestOwnedPoint(card)) continue;
        const key = marketIdentityKey(card);
        const group = unique.get(key) || {};
        if (card.grade === 'Raw') group.raw = card;
        else group.slab = card;
        unique.set(key, group);
      }
      void (async () => {
        const pending = await Promise.all([...unique.values()].map(async ({ raw, slab }) => {
          const daily = raw && await cacheDailyQuotes(raw);
          const fallback = slab || (!daily && raw);
          return fallback && freeMarketDue(fallback) ? fallback : null;
        }));
        setPriceTick(n => n + 1);
        const queue = pending.filter((card): card is PokemonTrackedCard => !!card)
          .map(card => ({ card, last: readMarketSnapshots(card)[0]?.fetchedAt || '' }))
          .sort((a, b) => a.last.localeCompare(b.last));
        for (const { card } of queue) {
          try {
            saveMarketSnapshot(card, await fetchPokemonMarket(card, AbortSignal.timeout(15000)));
            setPriceTick(n => n + 1);
          } catch { /* retry on next visit */ }
        }
      })();
    })();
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
    openPokemonCardStore(message => { if (active) setNotice(message); }).then(result => { if (active) { cardsRef.current = result.cards; setStore(result); setCards(result.cards); setNotice(result.notice); } }).catch(e => { if (active) setError(e.message); });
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
  async function persist(update: (latest: PokemonTrackedCard[]) => PokemonTrackedCard[]) {
    if (!store || busy) return false;
    setBusy(true); setError('');
    const task = addQueue.current.then(async () => {
      const next = update(cardsRef.current);
      const message = await store.save(next);
      cardsRef.current = next;
      setCards(next);
      setNotice(message);
    });
    addQueue.current = task.catch(() => {});
    try { await task; return true; }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save cards.'); return false; }
    finally { setBusy(false); }
  }
  // + on a set page: add a raw copy at once. Adds queue up so quick taps never overwrite each other,
  // and each new card gets its free-source price straight away.
  const cardsRef = useRef(cards);
  const addQueue = useRef(Promise.resolve());
  const pricing = useRef(new Set<string>());
  function priceAddedCard(card: PokemonTrackedCard) {
    const key = marketIdentityKey(card);
    if (pricing.current.has(key) || (!freeMarketDue(card) && readMarketSnapshots(card)[0]?.quotes.some(q => q.grade === card.grade))) return;
    pricing.current.add(key);
    cacheDailyQuotes(card).then(async cached => {
      if (!cached) saveMarketSnapshot(card, await fetchPokemonMarket(card, AbortSignal.timeout(15000)));
      setPriceTick(n => n + 1);
    })
      .catch(() => { /* A later refresh can retry without interrupting the save. */ })
      .finally(() => pricing.current.delete(key));
  }
  function quickAdd(card: PokemonTrackedCard) {
    addQueue.current = addQueue.current.then(async () => {
      if (!store) return;
      const next = [...cardsRef.current, card];
      try { const message = await store.save(next); cardsRef.current = next; setCards(next); setNotice(message); }
      catch (e) { setError(e instanceof Error ? e.message : 'Could not save the card.'); return; }
      priceAddedCard(card);
    });
  }
  // Once per visit: catalog pictures for saved cards that have none, saved onto the cards (in the same
  // queue as quick adds, so nothing is overwritten).
  const pictured = useRef(false);
  useEffect(() => {
    if (!store || pictured.current) return;
    pictured.current = true;
    const wanted = cardsRef.current.filter(card => !card.imageUrl && card.catalogId && card.catalogSetId);
    if (!wanted.length) return;
    void findCardPictures(wanted).then(found => {
      if (!Object.keys(found).length) return;
      addQueue.current = addQueue.current.then(async () => {
        const next = cardsRef.current.map(card => found[card.id] && !card.imageUrl ? { ...card, imageUrl: found[card.id] } : card);
        if (next.every((card, i) => card === cardsRef.current[i])) return;
        try { const message = await store.save(next); cardsRef.current = next; setCards(next); setNotice(message); }
        catch { /* tried again next visit */ }
      });
    });
  }, [store]);
  // - on a set page: remove one copy. It shares the add queue and picks the copy when its turn
  // comes, so quick taps each take a different one. Anything but a plain raw copy asks first.
  function quickRemove(ids: string[]) {
    addQueue.current = addQueue.current.then(async () => {
      if (!store) return;
      const card = copyToRemove(cardsRef.current.filter(c => ids.includes(c.id)));
      if (!card) return;
      if (!isPlainCopy(card) && !window.confirm(`Delete your ${card.grade === 'Raw' ? 'raw' : card.grade} ${card.name}, with its photos, notes and recorded prices?`)) return;
      const next = cardsRef.current.filter(c => c.id !== card.id);
      try { const message = await store.save(next); cardsRef.current = next; setCards(next); setNotice(message); }
      catch (e) { setError(e instanceof Error ? e.message : 'Could not remove the card.'); return; }
      void removeSlabPhotos((card.photos || []).map(photo => photo.path));
    });
  }
  async function remove(card: PokemonTrackedCard) {
    if (!window.confirm(`Delete ${card.name} and its price history?`)) return;
    if (await persist(cards => cards.filter(c => c.id !== card.id))) { void removeSlabPhotos((card.photos || []).map(photo => photo.path)); setOpenId(null); }
  }
  function backup() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(cards, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `pokemon-cards-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Value per card in USD for tiles, totals and charts: PokemonPriceTracker for the owned grade,
  // else the free sources (raw cards mostly), converted at live rates where available.
  const { valued, values } = useCardValuation(cards, fx, priceTick);
  // Let the collection-value chart in Investments follow along.
  useEffect(() => { if (store) announcePokemonCards(cards); }, [store, cards, priceTick]);
  const trends = useMemo(() => Object.fromEntries(cards.map(card => [card.id, priceTrend(valued[card.id].points, card.grade)])), [cards, valued]);
  const prices = useMemo(() => Object.fromEntries(cards.map(card => [card.id, values[card.id] !== null ? formatMoney(values[card.id]!, fx) : null])), [cards, values, fx]);

  // Filters: search, grade and language apply to both views; the set filter narrows the card grid
  // (the Sets view is the way to pick one).
  const languages = useMemo(() => [...new Set(cards.map(card => card.language).filter(Boolean))].sort(), [cards]);
  const currentLanguage = language === 'All' || languages.includes(language) ? language : 'All';
  // The Sets view always shows one language: the main printings plus any you own, defaulting to
  // the language most of your cards are in.
  const setsTabs = useMemo(() => SET_LANGUAGES.filter(name => ['English', 'Japanese', 'Simplified Chinese', 'Traditional Chinese'].includes(name) || languages.includes(name)), [languages]);
  const mostOwned = useMemo(() => { const counts = new Map<string, number>(); cards.forEach(card => counts.set(card.language, (counts.get(card.language) || 0) + 1)); return [...counts].filter(([name]) => setsTabs.includes(name)).sort((a, b) => b[1] - a[1])[0]?.[0] || 'English'; }, [cards, setsTabs]);
  const currentSetsLanguage = setsTabs.includes(setsLanguage) ? setsLanguage : currentLanguage !== 'All' && setsTabs.includes(currentLanguage) ? currentLanguage : mostOwned;
  const tabLanguages = view === 'sets' ? setsTabs : ['All', ...languages];
  const activeLanguage = view === 'sets' ? currentSetsLanguage : currentLanguage;
  const byGrade = useMemo(() => cards.filter(card => filter === 'All' || (filter === 'PSA' ? card.grade !== 'Raw' : card.grade === 'Raw')), [cards, filter]);
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter(card => `${card.name} ${card.englishSpeciesName || ''} ${card.set} ${card.number} ${card.language} ${card.variant || ''} ${card.certificate}`.toLowerCase().includes(q)
      && (filter === 'All' || (filter === 'PSA' ? card.grade !== 'Raw' : card.grade === 'Raw'))
      && (currentLanguage === 'All' || card.language === currentLanguage));
  }, [cards, query, filter, currentLanguage]);
  const setOptions = useMemo(() => {
    const options = new Map<string, { key: string; label: string; count: number }>();
    cards.filter(card => currentLanguage === 'All' || card.language === currentLanguage).forEach(card => {
      const key = setGroupKey(card);
      const option = options.get(key) || { key, label: `${card.set || 'Unknown set'}${currentLanguage === 'All' && languages.length > 1 ? ` (${languageShort(card.language)})` : ''}`, count: 0 };
      option.count += 1; options.set(key, option);
    });
    return [...options.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [cards, currentLanguage, languages.length]);
  const currentSet = chosenSet === 'All' || setOptions.some(option => option.key === chosenSet) ? chosenSet : 'All';
  const visible = useMemo(() => {
    const list = matching.filter(card => currentSet === 'All' || setGroupKey(card) === currentSet);
    if (sort === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'value') return [...list].sort((a, b) => (values[b.id] ?? -1) - (values[a.id] ?? -1));
    if (sort === 'grade') return [...list].sort((a, b) => gradeValue(b.grade) - gradeValue(a.grade));
    return [...list].reverse(); // cards are appended as they are added
  }, [matching, currentSet, sort, values]);
  const filtersActive = Boolean(query.trim()) || filter !== 'All' || currentLanguage !== 'All' || currentSet !== 'All';
  const clearFilters = () => { setQuery(''); setFilter('All'); setLanguage('All'); setChosenSet('All'); };
  const slabs = cards.filter(card => card.grade !== 'Raw');
  const total = (list: PokemonTrackedCard[]) => list.reduce((sum, card) => sum + (values[card.id] ?? 0), 0);
  const slabTotal = total(slabs);
  const collectionTotal = total(cards);
  const priced = cards.filter(card => values[card.id] !== null).length;
  const slabsPriced = slabs.filter(card => values[card.id] !== null).length;

  const detailCards = view === 'cards' ? visible : cards;
  const openIndex = detailCards.findIndex(card => card.id === openId);
  const open = openIndex >= 0 ? detailCards[openIndex] : null;
  const step = (by: number) => { if (open && detailCards.length > 1) { setOpenId(detailCards[(openIndex + by + detailCards.length) % detailCards.length].id); setShowRecorded(false); } };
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

    <div className="grid grid-cols-2 gap-1 sm:flex rounded-xl border border-border bg-background p-1" role="group" aria-label="Card tracker">
      {([['overview', 'Overview', ChartPie], ['cards', 'Cards', LayoutGrid], ['sets', 'Sets', Library], ['rising', 'Rising', TrendingUp]] as const).map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => { setView(id); setOpenSet(null); }}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${view === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}><Icon size={13} />{label}</button>)}
    </div>

    {error && !draft && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {view === 'rising' && <PokemonRising cards={cards} valued={valued} fx={fx} onOpen={setOpenId} />}
    {view === 'overview' && (cards.length ? <>
    <div className="grid gap-3 sm:grid-cols-3">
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
    </div>

    <PokemonCollectionCharts cards={cards} values={values} fx={fx} pointsFor={card => valued[card.id]?.points || []} />

    </> : <p className="text-sm text-secondary">Add a card to see your collection breakdown.</p>)}
    {(view === 'cards' || view === 'sets') && <>
    <div ref={toolbar} className="space-y-3 rounded-2xl border border-border bg-surface p-3 shadow-sm sm:p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {tabLanguages.length > 1 && <div className="-mx-1 flex min-w-0 gap-1 overflow-x-auto px-1 sm:justify-end [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Language">
          {tabLanguages.map(name => { const active = name === activeLanguage; return <button key={name} type="button" role="tab" aria-selected={active}
            onClick={() => { if (view === 'sets') { setSetsLanguage(name); setOpenSet(null); } else { setLanguage(name); setChosenSet('All'); } }}
            className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-bold transition ${active ? 'bg-primary text-white shadow-sm' : 'bg-background text-secondary hover:text-textMain'}`}>{name === 'All' ? 'All languages' : name}</button>; })}
        </div>}
      </div>
      {!(view === 'sets' && openSet) && <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary" />
          <input className={`${input} pl-8`} aria-label={view === 'sets' ? 'Search sets' : 'Search your cards'} placeholder={view === 'sets' ? 'Search sets or your cards in them' : 'Search name, set, number or cert'} value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <div className="flex gap-1 rounded-xl border border-border bg-background p-1" role="group" aria-label="Grade">
          {FILTERS.map(option => <button key={option.id} type="button" aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${filter === option.id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{option.label}</button>)}
        </div>
        {view === 'sets' && <div className="flex gap-1 rounded-xl border border-border bg-background p-1" role="group" aria-label="Which sets">
          {([[false, 'All sets'], [true, 'My sets']] as const).map(([value, label]) => <button key={label} type="button" aria-pressed={ownedOnly === value} onClick={() => setOwnedOnly(value)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${ownedOnly === value ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{label}</button>)}
        </div>}
        {view === 'cards' && setOptions.length > 1 && <select className={`${input} !w-auto max-w-[16rem] truncate text-xs font-semibold`} aria-label="Filter by set" value={currentSet} onChange={e => setChosenSet(e.target.value)}>
          <option value="All">All sets ({setOptions.length})</option>
          {setOptions.map(option => <option key={option.key} value={option.key}>{option.label} · {option.count}</option>)}
        </select>}
        <select className={`${input} !w-auto text-xs font-semibold`} aria-label={view === 'sets' ? 'Sort sets' : 'Sort cards'} value={view === 'sets' ? setsSort : sort} onChange={e => view === 'sets' ? setSetsSort(e.target.value) : setSort(e.target.value)}>
          {(view === 'sets' ? SET_SORTS : SORTS).map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </div>}
      {view === 'cards' && <div className="flex items-center justify-between gap-2 text-xs text-secondary">
        <span>{visible.length === cards.length ? `${cards.length} cards` : `${visible.length} of ${cards.length} cards`}</span>
        {filtersActive && <button type="button" className="font-bold text-primary" onClick={clearFilters}>Clear filters</button>}
      </div>}
    </div>

    {view === 'sets' && openSet ? <PokemonSetDetail key={`${openSet.language}|${openSet.info.id}`} language={openSet.language} info={openSet.info} cards={cards} values={values} fx={fx}
      onBack={() => setOpenSet(null)} onQuickAdd={quickAdd} onQuickRemove={quickRemove} onOpenCard={id => setOpenId(id)} onAddWithDetails={card => openForm(card)} />
    : view === 'sets' ? <PokemonSetsView cards={byGrade} values={values} fx={fx} language={activeLanguage} query={query} sort={setsSort} ownedOnly={ownedOnly}
      onOpenSet={info => { setOpenSet({ language: activeLanguage, info }); window.scrollTo({ top: Math.max(0, (toolbar.current?.getBoundingClientRect().top ?? 0) + window.scrollY - 16), behavior: 'smooth' }); }} />
    : visible.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
      {visible.map(card => <CardTile key={card.id} card={card} urls={urls} price={prices[card.id]} trend={trends[card.id]} onOpen={() => setOpenId(card.id)} />)}
    </div> : <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-secondary">
      {cards.length ? 'No cards match.' : <>Your collection is empty. <button type="button" className="font-bold text-primary" onClick={() => openForm(blankCard())}>Add your first card</button></>}
    </div>}

    </>}
    <p className="text-[11px] text-secondary">Market prices are reference quotes from free sources. They don't change your portfolio total or net worth.</p>

    {open && !draft && <Modal title={open.name} wide onClose={closeDetail}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Card {openIndex + 1} of {detailCards.length}</p>
          <h3 className="truncate text-base font-extrabold sm:text-lg">{open.name}</h3>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {detailCards.length > 1 && <><button type="button" className={iconButton} aria-label="Previous card" onClick={() => step(-1)}><ChevronLeft size={18} /></button><button type="button" className={iconButton} aria-label="Next card" onClick={() => step(1)}><ChevronRight size={18} /></button></>}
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
            <dt className="text-secondary">Variant</dt><dd className="break-words font-semibold">{open.variant || 'Unspecified'}</dd>
            {open.rarity && <><dt className="text-secondary">Rarity</dt><dd className="font-semibold">{open.rarity}</dd></>}
            {open.englishSpeciesName && <><dt className="text-secondary">English name</dt><dd className="font-semibold">{open.englishSpeciesName}</dd></>}
            {safeMarketUrl(open.catalogSourceUrl || '') && <><dt className="text-secondary">Catalog</dt><dd><a className="text-primary hover:underline" href={safeMarketUrl(open.catalogSourceUrl || '')} target="_blank" rel="noopener noreferrer">Card identity source</a></dd></>}
            {open.notes && <><dt className="text-secondary">Notes</dt><dd className="whitespace-pre-wrap">{open.notes}</dd></>}
          </dl>
          <PokemonPptPrices key={open.id} card={open} fx={fx} onPrices={() => setPriceTick(n => n + 1)}
            onMatch={match => persist(cards => cards.map(c => c.id === open.id ? { ...c, ppt: match || undefined } : c))} />
          <details className="rounded-2xl border border-border">
            <summary className="cursor-pointer select-none px-4 py-3 text-xs font-bold text-secondary">Other free sources</summary>
            <div className="px-2 pb-2"><PokemonMarketPanel key={open.id} card={open} fx={fx} onPrices={() => setPriceTick(n => n + 1)} /></div>
          </details>
          <RecordedPrices card={open} open={showRecorded} onToggle={() => setShowRecorded(value => !value)} busy={busy}
            onDelete={id => { if (window.confirm('Delete this price observation?')) void persist(cards => cards.map(c => c.id === open.id ? { ...c, prices: c.prices.filter(item => item.id !== id) } : c)); }} />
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
        const clean = { ...draft, variant: draft.variant?.trim() || undefined, name: draft.name.trim(), set: draft.set.trim(), certificate: raw ? '' : draft.certificate.trim(), photos: (draft.photos || []).filter(photo => !raw || photo.slot === 'front' || photo.slot === 'back') };
        if (!clean.name || !clean.set) { setError('Enter a card name and set.'); return; }
        if (clean.certificate && !/^\d{5,12}$/.test(clean.certificate)) { setError('The PSA certificate number is the 5-12 digits printed on the label.'); return; }
        if (await persist(cards => cards.some(c => c.id === clean.id) ? cards.map(c => c.id === clean.id ? clean : c) : [...cards, clean])) {
          closeForm(clean);
          if (!clean.ppt && clean.catalogId) priceAddedCard(clean);
        }
      }}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Grade"><select className={input} value={draft.grade} onChange={e => setDraft({ ...draft, grade: e.target.value as PokemonTrackedCard['grade'] })}>{CARD_GRADES.map(g => <option key={g} value={g}>{g === 'Raw' ? 'Raw / ungraded' : g}</option>)}</select></Field>
          {draft.grade !== 'Raw' && <div className="sm:col-span-2"><Field label="PSA certificate number">
            <input inputMode="numeric" className={input} value={draft.certificate} placeholder="e.g. 170066420" onChange={e => setDraft({ ...draft, certificate: e.target.value.replace(/\D/g, '') })} />
          </Field></div>}
        </div>
        <p className="text-xs text-secondary">{draft.grade === 'Raw' ? 'Choose the card below, or enter its details if the catalog is missing it.' : 'Pick the card from the catalog below so prices match the exact printing. PSA no longer offers public lookups, so check the cert on PSA\'s site after saving.'}</p>
        <PokemonCardPicker key={draft.id} card={draft} onChange={patch => setDraft(current => {
          if (!current) return current;
          const next = { ...current, ...patch };
          const changed = next.language !== current.language || next.catalogSetId !== current.catalogSetId || next.catalogId !== current.catalogId;
          return changed ? { ...next, variant: undefined, ppt: undefined } : next;
        })} />
        <VariantField key={draft.catalogId || draft.catalogSetId || draft.id} card={draft} fx={fx}
          onChange={variant => setDraft(current => current ? { ...current, variant, ppt: variant === current.variant ? current.ppt : undefined } : current)} />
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
