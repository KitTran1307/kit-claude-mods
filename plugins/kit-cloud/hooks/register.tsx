// kit-cloud: which Claude Code cloud sessions are working, above the prompt.
// cloud-pilot (the kit-cloud-pilot plugin: Node + the gh CLI) is the only part that talks to GitHub, for every session
// of every account on this machine; this module reads the hub's state.json, starts the hub through its CLI and draws. Collapsed band = one
// summary line (click to expand); expanded = one line per session with its link.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { CloudRow } from '../types'
import { STRINGS, changeText, languageFromSetting, languageOption } from './i18n'
import type { LanguageOption, Strings } from './i18n'
import { GROUP_COLOR, MAX_TEXT, pipeline, pipelineRows, allDeployed, allDone, deployCheckable, deployKey, deployResult, withDeploy, wakeWorthy, accountName, checkLine, cleanText, flagValue, olderThan, pilotLacks, prNumber, parseQuestions, rowIdAt, safeUrl, agoText, asideNote, bandPlan, changes, fit, fitDetail, fromHub, ghSlug, githubNote, groupDot, headerFit, headline, inScope, markOf, rowLayout, wrappedRows, parseCommand, queueFileName, queueHasEvents, shortTitle, snapshot, staleNote, table, waiterNote, wakeBatch, watchLost } from './status'
import type { BandLine, Check, HubRow, PilotQuestion, Scope, ScopeMode, Snapshot } from './status'

const rows = atom({ plugin: 'kit-cloud', key: 'rows' } as const, [] as CloudRow[], { shape: 'rows-1' })
const expanded = atom({ plugin: 'kit-cloud', key: 'expanded' } as const, false)
const updatedAt = atom({ plugin: 'kit-cloud', key: 'updatedAt' } as const, 0)
const lastError = atom({ plugin: 'kit-cloud', key: 'error' } as const, '')
const stale = atom({ plugin: 'kit-cloud', key: 'stale' } as const, '')
const noWaiter = atom({ plugin: 'kit-cloud', key: 'noWaiter' } as const, '')
const ghProblem = atom({ plugin: 'kit-cloud', key: 'ghProblem' } as const, '')

const REFRESH_MS = 30_000 // a file read: cheap

type Settings = {
  scope: ScopeMode
  autoWatch: boolean
  showBand: boolean
  /** With no session to list, keep one quiet line so the band never seems gone. */
  showEmpty: boolean
  notifications: boolean
  notifyInSession: boolean
  wakeSession: boolean
  deleteMergedBranches: boolean
  language: LanguageOption
  /** A command that says whether a merged session's work is deployed (see deployResult); '' checks nothing. */
  deployCheck: string
}

export function settingsFrom(options: PluginOptions | undefined): Settings {
  const o = options ?? {}
  const scope = o.scope === 'repo' || o.scope === 'all' || o.scope === 'account+repo' ? o.scope : 'session'
  const flag = (v: unknown, dflt: boolean) => (typeof v === 'boolean' ? v : dflt)
  return {
    scope,
    autoWatch: flag(o.autoWatch, true),
    showBand: flag(o.showBand, true),
    showEmpty: flag(o.showEmpty, true),
    notifications: flag(o.notifications, true),
    notifyInSession: flag(o.notifyInSession, true),
    wakeSession: flag(o.wakeSession, true),
    deleteMergedBranches: flag(o.deleteMergedBranches, false),
    language: languageOption(o.language),
    deployCheck: typeof o.deployCheck === 'string' ? o.deployCheck.trim().slice(0, 500) : '',
  }
}

let settings = settingsFrom(undefined)
let scope: Scope | null = null
let slug = ''
let statePath = ''
/** The words in the chosen language: English until session.start has read the setting. */
let t: Strings = STRINGS.en
/** How each in-scope session looked at the last refresh; null until the first one, which only seeds it. */
let previous: Map<string, Snapshot> | null = null

/** The `language` option, or Claude Code's own `language` setting when it is auto; any failure is English. */
async function pickLanguage($: EngineInterface): Promise<Strings> {
  if (settings.language !== 'auto') return STRINGS[settings.language]
  try {
    return STRINGS[languageFromSetting(await $.settings.read({ key: 'language' }))]
  } catch {
    return STRINGS.en
  }
}

const clean = (v: string | undefined) => (v ?? '').trim()
const trimSlash = (p: string) => p.replace(/[\\/]+$/, '')

/** cloud-pilot's data folder: CLOUD_PILOT_DIR, the older KIT_HUB_DIR, else ~/.claude/cloud-pilot (its own rule). */
async function hubDir($: EngineInterface): Promise<string> {
  const dir = clean(await $.env.get('CLOUD_PILOT_DIR')) || clean(await $.env.get('KIT_HUB_DIR'))
  if (dir) return trimSlash(dir)
  // Node's os.homedir(): USERPROFILE on Windows (where HOME may be a Git Bash path), HOME elsewhere.
  const home = clean(await $.env.get('USERPROFILE')) || clean(await $.env.get('HOME'))
  return `${trimSlash(home)}/.claude/cloud-pilot`
}

/** The cloud-pilot CLI, from the install.json the kit-cloud-pilot plugin writes when it loads; '' when not installed. */
async function pilotCli($: EngineInterface): Promise<string> {
  try {
    const file = `${await hubDir($)}/install.json`
    if (!(await $.fs.exists(file))) return ''
    const cli = (JSON.parse(String(await $.fs.read(file))) as { cli?: unknown }).cli
    // install.json outlives an uninstall or a removed folder: the file itself says whether cloud-pilot is there.
    return typeof cli === 'string' && /cloud-pilot\.mjs$/.test(cli) && (await $.fs.exists(cli)) ? cli : ''
  } catch {
    return ''
  }
}

/** The kit-cloud-pilot version from install.json, '' when it does not say. Before 1.18.0 its `version` was a fixed
 * 1.0.0, so the version folder of `root` wins when it names one. */
async function pilotVersion($: EngineInterface): Promise<string> {
  try {
    const j = JSON.parse(String(await $.fs.read(`${await hubDir($)}/install.json`))) as { version?: unknown; root?: unknown }
    const fromRoot = /[\\/](\d+\.\d+\.\d+)[\\/]*$/.exec(String(j.root ?? ''))?.[1]
    if (fromRoot) return fromRoot
    const v = j.version
    return typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v.trim()) ? v.trim().slice(0, 30) : ''
  } catch {
    return ''
  }
}

async function git($: EngineInterface, cwd: string, args: string[]): Promise<string> {
  try {
    const r = await $.process.run(['git', '-C', cwd, ...args], { timeoutMs: 5000 })
    return r.exitCode === 0 ? r.stdout.trim() : ''
  } catch {
    return '' // no git on this machine
  }
}

async function findScope($: EngineInterface, cwd: string): Promise<Scope> {
  const repoRoot = (await git($, cwd, ['rev-parse', '--show-toplevel'])) || cwd
  slug = ghSlug(await git($, cwd, ['remote', 'get-url', 'origin']))
  return {
    account: accountName(clean(await $.env.get('CLAUDE_CONFIG_DIR'))),
    repoRoot,
    slug,
    repo: trimSlash(repoRoot).split(/[\\/]/).pop() ?? '',
  }
}

