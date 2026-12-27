import { cashSessionIds } from './ggHandHistory';
import type { HandFacts } from './pokerHandAnalysis';

// Poker > Cash games > Analysis: results from cash hand histories. Money is in cents, win rates in
// big blinds per 100 hands (bb/100), which compares across stakes. "All-in EV" swaps the result of
// each all-in with cards shown for the equity hero had, which takes out most of the luck.

export interface CashSession {
  id: string;
  table: string;
  stake: string;
  bb: number;
  start: string;
  end: string;
  minutes: number;
  hands: number;
  net: number;
  netBb: number;
  evNetBb: number;
  evNet: number; // cents, all-in adjusted
  bbPer100: number;
  rake: number;
  vpip?: number;
}

export interface CashRow { key: string; label: string; hands: number; sessions: number; net: number; bbPer100?: number; evBbPer100?: number }
export interface CashBreakdown { id: string; title: string; note: string; rows: CashRow[] }
export interface CashPoint { i: number; playedAt: string; net: number; ev: number; cls: string; handNet: number }
// Running totals session by session (in the order they started): one point per session.
export interface CashSessionPoint { i: number; start: string; stake: string; hands: number; net: number; ev: number; sessionNet: number }
export interface CashInsight { tone: 'good' | 'bad' | 'neutral'; title: string; detail: string }

export interface CashResults {
  hands: number;
  sessions: CashSession[]; // newest first
  net: number;
  bbPer100?: number;
  evBbPer100?: number;
  evNet: number; // cents, all-in adjusted
  rake: number;
  rakeBbPer100?: number;
  minutes: number;
  hourly?: number; // cents per hour
  winningSessions: number;
  bestSession?: CashSession;
  worstSession?: CashSession;
  range?: [number, number]; // likely true win rate, bb/100 (95%)
  timeline: CashPoint[];
  sessionTimeline: CashSessionPoint[];
  breakdowns: CashBreakdown[];
  insights: CashInsight[];
}

// A typical 6-max no-limit player's results swing about 100 bb per 100 hands (one standard
// deviation). Used only to say how wide the uncertainty around a win rate is.
const STD_PER_100 = 100;
const MIN_ROW_HANDS = 30;

const minutesBetween = (a: string, b: string) => Math.max(0, (new Date(b).getTime() - new Date(a).getTime()) / 60000);
const dollars = (cents: number) => `${cents < 0 ? '-' : ''}$${Math.abs(cents / 100).toFixed(2)}`;
const per100 = (bb: number, hands: number) => (hands ? (bb / hands) * 100 : undefined);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYPARTS: { key: string; label: string; test: (hour: number) => boolean }[] = [
  { key: 'morning', label: 'Morning (6:00–12:00)', test: h => h >= 6 && h < 12 },
  { key: 'afternoon', label: 'Afternoon (12:00–18:00)', test: h => h >= 12 && h < 18 },
  { key: 'evening', label: 'Evening (18:00–24:00)', test: h => h >= 18 },
  { key: 'night', label: 'Late night (0:00–6:00)', test: h => h < 6 },
];

function row(key: string, label: string, facts: HandFacts[], sessionOf: Map<string, string>): CashRow {
  const bb = facts.reduce((sum, f) => sum + f.netBb, 0);
  const ev = facts.reduce((sum, f) => sum + f.evNetBb, 0);
  return {
    key,
    label,
    hands: facts.length,
    sessions: new Set(facts.map(f => sessionOf.get(f.hand.id))).size,
    net: facts.reduce((sum, f) => sum + f.net, 0),
    bbPer100: per100(bb, facts.length),
    evBbPer100: per100(ev, facts.length),
  };
}
function groupRows(facts: HandFacts[], sessionOf: Map<string, string>, keyOf: (f: HandFacts) => { key: string; label: string; order: number }) {
  const groups = new Map<string, { label: string; order: number; facts: HandFacts[] }>();
  for (const f of facts) {
    const { key, label, order } = keyOf(f);
    const group = groups.get(key) || { label, order, facts: [] };
    group.facts.push(f);
    groups.set(key, group);
  }
  return [...groups.entries()].sort((a, b) => a[1].order - b[1].order).map(([key, group]) => row(key, group.label, group.facts, sessionOf));
}

