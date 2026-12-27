// Reads GGPoker hand histories (PokerCraft → Tournaments or Cash games → hand history download).
// One file holds many hands, newest first; a long tournament can span several files, so hands are
// keyed by their GG hand number and de-duplicated on import.
//
// Cash games: amounts are in dollars and are read as cents so the maths stays in whole numbers
// (a $0.10/$0.25 game has sb 10, bb 25). Straddles, missed blinds, run-it-twice boards and EV
// cashouts are handled. Cash hands are stored per day under "0YYYYMMDD" (GG tournament numbers
// never start with 0) and grouped into table sessions for analysis.

export type Street = 0 | 1 | 2 | 3; // preflop, flop, turn, river
export const STREET_NAMES = ['Preflop', 'Flop', 'Turn', 'River'] as const;
export type Position = 'UTG' | 'UTG+1' | 'UTG+2' | 'LJ' | 'HJ' | 'CO' | 'BTN' | 'SB' | 'BB';
export type HandGame = 'mtt' | 'cash';

export interface HandSeat {
  seat: number;
  name: string;
  stack: number; // chips at the start of the hand (cash: cents)
  position: Position;
  hero: boolean;
  cards?: string[]; // as shown, e.g. ['Ah', 'Kd']; one card when only one was shown
}

export interface HandAction {
  street: Street;
  player: string;
  type: 'fold' | 'check' | 'call' | 'bet' | 'raise';
  amount: number; // chips put in with this action
  to?: number; // raises: the player's total for the street
  allIn: boolean;
}

export interface ParsedHand {
  id: string; // GG hand number, e.g. TM6539777505 or HD3047280372
  game: HandGame;
  tournamentId: string; // cash: the storage day, 0YYYYMMDD
  tournamentName: string; // cash: the stakes, e.g. "NLH $0.10/$0.25"
  level: number;
  sb: number;
  bb: number;
  ante: number;
  playedAt: string; // local time from the file, YYYY-MM-DDTHH:MM:SS
  table: string;
  maxSeats: number;
  buttonSeat: number;
  seats: HandSeat[]; // in seat order
  // straddle: what the straddle adds to the player's blind; dead: a missed blind, which goes in
  // the pot but doesn't count towards the player's bet.
  posts: { player: string; kind: 'ante' | 'sb' | 'bb' | 'straddle' | 'dead'; amount: number }[];
  actions: HandAction[];
  board: string[];
  board2?: string[]; // run it twice: the second board's own cards
  returned: Record<string, number>; // uncalled bets handed back
  collected: Record<string, number>;
  cashout: Record<string, number>; // EV cashout: received less paid, part of the player's result
  totalPot: number;
  rake: number; // rake and jackpot fee taken from the pot
  heroCards?: string[];
  raw: string;
}

const num = (text: string) => Number(text.replace(/,/g, ''));
const cents = (text: string) => Math.round(Number(text.replace(/[$,]/g, '')) * 100);
const HEADER = /^Poker Hand #(\S+): Tournament #(\d+), (.+?) Hold'em No Limit - Level(\d+)\(([\d,]+)\/([\d,]+)(?:\(([\d,]+)\))?\) - (\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})/;
const CASH_HEADER = /^Poker Hand #(\S+): Hold'em No Limit \(\$([\d.,]+)\/\$([\d.,]+)\) - (\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})/;
const AMT = String.raw`\$?[\d,]+(?:\.\d+)?`;
const amountRe = (pattern: string) => new RegExp(pattern.split('AMT').join(AMT));
const SEAT_RE = amountRe(String.raw`^Seat (\d+): (.+) \((AMT) in chips\)`);
const POST_RE = amountRe(String.raw`^(.+): (posts the ante|posts small blind|posts big blind|posts missed blind|straddle) (AMT)`);
const UNCALLED_RE = amountRe(String.raw`^Uncalled bet \((AMT)\) returned to (.+)$`);
const COLLECTED_RE = amountRe(String.raw`^(.+) collected (AMT) from pot`);
const ACTION_RE = amountRe(String.raw`^(.+): (folds|checks|calls (AMT)|bets (AMT)|raises (AMT) to (AMT))( and is all-in)?$`);
const CASHOUT_RE = amountRe(String.raw`^(.+): (Pays Cashout Risk|Receives Cashout) \((AMT)\)`);
const TOTAL_RE = amountRe(String.raw`^Total pot (AMT)(?: \| Rake (AMT))?(?: \| Jackpot (AMT))?`);