/** Reads the repo again before a command about it: /cd or a worktree move may have changed the session's folder. */
async function rescope($: EngineInterface): Promise<void> {
  const before = slug
  const place = () => scope?.slug || scope?.repoRoot
  const from = place()
  let folder = startCwd
  try { folder = (await $.session.root()) || folder } catch { /* an older Claude Code: the start folder */ }
  scope = await findScope($, folder)
  if (slug !== before) lastQuestions = null
  // Another repo's sessions are another list: the next refresh seeds it, or the ones left behind would count as finished.
  if (place() !== from && (settings.scope === 'repo' || settings.scope === 'account+repo')) {
    previous = null
    wasAllDone = null
  }
}

/** Whole-command limits: cloud-pilot's own (30 s per account it tries to send from, a slow gh, a sign-in being renewed) end before these. */
const SEND_MS = 300_000
const DOCTOR_MS = 6 * 60_000

/**
 * Runs the cloud-pilot CLI as this session (or `sid`); resolves its one JSON line, or { ok:false, message } when it
 * cannot run; `timedOut` when it was cut off, so what it was doing may be done.
 */
async function hub($: EngineInterface, args: string[], { timeoutMs = 30_000, sid = '' } = {}): Promise<Record<string, unknown>> {
  const cli = await pilotCli($)
  if (!cli) return { ok: false, missing: true, message: t.installPilot }
  // CLOUD_PILOT_DIR always: cloud-pilot and this module then agree on the folder whatever HOME says.
  const env: Record<string, string> = { CLAUDE_CODE_SESSION_ID: sid || (await $.session.id()), CLOUD_PILOT_DIR: await hubDir($) }
  if (!settings.notifications) env.CLOUD_PILOT_NOTIFY = '0'
  if (settings.deleteMergedBranches) env.CLOUD_PILOT_DELETE_MERGED = '1'
  try {
    const r = await $.process.run(['node', cli, ...args], {
      cwd: scope?.repoRoot, env, timeoutMs,
    })
    const line = r.stdout.trim().split(/\r?\n/).pop() ?? ''
    try {
      return JSON.parse(line) as Record<string, unknown>
    } catch {
      return { ok: false, message: (r.stderr || r.stdout).trim().slice(0, 300) || `exit ${r.exitCode}` }
    }
  } catch (err) {
    const message = String((err as Error)?.message ?? err)
    return /still running after|timed? ?out/i.test(message) ? { ok: false, timedOut: true, message: t.pilotSlow } : { ok: false, message: t.nodeFailed(message) }
  }
}

/** `live`: anything the hub must keep polling, this session's or not. */
type HubFile = { rows: HubRow[]; watches: HubRow[]; live: boolean; polledMs?: number; waiting?: string[]; queued?: Record<string, number>; errors?: Record<string, unknown>; accounts?: Record<string, unknown> }

async function readHub($: EngineInterface): Promise<HubFile> {
  if (!statePath) statePath = `${await hubDir($)}/state.json`
  if (!(await $.fs.exists(statePath))) return { rows: [], watches: [], live: false }
  const parsed = JSON.parse(String(await $.fs.read(statePath))) as { rows?: unknown; hub?: { polledMs?: number }; waiting?: unknown; queued?: unknown; errors?: unknown; accounts?: unknown }
  const list = (Array.isArray(parsed?.rows) ? (parsed.rows as HubRow[]) : []).filter(r => r && typeof r === 'object' && typeof r.id === 'string')
  return {
    rows: list.filter(r => r.kind === 'branch'),
    watches: list.filter(r => r.kind === 'repo' && r.discover),
    live: list.some(r => r.active),
    polledMs: typeof parsed?.hub?.polledMs === 'number' ? parsed.hub.polledMs : undefined,
    waiting: Array.isArray(parsed?.waiting) ? parsed.waiting.filter((x): x is string => typeof x === 'string') : undefined,
    queued: parsed?.queued && typeof parsed.queued === 'object' ? (parsed.queued as Record<string, number>) : undefined,
    errors: parsed?.errors && typeof parsed.errors === 'object' ? (parsed.errors as Record<string, unknown>) : undefined,
    accounts: parsed?.accounts && typeof parsed.accounts === 'object' ? (parsed.accounts as Record<string, unknown>) : undefined,
  }
}

/**
 * Reads the hub's state into the band. `timer`: the 30 s tick, the only caller that may hand events to Claude (a
 * prompt submitted from a command or the session's start would wait on the very turn that hook holds).
 */
async function refresh($: EngineInterface, timer = false): Promise<void> {
  try {
    const file = await readHub($)
    const nowMs = await $.clock.now()
    const sid = await $.session.id()
    // /clear and an in-app /resume go on under a new id, and no session.start fires for them.
    if (sid !== sessionId) { resetSession(); sessionId = sid }
    const mine = scope ? file.rows.filter(r => inScope(r, { ...scope!, sessionId: sid }, settings.scope)) : file.rows
    const list = withDeploy(mine.map(fromHub), deploys, t, Boolean(settings.deployCheck))
    // Before any further await: a timer refresh and a command's refresh must not both announce the same change.
    const happened = changes(previous, list)
    previous = snapshot(list)
    // Also before any await: a slower refresh holding an older list must not flip the all-done state back.
    const news = deployNews(list, nowMs)
    await update($, rows, () => list)
    const staleText = staleNote(file.polledMs, nowMs, mine.some(r => r.active), t)
    await update($, stale, () => staleText)
    waiterText = waiterNote(file.rows, sid, file.waiting, file.queued, t)
    await update($, noWaiter, waiterShown)
    // The first of this band's repos whose last poll failed, said plainly (sign in, install gh, offline...).
    const failing = [...new Set(mine.filter(r => r.active).map(r => r.repo))].map(repo => file.errors?.[repo]).find(Boolean)
    // A GitHub poll failing here first; else this account set aside by cloud-pilot (a session of it pushed nothing).
    await update($, ghProblem, () => githubNote(failing, t) || asideNote(file.accounts, scope?.account, t))
    if (settings.notifyInSession) {
      announce($, happened)
      for (const text of news) tell($, text)
    }
    if (settings.deployCheck) void checkDeploys($, list, nowMs)
    await update($, lastError, () => '')
    await update($, updatedAt, () => nowMs)
    if (!timer) return
    void keepWatch($, file.watches, nowMs)
    if (!(await personHere($))) return
    // Whatever the band lists: a dead hub also stops the repo's watch and other sessions' news.
    if (staleNote(file.polledMs, nowMs, file.live, t) && nowMs - revivedMs >= REVIVE_MS) {
      revivedMs = nowMs
      void hub($, ['wait-take'], { sid: NOBODY })
    }
    if (settings.wakeSession) {
      // Last and not awaited: a prompt handed over during a long tool call resolves only once that call has ended.
      void wake($, sid, Boolean(waiterText) && takeWorks === null, list, nowMs)
        .then(() => update($, noWaiter, waiterShown)).catch(() => undefined)
    }
  } catch (e) {
    // A half-written or unreadable file keeps the last good rows; /cloud shows the reason.
    await update($, lastError, () => (e as Error).message)
  }
}

/** The session the values below belong to. */
let sessionId = ''
let startCwd = ''
/** The last note about a missing wait. */
let waiterText = ''
/** With wakeSession this plugin is the waiter once cloud-pilot's take has answered: the note shows only when a take was
 * tried and take is missing (an old cloud-pilot) or keeps failing. */
