import type { PokerMttTournament } from '../types';
import { ggMeta } from './ggTournamentImport';
import { buyInPerEntry, isInTheMoney, tournamentProfit, tournamentWinnings } from './pokerService';

// Tournament results analysis: where the money is won and lost (by format, speed, buy-in, bullets,
// start time and event), how deep you go, and plain-language takeaways. Field size and start time
// come from the notes GG imports write; tournaments without them are left out of those parts.

export interface SegmentRow {
  key: string;
  label: string;
  count: number;
  entries: number;
  buyIns: number;
  winnings: number;
  profit: number;
  roi?: number;
  itm: number;
  itmRate?: number;
}

export interface Breakdown { id: string; title: string; rows: SegmentRow[] }

export interface FinishBucket { key: string; label: string; count: number; paid: number }

export interface Insight { tone: 'good' | 'bad' | 'neutral'; title: string; detail: string }

export interface TournamentAnalysis {
  count: number;
  entries: number;
  profit: number;
  roi?: number;
  itmRate?: number;
  withField: number; // tournaments with a known field size
  medianFinish?: number; // fraction of the field finishing ahead of you (0.26 = top 26%)
  deepRuns: number; // top 5% of the field
  finalTables: number; // placement 9 or better
  biggestMultiple?: number; // best end reward / buy-in
  minCashes: number; // end reward under 3x the buy-in
  cashes: number;
  avgBuyIn?: number; // average cost of one entry, USD
  buyInsNet?: number; // profit measured in average buy-ins
  longestDry: number; // most tournaments in a row without a cash
  bestCash?: { name: string; date: string; amount: number };
  buckets: FinishBucket[];
  breakdowns: Breakdown[];
  insights: Insight[];
}

// Segments with fewer events than this aren't used for best/worst takeaways.
export const MIN_SEGMENT = 5;

const isTurbo = (t: PokerMttTournament) => /turbo|hyper|speed|flash/i.test(t.tournamentName);
// "Bounty Hunters Special $8.88" -> "Bounty Hunters Special": the same event at any buy-in.
export const eventFamily = (name: string) => name.replace(/\[.*?\]/g, '').replace(/[$¥€£₹]\s?[\d,.]+[KkMm]?(\s*GTD)?/g, '').replace(/[,\s]+$/g, '').replace(/\s{2,}/g, ' ').trim() || name;

