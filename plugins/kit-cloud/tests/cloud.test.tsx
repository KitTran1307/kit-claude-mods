import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { allDone, charWidth, charsOf, fit, fitDetail, fromHub, ghSlug, githubNote, groupOf, headline, pilotLacks, pipeline, wakeBatch, watchLost } from '../hooks/status'
import { STRINGS } from '../hooks/i18n'

const NOW = 1_794_210_000_000
const TICK = 30_000
/** A pilot's exit code that stands for a run cut off at its time limit. */
const TIMEOUT = -1
const CLI = '/opt/kit-cloud-pilot/bin/cloud-pilot.mjs'
const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 120, scroll: { offset: 0, bodyRows: 20 }, view: {} }
const START = { cwd: '/work/shop', surface: 'terminal', isInteractive: true } as const

const row = (over: Record<string, unknown> = {}) => ({
  id: 'aaaaaaaaaa', kind: 'branch', repo: 'acme/shop', branch: 'claude/x', url: 'https://claude.ai/code/session_A', title: 'Fix login', active: true,
  account: 'default', repoRoot: '/work/shop', createdMs: NOW - 300_000, state: 'working', detail: 'just started', ownerSessionId: 'S0', ...over,
})
const watch = (over: Record<string, unknown> = {}) => row({ id: 'eeeeeeeeee', kind: 'repo', discover: true, ...over })
const QUESTION = JSON.stringify({ status: 'events', count: 1, events: [{ kind: 'question', trackId: 'aaaaaaaaaa', id: 'q1' }] })
// The real CLI's lines for a held lock and for a command it does not have.
const LOCK_BUSY = '{"status":"usage","message":"kit-hub: lock busy"}'
const unknown = (verb: string) => JSON.stringify({ status: 'usage', message: `unknown command "${verb}"; run cloud-pilot help` })

/** Everything the plugin reaches: a test changes the fields as it goes. */
function world(on: On, over: Partial<ReturnType<typeof base>> = {}) {
  const w = { ...base(), ...over }
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME: '/home/x', ...w.env })
  on('ui.log', () => ({ value: undefined }))
  on('settings.read', () => ({ value: {} }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: w.sid }))
  on('session.root', () => ({ value: w.root }))
  on('session.surfaces', () => ({ value: w.surfaces }) as never)
  on('command.register', () => ({ value: { command: 'cloud' } }))
  on('ui.toast', (_, e) => { w.toasts.push(String((e as { text: string }).text)); return { value: undefined } })
  on('ui.notify', () => ({ value: { isSent: true, channel: 'test' } }) as never)
  on('prompt.submit', async (_, e) => {
    w.prompts.push(String((e as { text: string }).text))
    await w.submit()
    return (w.drop ? { drop: w.drop } : { text: (e as { text: string }).text }) as never
  })
  on('fs.exists', (_, e) => {
    const path = String((e as { path: string }).path)
    return { value: /\.held\.json$/.test(path) ? w.held : /cloud-pilot\.mjs$/.test(path) ? w.installed : /install\.json$|state\.json$|[\\/]queue[\\/]/.test(path) }
  })
  on('fs.read', (_, e) => {
    const path = String((e as { path: string }).path)
    if (/install\.json$/.test(path)) return { value: JSON.stringify({ cli: CLI, version: '1.18.0' }) }
    if (/[\\/]queue[\\/]/.test(path)) return { value: w.queue }
    return { value: JSON.stringify({ hub: { polledMs: w.polledMs ?? clock.now() }, rows: w.rows, waiting: [] }) }
  })
  on('process.run', (_, e) => {
    const { argv, init } = e as unknown as { argv: string[]; init?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number } }
    if (init?.cwd && init.cwd === w.gone) return { deny: 'spawn ENOENT' } as never
    const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (argv[0] === 'git') return ok(argv.includes('--show-toplevel') ? w.root : `git@github.com:acme/${w.root.split('/').pop()}.git`)
    if (argv.includes('--pr') && argv[0] !== 'node') return ok('live', 0)
    if (argv[0] !== 'node') return ok('2.1.354')
    const args = argv.slice(2)
    w.calls.push({ args: args.join(' '), sid: init?.env?.CLAUDE_CODE_SESSION_ID ?? '', timeoutMs: init?.timeoutMs ?? 0 })
    const [out, code] = w.pilot(args)
    return code === TIMEOUT ? { deny: 'aborted: still running after 300000ms' } as never : ok(out, code)
  })
  return Object.assign(w, {
    clock,
    ticks: async (n = 1) => { for (let i = 0; i < n; i++) await clock.advance(TICK) },
    count: (verb: string) => w.calls.filter(c => c.args.startsWith(verb)).length,
  })
}
const base = () => ({
  env: {} as Record<string, string>, sid: 'S0', root: '/work/shop', gone: '', surfaces: ['terminal'], rows: [] as unknown[], polledMs: undefined as number | undefined, queue: '[]', held: false, installed: true,
  drop: '', submit: async () => {}, pilot: (args: string[]): [string, number?] => [args[0] === 'take' ? '{"status":"empty"}' : '{"ok":true,"id":"f00dfeed00"}'],
  toasts: [] as string[], prompts: [] as string[], calls: [] as Array<{ args: string; sid: string; timeoutMs: number }>,
})
const cloud = async ($: any, args = '') => String((await $.command.run({ command: 'cloud', args })).text)
const band = async ($: any, props = {}) => JSON.stringify(await (await $.ui.mount({ plugin: 'kit-cloud', component: 'AbovePrompt', surface: 'terminal', props: { ...BAND, ...props } })).drawn())