const waiterShown = () => (settings.wakeSession && (takeWorks || !takeTried) ? '' : waiterText)
/** How often a stopped hub is started again: by `wait-take`, which every cloud-pilot starts its hub with (`take` does
 * not), asked as a session that has no queue, so it takes nobody's news. */
const REVIVE_MS = 10 * 60_000
const NOBODY = 'kit-cloud-start-hub'
let revivedMs = 0

/** Forgets what belongs to one session: the next refresh only seeds, so nothing old is announced or handed on. */
function resetSession(): void {
  previous = null
  wasAllDone = null
  takeWorks = null
  takeTried = false
  takeFails = 0
  takeAfterMs = 0
  ackOwed = ''
  holdTakes = null
  idleQueue = ''
  pending = []
  toldPending = false
  lastQuestions = null
  deploys.clear()
  pendingSince.clear()
  toldNotDeployed.clear()
}

/** The session whose wake is running; '' for none. */
let waking = ''
/** take --hold/--ack (kit-cloud-pilot 1.18.0): what was taken survives this session closing before Claude got it. */
const HOLD_PILOT = '1.18.0'
let holdTakes: boolean | null = null
/** Whether cloud-pilot's `take` answers here: null until asked, false for an old cloud-pilot without it. */
let takeWorks: boolean | null = null
let takeTried = false
/** Takes and acks failed in a row (a busy lock, a crash, a timeout), and when the next one may run. */
let takeFails = 0
let takeAfterMs = 0
/** The session whose delivered news cloud-pilot has not confirmed yet: until it does, a take would bring them back. */
let ackOwed = ''
const RETRY_MAX_MS = 15 * 60_000
/** When a cloud-pilot call that failed `fails` times in a row runs again: after 30 s, doubled up to 15 minutes. Half a
 * tick less, so a timer a little early does not skip a whole tick. */
const retryAt = (nowMs: number, fails: number) => nowMs + Math.min(REFRESH_MS * 2 ** (fails - 1), RETRY_MAX_MS) - REFRESH_MS / 2
/** The queue file as it stood when take last found nothing of this session's (only watch-found events): skip it. */
let idleQueue = ''
/** Events taken but not yet handed to Claude (a refused prompt, or more than one message holds). */
let pending: unknown[] = []
let toldPending = false
/** False for a session with no person at the prompt (claude -p, an SDK host): it is never woken. */
let interactive = true
/** CLAUDE_CODE_ENTRYPOINT at the session's start: `claude-desktop` in a session the desktop app hosts. */
let entrypoint = ''

/**
 * Whether this session is drawn somewhere. The desktop app and the IDE extensions run Claude Code as an SDK host:
 * `isInteractive` is false there, but a surface attaches. A `claude -p` has none, even with the app's environment inherited.
 */
async function drawn($: EngineInterface): Promise<boolean> {
  if (interactive) return true
  try {
    return (await $.session.surfaces()).length > 0
  } catch {
    return entrypoint === 'claude-desktop' // a Claude Code without surfaces()
  }
}

/** Whether a wake reaches someone: a desktop app session counts also while the app shows another one. */
const personHere = async ($: EngineInterface) => entrypoint === 'claude-desktop' || drawn($)

/** Tells cloud-pilot that the news it holds for `sid` were delivered; false when it did not confirm (asked again later). */
async function ack($: EngineInterface, sid: string, nowMs: number): Promise<boolean> {
  ackOwed = sid
  const r = await hub($, ['take', '--ack'], { sid })
  if (ackOwed !== sid) return false // another session took over meanwhile
  if (r.status === 'acked') { ackOwed = ''; takeFails = 0; return true }
  takeFails += 1
  takeAfterMs = retryAt(nowMs, takeFails)
  return false
}

/**
 * Hands Claude in this session the events cloud-pilot queued for it (sessions it started: a question, a PR, a merge,
 * a CI failure, silence, nothing pushed) as a prompt from this plugin, in the running turn or as its own. Without it Claude
 * hears of them only while a `cloud-pilot wait` runs, and that wait ends after each batch. The queue file is read
 * first, so an empty queue costs one small file read per refresh and no process. Events taken but not delivered are
 * kept and sent again on the next refresh. A /clear or /resume meanwhile leaves them, unacked, to their own session.
 */
async function wake($: EngineInterface, sid: string, probe: boolean, list: CloudRow[] = [], nowMs = 0): Promise<void> {
  if (!sid || waking === sid || takeWorks === false) return
  waking = sid
  const switched = async () => (await $.session.id()) !== sid
  try {
    if (!pending.length) {
      if (nowMs < takeAfterMs) return
      if (ackOwed === sid && !(await ack($, sid, nowMs))) return
      const file = `${await hubDir($)}/queue/${queueFileName(sid)}`
      const text = (await $.fs.exists(file)) ? String(await $.fs.read(file)) : ''
      if (holdTakes === null) holdTakes = !olderThan((await pilotVersion($)) || '0.0.0', HOLD_PILOT)
      // A held take this session never acked (it closed or reloaded first) is asked for again.
      const held = holdTakes && (await $.fs.exists(file.replace(/\.json$/, '.held.json')))
      if (!probe && !held && (!queueHasEvents(text) || text === idleQueue)) return
      const r = await hub($, holdTakes ? ['take', '--hold'] : ['take'], { sid })
      takeTried = true
      if (r.missing) return
      // Only a cloud-pilot without take turns the wake off; anything else unexpected is tried again.
      if (pilotLacks(r, 'take')) { takeWorks = false; return }
      if (r.status !== 'events' && r.status !== 'settling' && r.status !== 'empty') {
        takeFails += 1
        takeAfterMs = retryAt(nowMs, takeFails)
        $.ui.log(`kit-cloud: take failed (${cleanText(String(r.message ?? r.status ?? ''), 200)}); trying again`, { to: 'debug' })
        return
      }
      takeWorks = true
      takeFails = 0
      const fresh = r.status === 'events' && Array.isArray(r.events) ? await liveMergesDropped($, r.events, list, nowMs) : []
      if (await switched()) return
      if (r.status === 'empty') idleQueue = text
      if (r.status !== 'events') return
      pending = fresh
      toldPending = false
      if (!pending.length) {
        if (holdTakes) await ack($, sid, nowMs) // else the same merges come back every two minutes
        return
      }
    }
    const { rest, ...prompt } = wakeBatch(pending)
    const sent = await Promise.resolve($.prompt.submit(prompt)).catch((err: unknown) => ({ drop: String(err) })) as { drop?: string } | undefined
    if (await switched()) return
    if (sent && typeof sent.drop === 'string') {
      $.ui.log(`kit-cloud: cloud news not handed to Claude yet (${sent.drop}); trying again`, { to: 'debug' })
      if (!toldPending) {
        toldPending = true
        const kinds = [...new Set(pending.map(e => String((e as { kind?: unknown })?.kind ?? '?')))].join(', ')
        try { $.ui.toast(`☁ ${t.wakeFailed(kinds)}`) } catch { /* nowhere to show it */ }
      }
      return
    }
    pending = rest
    if (!pending.length && holdTakes) await ack($, sid, nowMs)
  } catch (err) {
    $.ui.log(`kit-cloud: wake failed: ${String(err)}`, { to: 'debug' })
  } finally {
    if (waking === sid) waking = ''
  }
}

