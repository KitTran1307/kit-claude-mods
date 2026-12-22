#!/usr/bin/env node
// Type-checks every plugin with TypeScript (tsc --noEmit), one run per plugin.
//
// The Claude Code type declarations (claude-code, claude-code-tools, claude-code-mcp) are written by Claude Code itself
// into plugins/<name>/.claude-plugin/types when it loads a plugin; they are not in git, and some plugins have never
// been loaded on this machine or hold an older copy. So one copy is used for all of them: the folder named by KIT_CC_TYPES
// when it is set, else the newest found in any plugin. A fresh clone has none: the check says so and is skipped, except
// with --require (the release gate) or KIT_CC_TYPES set, where missing types FAIL it.
//
// Usage: node scripts/typecheck.mjs [--require] [plugin ...]
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pluginsDir = join(root, 'plugins');
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const names = readdirSync(pluginsDir).filter((n) => existsSync(join(pluginsDir, n, 'tsconfig.json')));
const args = process.argv.slice(2);
const wanted = args.filter((a) => a !== '--require');

function typesDirs() {
  const named = process.env.KIT_CC_TYPES;
  const found = named ? [resolve(named)] : names.map((n) => join(pluginsDir, n, '.claude-plugin', 'types'));
  return found.filter((d) => existsSync(join(d, 'claude-code', 'index.d.ts')) && existsSync(join(d, 'tsconfig.json')));
}
const mtime = (d) => statSync(join(d, 'claude-code', 'index.d.ts')).mtimeMs;
const types = typesDirs().sort((a, b) => mtime(b) - mtime(a))[0];

if (!types) {
  if (process.env.KIT_CC_TYPES) console.error('typecheck: FAILED, the folder in KIT_CC_TYPES holds no Claude Code type declarations');
  else {
    const how = 'start `claude --plugin-dir plugins/kit-status` once and Claude Code writes them';
    if (!args.includes('--require')) { console.log('typecheck: skipped, no Claude Code type declarations here yet (' + how + ')'); process.exit(0); }
    console.error('typecheck: FAILED, no Claude Code type declarations found (' + how + ', or set KIT_CC_TYPES)');
  }
  process.exit(1);
}
if (!existsSync(tsc)) {
  console.error('typecheck: typescript is not installed, run npm install');
  process.exit(1);
}

const base = JSON.parse(readFileSync(join(types, 'tsconfig.json'), 'utf8')).compilerOptions;
const tmp = mkdtempSync(join(tmpdir(), 'kit-typecheck-'));
let failed = 0;
try {
  for (const n of names.filter((x) => !wanted.length || wanted.includes(x))) {
    const dir = join(pluginsDir, n);
    const cfg = join(tmp, n + '.json');
    writeFileSync(cfg, JSON.stringify({
      compilerOptions: { ...base, typeRoots: [types] },
      include: ['hooks', 'types', 'mcp', 'terminal'].map((d) => join(dir, d, '**', '*').replaceAll('\\', '/')).flatMap((g) => [g + '.ts', g + '.tsx']),
    }));
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '-p', cfg], { encoding: 'utf8' });
    const out = (r.stdout + r.stderr).trim();
    if (r.status === 0) console.log('ok   ' + n);
    else { failed++; console.log('FAIL ' + n + '\n' + out); }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