for (const [name, fail] of [['a busy lock', [LOCK_BUSY, 1]], ['a crash with no output', ['', 3221225794]]] as Array<[string, [string, number]]>) {
  test(`${name} during a take is tried again, further and further apart, and the news still arrives`, async ($, on) => {
    let failing = true
    const w = world(on, { rows: [row()], queue: '[{"kind":"question"}]' })
    w.pilot = args => args[0] !== 'take' ? ['{"ok":true}'] : args.includes('--ack') ? ['{"status":"acked"}'] : failing ? fail : [QUESTION]
    await $.session.start(START)
    await w.ticks(8)
    expect(w.count('take --hold')).toBe(4) // ticks 1, 2, 4 and 8
    expect(await band($)).toContain('no cloud-pilot wait running')
    failing = false
    await w.ticks(8)
    expect(w.prompts.length).toBe(1)
    expect(w.count('take --ack')).toBe(1)
    expect(await band($)).not.toContain('no cloud-pilot wait running')
  })
}

test('a cloud-pilot without the command is named as too old, and take is not asked again', async ($, on) => {
  const w = world(on, { rows: [row()], pilot: args => [args[0] === 'watch' ? '{"ok":true}' : unknown(args[0]!), 1] })
  await $.session.start(START)
  await w.ticks(5)
  expect(w.count('take')).toBe(1)
  expect(await cloud($, 'nudge 1 go')).toContain('needs kit-cloud-pilot 1.7.0 or newer')
  expect(pilotLacks({ message: 'UNKNOWN: unknown error, open x' }, 'take')).toBe(false)
})

test('changes are told at once while a prompt waits for the running turn to end', async ($, on) => {
  let release = () => {}
  const w = world(on, { rows: [row(), row({ id: 'bbbbbbbbbb', title: 'Other', state: 'pr', detail: 'PR #8 · CI running' })] })
  w.submit = () => new Promise<void>(r => { release = r })
  await $.session.start(START)
  w.pilot = args => [args.includes('--hold') ? QUESTION : '{"status":"acked"}']
  w.queue = '[{"kind":"question"}]'
  w.rows = [row({ state: 'question', detail: 'asks' }), row({ id: 'bbbbbbbbbb', title: 'Other', state: 'pr', detail: 'PR #8 · CI failed' })]
  await w.ticks(2)
  expect(w.toasts.length).toBe(2)
  expect(w.prompts.length).toBe(1)
  expect(w.count('take --ack')).toBe(0)
  release()
  await w.ticks()
  expect(w.count('take --ack')).toBe(1)
})

test('after /clear nothing of the old session is announced, handed over or confirmed', async ($, on) => {
  const w = world(on, { rows: [row(), row({ id: 'cccccccccc', ownerSessionId: 'S1', active: false, state: 'done', detail: 'merged' })], queue: '[{"kind":"question"}]', drop: 'busy' })
  w.pilot = args => [args.includes('--hold') ? QUESTION : '{"status":"acked"}']
  await $.session.start(START)
  await w.ticks()
  expect(w.prompts.length).toBe(1)
  const told = w.toasts.length
  Object.assign(w, { sid: 'S1', queue: '[]', drop: '', pilot: () => ['{"status":"empty"}'] })
  await w.ticks(3)
  expect(w.toasts.length).toBe(told) // no "every cloud session is finished"
  expect(w.prompts.length).toBe(1)
  expect(w.count('take --ack')).toBe(0)
})

