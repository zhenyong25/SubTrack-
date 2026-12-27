import type { PokerMttTournament } from '../types';

// GGPoker tournament summaries (PokerCraft "tournament results" .txt files, one per tournament):
//
//   Tournament #322618939, Bounty Hunters Sunday Special $8.88, Hold'em No Limit
//   Buy-in: $4.17+$0.71+$4          <- prize pool + fee [+ bounty]
//   3950 Players
//   Tournament started 2026/11/01 18:30:00
//   503th : Hero, $0
//   You made 1 re-entries and received a total of $0.
//
// The summary has one "received" total, so for bounty events it can't split bounties from the
// prize. A payout finishing outside the paid places can only be bounties; inside them it's logged
// as the end reward (bounties included), which keeps it counted as in the money.

export interface GgSummary {
  ggId: string;
  name: string;
  currency: string; // ISO code, e.g. USD or CNY
  perEntry: number; // in `currency`
  reEntries: number;
  entries: number;
  players?: number;
  placement?: number;
  won: number; // in `currency`, bounties included
  isBounty: boolean;
  date: string; // YYYY-MM-DD
  startTime?: string; // HH:MM, as printed in the summary
}

// GG prints ¥ for its Chinese-yuan (Asia) events.
const SYMBOLS: Record<string, string> = { $: 'USD', '¥': 'CNY', '€': 'EUR', '£': 'GBP', '₹': 'INR' };
// GG pays roughly the top 12-18% of the field; a bounty-event payout below that is only bounties.
export const PAID_FRACTION = 0.15;

const amount = (text: string) => Number(text.replace(/[^\d.]/g, ''));

