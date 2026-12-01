import React, { useEffect, useState } from 'react';
import { Award, ChevronLeft, ChevronRight, ExternalLink, ImagePlus, Loader2, RotateCcw, X } from 'lucide-react';
import { SLAB_PHOTO_SLOTS, slabPhoto, type PokemonTrackedCard, type SlabPhoto, type SlabPhotoSlot } from '../services/pokemonCardService';
import { PHOTO_TYPES, photoStorageAvailable, uploadSlabPhoto } from '../services/pokemonPhotoService';

export const psaCertUrl = (certificate: string) => `https://www.psacard.com/cert/${encodeURIComponent(certificate)}/psa`;
const gradeNumber = (grade: string) => grade.replace(/^PSA\s*/, '');

// Photo slots on the add/edit form. Each choice uploads straight away; the form's Save keeps it.
export function SlabPhotoFields({ card, urls, onUploaded, onRemove }: {
  card: PokemonTrackedCard;
  urls: Record<string, string>;
  onUploaded: (photo: SlabPhoto, previewUrl: string) => void;
  onRemove: (slot: SlabPhotoSlot) => void;
}) {
  const [busy, setBusy] = useState<SlabPhotoSlot | null>(null);
  const [error, setError] = useState('');
  if (!photoStorageAvailable()) return <p className="text-xs text-secondary">Sign in with cloud sync to add photos of your cards.</p>;
  async function choose(slot: SlabPhotoSlot, file: File | undefined) {
    if (!file) return;
    setBusy(slot); setError('');
    try { onUploaded(await uploadSlabPhoto(card.id, slot, file), URL.createObjectURL(file)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not upload the photo.'); }
    finally { setBusy(null); }
  }
  const slots = card.grade === 'Raw' ? SLAB_PHOTO_SLOTS.filter(item => item.slot === 'front' || item.slot === 'back') : SLAB_PHOTO_SLOTS;
  return <div className="space-y-2">
    <p className="text-xs font-bold text-secondary">Photos <span className="font-normal">- stored privately in your account</span></p>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {slots.map(({ slot, label }) => {
        const photo = slabPhoto(card, slot);
        const src = photo && urls[photo.path];
        return <div key={slot} className="space-y-1">
          <label className="group relative flex aspect-[3/4] cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-background hover:border-primary focus-within:ring-2 focus-within:ring-primary">
            {busy === slot ? <Loader2 size={20} className="animate-spin text-secondary" />
              : src ? <img src={src} alt={label} className="h-full w-full object-contain" />
              : photo ? <Loader2 size={18} className="animate-spin text-secondary" />
              : <span className="flex flex-col items-center gap-1 px-2 text-center text-[11px] text-secondary"><ImagePlus size={18} />Add photo</span>}
            <input type="file" accept={PHOTO_TYPES.join(',')} className="sr-only" aria-label={`${photo ? 'Replace' : 'Add'} ${label.toLowerCase()} photo`} disabled={!!busy}
              onChange={e => { void choose(slot, e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <div className="flex items-center justify-between gap-1 text-[11px]">
            <span className="font-semibold text-secondary">{label}</span>
            {photo && <button type="button" className="text-red-500" aria-label={`Remove ${label.toLowerCase()} photo`} onClick={() => onRemove(slot)}><X size={13} /></button>}
          </div>
        </div>;
      })}
    </div>
    {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
  </div>;
}

// One slab at a time: before-grading photos on the left, the graded slab large on the right.
export function SlabGallery({ cards, urls, onEdit }: { cards: PokemonTrackedCard[]; urls: Record<string, string>; onEdit: (card: PokemonTrackedCard) => void }) {
  const [index, setIndex] = useState(0);
  const [showBack, setShowBack] = useState(false);
  useEffect(() => { if (index >= cards.length) setIndex(Math.max(0, cards.length - 1)); }, [cards.length, index]);
  useEffect(() => setShowBack(false), [index]);
  if (!cards.length) return <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-secondary">No graded cards yet. Add a card with its PSA grade and photos to see it here.</div>;
  const card = cards[Math.min(index, cards.length - 1)];
  const src = (slot: SlabPhotoSlot) => { const photo = slabPhoto(card, slot); return photo ? urls[photo.path] : undefined; };
  const front = src('front'); const back = src('back');
  const main = showBack && back ? back : front || card.imageUrl;
  const before = (['beforeFront', 'beforeBack'] as const).map(slot => ({ slot, url: src(slot) })).filter(item => item.url);
  const go = (step: number) => setIndex(current => (current + step + cards.length) % cards.length);
  const thumb = 'overflow-hidden rounded-xl border border-border bg-black/90';

  return <div tabIndex={-1} className="rounded-2xl border border-border bg-background p-4 outline-none sm:p-6" aria-roledescription="carousel" aria-label="Graded cards"
    onKeyDown={e => { if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); }}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Card {index + 1} of {cards.length}</p>
        <h3 className="mt-1 text-lg font-extrabold uppercase leading-snug text-textMain sm:text-xl">{card.name}</h3>
        <p className="text-sm text-secondary">{[card.set, card.number, card.language].filter(Boolean).join(' · ')}</p>
      </div>
      {cards.length > 1 && <div className="flex shrink-0 gap-1">
        <button type="button" onClick={() => go(-1)} aria-label="Previous card" className="rounded-lg border border-border p-2 text-secondary hover:text-textMain"><ChevronLeft size={16} /></button>
        <button type="button" onClick={() => go(1)} aria-label="Next card" className="rounded-lg border border-border p-2 text-secondary hover:text-textMain"><ChevronRight size={16} /></button>
      </div>}
    </div>

    <div className={`mt-4 grid items-center gap-4 ${before.length ? 'grid-cols-[minmax(0,1fr)_minmax(0,2.6fr)]' : 'grid-cols-1'}`}>
      {before.length > 0 && <div className="space-y-2">
        <p className="text-center text-[11px] font-bold uppercase tracking-wider text-secondary">Before</p>
        {before.map(item => <div key={item.slot} className={`${thumb} aspect-[3/4]`}><img src={item.url} alt={`${card.name} before grading, ${item.slot === 'beforeFront' ? 'front' : 'back'}`} className="h-full w-full object-contain" /></div>)}
      </div>}
      <div className="space-y-2">
        <p className="text-center text-[11px] font-bold uppercase tracking-wider text-secondary">{card.grade === 'Raw' ? 'Card' : 'Graded'}{showBack && back ? ' · back' : ''}</p>
        <div className="relative mx-auto aspect-[3/5] max-h-[520px] w-full max-w-[340px]">
          <div className={`${thumb} h-full w-full shadow-lg`}>
            {main ? <img src={main} alt={`${card.name} ${card.grade}${showBack && back ? ' back' : ''}`} className="h-full w-full object-contain" />
              : <button type="button" onClick={() => onEdit(card)} className="flex h-full w-full flex-col items-center justify-center gap-2 text-sm text-white/70 hover:text-white"><ImagePlus size={22} />Add a photo of this slab</button>}
          </div>
          {card.grade !== 'Raw' && <span className="absolute -bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-amber-400 px-4 py-1.5 text-sm font-extrabold text-amber-950 shadow"><Award size={15} />PSA {gradeNumber(card.grade)}</span>}
        </div>
      </div>
    </div>

    <div className="mt-6 flex flex-wrap items-center justify-end gap-4 text-sm">
      {back && front && <button type="button" onClick={() => setShowBack(value => !value)} className="inline-flex items-center gap-2 text-secondary hover:text-textMain">
        <span className="h-10 w-7 overflow-hidden rounded border border-border bg-black/90"><img src={showBack ? front : back} alt="" className="h-full w-full object-contain" /></span>
        <RotateCcw size={13} />{showBack ? 'Front' : 'Back'}
      </button>}
      {card.certificate && <a href={psaCertUrl(card.certificate)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">Cert #{card.certificate}<ExternalLink size={13} /></a>}
      <button type="button" onClick={() => onEdit(card)} className="font-semibold text-secondary hover:text-textMain">Edit</button>
    </div>
  </div>;
}
