import { splitHands } from './ggHandHistory';

// Hand texts for the account copy: one tournament's hands gzip-compressed and base64-encoded
// (about a tenth of the raw size). No app dependencies, so it runs in tests too.

export interface StoredHand { id: string; tournamentId: string; playedAt: string; raw: string }
const SEPARATOR = '\n\n\n';

const HEADER = /^Poker Hand #(\S+): Tournament #(\d+), (.+?) Hold'em No Limit - .* - (\d{4})\/(\d{2})\/(\d{2}) (\d{2}:\d{2}:\d{2})/;
// Cash hands are stored per day: "0" + YYYYMMDD (GG tournament numbers never start with 0).
const CASH_HEADER = /^Poker Hand #(\S+): Hold'em No Limit \(\$[\d.,]+\/\$[\d.,]+\) - (\d{4})\/(\d{2})\/(\d{2}) (\d{2}:\d{2}:\d{2})/;
export function storedFromRaw(raw: string): StoredHand | null {
  const match = HEADER.exec(raw);
  if (match) {
    const [, id, tournamentId, , y, m, d, time] = match;
    return { id, tournamentId, playedAt: `${y}-${m}-${d}T${time}`, raw };
  }
  const cash = CASH_HEADER.exec(raw);
  if (!cash) return null;
  const [, id, y, m, d, time] = cash;
  return { id, tournamentId: `0${y}${m}${d}`, playedAt: `${y}-${m}-${d}T${time}`, raw };
}
export const tournamentNameOf = (raw: string) => HEADER.exec(raw)?.[3] || (CASH_HEADER.test(raw) ? 'Cash games' : '');

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
function toBase64(bytes: Uint8Array) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
function fromBase64(text: string) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export async function packHands(hands: StoredHand[]): Promise<string> {
  const sorted = [...hands].sort((a, b) => a.playedAt.localeCompare(b.playedAt) || a.id.localeCompare(b.id));
  return toBase64(await pipe(new TextEncoder().encode(sorted.map(h => h.raw).join(SEPARATOR)), new CompressionStream('gzip')));
}
export async function unpackHands(packed: string): Promise<StoredHand[]> {
  const text = new TextDecoder().decode(await pipe(fromBase64(packed), new DecompressionStream('gzip')));
  return splitHands(text).map(storedFromRaw).filter((h): h is StoredHand => Boolean(h));
}
