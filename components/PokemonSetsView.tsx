import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { fetchSetIndex, fetchSetInfo, hasNoCardList, setGroupKey, type SetInfo } from '../services/pokemonSetInfo';
import { loadSetPrices } from '../services/pokemonSetPrices';
import { formatMoney, type Fx } from './PokemonPptPrices';

// Investments > Pokémon > Sets: every set in one language, newest first. Sets you own cards from
// show your progress and value; the rest are greyed out and open "Add card" for that set.
export interface SetGroup { key: string; language: string; setId?: string; name: string; cards: PokemonTrackedCard[]; owned: number; value: number; priced: number }

export function groupBySet(cards: PokemonTrackedCard[], values: Record<string, number | null>): SetGroup[] {
  const groups = new Map<string, SetGroup & { ids: Set<string> }>();
  for (const card of cards) {
    const key = setGroupKey(card);
    const group = groups.get(key) || { key, language: card.language, setId: card.catalogSetId, name: card.set || 'Unknown set', cards: [], owned: 0, value: 0, priced: 0, ids: new Set<string>() };
    group.cards.push(card);
    // Progress counts different cards in the set; a second copy of the same card adds value, not progress.
    group.ids.add(card.catalogId || card.number.trim().toLowerCase() || card.id);
    if (values[card.id] !== null && values[card.id] !== undefined) { group.value += values[card.id]!; group.priced += 1; }
    groups.set(key, group);
  }
  return [...groups.values()].map(({ ids, ...group }) => ({ ...group, owned: ids.size }));
}

const releaseLabel = (date?: string) => date ? new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : null;
const hue = (text: string) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

// The set's logo, else its artwork (PokemonPriceTracker, most Japanese sets), else a card from it
// (TCGdex's pick, then one of yours), else a tile drawn from its code and name.
export const SetPicture: React.FC<{ info: SetInfo; group?: SetGroup }> = ({ info, group }) => {
  const [failed, setFailed] = useState<string[]>([]);
  const own = group?.cards.map(card => card.imageUrl).find(Boolean);
  const pick = ([['logo', info.logo], ['banner', info.banner], ['card', info.cover], ['card', own]] as const).find(([, src]) => src && !failed.includes(src));
  const fail = (src: string) => () => setFailed(list => [...list, src]);
  if (pick?.[0] === 'logo') return <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-white to-slate-100 px-6 pb-6 pt-8">
    <img src={pick[1]!} alt="" loading="lazy" onError={fail(pick[1]!)} className="max-h-full max-w-full object-contain drop-shadow-sm transition group-hover:scale-[1.03]" />
  </div>;
  if (pick?.[0] === 'banner') return <div className="absolute inset-0 overflow-hidden bg-slate-800">
    <img src={pick[1]!} alt="" loading="lazy" onError={fail(pick[1]!)} className="h-full w-full object-cover transition group-hover:scale-[1.04]" />
  </div>;
  if (pick?.[0] === 'card') return <div className="absolute inset-0 overflow-hidden bg-slate-800">
    <img src={pick[1]!} alt="" aria-hidden loading="lazy" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-xl" />
    <img src={pick[1]!} alt="" loading="lazy" onError={fail(pick[1]!)} className="absolute left-1/2 top-[14%] h-[78%] -translate-x-1/2 rounded-[4%] object-contain shadow-xl transition group-hover:scale-[1.04]" />
  </div>;
  const h = hue(info.id || info.name);
  return <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-4 pb-4 pt-6 text-center text-white" style={{ background: `linear-gradient(135deg, hsl(${h} 65% 42%), hsl(${(h + 50) % 360} 70% 28%))` }}>
    <span className="text-2xl font-black tracking-tight drop-shadow">{info.id.length <= 8 ? info.id : ''}</span>
    <span className="line-clamp-2 text-xs font-bold leading-tight opacity-90">{info.name}</span>
  </div>;
};

