// What Quota Coach must keep getting right. Run: claude plugin test plugins/quota-coach
import { expect, mock, test } from 'claude-code/testing'

import { activeTips, cacheInfo, credit, estimateTurn, fmtTokens, isLightWork, weighted, whyOf } from '../hooks/calc'
import type { Counted, TipFacts, TurnStat } from '../hooks/calc'
import { projectsDirFrom, projectsDirOf } from '../hooks/files'
import { TABLES, languageFromSetting } from '../hooks/i18n'
import { prettyModel, tierWeight } from '../hooks/model'
import { addToDay, buildReport, emptyDay, expiredKeys, lineText, reportLines } from '../hooks/report'
import { whyRows } from '../hooks/view'

const T0 = Date.UTC(2026, 11, 22, 5, 0, 0)
const MIN = 60_000
const RESETS = '2026-12-22T09:00:00.000Z'
const OPUS = 'claude-opus-5-6'

type World = { ctx?: number; window: number; auto?: number; five?: number; model: string; cache?: unknown; agents: unknown[]; step?: (index: number) => unknown; store: Record<string, unknown>; surfaces?: string[]; files: Record<string, string>; transcript?: string; env: Record<string, string> }
const world = (o: Partial<World> = {}): World => ({ ctx: 15_000, window: 1_000_000, five: 10, model: OPUS, agents: [], store: {}, files: {}, env: {}, ...o })

const usageOf = (w: World, breakdown?: unknown) => ({
  startedAt: T0,
  context: {
    window: w.window, ...(w.ctx === undefined ? {} : { tokens: w.ctx, percent: Math.round((w.ctx / w.window) * 100) }),
    ...(breakdown && w.auto ? { breakdown: { rawMaxTokens: w.auto } } : {}),
  },
  rateLimits: w.five === undefined ? [] : [{ kind: 'five_hour', percentUsed: w.five, resetsAt: RESETS }],
  ...(w.cache ? { promptCache: w.cache } : {}),
})