export const isCashTournamentId = (id: string) => id.startsWith('0');
const dollars = (value: number) => `$${(value / 100).toFixed(2)}`;
export const cashStakeLabel = (sb: number, bb: number) => `NLH ${dollars(sb)}/${dollars(bb)}`;

// Splits a file into hand texts. Anything that isn't a hand (blank lines, other games) is dropped.
export function splitHands(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split(/\n(?=Poker Hand #)/).map(chunk => chunk.trim()).filter(chunk => chunk.startsWith('Poker Hand #'));
}

// Clockwise from the button: SB, BB, then UTG ... CO, with the button last.
function assignPositions(seats: { seat: number; name: string }[], buttonSeat: number, sbPlayer?: string, bbPlayer?: string): Map<string, Position> {
  const sorted = [...seats].sort((a, b) => a.seat - b.seat);
  const startIndex = sorted.findIndex(s => s.seat > buttonSeat);
  const order = startIndex < 0 ? sorted : [...sorted.slice(startIndex), ...sorted.slice(0, startIndex)]; // left of the button first
  const result = new Map<string, Position>();
  const button = sorted.find(s => s.seat === buttonSeat)?.name;
  const sb = sbPlayer ?? (order.length > 2 ? order[0]?.name : button);
  const bb = bbPlayer ?? (order.length > 2 ? order[1]?.name : order.find(s => s.name !== button)?.name);
  if (sb) result.set(sb, 'SB');
  if (bb) result.set(bb, 'BB');
  if (button && !result.has(button)) result.set(button, 'BTN');
  const bbIndex = order.findIndex(s => s.name === bb);
  const rotated = bbIndex < 0 ? order : [...order.slice(bbIndex + 1), ...order.slice(0, bbIndex + 1)];
  const rest = rotated.filter(s => !result.has(s.name)); // action order, UTG first
  const fromBack: Position[] = ['CO', 'HJ', 'LJ'];
  rest.forEach((s, i) => {
    const back = rest.length - 1 - i;
    let position: Position;
    if (back < 3 && !(i === 0 && rest.length >= 3)) position = fromBack[back];
    else if (i === 0) position = 'UTG';
    else position = i === 1 ? 'UTG+1' : 'UTG+2';
    result.set(s.name, position);
  });
  return result;
}

export function parseHand(text: string): ParsedHand | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(line => line.trimEnd());
  const mtt = HEADER.exec(lines[0] || '');
  const cash = mtt ? null : CASH_HEADER.exec(lines[0] || '');
  if (!mtt && !cash) return null;
  const game: HandGame = cash ? 'cash' : 'mtt';
  const amount = cash ? cents : num;
  let id: string, tournamentId: string, tournamentName: string, level: string, sb: string, bb: string, ante: string | undefined;
  let y: string, mo: string, d: string, h: string, mi: string, s: string;
  if (mtt) [, id, tournamentId, tournamentName, level, sb, bb, ante, y, mo, d, h, mi, s] = mtt;
  else {
    [, id, sb, bb, y, mo, d, h, mi, s] = cash!;
    tournamentId = `0${y}${mo}${d}`;
    tournamentName = cashStakeLabel(cents(sb), cents(bb));
    level = '0';
  }
  const table = /^Table '([^']*)' (\d+)-max Seat #(\d+) is the button/.exec(lines[1] || '');
  if (!table) return null;
  const seats: { seat: number; name: string; stack: number }[] = [];
  const posts: ParsedHand['posts'] = [];
  const actions: HandAction[] = [];
  const shown = new Map<string, string[]>();
  const returned: Record<string, number> = {};
  const collected: Record<string, number> = {};
  const cashout: Record<string, number> = {};
  let board: string[] = [];
  let board2: string[] | undefined;
  let street: Street = 0;
  let section: 'seats' | 'action' | 'showdown' | 'summary' = 'seats';
  let heroCards: string[] | undefined;
  let totalPot = 0;
  let rake = 0;

  for (const line of lines.slice(2)) {
    if (!line) continue;
    if (line.startsWith('*** ')) {
      // Run it twice: "*** FIRST FLOP ***" is the main board; the second board has no betting.
      const second = line.startsWith('*** SECOND ');
      const marker = line.replace(/^\*\*\* (?:FIRST|SECOND) /, '*** ');
      const cards = [...line.matchAll(/\[([^\]]+)\]/g)].flatMap(match => match[1].split(' '));
      if (marker.startsWith('*** HOLE CARDS')) { section = 'action'; street = 0; }
      else if (marker.startsWith('*** FLOP') || marker.startsWith('*** TURN') || marker.startsWith('*** RIVER')) {
        if (second) board2 = cards;
        else { street = marker.startsWith('*** FLOP') ? 1 : marker.startsWith('*** TURN') ? 2 : 3; board = cards; }
      } else if (marker.startsWith('*** SHOWDOWN')) section = 'showdown';
      else if (marker.startsWith('*** SUMMARY')) section = 'summary';
      continue;
    }
    if (section === 'seats') {
      const seat = SEAT_RE.exec(line);
      if (seat) { seats.push({ seat: Number(seat[1]), name: seat[2], stack: amount(seat[3]) }); continue; }
      const post = POST_RE.exec(line);
      if (post) {
        const [, player, verb, value] = post;
        if (verb === 'straddle') {
          // A straddle line gives the player's new total; keep what it adds.
          const live = posts.filter(p => p.player === player && (p.kind === 'sb' || p.kind === 'bb' || p.kind === 'straddle')).reduce((sum, p) => sum + p.amount, 0);
          posts.push({ player, kind: 'straddle', amount: Math.max(0, amount(value) - live) });
        } else {
          const kind = verb === 'posts the ante' ? 'ante' : verb === 'posts small blind' ? 'sb' : verb === 'posts big blind' ? 'bb' : 'dead';
          posts.push({ player, kind, amount: amount(value) });
        }
      }
      continue;
    }
    if (section === 'summary') {
      const pot = TOTAL_RE.exec(line);
      if (pot) { totalPot = amount(pot[1]); rake = (pot[2] ? amount(pot[2]) : 0) + (pot[3] ? amount(pot[3]) : 0); }
      const showed = /^Seat \d+: (.+?) (?:\([^)]*\) )?showed \[([^\]]+)\]/.exec(line);
      if (showed && !shown.has(showed[1])) shown.set(showed[1], showed[2].split(' '));
      continue;
    }
    const dealt = /^Dealt to (.+?) \[([^\]]+)\]/.exec(line);
    if (dealt) { if (dealt[1] === 'Hero') heroCards = dealt[2].split(' '); continue; }
    const uncalled = UNCALLED_RE.exec(line);
    if (uncalled) { returned[uncalled[2]] = (returned[uncalled[2]] || 0) + amount(uncalled[1]); continue; }
    const won = COLLECTED_RE.exec(line);
    if (won) { collected[won[1]] = (collected[won[1]] || 0) + amount(won[2]); continue; }
    const evCashout = CASHOUT_RE.exec(line);
    if (evCashout) { cashout[evCashout[1]] = (cashout[evCashout[1]] || 0) + (evCashout[2] === 'Receives Cashout' ? 1 : -1) * amount(evCashout[3]); continue; }
    const shows = /^(.+): shows \[([^\]]+)\]/.exec(line);
    if (shows) { shown.set(shows[1], shows[2].split(' ')); continue; }
    const act = ACTION_RE.exec(line);
    if (act) {
      const [, player, verb, call, bet, , raiseTo, allIn] = act;
      const type = verb.startsWith('fold') ? 'fold' : verb.startsWith('check') ? 'check' : verb.startsWith('call') ? 'call' : verb.startsWith('bet') ? 'bet' : 'raise';
      const action: HandAction = { street, player, type, amount: 0, allIn: Boolean(allIn) };
      if (type === 'call') action.amount = amount(call);
      else if (type === 'bet') action.amount = amount(bet);
      else if (type === 'raise') {
        action.to = amount(raiseTo);
        // "raises X to Y": Y is the street total; what goes in now is Y less what the player had in.
        const before = actions.filter(a => a.street === street && a.player === player).reduce((sum, a) => sum + a.amount, 0)
          + (street === 0 ? posts.filter(p => p.player === player && p.kind !== 'ante' && p.kind !== 'dead').reduce((sum, p) => sum + p.amount, 0) : 0);
        action.amount = action.to - before;
      }
      actions.push(action);
    }
  }
  if (!seats.length) return null;
  const buttonSeat = Number(table[3]);
  const positions = assignPositions(seats, buttonSeat, posts.find(p => p.kind === 'sb')?.player, posts.find(p => p.kind === 'bb')?.player);
  return {
    id,
    game,
    tournamentId,
    tournamentName,
    level: Number(level),
    sb: amount(sb),
    bb: amount(bb),
    ante: ante ? amount(ante) : 0,
    playedAt: `${y}-${mo}-${d}T${h}:${mi}:${s}`,
    table: table[1],
    maxSeats: Number(table[2]),
    buttonSeat,
    seats: seats.map(seat => ({ ...seat, position: positions.get(seat.name) || 'UTG', hero: seat.name === 'Hero', cards: seat.name === 'Hero' ? heroCards : shown.get(seat.name) })),
    posts,
    actions,
    board,
    board2,
    returned,
    collected,
    cashout,
    totalPot,
    rake,
    heroCards,
    raw: lines.join('\n'),
  };
}

