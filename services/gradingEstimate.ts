import type { PokemonTrackedCard } from './pokemonCardService';
import { readMarketSnapshots } from './pokemonMarketService';
import { cachedPptPrices } from './pptPriceService';

// Whether sending cards to be graded is likely to pay off: each card's value now against its
// value as a slab at the grade you expect, less its share of the grading fee. Uses only prices
// already saved on this device - PokemonPriceTracker history, the free market quotes, and prices
// you logged yourself - so it never spends API budget.

export const ESTIMATE_GRADES = ['PSA 10', 'PSA 9', 'PSA 8', 'PSA 7', 'PSA 6'] as const;
export const DEFAULT_EXPECTED_GRADE = 'PSA 9';

export interface GradePrice { amount: number; currency: string; source: string; day: string }

// The newest price for each grade, preferring PokemonPriceTracker, then the free sources,
// then your own logged prices.
export function latestGradePrices(card: PokemonTrackedCard): Record<string, GradePrice> {
  const prices: Record<string, GradePrice> = {};
  const offer = (grade: string, price: GradePrice) => {
    if (!prices[grade] && Number.isFinite(price.amount) && price.amount > 0) prices[grade] = price;
  };
  const ppt = [...(cachedPptPrices(card)?.points ?? [])].sort((a, b) => b.day.localeCompare(a.day));
  ppt.forEach(point => offer(point.grade, { amount: point.amount, currency: point.currency, source: 'PokemonPriceTracker', day: point.day }));
  readMarketSnapshots(card).forEach(snapshot => snapshot.quotes.forEach(quote => offer(quote.grade, { amount: quote.amount, currency: quote.currency, source: quote.source, day: snapshot.fetchedAt.slice(0, 10) })));
  [...card.prices].sort((a, b) => b.date.localeCompare(a.date)).forEach(price => offer(price.grade, { amount: price.amount, currency: price.currency, source: price.source || 'Your price', day: price.date }));
  return prices;
}

export interface CardEstimate {
  card: PokemonTrackedCard;
  grade: string;
  current: number | null; // raw (ungraded) value, in USD
  graded: number | null; // value at `grade`, in USD
  feeShare: number; // this card's share of the fee, in USD
  net: number | null; // graded - current - feeShare
  sources: string[];
}

export interface SubmissionEstimate {
  rows: CardEstimate[];
  priced: number; // cards with both prices
  current: number;
  graded: number;
  fee: number; // fee for the priced cards only, so a partial estimate stays like-for-like
  net: number;
  roi: number | null; // net / (current + fee)
}

export function estimateSubmission(
  cards: PokemonTrackedCard[],
  gradeFor: (card: PokemonTrackedCard) => string,
  feeUsd: number,
  toUsd: (amount: number, currency: string) => number,
): SubmissionEstimate {
  const feeShare = cards.length ? feeUsd / cards.length : 0;
  const rows = cards.map(card => {
    const prices = latestGradePrices(card);
    const grade = gradeFor(card);
    // Grading starts from a raw card, so the raw price is the baseline even for a card your
    // collection already lists as graded. Only a card with no raw price (e.g. a slab sent for a
    // regrade) falls back to its current grade.
    const before = prices.Raw ?? prices[card.grade];
    const after = prices[grade];
    const current = before ? toUsd(before.amount, before.currency) : null;
    const graded = after ? toUsd(after.amount, after.currency) : null;
    return {
      card, grade, current, graded, feeShare,
      net: current != null && graded != null ? graded - current - feeShare : null,
      sources: [...new Set([before?.source, after?.source].filter((s): s is string => !!s))],
    };
  });
  const priced = rows.filter(row => row.net != null);
  const current = priced.reduce((sum, row) => sum + row.current!, 0);
  const graded = priced.reduce((sum, row) => sum + row.graded!, 0);
  const fee = feeShare * priced.length;
  const net = graded - current - fee;
  return { rows, priced: priced.length, current, graded, fee, net, roi: current + fee > 0 ? net / (current + fee) : null };
}
