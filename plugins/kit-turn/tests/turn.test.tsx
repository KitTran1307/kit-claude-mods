// Core tests: what the card says must be true (counts, files, commits), and the pane's list must fill.
import { expect, mock, test } from 'claude-code/testing'

import { addEditedAgain, applyFileStats, buildSteps, firstLine, fitSteps, ownCommits, parseTestOutput } from '../hooks/data'
import type { FileChange, Step } from '../types'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)
const D = 'd'.repeat(40)
const T = 1_700_000_000
const NODE_OK = 'ℹ pass 12\nℹ fail 0\nℹ skipped 0\n'
const NODE_BAD = 'ℹ pass 1\nℹ fail 4\nℹ skipped 2\n'

// --- pure functions -----------------------------------------------------------------------------------------

test('test counts of several suites add up, and a failing runner is the one told', async () => {
  expect(parseTestOutput('Tests:       10 passed, 10 total\n\nTests:       3 failed, 2 passed, 5 total')).toEqual({ runner: 'jest', passed: 12, failed: 3, skipped: 0 })
  expect(parseTestOutput(NODE_OK + NODE_BAD)).toEqual({ runner: 'node', passed: 13, failed: 4, skipped: 2 })
  expect(parseTestOutput(' Tests  3 passed (3)\n Tests  1 failed | 2 passed (3)\n')).toEqual({ runner: 'vitest', passed: 5, failed: 1, skipped: 0 })
  expect(parseTestOutput(NODE_OK + '==== 3 failed, 1 passed, 1 error in 0.50s ====')).toEqual({ runner: 'pytest', passed: 1, failed: 4, skipped: 0 })
  expect(parseTestOutput(NODE_OK + '5 passed in 0.31s')).toEqual({ runner: 'node', passed: 12, failed: 0, skipped: 0 })
  expect(parseTestOutput('nothing here')).toBe(null)
})

test('the first line keeps identifiers and drops only real emphasis', async () => {
  for (const [from, to] of [
    ['Renamed get_user_name to fetch_user_name', 'Renamed get_user_name to fetch_user_name'],
    ['Set `MAX_RETRY_COUNT` to 5', 'Set MAX_RETRY_COUNT to 5'],
    ['Use a_b and c_d', 'Use a_b and c_d'],
    ['__init__.py updated', '__init__.py updated'],
    ['2 * 3 * 4 = 24', '2 * 3 * 4 = 24'],
    ['Checked *.ts and *.js', 'Checked *.ts and *.js'],
    ['See [the docs](https://x.y/a_(b))', 'See the docs'],
    ['**Done.** Fixed _this_', 'Done. Fixed this'],
    ['- **Renamed `a_b` to `__c__`.**', 'Renamed a_b to __c__.'],
    ['**Bold with *more* in it**, đã_xong', 'Bold with more in it, đã_xong'],
    ['**Bold**s left', 'Bolds left'],
    ['**Fix:**done', 'Fix:done'],
    ['**v1.2**.3', 'v1.2.3'],
    ['Calls f(**a,**b)', 'Calls f(**a,**b)'],
    ['![shot](a.png) [![build](b.svg)](https://x.y) Ready', 'shot build Ready'],
  ] as const) expect(firstLine(from)).toBe(to)
})

const bash = (command: string, text: string, isError?: true) => ({ tool_use_id: command, tool: 'Bash', input: { command }, text, ...(isError ? { isError } : {}) })
const build = (...toolUses: any[]) => buildSteps({ messages: [{ role: 'assistant', text: '', toolUses }], times: {}, startedAt: 0, endedAt: 1000, asked: 'x' })

test('a test run beside other commands is read; text about tests is not', async () => {
  const both = build(bash('npm test && git add a && git -C "/r x" commit -m "fix; all"', NODE_OK + '[main abc1234] fix; all\n'))
  expect(both.steps.map(s => s.kind)).toEqual(['start', 'test', 'commit'])
  expect(build(bash('npm test; git commit -m x', NODE_BAD, true)).tests?.failed).toBe(4)
  expect(build(bash('echo start; npm test', NODE_BAD)).tests?.failed).toBe(4)
  expect(build(bash('git -c user.name=x commit -m x && npm test', '[main abc1234] x\n' + NODE_BAD, true)).steps.map(s => s.kind)).toEqual(['start', 'test', 'commit'])
  for (const c of ['cat out.log', 'cd /r && grep -E "a;b" out.log', 'git log -3', 'git commit -m "x"']) expect(build(bash(c, NODE_BAD)).tests).toBe(null)
})