export function parseGgSummary(text: string): GgSummary | null {
  const header = text.match(/Tournament #(\d+),\s*(.+?),\s*Hold'em|Tournament #(\d+),\s*(.+?)\r?\n/);
  const buyIn = text.match(/Buy-in:\s*([^\r\n]+)/);
  const started = text.match(/Tournament started\s+(\d{4})\/(\d{2})\/(\d{2})(?:\s+(\d{2}):(\d{2}))?/);
  if (!header || !buyIn || !started) return null;
  const parts = buyIn[1].trim().split('+').map(part => part.trim()).filter(Boolean);
  const symbol = parts[0]?.match(/^[^\d.]+/)?.[0]?.trim() || '$';
  const perEntry = parts.reduce((sum, part) => sum + amount(part), 0);
  const received = text.match(/received a total of\s*[^\d]*([\d,]+(?:\.\d+)?)/);
  const reEntries = Number(text.match(/made (\d+) re-entr/)?.[1] || 0);
  const players = Number(text.match(/^(\d+) Players/m)?.[1]) || undefined;
  const placement = Number(text.match(/finished the tournament in (\d+)/)?.[1] || text.match(/^(\d+)(?:st|nd|rd|th)\s*:\s*Hero/m)?.[1]) || undefined;
  if (!Number.isFinite(perEntry)) return null;
  return {
    ggId: header[1] || header[3],
    name: (header[2] || header[4]).trim(),
    currency: SYMBOLS[symbol] || 'USD',
    perEntry: Number(perEntry.toFixed(4)),
    reEntries,
    entries: 1 + reEntries,
    players,
    placement,
    won: received ? amount(received[1]) : 0,
    isBounty: parts.length >= 3,
    date: `${started[1]}-${started[2]}-${started[3]}`,
    startTime: started[4] ? `${started[4]}:${started[5]}` : undefined,
  };
}

// Notes carry what the tournament record has no field for; ggMeta reads them back for analysis
// and duplicate checks, so keep this format stable.
export function ggNotes(summary: GgSummary, usdRate: number) {
  const parts = [`GG #${summary.ggId}`];
  if (summary.players) parts.push(`${summary.players.toLocaleString('en-US')} players`);
  if (summary.startTime) parts.push(`started ${summary.startTime}`);
  if (summary.currency !== 'USD') parts.push(`${summary.perEntry} ${summary.currency} per entry at 1 USD = ${usdRate.toFixed(4)} ${summary.currency}`);
  return parts.join(' · ');
}

export interface TournamentMeta { ggId?: string; players?: number; startTime?: string }
export function ggMeta(notes?: string): TournamentMeta {
  if (!notes) return {};
  const players = notes.match(/([\d,]+) players/i)?.[1];
  return {
    ggId: notes.match(/GG #(\d+)/)?.[1],
    players: players ? Number(players.replace(/,/g, '')) || undefined : undefined,
    startTime: notes.match(/started (\d{1,2}:\d{2})/)?.[1],
  };
}

// usdRate: units of the summary's currency per USD (1 for USD events).
export function summaryToTournament(summary: GgSummary, usdRate: number): PokerMttTournament {
  const toUsd = (value: number) => Number((value / (usdRate || 1)).toFixed(2));
  const outsidePaid = summary.isBounty && summary.players && summary.placement ? summary.placement > summary.players * PAID_FRACTION : false;
  const won = toUsd(summary.won);
  return {
    id: crypto.randomUUID(),
    investmentId: '',
    tournamentDate: summary.date,
    tournamentName: summary.name,
    placement: summary.placement,
    entries: summary.entries,
    buyInUsd: toUsd(summary.perEntry * summary.entries),
    cashoutUsd: outsidePaid ? 0 : won,
    bountyUsd: outsidePaid ? won : 0,
    isBounty: summary.isBounty,
    notes: ggNotes(summary, usdRate),
  };
}

// A summary of a tournament already logged by hand: it's linked to that entry, not added again.
export interface GgMatch {
  summary: GgSummary;
  existing: PokerMttTournament;
  amountsDiffer: boolean; // entries, buy-in or winnings differ from the summary (the hand-typed ones are kept)
}

export interface GgImportPlan {
  fresh: GgSummary[];
  matched: GgMatch[];
  duplicates: GgSummary[]; // already imported (same GG tournament number) or repeated in the files
  unreadable: string[]; // file names that weren't GG tournament summaries
  currencies: string[]; // non-USD currencies needing a rate
}

// "Bounty Hunters 8.88" and "Bounty Hunters Special $8.88" share most words; numbers count as words.
const words = (name: string) => new Set(name.toLowerCase().replace(/[$¥€£₹,]/g, ' ').split(/[^a-z0-9.]+/).map(w => w.replace(/^\.+|\.+$/g, '')).filter(Boolean));
export function nameSimilarity(a: string, b: string) {
  const left = words(a);
  const right = words(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  left.forEach(word => { if (right.has(word)) shared += 1; });
  return shared / Math.min(left.size, right.size); // a short hand-typed name can still match fully
}

const buyInPerEntry = (t: PokerMttTournament) => (t.entries > 0 ? t.buyInUsd / t.entries : t.buyInUsd);

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.05, Math.abs(b) * 0.03);

// The hand-logged tournament (no GG number) on the same day that this summary describes, if any.
// Buy-in, when it can be compared, must agree; then a matching finish, a similar name, or the same
// buy-in and winnings decides it. The best-scoring candidate wins, so two same-day events pair up.
export function findManualMatch(summary: GgSummary, candidates: PokerMttTournament[], usdRate?: number): PokerMttTournament | undefined {
  let best: { t: PokerMttTournament; score: number } | undefined;
  for (const t of candidates) {
    if (t.tournamentDate.slice(0, 10) !== summary.date || ggMeta(t.notes).ggId) continue;
    const linked = usdRate ? summaryToTournament(summary, usdRate) : undefined;
    const buyInOk = linked ? close(buyInPerEntry(t), linked.buyInUsd / linked.entries) : undefined;
    if (buyInOk === false) continue;
    const placementOk = Boolean(t.placement && summary.placement && t.placement === summary.placement);
    const similarity = nameSimilarity(t.tournamentName, summary.name);
    const winningsOk = linked ? close(t.cashoutUsd + t.bountyUsd, linked.cashoutUsd + linked.bountyUsd) : false;
    if (!(placementOk || similarity >= 0.5 || (buyInOk && winningsOk))) continue;
    const score = (placementOk ? 4 : 0) + similarity * 2 + (buyInOk ? 2 : 0) + (winningsOk ? 1 : 0);
    if (!best || score > best.score) best = { t, score };
  }
  return best?.t;
}

// Links a summary to the hand-logged entry: keeps its id, amounts and notes, fills the finish if
// missing and adds the GG details (number, field size, start time) the analysis reads.
export function linkSummary(existing: PokerMttTournament, summary: GgSummary, usdRate: number): PokerMttTournament {
  return {
    ...existing,
    placement: existing.placement ?? summary.placement,
    isBounty: existing.isBounty || summary.isBounty,
    notes: [existing.notes?.trim(), ggNotes(summary, usdRate)].filter(Boolean).join(' · '),
  };
}

// rates: units of each currency per USD. Without a rate, other-currency buy-ins aren't compared
// when matching hand-logged entries (names and finishes still are).
export function planGgImport(files: { name: string; text: string }[], existing: PokerMttTournament[], rates: Record<string, number> = {}): GgImportPlan {
  const known = new Set(existing.map(t => ggMeta(t.notes).ggId).filter(Boolean));
  const plan: GgImportPlan = { fresh: [], matched: [], duplicates: [], unreadable: [], currencies: [] };
  const summaries: GgSummary[] = [];
  for (const file of files) {
    const summary = parseGgSummary(file.text);
    if (!summary) { plan.unreadable.push(file.name); continue; }
    if (known.has(summary.ggId)) { plan.duplicates.push(summary); continue; }
    known.add(summary.ggId);
    summaries.push(summary);
  }
  summaries.sort((a, b) => `${a.date} ${a.startTime || ''}`.localeCompare(`${b.date} ${b.startTime || ''}`));
  const pool = existing.filter(t => !ggMeta(t.notes).ggId);
  for (const summary of summaries) {
    const rate = summary.currency === 'USD' ? 1 : rates[summary.currency];
    const match = findManualMatch(summary, pool, rate);
    if (!match) { plan.fresh.push(summary); continue; }
    pool.splice(pool.indexOf(match), 1); // one summary per hand-logged entry
    const fromSummary = summaryToTournament(summary, rate || 1);
    const amountsDiffer = match.entries !== fromSummary.entries || (rate !== undefined && (!close(match.buyInUsd, fromSummary.buyInUsd)
      || !close(match.cashoutUsd + match.bountyUsd, fromSummary.cashoutUsd + fromSummary.bountyUsd)));
    plan.matched.push({ summary, existing: match, amountsDiffer });
  }
  plan.currencies = [...new Set(summaries.map(s => s.currency).filter(c => c !== 'USD'))];
  return plan;
}

// PokerCraft downloads arrive as .zip files of summaries: read the .txt entries with the
// browser's own decompressor (stored or deflated entries, which is what zip tools write).
export async function readZipTexts(buffer: ArrayBuffer): Promise<{ name: string; text: string }[]> {
  const view = new DataView(buffer);
  let end = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('Not a zip file');
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const files: { name: string; text: string }[] = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const size = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const name = decoder.decode(new Uint8Array(buffer, offset + 46, nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (!/\.txt$/i.test(name)) continue;
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = new Uint8Array(buffer, dataStart, size);
    if (method === 0) files.push({ name, text: decoder.decode(data) });
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      files.push({ name, text: await new Response(stream).text() });
    }
  }
  return files;
}