test('merges already live are confirmed, so they never come back', { options: { deployCheck: '/opt/deployed' } }, async ($, on) => {
  const merged = JSON.stringify({ status: 'events', events: [{ kind: 'merged', trackId: 'aaaaaaaaaa' }] })
  const w = world(on, { rows: [row({ state: 'done', detail: 'merged #7', prUrl: 'https://github.com/acme/shop/pull/7' })], queue: '[{"kind":"merged"}]' })
  w.pilot = args => [args.includes('--hold') ? merged : '{"status":"acked"}']
  await $.session.start(START)
  await w.ticks()
  expect(w.prompts.length).toBe(0)
  expect(w.count('take --ack')).toBe(1)
})

test('a merge whose worktree was removed is still asked about, and no longer waits for a deploy', { options: { deployCheck: '/opt/deployed' } }, async ($, on) => {
  const w = world(on, { gone: '/work/shop-wt/login', rows: [row({ state: 'done', active: false, detail: 'merged #7', repoRoot: '/work/shop-wt/login', prUrl: 'https://github.com/acme/shop/pull/7' })] })
  await $.session.start(START)
  await w.ticks(2)
  expect(await band($)).not.toContain('awaiting deploy')
  expect(await cloud($)).toContain('deployed')
})

for (const [name, live] of [['a branch found by watching', row({ discovered: true })], ['the watch alone', watch()], ["another session's track", row({ ownerSessionId: 'S9' })]] as const) {
  test(`a hub that stopped is asked to start again every ten minutes: ${name}`, async ($, on) => {
    const w = world(on, { rows: [live], polledMs: NOW })
    await $.session.start(START)
    await w.ticks(62) // half an hour: the hub counts as stopped after 15 minutes
    expect(w.count('wait-take')).toBe(2)
    expect(w.calls.some(c => c.args === 'wait-take' && c.sid === 'S0')).toBe(false) // it would empty this session's queue
    w.rows = [{ ...live, active: false }]
    await w.ticks(24)
    expect(w.count('wait-take')).toBe(2) // nothing left to follow: it may stay stopped
  })
}

test('news whose confirmation met a busy lock is confirmed later, not handed over twice', async ($, on) => {
  let acks = 0
  const w = world(on, { rows: [row()], queue: '[{"kind":"question"}]' })
  w.pilot = args => {
    if (args[0] !== 'take') return ['{"ok":true}']
    if (!args.includes('--ack')) { w.held = true; return [QUESTION] }
    if (++acks < 3) return [LOCK_BUSY, 1]
    Object.assign(w, { held: false, queue: '[]' })
    return ['{"status":"acked"}']
  }
  await $.session.start(START)
  await w.ticks(20)
  expect(w.prompts.length).toBe(1)
  expect(w.count('take --hold')).toBe(1)
  expect(acks).toBe(3)
})

test('the first watch is tried again after a busy lock, and once cloud-pilot is there', async ($, on) => {
  const w = world(on, { installed: false })
  await $.session.start(START)
  await w.ticks(2)
  expect(w.count('watch')).toBe(0)
  Object.assign(w, { installed: true, pilot: () => [LOCK_BUSY, 1] })
  await w.ticks(2)
  expect(w.count('watch')).toBe(2)
  w.pilot = () => ['{"ok":true}']
  await w.ticks(45)
  expect(w.count('watch')).toBe(3)
})

