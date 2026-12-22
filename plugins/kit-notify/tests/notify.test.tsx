// Core tests: one ring per ask, a queue that is always sent when it may be, and messages that say what happened.
import { expect, mock, test } from 'claude-code/testing'

import { askText, isNeedsYou, parseQueueArgs } from '../hooks/core'
import { TABLES } from '../hooks/i18n'

const T0 = new Date(2026, 10, 25, 13, 40).getTime()
const MIN = 60_000
const BAND = {
  plugin: 'kit-notify', component: 'AbovePrompt', surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 40, bodyColumns: 120, scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** Stands for the engine: a prompt box, a clock, and a record of what the plugin did. */
function engine($: any, on: any, hasNotify = true) {
  const w = { clock: mock.clock(on, { now: T0 }), draft: '', notes: [] as string[], sounds: 0, toasts: [] as string[], sent: [] as string[], turn: 0, onFill: async () => {} }
  on('ui.render', ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('ui.log', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.state', (_: unknown, e: any) => ({ status: e.status }))
  on('session.cwd', () => ({ value: '/work/shop' }))
  on('session.info', () => ({ value: { platform: 'macos' } as never }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/plug' } }))
  on('settings.read', () => ({ value: {} }))
  on('env.get', () => ({ value: undefined }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }))
  for (const name of ['classic.Notification', 'classic.PermissionRequest', 'classic.PostToolUse'] as const) on(name, () => ({}) as never)
  on('ui.notify', (_: unknown, e: any) => { if (!hasNotify) return { deny: 'unknown' } as never; w.notes.push(String(e.text)); return { value: { isSent: true, channel: 'kitty' } } })
  on('ui.toast', (_: unknown, e: any) => { w.toasts.push(String(e.text)); return { value: undefined } })
  on('audio.play', () => { w.sounds += 1; return { value: undefined } })
  on('prompt.read', () => ({ value: { text: w.draft, cursor: 0 } }))
  on('prompt.edit', (_: unknown, e: any) => { w.draft = e.inputText; return { text: w.draft, cursor: 0 } as never })
  on('prompt.fill', async (_: unknown, e: any) => { await w.onFill(); w.draft = String(e.text); return { isFilled: true } })
  on('prompt.change', (_: unknown, e: any) => ({ text: e.text }) as never)
  on('prompt.submit', async (_: unknown, e: any) => { w.sent.push(e.text); await begin($, w); return { text: e.text } })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: any) => ({ text: String(e.answer) }))
  return w
}
type World = ReturnType<typeof engine>

const start = ($: any) => $.session.start({ cwd: '/work/shop', surface: 'terminal', isInteractive: true })
const begin = ($: any, w: World) => $.turn.start({ text: 'go', turnId: `t${++w.turn}` } as never)
const end = ($: any, w: World, over = {}) => $.turn.complete({ answer: 'Done.', durationMs: 1_000, isAborted: false, turnId: `t${w.turn}`, reason: 'answer', ...over } as never)
const type = ($: any, text: string) => $.prompt.edit({ origin: { kind: 'composer' }, text: '', cursor: 0, start: 0, end: 0, inputText: text } as never)
const change = ($: any, text: string) => $.prompt.change({ text, cursor: 0, origin: { kind: 'plugin', name: 'other' } } as never)
const queue = async ($: any, args: string): Promise<string> => String((await $.command.run({ command: 'queue', args } as never) as any)?.text)
const state = ($: any, status: string, waitingFor?: string) => $.session.state({ status, ...(waitingFor ? { waitingFor } : {}) } as never)
const ask = ($: any, tool = 'Bash', tool_input: unknown = {}) => $.classic.PermissionRequest({ tool_name: tool, tool_input, permission_mode: 'default' } as never)
const remind = ($: any, message = 'Claude needs your permission to use Bash', notification_type = 'permission_prompt') =>
  $.classic.Notification({ message, notification_type } as never)
const ran = ($: any, tool: string) => $.classic.PostToolUse({ tool_name: tool, tool_input: {}, tool_response: {} } as never)
const band = async ($: any): Promise<string[]> => {
  const ui = await $.ui.mount(BAND)
  const texts = (await ui.findAll({ type: 'Text' })).map((t: any) => String(t.text ?? ''))
  await ui.unmount()
  return texts
}
const count = async ($: any, words: string) => (await band($)).filter(t => t.includes(words)).length

test('an ask left open rings once, however late its reminders come; the next ask rings again', async ($, on) => {
  const w = engine($, on)
  await start($)
  await begin($, w)
  await w.clock.set(T0 + 5 * MIN)
  await state($, 'waiting', 'permission prompt')
  await ask($)
  await w.clock.advance(6_001)
  await remind($)
  await w.clock.advance(MIN)
  await remind($)
  expect([w.notes.length, w.sounds]).toEqual([1, 1])
  await w.clock.advance(15 * MIN)
  await type($, 'x')
  expect(await count($, '1 question waiting')).toBe(1)
  await state($, 'busy')
  await w.clock.advance(MIN)
  await state($, 'waiting', 'permission prompt')
  await ask($, 'Write')
  expect(w.notes).toEqual(['Claude is asking permission to use Bash.', 'Claude is asking permission to use Write.'])
})

test('a reminder rings when nothing announced the ask (a sandbox prompt, a form, a browser request)', async ($, on) => {
  const w = engine($, on)
  await start($)
  await w.clock.set(T0 + 5 * MIN)
  await remind($, 'Sign in to the shop', 'elicitation_url_dialog')
  expect(w.notes).toEqual(['Sign in to the shop'])
  expect(['permission_prompt', 'elicitation_dialog', 'idle_prompt', 'elicitation_complete'].map(isNeedsYou)).toEqual([true, true, false, false])
})

test('a request from an MCP server rings although a permission prompt is open, once', async ($, on) => {
  const w = engine($, on)
  await start($)
  await w.clock.set(T0 + 5 * MIN)
  await state($, 'waiting', 'permission prompt')
  await ask($)
  await w.clock.advance(MIN)
  await remind($, 'Shop: which card?', 'elicitation_dialog')
  await w.clock.advance(MIN)
  await remind($, 'Shop: which card?', 'elicitation_dialog')
  await remind($)
  expect(w.notes).toEqual(['Claude is asking permission to use Bash.', 'Shop: which card?'])
})

test('an ask that came while the person was typing rings at its reminder, once', async ($, on) => {
  const w = engine($, on)
  await start($)
  await w.clock.set(T0 + 5 * MIN)
  await type($, 'x')
  await w.clock.advance(1_000)
  await ask($)
  expect(w.notes).toEqual([])
  for (let i = 0; i < 2; i++) {
    await w.clock.advance(6_000)
    await remind($)
  }
  expect(w.notes).toEqual(['Claude is asking permission to use Bash.'])
})

test('a version that cannot notify shows the line in the app', async ($, on) => {
  const w = engine($, on, false)
  await start($)
  await w.clock.set(T0 + 5 * MIN)
  await ask($)
  expect(w.toasts).toEqual(['Claude needs you · shop: Claude is asking permission to use Bash.'])
})

test('a background agent\'s ask that is refused lets the queue go on', async ($, on) => {
  const w = engine($, on)
  await start($)
  await begin($, w)
  await state($, 'waiting', 'permission prompt')
  await ask($, 'Write')
  await end($, w) // the main turn ends; the agent's ask is still open
  await queue($, 'add run the tests')
  await w.clock.advance(MIN)
  expect(w.sent).toEqual([])
  await state($, 'busy') // refused: nothing but the state says so
  await w.clock.advance(5_000)
  expect(w.sent).toEqual(['run the tests'])
})

test('no tool finishing closes an ask that Claude Code says is open', async ($, on) => {
  const w = engine($, on)
  await start($)
  await state($, 'waiting', 'permission prompt')
  await ask($, 'Bash')
  await queue($, 'add next')
  for (const tool of ['Read', 'Bash']) await ran($, tool)
  await w.clock.advance(MIN)
  expect(w.sent).toEqual([])
  await state($, 'busy')
  await w.clock.advance(5_000)
  expect(w.sent).toEqual(['next'])
})

test('on a version without the session state the tool that asked closes the ask', async ($, on) => {
  const w = engine($, on)
  await start($)
  await ask($, 'Bash')
  await ran($, 'Read')
  await queue($, 'add next')
  await w.clock.advance(MIN)
  expect(w.sent).toEqual([])
  await ran($, 'Bash')
  await w.clock.advance(5_000)
  expect(w.sent).toEqual(['next'])
})

test('"Queue what I typed" takes its offer back and sends the prompt', async ($, on) => {
  const w = engine($, on)
  await start($)
  await begin($, w)
  await type($, 'deploy it')
  expect(await count($, 'Queue what you typed')).toBe(1)
  // The turn ends while the box is being emptied.
  w.onFill = async () => { await end($, w); await w.clock.advance(1_000) }
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'add-typed' })
  await ui.unmount()
  await w.clock.advance(5_000)
  expect(w.sent).toEqual(['deploy it'])
  expect(await count($, 'Queue what you typed')).toBe(0)
})

