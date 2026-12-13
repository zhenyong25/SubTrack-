import React, { useEffect, useRef, useState } from 'react';
import { Award, ExternalLink, ImagePlus, Loader2, Minus, RotateCcw, TrendingDown, TrendingUp, X } from 'lucide-react';
import type { PriceTrend } from '../services/pptPriceService';
import { SLAB_PHOTO_SLOTS, slabPhoto, type PokemonTrackedCard, type SlabPhoto, type SlabPhotoSlot } from '../services/pokemonCardService';
import { PHOTO_TYPES, photoStorageAvailable, uploadSlabPhoto } from '../services/pokemonPhotoService';

export const psaCertUrl = (certificate: string) => `https://www.psacard.com/cert/${encodeURIComponent(certificate)}/psa`;
const gradeNumber = (grade: string) => grade.replace(/^PSA\s*/, '');
const photoUrl = (card: PokemonTrackedCard, urls: Record<string, string>, slot: SlabPhotoSlot) => { const photo = slabPhoto(card, slot); return photo ? urls[photo.path] : undefined; };
export const coverImage = (card: PokemonTrackedCard, urls: Record<string, string>) => photoUrl(card, urls, 'front') || card.imageUrl;

export function GradeBadge({ grade, size = 'sm' }: { grade: PokemonTrackedCard['grade']; size?: 'sm' | 'lg' }) {
  const gem = grade === 'PSA 10';
  const tone = grade === 'Raw' ? 'bg-surface/90 text-secondary border border-border' : gem ? 'bg-amber-400 text-amber-950' : 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900';
  return <span className={`inline-flex items-center gap-1 rounded-full font-extrabold shadow-sm ${tone} ${size === 'lg' ? 'px-4 py-1.5 text-sm' : 'px-2 py-0.5 text-[11px]'}`}>
    {grade !== 'Raw' && <Award size={size === 'lg' ? 15 : 11} />}{grade === 'Raw' ? 'Raw' : `PSA ${gradeNumber(grade)}`}
  </span>;
}