test('a very long turn keeps its newest steps', async () => {
  const edits = Array.from({ length: 70 }, (_, i) => ({ tool_use_id: 'e' + i, tool: 'Edit', input: { file_path: '/r/f' + i, old_string: 'a', new_string: 'b' } }))
  const { steps, dropped } = build(...edits, bash('npm test', NODE_OK), bash('git commit -m x', '[main abc1234] x\n'))
  expect([steps.length, dropped]).toEqual([60, 13])
  expect([steps[0]?.kind, ...steps.slice(-2).map(s => s.kind)]).toEqual(['start', 'test', 'commit'])
  const { shown, hidden } = fitSteps(steps, 6, dropped)
  expect(shown.length + hidden).toBe(73)
})

test('step numbers go to the file itself, not to a namesake', async () => {
  const f = (path: string, added: number, removed: number): FileChange => ({ path, added, removed })
  const step = (file: string): Step => ({ at: 0, kind: 'edit', file, added: 7, removed: 7 })
  const added = (file: string, files: FileChange[], root: string | null) => applyFileStats([step(file)], files, root)[0]?.added
  const files = [f('package.json', 50, 9), f('packages/a/package.json', 1, 1)]
  expect(added('/r/packages/a/package.json', files, '/r')).toBe(1)
  expect(added('/r/packages/b/package.json', files, '/r')).toBe(7)
  expect(added('/link/packages/a/package.json', files, '/r')).toBe(1)
  expect(added('c:\\R\\package.json', files, 'C:/r')).toBe(50)
})

test('a file edited again without a move of its numbers is added, a reverted one is not', async () => {
  const all: FileChange[] = [{ path: 'new.ts', added: 0, removed: 0, isNew: true }, { path: 'README.md', added: 1, removed: 0 }]
  const edited = ['/r/new.ts', '/r/README.md', '/r/reverted.ts', '/other/new.ts'].map(path => ({ path, added: 2, removed: 1 }))
  expect(addEditedAgain([all[1]!], all, edited, '/r')).toEqual([all[1], { path: 'new.ts', added: 2, removed: 1, isNew: true }])
})

/** HEAD's reflog as git prints it, newest first: the commit, its parents, seconds after the start, what moved HEAD, the author's time when it is another one. */
const reflog = (...rows: [hash: string, parents: string[], at: number, what: string, authored?: number][]) =>
  rows.map(([h, p, at, what, authored]) => [h, p.join(' '), T + (authored ?? at), 'HEAD@{' + (T + at) + '}', what].join('\t')).join('\n')
/** The commits made as "from>to" and the ones that may be gone as "?from>to"; the start is A. */
const own = (rows: Parameters<typeof reflog>, rev: string | null = A) =>
  ownCommits(reflog(...rows), T * 1000 + 500, rev).made.map(c => (c.isDoubtful ? '?' : '') + (c.base[0] ?? '') + '>' + (c.hash[0] ?? ''))
const OLD: Parameters<typeof reflog>[number] = [A, [], -9, 'commit: old']

test('only commits made here count, whatever else moved HEAD', async () => {
  expect(own([[B, [A], 5, 'pull: Fast-forward'], OLD])).toEqual([])
  expect(own([[C, [B], 9, 'commit: mine'], [B, [A], 5, 'checkout: moving from main to feat'], OLD])).toEqual(['b>c'])
  expect(own([[D, [C], 9, 'revert: x'], [C, [A], 8, 'commit (amend): y'], [B, [A], 0, 'commit: y'], [A, [], 0, 'commit: old']])).toEqual(['a>c', 'c>d'])
  expect(own([[A, [], 1, 'commit (initial): one']], null)).toEqual(['4>a'])
  expect(own([[B, [A], 5, 'am: patch', -900], OLD])).toEqual(['a>b'])
  // Commits dated long ago do not hide the ones before them.
  expect(own([[C, [B], 9, 'commit: 2'], [B, [A], -99_999, 'commit: 1'], OLD])).toEqual(['a>b', 'b>c'])
  expect(ownCommits('', 0, null).made).toEqual([])
})