test('text another plugin puts in the box is a draft, and emptying it is not', async ($, on) => {
  const w = engine($, on)
  await start($)
  await begin($, w)
  await change($, 'drafted')
  expect(await count($, 'Queue what you typed')).toBe(1)
  await change($, '')
  expect(await count($, 'Queue what you typed')).toBe(0)
})

test('the paused queue says why', async ($, on) => {
  const w = engine($, on)
  await start($)
  for (const [reason, words] of [['aborted', 'You stopped Claude,'], ['error', 'Claude hit an error,'], ['refusal', 'Claude declined that request,']] as const) {
    await begin($, w)
    await queue($, 'add job')
    await end($, w, { reason, isAborted: reason === 'aborted' })
    expect(w.toasts.at(-1)).toBe(`${words} so the queue is paused. /queue resume sends the rest.`)
    await queue($, 'clear')
    await queue($, 'resume')
  }
  expect(w.sent).toEqual([])
})

test('the notification says what Claude asks', () => {
  const { en, vi } = TABLES
  expect(askText(en, 'AskUserQuestion', { questions: [{ question: 'Which **branch**?\nMain or next', header: 'Branch' }] })).toBe('Which branch?')
  for (const input of [undefined, null, {}, { questions: [] }, { questions: 'x' }, { questions: [{}] }]) expect(askText(en, 'AskUserQuestion', input)).toBe(en.needsBody)
  expect(askText(en, 'ExitPlanMode', {})).toBe('Claude has a plan ready for you to approve.')
  expect(askText(en, 'mcp__plugin_kit-todos_kit-todos__propose_todo', {})).toBe('Claude is asking permission to use propose_todo (kit-todos).')
  expect(askText(en, 'mcp__my_server__send_mail', {})).toBe('Claude is asking permission to use send_mail (my_server).')
  expect(askText(vi, 'Bash', { command: 'ls' })).toBe('Claude xin phép dùng Bash.')
  expect(askText(en, undefined, undefined)).toBe(en.needsBody)
})

