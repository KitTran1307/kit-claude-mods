#!/usr/bin/env node
// Smoke (protected: see AGENTS.md). Read-only: it only runs the guard hook on sample input and GETs public files.
//   node checks/smoke.mjs              what is live now plus a real hook run
//   node checks/smoke.mjs --released   also expects THIS tree to be the published one (run after a release; the release script does)
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const released = process.argv.includes('--released')
const RAW = 'https://raw.githubusercontent.com/KitTran1307/kit-claude-mods/main/'
const local = (p) => readFileSync(join(root, p), 'utf8')
const results = []
async function check(name, fn) {
  try { await fn(); results.push([true, name]); console.log('ok   ' + name) }
  catch (e) { results.push([false, name]); console.log('FAIL ' + name + ': ' + (e && e.message)) }
}
const need = (c, msg) => { if (!c) throw new Error(msg) }
async function get(path) {
  const r = await fetch(RAW + path, { signal: AbortSignal.timeout(20000) })
  need(r.status < 500, path + ' answered ' + r.status)
  need(r.status === 200, path + ' answered ' + r.status)
  return r.text()
}

await check('hook run: git stash is denied, git status is allowed (real process, real payload)', () => {
  const run = (command) => spawnSync(process.execPath, [join(root, 'plugins/kit-safety/hooks/guard.mjs')], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: root }), encoding: 'utf8', env: { ...process.env, KIT_SAFETY_CONFIG: join(root, 'no-such.json') } })
  const d = run('git stash'), a = run('git status -sb')
  need(d.status === 0 && JSON.parse(d.stdout).hookSpecificOutput.permissionDecision === 'deny', 'git stash not denied: ' + d.stdout + d.stderr)
  need(a.status === 0 && a.stdout === '', 'git status not allowed: ' + a.stdout + a.stderr)
})
await check('local marketplace lists kit-safety with a hook file and a version', () => {
  const m = JSON.parse(local('.claude-plugin/marketplace.json'))
  need(m.plugins.some((p) => p.name === 'kit-safety'), 'kit-safety missing')
  need(JSON.parse(local('plugins/kit-safety/hooks/hooks.json')).hooks.PreToolUse.length === 1, 'PreToolUse hook missing')
  need(/^\d+\.\d+\.\d+$/.test(JSON.parse(local('plugins/kit-safety/.claude-plugin/plugin.json')).version), 'bad version')
})
let live
await check('live marketplace.json answers 200 and lists the core plugins', async () => {
  live = JSON.parse(await get('.claude-plugin/marketplace.json'))
  need(live.name === 'kit-claude-mods', 'wrong name ' + live.name)
  for (const n of ['kit-cloud', 'kit-todos', 'kit-safety']) need(live.plugins.some((p) => p.name === n), n + ' missing live')
})
await check('live README renders real content (Safety Net, install lines)', async () => {
  const t = await get('README.md')
  need(t.includes('Safety Net') && t.includes('/plugin install'), 'README content not found')
})
await check('live kit-safety plugin.json has a version', async () => {
  need(/"version":\s*"\d+\.\d+\.\d+"/.test(await get('plugins/kit-safety/.claude-plugin/plugin.json')), 'no version')
})
if (released) {
  await check('released: live version equals this tree, guard file is live, retired plugins are gone', async () => {
    const lv = JSON.parse(await get('plugins/kit-safety/.claude-plugin/plugin.json')).version
    const mv = JSON.parse(local('plugins/kit-safety/.claude-plugin/plugin.json')).version
    need(lv === mv, 'live kit-safety ' + lv + ' but this tree has ' + mv)
    need((await get('plugins/kit-safety/hooks/guard.mjs')).includes('PreToolUse'), 'live guard.mjs lacks PreToolUse')
    for (const n of ['usage-bar', 'kit-pet', 'kit-themes']) need(!live.plugins.some((p) => p.name === n), n + ' still listed live')
  })
}
const bad = results.filter((r) => !r[0]).length
console.log(bad ? 'smoke: ' + bad + ' of ' + results.length + ' FAILED' : 'smoke: all ' + results.length + ' passed')
process.exit(bad ? 1 : 0)