/** A toast and a system notification for each change: the hub only notifies when no Claude session is open. */
function announce($: EngineInterface, happened: ReturnType<typeof changes>): void {
  for (const { row, kind } of happened) tell($, changeText(t, kind, row))
}

function tell($: EngineInterface, text: string): void {
  try {
    $.ui.toast(`☁ ${text}`)
    Promise.resolve($.ui.notify(text, { title: t.notifyTitle })).catch(() => undefined)
  } catch {
    // A surface with nowhere to show it: the band still tells.
  }
}

/** What the deployCheck command last said per merged session (deployKey), and when it was asked. */
const deploys = new Map<string, { state: ReturnType<typeof deployResult>['state']; note: string; checkedMs: number; tries?: number }>()
let checkingDeploys = false
/** Why the deployCheck command could not start the last time it was run; '' when it ran. */
let deployError = ''
/** Whether every session was finished at the last refresh; null until the first one, which only seeds it. */
let wasAllDone: boolean | null = null
/** When each merged session was first seen not deployed, and the ones already told about. */
const pendingSince = new Map<string, number>()
const toldNotDeployed = new Set<string>()

/** A pending or unknown deploy is asked again after this long, doubled for each same answer up to the cap; deployed or
 * nothing to deploy is final. */
const DEPLOY_RECHECK_MS = 2 * 60_000
const DEPLOY_RECHECK_MAX_MS = 30 * 60_000
export const recheckAfter = (tries = 1) => Math.min(DEPLOY_RECHECK_MS * 2 ** Math.max(0, tries - 1), DEPLOY_RECHECK_MAX_MS)
/** Merged and still not deployed this long: said once (a deploy normally follows a merge within minutes). */
export const DEPLOY_GRACE_MS = 15 * 60_000

/**
 * The news of this refresh about deploys: every session finished (said once, when the last one finishes or the last
 * merged one is deployed), and a merged session still not deployed DEPLOY_GRACE_MS after it was first seen so.
 */
function deployNews(list: CloudRow[], nowMs: number): string[] {
  const out: string[] = []
  // A merged session the deploy check has not answered for yet is neither finished nor waiting: no verdict this time,
  // so "all finished" is never said before the check says "not deployed".
  const undecided = Boolean(settings.deployCheck) && list.some(r => deployCheckable(r) && !deploys.has(deployKey(r)))
  const done = allDone(list)
  if (!undecided) {
    if (wasAllDone === false && done) out.push(t.allDoneNews(allDeployed(list)))
    wasAllDone = done
  }
  for (const r of list) {
    const key = deployKey(r)
    if (r.deploy !== 'pending') { pendingSince.delete(key); continue }
    const since = pendingSince.get(key) ?? nowMs
    pendingSince.set(key, since)
    if (nowMs - since >= DEPLOY_GRACE_MS && !toldNotDeployed.has(key)) {
      toldNotDeployed.add(key)
      out.push(changeText(t, 'not-deployed', r))
    }
  }
  return out
}

/**
 * The taken events without the merges already live: each `merged` event's row is checked now (the deploy check, at
 * most 5 rows) unless its answer is known, and a deployed or nothing-to-deploy merge is logged, not handed to Claude.
 */
async function liveMergesDropped($: EngineInterface, events: unknown[], list: CloudRow[], nowMs: number): Promise<unknown[]> {
  if (!settings.deployCheck) return events
  const ids = new Set(events.map(e => (e as { kind?: unknown; trackId?: unknown })?.kind === 'merged' ? (e as { trackId?: unknown }).trackId : undefined).filter((x): x is string => typeof x === 'string'))
  const rowOf = (id: string) => list.find(r => r.id === id && deployCheckable(r))
  // At once, not one after another: a slow check must not hold a question that came in the same batch for minutes.
  await Promise.all([...ids].slice(0, 5).map(async id => {
    const r = rowOf(id)
    const known = r ? deploys.get(deployKey(r)) : undefined
    if (r && (!known || known.state === 'pending' || known.state === 'unknown')) await deployNow($, r, nowMs)
  }))
  const kept = wakeWorthy(events, id => { const r = rowOf(id); return r ? deploys.get(deployKey(r))?.state : undefined })
  if (kept.length < events.length) {
    $.ui.log(`kit-cloud: ${events.length - kept.length} merge(s) already deployed: logged, nobody woken`, { to: 'debug' })
    // Claude is not woken, but the person still hears that the work is live (a cloud session may have merged and shipped
    // it on its own), one line per merge.
    if (settings.notifyInSession) {
      for (const e of events) {
        if (kept.includes(e)) continue
        const r = rowOf(String((e as { trackId?: unknown }).trackId ?? ''))
        if (r) tell($, changeText(t, 'live', r))
      }
    }
  }
  return kept
}

/** Runs the deployCheck command for one row and keeps its answer; true when the answer changed. */
async function deployNow($: EngineInterface, r: CloudRow, nowMs: number): Promise<boolean> {
  let res: ReturnType<typeof deployResult>
  try {
    // A worktree removed after its merge is no folder to start in, and the command would never run: it starts in the session's own.
    const cwd = r.repoRoot && await $.fs.exists(r.repoRoot) ? r.repoRoot : undefined
    const run = await $.process.run(deployArgv(settings.deployCheck, r), { cwd, timeoutMs: 60_000 })
    res = deployResult(run.exitCode, run.stdout)
    deployError = ''
  } catch (err) {
    deployError = cleanText(String((err as Error)?.message ?? err), 120)
    $.ui.log(`kit-cloud: deploy check did not run: ${String(err)}`, { to: 'debug' })
    res = { state: 'unknown', note: '' }
  }
  const prev = deploys.get(deployKey(r))
  const changed = prev?.state !== res.state
  deploys.set(deployKey(r), { ...res, checkedMs: nowMs, tries: changed ? 1 : (prev?.tries ?? 1) + 1 })
  return changed
}

/** The deployCheck command line for a row: a .js/.mjs/.cjs file runs with node; the row goes in as flags. */
export function deployArgv(command: string, r: CloudRow): string[] {
  const args = ['--repo', r.slug ?? '', '--pr', String(r.pr ?? 0), '--repo-root', r.repoRoot ?? '']
  return /\.[cm]?js$/i.test(command) ? ['node', command, ...args] : [command, ...args]
}

/**
 * Asks the deployCheck command about each merged session not known yet (at most 5 per refresh, one at a time), then
 * redraws when an answer changed. Never two runs at once; a failure to run is "unknown" and asked again later.
 */
async function checkDeploys($: EngineInterface, list: CloudRow[], nowMs: number): Promise<void> {
  if (checkingDeploys) return
  const due = list.filter(r => {
    if (!deployCheckable(r)) return false
    const k = deploys.get(deployKey(r))
    return !k || ((k.state === 'pending' || k.state === 'unknown') && nowMs - k.checkedMs >= recheckAfter(k.tries))
  }).slice(0, 5)
  if (!due.length) return
  checkingDeploys = true
  let changed = false
  try {
    for (const r of due) if (await deployNow($, r, nowMs)) changed = true
  } finally {
    checkingDeploys = false
  }
  if (changed) await refresh($)
}

function needRepo(): string {
  return slug ? '' : t.noOrigin
}

/** The questions listed by the last /cloud questions, in the order shown; null until one was run. */
let lastQuestions: PilotQuestion[] | null = null

