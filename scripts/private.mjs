#!/usr/bin/env node
// Runs a dev-only tool from .private/ (not shipped in releases). In a released copy without .private/ it says so and exits 0;
// in a dev clone every failure (missing file, non-zero exit) is a non-zero exit.
// Usage: node scripts/private.mjs <path under .private/> [args...]
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [rel, ...args] = process.argv.slice(2);
if (!rel) { console.error('usage: node scripts/private.mjs <path under .private/> [args...]'); process.exit(2); }
if (!existsSync(join(root, '.private'))) { console.log('skipped: ' + rel + ' (no .private/ in this copy; dev clone only)'); process.exit(0); }
const target = join(root, '.private', rel);
if (!existsSync(target)) { console.error('missing: ' + target); process.exit(2); }
const r = spawnSync(process.execPath, [target, ...args], { cwd: root, stdio: 'inherit', windowsHide: true });
process.exit(r.status === null ? 1 : r.status);
