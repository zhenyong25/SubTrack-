import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';

const directory = mkdtempSync(path.resolve('node_modules/.subtrack-mcp-'));
try {
  const outfile = path.join(directory, 'mcp.test.mjs');
  await build({ entryPoints: ['tests/mcp.test.ts'], bundle: true, packages: 'external', platform: 'node', format: 'esm', outfile });
  // Keep external SDK imports resolvable through this project's node_modules.
  const result = spawnSync(process.execPath, ['--test', outfile], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally { rmSync(directory, { recursive: true, force: true }); }