function questionLines(q: PilotQuestion, n: number): string[] {
  const head = `${n}. ${t.questionPr(q.pr)}: ${q.text}${q.who ? ` (${q.who})` : ''}${q.edited ? ` (${t.questionEdited})` : ''}${q.id && q.sha ? '' : ` [${t.questionNoAnswer}]`}`
  return q.url ? [head, `   ${q.url}`] : [head]
}

/** Asks cloud-pilot for the open questions of each tracked PR of this repo; `text` is set when nothing more can be said. */
async function gatherQuestions($: EngineInterface): Promise<{ list: PilotQuestion[]; notes: string[]; text?: string }> {
  const none = { list: [] as PilotQuestion[], notes: [] as string[] }
  let file: HubFile
  try {
    file = await readHub($)
  } catch (err) {
    return { ...none, text: t.stateUnreadable((err as Error).message) }
  }
  const prs = [...new Set(file.rows.filter(r => String(r.repo).toLowerCase() === slug.toLowerCase()).map(prNumber).filter(n => n > 0))].slice(0, 10)
  if (!prs.length) return { ...none, text: t.questionsNoPrs }
  const list: PilotQuestion[] = []
  const notes: string[] = []
  for (const pr of prs) {
    const r = await hub($, ['questions', '--repo', slug, '--pr', String(pr)])
    if (r.missing) return { ...none, text: t.installPilot }
    if (pilotLacks(r, 'questions')) return { ...none, text: t.pilotTooOld('questions') }
    if (r.status !== 'ok') { notes.push(t.questionsFailed(pr, cleanText(String(r.message ?? r.error ?? t.unknownError), 120))); continue }
    list.push(...parseQuestions(r, pr))
  }
  return { list, notes }
}

/** What Claude Code version runs this: the engine's own answer, else `claude --version`; '' when neither says. */
async function claudeVersion($: EngineInterface): Promise<string> {
  try {
    const v = (await $.session.version())?.version
    if (typeof v === 'string' && /\d+\.\d+\.\d+/.test(v)) return v
  } catch { /* an engine without it: ask the CLI */ }
  try {
    const r = await $.process.run(['claude', '--version'], { timeoutMs: 5000 })
    return r.exitCode === 0 ? /\d+\.\d+\.\d+/.exec(r.stdout)?.[0] ?? '' : ''
  } catch {
    return ''
  }
}

/** The oldest Claude Code this plugin is meant for, and the first kit-cloud-pilot with nudge, questions and reply. */
export const MIN_CLAUDE = '2.1.292'
export const MIN_PILOT = '1.7.0'

/** One check per line of /cloud doctor. Reads files only (never their contents beyond JSON validity), changes nothing. */
async function doctorChecks($: EngineInterface): Promise<Check[]> {
  const d = t.doc
  const out: Check[] = []
  const version = (v: unknown) => (typeof v === 'string' && /^v?\d+(\.\d+)*$/.test(v.trim()) ? ` ${v.trim().replace(/^v/, '')}` : '')
  const cli = await pilotCli($)
  const pilotV = cli ? await pilotVersion($) : ''
  out.push(cli
    ? { level: 'PASS', name: 'kit-cloud-pilot', detail: d.pilot(pilotV) }
    : { level: 'FAIL', name: 'kit-cloud-pilot', detail: d.pilotMissing, fix: d.pilotFix })

  // The hub's own checks. Problems it lists keep their own words.
  const r = cli ? await hub($, ['doctor'], { timeoutMs: DOCTOR_MS }) : null
  const problems = r && r.ok !== true ? (Array.isArray(r.problems) ? (r.problems as unknown[]).map(String) : [String(r.message ?? t.doctorUnknown)]) : []
  const has = (re: RegExp) => problems.filter(p => re.test(p))
  const nodeBad = has(/node|spawn|ENOENT|did not run/i)
  const ghBad = has(/\bgh\b/i)
  const ghOut = ghBad.filter(p => /sign|auth|login|token/i.test(p))
  const ghGone = ghBad.filter(p => !ghOut.includes(p))
  const rest = problems.filter(p => !nodeBad.includes(p) && !ghBad.includes(p))
  if (!r) {
    for (const name of ['node', 'gh', 'gh login']) out.push({ level: 'WARN', name, detail: d.notChecked, fix: d.pilotFix })
  } else if (r.timedOut) {
    out.push({ level: 'WARN', name: 'cloud-pilot', detail: d.hubSlow(DOCTOR_MS / 60_000), fix: d.slowFix })
    for (const name of ['node', 'gh', 'gh login']) out.push({ level: 'WARN', name, detail: d.notChecked, fix: d.slowFix })
  } else if (r.ok === true) {
    out.push({ level: 'PASS', name: 'node', detail: d.node(version(r.node).trim() || '') .trim() })
    out.push({ level: 'PASS', name: 'gh', detail: d.ghFound(version(r.gh).trim()).trim() })
    out.push({ level: 'PASS', name: 'gh login', detail: d.ghIn })
  } else {
    out.push(nodeBad.length
      ? { level: 'WARN', name: 'node', detail: `${d.nodeMissing}: ${nodeBad.join('; ')}`, fix: d.nodeFix }
      : { level: 'PASS', name: 'node', detail: d.node('').trim() })
    if (nodeBad.length) {
      out.push({ level: 'WARN', name: 'gh', detail: d.notChecked, fix: d.nodeFix })
      out.push({ level: 'WARN', name: 'gh login', detail: d.notChecked, fix: d.nodeFix })
    } else {
      out.push(ghGone.length ? { level: 'WARN', name: 'gh', detail: `${d.ghMissing}: ${ghGone.join('; ')}`, fix: d.ghFix } : { level: 'PASS', name: 'gh', detail: d.ghFound('').trim() })
      out.push(ghOut.length ? { level: 'WARN', name: 'gh login', detail: `${d.ghOut}: ${ghOut.join('; ')}`, fix: d.ghOutFix } : ghGone.length ? { level: 'WARN', name: 'gh login', detail: d.notChecked, fix: d.ghFix } : { level: 'PASS', name: 'gh login', detail: d.ghIn })
    }
    for (const p of rest) out.push({ level: 'WARN', name: 'cloud-pilot', detail: d.hubOther(p), fix: d.hubOtherFix })
  }
  const dir = typeof r?.dir === 'string' && r.dir ? r.dir : await hubDir($)
  out.push({ level: 'PASS', name: 'data folder', detail: d.data(dir) })
  if (r?.ok === true) out.push({ level: 'PASS', name: 'hub', detail: r.running ? d.hubRunning : d.hubIdle })

  // Claude Code itself.
  const cv = await claudeVersion($)
  out.push(!cv
    ? { level: 'WARN', name: 'Claude Code', detail: d.claudeUnknown }
    : olderThan(cv, MIN_CLAUDE)
      ? { level: 'WARN', name: 'Claude Code', detail: d.claudeOld(cv, MIN_CLAUDE), fix: d.claudeFix }
      : { level: 'PASS', name: 'Claude Code', detail: d.claude(cv, MIN_CLAUDE) })

  // nudge, questions and reply need kit-cloud-pilot 1.7.0: nothing probes it without side effects, so the version says.
  if (cli) {
    out.push(pilotV && olderThan(pilotV, MIN_PILOT)
      ? { level: 'WARN', name: 'nudge', detail: d.nudgeOld(pilotV, MIN_PILOT), fix: d.nudgeFix }
      : { level: 'PASS', name: 'nudge', detail: pilotV ? d.nudgeOk(pilotV) : d.nudgeLater })
  }

  // The hub's state file must parse.
  try {
    const file = `${dir}/state.json`
    if (!(await $.fs.exists(file))) out.push({ level: 'PASS', name: 'hub files', detail: d.stateNone })
    else {
      JSON.parse(String(await $.fs.read(file)))
      out.push({ level: 'PASS', name: 'hub files', detail: d.stateOk })
    }
  } catch {
    out.push({ level: 'FAIL', name: 'hub files', detail: d.stateBad, fix: d.stateFix })
  }

  // Settings that change what shows.
  out.push(settings.showBand
    ? { level: 'PASS', name: 'band', detail: d.bandOn(settings.scope) }
    : { level: 'WARN', name: 'band', detail: d.bandOff(settings.scope), fix: d.bandFix })
  out.push(settings.notifications
    ? { level: 'PASS', name: 'notifications', detail: d.notifyOn }
    : { level: 'WARN', name: 'notifications', detail: d.notifyOff, fix: d.notifyFix })
  if (settings.deployCheck) {
    // A bare command name is looked up on PATH when it runs: only a path is checked here.
    const check = settings.deployCheck
    const found = await $.fs.exists(check)
    const problem = found ? '' : /\s/.test(check) ? d.deployArgs(check) : /[\\/]/.test(check) ? d.deployMissing(check) : ''
    const detail = problem || (deployError ? d.deployFailed(check, deployError) : '')
    out.push(detail
      ? { level: 'WARN', name: 'deploy check', detail, fix: d.deployFix }
      : { level: 'PASS', name: 'deploy check', detail: d.deployOn(check) })
  }
  return out
}

