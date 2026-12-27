import test from 'node:test';
import assert from 'node:assert/strict';
import { eventFamily, analyzeTournaments } from '../services/pokerAnalysisService';
import { ggMeta, linkSummary, nameSimilarity, parseGgSummary, planGgImport, summaryToTournament } from '../services/ggTournamentImport';
import type { PokerMttTournament } from '../types';

const summary = (lines: string[]) => lines.join('\n');
const BOUNTY_CASH = summary([
  'Tournament #323101701, Bounty Hunters Special $8.88, Hold\'em No Limit',
  'Buy-in: $4.17+$0.71+$4',
  '3269 Players',
  'Total Prize Pool: $26,707.73',
  'Tournament started 2026/11/03 22:30:00 ',
  '153th : Hero, $24.17',
  'You finished the tournament in 153th place.',
  'You received a total of $24.17.',
]);
const BOUNTY_ONLY = summary([
  'Tournament #323239635, Bounty Hunters Special $8.88, Hold\'em No Limit',
  'Buy-in: $4.17+$0.71+$4',
  '1360 Players',
  'Tournament started 2026/11/04 13:30:00 ',
  '755th : Hero, $2',
  'You finished the tournament in 755th place.',
  'You made 1 re-entries and received a total of $2.',
]);
const CNY = summary([
  'Tournament #324976237, Zodiac Sunday Mini Main ¥55, Hold\'em No Limit',
  'Buy-in: ¥50.6+¥4.4',
  '4988 Players',
  'Tournament started 2026/11/08 20:05:00 ',
  '3657th : Hero, ¥0',
  'You finished the tournament in 3657th place.',
  'You received a total of ¥0.',
]);
const COMMA_NAME = summary([
  'Tournament #324675797, GGMasters Asia $25, $35K GTD, Hold\'em No Limit',
  'Buy-in: $23+$2',
  '1563 Players',
  'Tournament started 2026/11/10 19:00:00 ',
  'You finished the tournament in 886th place.',
  'You received a total of $1,234.5.',
]);

test('parses a GG tournament summary', () => {
  const parsed = parseGgSummary(BOUNTY_CASH)!;
  assert.equal(parsed.ggId, '323101701');
  assert.equal(parsed.name, 'Bounty Hunters Special $8.88');
  assert.equal(parsed.currency, 'USD');
  assert.equal(parsed.perEntry, 8.88);
  assert.equal(parsed.entries, 1);
  assert.equal(parsed.players, 3269);
  assert.equal(parsed.placement, 153);
  assert.equal(parsed.won, 24.17);
  assert.equal(parsed.isBounty, true);
  assert.equal(parsed.date, '2026-11-03');
  assert.equal(parsed.startTime, '22:30');
});

test('names with commas, thousands separators, re-entries and yuan events', () => {
  const named = parseGgSummary(COMMA_NAME)!;
  assert.equal(named.name, 'GGMasters Asia $25, $35K GTD');
  assert.equal(named.won, 1234.5);
  assert.equal(named.isBounty, false);
  assert.equal(parseGgSummary(BOUNTY_ONLY)!.entries, 2);
  const yuan = parseGgSummary(CNY)!;
  assert.equal(yuan.currency, 'CNY');
  assert.equal(yuan.perEntry, 55);
  assert.equal(parseGgSummary('not a summary'), null);
});

test('bounty payouts outside the paid places are bounties, inside them a cash', () => {
  const cash = summaryToTournament(parseGgSummary(BOUNTY_CASH)!, 1);
  assert.equal(cash.cashoutUsd, 24.17);
  assert.equal(cash.bountyUsd, 0);
  const bounty = summaryToTournament(parseGgSummary(BOUNTY_ONLY)!, 1);
  assert.equal(bounty.cashoutUsd, 0);
  assert.equal(bounty.bountyUsd, 2);
  assert.equal(bounty.buyInUsd, 17.76);
  assert.equal(bounty.entries, 2);
});