test('details off: a question says nothing about the work', { options: { notifyDetails: false } }, async ($, on) => {
  const w = engine($, on)
  await start($)
  await w.clock.set(T0 + 5 * MIN)
  await ask($, 'AskUserQuestion', { questions: [{ question: 'Merge with Acme?' }] })
  expect(w.notes).toEqual(['Claude is waiting for your answer.'])
})

test('/queue: remove and clear are always about the queue; add takes any text', async ($, on) => {
  const w = engine($, on)
  await start($)
  await begin($, w)
  for (const text of ['one', 'two', 'three', 'four']) await queue($, text)
  expect(await queue($, 'remove #1')).toBe('Removed number 1: one')
  expect(await queue($, 'delete 2.')).toBe('Removed number 2: three')
  expect(await queue($, 'rm #9')).toContain('There is no number 9 in the queue')
  for (const args of ['remove all', 'remove 1 2', 'del the last one', 'remove second', 'remove 2 please', 'remove the third one', 'remove tất cả', 'clear all', 'clear everything now', 'remove the old tests']) {
    const answer = await queue($, args)
    expect([args, answer]).toEqual([args, expect.stringContaining(`To queue that text as a prompt: /queue add ${args}`)])
    expect(answer).toContain('Usage: /queue add')
  }
  expect(await queue($, 'list')).toContain('2. four')
  expect(await queue($, 'list')).not.toContain('3.')
  expect(await queue($, 'add remove the old tests')).toBe('Queued as number 3: "remove the old tests".')
  expect(parseQueueArgs('rm')).toEqual({ verb: 'remove', rest: '' })
  expect(parseQueueArgs('pause the nightly build')).toEqual({ verb: 'add', rest: 'pause the nightly build' })
})
