import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const parent = path.resolve(tmpdir());
const directory = mkdtempSync(path.join(parent, 'subtrack-financialAccounts-'));
if (path.dirname(path.resolve(directory)) !== parent || !path.basename(directory).startsWith('subtrack-financialAccounts-')) throw new Error('Unexpected test directory');
try {
  const outfile = path.join(directory, 'financialAccounts.test.mjs');
  await build({ entryPoints: ['tests/financialAccounts.test.ts'], bundle: true, platform: 'node', format: 'esm', outfile,
    // Local mode only: replace the Supabase-backed data service with a stub.
    plugins: [{ name: 'local-only', setup(builder) { builder.onLoad({ filter: /[\\/]appDataService\.ts$/ }, () => ({ loader: 'js', contents: 'export const isSupabaseConfigured = () => false; export const getSupabaseClient = () => null; export const getSupabaseSession = async () => null;' })); } }],
  });
  process.exitCode = spawnSync(process.execPath, ['--test', outfile], { stdio: 'inherit' }).status ?? 1;
} finally { rmSync(directory, { recursive: true, force: true }); }
