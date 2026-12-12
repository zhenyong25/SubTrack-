import React, { useMemo, useState } from 'react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { ENGLISH_PULL_RATES, ENGLISH_PULL_SOURCE, JAPANESE_BOX_ESTIMATES, JAPANESE_BOX_PACKS, JAPANESE_SOURCES, PULL_TIERS, atLeastOne, oneIn, type PullTier } from '../services/pokemonPullRates';

// The real odds of opening a pack: published pull rates per set for English, and community box
// tallies for Japanese (which Traditional Chinese boxes follow). Not computed from your collection.

const LANGUAGES = ['English', 'Japanese', 'Traditional Chinese', 'Simplified Chinese'] as const;
type Language = typeof LANGUAGES[number];
const ENGLISH_BOX = 36; // packs in an English booster box
const TABLE_TIERS: PullTier[] = ['sir', 'gold', 'ir', 'ultra', 'double'];
const pct = (rate: number) => `${(rate * 100).toFixed(rate < 0.01 ? 2 : 1)}%`;
const label = (tier: PullTier) => PULL_TIERS.find(t => t.key === tier)!;

export const PokemonPullRates: React.FC<{ cards: PokemonTrackedCard[] }> = ({ cards }) => {
  const counts = useMemo(() => {
    const byLanguage = new Map<string, number>(), bySet = new Map<string, number>();
    cards.forEach(card => {
      byLanguage.set(card.language, (byLanguage.get(card.language) || 0) + 1);
      if (card.language === 'English' && card.catalogSetId) bySet.set(card.catalogSetId, (bySet.get(card.catalogSetId) || 0) + 1);
    });
    return { byLanguage, bySet };
  }, [cards]);
  const [language, setLanguage] = useState<Language>(() => [...LANGUAGES].sort((a, b) => (counts.byLanguage.get(b) || 0) - (counts.byLanguage.get(a) || 0))[0]);
  const ownedSets = ENGLISH_PULL_RATES.filter(set => counts.bySet.has(set.id));
  const [setId, setSetId] = useState(() => [...ownedSets].sort((a, b) => (counts.bySet.get(b.id) || 0) - (counts.bySet.get(a.id) || 0))[0]?.id || ENGLISH_PULL_RATES[0].id);
  const set = ENGLISH_PULL_RATES.find(entry => entry.id === setId) || ENGLISH_PULL_RATES[0];
  const tiers = PULL_TIERS.filter(tier => set.rates[tier.key] !== undefined);

  return <div className="min-w-0 rounded-2xl border border-border bg-background p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Pull rates per pack</p>
        <p className="mt-0.5 text-xs text-secondary">The real odds of a hit when you open one booster pack, from large pack-opening studies. They don't come from your collection.</p>
      </div>
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Printing language">
        {LANGUAGES.map(name => <button key={name} type="button" role="tab" aria-selected={language === name} onClick={() => setLanguage(name)}
          className={`rounded-full border px-3 py-1 text-xs font-semibold ${language === name ? 'border-primary bg-primary text-white' : 'border-border text-secondary hover:text-textMain'}`}>{name}</button>)}
      </div>
    </div>

    {language === 'English' && <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label htmlFor="pull-set" className="font-semibold text-textMain">Set</label>
        <select id="pull-set" value={set.id} onChange={event => setSetId(event.target.value)} className="rounded-lg border border-border bg-background px-2 py-1 text-xs text-textMain">
          {ownedSets.length > 0 && <optgroup label="Sets you own">{ownedSets.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({counts.bySet.get(entry.id)} cards)</option>)}</optgroup>}
          <optgroup label="All sets">{ENGLISH_PULL_RATES.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</optgroup>
        </select>
        <span className="text-secondary">Released {set.released} · {set.estimated ? 'estimated, no study yet' : `sample ${set.sample}`}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {tiers.map(tier => { const rate = set.rates[tier.key]!; return <div key={tier.key} className="rounded-xl border border-border p-3" title={tier.hint}>
          <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">{tier.label}</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-textMain">1 in {oneIn(rate).toLocaleString()}</p>
          <p className="text-[11px] tabular-nums text-secondary">{pct(rate)} a pack</p>
          <p className="mt-1 text-[11px] tabular-nums text-secondary">{pct(atLeastOne(rate, ENGLISH_BOX))} chance of at least one in a {ENGLISH_BOX}-pack box</p>
        </div>; })}
      </div>
      {set.note && <p className="text-[11px] text-secondary">{set.note}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-xs">
          <thead><tr className="text-secondary">
            <th className="py-1 pr-2 text-left font-semibold">Set (1 in N packs)</th>
            {TABLE_TIERS.map(tier => <th key={tier} className="px-2 py-1 text-right font-semibold" title={label(tier).hint}>{label(tier).label}</th>)}
          </tr></thead>
          <tbody>
            {ENGLISH_PULL_RATES.map(entry => { const owned = counts.bySet.get(entry.id); return <tr key={entry.id} onClick={() => setSetId(entry.id)}
              className={`cursor-pointer border-t border-border/60 ${entry.id === set.id ? 'bg-primary/10' : 'hover:bg-border/30'}`}>
              <td className="py-1 pr-2 text-textMain"><span className={owned ? 'font-semibold' : ''}>{entry.name}</span>{entry.estimated && <span className="text-secondary"> (est.)</span>}{owned ? <span className="ml-1 text-secondary">· you own {owned}</span> : null}</td>
              {TABLE_TIERS.map(tier => { const rate = entry.rates[tier]; return <td key={tier} className="px-2 py-1 text-right tabular-nums text-textMain">{rate ? oneIn(rate).toLocaleString() : <span className="text-secondary/50">·</span>}</td>; })}
            </tr>; })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-secondary">Odds are for any card of that rarity. A particular card is rarer by the number of cards in that tier. Source: <a className="underline" href={ENGLISH_PULL_SOURCE.url} target="_blank" rel="noreferrer">{ENGLISH_PULL_SOURCE.label}</a>.</p>
    </div>}

    {(language === 'Japanese' || language === 'Traditional Chinese') && <div className="mt-4 space-y-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {JAPANESE_BOX_ESTIMATES.map(estimate => { const [low, high] = estimate.perBox; const fmt = (n: number) => n >= 1 ? `${+n.toFixed(1)}` : `1 in ${+(1 / n).toFixed(1)}`;
          return <div key={estimate.code} className="rounded-xl border border-border p-3" title={estimate.hint}>
            <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">{estimate.label}</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-textMain">1 in {Math.round(JAPANESE_BOX_PACKS / high)}–{Math.round(JAPANESE_BOX_PACKS / low)}</p>
            <p className="text-[11px] tabular-nums text-secondary">packs ({pct(high / JAPANESE_BOX_PACKS)}–{pct(low / JAPANESE_BOX_PACKS)} a pack)</p>
            <p className="mt-1 text-[11px] tabular-nums text-secondary">{low >= 1 ? `${fmt(low)}–${fmt(high)} per box` : high >= 1 ? `${fmt(low)} boxes to ${fmt(high)} per box` : `${fmt(high)}–${+(1 / low).toFixed(1)} boxes`}</p>
          </div>; })}
      </div>
      <p className="text-[11px] text-secondary">{language === 'Traditional Chinese' ? 'Traditional Chinese boxes follow the Japanese box layout, so these Japanese figures are the best guide. ' : ''}The Pokémon Company doesn't publish Japanese odds. These are ranges from community tallies of standard {JAPANESE_BOX_PACKS}-pack main-set boxes. High-class sets (like 151 or Terastal Festival) and special sets differ. Sources: {JAPANESE_SOURCES.map((source, index) => <React.Fragment key={source.url}>{index ? ', ' : ''}<a className="underline" href={source.url} target="_blank" rel="noreferrer">{source.label}</a></React.Fragment>)}.</p>
    </div>}

    {language === 'Simplified Chinese' && <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-xs text-secondary">
      Simplified Chinese products must print their odds, so each set's pull rates are on the back of its box. They vary a lot by product (gem packs, 151, Eevee collections) and there's no reliable cross-set table to show here. Unlike Japanese and Traditional Chinese boxes, Simplified Chinese boxes don't guarantee a hit.
    </p>}
  </div>;
};