async function runCommand($: EngineInterface, args: string): Promise<string> {
  const cmd = parseCommand(args, t)
  const nowEpoch = Math.floor((await $.clock.now()) / 1000)
  const warn = (s: string) => (s ? `\n⚠ ${s}.` : '')
  const failed = (r: Record<string, unknown>) => r.missing || r.timedOut ? String(r.message) : t.pilotFailed(cleanText(String(r.message ?? t.unknownError), 200))
  if (['watch', 'unwatch', 'track', 'questions', 'reply'].includes(cmd.verb)) await rescope($)
  switch (cmd.verb) {
    case 'help':
      return (cmd.error ? `${cmd.error}\n\n` : '') + t.usage
    case 'doctor':
      return (await doctorChecks($)).map(checkLine).join('\n')
    case 'nudge': {
      let id = cmd.target
      if (/^\d{1,3}$/.test(id)) {
        await refresh($)
        id = rowIdAt(await read($, rows), Number(id))
        if (!id) return t.rowNotFound(Number(cmd.target))
      }
      // The text is one argv element after --text, never through a shell.
      const r = await hub($, ['nudge', '--id', id, ...(cmd.text ? ['--text', flagValue(cmd.text.slice(0, MAX_TEXT))] : [])], { timeoutMs: SEND_MS })
      if (r.missing) return t.installPilot
      if (r.timedOut) return t.nudgeSlow
      if (typeof r.sent === 'boolean') {
        if (r.sent) {
          const url = safeUrl(r.session_url)
          // Name what was nudged, so a wrong pick is visible at once.
          const hit = (await read($, rows)).find(x => x.id === id)
          const title = cleanText(hit ? shortTitle(hit.title, hit.repo) : '?', 60)
          return url ? t.nudgeSent(url, title, id) : t.nudgeSentNoUrl(title, id)
        }
        return t.nudgeNotSent(cleanText(String(r.reason ?? '').replace(/_+/g, ' '), 200) || t.unknownError)
      }
      return pilotLacks(r, 'nudge') ? t.pilotTooOld('nudge') : failed(r)
    }
    case 'questions': {
      if (needRepo()) return needRepo()
      const g = await gatherQuestions($)
      if (g.text) return g.text
      lastQuestions = g.list
      if (g.list.length === 0) return g.notes.join('\n') || t.questionsNone(slug)
      return [t.questionsHead(g.list.length, slug), t.untrustedNote, ...g.list.flatMap((q, i) => questionLines(q, i + 1)), ...g.notes].join('\n')
    }
    case 'reply': {
      if (needRepo()) return needRepo()
      if (lastQuestions === null) return t.replyRunQuestions
      const q = lastQuestions[cmd.n - 1]
      if (!q) return t.replyNoQuestion(cmd.n, lastQuestions.length)
      if (!q.id || !q.sha) return t.replyNotAnswerable(cmd.n)
      const r = await hub($, ['answer', '--repo', slug, '--pr', String(q.pr), '--id', q.id, '--question-sha256', q.sha, '--answer', flagValue(cmd.text)], { timeoutMs: SEND_MS })
      if (r.missing) return t.installPilot
      if (r.timedOut) { lastQuestions = null; return t.replySlow }
      if (pilotLacks(r, 'answer')) return t.pilotTooOld('reply')
      if (r.status === 'error' || r.status === 'usage') return t.replyFailed(cleanText(String(r.message ?? t.unknownError), 200))
      if (r.status !== 'posted') return t.replyUnknown
      lastQuestions = null // answered: the next list is read again
      return t.replySent(cmd.n, q.pr, cleanText(q.text, 80), t.untrustedNote)
    }
    case 'watch': case 'unwatch': {
      if (needRepo()) return needRepo()
      const r = await hub($, [cmd.verb, '--repo', slug])
      if (r.ok !== true) return failed(r)
      unwatched = cmd.verb === 'unwatch'
      return cmd.verb === 'watch' ? t.watching(slug) : t.unwatched(slug, Number(r.stopped ?? 0))
    }
    case 'track': {
      if (needRepo()) return needRepo()
      const r = await hub($, ['track', '--repo', slug, ...(cmd.branch ? ['--branch', cmd.branch] : []), ...(cmd.url ? ['--url', cmd.url] : [])])
      if (r.ok !== true) return failed(r)
      await refresh($)
      return t.tracking(cmd.branch || cmd.url, slug, String(r.id)) + (cmd.branch ? '' : t.trackNoBranch)
    }
    case 'untrack': {
      const r = await hub($, ['untrack', '--id', cmd.id])
      if (r.ok !== true) return r.message ? failed(r) : t.untrackMissing(cmd.id)
      await refresh($)
      return t.untracked(cmd.id)
    }
    case 'list': {
      if (cmd.all) {
        try {
          const file = await readHub($)
          return table(file.rows.map(fromHub), nowEpoch, t.everyAccount, t) + warn(staleNote(file.polledMs, nowEpoch * 1000, file.rows.some(r => r.active), t))
        } catch (err) {
          return t.stateUnreadable((err as Error).message)
        }
      }
      await refresh($)
      const where = scope ? (settings.scope === 'session' ? t.thisSession : settings.scope === 'repo' ? scope.repo : settings.scope === 'all' ? t.everyAccount : `${scope.account} · ${scope.repo}`) : ''
      const err = await read($, lastError)
      return table(await read($, rows), nowEpoch, where, t) + '\n' + t.listFooter
        + warn(await read($, stale)) + warn(await read($, noWaiter)) + warn(await read($, ghProblem)) + (err ? `\n(${t.stateUnreadable(err)})` : '')
    }
  }
}