test('a commit HEAD was moved off counts again once HEAD is back on it', async () => {
  const taken: Parameters<typeof reflog> = [[A, [], 6, 'reset: moving to HEAD~1'], [B, [A], 5, 'commit: 1'], OLD]
  expect(own(taken)).toEqual(['?a>b'])
  expect(own([[B, [A], 8, 'checkout: moving from main to feat'], ...taken])).toEqual(['a>b'])
  expect(own([[C, [A], 8, 'commit: squashed'], ...taken])).toEqual(['?a>b', 'a>c'])
  // A stash on another branch resets HEAD to where it is.
  expect(own([[B, [A], 9, 'checkout: moving from main to feat'], [A, [], 8, 'reset: moving to HEAD'], [A, [], 7, 'checkout: moving from feat to main'], [B, [A], 5, 'commit: 1'], OLD])).toEqual(['a>b'])
})

test('a rebase replaces the commits it makes again', async () => {
  const [P, Q, R] = ['1', '2', '3'].map(c => c.repeat(40)) as [string, string, string]
  const made: Parameters<typeof reflog> = [[C, [B], 6, 'commit: 2'], [B, [A], 5, 'commit: 1'], OLD]
  expect(own([[P, [A], 9, 'rebase (finish): returning to refs/heads/main'], [P, [A], 9, 'rebase (fixup): 1', 5], [B, [A], 8, 'rebase (start): checkout HEAD~2'], ...made])).toEqual(['?b>c', 'a>1'])
  // Commits from before the start that a pull rebases stay out; an amend after it replaces.
  expect(own([[R, [P], 9, 'commit (amend): 1', 5], [Q, [P], 8, 'pull --rebase (finish): returning to refs/heads/main'], [Q, [P], 8, 'pull --rebase (pick): 1', 5], [P, [D], 8, 'pull --rebase (pick): old', -9],
    [D, [], 7, 'pull --rebase (start): checkout ' + D], [B, [A], 5, 'commit: 1'], OLD])).toEqual(['1>3'])
  expect(own([[B, [A], 9, 'rebase (abort): returning to refs/heads/main'], [P, [D], 8, 'rebase (pick): 1', 5], [D, [], 7, 'rebase (start): checkout up'], [B, [A], 5, 'commit: 1'], OLD])).toEqual(['a>b', '?d>1'])
})

test('a summary printed again from a file is counted once', async () => {
  const run = (command: string, text: string) => build(bash(command, text)).tests
  const block = (n: number, ms: number) => 'ℹ tests ' + n + '\nℹ pass ' + n + '\nℹ fail 0\nℹ skipped 1\nℹ duration_ms ' + ms + '\n'
  expect(run('npm test | tee out.log; tail -5 out.log', block(12, 50.5) + block(12, 50.5))).toEqual({ runner: 'node', passed: 12, failed: 0, skipped: 1 })
  expect(run('npm test | tee out.log; tail -2 out.log', block(12, 50.5) + 'ℹ skipped 1\nℹ duration_ms 50.5\n')?.skipped).toBe(1)
  expect(run('npm test -ws | tee o && cat o', block(5, 1) + block(5, 2) + block(5, 1) + block(5, 2))?.passed).toBe(10)
  const jest = 'Tests:       10 passed, 10 total\n'
  expect(run('npx jest 2>&1 | tee o; grep Tests: o', jest + jest)?.passed).toBe(10)
  expect(run('npx jest > o 2>&1; tail -9 o; grep Tests: o', jest + jest)?.passed).toBe(10)
  // Two suites with the same counts are two suites.
  expect(run('(cd a && npx jest | tail -5); (cd b && npx jest | tail -5)', jest + jest)?.passed).toBe(20)
  expect(run('npm test --workspaces > o 2>&1; tail -30 o', jest + jest)?.passed).toBe(20)
  expect(run('cat package.json && npx jest a && npx jest b', jest + jest)?.passed).toBe(20)
  expect(run('sed -i s/a/b/ x && (cd a && npx jest); grep "x y" z; (cd b && npx jest)', jest + jest)?.passed).toBe(20)
  expect(run('npx jest | tee "/t/my log.txt"; tail -2 "/t/my log.txt"', jest + jest)?.passed).toBe(10)
})