// Shared dialog shell: closes on Escape or backdrop click, keeps focus inside, restores focus after.
// A form passes dismissible={false} so a stray click or Escape can't throw away what was typed.
export function Modal({ title, wide, dismissible = true, onClose, children }: { title: string; wide?: boolean; dismissible?: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = dismissible ? onClose : () => {};
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape') close.current(); };
    document.addEventListener('keydown', keydown);
    return () => { document.removeEventListener('keydown', keydown); document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus(); };
  }, []);
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6" onClick={() => close.current()}>
    {/* Inline outline: the app-wide [tabindex]:focus-visible ring would otherwise frame the dialog it focuses on open. */}
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()} style={{ outline: 'none' }}
      className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-3xl border border-border bg-surface text-textMain shadow-2xl ${wide ? 'max-w-5xl' : 'max-w-2xl'}`}>
      {children}
    </div>
  </div>;
}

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

// One tile in the collection grid.
const TREND_STYLE = { up: ['text-emerald-600 dark:text-emerald-400', TrendingUp, '+'], down: ['text-red-500', TrendingDown, ''], flat: ['text-secondary', Minus, ''] } as const;
export const TrendBadge: React.FC<{ trend: PriceTrend | null | undefined }> = ({ trend }) => {
  if (!trend) return null;
  const [color, Icon, sign] = TREND_STYLE[trend.direction];
  const label = trend.direction === 'flat' ? 'Unchanged' : `${sign}${(trend.pct * 100).toFixed(1)}%`;
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-bold tabular-nums ${color}`} title={`${label} since ${trend.since}`}>
    <Icon size={12} aria-hidden />{label}<span className="font-semibold text-secondary">· {trend.days}d</span>
  </span>;
};
export const CardTile: React.FC<{ card: PokemonTrackedCard; urls: Record<string, string>; price: string | null; trend?: PriceTrend | null; onOpen: () => void }> = ({ card, urls, price, trend, onOpen }) => {
  const image = coverImage(card, urls);
  const own = slabPhoto(card, 'front');
  return <button type="button" onClick={onOpen} aria-label={[card.name, card.variant, card.grade].filter(Boolean).join(', ')}
    className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface text-left transition hover:-translate-y-0.5 hover:border-primary hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
    <div className="relative flex aspect-[4/5] items-center justify-center bg-gradient-to-b from-background to-border/40">
      {image ? <img src={image} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-contain p-3 drop-shadow-md transition group-hover:scale-[1.02]" />
        : own ? <Loader2 size={18} className="animate-spin text-secondary" />
        : <span className="flex flex-col items-center gap-1 text-[11px] text-secondary"><ImagePlus size={18} />No photo</span>}
      <span className="absolute left-2 top-2"><GradeBadge grade={card.grade} /></span>
    </div>
    <div className="flex flex-1 flex-col gap-1 border-t border-border p-3">
      <p className="line-clamp-2 text-sm font-bold leading-snug text-textMain">{card.name}</p>
      {card.variant && <p className="truncate text-xs font-bold text-primary" title={card.variant}>{card.variant}</p>}
      <p className="truncate text-[11px] text-secondary">{[card.set, card.number && `#${card.number}`].filter(Boolean).join(' · ')}</p>
      <div className="mt-auto flex items-end justify-between gap-2 pt-2">
        <span className="flex min-w-0 flex-col">
          <span className={`whitespace-nowrap text-sm font-extrabold tabular-nums ${price ? 'text-textMain' : 'text-secondary font-semibold text-xs'}`}>{price || 'No price yet'}</span>
          {price && <TrendBadge trend={trend} />}
        </span>
        {card.certificate && <span className="truncate text-[10px] text-secondary">#{card.certificate}</span>}
      </div>
    </div>
  </button>;
};

// Large viewer for one card: before-grading photos beside the graded slab, with a front/back toggle.
export function SlabViewer({ card, urls }: { card: PokemonTrackedCard; urls: Record<string, string> }) {
  const [showBack, setShowBack] = useState(false);
  useEffect(() => setShowBack(false), [card.id]);
  const front = photoUrl(card, urls, 'front') || card.imageUrl;
  const back = photoUrl(card, urls, 'back');
  const main = showBack && back ? back : front;
  const before = (['beforeFront', 'beforeBack'] as const).map(slot => ({ slot, url: photoUrl(card, urls, slot) })).filter(item => item.url);
  const frame = 'overflow-hidden rounded-xl bg-neutral-900';
  return <div className="space-y-4">
    <div className={`grid items-center gap-3 ${before.length ? 'grid-cols-[minmax(0,1fr)_minmax(0,2.6fr)]' : 'grid-cols-1'}`}>
      {before.length > 0 && <div className="space-y-2">
        <p className="text-center text-[10px] font-bold uppercase tracking-wider text-secondary">Before</p>
        {before.map(item => <div key={item.slot} className={`${frame} aspect-[3/4]`}><img src={item.url} alt={`Before grading, ${item.slot === 'beforeFront' ? 'front' : 'back'}`} className="h-full w-full object-contain" /></div>)}
      </div>}
      <div className="space-y-2">
        {before.length > 0 && <p className="text-center text-[10px] font-bold uppercase tracking-wider text-secondary">{card.grade === 'Raw' ? 'Card' : 'Graded'}</p>}
        <div className="relative mx-auto aspect-[3/5] max-h-[56dvh] w-full max-w-[320px]">
          <div className={`${frame} h-full w-full shadow-xl`}>
            {main ? <img src={main} alt={`${card.name}${showBack && back ? ', back' : ''}`} className="h-full w-full object-contain" />
              : <span className="flex h-full w-full flex-col items-center justify-center gap-2 text-sm text-white/60"><ImagePlus size={22} />No photo yet</span>}
          </div>
          {card.grade !== 'Raw' && <span className="absolute -bottom-3 left-1/2 -translate-x-1/2"><GradeBadge grade={card.grade} size="lg" /></span>}
        </div>
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-center gap-4 pt-2 text-sm">
      {back && front && <button type="button" onClick={() => setShowBack(value => !value)} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-secondary hover:text-textMain">
        <RotateCcw size={13} />Show {showBack ? 'front' : 'back'}
      </button>}
      {card.certificate && <a href={psaCertUrl(card.certificate)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">Cert #{card.certificate}<ExternalLink size={12} /></a>}
    </div>
  </div>;
}