/** Whether this session got the repo's watch, its failed tries in a row, when it may ask again, and whether the person stopped it here. */
let watched = false
let watchFails = 0
let watchAfterMs = 0
let unwatched = false
const WATCH_AGAIN_MS = 10 * 60_000

/**
 * autoWatch: watches the repo once this session is drawn somewhere (never for a `claude -p`, whose end would leave the
 * watch to nobody), tries again until cloud-pilot has taken it, and asks anew when its owner has gone: another session
 * took the watch over and closed, or it was parked.
 */
async function keepWatch($: EngineInterface, watches: HubRow[], nowMs: number): Promise<void> {
  try {
    if (!settings.autoWatch || !slug || unwatched || nowMs < watchAfterMs) return
    if (watched && !watchLost(watches, slug, scope?.account ?? '')) return
    if (!(await drawn($))) return
    watchAfterMs = nowMs + WATCH_AGAIN_MS // no second try while this one runs
    const r = await hub($, ['watch', '--repo', slug])
    watched = r.ok === true
    watchFails = watched || r.missing ? 0 : watchFails + 1
    // Missing: kit-cloud-pilot may load after this plugin on the first session after an install. Looking costs no process.
    if (!watched) watchAfterMs = r.missing ? 0 : retryAt(nowMs, watchFails)
  } catch (err) {
    $.ui.log(`kit-cloud: watch not started: ${String(err)}`, { to: 'debug' })
  }
}

export const register: Register = (on, options) => {
  settings = settingsFrom(options)

  on('session.start', async ($, e, next) => {
    try {
      resetSession() // a reload never replays old events
      sessionId = ''
      watched = false
      watchFails = 0
      watchAfterMs = 0
      unwatched = false
      startCwd = e.cwd
      interactive = (e as { isInteractive?: boolean }).isInteractive !== false
      entrypoint = clean(await $.env.get('CLAUDE_CODE_ENTRYPOINT'))
      t = await pickLanguage($)
      await $.command.register({ name: 'cloud', description: t.commandDescription, argumentHint: '[all | track <url> [branch] | untrack <id> | nudge <n|id> [text] | questions | reply <n> <text> | watch | unwatch | doctor | help]' })
      scope = await findScope($, e.cwd)
      await refresh($)
      $.clock.every(REFRESH_MS, () => { refresh($, true).catch(() => undefined) })
      // Watching asks GitHub through gh; a missing node or gh only means no watch (see /cloud doctor). Not awaited:
      // a slow node or disk never holds the session's start.
      void keepWatch($, [], await $.clock.now())
    } catch (err) {
      await update($, lastError, () => (err as Error).message)
    }
    return next(e)
  })

  on('command.run', { command: 'cloud' }, async ($, e) => ({ text: await runCommand($, String(e.args ?? '')) }))

  // The band above the prompt is one site shared by every plugin: draw this plugin's part, then the parts of the
  // plugins beneath it (next), stacked, so several bands show together. A part that passes hands the site on.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    let passed = false
    const pass = (x: typeof e) => { passed = true; return next(x) }
    const { tree: mine, used } = await ownBand($, e, pass)
    if (passed) return mine
    const { Box } = $.ui.resolve(e)
    // The plugins beneath get the rows this part leaves, so the stacked band fits without scrolling.
    const left = (n: unknown) => Math.max(1, (Number(n) || 20) - used)
    const scroll = e.props.scroll ? { ...e.props.scroll, bodyRows: left(e.props.scroll.bodyRows) } : e.props.scroll
    const rest = await next({ ...e, props: { ...e.props, maxRows: left(e.props.maxRows), scroll } })
    return <Box flexDirection="column">{mine}{rest}</Box>
  })
}

/** The band's own name for where its sessions are: the repo, unless it shows every repo. */
function scopeLabel(list: CloudRow[]): string {
  const repos = new Set(list.map(r => r.repo))
  return repos.size === 1 ? [...repos][0]! : ''
}

/** Sessions the folded band lists as four steps under its header. */
const PIPE_ROWS = 4

/**
 * The rows this plugin's part may take. maxRows is the terminal's height on the main screen, but the slot is capped
 * at half the terminal (the prompt's rows included) and a taller tree scrolls to its END: the header and the most
 * urgent session scroll out of view while finished ones stay. So: the window's own rows (scroll.bodyRows) when smaller,
 * less one row kept for the plugins stacked beneath.
 */
export function bandBudget(props: { maxRows?: unknown; scroll?: { bodyRows?: unknown } }): number {
  const max = Number(props.maxRows) || 20
  const body = Number(props.scroll?.bodyRows) || max
  return Math.max(1, Math.min(max, body) - 1)
}

/**
 * The folded band's session lines: a legend over the steps, then one line per session, most urgent first:
 * "#72 Personal box   ✓ → ✓ → ◐ to merge → ○   local Claude's turn". What does not fit becomes "n more".
 * Nothing when the band has no room (it keeps its header).
 */
function foldedPipelines(Text: any, Box: any, e: any, list: CloudRow[], cols: number, noteRows: number): { lines: any[]; used: number } {
  // Under the header and its note: the most urgent sessions first, then the legend, then "n more" (the header
  // already counts every group, so a session left out is never lost).
  const room = bandBudget(e.props) - 1 - noteRows
  if (room < 1 || cols < 40) return { lines: [], used: 0 }
  const n = Math.min(list.length, PIPE_ROWS)
  const legend = room >= n + 1 + (list.length > n ? 1 : 0)
  const fitN = legend ? n : list.length <= room ? list.length : Math.max(1, room - 1)
  const { shown, hidden: rest } = pipelineRows(list, fitN)
  const plans = shown.map(r => ({ r, p: pipeline(r, t) }))
  let words = true
  const stepText = (s: { mark: string; word?: string }) => (words && s.word ? `${s.mark} ${s.word}` : s.mark)
  const widest = () => Math.max(...plans.map(({ p }) => [...p.steps.map(stepText).join(' → ')].length), [...t.stepsLegend].length)
  const turnW = Math.max(0, ...plans.map(({ p }) => (p.turn ? [...t.turn[p.turn]].length : 0)))
  // The narrowest line (number, an 8-column title, the steps) must fit, else Ink wraps it and the band outgrows maxRows:
  // the words after the marks go first, then the lines.
  const least = 3 + 6 + 8 + 2
  if (cols < least + widest()) words = false
  const stepsW = widest()
  if (cols < least + stepsW) return { lines: [], used: 0 }
  const withTurn = cols - (3 + 6 + 8 + 2 + stepsW + 3 + turnW) >= 0
  const titleW = Math.max(8, Math.min(30, cols - 3 - 6 - 2 - stepsW - (withTurn && turnW ? 3 + turnW : 0) - 1))
  const lines: any[] = legend ? [<Text key="pipe-legend" color="subtle">{`   ${' '.repeat(6 + titleW + 2)}${t.stepsLegend}`}</Text>] : []
  for (const { r, p } of plans) {
    const num = r.pr ? `#${r.pr}` : ''
    lines.push(
      <Box key={`pipe-${r.id}`}>
        <Text color="subtle">{`   ${num.padEnd(6)}`}</Text>
        <Text>{`${fit(shortTitle(r.title, r.repo), titleW)}  `}</Text>
        {p.steps.flatMap((s, i) => [
          i ? <Text key={`a${i}`} color="subtle">{' → '}</Text> : null,
          <Text key={`s${i}`} color={s.color} bold={s.color === 'warning'}>{stepText(s)}</Text>,
        ])}
        {withTurn && p.turn ? <Text color={p.turn === 'cloud' ? 'inactive' : 'warning'} bold>{`   ${t.turn[p.turn]}`}</Text> : null}
      </Box>,
    )
  }
  if (rest && lines.length < room) lines.push(<Text key="pipe-more" color="subtle">{`   ${t.morePipelines(rest)}`}</Text>)
  return { lines, used: lines.length }
}