export function cashResults(input: HandFacts[]): CashResults {
  const facts = input.filter(f => f.hand.game === 'cash').sort((a, b) => a.hand.playedAt.localeCompare(b.hand.playedAt) || a.hand.id.localeCompare(b.hand.id));
  const sessionOf = cashSessionIds(facts.map(f => f.hand));

  const bySession = new Map<string, HandFacts[]>();
  for (const f of facts) {
    const id = sessionOf.get(f.hand.id)!;
    bySession.set(id, [...(bySession.get(id) || []), f]);
  }
  const sessions: CashSession[] = [...bySession.entries()].map(([id, list]) => {
    const first = list[0].hand, last = list[list.length - 1].hand;
    const netBb = list.reduce((sum, f) => sum + f.netBb, 0);
    const decided = list.filter(f => f.decided);
    return {
      id,
      table: first.table,
      stake: first.tournamentName,
      bb: first.bb,
      start: first.playedAt,
      end: last.playedAt,
      minutes: minutesBetween(first.playedAt, last.playedAt) + 1, // the last hand takes about a minute too
      hands: list.length,
      net: list.reduce((sum, f) => sum + f.net, 0),
      netBb,
      evNetBb: list.reduce((sum, f) => sum + f.evNetBb, 0),
      evNet: Math.round(list.reduce((sum, f) => sum + f.evNetBb * f.hand.bb, 0)),
      bbPer100: (netBb / list.length) * 100,
      rake: list.reduce((sum, f) => sum + f.rake, 0),
      vpip: decided.length ? decided.filter(f => f.vpip).length / decided.length : undefined,
    };
  }).sort((a, b) => b.start.localeCompare(a.start));

  const netBb = facts.reduce((sum, f) => sum + f.netBb, 0);
  const evBb = facts.reduce((sum, f) => sum + f.evNetBb, 0);
  const net = facts.reduce((sum, f) => sum + f.net, 0);
  const evNet = facts.reduce((sum, f) => sum + f.evNetBb * f.hand.bb, 0);
  const rake = facts.reduce((sum, f) => sum + f.rake, 0);
  const rakeBb = facts.reduce((sum, f) => sum + f.rake / f.hand.bb, 0);
  // Tables played at the same time overlap: count the clock time once.
  const spans = sessions.map(s => [new Date(s.start).getTime(), new Date(s.end).getTime() + 60000] as const).sort((a, b) => a[0] - b[0]);
  let minutes = 0, cursor = -Infinity;
  for (const [start, end] of spans) {
    if (end <= cursor) continue;
    minutes += (end - Math.max(start, cursor)) / 60000;
    cursor = end;
  }

  let running = 0, runningEv = 0;
  const timeline = facts.map((f, i) => {
    running += f.net;
    runningEv += f.evNetBb * f.hand.bb;
    return { i: i + 1, playedAt: f.hand.playedAt, net: running, ev: Math.round(runningEv), cls: f.cls, handNet: f.net };
  });

  let sessionRunning = 0, sessionRunningEv = 0;
  const sessionTimeline = [...sessions].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id)).map((s, i) => {
    sessionRunning += s.net;
    sessionRunningEv += s.evNet;
    return { i: i + 1, start: s.start, stake: s.stake, hands: s.hands, net: sessionRunning, ev: sessionRunningEv, sessionNet: s.net };
  });

  const bbPer100 = per100(netBb, facts.length);
  const margin = facts.length ? (1.96 * STD_PER_100) / Math.sqrt(facts.length / 100) : 0;
  const ranked = [...sessions].sort((a, b) => b.net - a.net);

  // Minutes into the session, to see whether results fade as a session gets long.
  const sessionStart = new Map(sessions.map(s => [s.id, s.start]));
  const breakdowns: CashBreakdown[] = [
    {
      id: 'stake', title: 'By stake', note: 'bb/100 compares across stakes; profit is in dollars.',
      rows: groupRows(facts, sessionOf, f => ({ key: f.hand.tournamentName, label: f.hand.tournamentName, order: f.hand.bb })),
    },
    {
      id: 'players', title: 'By table size', note: 'Players dealt in. Short-handed tables play looser and swing more.',
      rows: groupRows(facts, sessionOf, f => {
        const n = f.hand.seats.length;
        const key = n <= 3 ? '2-3' : n <= 5 ? '4-5' : '6';
        return { key, label: key === '2-3' ? '2–3 players' : key === '4-5' ? '4–5 players' : 'Full (6 players)', order: n <= 3 ? 0 : n <= 5 ? 1 : 2 };
      }),
    },
    {
      id: 'into', title: 'Time into the session', note: 'Hands by how long you had been at that table. A fade late in sessions can mean fatigue or tilt.',
      rows: groupRows(facts, sessionOf, f => {
        const m = minutesBetween(sessionStart.get(sessionOf.get(f.hand.id)!)!, f.hand.playedAt);
        return m < 30 ? { key: 'early', label: 'First 30 minutes', order: 0 } : m < 60 ? { key: 'mid', label: '30–60 minutes', order: 1 } : { key: 'late', label: 'After an hour', order: 2 };
      }),
    },
    {
      id: 'time', title: 'Time of day', note: 'When the hand was played, local time from the files.',
      rows: groupRows(facts, sessionOf, f => {
        const hour = Number(f.hand.playedAt.slice(11, 13));
        const index = DAYPARTS.findIndex(part => part.test(hour));
        return { key: DAYPARTS[index].key, label: DAYPARTS[index].label, order: index };
      }),
    },
    {
      id: 'day', title: 'Day of the week', note: 'Weekends often have softer games.',
      rows: groupRows(facts, sessionOf, f => {
        const day = new Date(`${f.hand.playedAt.slice(0, 10)}T12:00:00`).getDay();
        return { key: String(day), label: WEEKDAYS[day], order: (day + 6) % 7 };
      }),
    },
    {
      id: 'month', title: 'By month', note: 'Newest first.',
      rows: groupRows(facts, sessionOf, f => {
        const key = f.hand.playedAt.slice(0, 7);
        const label = new Date(`${key}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
        return { key, label, order: -Number(key.replace('-', '')) };
      }),
    },
  ];

  const insights: CashInsight[] = [];
  if (facts.length && bbPer100 !== undefined) {
    const low = bbPer100 - margin, high = bbPer100 + margin;
    insights.push({
      tone: 'neutral',
      title: `${facts.length.toLocaleString()} hands: your real win rate is likely between ${low.toFixed(0)} and ${high > 0 ? '+' : ''}${high.toFixed(0)} bb/100`,
      detail: `Cash results swing about ${STD_PER_100} bb per 100 hands, so short samples say little. It takes around 50,000 hands to pin a win rate within ±1 bb/100. Judge the decisions under Hands, not the total.`,
    });
  }
  const allInHands = facts.filter(f => f.allIn);
  const luckBb = netBb - evBb;
  if (allInHands.length >= 3) {
    const luckUsd = net - evNet;
    insights.push({
      tone: 'neutral',
      title: Math.abs(luckBb) < 20 ? 'All-ins ran close to expectation' : luckBb < 0 ? `Running ${dollars(Math.abs(luckUsd))} below all-in EV` : `Running ${dollars(luckUsd)} above all-in EV`,
      detail: `Over ${allInHands.length} all-ins with cards shown, your equity was worth ${dollars(evNet)} in total; the cards gave you ${dollars(net)}. All-in EV is ${evBb / facts.length * 100 > 0 ? '+' : ''}${(evBb / facts.length * 100).toFixed(1)} bb/100 against ${bbPer100! > 0 ? '+' : ''}${bbPer100!.toFixed(1)} actual.`,
    });
  }
  if (rake > 0 && facts.length) {
    const rakePer100 = (rakeBb / facts.length) * 100;
    insights.push({
      tone: rakePer100 > 8 ? 'bad' : 'neutral',
      title: `Rake: ${dollars(rake)} (${rakePer100.toFixed(1)} bb/100)`,
      detail: `Your share of the rake, by what you put in each raked pot. ${rakePer100 > 8 ? 'That is a big hurdle: playing fewer, bigger pots preflop (raise or fold, fewer limps and cold calls) and any rakeback lower it.' : 'Rakeback, if you have it, comes back on top of these results.'}`,
    });
  }
  const stakeRows = breakdowns[0].rows.filter(r => r.hands >= 200);
  if (stakeRows.length >= 2) {
    const best = [...stakeRows].sort((a, b) => (b.bbPer100 ?? 0) - (a.bbPer100 ?? 0))[0];
    const worst = [...stakeRows].sort((a, b) => (a.bbPer100 ?? 0) - (b.bbPer100 ?? 0))[0];
    if (best.key !== worst.key) insights.push({ tone: 'neutral', title: `Best stake so far: ${best.label}`, detail: `${best.bbPer100!.toFixed(1)} bb/100 over ${best.hands} hands, against ${worst.bbPer100!.toFixed(1)} at ${worst.label}. Still a small sample at both.` });
  }
  const into = breakdowns[2].rows;
  const early = into.find(r => r.key === 'early'), late = into.find(r => r.key === 'late');
  if (early && late && late.hands >= 150 && early.hands >= 150 && (late.bbPer100 ?? 0) < (early.bbPer100 ?? 0) - 30) {
    insights.push({ tone: 'bad', title: 'Results fade after an hour at a table', detail: `${early.bbPer100!.toFixed(0)} bb/100 in the first 30 minutes, ${late.bbPer100!.toFixed(0)} after an hour. Shorter sessions or a break may help; check the late hands for tilt.` });
  }
  const stacked = facts.filter(f => f.busted);
  if (stacked.length >= 2) {
    const behind = stacked.filter(f => f.allIn && f.allIn.equity < 0.4).length;
    insights.push({
      tone: behind > stacked.length / 2 ? 'bad' : 'neutral',
      title: `Lost a whole stack ${stacked.length} time${stacked.length === 1 ? '' : 's'}`,
      detail: `${behind} of them all-in with the worse hand when cards were shown. ${behind > stacked.length / 2 ? 'Most stack-offs were behind: review them under Hands → Key hands → Lost stack.' : 'Review them under Hands → Key hands → Lost stack.'}`,
    });
  }

  return {
    hands: facts.length,
    sessions,
    net,
    bbPer100,
    evBbPer100: per100(evBb, facts.length),
    evNet,
    rake,
    rakeBbPer100: per100(rakeBb, facts.length),
    minutes,
    hourly: minutes >= 30 ? (net / minutes) * 60 : undefined,
    winningSessions: sessions.filter(s => s.net > 0).length,
    bestSession: ranked[0],
    worstSession: ranked.length > 1 ? ranked[ranked.length - 1] : undefined,
    range: facts.length && bbPer100 !== undefined ? [bbPer100 - margin, bbPer100 + margin] : undefined,
    timeline,
    sessionTimeline,
    breakdowns: breakdowns.map(b => ({ ...b, rows: b.rows.filter(r => r.hands > 0) })),
    insights,
  };
}

export { MIN_ROW_HANDS };

// Imported hands against the cash sessions logged by hand, day by day. The two come from
// different places (buy-in and cash-out typed in, against the hands in the files), so they
// only agree when every hand of the day was imported and every session was logged.
export interface CashDayCheck {
  date: string; // YYYY-MM-DD
  logged?: number; // cents, from logged sessions
  loggedSessions: number;
  loggedHours?: number;
  hands?: number; // cents, from imported hands
  handCount: number;
  tables: number;
  difference?: number; // hands less logged, cents, when both exist
}
export interface CashReconciliation {
  days: CashDayCheck[]; // newest first
  logged: number;
  hands: number;
  matched: number; // days within a dollar
  onlyLogged: number;
  onlyHands: number;
  bothDifference: number; // hands less logged over the days that have both, cents
}
export function reconcileCash(facts: HandFacts[], logged: { sessionDate: string; buyInUsd: number; cashOutUsd: number; durationHours?: number }[]): CashReconciliation {
  const days = new Map<string, CashDayCheck & { tableSet: Set<string> }>();
  const day = (date: string) => {
    let entry = days.get(date);
    if (!entry) { entry = { date, loggedSessions: 0, handCount: 0, tables: 0, tableSet: new Set() }; days.set(date, entry); }
    return entry;
  };
  for (const f of facts) {
    const entry = day(f.hand.playedAt.slice(0, 10));
    entry.hands = (entry.hands || 0) + f.net;
    entry.handCount++;
    entry.tableSet.add(f.hand.table);
  }
  for (const s of logged) {
    const entry = day(s.sessionDate.slice(0, 10));
    entry.logged = (entry.logged || 0) + Math.round((Number(s.cashOutUsd || 0) - Number(s.buyInUsd || 0)) * 100);
    entry.loggedSessions++;
    if (s.durationHours) entry.loggedHours = (entry.loggedHours || 0) + s.durationHours;
  }
  const out = [...days.values()].map(({ tableSet, ...entry }) => ({
    ...entry,
    tables: tableSet.size,
    difference: entry.hands !== undefined && entry.logged !== undefined ? entry.hands - entry.logged : undefined,
  })).sort((a, b) => b.date.localeCompare(a.date));
  const both = out.filter(d => d.difference !== undefined);
  return {
    days: out,
    logged: out.reduce((sum, d) => sum + (d.logged || 0), 0),
    hands: out.reduce((sum, d) => sum + (d.hands || 0), 0),
    matched: both.filter(d => Math.abs(d.difference!) < 100).length,
    onlyLogged: out.filter(d => d.logged !== undefined && d.hands === undefined).length,
    onlyHands: out.filter(d => d.hands !== undefined && d.logged === undefined).length,
    bothDifference: both.reduce((sum, d) => sum + d.difference!, 0),
  };
}

// ---- Cash sessions built from the hands ------------------------------------------------
// Each table session in the imported hands becomes a cash-session record, so Sessions,
// Overview and Bankroll use the same numbers as the hand analysis. A record made this way
// carries a marker in its notes and a stable id, so building again updates it in place.

const MARKER = /\[gg-hands:([^\]]+)\]/;
export const handSessionKey = (notes?: string) => notes?.match(MARKER)?.[1];
export const isHandSession = (session: { notes?: string }) => Boolean(handSessionKey(session.notes));

// A UUID that is always the same for the same text (FNV-1a, four rounds), as the database
// wants uuid ids.
export function stableUuid(text: string): string {
  let hex = '';
  for (let round = 0; round < 4; round++) {
    let hash = 0x811c9dc5 ^ round;
    for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
    hex += hash.toString(16).padStart(8, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export interface HandSessionRecord {
  id: string;
  investmentId: string;
  sessionDate: string;
  game: string;
  venue: string;
  buyInUsd: number;
  cashOutUsd: number;
  durationHours: number;
  notes: string;
}

export function handSessionRecords(facts: HandFacts[]): HandSessionRecord[] {
  const sessionOf = cashSessionIds(facts.map(f => f.hand));
  const groups = new Map<string, HandFacts[]>();
  for (const f of facts) {
    const key = sessionOf.get(f.hand.id);
    if (!key) continue;
    const list = groups.get(key) || [];
    list.push(f);
    groups.set(key, list);
  }
  return [...groups.entries()].map(([key, list]) => {
    list.sort((a, b) => a.hand.playedAt.localeCompare(b.hand.playedAt));
    const first = list[0].hand;
    const last = list[list.length - 1].hand;
    const net = list.reduce((sum, f) => sum + f.net, 0);
    const startStack = first.seats.find(s => s.hero)?.stack || 0;
    // Hand histories give the result exactly but not top-ups, so the buy-in is the first
    // stack, raised if needed so the cash-out isn't below zero.
    const buyIn = Math.max(startStack, -net);
    const minutes = minutesBetween(first.playedAt, last.playedAt) + 1;
    const clock = (iso: string) => iso.slice(11, 16);
    return {
      id: stableUuid(`gg-cash:${key}`),
      investmentId: '',
      sessionDate: first.playedAt.slice(0, 10),
      game: first.tournamentName,
      venue: `GG · ${first.table}`,
      buyInUsd: buyIn / 100,
      cashOutUsd: (buyIn + net) / 100,
      durationHours: Math.round((minutes / 60) * 100) / 100,
      notes: `From GG hand histories: ${list.length} hands, ${clock(first.playedAt)}–${clock(last.playedAt)}. [gg-hands:${key}]`,
    };
  }).sort((a, b) => a.sessionDate.localeCompare(b.sessionDate) || a.notes.localeCompare(b.notes));
}

export interface SessionSyncPlan<T> {
  add: HandSessionRecord[];
  update: HandSessionRecord[];
  unchanged: number;
  stale: T[]; // built from hands that are no longer imported
  manualSameDay: T[]; // logged by hand on a day the hands cover
}
export function planSessionSync<T extends { id: string; sessionDate: string; buyInUsd: number; cashOutUsd: number; durationHours?: number; game?: string; venue?: string; notes?: string }>(records: HandSessionRecord[], existing: T[]): SessionSyncPlan<T> {
  const byId = new Map(existing.map(s => [s.id, s]));
  const ids = new Set(records.map(r => r.id));
  const days = new Set(records.map(r => r.sessionDate));
  const add: HandSessionRecord[] = []; const update: HandSessionRecord[] = []; let unchanged = 0;
  for (const record of records) {
    const current = byId.get(record.id);
    if (!current) add.push(record);
    else if (current.sessionDate !== record.sessionDate || Math.abs(current.buyInUsd - record.buyInUsd) > 0.004 || Math.abs(current.cashOutUsd - record.cashOutUsd) > 0.004 || current.notes !== record.notes || current.game !== record.game || current.venue !== record.venue || current.durationHours !== record.durationHours) update.push({ ...record, investmentId: (current as { investmentId?: string }).investmentId || '' });
    else unchanged++;
  }
  return {
    add, update, unchanged,
    stale: existing.filter(s => isHandSession(s) && !ids.has(s.id)),
    manualSameDay: existing.filter(s => !isHandSession(s) && days.has(s.sessionDate.slice(0, 10))),
  };
}
