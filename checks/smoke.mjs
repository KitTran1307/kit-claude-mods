#!/usr/bin/env node
// Smoke (protected: see AGENTS.md). Read-only: it only runs the guard on sample input and GETs public files.
//   node checks/smoke.mjs              what is live now plus a run of the guard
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

await check('guard run: git stash is denied, git status is allowed, and the plugin loads that guard', async () => {
  const { evaluate, loadConfig } = await import('../plugins/kit-safety/hooks/guard.mjs')
  const cfg = await loadConfig({ env: {}, home: '', read: async () => undefined })
  const run = (command) => evaluate({ tool_name: 'Bash', tool_input: { command }, cwd: root }, cfg, {}, { home: '', exists: async () => false, isDir: async () => false })
  need(/git stash is not allowed/.test(await run('git stash')), 'git stash not denied')
  need(await run('git status -sb') === '', 'git status denied')
  need(JSON.parse(local('plugins/kit-safety/hooks/hooks.json')).modules?.[0] === './register.ts', 'hooks.json does not load register.ts')
  need(local('plugins/kit-safety/hooks/register.ts').includes("from './guard.mjs'"), 'register.ts does not use guard.mjs')
})
await check('local marketplace lists kit-safety with a version', () => {
  const m = JSON.parse(local('.claude-plugin/marketplace.json'))
  need(m.plugins.some((p) => p.name === 'kit-safety'), 'kit-safety missing')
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
// Every plugin that lives in this repo: its plugin.json and the hook files it names must be live (a release that drops one is red).
const inRepo = (m) => m.plugins.filter((p) => typeof p.source === 'string' && p.source.startsWith('./')).map((p) => p.source.replace(/^\.\//, '').replace(/\/$/, ''))
const hookFiles = (dir) => {
  let h; try { h = local(dir + '/hooks/hooks.json') } catch { return [] }
  return [...h.matchAll(/CLAUDE_PLUGIN_ROOT\}\/([^"\s\\]+)/g)].map((x) => dir + '/' + x[1])
}
await check('every in-repo plugin of the live marketplace has a live plugin.json with a version', async () => {
  for (const dir of inRepo(live)) need(/"version":\s*"\d+\.\d+\.\d+"/.test(await get(dir + '/.claude-plugin/plugin.json')), dir + ' has no live version')
})
if (released) {
  await check('released: live marketplace entries, plugin manifests and every plugin file equal this tree', async () => {
    const lm = JSON.parse(local('.claude-plugin/marketplace.json')).plugins
    const byName = (l) => JSON.stringify([...l].sort((x, y) => x.name.localeCompare(y.name)))
    need(byName(live.plugins) === byName(lm), 'live marketplace entries differ from this tree (names: ' + live.plugins.map((p) => p.name).sort().join(',') + ')')
    // every tracked file of every in-repo plugin; ignored local files are never published, binaries are not compared
    const files = spawnSync('git', ['ls-files', '-z', '--', ...inRepo(live)], { cwd: root, encoding: 'utf8' }).stdout
      .split('\0').filter((p) => p && !/(^|\/)node_modules\//.test(p) && !/\.(wav|mp3|ogg|png|jpg|jpeg|gif|ico|webp)$/i.test(p))
    need(files.some((f) => f.endsWith('/hooks/hooks.json')), 'no hooks.json found in the tree')
    const bad = []
    for (let k = 0; k < files.length; k += 8) await Promise.all(files.slice(k, k + 8).map(async (f) => {
      let t; try { t = await get(f) } catch (e) { bad.push(f + ' (' + e.message + ')'); return }
      if (t.replace(/\r\n/g, '\n') !== local(f).replace(/\r\n/g, '\n')) bad.push(f)
    }))
    need(!bad.length, 'live files differ from this tree: ' + bad.slice(0, 8).join(', '))
    for (const n of ['usage-bar', 'kit-pet', 'kit-themes']) need(!live.plugins.some((p) => p.name === n), n + ' still listed live')
  })
}
const bad = results.filter((r) => !r[0]).length
console.log(bad ? 'smoke: ' + bad + ' of ' + results.length + ' FAILED' : 'smoke: all ' + results.length + ' passed')
process.exit(bad ? 1 : 0)