test('a claude -p that inherits the desktop app environment starts no watch', async ($, on) => {
  const w = world(on, { surfaces: [], env: { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' } })
  await $.session.start({ ...START, surface: null, isInteractive: false })
  await w.ticks(3)
  expect(w.count('watch')).toBe(0)
  w.surfaces = ['desktop'] // the app itself: its surface attaches after the start
  await w.ticks()
  expect(w.count('watch')).toBe(1)
})

test('a stopped hub is started again while news waits for a long turn', async ($, on) => {
  const w = world(on, { rows: [row()], polledMs: NOW, queue: '[{"kind":"question"}]', submit: () => new Promise<void>(() => {}) })
  w.pilot = args => [args.includes('--hold') ? QUESTION : '{"ok":true}']
  await $.session.start(START)
  await w.ticks(2)
  for (let i = 0; i < 5; i++) await w.clock.advance(5 * 60_000) // 26 minutes in long steps: a waiting prompt makes each step slow
  expect(w.prompts.length).toBe(1)
  expect(w.count('wait-take')).toBe(2)
})

for (const scope of ['repo', 'account+repo']) {
  test(`moving to another repo announces nothing of either list (scope ${scope})`, { options: { scope } }, async ($, on) => {
    const other = { repo: 'acme/other', repoRoot: '/work/other' }
    const merged = row({ id: 'bbbbbbbbbb', ...other, active: false, state: 'done', detail: 'merged' })
    const w = world(on, { rows: [row(), merged] })
    await $.session.start(START)
    w.root = '/work/other'
    await cloud($, 'watch')
    await w.ticks()
    expect(w.toasts).toEqual([])
    w.rows = [row(), merged, row({ id: 'cccccccccc', ...other, state: 'question', detail: 'asks' })]
    w.root = '/work/shop'
    await cloud($, 'watch')
    await w.ticks()
    w.root = '/work/other'
    await cloud($, 'watch')
    await w.ticks()
    expect(w.toasts).toEqual([]) // a question already open there is no news
    w.rows = [row(), merged]
    await w.ticks()
    expect(w.toasts.length).toBe(1) // and what happens there from now on is
  })
}

test('the watch starts only with a person here, and again when nobody has it, but never after unwatch', async ($, on) => {
  const w = world(on, { surfaces: [] })
  await $.session.start({ ...START, surface: null, isInteractive: false })
  await w.ticks(3)
  expect(w.calls.length).toBe(0)
  w.surfaces = ['vscode']
  await w.ticks(3)
  expect(w.count('watch')).toBe(1)
  w.rows = [watch({ ownerSessionId: 'S9', orphaned: true })]
  await w.ticks(25)
  expect(w.count('watch')).toBe(2)
  await cloud($, 'unwatch')
  w.rows = [watch({ active: false, state: 'parked' })]
  await w.ticks(24)
  expect(w.count('watch')).toBe(2)
  const mine = (...rows: unknown[]) => watchLost(rows as never, 'acme/shop', 'default')
  expect(mine(watch(), watch({ orphaned: true }))).toBe(false)
  expect(mine(watch({ active: false, state: 'repo' }))).toBe(false)
  expect(mine(watch({ orphaned: true, account: 'work' }))).toBe(false)
})

test('no false warning about a missing wait before the first take', async ($, on) => {
  const w = world(on, { rows: [row()] })
  await $.session.start(START)
  expect(await band($)).not.toContain('no cloud-pilot wait running')
  await w.ticks()
  expect(w.count('take')).toBe(1)
})

test('a reply cut off by the time limit may be posted: it says so and cannot be sent twice', async ($, on) => {
  const w = world(on, { rows: [row({ prUrl: 'https://github.com/acme/shop/pull/7' })] })
  w.pilot = args => {
    if (args[0] === 'questions') return [JSON.stringify({ status: 'ok', questions: [{ id: 'q1', question_sha256: 'ab12cd34', untrusted_question: 'Which color?' }] })]
    return ['', TIMEOUT]
  }
  await $.session.start(START)
  await cloud($, 'questions')
  expect(await cloud($, 'reply 1 blue')).toContain('may already be posted')
  expect(w.calls.at(-1)!.timeoutMs).toBe(300_000)
  expect(await cloud($, 'reply 1 blue')).toContain('Run /cloud questions first')
  expect(await cloud($, 'nudge aaaaaaaaaa go')).toContain('may already have been sent')
  const checks = await cloud($, 'doctor')
  expect(checks).toContain('did not finish in 6 minutes')
  expect(checks).not.toContain('install Node')
  expect(checks).not.toContain('Install Node')
  expect(w.calls.at(-1)!.timeoutMs).toBe(360_000)
})

test('cloud-pilot gone: said plainly, and no process is started for it', async ($, on) => {
  const w = world(on, { rows: [row()], installed: false })
  await $.session.start(START)
  await w.ticks(10)
  expect(await cloud($, 'doctor')).toContain('FAIL kit-cloud-pilot')
  expect(await cloud($, 'untrack aaaaaaaaaa')).toContain('Install it')
  expect(w.calls.length).toBe(0)
  Object.assign(w, { installed: true, pilot: () => [LOCK_BUSY, 1] })
  expect(await cloud($, 'untrack aaaaaaaaaa')).toContain('lock busy')
  w.pilot = () => ['{"ok":false}', 1]
  expect(await cloud($, 'untrack aaaaaaaaaa')).toContain('No tracked session has id')
})

test('a session gone silent needs you and says for how long, with a draft PR too; back at work it announces no new PR', async ($, on) => {
  const url = 'https://github.com/acme/shop/pull/7'
  const draft = row({ state: 'pr', detail: 'PR #7 · draft', prUrl: url, draft: true, ready: false, quiet: false })
  const w = world(on, { rows: [draft] })
  await $.session.start(START)
  expect(await band($)).toContain('cloud at work')
  w.rows = [row({ state: 'silent', detail: 'PR #7 · silent 2 h 20 min · draft', prUrl: url, draft: true, ready: false, quiet: true })]
  await w.ticks()
  expect(w.toasts.length).toBe(1)
  expect(w.toasts[0]).toContain('went silent')
  const drawn = await band($)
  expect(drawn).toContain('◌ silent 2 h 20 min')
  expect(drawn).toContain('1 needs you')
  expect(drawn).not.toContain('cloud at work')
  const narrow = await band($, { bodyColumns: 46 })
  expect(narrow).toContain('"◌"') // the line stays, without its words
  expect(narrow).not.toContain('◌ silent')
  const list = await cloud($, 'all')
  expect(list).toContain('Needs you · 1')
  expect(list).toContain('PR #7 · silent 2 h 20 min ')
  w.rows = [draft]
  await w.ticks()
  expect(w.toasts.length).toBe(1)
})

test('a narrow column shortens the words around a silence, never its length', () => {
  const at = (s: string) => [26, 20, 16].map(w => fitDetail(s, w).trimEnd())
  expect(at('PR #1234 · silent 12 h 20 min · draft')).toEqual(['PR #1234 · silent 12h20', 'silent 12 h 20 min', 'silent 12h20'])
  expect(at('PR #47 · CI failed · silent 2 h 5 min')).toEqual(['CI failed · silent 2h05', 'CI failed · 2h05', 'CI failed · 2h05'])
  expect(at('PR #7 · silent 45 min')).toEqual(['PR #7 · silent 45 min', 'silent 45 min', 'silent 45 min'])
})

test('whose turn: a quiet draft is not called at work, a silent failed CI needs you, a ready PR waits for the merge', () => {
  const at = (over: Record<string, unknown>) => { const r = fromHub(row({ state: 'pr', detail: 'PR #7 · draft', ready: false, ...over }) as never); const p = pipeline(r); return [groupOf(r), p.turn, p.steps[0]!.word ?? '', p.steps[2]!.word ?? ''] }
  expect(at({ draft: true, quiet: false })).toEqual(['review', 'cloud', 'working', ''])
  expect(at({ draft: true, quiet: true })).toEqual(['review', '', '', ''])
  expect(at({ draft: false, quiet: true, detail: 'PR #7 · CI failed · silent 45 min' })).toEqual(['needs', 'you', 'silent 45 min', ''])
  expect(at({ draft: false, ready: true, quiet: false, detail: 'PR #7 · ready to merge' })).toEqual(['merge', 'local', '', 'to merge'])
})

test('commands follow the session into another repo; the quiet line speaks of this session only', async ($, on) => {
  const w = world(on, { rows: [row({ discovered: true })] })
  await $.session.start(START)
  expect(await band($)).toContain('none started in this session')
  w.root = '/work/other'
  expect(await cloud($, 'watch')).toContain('acme/other')
})

test('doctor names a deploy check with arguments', { options: { deployCheck: 'npm run deployed' } }, async ($, on) => {
  world(on)
  await $.session.start(START)
  expect(await cloud($, 'doctor')).toMatch(/WARN deploy check - .*without arguments/)
})

test('rows keep their width in terminal cells', async () => {
  const width = (s: string) => charsOf(s).reduce((n, c) => n + charWidth(c), 0)
  const viet = 'Sửa đăng nhập cho khách'.normalize('NFD')
  for (const s of ['ログイン画面の不具合を修正する', '로그인 화면 오류 수정', '로그인 화면 오류 수정'.normalize('NFD'), viet, 'Fix 🚀 login 👍🏽 now', 'Fix login', '👨‍👩‍👧‍👦 family 👩🏽‍💻 dev 🏴󠁧󠁢󠁥󠁮󠁧󠁿 ok', '🇻🇳🇻🇳🇻🇳🇻🇳🇻🇳🇻🇳🇻🇳🇻🇳🇻🇳🇻🇳']) {
    for (const w of [8, 9, 30]) expect(width(fit(s, w))).toBe(w)
  }
  expect(fit(viet, 30).trimEnd()).toBe(viet)
  expect(fit('Fix ❤️ it', 9)).toBe('Fix ❤️ it')
  expect(fit('👨‍👩‍👧‍👦 👩🏽‍💻 ❤️‍🔥 🏴󠁧󠁢󠁥󠁮󠁧󠁿', 12)).toBe('👨‍👩‍👧‍👦 👩🏽‍💻 ❤️‍🔥 🏴󠁧󠁢󠁥󠁮󠁧󠁿 ')
  expect(fit('क्‍ष', 3)).toBe('क्‍ष ') // letters around a joiner keep their own cells
  expect(fit('a🇻🇳b', 3)).toBe('a… ') // a flag is never cut in half
  expect(fit('abcdef', 4)).toBe('abc…')
  expect(fit('ab', 4)).toBe('ab  ')
})

test('GitHub remotes and errors', async () => {
  for (const remote of ['https://github.com/acme/shop', 'https://user@github.com/acme/shop.git', 'git@github.com:acme/shop.git', 'ssh://git@github.com/acme/shop.git/', 'git@github.com-work:acme/shop.git', 'github.com-work:acme/shop.git', 'ssh://git@github.com-work/acme/shop.git', 'ssh://git@ssh.github.com:443/acme/shop.git']) expect(ghSlug(remote)).toBe('acme/shop')
  for (const remote of ['https://gitlab.com/acme/shop.git', 'https://notgithub.com/acme/shop', 'https://github.com.example.org/acme/shop', 'https://github.com-evil.example/acme/shop', 'https://user@github.com-evil.example/acme/shop', '']) expect(ghSlug(remote)).toBe('')
  expect(githubNote('gh: API rate limit exceeded for user ID 1. (HTTP 403)')).toBe(STRINGS.en.ghLimited)
  expect(githubNote('gh: Resource not accessible (HTTP 403)')).toBe(STRINGS.en.ghNoAccess)
})

test('a finished session with an open follow-up waits for local Claude; one still at work does not show it', () => {
  const at = (over: Record<string, unknown>) => fromHub(row({ state: 'done', detail: 'merged #7', pr: 7, followUps: 1, ...over }) as never)
  expect([groupOf(at({})), pipeline(at({})).turn, allDone([at({})])]).toEqual(['follow', 'local', false])
  expect(headline([at({})])[0]!.text).toBe('1 with a next step')
  expect([groupOf(at({ state: 'working' })), groupOf(at({ followUps: 0 }))]).toEqual(['running', 'finished'])
  expect(Object.keys(STRINGS.vi.group)).toEqual(Object.keys(STRINGS.en.group))
})

test('cloud news enters the running turn, and says to go on with the work it came upon', () => {
  const { text, wait } = wakeBatch([{ kind: 'question', trackId: 't', repo: 'acme/shop', pr: 7 }])
  expect(wait).toBe(false)
  expect(text).toMatch(/in the middle of other work.*go on with that work/)
  expect(text).toMatch(/This news alone starts no new cloud session/)
})

test('follow-ups in the wake message: two of one PR stay two, each with what to do', () => {
  const e = (slug: string, over = {}) => ({ kind: 'follow-up', trackId: 't', repo: 'acme/shop', pr: 7, slug, allowed: true, local: false, ...over })
  const { text } = wakeBatch([e('one-more'), e('needs-mac', { local: true }), e('too-many', { allowed: false }), { kind: 'stalled', trackId: 't', idle_min: 90, nudge: { sent: true }, stand_in: { state: 'done' } },
    { kind: 'ready-to-merge', trackId: 'u', pr: 8, stand_in: { state: 'running' } }, { kind: 'ready-to-merge', trackId: 'v', pr: 9, stand_in: { state: 'failed', why: 'stopped' } }])
  expect(text).toContain('To do: weigh 3 suggested follow-ups (acme/shop#7); silent')
  const todo = (JSON.parse(text.slice(text.indexOf('{'))) as { events: Array<{ todo: string }> }).events.map(x => x.todo)
  expect(todo[0]).toContain('--parent')
  expect(todo[1]).toContain('this machine')
  expect(todo[2]).toContain('ask the person')
  expect(todo[3]).toMatch(/stand-in session worked.*left them.*already told once/)
  expect(todo[4]).toMatch(/at work.*none running.*review and merge/)
  expect(todo[5]).toMatch(/did not finish.*review and merge/)
})
