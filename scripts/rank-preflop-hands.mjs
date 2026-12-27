// Works out SHOVE_ORDER in services/pokerHandEval.ts: every starting hand ranked by the average of
// its equity against a random hand and against the top 20% of hands. Run: node scripts/rank-preflop-hands.mjs
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-rank-'));
try {
  const out = path.join(directory, 'eval.mjs');
  await build({ entryPoints: ['services/pokerHandEval.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out });
  const { evaluate, seededRandom, RANKS } = await import(pathToFileURL(out).href);
  const SAMPLES = Number(process.argv.find(a => a.startsWith('--samples='))?.slice(10) || 20000);

  const hands = [];
  for (let a = 12; a >= 0; a--) for (let b = a; b >= 0; b--) {
    if (a === b) hands.push({ name: RANKS[a] + RANKS[b], combos: [[a * 4, b * 4 + 1]], weight: 6 });
    else {
      hands.push({ name: `${RANKS[a]}${RANKS[b]}s`, combos: [[a * 4, b * 4]], weight: 4 });
      hands.push({ name: `${RANKS[a]}${RANKS[b]}o`, combos: [[a * 4, b * 4 + 1]], weight: 12 });
    }
  }
  const allCombos = (name) => {
    const a = RANKS.indexOf(name[0]), b = RANKS.indexOf(name[1]);
    const out = [];
    for (let s = 0; s < 4; s++) for (let t = 0; t < 4; t++) {
      if (a === b ? t <= s : (name[2] === 's') !== (s === t)) continue;
      out.push([a * 4 + s, b * 4 + t]);
    }
    return out;
  };

  const random = seededRandom(20261212);
  const cards = new Int32Array(7);
  const other = new Int32Array(7);
  // Equity of `mine` against a villain combo drawn from `villains` (null = any two cards).
  function equity(mine, villains) {
    let won = 0;
    for (let n = 0; n < SAMPLES; n++) {
      const used = new Set(mine);
      let v;
      if (villains) {
        do { v = villains[Math.floor(random() * villains.length)]; } while (used.has(v[0]) || used.has(v[1]));
      } else {
        v = [];
        while (v.length < 2) { const c = Math.floor(random() * 52); if (!used.has(c) && !v.includes(c)) v.push(c); }
      }
      v.forEach(c => used.add(c));
      const board = [];
      while (board.length < 5) { const c = Math.floor(random() * 52); if (!used.has(c)) { used.add(c); board.push(c); } }
      cards[0] = mine[0]; cards[1] = mine[1]; other[0] = v[0]; other[1] = v[1];
      for (let i = 0; i < 5; i++) { cards[2 + i] = board[i]; other[2 + i] = board[i]; }
      const a = evaluate(cards, 7), b = evaluate(other, 7);
      won += a > b ? 1 : a === b ? 0.5 : 0;
    }
    return won / SAMPLES;
  }

  for (const hand of hands) hand.vsRandom = equity(hand.combos[0], null);
  const byRandom = [...hands].sort((x, y) => y.vsRandom - x.vsRandom);
  const top = [];
  let combos = 0;
  for (const hand of byRandom) { if (combos >= 0.2 * 1326) break; top.push(...allCombos(hand.name)); combos += hand.weight; }
  for (const hand of hands) { hand.vsTop = equity(hand.combos[0], top); hand.score = (hand.vsRandom + hand.vsTop) / 2; }
  hands.sort((x, y) => y.score - x.score);
  console.log(hands.map(h => h.name).join(' '));
  if (process.argv.includes('--detail')) hands.slice(0, 40).forEach(h => console.log(h.name, h.vsRandom.toFixed(3), h.vsTop.toFixed(3)));
} finally { rmSync(directory, { recursive: true, force: true }); }