const SetTile: React.FC<{ language: string; info: SetInfo; group?: SetGroup; fx: Fx; onOpen: () => void }> = ({ language, info, group, fx, onOpen }) => {
  const [market, setMarket] = useState<{ count: number; updated: string } | null>(null);
  useEffect(() => {
    let active = true;
    setMarket(null);
    loadSetPrices(language, info.id).then(feed => {
      if (active && feed) setMarket({ count: Object.values(feed.rows).filter(row => row[1]).length, updated: feed.updated });
    });
    return () => { active = false; };
  }, [language, info.id]);
  const total = info.total;
  const share = group && total ? Math.min(1, group.owned / total) : null;
  const date = releaseLabel(info.releaseDate);
  return <button type="button" onClick={onOpen} aria-label={`${info.name}: ${group?.owned ?? 0}${total ? ` of ${total}` : ''} cards collected${hasNoCardList(info) ? ', no card list yet' : ''}, open set`}
    className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface text-left transition hover:-translate-y-0.5 hover:border-primary hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
    <div className={`relative aspect-[2/1] transition ${group ? '' : 'opacity-55 grayscale group-hover:opacity-100 group-hover:grayscale-0'}`}>
      <SetPicture info={info} group={group} />
      {hasNoCardList(info) && <span className="absolute left-2 top-2 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-slate-900">No card list</span>}
      {date && <span className="absolute right-2 top-2 rounded-full bg-slate-900/70 px-2 py-0.5 text-[10px] font-semibold text-white">{date}</span>}
      {share !== null && <div className="absolute inset-x-0 bottom-0 h-4 bg-white/70" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={group!.owned} aria-label="Set progress">
        <div className="h-full bg-primary" style={{ width: `${Math.max(share * 100, 2)}%` }} />
        <span className={`absolute inset-y-0 flex items-center text-[10px] font-bold ${share > 0.15 ? 'left-2 text-white' : 'text-primary'}`} style={share > 0.15 ? undefined : { left: `calc(${Math.max(share * 100, 2)}% + 6px)` }}>{Math.round(share * 100)}%</span>
      </div>}
      {!group && <span className="absolute bottom-2 right-2 hidden items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-white group-hover:inline-flex"><Plus size={11} />Add cards</span>}
    </div>
    <div className="flex flex-1 flex-col gap-0.5 border-t border-border p-3">
      <p className={`truncate text-sm font-bold ${group ? 'text-textMain' : 'text-secondary'}`} title={info.name}>{info.name}</p>
      <p className="text-xs text-secondary"><span className={`font-semibold tabular-nums ${group ? 'text-textMain' : ''}`}>{group?.owned ?? 0}{total ? ` / ${total}` : ''}</span> collected{group && group.cards.length > group.owned ? ` · ${group.cards.length} copies` : ''}</p>
      {market && <p className="text-xs text-secondary">{market.count ? market.count + ' raw quotes · ' + new Date(market.updated).toLocaleDateString() : 'No standard raw quotes'}</p>}
      <p className="mt-auto pt-1 text-xs text-secondary">Your value <span className={`text-sm font-extrabold tabular-nums ${group ? 'text-textMain' : ''}`}>{group && !group.priced ? '—' : formatMoney(group?.value || 0, fx)}</span>{group && group.priced > 0 && group.priced < group.cards.length ? <span className="text-[11px]"> · {group.priced} of {group.cards.length} priced</span> : null}</p>
    </div>
  </button>;
};

