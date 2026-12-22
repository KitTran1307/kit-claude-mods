import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// The engine and the desktop app's session tools, as far as the dot needs them.
function rig(on: On, opts: { agents?: { status: string }[]; failures?: number; declines?: boolean; tools?: string[] | 'unknown' } = {}) {
  const app = { title: 'My session', reads: 0, tools: opts.tools ?? ['mcp__ccd_session_mgmt__get_session'], failures: opts.failures ?? 0 }
  const clock = mock.clock(on, { now: 1000 })
  const says = (text: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text }], isError } })
  on('mcp.call', (_, e) => {
    if (e.tool === 'get_session') {
      app.reads++
      if (app.failures-- > 0) throw new Error('not connected yet')
      return says(JSON.stringify({ title: app.title }))
    }
    if (opts.declines) return says('declined', true)
    app.title = String((e.args as { title?: string }).title)
    return says('ok')
  })
  on('tool.list', () => {
    if (app.tools === 'unknown') throw new Error('no such call')
    return { value: app.tools.map(name => ({ name, description: '', mcp: true })) as never }
  })
  on('agent.list', () => ({ value: (opts.agents ?? []) as never }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('classic.Stop', () => ({}))
  return { app, clock }
}
type Test = Parameters<TestBody>[0]
const start = ($: Test, turnId = 't') => $.turn.start({ text: 'go', turnId } as never)
const end = ($: Test, answer: string, reason = 'answer', turnId = 't') =>
  $.turn.complete({ turnId, answer, reason, durationMs: 1, isAborted: reason === 'aborted' } as never)
// Claude stops with this work still running, then the turn completes.
const stop = ($: Test, tasks: [id: string, type: string][], turnId = 't', answer = 'Running.') =>
  $.classic
    .Stop({ stop_hook_active: false, background_tasks: tasks.map(([id, type]) => ({ id, type, status: 'running', description: '' })) })
    .then(() => end($, answer, 'answer', turnId))
const wake = ($: Test, text: string, turnId: string) => $.turn.start({ text, turnId } as never)
const notice = (id: string) => `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>`
const event = (id: string, text: string) =>
  `<task-notification>\n<task-id>${id}</task-id>\n<summary>Monitor event: "x"</summary>\n<event>${text}</event>\n</task-notification>`

test('blue while working, check when done', async ($, on) => {
  const { app } = rig(on)
  await start($)
  expect(app.title).toBe('🔵 My session')
  await end($, 'All good.')
  expect(app.title).toBe('✅ My session')
})

for (const [answer, dot] of [
  ['Shall I push it?', '🟠'],
  ['Done.\n\n**Shall I push it?**', '🟠'],
  ['要继续吗？', '🟠'],
  ['هل أكمل؟', '🟠'],
  ['Shall I open https://example.com/a?', '🟠'],
  ['Is it live? Yes. Preview: https://example.com/?page=2 . Everything is deployed.', '✅'],
  ['Deployed: https://example.com/?page=2', '✅'],
  ['Does it work? Yes.\nAll tests pass.', '✅'],
  ['Added:\n```\nready?\n```', '✅'],
] as const) {
  test(`a reply ending "${answer.slice(-24)}" shows ${dot}`, async ($, on) => {
    const { app } = rig(on)
    await start($)
    await end($, answer)
    expect(app.title).toBe(`${dot} My session`)
  })
}

for (const type of ['shell', 'monitor', 'workflow']) {
  test(`a ${type} left running shows the hourglass until it ends`, async ($, on) => {
    const { app } = rig(on)
    await start($)
    await stop($, [['b1', type]])
    expect(app.title).toBe('⏳ My session')
    await wake($, notice('b1'), 't2')
    await stop($, [], 't2', 'Passed.')
    expect(app.title).toBe('✅ My session')
  })
}

test('a monitor keeps the hourglass through its events, and loses it when it expires', async ($, on) => {
  const { app } = rig(on)
  await start($)
  await stop($, [['m1', 'monitor']])
  await wake($, event('m1', 'e1'), 't2')
  await stop($, [['m1', 'monitor']], 't2', 'Still watching.')
  expect(app.title).toBe('⏳ My session')
  await wake($, event('m1', '[Monitor expired after 10m with 1 event delivered.]'), 't3')
  await stop($, [], 't3', 'It expired.')
  expect(app.title).toBe('✅ My session')
})

test('a turn the person interrupts keeps the hourglass only for what still runs', async ($, on) => {
  const { app } = rig(on)
  await start($)
  await stop($, [['b1', 'shell'], ['m1', 'monitor']])
  await start($, 't2')
  await end($, '', 'aborted', 't2')
  expect(app.title).toBe('⏳ My session')
  await wake($, event('m1', 'e1'), 't3')
  await end($, '', 'aborted', 't3')
  expect(app.title).toBe('⏳ My session')
  await wake($, notice('m1'), 't4')
  await $.prompt.submit({ text: notice('b1'), origin: { kind: 'task-notification' }, turnId: 't4', wait: false } as never)
  await end($, '', 'aborted', 't4')
  expect(app.title).toBe('✅ My session')
})

test('an idle agent does not count', async ($, on) => {
  const { app } = rig(on, { agents: [{ status: 'idle' }] })
  await start($)
  await stop($, [['a1', 'teammate']])
  expect(app.title).toBe('✅ My session')
})

test('a command that never ends drops the hourglass after two hours, for good', async ($, on) => {
  const { app, clock } = rig(on)
  await start($)
  await stop($, [['b1', 'shell']])
  await clock.advance(119 * 60_000)
  expect(app.title).toBe('⏳ My session')
  await clock.advance(2 * 60_000)
  expect(app.title).toBe('✅ My session')
  await start($, 't2')
  await stop($, [['b1', 'shell']], 't2')
  expect(app.title).toBe('✅ My session')
})

test('a permission prompt shows orange, then blue again', async ($, on) => {
  const { app } = rig(on)
  await start($)
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  expect(app.title).toBe('🟠 My session')
  await $.session.state({ status: 'busy' })
  expect(app.title).toBe('🔵 My session')
})

test('a background agent asking after the turn gives the hourglass back', async ($, on) => {
  const { app } = rig(on, { agents: [{ status: 'running' }] })
  await start($)
  await end($, 'An agent is on it.')
  expect(app.title).toBe('⏳ My session')
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  expect(app.title).toBe('🟠 My session')
  await $.session.state({ status: 'busy' })
  expect(app.title).toBe('⏳ My session')
})

test('a turn that ends on an error needs you', async ($, on) => {
  const { app } = rig(on)
  await start($)
  await end($, '', 'error')
  expect(app.title).toBe('🟠 My session')
})

test('one failed title call does not turn the dot off', async ($, on) => {
  const { app } = rig(on, { failures: 1 })
  await start($)
  await end($, 'ok.')
  expect(app.title).toBe('✅ My session')
})

test('outside the desktop app its tool is never called; it is once the app is connected', async ($, on) => {
  const { app } = rig(on, { tools: ['Bash', 'mcp__other__get_session'] })
  await start($)
  await end($, 'ok.')
  expect(app.reads).toBe(0)
  app.tools = ['mcp__ccd_session_mgmt__get_session']
  await start($, 't2')
  expect(app.title).toBe('🔵 My session')
})

test('a Claude Code that cannot list its tools still gets the dot', async ($, on) => {
  const { app } = rig(on, { tools: 'unknown' })
  await start($)
  expect(app.title).toBe('🔵 My session')
})

test('a declined rename is not tried again', async ($, on) => {
  const { app } = rig(on, { declines: true })
  await start($)
  await end($, 'ok.')
  await start($, 't2')
  expect(app.reads).toBe(1)
  expect(app.title).toBe('My session')
})
