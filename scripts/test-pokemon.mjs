import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const parent = path.resolve(tmpdir());
const directory = mkdtempSync(path.join(parent, 'subtrack-pokemon-'));
if (path.dirname(path.resolve(directory)) !== parent || !path.basename(directory).startsWith('subtrack-pokemon-')) throw new Error('Unexpected test directory');
try {
  await build({ entryPoints: ['tests/pokemonCards.test.ts', 'tests/pokemonMarket.test.ts', 'tests/pokemonPriceBudget.test.ts', 'tests/pokemonPriceTracker.test.ts', 'tests/pptPriceService.test.ts', 'tests/pokemonShops.test.ts', 'tests/pokemonEvents.test.ts', 'tests/chartSeries.test.ts', 'tests/tcgBattle.test.ts'], bundle: true, platform: 'node', format: 'esm', outdir: directory, outExtension: { '.js': '.mjs' }, define: { 'import.meta.env': '{}' } });
  process.exitCode = spawnSync(process.execPath, ['--test', 'tests/pokemonPrices.test.mjs', path.join(directory, 'pokemonCards.test.mjs'), path.join(directory, 'pokemonMarket.test.mjs'), path.join(directory, 'pokemonPriceBudget.test.mjs'), path.join(directory, 'pokemonPriceTracker.test.mjs'), path.join(directory, 'pptPriceService.test.mjs'), path.join(directory, 'pokemonShops.test.mjs'), path.join(directory, 'pokemonEvents.test.mjs'), path.join(directory, 'chartSeries.test.mjs'), path.join(directory, 'tcgBattle.test.mjs')], { stdio: 'inherit' }).status ?? 1;
} finally { rmSync(directory, { recursive: true, force: true }); }
