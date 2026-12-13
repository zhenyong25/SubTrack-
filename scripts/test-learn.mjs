import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The Learn tab's maths: indicators, Black-Scholes and option strategies, ratios, DCF, sizing,
// the backtester and the paper-trading account.
const parent = path.resolve(tmpdir());
const directory = mkdtempSync(path.join(parent, 'subtrack-learn-'));
if (path.dirname(path.resolve(directory)) !== parent || !path.basename(directory).startsWith('subtrack-learn-')) throw new Error('Unexpected test directory');
try {
  await build({ entryPoints: ['tests/learnMath.test.ts', 'tests/quantMath.test.ts', 'tests/paperTrading.test.ts'], bundle: true, platform: 'node', format: 'esm', outdir: directory, outExtension: { '.js': '.mjs' } });
  const result = spawnSync(process.execPath, ['--test', path.join(directory, 'learnMath.test.mjs'), path.join(directory, 'quantMath.test.mjs'), path.join(directory, 'paperTrading.test.mjs')], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally { rmSync(directory, { recursive: true, force: true }); }
