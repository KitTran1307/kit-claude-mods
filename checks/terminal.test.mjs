// Core test (protected: see AGENTS.md). The one script here that rewrites a file of the person's own: Windows Terminal's settings.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'kit-graphite', 'terminal', 'add-to-windows-terminal.py')
const skip = process.platform !== 'win32' ? 'Windows only' : spawnSync('python', ['--version']).status !== 0 ? 'no Python' : false

test('Windows Terminal: comments and trailing commas are read, strings stay as they are, the backdrop outlives an update', { skip }, () => {
  const local = mkdtempSync(join(tmpdir(), 'wt-'))
  const dir = join(local, 'Microsoft', 'Windows Terminal'), settings = join(dir, 'settings.json')
  mkdirSync(dir, { recursive: true })
  const before = '{\n  // mine\n  "a": "[1,2,]", /* x */ "b": "http://x/, }",\n  "profiles": { "list": [ { "guid": "{1}", "name": "Mine", }, /* last */ ], },\n}\n'
  writeFileSync(settings, before)
  const run = () => spawnSync('python', [script], { encoding: 'utf8', env: { ...process.env, LOCALAPPDATA: local } })
  const first = run()
  assert.equal(first.status, 0, first.stdout + first.stderr)
  const after = JSON.parse(readFileSync(settings, 'utf8'))
  assert.equal(after.a, '[1,2,]')
  assert.equal(after.b, 'http://x/, }')
  assert.deepEqual(after.profiles.list.map((p) => p.name), ['Mine', 'Claude Kit'])
  assert.equal(after.profiles.list[1].backgroundImage, join(local, 'kit-graphite', 'terminal-backdrop.png'))
  assert.ok(existsSync(after.profiles.list[1].backgroundImage))
  assert.equal(readFileSync(join(dir, readdirSync(dir).find((f) => f.includes('.bak-'))), 'utf8'), before)
  run()
  assert.equal(JSON.parse(readFileSync(settings, 'utf8')).profiles.list.length, 2)
  rmSync(local, { recursive: true, force: true })
})