test('converts other currencies to USD and records it in the notes', () => {
  const t = summaryToTournament(parseGgSummary(CNY)!, 7.2);
  assert.equal(t.buyInUsd, 7.64);
  assert.match(t.notes!, /GG #324976237 · 4,988 players · started 20:05 · 55 CNY per entry at 1 USD = 7\.2000 CNY/);
  assert.deepEqual(ggMeta(t.notes), { ggId: '324976237', players: 4988, startTime: '20:05' });
});

test('import skips tournaments already logged and repeated files', () => {
  const existing = [summaryToTournament(parseGgSummary(BOUNTY_CASH)!, 1)];
  const plan = planGgImport([
    { name: 'a.txt', text: BOUNTY_CASH },
    { name: 'b.txt', text: CNY },
    { name: 'b copy.txt', text: CNY },
    { name: 'notes.txt', text: 'hello' },
  ], existing);
  assert.equal(plan.fresh.length, 1);
  assert.equal(plan.duplicates.length, 2);
  assert.deepEqual(plan.unreadable, ['notes.txt']);
  assert.deepEqual(plan.currencies, ['CNY']);
});

test('event families ignore the buy-in', () => {
  assert.equal(eventFamily('Bounty Hunters Special $8.88'), 'Bounty Hunters Special');
  assert.equal(eventFamily('Zodiac Bounty ¥33 [Big Bounties]'), 'Zodiac Bounty');
  assert.equal(eventFamily('GGMasters Asia $25, $35K GTD'), 'GGMasters Asia');
});

test('analysis: segments, finish depth and takeaways', () => {
  const make = (overrides: Partial<PokerMttTournament>, players = 1000): PokerMttTournament => ({
    id: crypto.randomUUID(), investmentId: 'p', tournamentDate: '2026-11-02', tournamentName: 'Daily $5', entries: 1,
    buyInUsd: 5, cashoutUsd: 0, bountyUsd: 0, placement: 500, notes: `GG #1 · ${players} players · started 18:00`, ...overrides,
  });
  const rows = [
    ...Array.from({ length: 6 }, () => make({ cashoutUsd: 9, placement: 120 })),
    ...Array.from({ length: 6 }, () => make({ entries: 2, buyInUsd: 10, placement: 700, tournamentName: 'Turbo $5' })),
  ];
  const analysis = analyzeTournaments(rows);
  assert.equal(analysis.count, 12);
  assert.equal(analysis.withField, 12);
  assert.equal(analysis.deepRuns, 0);
  assert.equal(analysis.minCashes, 6);
  assert.equal(analysis.buckets.find(b => b.key === 'top15')!.count, 6);
  const bullets = analysis.breakdowns.find(b => b.id === 'bullets')!.rows;
  assert.equal(bullets.find(r => r.key === 're')!.roi, -1);
  const titles = analysis.insights.map(i => i.title);
  assert.ok(titles.some(t => t.startsWith('Small sample')));
  assert.ok(titles.includes('You cash, but don\'t go deep'));
  assert.ok(titles.includes('Re-entries are costing you'));
  assert.equal(analysis.avgBuyIn, 5); // $90 over 18 entries
  assert.equal(analysis.buyInsNet, -36 / 5);
  assert.equal(analysis.longestDry, 6);
  assert.equal(analysis.cashes, 6);
  assert.deepEqual(analysis.bestCash, { name: 'Daily $5', date: '2026-11-02', amount: 9 });
  assert.deepEqual(analysis.breakdowns.find(b => b.id === 'field')!.rows.map(r => [r.label, r.count]), [['500 to 1,999', 12]]);
  assert.deepEqual(analysis.breakdowns.find(b => b.id === 'month')!.rows.map(r => [r.key, r.count]), [['2026-11', 12]]);
  assert.ok(titles.includes('Down 7 buy-ins'));
  assert.equal(analyzeTournaments([]).insights.length, 0);
});

const manual = (overrides: Partial<PokerMttTournament>): PokerMttTournament => ({
  id: crypto.randomUUID(), investmentId: 'poker', tournamentDate: '2026-11-03', tournamentName: 'Bounty Hunters 8.88',
  entries: 1, buyInUsd: 8.88, cashoutUsd: 24.17, bountyUsd: 0, isBounty: true, ...overrides,
});

test('hand-logged tournaments are linked, not imported again', () => {
  const mine = manual({ notes: 'good run' });
  const plan = planGgImport([{ name: 'a.txt', text: BOUNTY_CASH }, { name: 'b.txt', text: CNY }], [mine], { CNY: 7.2 });
  assert.equal(plan.matched.length, 1);
  assert.equal(plan.matched[0].existing.id, mine.id);
  assert.equal(plan.matched[0].amountsDiffer, false);
  assert.equal(plan.fresh.length, 1);
  const linked = linkSummary(mine, plan.matched[0].summary, 1);
  assert.equal(linked.id, mine.id);
  assert.equal(linked.cashoutUsd, 24.17);
  assert.equal(linked.placement, 153);
  assert.equal(linked.notes, 'good run · GG #323101701 · 3,269 players · started 22:30');
  // Linked now, so a second import treats it as already imported.
  const again = planGgImport([{ name: 'a.txt', text: BOUNTY_CASH }], [linked]);
  assert.equal(again.matched.length + again.fresh.length, 0);
  assert.equal(again.duplicates.length, 1);
});

test('matching needs the same day and buy-in, and flags different amounts', () => {
  const otherDay = manual({ tournamentDate: '2026-11-04' });
  const otherBuyIn = manual({ buyInUsd: 22, tournamentName: 'Bounty Hunters Special $8.88' });
  assert.equal(planGgImport([{ name: 'a.txt', text: BOUNTY_CASH }], [otherDay, otherBuyIn]).matched.length, 0);
  // Name unlike the summary, but same buy-in and winnings: still the same tournament.
  assert.equal(planGgImport([{ name: 'a.txt', text: BOUNTY_CASH }], [manual({ tournamentName: 'Evening BH' })]).matched.length, 1);
  const typedWrong = manual({ cashoutUsd: 20 });
  const plan = planGgImport([{ name: 'a.txt', text: BOUNTY_CASH }], [typedWrong]);
  assert.equal(plan.matched.length, 1);
  assert.equal(plan.matched[0].amountsDiffer, true);
});

test('two same-day events pair with the right hand-logged entries', () => {
  const late = BOUNTY_CASH;
  const early = BOUNTY_CASH.replace('#323101701', '#323000001').replace('22:30', '18:30').replace(/153th/g, '398th').replace(/\$24\.17/g, '$2');
  const earlyEntry = manual({ placement: 398, cashoutUsd: 0, bountyUsd: 2 });
  const lateEntry = manual({ placement: 153 });
  const plan = planGgImport([{ name: 'late.txt', text: late }, { name: 'early.txt', text: early }], [lateEntry, earlyEntry]);
  assert.equal(plan.matched.length, 2);
  assert.equal(plan.matched.find(m => m.summary.ggId === '323000001')!.existing.id, earlyEntry.id);
  assert.equal(plan.matched.find(m => m.summary.ggId === '323101701')!.existing.id, lateEntry.id);
});

test('yuan buy-ins compare in USD; similar names score by shared words', () => {
  const yuanEntry = manual({ tournamentDate: '2026-11-08', tournamentName: 'Zodiac Mini Main', buyInUsd: 7.64, cashoutUsd: 0, isBounty: false });
  assert.equal(planGgImport([{ name: 'c.txt', text: CNY }], [yuanEntry], { CNY: 7.2 }).matched.length, 1);
  assert.equal(planGgImport([{ name: 'c.txt', text: CNY }], [{ ...yuanEntry, buyInUsd: 55 }], { CNY: 7.2 }).matched.length, 0);
  assert.equal(nameSimilarity('Bounty Hunters 8.88', 'Bounty Hunters Special $8.88'), 1);
  assert.ok(nameSimilarity('Daily Special $4', 'Mini Superstack Turbo $3') < 0.5);
});