export const PokemonSetsView: React.FC<{
  cards: PokemonTrackedCard[]; values: Record<string, number | null>; fx: Fx; language: string; query: string; sort: string; ownedOnly: boolean;
  onOpenSet: (set: SetInfo) => void;
}> = ({ cards, values, fx, language, query, sort, ownedOnly, onOpenSet }) => {
  const [index, setIndex] = useState<{ language: string; sets: SetInfo[] } | null>(null);
  const [error, setError] = useState('');
  const [extra, setExtra] = useState<Record<string, SetInfo | null>>({});
  useEffect(() => {
    let active = true; setError('');
    fetchSetIndex(language).then(sets => { if (active) setIndex({ language, sets }); }).catch(e => { if (active) { setIndex({ language, sets: [] }); setError(e instanceof Error ? e.message : 'The set list is unavailable.'); } });
    return () => { active = false; };
  }, [language]);
  const groups = useMemo(() => groupBySet(cards.filter(card => card.language === language), values), [cards, values, language]);
  const ready = index?.language === language ? index.sets : null;
  // Owned sets the index doesn't list (newer than it, or entered by hand).
  const unlisted = useMemo(() => {
    if (!ready) return [];
    const ids = new Set(ready.map(set => set.id.toLowerCase())), names = new Set(ready.map(set => set.name.toLowerCase()));
    return groups.filter(group => group.setId ? !ids.has(group.setId.toLowerCase()) : !names.has(group.name.toLowerCase()));
  }, [ready, groups]);
  const missing = unlisted.filter(group => group.setId && extra[group.key] === undefined).map(group => group.key).join(',');
  useEffect(() => {
    if (!missing) return;
    const wanted = unlisted.filter(g => missing.split(',').includes(g.key));
    setExtra(current => ({ ...current, ...Object.fromEntries(wanted.map(g => [g.key, current[g.key] ?? null])) }));
    for (const group of wanted) fetchSetInfo(group.language, group.setId!).then(info => { if (info) setExtra(current => ({ ...current, [group.key]: info })); }).catch(() => {});
  }, [missing]);

  const entries = useMemo(() => {
    if (!ready) return [];
    const byId = new Map(groups.filter(g => g.setId).map(g => [g.setId!.toLowerCase(), g]));
    const byName = new Map(groups.filter(g => !g.setId).map(g => [g.name.toLowerCase(), g]));
    const list: Array<{ info: SetInfo; group?: SetGroup }> = [
      ...ready.map(info => ({ info, group: byId.get(info.id.toLowerCase()) || byName.get(info.name.toLowerCase()) })),
      ...unlisted.map(group => ({ info: extra[group.key] || { id: group.setId || group.name, name: group.name }, group })),
    ];
    const q = query.trim().toLowerCase();
    const shown = list.filter(entry => (!ownedOnly || entry.group) && (!q || `${entry.info.name} ${entry.info.id}`.toLowerCase().includes(q) || entry.group?.cards.some(card => card.name.toLowerCase().includes(q))));
    const progress = (e: typeof shown[number]) => e.group && e.info.total ? e.group.owned / e.info.total : e.group ? 0.0001 : 0;
    if (sort === 'name') return shown.sort((a, b) => a.info.name.localeCompare(b.info.name));
    if (sort === 'value') return shown.sort((a, b) => (b.group?.value || 0) - (a.group?.value || 0) || (b.group?.owned || 0) - (a.group?.owned || 0));
    if (sort === 'progress') return shown.sort((a, b) => progress(b) - progress(a));
    return shown.sort((a, b) => (b.info.releaseDate || b.info.sortDate || '').localeCompare(a.info.releaseDate || a.info.sortDate || ''));
  }, [ready, groups, unlisted, extra, query, ownedOnly, sort]);

  if (!ready) return <div className="flex items-center justify-center gap-2 rounded-2xl border border-border p-10 text-sm text-secondary"><Loader2 size={16} className="animate-spin" />{language === 'Simplified Chinese' ? 'Loading Chinese sets. The first download may take a minute…' : 'Loading sets…'}</div>;
  const owned = entries.filter(entry => entry.group).length;
  return <div className="space-y-3">
    {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    <p className="text-xs text-secondary">{entries.length} {entries.length === 1 ? 'set' : 'sets'}{!ownedOnly ? ` · ${owned} with your cards` : ''}{!ownedOnly && entries.length > owned ? ' · open any set to see all its cards and add yours' : ''}</p>
    {entries.length ? <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
      {entries.map(({ info, group }) => <SetTile language={language} key={group?.key || `${language}|${info.id}`} info={info} group={group} fx={fx} onOpen={() => onOpenSet(info)} />)}
    </div> : <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-secondary">{ownedOnly ? `No ${language} cards yet.` : 'No sets match.'}</div>}
  </div>;
};