/** Lines of the open band under its header, kept under half a short terminal. */
const BAND_LINES = 10

/** The open band's lines under its header and note, in the rows Claude Code gives the band; none while folded. */
async function openPlan($: EngineInterface, e: any, list: CloudRow[], noteRows: number): Promise<BandLine[]> {
  if (!(await read($, expanded))) return []
  const room = Math.min(BAND_LINES, Math.max(2, bandBudget(e.props) - 1 - noteRows))
  return bandPlan(list, room)
}

async function ownBand($: EngineInterface, e: any, next: (x: any) => Promise<any>) {
  const list = await read($, rows)
  if (!settings.showBand || e.props.hasSurvey || (list.length === 0 && !settings.showEmpty)) return { tree: await next(e), used: 0 }
  const { Box, Button, Link, Text } = $.ui.resolve(e)
  if (list.length === 0) {
    const quiet = (await read($, ghProblem)) || (await read($, noWaiter))
    const none = settings.scope === 'session' ? t.noneHere : t.noSessions
    const cols = Number(e.props.bodyColumns) || 100
    const noteLine = quiet ? `  ⚠ ${quiet}` : ''
    const noteRows = quiet ? wrappedRows(`${noteLine} `, cols) : 0
    return {
      tree: (
        <Box flexDirection="column">
          <Box key="cloud-empty">
            <Text color="claude" bold>{t.bandName}</Text>
            <Text color="subtle">{`  ${fit(none, Math.max(8, cols - [...t.bandName].length - 3)).trimEnd()}`}</Text>
          </Box>
          {quiet ? <Text key="note" color="warning" wrap="wrap">{noteLine}</Text> : null}
        </Box>
      ),
      used: 1 + noteRows,
    }
  }
  const isOpen = await read($, expanded)
  // Something wrong with the hub or GitHub: one note, in plain words.
  const note = (await read($, ghProblem)) || (await read($, stale)) || (await read($, noWaiter))
  const toggle = () => update($, expanded, v => !v)
  const cols = Number(e.props.bodyColumns) || 100
  const allParts = headline(list, t)
  const hint = isOpen ? t.hide : t.showSessions
  // What of the header fits one line: the repo goes first, then the dots, then the counts after the first.
  const fits = headerFit(cols, t.bandName, fit(scopeLabel(list), 24).trim(), allParts, hint, isOpen)
  const where = fits.where ? fit(scopeLabel(list), 24).trim() : ''
  const parts = allParts.slice(0, fits.count)
  // The note has its own line under the header, wrapped, every row of it counted for the plugins beneath.
  const noteLine = note ? `  ⚠ ${note}` : ''
  const noteRows = note ? wrappedRows(`${noteLine} `, cols) : 0 // a cell spare: some terminals draw ⚠ wide
  const noteTree = note ? <Text key="note" color="warning" wrap="wrap">{noteLine}</Text> : null

  // ✻ Cloud · acme-shop  ● 2 need you   ● 1 working   ● 1 in review   ✓ 1 finished   Show ›
  // One button (the terminal brackets each). Open, the counts run as one quiet sentence and the sessions hang
  // under it as a tree, as a tool's output hangs under its call.
  const head = (
    <Box key="cloud-head">
      <Button key="cloud-toggle" onPress={toggle}>
        <Text color="claude" bold>{t.bandName}</Text>
        {where ? <Text key="where" color="inactive">{` · ${fit(where, 24).trim()}`}</Text> : null}
        {parts.flatMap((p, i) => {
          const lead = isOpen ? (i ? ' · ' : '   ') : (i ? '   ' : '  ')
          const color = p.color ?? (p.strong ? 'claude' : isOpen ? 'subtle' : 'inactive')
          return [
            <Text key={`lead-${i}`} color={p.group && !isOpen ? GROUP_COLOR[p.group] : 'subtle'}>{lead}{fits.dots && p.group && !isOpen ? `${groupDot(p.group)} ` : ''}</Text>,
            <Text key={`part-${i}`} color={color} bold={p.strong}>{p.text}</Text>,
          ]
        })}
        <Text key="hint" color="subtle">{`   ${hint}`}</Text>
      </Button>
    </Box>
  )
  if (!isOpen) {
    const pipe = foldedPipelines(Text, Box, e, list, cols, noteRows)
    return { tree: <Box flexDirection="column">{head}{noteTree}{pipe.lines}</Box>, used: 1 + noteRows + pipe.used }
  }

  const plan = await openPlan($, e, list, noteRows)
  // Columns: the repo (and account) only when the sessions span several; the task takes the width left.
  const withAccount = new Set(list.map(r => r.account)).size > 1
  const withRepo = !scopeLabel(list)
  const { ctxW, titleW, detailW, showAge } = rowLayout(cols, withAccount, withRepo, [...t.openLink].length)
  const nowEpoch = Math.floor((await read($, updatedAt)) / 1000)
  const lead = (i: number) => (i === 0 ? '  ⎿  ' : '     ')

  const lines = plan.map((l, i) => {
    if (l.kind === 'group') {
      return (
        <Box key={`group-${l.key}`}>
          <Text color="subtle">{lead(i)}</Text>
          <Text color={GROUP_COLOR[l.key]} bold>{t.group[l.key]}</Text>
        </Box>
      )
    }
    if (l.kind === 'folded') {
      return <Text key="group-finished" color="subtle">{`${lead(i)}${t.group.finished} · ${l.count}   /cloud`}</Text>
    }
    if (l.kind === 'more') return <Text key="more" color="subtle">{`${lead(i)}${t.moreRows(l.hidden)}`}</Text>
    const r = l.row
    const m = markOf(r)
    const ctx = [withAccount ? r.account : '', withRepo ? r.repo : ''].filter(Boolean).join('/')
    return (
      <Box key={`row-${r.sessionId}`}>
        <Text color="subtle">{`${lead(i)}${l.last ? '└' : '├'} `}</Text>
        <Text color={m.color} bold>{`${m.mark} `}</Text>
        {ctxW ? <Text color="subtle">{`${fit(ctx, ctxW)} `}</Text> : null}
        <Text>{`${fit(withRepo ? r.title : shortTitle(r.title, r.repo), titleW)} `}</Text>
        <Text color={l.key === 'needs' ? 'claude' : l.key === 'deploy' || l.key === 'merge' ? 'warning' : 'inactive'}>{`${fitDetail(r.detail, detailW)} `}</Text>
        {showAge ? <Text color="subtle">{`${agoText(r.startedEpoch, nowEpoch).padStart(5)}  `}</Text> : null}
        {r.url ? <Link href={r.url}>{t.openLink}</Link> : null}
      </Box>
    )
  })
  return {
    tree: (
      <Box flexDirection="column">
        {head}
        {noteTree}
        {lines}
      </Box>
    ),
    used: 1 + noteRows + plan.length,
  }
}
