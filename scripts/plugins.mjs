#!/usr/bin/env node
// Runs `claude plugin validate` for the marketplace and every plugin, or `claude plugin test` for every plugin that ships
// tests; exits non-zero when any run fails.
// Usage: node scripts/plugins.mjs [validate | test]
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] ?? 'validate';
if (!['validate', 'test'].includes(mode)) { console.error('usage: node scripts/plugins.mjs [validate | test]'); process.exit(2); }
const hasTests = (dir) => readdirSync(join(root, dir), { recursive: true }).some((f) => /\.test\.tsx?$/.test(f));
const plugins = readdirSync(join(root, 'plugins'))
  .filter((n) => existsSync(join(root, 'plugins', n, '.claude-plugin', 'plugin.json')))
  .map((n) => join('plugins', n));
const targets = mode === 'test' ? plugins.filter(hasTests) : ['.', ...plugins];

let failed = 0;
for (const t of targets) {
  console.log('> claude plugin ' + mode + ' ' + t);
  const r = spawnSync('claude', ['plugin', mode, t], { cwd: root, stdio: 'inherit', windowsHide: true });
  if (r.status !== 0) { failed++; console.error('FAILED: claude plugin ' + mode + ' ' + t + ' (exit ' + r.status + ')'); }
}
if (failed) { console.error(failed + ' of ' + targets.length + ' failed'); process.exit(1); }
console.log('all ' + targets.length + ' passed');