// --- the card and the pane, with the engine and git answered by the test ---------------------------------------

const PANE = { plugin: 'kit-turn', component: 'Pane', requestId: 'kit-turn', surface: 'terminal', props: { title: 'T', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any
const BAND = { plugin: 'kit-turn', component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 100, scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any
const copy = { vcs: 'git', root: '/r', mainRoot: '/r', revision: A, branch: 'main', defaultBranch: 'main', remote: null }
const file = (path: string, added: number, removed: number, isUntracked = false) => ({ path, renamedFrom: null, added, removed, isBinary: false, isUntracked })
const START = { cwd: '/r', surface: 'terminal', isInteractive: true } as any
const ended = (answer: string, turnId = 't1') => ({ turnId, answer, text: answer, durationMs: 5000, isAborted: false, reason: 'answer' }) as any

type World = { copy: unknown; files: unknown[] | null; cwd?: string; git?: Record<string, string>; rows?: unknown[]; after?: unknown; slowGit?: number; panes?: unknown[] }

function engine(on: any, w: World) {
  const clock = mock.clock(on, { now: T * 1000 })
  on('command.register', () => ({ value: { command: 'turn' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('session.cwd', () => ({ value: w.cwd ?? '/r' }))
  on('settings.read', () => ({ value: {} }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => { w.panes = [{ id: 'kit-turn', title: 'T', isPlaced: true }]; return { value: { isPlaced: true } } })
  on('ui.panes', () => ({ value: w.panes ?? [] }))
  on('session.messages', (_: unknown, e: any) => ({ value: e.after ? w.after ?? [] : w.rows ?? [{ role: 'user', text: 'hi', uuid: 'u0', toolUses: [] }] }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: any) => ({ text: e.answer }))
  on('vcs.detect', () => w.copy)
  on('vcs.diff', () => (w.files ? { base: 'HEAD', files: w.files } : { unknown: null }))
  on('process.run', async (_: unknown, e: any) => {
    if (w.slowGit) { const ms = w.slowGit; w.slowGit = 0; await clock.sleep(ms) }
    const args = e.argv.slice(3).join(' ')
    const hit = Object.keys(w.git ?? {}).find(k => args.startsWith(k))
    return { value: { exitCode: hit ? 0 : 1, stdout: hit ? w.git?.[hit] : '', stderr: '' } }
  })
  return clock
}

const words = async ($: any, what: any): Promise<string> => {
  const ui = await $.ui.mount(what)
  const texts = (await ui.findAll({ type: 'Text' })).map((x: any) => x.text)
  await ui.unmount()
  return texts.join('\n')
}

test('the pane lists the session, keeps up after a turn, and survives a reload', async ($, on) => {
  const w: World = { copy, files: [] }
  const clock = engine(on, w)
  await $.session.start(START)
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  w.files = [file('src/a.ts', 9, 1)]
  await $.turn.complete(ended('ok'))
  await clock.settle()
  expect(await words($, PANE)).toContain('Reading the changes...')
  await $.command.run({ command: 'turn', args: 'pane' } as any)
  await clock.settle()
  expect(await words($, PANE)).toContain('1 file changed since the session started (+9/-1)')

  await $.turn.start({ text: 'more', turnId: 't2' } as any)
  w.files = [file('src/a.ts', 9, 1), file('src/b.ts', 1, 0)]
  await $.turn.complete(ended('ok', 't2'))
  await clock.settle()
  expect(await words($, PANE)).toContain('2 files changed since the session started (+10/-1)')

  // A reload runs session.start again: the session still began where it began.
  await $.session.start(START)
  const { text } = await $.command.run({ command: 'turn', args: 'changes' } as any) as any
  expect(text).toContain('2 files changed since the session started (+10/-1)')
})

test('a switch to another working copy brings no foreign commits or files', async ($, on) => {
  const w: World = { copy, files: [file('dirty.ts', 3, 0)] }
  const clock = engine(on, w)
  await $.session.start(START)
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  Object.assign(w, { cwd: '/r/w', copy: { ...copy, root: '/r/w', revision: C, branch: 'x' }, files: [] })
  w.git = {
    'log -g': reflog([C, [B], 3, 'commit: mine'], [B, [A], 1, 'reset: moving to HEAD'], [B, [A], 1, '']),
    ['diff --numstat ' + B + ' --']: '2\t1\tmine.ts\n',
    ['diff --numstat ' + A]: '100\t2\ttheirs.ts\n',
    'rev-list --count': '37\n',
  }
  await $.turn.complete(ended('ok'))
  await clock.settle()
  const card = await words($, BAND)
  expect(card).toContain('Changed 1 file (+2/-1), 1 commit made')
  expect(card).toContain('mine.ts')
})

test('the same change on two branches is counted once, and a commit left on another branch is shown', async ($, on) => {
  const w: World = { copy, files: [] }
  const clock = engine(on, w)
  await $.session.start(START)
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  const onFeat: Parameters<typeof reflog> = [[A, [], 6, 'checkout: moving from feat to main'], [B, [A], 5, 'commit: f'], [A, [], 1, 'checkout: moving from main to feat'], OLD]
  w.git = { 'log -g': reflog(...onFeat), ['rev-list ' + B + ' --not HEAD --']: B + '\n', ['diff --numstat ' + A + ' ' + B]: '3\t0\tf.ts\n' }
  await $.turn.complete(ended('ok'))
  await clock.settle()
  expect(await words($, BAND)).toContain('Changed 1 file (+3/-0), 1 commit made')

  await $.turn.start({ text: 'do', turnId: 't2' } as any)
  w.copy = { ...copy, revision: C }
  w.git = { ...w.git, 'log -g': reflog([C, [A], 9, 'commit: squashed'], ...onFeat), ['rev-list ' + B + ' ' + C + ' --not HEAD --']: B + '\n', ['diff --numstat ' + A + ' --']: '3\t0\tf.ts\n' }
  await $.turn.complete(ended('ok', 't2'))
  await clock.settle()
  expect(await words($, BAND)).toContain('Changed 1 file (+3/-0), 2 commits made')
})

test('opening the pane again reads the session again', async ($, on) => {
  const w: World = { copy, files: [] }
  const clock = engine(on, w)
  await $.session.start(START)
  const open = async () => { await $.command.run({ command: 'turn', args: 'pane' } as any); await clock.settle(); return words($, PANE) }
  expect(await open()).toContain('No files changed in this session yet.')
  w.panes = []
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  w.files = [file('src/a.ts', 9, 1)]
  expect(await open()).toContain('1 file changed since the session started (+9/-1)')
  await $.turn.complete(ended('ok'))
  await clock.settle()
  w.panes = []
  w.files = [file('src/a.ts', 9, 1), file('src/b.ts', 1, 0)]
  expect(await open()).toContain('2 files changed since the session started (+10/-1)')
  // Opened during a read: the list is read once more after it.
  w.slowGit = 4000
  await $.command.run({ command: 'turn', args: 'pane' } as any)
  await clock.settle()
  w.files = [file('src/a.ts', 9, 1)]
  await $.command.run({ command: 'turn', args: 'pane' } as any)
  await clock.advance(5000)
  await clock.settle()
  expect(await words($, PANE)).toContain('1 file changed since the session started (+9/-1)')
})

test('an engine that does not list the changes of a repository is replaced by git', async ($, on) => {
  const w: World = { copy, files: null, git: { ['diff --numstat ' + A]: '2\t0\told.ts\n', 'ls-files': '' } }
  const clock = engine(on, w)
  const changes = async () => (await $.command.run({ command: 'turn', args: 'changes' } as any) as any).text
  await $.session.start(START)
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  await clock.settle()
  w.git = { ['diff --numstat ' + A]: '3\t0\told.ts\n', 'ls-files': 'sub/new.ts\n' }
  await $.turn.complete(ended('ok'))
  await clock.settle()
  expect(await words($, BAND)).toContain('Changed 2 files (+1/-0)')
  expect(await changes()).toContain('sub/new.ts new')
  w.git = {}
  expect(await changes()).toContain('could not be read')
  w.copy = null
  expect(await changes()).toContain('not in a repository')
})

test('a commit is counted in a repository that keeps no reflog', async ($, on) => {
  const w: World = { copy, files: [] }
  const clock = engine(on, w)
  await $.session.start(START)
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  w.copy = { ...copy, revision: C }
  w.git = { 'log -g': '', 'log -n': reflog([C, [B], 2, 'commit: mine'], [B, [A], -99, 'commit: pulled']), ['diff --numstat ' + B + ' --']: '3\t0\tf.ts\n' }
  await $.turn.complete(ended('ok'))
  await clock.settle()
  expect(await words($, BAND)).toContain('Changed 1 file (+3/-0), 1 commit made')
})

for (const source of ['clear', 'fork']) test(`after ${source === 'clear' ? '/clear the session starts from the working copy as it is then' : '/branch the pane is read again and the session keeps its start'}`, async ($, on) => {
  const w: World = { copy, files: [file('src/a.ts', 9, 1)] }
  const clock = engine(on, w)
  await $.session.start(START)
  await clock.settle()
  w.files = [file('src/a.ts', 9, 1), file('src/b.ts', 1, 0)]
  await $.command.run({ command: 'turn', args: 'pane' } as any)
  await clock.settle()
  expect(await words($, PANE)).toContain('1 file changed since the session started (+1/-0)')
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  await clock.settle()
  w.slowGit = 4000
  await $.turn.complete(ended('BEFORE'))
  if (source === 'fork') { await clock.advance(5000); await clock.settle() }
  w.files = [...w.files, file('src/c.ts', 2, 0)]
  await $.classic.SessionStart({ source } as any)
  await clock.advance(5000)
  await clock.settle()
  const pane = await words($, PANE)
  if (source === 'fork') { expect(pane).toContain('2 files changed since the session started (+3/-0)'); return }
  expect(pane).toContain('No files changed in this session yet.')
  expect(pane.includes('BEFORE')).toBe(false)
})

test('a first commit in a new repository is shown', async ($, on) => {
  const w: World = { copy: null, files: [] }
  const clock = engine(on, w)
  await $.session.start(START)
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  w.copy = copy
  w.git = { 'log -g': reflog([A, [], 1, 'commit (initial): one']), 'diff --numstat 4b825dc': '3\t0\ta.ts\n' }
  await $.turn.complete(ended('ok'))
  await clock.settle()
  expect(await words($, BAND)).toContain('Changed 1 file (+3/-0), 1 commit made')
})

test('a compaction during the turn keeps the checks', async ($, on) => {
  const w: World = { copy: null, files: [] }
  const clock = engine(on, w)
  await $.session.start(START)
  await $.turn.start({ text: 'do', turnId: 't1' } as any)
  await clock.settle()
  const run = (uuid: string, text: string) => ({ role: 'assistant', text: '', uuid, toolUses: [bash('npm test', text)] })
  w.after = { deny: 'gone' }
  w.rows = [run('x', NODE_BAD)]
  await $.turn.complete(ended('ok'))
  await clock.settle()
  expect(await words($, BAND)).toContain('node --test: 1 passed - 4 failed')

  // Refused although the row is still there: only what follows it is the turn's.
  await $.turn.start({ text: 'do', turnId: 't2' } as any)
  await clock.settle()
  w.rows = [run('w', NODE_BAD), { role: 'user', text: '', uuid: 'x', toolUses: [] }, run('y', NODE_OK)]
  await $.turn.complete(ended('ok', 't2'))
  await clock.settle()
  expect(await words($, BAND)).toContain('node --test: 12 passed - 0 failed')
})

test('a slow older turn does not replace the newer card', async ($, on) => {
  const w: World = { copy, files: [] }
  const clock = engine(on, w)
  await $.session.start(START)
  await $.turn.start({ text: 'one', turnId: 't1' } as any)
  await clock.settle()
  w.slowGit = 4000
  await $.turn.complete(ended('FIRST'))
  await clock.settle()
  await $.turn.start({ text: 'two', turnId: 't2' } as any)
  await $.turn.complete(ended('SECOND', 't2'))
  await clock.settle()
  expect(await words($, BAND)).toContain('SECOND')
  await clock.advance(5000)
  await clock.settle()
  expect(await words($, BAND)).toContain('SECOND')
})
