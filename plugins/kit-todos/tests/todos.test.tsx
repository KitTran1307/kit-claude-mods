// Core tests: the band belongs to the project, never costs the person their text, and marks the right task done.
import { expect, mock, test } from 'claude-code/testing'

import { doneMarks, planBand, planRows, resolveMemoryDir } from '../hooks/data'
import { TABLES } from '../hooks/i18n'

const NOW = new Date(2026, 10, 9, 12).getTime()
const FILE = '/home/x/.claude/kit-todos/todos.json'
const MEMORY = '/home/x/.claude/projects'
const SEC = 1_000
const BAND = {
  plugin: 'kit-todos', component: 'AbovePrompt', surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 160, scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const
const TASKS = [{ id: 't1', text: 'Fix the login' }, { id: 't2', text: 'Write the notes', note: 'Use the log.' }]
// The engine hands paths on in the platform's spelling: a drive letter and backslashes on Windows.
const norm = (p: unknown) => String(p).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

/** Stands for the engine: files, a prompt box, a store, a clock, and where Claude is. */
function engine(on: any, over: Record<string, unknown> = {}, now = NOW) {
  const w = {
    clock: mock.clock(on, { now }), store: new Map<string, unknown>(), files: { [FILE]: JSON.stringify(TASKS) } as Record<string, string>,
    root: '/work/shop', cwd: '/work/shop', repos: {} as Record<string, string>, settings: {} as Record<string, unknown>, times: {} as Record<string, number>, isStoreBroken: false,
    draft: '', sent: [] as string[], toasts: [] as string[], stats: [] as string[], polls: 0, ...over,
  }
  const gone = { deny: 'ENOENT' }
  on('ui.render', ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('ui.toast', (_: unknown, e: any) => { w.toasts.push(String(e.text)); return { value: undefined } })
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }))
  on('settings.read', () => ({ value: w.settings }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'HOME' ? '/home/x' : undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.end', (_: unknown, e: any) => ({ sessionId: e.sessionId }))
  on('session.root', () => ({ value: w.root }))
  on('session.cwd', () => ({ value: w.cwd }))
  on('session.repo', () => ({ value: w.repos[w.cwd] ? { root: w.repos[w.cwd], remote: null } : null }))
  on('fs.exists', (_: unknown, e: any) => ({ value: norm(e.path) in w.files }))
  on('fs.read', (_: unknown, e: any) => (norm(e.path) in w.files ? { value: w.files[norm(e.path)] } : gone))
  on('fs.write', (_: unknown, e: any) => { w.files[norm(e.path)] = String(e.text); return { value: undefined } })
  on('fs.stat', (_: unknown, e: any) => {
    const path = norm(e.path)
    w.stats.push(path)
    return path in w.files ? { value: { kind: 'file', size: w.files[path]!.length, mtimeMs: w.times[path] ?? 1, isLink: false } } : gone
  })
  on('store.get', (_: unknown, e: any) => ({ value: w.store.get(e.key) }))
  on('store.set', (_: unknown, e: any) => { if (w.isStoreBroken) return gone; w.store.set(e.key, e.value); return { value: undefined } })
  on('store.delete', (_: unknown, e: any) => { w.store.delete(e.key); return { value: undefined } })
  on('process.run', () => ({ value: { exitCode: 0, stdout: '22\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('mcp.connect', (_: unknown, e: any) => ({ value: { isConnected: true, server: String(e.server) } }))
  on('mcp.call', () => { w.polls += 1; return { value: { content: [{ type: 'text', text: '{"proposals":[]}' }], isError: false } } })
  on('prompt.read', () => ({ value: { text: w.draft, cursor: 0 } }))
  on('prompt.fill', (_: unknown, e: any) => { w.draft = e.mode === 'append' ? w.draft + e.text : String(e.text); return { isFilled: true } })
  on('prompt.submit', (_: unknown, e: any) => { w.sent.push(String(e.text)); return { text: e.text } })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: any) => ({ text: String(e.answer) }))
  return w
}
type World = ReturnType<typeof engine>

const start = ($: any, w: World) => $.session.start({ cwd: w.cwd, surface: 'terminal', isInteractive: true })
/** Lets the plugin's short waits (the list's lock) pass while `work` runs. */
const settle = async <T,>(w: World, work: Promise<T>): Promise<T> => {
  let isDone = false
  void work.finally(() => { isDone = true }).catch(() => undefined)
  for (let i = 0; i < 200 && !isDone; i++) await w.clock.advance(50)
  return work
}
const todo = async ($: any, w: World, args = ''): Promise<string> => String((await settle(w, $.command.run({ command: 'todo', args } as never)) as any)?.text)
const reply = ($: any, w: World, answer: string, over = {}) =>
  settle(w, $.turn.complete({ answer, durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', ...over } as never))
const press = async ($: any, key: string) => { const ui = await $.ui.mount(BAND); await ui.press({ key }); await ui.unmount() }
const band = async ($: any): Promise<string> => {
  const ui = await $.ui.mount(BAND)
  const texts = (await ui.findAll({ type: 'Text' })).map((t: any) => String(t.text ?? ''))
  await ui.unmount()
  return texts.join('\n')
}
const tasks = (w: World): any[] => JSON.parse(w.files[FILE] ?? '[]')

test('Draft and a Do it now to read first keep what the person has typed', async ($, on) => {
  const w = engine(on)
  await start($, w)
  for (const [key, id] of [['draft-0', 't1'], ['now-1', 't2']] as const) {
    w.draft = ' \n'
    await press($, key)
    expect(w.draft.startsWith(`Work on this task from my to-do list (id ${id})`)).toBe(true)
    w.draft = 'a long half typed prompt'
    await press($, key)
    await press($, key)
    expect(w.draft.startsWith(`a long half typed prompt\n\nWork on this task from my to-do list (id ${id})`)).toBe(true)
    expect(w.draft.split('Work on this task')).toHaveLength(2)
  }
  expect(w.sent).toEqual([])
})

test('the project stays the one the session started in, wherever Claude moves with cd', async ($, on) => {
  const w = engine(on)
  await start($, w)
  await todo($, w, 'add buy milk')
  for (const cwd of ['/work/shop/sub', '/work/shop/other-repo']) {
    w.cwd = cwd
    w.repos = { '/work/shop/other-repo': '/work/shop/other-repo' }
    expect(await todo($, w)).toContain('Tasks for shop (3)')
  }
  await todo($, w, 'add from below')
  expect(tasks(w).slice(2).map(t => [t.project, t.repo])).toEqual([['shop', 'path:/work/shop'], ['shop', 'path:/work/shop']])
})

test('a /clear loads the band again', async ($, on) => {
  const w = engine(on)
  await start($, w)
  w.files[FILE] = JSON.stringify([{ id: 'n', text: 'A new one' }])
  await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } } as never)
  await w.clock.advance(SEC)
  expect(await band($)).toContain('A new one')
})

test('Hide today is kept for the project until tomorrow or /todo; Do it now hides this session only', async ($, on) => {
  const w = engine(on, {}, new Date(2026, 10, 9, 23, 55).getTime())
  await start($, w)
  await press($, 'now-0')
  expect([w.sent.length, w.store.size, await band($)]).toEqual([1, 0, 'engine'])
  await todo($, w)
  await press($, 'hide')
  expect([await band($), [...w.store]]).toEqual(['engine', [['hidden:path:/work/shop', '2026-11-09']]])
  await todo($, w)
  expect(w.store.size).toBe(0)
  expect(await band($)).toContain('Fix the login')
  // A /todo in another session of the project brings it back in the one that hid it, and another session hides it.
  await press($, 'hide')
  expect(await band($)).toBe('engine')
  w.store.clear()
  await w.clock.advance(61 * SEC)
  expect(await band($)).toContain('Fix the login')
  w.store.set('hidden:path:/work/shop', '2026-11-09')
  await w.clock.advance(61 * SEC)
  expect(await band($)).toBe('engine')
  await w.clock.advance(300 * SEC) // past midnight
  expect(await band($)).toContain('Fix the login')
})

test('Hide today still hides this session when the project cannot keep it', async ($, on) => {
  const w = engine(on, { isStoreBroken: true })
  await start($, w)
  await press($, 'hide')
  await w.clock.advance(130 * SEC)
  expect([w.store.size, await band($)]).toEqual([0, 'engine'])
  await todo($, w)
  expect(await band($)).toContain('Fix the login')
})

test('a memory edited without a change to MEMORY.md is the latest after the next turn, or on /todo', async ($, on) => {
  const dir = `${MEMORY}/-work-shop/memory`
  const w = engine(on, { times: { [`${dir}/a.md`]: 20, [`${dir}/b.md`]: 10 } })
  Object.assign(w.files, { [`${dir}/MEMORY.md`]: '- [A one](a.md) - x\n- [B one](b.md) - x\n', [`${dir}/a.md`]: 'a', [`${dir}/b.md`]: 'b' })
  await start($, w)
  expect(await band($)).toContain('Latest memory: A one')
  w.times[`${dir}/b.md`] = 30
  await reply($, w, 'ok')
  expect(await band($)).toContain('Latest memory: B one')
  w.times[`${dir}/a.md`] = 40
  await todo($, w)
  expect(await band($)).toContain('Latest memory: A one')
})

test('the memory is the repository\'s, shared by its worktrees and subfolders', async ($, on) => {
  const memory = (slug: string, title: string) => ({ [`${MEMORY}/${slug}/memory/MEMORY.md`]: `- [${title}](a.md) - x\n` })
  const w = engine(on, { root: '/work/shop/packages/api', cwd: '/work/shop/packages/api', repos: { '/work/shop/packages/api': '/work/shop' } })
  Object.assign(w.files, memory('-work-shop-packages-api', 'Old place'))
  await start($, w)
  expect(await band($)).toContain('Latest memory: Old place')
  Object.assign(w.files, memory('-work-shop', 'Shared'))
  await todo($, w)
  expect(await band($)).toContain('Latest memory: Shared')
  expect(await todo($, w, 'doctor')).toContain('PASS memories - 1 of 1 config folder has memories')
  w.settings = { autoMemoryDirectory: '~/notes' }
  w.files['/home/x/notes/MEMORY.md'] = '- [Mine](a.md) - x\n'
  await todo($, w)
  expect(await band($)).toContain('Latest memory: Mine')
  expect(['notes', '', 5, '/abs/dir/', 'C:\\m'].map(s => resolveMemoryDir(s, '/home/x'))).toEqual(['', '', '', '/abs/dir', 'C:/m'])
})

test('idle, little is read: the memory list only when it changed, new suggestions every five seconds', async ($, on) => {
  const w = engine(on)
  const index = `${MEMORY}/-work-shop/memory/MEMORY.md`
  w.files[index] = '- [A](a.md) - x\n- [B](b.md) - x\n'
  await start($, w)
  const entries = () => w.stats.filter(p => p.endsWith('/memory/a.md')).length
  expect(entries()).toBe(1)
  await w.clock.advance(300 * SEC)
  expect(entries()).toBe(1)
  expect(w.polls).toBeLessThanOrEqual(61)
  w.files[index] += '- [C](c.md) - x\n'
  await w.clock.advance(61 * SEC)
  expect(entries()).toBe(2)
  // An agent's turn end reads nothing again; while it runs, Claude's suggestions are fetched every second.
  await $.turn.start({ text: 'x', turnId: 'a', agentId: 'agent' } as never)
  const before = [w.polls, w.stats.length]
  await w.clock.advance(10 * SEC)
  expect(w.polls - before[0]!).toBeGreaterThanOrEqual(9)
  await reply($, w, 'ok', { turnId: 'a', agentId: 'agent' })
  expect(w.stats.length).toBe(before[1]!)
})

test('the done line is read however Claude dresses it, for the entry handed over', async ($, on) => {
  const w = engine(on)
  w.files[FILE] = JSON.stringify([{ id: 'dup', text: 'First' }, { id: 'dup', text: 'Second' }, { id: 'other', text: 'Third' }])
  await start($, w)
  await press($, 'draft-1')
  await reply($, w, 'kit-todos done other')
  expect(tasks(w).map(t => t.done === true)).toEqual([false, false, false])
  await reply($, w, 'All good.\n\n- **kit-todos done dup.**')
  expect(tasks(w).map(t => t.done === true)).toEqual([false, true, false])
  expect(w.toasts).toEqual([])
  for (const line of ['kit-todos done t1.', '**kit-todos done t1**', '**kit-todos done t1**.', '* `kit-todos done t1`', 'kit-todos done `t1`.', '_kit-todos done "t1"._']) expect(doneMarks(line)).toContain('t1')
  expect(doneMarks('kit-todos done v1.')[0]).toBe('v1.')
  expect(doneMarks('kit-todos done "two words"')).toEqual(['two words'])
  for (const text of ['kit-todos done t1\nmore', 'say kit-todos done t1', 'kit-todos done two words', '```\nkit-todos done t1\n```']) expect(doneMarks(text)).toEqual([])
})

test('a lock left by a killed session is waited out; a longer one of an older version is respected', async ($, on) => {
  const w = engine(on)
  await start($, w)
  const lock = (ms: number) => { w.files[`${FILE}.lock`] = JSON.stringify({ token: 'killed', until: NOW + ms }) }
  lock(3 * SEC)
  expect(await todo($, w, 'add buy milk')).toBe('Added: buy milk')
  lock(3 * SEC + 9_500) // three seconds have passed
  expect(await todo($, w, 'add buy bread')).toContain('another session is changing the list')
  expect(w.files[`${FILE}.lock`]).toContain('killed')
})

test('/todo prints 50 tasks and keeps the numbers of all; the usage names the doctor', async ($, on) => {
  const w = engine(on)
  w.files[FILE] = JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, text: `Task ${i}` })))
  await start($, w)
  const said = await todo($, w)
  expect(said).toContain('(60):')
  expect(said).toContain('50. [No date] Task 49\n10 more: open the list to see them.')
  expect(await todo($, w, 'done 60')).toBe('Done: Task 59')
  expect(await todo($, w, 'help')).toContain('| /todo doctor')
})

test('a wrapped legend counts all its rows', () => {
  const list = [{ id: 'a', text: 'One', done: false, index: 0 }]
  for (const t of Object.values(TABLES)) {
    const rows = (cols: number) => planRows(planBand(40, cols, list, t), cols, list, t)
    expect(rows(50) - rows(120)).toBe(1)
  }
})
