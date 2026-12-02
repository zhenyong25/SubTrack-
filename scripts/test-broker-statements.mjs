import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-broker-statements-'));
try {
  const outfile = path.join(directory, 'broker-statement.test.mjs');
  await build({ entryPoints: ['tests/brokerStatement.test.ts'], bundle: true, platform: 'node', format: 'esm', outfile });
  const result = spawnSync(process.execPath, ['--test', outfile], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally { rmSync(directory, { recursive: true, force: true }); }