const buyInBand = (t: PokerMttTournament) => {
  const value = buyInPerEntry(t);
  return value < 5 ? ['a', 'Under $5'] : value < 10 ? ['b', '$5 to $9.99'] : value < 25 ? ['c', '$10 to $24.99'] : ['d', '$25 and up'];
};
const timeBand = (time?: string) => {
  if (!time) return undefined;
  const hour = Number(time.split(':')[0]);
  return hour < 12 ? ['a', 'Morning (before 12:00)'] : hour < 17 ? ['b', 'Afternoon (12:00-16:59)'] : hour < 21 ? ['c', 'Evening (17:00-20:59)'] : ['d', 'Late (21:00 and after)'];
};
const weekday = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00`).getDay();

export function segment(rows: PokerMttTournament[], key: string, label: string): SegmentRow {
  const buyIns = rows.reduce((sum, t) => sum + Number(t.buyInUsd || 0), 0);
  const winnings = rows.reduce((sum, t) => sum + tournamentWinnings(t), 0);
  const itm = rows.filter(isInTheMoney).length;
  return {
    key, label, count: rows.length,
    entries: rows.reduce((sum, t) => sum + (Number(t.entries) || 1), 0),
    buyIns, winnings, profit: winnings - buyIns,
    roi: buyIns > 0 ? (winnings - buyIns) / buyIns : undefined,
    itm, itmRate: rows.length ? itm / rows.length : undefined,
  };
}

const groupBy = (rows: PokerMttTournament[], pick: (t: PokerMttTournament) => string[] | undefined): SegmentRow[] => {
  const groups = new Map<string, { label: string; rows: PokerMttTournament[] }>();
  for (const t of rows) {
    const picked = pick(t);
    if (!picked) continue;
    const [key, label] = picked;
    const group = groups.get(key) || { label, rows: [] };
    group.rows.push(t);
    groups.set(key, group);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, group]) => segment(group.rows, key, group.label));
};

const fieldBand = (players?: number) => {
  if (!players) return undefined;
  return players < 500 ? ['a', 'Under 500 players'] : players < 2000 ? ['b', '500 to 1,999'] : players < 5000 ? ['c', '2,000 to 4,999'] : ['d', '5,000 and up'];
};

const pct = (value?: number) => (value === undefined ? '-' : `${value > 0 ? '+' : ''}${Math.round(value * 100)}%`);

export function analyzeTournaments(tournaments: PokerMttTournament[]): TournamentAnalysis {
  const all = segment(tournaments, 'all', 'All');
  const fielded = tournaments.map(t => ({ t, players: ggMeta(t.notes).players })).filter((x): x is { t: PokerMttTournament; players: number } => Boolean(x.players && x.t.placement && x.t.placement <= x.players));
  const finishes = fielded.map(x => x.t.placement! / x.players).sort((a, b) => a - b);
  const median = finishes.length ? (finishes.length % 2 ? finishes[(finishes.length - 1) / 2] : (finishes[finishes.length / 2 - 1] + finishes[finishes.length / 2]) / 2) : undefined;
  const cashes = tournaments.filter(isInTheMoney);
  const multiples = cashes.map(t => t.cashoutUsd / Math.max(0.01, buyInPerEntry(t)));

  const BUCKETS: [string, string, number][] = [['top1', 'Top 1%', 0.01], ['top5', '1-5%', 0.05], ['top15', '5-15%', 0.15], ['top30', '15-30%', 0.3], ['top50', '30-50%', 0.5], ['rest', '50-100%', 1.01]];
  const buckets: FinishBucket[] = BUCKETS.map(([key, label]) => ({ key, label, count: 0, paid: 0 }));
  for (const { t, players } of fielded) {
    const index = BUCKETS.findIndex(([, , limit]) => t.placement! / players <= limit);
    buckets[index].count += 1;
    if (isInTheMoney(t)) buckets[index].paid += 1;
  }

  const families = groupBy(tournaments, t => { const family = eventFamily(t.tournamentName); return [family.toLowerCase(), family]; })
    .sort((a, b) => b.count - a.count || a.profit - b.profit);
  const breakdowns: Breakdown[] = [
    { id: 'format', title: 'Format', rows: groupBy(tournaments, t => (t.isBounty || t.bountyUsd > 0 ? ['bounty', 'Bounty / knockout'] : ['regular', 'Regular'])) },
    { id: 'speed', title: 'Speed', rows: groupBy(tournaments, t => (isTurbo(t) ? ['turbo', 'Turbo / hyper'] : ['normal', 'Regular speed'])) },
    { id: 'buyin', title: 'Buy-in per entry', rows: groupBy(tournaments, buyInBand) },
    { id: 'bullets', title: 'Bullets', rows: groupBy(tournaments, t => ((t.entries || 1) > 1 ? ['re', 'Re-entered'] : ['single', 'Single bullet'])) },
    { id: 'time', title: 'Start time', rows: groupBy(tournaments, t => timeBand(ggMeta(t.notes).startTime)) },
    { id: 'day', title: 'Day', rows: groupBy(tournaments, t => (weekday(t.tournamentDate) === 0 ? ['sun', 'Sunday'] : weekday(t.tournamentDate) === 6 ? ['sat', 'Saturday'] : ['week', 'Weekday'])) },
    { id: 'field', title: 'Field size', rows: groupBy(tournaments, t => fieldBand(ggMeta(t.notes).players)) },
    { id: 'month', title: 'Month', rows: groupBy(tournaments, t => [t.tournamentDate.slice(0, 7), new Date(`${t.tournamentDate.slice(0, 7)}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })]).reverse() },
    { id: 'event', title: 'Event', rows: families },
  ];

  const deepRuns = finishes.filter(f => f <= 0.05).length;
  const avgBuyIn = all.entries ? all.buyIns / all.entries : undefined;
  const buyInsNet = avgBuyIn ? all.profit / avgBuyIn : undefined;
  // Longest run of tournaments without a cash, in date order.
  let longestDry = 0, dry = 0;
  for (const t of [...tournaments].sort((a, b) => a.tournamentDate.localeCompare(b.tournamentDate))) {
    if (isInTheMoney(t)) dry = 0; else { dry += 1; longestDry = Math.max(longestDry, dry); }
  }
  const best = cashes.reduce<PokerMttTournament | undefined>((top, t) => (!top || tournamentWinnings(t) > tournamentWinnings(top) ? t : top), undefined);
  const insights: Insight[] = [];
  if (tournaments.length) {
    if (tournaments.length < 200) {
      insights.push({ tone: 'neutral', title: `Small sample: ${tournaments.length} tournaments`, detail: 'Large-field results swing hard: winning players often run below zero for several hundred events. Read these as hints to watch, not verdicts.' });
    }
    const minCashes = multiples.filter(m => m < 3).length;
    if (cashes.length >= 3 && all.itmRate !== undefined && all.itmRate >= 0.15 && (Math.max(...multiples) < 10 || deepRuns === 0)) {
      insights.push({ tone: 'bad', title: 'You cash, but don\'t go deep', detail: `In the money in ${Math.round(all.itmRate * 100)}% of events (a typical field is paid ~15%), yet ${minCashes} of ${cashes.length} cashes were under 3x the buy-in and the best was ${Math.max(...multiples).toFixed(1)}x. Tournament profit comes from the few final tables, so once you're near or in the money, accumulate chips rather than ladder: open and 3-bet more against shorter stacks, and steal blinds wider.` });
    } else if (deepRuns > 0) {
      insights.push({ tone: 'good', title: `${deepRuns} deep run${deepRuns === 1 ? '' : 's'} (top 5%)`, detail: 'Deep runs are where tournament profit comes from; keep playing for chips late on.' });
    }
    if (median !== undefined) {
      insights.push({ tone: median < 0.4 ? 'good' : median > 0.6 ? 'bad' : 'neutral', title: `Typical finish: top ${Math.round(median * 100)}% of the field`, detail: median < 0.4 ? 'You usually outlast most of the field, so early-game play isn\'t the leak; the money is made (or missed) late.' : 'You often bust in the first half of the field; early-stage hand selection and avoiding marginal all-ins deep-stacked is the first thing to tighten.' });
    }
    if (buyInsNet !== undefined && avgBuyIn && tournaments.length >= 10) {
      insights.push({
        tone: buyInsNet >= 0 ? 'good' : 'neutral',
        title: `${buyInsNet >= 0 ? 'Up' : 'Down'} ${Math.abs(buyInsNet).toFixed(0)} buy-ins`,
        detail: `At an average ${avgBuyIn.toFixed(2)} USD per entry. Tournament swings of 100+ buy-ins are normal even for winning players, so keep 100-200 buy-ins in your bankroll for this level.${longestDry >= 10 ? ` Your longest run without a cash was ${longestDry} tournaments.` : ''}`,
      });
    }
    const bullets = breakdowns.find(b => b.id === 'bullets')!.rows;
    const re = bullets.find(r => r.key === 're');
    const single = bullets.find(r => r.key === 'single');
    if (re && single && re.count >= 3 && single.count >= 3 && re.roi !== undefined && single.roi !== undefined && re.roi < single.roi - 0.15) {
      insights.push({ tone: 'bad', title: 'Re-entries are costing you', detail: `Events you re-entered returned ${pct(re.roi)} against ${pct(single.roi)} single-bullet, and cost ${Math.abs(re.profit).toFixed(2)} USD. Decide a bullet limit before registering, and skip the re-entry after a tilting bust.` });
    }
    const candidates = breakdowns.filter(b => b.id !== 'event').flatMap(b => b.rows.filter(r => r.count >= MIN_SEGMENT && r.count < tournaments.length && r.roi !== undefined).map(r => ({ ...r, title: b.title })));
    if (candidates.length >= 2) {
      const best = candidates.reduce((a, b) => (b.roi! > a.roi! ? b : a));
      const worst = candidates.reduce((a, b) => (b.roi! < a.roi! ? b : a));
      if (best.roi! - worst.roi! >= 0.2) {
        insights.push(best.roi! >= 0
          ? { tone: 'good', title: `Best: ${best.label.toLowerCase()} (${pct(best.roi)})`, detail: `${best.title}: ${best.count} events, +${best.profit.toFixed(2)} USD. Leaning into this is the easiest change to make.` }
          : { tone: 'neutral', title: `Least costly: ${best.label.toLowerCase()} (${pct(best.roi)})`, detail: `${best.title}: ${best.count} events, ${best.profit.toFixed(2)} USD. Still losing, but less than anything else you play; if you trim your schedule, keep these.` });
        insights.push({ tone: 'bad', title: `Worst: ${worst.label.toLowerCase()} (${pct(worst.roi)})`, detail: `${worst.title}: ${worst.count} events, ${worst.profit.toFixed(2)} USD. Play fewer of these, or study them, until the results turn.` });
      }
    }
    const bounty = tournaments.filter(t => t.isBounty || t.bountyUsd > 0);
    const bountyFinishes = bounty.map(t => ({ t, players: ggMeta(t.notes).players })).filter(x => x.players && x.t.placement && x.t.placement / x.players <= 0.15 && tournamentWinnings(x.t) === 0);
    if (bountyFinishes.length >= 2) {
      insights.push({ tone: 'bad', title: `${bountyFinishes.length} bounty events with a top-15% finish and nothing won`, detail: 'Surviving deep without collecting a single bounty means you\'re folding through the spots bounties pay for. With a bounty on the line, call all-ins from players you cover wider.' });
    }
  }

  return {
    count: tournaments.length,
    entries: all.entries,
    profit: all.profit,
    roi: all.roi,
    itmRate: all.itmRate,
    withField: fielded.length,
    medianFinish: median,
    deepRuns,
    finalTables: tournaments.filter(t => t.placement && t.placement <= 9).length,
    biggestMultiple: multiples.length ? Math.max(...multiples) : undefined,
    minCashes: multiples.filter(m => m < 3).length,
    cashes: cashes.length,
    avgBuyIn,
    buyInsNet,
    longestDry,
    bestCash: best ? { name: best.tournamentName, date: best.tournamentDate, amount: tournamentWinnings(best) } : undefined,
    buckets,
    breakdowns,
    insights,
  };
}