// Chips each player put in (antes, blinds and bets, less uncalled bets returned).
export function contributions(hand: ParsedHand): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of hand.posts) out[p.player] = (out[p.player] || 0) + p.amount;
  for (const a of hand.actions) out[a.player] = (out[a.player] || 0) + a.amount;
  for (const [player, amount] of Object.entries(hand.returned)) out[player] = (out[player] || 0) - amount;
  return out;
}

// What a player won or lost on the hand, after any EV cashout.
export const playerNet = (hand: ParsedHand, player: string, contrib = contributions(hand)) =>
  (hand.collected[player] || 0) + (hand.cashout[player] || 0) - (contrib[player] || 0);

// Cash sessions: one table at one stake, played without a break of more than an hour. A GG cash
// file is one table session, but hands don't carry the file name, so it is rebuilt from the
// table and the times. Session ids look like "NLHRed46@2026-09-18T01:54:20".
const SESSION_GAP_MS = 60 * 60 * 1000;
export function cashSessionIds(hands: ParsedHand[]): Map<string, string> {
  const out = new Map<string, string>();
  const byTable = new Map<string, ParsedHand[]>();
  for (const hand of hands) {
    const key = `${hand.table}|${hand.bb}`;
    byTable.set(key, [...(byTable.get(key) || []), hand]);
  }
  for (const list of byTable.values()) {
    list.sort((a, b) => a.playedAt.localeCompare(b.playedAt) || a.id.localeCompare(b.id));
    let sessionId = '';
    let last = -Infinity;
    for (const hand of list) {
      const at = new Date(hand.playedAt).getTime();
      if (!sessionId || at - last > SESSION_GAP_MS) sessionId = `${hand.table}@${hand.playedAt}`;
      last = at;
      out.set(hand.id, sessionId);
    }
  }
  return out;
}