/** The engine beneath the plugin. `steps` runs inside a model step, as the response arrives. */
function engine(on: any, w: World, onStep: (index: number) => void = () => undefined) {
  const clock = mock.clock(on, { now: T0 })
  mock.env(on, w.env)
  on('store.get', (_: any, e: any) => ({ value: w.store[e.key] }))
  on('store.set', (_: any, e: any) => { w.store[e.key] = e.value; return { value: undefined } })
  on('store.keys', () => ({ value: Object.keys(w.store) }))
  on('store.delete', (_: any, e: any) => { delete w.store[e.key]; return { value: undefined } })
  on('command.register', () => ({ value: { command: 'quota' } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.usage', (_: any, e: any) => ({ value: usageOf(w, e?.breakdown) }))
  on('session.measure', (_: any, e: any) => ({ changed: e.changed }))
  on('session.model', () => ({ value: w.model }))
  on('session.id', () => ({ value: 's1' }))
  on('session.info', () => ({ value: { transcriptPath: w.transcript ?? '' } }))
  on('session.surfaces', () => ({ value: w.surfaces ?? ['terminal'] }))
  on('settings.read', () => ({ value: {} }))
  on('agent.list', () => ({ value: w.agents }))
  on('prompt.change', (_: any, e: any) => ({ text: e.text }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', () => ({ isFilled: true }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: false } }))
  on('ui.close', () => ({ value: undefined }))
  on('turn.complete', (_: any, e: any) => ({ text: e.text ?? '' }))
  on('turn.step', async function* (_: any, e: any) {
    if (e.agentId === undefined) onStep(e.index)
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: w.step ? w.step(e.index) : use(w.model) }
  } as any)
  // Windows puts the current drive in front of a path that starts with a slash.
  const slashes = (path: string): string => path.replaceAll('\\', '/').replace(/^[A-Za-z]:(?=\/home\/)/, '')
  const dirs = (path: string) => {
    const rows = new Map<string, unknown>()
    for (const [p, text] of Object.entries(w.files)) {
      if (!p.startsWith(path + '/')) continue
      const [name = '', ...rest] = p.slice(path.length + 1).split('/')
      rows.set(name, rest.length ? { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false } : { name, kind: 'file', size: text.length, mtimeMs: T0 + Number(/#(\d+)/.exec(text)?.[1] ?? 0), isLink: false })
    }
    return [...rows.values()]
  }
  on('fs.list', (_: any, e: any) => { const rows = dirs(slashes(e.path)); if (!rows.length) throw new Error('ENOENT ' + e.path); return { value: rows } })
  on('fs.read', (_: any, e: any) => ({ value: w.files[slashes(e.path)] ?? '' }))
  return clock
}

const use = (model: string, o: object = {}) => ({ input_tokens: 10, output_tokens: 200, cache_read_input_tokens: 14_000, cache_creation_input_tokens: 500, ephemeral_1h_input_tokens: 500, ephemeral_5m_input_tokens: 0, model, ...o })
const start = ($: any) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
const whole = (w: World, steps: number) => use(w.model, { input_tokens: 10 * steps, output_tokens: 200 * steps, cache_read_input_tokens: 14_000 * steps, cache_creation_input_tokens: 500 * steps, ephemeral_1h_input_tokens: 500 * steps })
async function turn($: any, w: World, id: string, steps = 1, usage: unknown = whole(w, steps)) {
  for (let index = 0; index < steps; index++) for await (const _ of $.turn.step({ turnId: id, index, model: w.model, messageCount: 1 })) { /* drain */ }
  await $.turn.complete({ turnId: id, reason: usage ? 'answer' : 'aborted', answer: 'ok', text: 'ok', durationMs: 1, ...(usage ? { usage } : {}) })
}
const quota = async ($: any, args: string): Promise<string> => (await $.command.run({ command: 'quota', args })).text
async function band($: any): Promise<string> {
  const props = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 24, bodyColumns: 120, scroll: { offset: 0, bodyRows: 24 }, view: {} }
  const ui = await $.ui.mount({ plugin: 'quota-coach', component: 'AbovePrompt', props, surface: 'terminal' })
  const text = (await ui.findAll({ type: 'Text' })).map((x: any) => x.text).join(' | ')
  await ui.unmount()
  return text
}
const daySession = (w: World): any => (w.store['day:2026-12-22:s1'] as any)?.sessions.s1

test('the compact tip measures against the window auto-compact runs at', async ($, on) => {
  const w = world({ ctx: 305_000, auto: 1_000_000 })
  engine(on, w)
  await start($)
  w.auto = 400_000 // known only after the first response
  await turn($, w, 'a')
  expect(await band($)).toContain('Context is 76% full')
  await $.session.measure({ ...usageOf(w), changed: ['context'] } as any)
  expect(await band($)).toContain('Context is 76% full')
  await quota($, 'why')
  expect(await band($)).toContain('305k / 400k tokens (76%)')
  w.auto = 641_950 // the engine raises it for a conversation that outgrew it
  await turn($, w, 'b')
  expect(await band($)).toContain('305k / 642k tokens (48%)')
})

test('without a breakdown the model window counts', async ($, on) => {
  const w = world({ ctx: 150_000, window: 200_000 })
  engine(on, w)
  await start($)
  await turn($, w, 'a')
  expect(await band($)).toContain('Context is 75% full')
})

test('what others used while the session sat idle is not blamed on its next turn', async ($, on) => {
  const w = world()
  const clock = engine(on, w)
  await start($)
  await turn($, w, 'a')
  await clock.advance(10 * MIN)
  w.five = 41
  await turn($, w, 'b')
  await quota($, 'why')
  expect(await band($)).toContain('cost not measured yet')
  expect(daySession(w).pct).toBe(0)
})

test('three small turns after pauses teach no rate', async ($, on) => {
  const w = world()
  const clock = engine(on, w)
  await start($)
  for (const five of [10, 16, 22, 28]) { await clock.advance(5 * MIN); w.five = five; await turn($, w, 'a' + five) }
  await ($ as any).prompt.change({ text: 'hello', cursor: 5, origin: { kind: 'history' } })
  expect(await band($)).not.toContain('This turn')
})

test('a turn after a pause is measured from its first response, and still teaches the rate', async ($, on) => {
  const w = world()
  const clock = engine(on, w, index => { if (index === 1) w.five = (w.five ?? 0) + 2 })
  await start($)
  for (const id of ['a', 'b', 'c']) {
    await clock.advance(10 * MIN)
    w.five = (w.five ?? 0) + 10
    await turn($, w, id, 2)
  }
  expect(daySession(w).pct).toBe(6)
  await ($ as any).prompt.change({ text: 'hello', cursor: 5, origin: { kind: 'history' } })
  expect(await band($)).toContain('This turn')
})

for (const warmTurns of [0, 5]) {
  test(`the card never shows part of a turn after a pause as its whole cost (${warmTurns} turns before)`, async ($, on) => {
    // 400k context on Opus: a warm step weighs 22,010 and moves 1 point; writing the cold cache weighs 801,010, or 36.4.
    const warm = { input_tokens: 10, output_tokens: 200, cache_read_input_tokens: 400_000, cache_creation_input_tokens: 500, ephemeral_1h_input_tokens: 500 }
    const rewrite = { ...warm, cache_read_input_tokens: 0, cache_creation_input_tokens: 400_000, ephemeral_1h_input_tokens: 400_000 }
    const both = { input_tokens: 20, output_tokens: 400, cache_read_input_tokens: 400_000, cache_creation_input_tokens: 400_500, ephemeral_1h_input_tokens: 400_500 }
    const w = world({ ctx: 400_000 })
    let isCold = false
    const clock = engine(on, w, index => { if (isCold) w.five = index === 0 ? 50 : 51 })
    await start($)
    for (let i = 0; i < warmTurns; i++) { w.five = 10 + i; await turn($, w, 'a' + i, 1, use(w.model, warm)) }
    await clock.advance(61 * MIN)
    isCold = true
    w.step = index => use(w.model, index === 0 ? rewrite : warm)
    await turn($, w, 'cold', 2, use(w.model, both))
    await quota($, 'why')
    expect(await band($)).toContain(warmTurns ? '~37% of 5H · average 7%' : 'cost not measured yet')
    expect(daySession(w).pct).toBe(warmTurns ? 5 : 1)
  })
}

test('after a pause the card shows no more than the 5-hour figure rose in all', async ($, on) => {
  const w = world({ ctx: 400_000 })
  const clock = engine(on, w)
  await start($)
  const warm = { input_tokens: 10, output_tokens: 200, cache_read_input_tokens: 400_000, cache_creation_input_tokens: 500, ephemeral_1h_input_tokens: 500 }
  for (let i = 0; i < 5; i++) { w.five = 10 + i; await turn($, w, 'a' + i, 1, use(w.model, warm)) }
  await clock.advance(61 * MIN)
  w.five = 16 // 14 before the pause
  await turn($, w, 'cold', 1, use(w.model, { ...warm, cache_read_input_tokens: 0, cache_creation_input_tokens: 400_000, ephemeral_1h_input_tokens: 400_000 }))
  await quota($, 'why')
  expect(await band($)).toContain('~2% of 5H')
})

test('a rise another session already counted is not counted again', async ($, on) => {
  const w = world()
  engine(on, w)
  await start($)
  await turn($, w, 'a')
  w.store.counted = { resetsAt: RESETS, spans: [[10, 30]] }
  w.five = 31
  await turn($, w, 'b')
  expect(daySession(w).pct).toBe(1)
  await quota($, 'why')
  expect(await band($)).toContain('cost not measured yet')
})

for (const steps of [1, 2]) {
  test(`a session returning after a pause (${steps} step) takes nothing from the turn another one is running`, async ($, on) => {
    // The other session's turn runs from 10% to 43%; this one's from 40% to 42%.
    const w = world({ five: 10 })
    const clock = engine(on, w, index => { if (index === 1) w.five = 42 })
    await start($)
    await clock.advance(10 * MIN)
    w.five = 40
    await turn($, w, 'b', steps)
    const other = credit(10, 43, RESETS, (w.store.counted ?? null) as Counted | null)
    expect(daySession(w).pct).toBe(steps === 1 ? 0 : 2)
    expect(daySession(w).pct + other.points).toBe(33)
  })
}

test('a turn the day leaves out takes no points', async ($, on) => {
  const w = world({ five: 10 })
  engine(on, w)
  await start($)
  await $.session.measure({ ...usageOf(w), changed: ['rateLimits'] } as any)
  for await (const _ of $.turn.step({ turnId: 'a', index: 0, model: w.model, messageCount: 1 } as any)) { /* drain */ }
  w.five = 30
  await $.turn.complete({ turnId: 'a', reason: 'aborted', answer: '', text: '', durationMs: 1 } as any)
  expect(daySession(w)).toBe(undefined)
  expect(credit(10, 31, RESETS, (w.store.counted ?? null) as Counted | null).points).toBe(21)
})

test('overlapping turns share a rise: every point once, whoever ends first', () => {
  const total = (turns: Array<[number, number]>): number => {
    let counted: Counted | null = null
    let sum = 0
    for (const [base, after] of turns) {
      const c = credit(base, after, RESETS, counted)
      counted = c.counted
      sum += c.points
    }
    return sum
  }
  expect(total([[40, 42], [20, 25], [10, 43], [12, 41], [43, 45]])).toBe(35)
  expect(total([[10, 43], [40, 42], [41, 50]])).toBe(40)
  expect(credit(5, 8, 'next window', { resetsAt: RESETS, spans: [[0, 90]] })).toEqual({ points: 3, counted: { resetsAt: 'next window', spans: [[5, 8]] } })
})

const STAT: TurnStat = { steps: 1, output: 200, subagents: 0, spent: 10_000, tokens: 1, model: OPUS, pct: 0, at: 0 }
const LIGHT = [STAT, STAT, STAT]
const facts = (o: Partial<TipFacts> = {}): TipFacts => ({ ctxPct: 10, ctxTokens: 100_000, window: 1_000_000, model: OPUS, agentsRunning: 0, cache: cacheInfo({ at: T0, ttlMs: 60 * MIN }, T0 + MIN), recent: LIGHT, contextThreshold: 70, ...o })
const cold = cacheInfo({ at: T0, ttlMs: 60 * MIN }, T0 + 61 * MIN)

test('once a rate is known, a share far above it is shown as the estimate', () => {
  const rate = { pct: 10, weighted: 100_000, turns: 5 }
  expect(whyOf(facts(), rate, { ...STAT, pct: 31 }).lastTurnPct).toBe(1)
  expect(whyOf(facts(), rate, { ...STAT, pct: 2 }).lastTurnPct).toBe(2)
})

test('Fable and Mythos are strong models; an unknown model gets no advice', () => {
  const NONE = { pct: 0, weighted: 0, turns: 0 }
  for (const [model, name, times] of [['claude-fable-5-2', 'Fable 5.2', 4], ['claude-mythos-5-1', 'Mythos 5.1', 5]] as const) {
    const why = whyOf(facts({ model }), NONE, null)
    expect(prettyModel(model)).toBe(name)
    expect(why.canSwitch).toBe(true)
    expect(whyRows(TABLES.en, why)[1]?.note).toContain(`About ${times}x Sonnet`)
  }
  expect(whyRows(TABLES.en, whyOf(facts({ model: 'some-other-model' }), NONE, null))[1]?.note).toBe('')
  expect(whyRows(TABLES.en, whyOf(facts({ model: 'claude-sonnet-5-6' }), NONE, null))[1]?.note).toBe(TABLES.en.modelNoteCheap)
})

test('the lighter-model tip waits while switching would drop a warm cache', () => {
  const kinds = (o: Partial<TipFacts>): string[] => activeTips(facts(o)).map(t => t.kind)
  expect(isLightWork(LIGHT)).toBe(true)
  expect(kinds({ ctxTokens: 395_000 })).toEqual([])
  expect(kinds({ ctxTokens: 15_000 })).toEqual(['model'])
  expect(kinds({ ctxTokens: 40_000, cache: cold })).toEqual(['model'])
  expect(kinds({ ctxTokens: 15_000, model: 'claude-fable-5-2' })).toEqual(['model'])
})

test('prices follow the model version and the life of a cache write', () => {
  expect(['claude-opus-5-6', 'claude-opus-5', 'claude-opus-4-1', 'claude-haiku-5-5', 'claude-haiku-4-5', 'claude-sonnet-4-6'].map(tierWeight)).toEqual([2, 2.5, 7.5, 0.05, 0.5, 1])
  // Engine price of this request on Opus 5.6: $0.1184, at $2 per million Sonnet input tokens.
  expect(Math.round(weighted({ input_tokens: 0, output_tokens: 20, cache_read_input_tokens: 390_000, cache_creation_input_tokens: 5000, ephemeral_1h_input_tokens: 5000, model: OPUS }))).toBe(59_200)
  const rate = { pct: 10, weighted: 1_000_000, turns: 5 }
  const recent = [{ ...STAT, output: 500 }]
  const ratio = (estimateTurn(rate, 300_000, recent, cold, OPUS)?.mid ?? 0) / (estimateTurn(rate, 300_000, recent, { ...cold, state: 'warm' }, OPUS)?.mid ?? 1)
  expect(Math.round(ratio)).toBe(34)
})

test('after a switch to Sonnet the tip goes away before the next message', async ($, on) => {
  const w = world()
  const clock = engine(on, w)
  await start($)
  for (const id of ['a', 'b', 'c']) await turn($, w, id)
  expect(await band($)).toContain('light work on Opus 5.6')
  w.model = 'claude-sonnet-5-6'
  await clock.advance(MIN)
  expect(await band($)).not.toContain('light work')
})

test('filling the switch command puts the tip away', async ($, on) => {
  const w = world()
  engine(on, w)
  await start($)
  for (const id of ['a', 'b', 'c']) await turn($, w, id)
  const props = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 24, bodyColumns: 120, scroll: { offset: 0, bodyRows: 24 }, view: {} }
  const ui = await $.ui.mount({ plugin: 'quota-coach', component: 'AbovePrompt', props, surface: 'terminal' } as any)
  await ui.press({ key: 'tip-action' } as any)
  await ui.unmount()
  const text = await band($)
  expect(text).toContain('press Enter to switch')
  expect(text).not.toContain('light work')
})

test('subagents of one turn are not carried into the next', async ($, on) => {
  const w = world()
  engine(on, w)
  await start($)
  for await (const _ of $.turn.step({ turnId: 'a', index: 0, model: w.model, messageCount: 1 } as any)) { /* drain */ }
  for await (const _ of $.turn.step({ turnId: 'x', index: 0, model: w.model, messageCount: 1, agentId: 'ag1' } as any)) { /* drain */ }
  await $.turn.complete({ turnId: 'a', reason: 'answer', answer: 'ok', text: 'ok', durationMs: 1, usage: use(w.model) } as any)
  await turn($, w, 'b')
  await quota($, 'why')
  expect(await band($)).not.toContain('ran in the last turn')
})

test('the engine says whether the cache is warm, also after an interrupted turn', async ($, on) => {
  const w = world({ ctx: 300_000 })
  const clock = engine(on, w)
  await start($)
  await turn($, w, 'a')
  await clock.advance(61 * MIN)
  expect(await band($)).toContain('cache is cold (idle 61 min)')
  w.cache = { isWarm: true, expiresAt: clock.now() + 60 * MIN, ttl: '1h', recacheTokens: 280_000 }
  await turn($, w, 'b', 1, null)
  expect(await band($)).not.toContain('cache is cold')
  await clock.advance(61 * MIN)
  expect(await band($)).toContain('~280k tokens')
})

test('nothing says "your plan shows none" before a turn has finished', async ($, on) => {
  const w = world({ ctx: undefined, five: undefined })
  engine(on, w)
  await start($)
  await quota($, 'why')
  expect(await band($)).not.toContain(TABLES.en.whyUnknown)
  await turn($, w, 'a')
  expect(await band($)).toContain(TABLES.en.whyUnknown)
})

test('where nothing draws, the command prints the card', async ($, on) => {
  engine(on, world({ surfaces: [] }))
  await start($)
  expect(await quota($, 'why')).toContain('15k / 1M tokens (2%)')
  expect(await band($)).not.toContain(TABLES.en.whyTitle)
})

const reply = (id: string, tokens: number, mtime = 0, extra: object = {}): string =>
  JSON.stringify({ type: 'assistant', timestamp: new Date(T0).toISOString(), note: `#${mtime}`, message: { id, model: OPUS, usage: { input_tokens: tokens } }, ...extra })

test('the report counts subagents at any depth and each reply once', async ($, on) => {
  const root = '/home/me/.claude/projects'
  const w = world({
    transcript: root + '/demo/s9.jsonl', env: { HOME: '/elsewhere' },
    files: {
      [root + '/demo/s1.jsonl']: reply('m1', 1000),
      [root + '/demo/fork.jsonl']: reply('m1', 1000, 5) + '\n' + reply('m2', 500, 5),
      [root + '/demo/s1/subagents/agent-a.jsonl']: reply('m3', 2000, 0, { isSidechain: true }),
      [root + '/demo/s1/subagents/workflows/w1/agent-b.jsonl']: reply('m4', 4000, 0, { isSidechain: true }),
    },
  })
  engine(on, w)
  await start($)
  const text = await quota($, 'report')
  expect(text).toContain('2 sessions · 7.5k tokens')
})

for (const says of [{ requestSessionId: 's1' }, { forkedFrom: { sessionId: 's1' } }, {}]) {
  test(`a session continued after it was branched counts the shared reply once (${Object.keys(says)[0] ?? 'no mark'})`, async ($, on) => {
    const root = '/home/me/.claude/projects'
    const title = JSON.stringify({ type: 'custom-title', customTitle: 'Original' })
    const w = world({
      transcript: root + '/demo/s1.jsonl',
      store: { 'day:2026-12-22:s1': { ...emptyDay(), sessions: { s1: { title: '', pct: 0, tokens: 1_010_000, models: {} } } } },
      files: {
        [root + '/demo/fork.jsonl']: reply('m1', 1_000_000, 0, says) + '\n' + reply('m2', 10_000),
        [root + '/demo/s1.jsonl']: [reply('m1', 1_000_000, 5), title, reply('m3', 10_000, 5)].join('\n'),
      },
    })
    engine(on, w)
    await start($)
    const text = await quota($, 'report')
    expect(text).toContain('2 sessions · 1M tokens')
    expect(text).toMatch(Object.keys(says).length ? /Original .* 1M/ : /Original .* 10k/)
  })
}

test('a subagent that finishes between turns counts for the day, not for the next turn', async ($, on) => {
  const w = world()
  engine(on, w)
  await start($)
  await turn($, w, 'a')
  const one = daySession(w).tokens
  await $.turn.complete({ turnId: 'x', agentId: 'ag1', reason: 'answer', answer: 'ok', text: 'ok', durationMs: 1, usage: use(w.model, { input_tokens: 5_000_010 }) } as any)
  await turn($, w, 'b')
  expect(daySession(w).tokens).toBe(2 * one + 5_000_000 + one)
  await quota($, 'why')
  expect(await band($)).toContain('1 step · 15k tokens')
})

const day = (...turns: Array<[id: string, pct: number, window: string]>) =>
  turns.reduce((d, [id, pct, resetsAt]) => addToDay(d, { id, title: id, tier: 'opus', pct, tokens: 9000, at: T0, resetsAt }, 0), emptyDay())
const printed = (d: ReturnType<typeof day>, uses: Parameters<typeof buildReport>[1] = []): string =>
  reportLines(TABLES.en, buildReport(d, uses, 0, () => 'Opus'), '2026-12-22').map(lineText).join('\n')

test('report: bars per unit, a sum over windows, sessions left out, empty parts', () => {
  const mixed = printed(day(['A', 40, 'w1'], ['B', 5, 'w1']), [{ id: 'C', title: 'C', entries: [{ reply: '', at: T0, tier: 'opus', model: OPUS, tokens: 1_200_000, weighted: 1 }] }])
  expect(mixed).toMatch(/A .*▬{10} {2}40%/)
  expect(mixed).toMatch(/C .*▬{10} {2}1.2M/)
  expect(printed(day(['A', 70, 'w1'], ['A', 55, 'w2'], ['A', 40, 'w3']))).toContain('165% of a 5-hour window in total, across 3 windows')
  expect(printed(day(...Array.from({ length: 10 }, (_, i): [string, number, string] => ['s' + i, 1, 'w1'])))).toContain('+2 more')
  const unmeasured = printed(day(['A', 0, 'w1']))
  expect(unmeasured).toContain(TABLES.en.reportTokensOnly)
  expect(unmeasured).not.toContain('BY MODEL')
  expect(unmeasured).toMatch(/A .*▬{10} {2}9k/)
  expect(unmeasured).not.toContain('<1%')
})

test('report: a model or hour without a measured share shows tokens, and nothing is called the top on points alone', () => {
  const use = (tier: 'opus' | 'sonnet', hour: number, tokens: number) => ({ reply: '', at: T0 + (hour - 5) * 60 * MIN, tier, model: tier, tokens, weighted: tokens })
  const uses = [{ id: 'A', title: 'A', entries: [use('opus', 5, 10_000_000)] }, { id: 'B', title: 'B', entries: [use('sonnet', 9, 90_000_000)] }]
  const text = reportLines(TABLES.en, buildReport(day(['A', 2, 'w1']), uses, 0, tier => tier), '2026-12-22').map(lineText).join('\n')
  expect(text).toMatch(/opus .*▬{10} {2}2%/)
  expect(text).toMatch(/sonnet .*▬{10} {2}90M/)
  expect(text).toMatch(/9h .*▬{10} {2}90M/)
  expect(text).not.toContain('<1%')
  expect(text).toContain('9h is the busiest hour (90M).')
  expect(text).toContain("Sonnet is 90% of today's use.")
  const measured = printed(day(['A', 6, 'w1'], ['B', 2, 'w1']))
  expect(measured).toContain('5h is the busiest hour (8%).')
  expect(measured).toContain("Opus is 100% of today's use.")
})

test('report: points are compared only where every row of the list has them', () => {
  const use = (tier: 'opus' | 'sonnet', hour: number, tokens: number) => ({ reply: '', at: T0 + (hour - 5) * 60 * MIN, tier, model: tier, tokens, weighted: tokens })
  const uses = [{ id: 'A', title: 'A', entries: [use('opus', 5, 10_000_000), use('sonnet', 9, 30_000_000)] }]
  const text = reportLines(TABLES.en, buildReport(day(['A', 2, 'w1']), uses, 0, tier => tier), '2026-12-22').map(lineText).join('\n')
  expect(text).toContain('9h is the busiest hour (30M).')
  expect(text).toContain("Sonnet is 75% of today's use.")
})

test('day records go after 14 days, however few there are', () => {
  expect(expiredKeys(['day:2025-06-01:b', 'day:2026-12-07:c', 'day:2026-12-08:d', 'day:2026-12-22:e', 'counted', 'highWater'], '2026-12-22')).toEqual(['day:2025-06-01:b', 'day:2026-12-07:c', 'highWater'])
})

test('the transcripts folder comes from the session, else from the profile Claude Code uses', () => {
  expect(projectsDirOf('C:\\Users\\me\\.claude\\projects\\demo\\s1.jsonl')).toBe('C:\\Users\\me\\.claude\\projects')
  expect(projectsDirOf('/home/me/.claude/projects/demo/s1.jsonl')).toBe('/home/me/.claude/projects')
  expect(projectsDirOf('')).toBe('')
  expect(projectsDirFrom(undefined, 'D:/shell', 'C:/Users/me')).toBe('C:/Users/me/.claude/projects')
  expect(projectsDirFrom('/cfg', '/home/me', undefined)).toBe('/cfg/projects')
})

test('big counts and language settings', () => {
  expect([999_999, 5_661_200_000].map(fmtTokens)).toEqual(['1M', '5.7B'])
  expect(['vi-VN', 'Việt', 'Vietnamese', 'vi', 'en', 'visual', ''].map(languageFromSetting)).toEqual(['vi', 'vi', 'vi', 'vi', 'en', 'en', 'en'])
})
