import type { EngineInterface, Register, SessionState } from 'claude-code'

export type Status = 'run' | 'wait' | 'ask' | 'done'
const DOT: Record<Status, string> = { run: '🔵', wait: '⏳', ask: '🟠', done: '✅' }
const SERVER = 'ccd_session_mgmt' // the desktop app's own server: no other surface has it
// A background command that never ends (a dev server) stops counting after this long.
export const STALE_MS = 2 * 60 * 60 * 1000
// Subagent states that will still wake the session.
const LIVE = new Set(['pending', 'running', 'waiting'])
// Agents are read from $.agent.list(), which knows an idle one.
const AGENTS = new Set(['subagent', 'teammate'])

// Strip a dot this mod put there earlier, so a title carries at most one.
export function withDot(title: string, status: Status): string {
  const bare = title.replace(/^(🔵|⏳|🟠|✅)\s*/u, '')
  return `${DOT[status]} ${bare}`
}

// A reply whose last line ends with a question mark waits on the person; code blocks and links do not count.
export function endsOnQuestion(text: string): boolean {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, '')
    .replace(/https?:\/\/\S*?(?=[?？؟]?[)\]"'*_~>.,]*(\s|$))/g, '')
  const last = plain.split('\n').map(l => l.trim()).filter(Boolean).at(-1) ?? ''
  return /[?？؟][\s"'”’»)\]}*_`~>）」』】]*$/.test(last)
}

// What the session shows by itself, and whether a question or permission prompt covers it.
let base: Status = 'done'
let isWaiting = false
let last: Status | undefined
let isDeclined = false
let queue = Promise.resolve()

let asked = false
let mainTurn: string | undefined
// Background work Claude Code listed as running when Claude last stopped, agents aside.
const running = new Map<string, { since: number; isCommand: boolean }>()
let staleTimer: { cancel: () => void } | undefined

const wanted = (): Status => (isWaiting ? 'ask' : base)

// Asked first: a call to a missing tool leaves a failure in the log every turn.
async function inDesktopApp($: EngineInterface): Promise<boolean> {
  try {
    return (await $.tool.list()).some(tool => tool.name === `mcp__${SERVER}__get_session`)
  } catch {
    return true // a Claude Code that cannot list its tools: the call itself tells
  }
}

async function put($: EngineInterface): Promise<void> {
  const status = wanted()
  if (isDeclined || status === last) return
  if (!(await inDesktopApp($))) return // or not reachable yet: the next change asks again
  try {
    const got = await $.mcp.call(SERVER, 'get_session', { session_id: 'self' })
    const text = got.content.map(c => (c.type === 'text' ? c.text : '')).join('')
    const title = (JSON.parse(text) as { title?: string }).title
    if (got.isError || !title) return
    const next = withDot(title, status)
    if (next !== title) {
      const set = await $.mcp.call(SERVER, 'set_session_title', { session_id: 'self', title: next })
      // Declined (a title the person set, outside bypass mode): stop asking for this session.
      if (set.isError) {
        isDeclined = true
        return
      }
    }
    last = status
  } catch {
    // Not reachable yet: the next change tries again.
  }
}

// One title change at a time, so a slow one never lands after a newer one.
function show($: EngineInterface): Promise<void> {
  queue = queue.then(() => put($))
  return queue
}

async function liveAgents($: EngineInterface): Promise<number> {
  try {
    return (await $.agent.list()).filter(a => LIVE.has(a.status)).length
  } catch {
    return 0
  }
}

// A turn cut off by the person ends with no new list, so what a notification reports as ended goes here.
function forgetEnded(text: string): void {
  if (text.includes('<status>')) for (const id of running.keys()) if (text.includes(`<task-id>${id}<`)) running.delete(id)
}

// The hourglass while something still runs, else the check; looks again when the oldest command goes stale.
async function rest($: EngineInterface): Promise<Status> {
  const now = await $.clock.now()
  const counted = [...running.values()].filter(task => !task.isCommand || now - task.since < STALE_MS)
  const commands = counted.filter(task => task.isCommand)
  staleTimer?.cancel()
  staleTimer = undefined
  if (commands.length > 0) {
    staleTimer = $.clock.after(Math.min(...commands.map(task => task.since)) + STALE_MS - now, async () => {
      if (mainTurn !== undefined || base !== 'wait') return
      const resting = await rest($)
      if (mainTurn !== undefined) return
      base = resting
      await show($)
    })
  }
  return counted.length + (await liveAgents($)) > 0 ? 'wait' : 'done'
}

export const register: Register = on => {
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) {
      asked = false
      isWaiting = false
      mainTurn = e.turnId
      base = 'run'
      forgetEnded(e.text)
      await show($)
    }
    return next(e)
  })

  // A command that ends while Claude still works is reported here, with no turn of its own.
  on('prompt.submit', ($, e, next) => {
    if (e.origin?.kind === 'task-notification') forgetEnded(e.text)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (e.agentId) return next(e)
    const tool = String(e.tool)
    if (tool === 'AskUserQuestion') {
      isWaiting = true
      await show($)
      try {
        return await next(e)
      } finally {
        isWaiting = false
        await show($)
      }
    }
    if (tool === 'mcp__ccd_turn__wrap_up' && typeof (e as { ask?: unknown }).ask === 'string') asked = true
    return next(e)
  })

  // Raised before the main turn completes, with everything that still runs in this session.
  on('classic.Stop', async ($, e, next) => {
    const now = await $.clock.now()
    const listed = (e.background_tasks ?? []).filter(task => !AGENTS.has(task.type))
    const since = new Map([...running].map(([id, task]) => [id, task.since]))
    running.clear()
    for (const { id, type } of listed) running.set(id, { since: since.get(id) ?? now, isCommand: type === 'shell' })
    return next(e)
  })

  // By glob: an older Claude Code does not know session.state, and naming it there would refuse the whole module.
  on('session.*', async ($, e, next) => {
    if ((next.event as string) === 'session.state') {
      const { status, waitingFor } = e as SessionState
      isWaiting = status === 'waiting' && (waitingFor === 'permission prompt' || waitingFor === 'input needed')
      if (last !== undefined) await show($)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    if (e.turnId === mainTurn) {
      const resting = await rest($)
      if (e.turnId !== mainTurn) return out
      const needsYou = e.reason === 'error' || e.reason === 'refusal' || asked || endsOnQuestion(out.text)
      mainTurn = undefined
      isWaiting = false
      base = needsYou ? 'ask' : resting
      await show($)
    }
    return out
  })
}