export interface HandFile { name: string; text: string }
export interface HandImportPlan {
  fresh: ParsedHand[];
  duplicates: number; // already saved, or repeated across the files
  unreadable: string[]; // files with no hands we could read
  tournaments: { id: string; name: string; hands: number; first: string; last: string; game: HandGame }[]; // cash: one per table session
  cashHands: number;
  tournamentHands: number;
}

export function planHandImport(files: HandFile[], existingIds: Set<string>): HandImportPlan {
  const seen = new Set(existingIds);
  const fresh: ParsedHand[] = [];
  const unreadable: string[] = [];
  let duplicates = 0;
  for (const file of files) {
    let read = 0;
    for (const chunk of splitHands(file.text)) {
      const hand = parseHand(chunk);
      if (!hand) continue;
      read++;
      if (seen.has(hand.id)) { duplicates++; continue; }
      seen.add(hand.id);
      fresh.push(hand);
    }
    if (!read) unreadable.push(file.name);
  }
  fresh.sort((a, b) => a.playedAt.localeCompare(b.playedAt) || a.id.localeCompare(b.id));
  const sessionIds = cashSessionIds(fresh.filter(hand => hand.game === 'cash'));
  const groups = new Map<string, HandImportPlan['tournaments'][number]>();
  for (const hand of fresh) {
    const key = hand.game === 'cash' ? sessionIds.get(hand.id)! : hand.tournamentId;
    const entry = groups.get(key) || { id: key, name: hand.game === 'cash' ? `${hand.tournamentName} · ${hand.table}` : hand.tournamentName, hands: 0, first: hand.playedAt, last: hand.playedAt, game: hand.game };
    entry.hands++; entry.last = hand.playedAt;
    groups.set(key, entry);
  }
  const cashHands = fresh.filter(hand => hand.game === 'cash').length;
  return { fresh, duplicates, unreadable, tournaments: [...groups.values()], cashHands, tournamentHands: fresh.length - cashHands };
}
