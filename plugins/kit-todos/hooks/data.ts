import type { Snapshot, Suggestion, Todo } from '../types'
import { EN } from './i18n'
import type { Strings } from './i18n'

// Pure logic: no engine calls and no Node APIs, so everything here is unit-tested without an engine.

/** Where the list lives unless the `todosFile` option says otherwise. */
export const DEFAULT_TODOS_FILE = '~/.claude/kit-todos/todos.json'
/** A task due within this many days counts as "Due soon" unless the `soonDays` option says otherwise. */
export const DEFAULT_SOON_DAYS = 2
const MAX_SOON_DAYS = 30

export type Status = 'over' | 'soon' | 'plan' | 'none' | 'done'

/** Order of urgency, which is also the legend's order. The words are in i18n.ts (`t.status`). */
export const STATUSES: { id: Status }[] = [{ id: 'over' }, { id: 'soon' }, { id: 'plan' }, { id: 'none' }, { id: 'done' }]

/** Anthropic brand palette (anthropics/skills brand-guidelines) plus one red; lighter twins for a dark terminal. */
export const COLORS: Record<'light' | 'dark', Record<Status, string>> = {
  light: { over: '#c0453a', soon: '#d97757', plan: '#6a9bcc', none: '#b0aea5', done: '#788c5d' },
  dark: { over: '#e5675b', soon: '#d77757', plan: '#7fb0de', none: '#8f8c84', done: '#93a876' },
}

const DAY_MS = 86_400_000

/** Longest task text drawn in the band (cards and rows) and in the pane; longer text is cut with an ellipsis. */
export const BAND_TEXT_MAX = 160
export const PANE_TEXT_MAX = 400

// --- options ---------------------------------------------------------------------------------------------------

/** The `soonDays` option: a whole number of days from 0 to 30; anything that is not a number counts as the default. */
export function soonDaysFrom(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SOON_DAYS
  return Math.min(MAX_SOON_DAYS, Math.max(0, Math.floor(value)))
}

/**
 * The todos file's absolute path from the `todosFile` option and the home folder. `~` and `~/` stand for home, a
 * relative path is under home, `\` and `/` both work (the result uses `/`, which every platform accepts). Empty
 * means the path needs a home folder that is not known.
 */
export function resolveTodosPath(setting: unknown, home: string): string {
  const raw = typeof setting === 'string' && setting.trim() ? setting.trim() : DEFAULT_TODOS_FILE
  const path = raw.replace(/\\/g, '/')
  const base = home.replace(/[\\/]+$/, '').replace(/\\/g, '/')
  if (path === '~') return base
  if (path.startsWith('~/')) return base ? `${base}/${path.slice(2).replace(/^\/+/, '')}` : ''
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return path
  return base ? `${base}/${path.replace(/^(\.\/)+/, '')}` : ''
}

/** Claude Code's `autoMemoryDirectory` setting as a path: absolute or `~/`, as Claude Code takes it; else empty. */
export function resolveMemoryDir(setting: unknown, home: string): string {
  if (typeof setting !== 'string' || !/^(~[\\/]|[\\/]|[a-zA-Z]:[\\/])/.test(setting.trim())) return ''
  return resolveTodosPath(setting, home).replace(/\/+$/, '')
}

// --- dates -----------------------------------------------------------------------------------------------------

/** The local calendar date (machine time) as YYYY-MM-DD. */
export function localDay(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function daysUntil(due: string, now: number): number {
  return Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${localDay(now)}T00:00:00Z`)) / DAY_MS)
}

/** The due date when it is a real YYYY-MM-DD day; anything else (typo, "2026-11-9", "2026-02-30") counts as no date. */
export function validDue(todo: Pick<Todo, 'due'>): string | undefined {
  const due = todo.due
  if (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return undefined
  const t = Date.parse(`${due}T00:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === due ? due : undefined
}

export function statusOf(todo: Todo, now: number, soonDays: number = DEFAULT_SOON_DAYS): Status {
  if (todo.done) return 'done'
  const due = validDue(todo)
  if (!due) return 'none'
  const days = daysUntil(due, now)
  return days < 0 ? 'over' : days <= soonDays ? 'soon' : 'plan'
}

/** English: "today, Mon Nov 9", "tomorrow, Tue Nov 10", "overdue 2 days (Sat Nov 7)", "Fri Nov 14". Fixed names, no locale. */
export function dueText(todo: Pick<Todo, 'due'>, now: number, t: Strings = EN): string {
  const due = validDue(todo)
  if (!due) return ''
  const days = daysUntil(due, now)
  const [, m, d] = due.split('-')
  const date = t.dateText(new Date(`${due}T12:00:00Z`).getUTCDay(), Number(m), Number(d))
  if (days < 0) return t.dueOverdue(-days, date)
  if (days === 0) return t.dueToday(date)
  if (days === 1) return t.dueTomorrow(date)
  return date
}

// --- tasks -----------------------------------------------------------------------------------------------------

/**
 * A stable name for the repository a session is in, so two repositories with the same folder name never share
 * tasks and a renamed folder keeps them: `git:<host>/<owner>/<name>` from the origin remote (lowercase, no `.git`,
 * any protocol or user dropped), else `path:<root>` (the repository's or the working folder's absolute path).
 */
export function repoKeyOf(remote: string | null | undefined, root: string): string {
  const url = typeof remote === 'string' ? remote.trim() : ''
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]+@)?([a-z0-9][a-z0-9.-]*[a-z0-9])(?::\d+)?[:/]+([^\s]+?)(?:\.git)?\/*$/i.exec(url)
  if (m && !/^[a-z]:[\\/]/i.test(url)) return `git:${(m[1] ?? '').toLowerCase()}/${(m[2] ?? '').replace(/^\/+/, '').toLowerCase()}`
  const path = root.replace(/\\/g, '/').replace(/\/+$/, '')
  return `path:${/^[a-zA-Z]:/.test(path) ? path.toLowerCase() : path}`
}

/** Where a session is: the folder name shown in the band, and the repository's stable key (see repoKeyOf). */
export type Place = { project: string; repo?: string }

/**
 * Whether a task belongs here. A task with a `repo` key shows only in that repository. An older task with only a
 * `project` name matches the folder name ignoring case and outer spaces (`/todo claim` ties it to one repository).
 * A task with neither shows in every project.
 */
export function isMine(todo: Pick<Todo, 'project' | 'repo'>, place: Place | string): boolean {
  const here = typeof place === 'string' ? { project: place } : place
  const key = typeof todo.repo === 'string' ? todo.repo.trim() : ''
  if (key) return !!here.repo && key === here.repo
  const own = typeof todo.project === 'string' ? todo.project.trim().toLowerCase() : ''
  return !own || own === here.project.trim().toLowerCase()
}

/** Whether an open entry of the file has this folder name as `project` but is not tied to this repository. */
function isClaimable(t: unknown, place: Required<Place>): boolean {
  if (!t || typeof t !== 'object') return false
  const e = t as Record<string, unknown>
  const project = typeof e.project === 'string' ? e.project.trim().toLowerCase() : ''
  return e.done !== true && project !== '' && project === place.project.trim().toLowerCase() && e.repo !== place.repo
}

/**
 * Open tasks named for this folder (`project`) that are not tied to this repository, which `/todo claim` ties here:
 * older tasks with no `repo` (shown here, and in any folder of the same name), and tasks whose `repo` is another key
 * (hidden here: this repository before a move, a new remote or a rename, or another repository of the same name).
 */
export function unclaimed(todos: Todo[], place: Place): Todo[] {
  const here = place.repo
  return here ? todos.filter(t => isClaimable(t, { project: place.project, repo: here })) : []
}

/** The list with `repo` set on the open entries with one of these ids that `unclaimed` would pick; `tied` counts them. */
export function claimIds(list: unknown[], ids: ReadonlySet<string>, place: Required<Place>): { list: unknown[]; tied: number } {
  let tied = 0
  const out = list.map((t) => {
    if (!isClaimable(t, place) || !ids.has(String((t as Todo).id))) return t
    tied += 1
    return { ...(t as object), repo: place.repo }
  })
  return { list: out, tied }
}

/** Open todos of this project (or of no project), most urgent first, then by due date, then in file order. */
export function openTodos(snap: Snapshot | null, now: number, soonDays: number = DEFAULT_SOON_DAYS): Todo[] {
  if (!snap) return []
  const rank = (t: Todo) => STATUSES.findIndex(s => s.id === statusOf(t, now, soonDays))
  return snap.todos
    .filter(t => !t.done && isMine(t, snap))
    .sort((a, b) => rank(a) - rank(b) || cmp(validDue(a) ?? '9999', validDue(b) ?? '9999') || a.index - b.index)
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Todos of this project marked done in the last 24 hours, newest first. */
export function recentlyDone(snap: Snapshot | null, now: number): Todo[] {
  if (!snap) return []
  return snap.todos
    .filter(t => t.done && isMine(t, snap) && t.doneAt && now - Date.parse(t.doneAt) < DAY_MS)
    .sort((a, b) => Date.parse(b.doneAt ?? '') - Date.parse(a.doneAt ?? ''))
}

/** "3 tasks, 1 overdue": the most urgent count only. */
export function countText(todos: Todo[], now: number, soonDays: number = DEFAULT_SOON_DAYS, t: Strings = EN): string {
  const over = todos.filter(x => statusOf(x, now, soonDays) === 'over').length
  const soon = todos.filter(x => statusOf(x, now, soonDays) === 'soon').length
  return t.count(todos.length, over, soon)
}

/** One line of at most `max` characters: whitespace runs become one space, a longer text ends in an ellipsis. */
export function shortText(text: string, max: number): string {
  // Control characters (ESC, OSC...) never reach the screen: a hostile list cannot move the cursor or set the title.
  const flat = text.slice(0, max * 4).replace(/\s+/g, ' ').replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim()
  if (flat.length <= max && text.length <= max * 4) return flat
  const cut = flat.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
  return `${cut}…`
}

/** Claude Code's project folder name for a working directory: every character but a letter or digit becomes "-". */
export function projectSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-')
}

// --- the todos file --------------------------------------------------------------------------------------------

/**
 * The todos file as written, for a change: a missing file is an empty list, anything unreadable throws so a
 * write never replaces a list it could not read. Entries are kept as they are, even ones the band skips.
 */
export function parseTodosForWrite(text: string | null): unknown[] {
  const clean = text === null ? '' : text.replace(/^\uFEFF/, '')
  if (clean.trim() === '') return []
  let list: unknown
  try {
    list = JSON.parse(clean)
  } catch {
    throw new Error('the file is not valid JSON')
  }
  if (!Array.isArray(list)) throw new Error('the file is not a JSON list (an array of tasks)')
  return list
}

/**
 * Entries the plugin can show: an object with a non-empty string id and string text. Each carries its position in
 * the file. `done` counts only as the boolean true.
 */
export function usableTodos(list: unknown[]): Todo[] {
  const out: Todo[] = []
  list.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    const t = entry as Record<string, unknown>
    if (typeof t.id !== 'string' || !t.id.trim() || typeof t.text !== 'string' || !t.text.trim()) return
    out.push({
      id: t.id,
      text: t.text,
      note: typeof t.note === 'string' ? t.note : undefined,
      project: typeof t.project === 'string' ? t.project : undefined,
      repo: typeof t.repo === 'string' ? t.repo : undefined,
      due: typeof t.due === 'string' ? t.due : undefined,
      done: t.done === true,
      doneAt: typeof t.doneAt === 'string' ? t.doneAt : undefined,
      index,
    })
  })
  return out
}

/**
 * The list with the entry at `index` marked done. When ids repeat, the one the person picked is the one marked.
 * If the file changed since it was shown and `index` no longer holds that open task, the entry is found by its id
 * only when exactly one open entry has it; otherwise null and nothing should be written.
 */
export function markDoneAt(list: unknown[], index: number, id: string, doneAt: string): unknown[] | null {
  const isOpenWithId = (t: unknown) => !!t && typeof t === 'object' && (t as Todo).id === id && (t as Todo).done !== true
  let at = index
  if (!isOpenWithId(list[index])) {
    const matches = list.flatMap((t, i) => (isOpenWithId(t) ? [i] : []))
    if (matches.length !== 1) return null
    at = matches[0] ?? -1
  }
  return list.map((t, i) => (i === at ? { ...(t as object), done: true, doneAt } : t))
}

/** An id no entry of the list has, built from the time. */
export function newId(list: unknown[], now: number): string {
  const taken = new Set(list.map(t => (t && typeof t === 'object' ? (t as { id?: unknown }).id : undefined)))
  const base = `t${now.toString(36)}`
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

/** Ids the plugin puts in a prompt as they are: letters, digits, `.`, `_`, `-`, 64 at most (newId makes `t…` ids). */
export const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/
export const isSafeId = (id: unknown): id is string => typeof id === 'string' && SAFE_ID.test(id)

/**
 * Characters a card does not show plainly, by Unicode category so new ones are covered too: controls (not tab or line
 * breaks), every format character (zero-width, bidi, tags), private use and unassigned code points; plus the
 * invisible characters that are letters or marks: variation selectors (which can carry hidden bytes), Hangul and
 * Braille blanks, the combining grapheme joiner, Mongolian, Khmer and Khitan invisibles.
 * Emoji stay visible: one emoji selector (U+FE0E/FE0F) right after a visible character (❤️ ✔️ 1️⃣), and a zero-width
 * joiner between two emoji (👨‍👩‍👧). A selector after nothing visible, or a run of selectors (how bytes get hidden in
 * them), still counts as hidden.
 */
const SELECTORS = '\\u{FE00}-\\u{FE0F}\\u{E0100}-\\u{E01EF}'
const EMOJI_SELECTOR = `(?<![\\s\\p{Cc}\\p{Cf}${SELECTORS}])(?<=.)[\\u{FE0E}\\u{FE0F}](?![${SELECTORS}])`
const EMOJI_JOINER = '(?<=\\p{Extended_Pictographic}[\\u{FE0F}\\u{1F3FB}-\\u{1F3FF}]?)\\u{200D}(?=\\p{Extended_Pictographic})'
const HIDDEN_SOURCE = `(?:(?![\\t\\n\\r])\\p{Cc})|(?!${EMOJI_SELECTOR}|${EMOJI_JOINER})[\\p{Cf}\\p{Co}\\p{Cn}\\u{34F}\\u{115F}\\u{1160}\\u{17B4}\\u{17B5}\\u{180B}-\\u{180F}\\u{2800}\\u{3164}\\u{FFA0}\\u{16FE4}${SELECTORS}]`
const HIDDEN_CHARS = new RegExp(HIDDEN_SOURCE, 'u')
/** Line breaks: a card or a list row shows the first line, so a second one could go unseen. */
const LINE_BREAKS = /[\r\n\u{2028}\u{2029}]/u

/**
 * Whether "Do it now" should draft instead of sending: the prompt would carry text the person did not see on the
 * card (a note, task text cut for the band or spread over several lines, an id outside SAFE_ID, or characters a
 * card does not show), so they read the whole prompt in the prompt box before it goes to Claude. `shownCells`: the
 * cells the text had where the button was pressed (a list row cuts it to its width); a wider text was cut there.
 */
export function needsReview(todo: Todo, shownCells = Infinity): boolean {
  const text = String(todo.text ?? '')
  return (typeof todo.note === 'string' && todo.note.trim() !== '')
    || textCells(text) > shownCells
    || [...text].length > BAND_TEXT_MAX
    || LINE_BREAKS.test(text)
    || !isSafeId(todo.id)
    || HIDDEN_CHARS.test(text)
}

/**
 * Terminal cells a text takes, counted on the safe side: East Asian wide characters and emoji take two, everything
 * else one (a combining mark counts one too, so the estimate is never short).
 */
export function textCells(text: string): number {
  let n = 0
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0
    const wide = (c >= 0x1100 && c <= 0x115F) || (c >= 0x2E80 && c <= 0xA4CF) || (c >= 0xAC00 && c <= 0xD7A3)
      || (c >= 0xF900 && c <= 0xFAFF) || (c >= 0xFE30 && c <= 0xFE4F) || (c >= 0xFF00 && c <= 0xFF60)
      || (c >= 0xFFE0 && c <= 0xFFE6) || (c >= 0x1F000 && c <= 0x1FAFF) || (c >= 0x20000 && c <= 0x3FFFD)
      || (c >= 0x2600 && c <= 0x27BF)
    n += wide ? 2 : 1
  }
  return n
}

/**
 * Cells left for the task text in one list row of a band `cols` wide (`bodyColumns`): the band's border and
 * padding, the dot, the due date and the two buttons with the gaps between them take the rest. A text wider than this
 * is cut on screen, so "Do it now" drafts it for reading instead of sending.
 */
export function listRowTextCells(cols: number, dueTextCells: number, withButtons: boolean, t: Strings = EN): number {
  const inner = cols - 4
  return Math.max(0, inner - 2 - (dueTextCells > 0 ? dueTextCells + 1 : 0) - (withButtons ? listButtons(t) : 0))
}

/** What "Do it now" sends and "Draft" drafts. `file` is the todos file in use; an id outside SAFE_ID is quoted as JSON. */
export function taskPrompt(todo: Todo, file: string): string {
  return [
    `Work on this task from my to-do list (id ${isSafeId(todo.id) ? todo.id : JSON.stringify(todo.id)}): ${todo.text}`,
    typeof todo.note === 'string' && todo.note ? `Note: ${todo.note}` : '',
    `When it is finished and verified, end your last reply with this line on its own: ${DONE_MARK} ${idToken(todo.id)}`,
    `The to-do list then marks it done by itself, so do not edit ${file}.`,
    'If anything needs a decision, ask me before you decide on my behalf.',
  ].filter(Boolean).join('\n')
}

/** The line a finished task ends Claude's reply with; the plugin marks the task done when it reads it (no file edit, no permission prompt). */
export const DONE_MARK = 'kit-todos done'
const idToken = (id: string): string => (isSafeId(id) ? id : JSON.stringify(id))

/** The text without the emphasis or backticks around all of it, however deep. */
function unwrap(text: string): string {
  let out = text.trim()
  for (let m; (m = /^(\*{1,3}|_{1,3}|`)(.+)\1$/.exec(out)); ) out = (m[2] ?? '').trim()
  return out
}

/**
 * The ids a reply may mark done, best first: only its last non-empty line, outside a code block, when that line is just
 * `kit-todos done <id>` (the id bare, or quoted as JSON; a list dash, emphasis, backticks or a full stop around it are
 * allowed). A line quoted from a file or tool output earlier in the reply never counts. An id may itself end in a full
 * stop, so the line gives several readings and the caller takes the first that names a task it handed off.
 */
export function doneMarks(text: string): string[] {
  const lines = String(text ?? '').split(/\r?\n/)
  // A code block closes only on a fence of its own character, at least as long as the one that opened it (CommonMark),
  // so ``` lines inside a ```` block stay inside it.
  let fence = ''
  let last = ''
  let lastFenced = false
  for (const line of lines) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (f && !fence) { fence = f; continue }
    if (f && fence && f[0] === fence[0] && f.length >= fence.length && line.trim() === f) { fence = ''; continue }
    if (line.trim()) { last = line; lastFenced = fence !== '' }
  }
  if (lastFenced || last.length > 200) return []
  const noStop = (s: string) => s.replace(/\.$/, '')
  const line = last.trim().replace(/^[-*]\s+/, '')
  const ids = [line, noStop(line)].flatMap((l) => {
    const mark = unwrap(l)
    if (!mark.startsWith(`${DONE_MARK} `)) return []
    const token = mark.slice(DONE_MARK.length + 1).trim()
    return [token, noStop(token), unwrap(token), unwrap(noStop(token)), noStop(unwrap(token))].map(idOf)
  })
  return [...new Set(ids.filter(id => id !== ''))]
}

/** An id as the done line writes it, one bare word or a JSON string; empty when it is neither. */
function idOf(token: string): string {
  if (!token.startsWith('"')) return /\s/.test(token) ? '' : token
  try {
    const id: unknown = JSON.parse(token)
    return typeof id === 'string' ? id : ''
  } catch {
    return ''
  }
}

// --- memories --------------------------------------------------------------------------------------------------

/** `- [Title](file.md) - hook` lines of a MEMORY.md index (the dash may be a hyphen, en dash or em dash). */
export function parseIndex(text: string): { title: string; hook: string; file: string }[] {
  const out: { title: string; hook: string; file: string }[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^-\s*\[([^\]]+)\]\(([^)]+)\)\s*[—–-]?\s*(.*)$/.exec(line.trim())
    if (m) out.push({ title: m[1] ?? '', file: m[2] ?? '', hook: m[3] ?? '' })
  }
  return out
}

const looksWindows = (p: string) => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\')

/** The folders without repeats: Windows-style paths compare ignoring case and slash direction. First one wins. */
export function dedupeDirs(dirs: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const dir of dirs) {
    const clean = dir.trim().replace(/[\\/]+$/, '')
    if (!clean) continue
    const norm = clean.replace(/\\/g, '/')
    const key = looksWindows(clean) ? norm.toLowerCase() : norm
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
  }
  return out
}

/**
 * Folders that may hold a project's memories. By default only the current profile's: the config folder the session
 * was started with (`CLAUDE_CONFIG_DIR`), else `~/.claude`. With `allProfiles` (the `memoriesAllProfiles` option)
 * also `~/.claude` and every `~/.claude-*` folder (one per account profile), so another account's memories can show.
 */
export function configDirCandidates(configDir: string | undefined, home: string, homeNames: readonly string[], allProfiles = false): string[] {
  const base = home.replace(/[\\/]+$/, '')
  if (!allProfiles) return dedupeDirs(configDir ? [configDir] : base ? [`${base}/.claude`] : [])
  const profiles = homeNames.filter(n => n.startsWith('.claude-') && n.length > '.claude-'.length).sort(cmp)
  return dedupeDirs([
    ...(configDir ? [configDir] : []),
    ...(base ? [`${base}/.claude`, ...profiles.map(n => `${base}/${n}`)] : []),
  ])
}

// --- band layout -----------------------------------------------------------------------------------------------

export type BandPlan =
  | { mode: 'cards'; perRow: number; cardWidth: number; showLegend: boolean; showMemory: boolean }
  | { mode: 'list'; shown: number; rowButtons: boolean; showMemory: boolean }
  | { mode: 'line' }

const buttonsWidth = (...labels: string[]) => labels.reduce((n, l) => n + textCells(l) + 4, labels.length - 1) // "[ label ]" and a space between
const CARD_MIN = 26 // narrowest card that still reads (cells, border included)
const cardButtons = (t: Strings) => buttonsWidth(t.buttons.now, t.buttons.draft)
const listButtons = (t: Strings) => cardButtons(t) + 1 // the same two buttons at the end of a list row, one cell of gap before them
const legendWidth = (t: Strings) => STATUSES.map(s => `● ${t.status[s.id]}`).join('  ').length

// Word wrap wastes cells at line ends: plan for 85% of the width so an estimate never comes out short.
// Wide characters count two cells, so a card of CJK text or emoji is not planned shorter than it draws.
const linesFor = (text: string, width: number) => Math.max(1, Math.ceil(textCells(text) / Math.max(1, Math.floor(width * 0.85))))

/** Rows the legend takes in a band `cols` wide (inside its border and padding); it wraps when narrow. */
const legendRowsFor = (cols: number, t: Strings) => linesFor('x'.repeat(legendWidth(t)), cols - 4)

/** Rows a band plan takes (what is left goes to the bands of other plugins beneath it). */
export function planRows(plan: BandPlan, cols: number, todos: Todo[], t: Strings = EN): number {
  if (plan.mode === 'line') return 1
  if (plan.mode === 'list') return 4 + plan.shown + (todos.length > plan.shown ? 1 : 0) + (plan.showMemory ? 1 : 0)
  const tallest = Math.max(...todos.slice(0, plan.perRow).map(x => cardRows(x, plan.cardWidth, t)))
  return 2 + 1 + tallest + (todos.length > plan.perRow ? 1 : 0) + 1 + (plan.showLegend ? legendRowsFor(cols, t) : 0) + (plan.showMemory ? 1 : 0)
}

/** Rows one card takes at a given outer width. */
export function cardRows(todo: Todo, width: number, t: Strings = EN): number {
  const inner = width - 4 // border + paddingX 1 on each side
  return 2 + 1 + linesFor(shortText(todo.text, BAND_TEXT_MAX), inner) + (validDue(todo) ? 1 : 0) + linesFor('x'.repeat(cardButtons(t)), inner)
}

/**
 * The richest band layout whose height is at most `rows` (the engine's `maxRows`, so it never scrolls)
 * in `cols` cells (`bodyColumns`). Falls back cards -> one row per task -> a single line.
 */
export function planBand(rows: number, cols: number, todos: Todo[], t: Strings = EN): BandPlan {
  const inner = cols - 4 // the band's own border + padding
  const perRow = Math.min(3, todos.length, Math.floor((inner + 1) / (CARD_MIN + 1)))
  if (perRow >= 1) {
    const cardWidth = Math.floor((inner - (perRow - 1)) / perRow)
    const tallest = Math.max(...todos.slice(0, perRow).map(x => cardRows(x, cardWidth, t)))
    const more = todos.length > perRow ? 1 : 0
    const base = 2 + 1 + tallest + more + 1 // border, header, cards, "N more", actions
    if (base + legendRowsFor(cols, t) + 1 <= rows) return { mode: 'cards', perRow, cardWidth, showLegend: true, showMemory: true }
    if (base <= rows) return { mode: 'cards', perRow, cardWidth, showLegend: false, showMemory: false }
  }
  const room = rows - 4 // border, header, actions
  if (room >= 1) {
    // Reserve one row for "N more" when not every task fits.
    const shown = todos.length <= room ? todos.length : Math.max(1, room - 1)
    const showMemory = shown === todos.length && room > shown
    return { mode: 'list', shown, rowButtons: inner >= 40 + listButtons(t), showMemory }
  }
  return { mode: 'line' }
}

// --- suggestions from Claude -----------------------------------------------------------------------------------

/** Longest suggested task, longest note, and how many suggestions may wait for the person at once. */
export const SUGGESTION_TEXT_MAX = 200
export const SUGGESTION_NOTE_MAX = 300
export const SUGGESTIONS_MAX = 10

const HIDDEN_CHARS_ALL = new RegExp(HIDDEN_CHARS.source, 'gu')

/** The text without the characters a card does not show plainly (control, zero-width, bidi, tag characters). */
export const stripHidden = (text: string): string => text.replace(HIDDEN_CHARS_ALL, '')

export type Proposal = Omit<Suggestion, 'id'>

/**
 * What the model sent to propose_todo, checked and cleaned. The result is exactly what the card shows and what a
 * click on Add saves: hidden characters are removed, runs of white space become one space, and a text is one line of
 * 1 to 200 characters. `due` must be a real YYYY-MM-DD day; `note` (300 characters at most) is optional. A refusal
 * says what to fix; it is written for the model, so it stays in English.
 */
export function checkProposal(input: Record<string, unknown>): { ok: true; proposal: Proposal } | { ok: false; why: string } {
  const raw = input.text
  if (typeof raw !== 'string') return { ok: false, why: 'text is required: one task as a short string.' }
  const trimmed = stripHidden(raw).trim()
  if (LINE_BREAKS.test(trimmed)) return { ok: false, why: 'text must be a single line. Put extra detail in note, and propose one task per call.' }
  const text = trimmed.replace(/\s+/g, ' ')
  if (!text) return { ok: false, why: 'text is empty. Say in one line what the task is.' }
  const length = [...text].length
  if (length > SUGGESTION_TEXT_MAX) return { ok: false, why: `text is ${length} characters; the limit is ${SUGGESTION_TEXT_MAX}. Shorten it and put detail in note.` }
  const proposal: Proposal = { text }
  if (input.due !== undefined && input.due !== null && input.due !== '') {
    const due = typeof input.due === 'string' ? validDue({ due: input.due.trim() }) : undefined
    if (!due) return { ok: false, why: 'due must be a real day written YYYY-MM-DD (for example 2026-11-30), or left out.' }
    proposal.due = due
  }
  if (input.note !== undefined && input.note !== null && input.note !== '') {
    if (typeof input.note !== 'string') return { ok: false, why: 'note must be a string, or left out.' }
    const note = stripHidden(input.note).replace(/\s+/g, ' ').trim()
    const noteLength = [...note].length
    if (noteLength > SUGGESTION_NOTE_MAX) return { ok: false, why: `note is ${noteLength} characters; the limit is ${SUGGESTION_NOTE_MAX}. Shorten it.` }
    if (note) proposal.note = note
  }
  return { ok: true, proposal }
}

/** The pending list with the proposal appended, unless one with the same text (ignoring case) waits or the list is full. */
export function addSuggestion(list: Suggestion[], proposal: Proposal, id: string): { list: Suggestion[]; status: 'added' | 'duplicate' | 'full' } {
  const key = proposal.text.toLowerCase()
  if (list.some(s => s.text.toLowerCase() === key)) return { list, status: 'duplicate' }
  if (list.length >= SUGGESTIONS_MAX) return { list, status: 'full' }
  return { list: [...list, { id, ...proposal }], status: 'added' }
}

/** Rows one suggestion takes in the band: its line (text, date) beside the two buttons, and the note under it. */
export function suggestionRows(s: Suggestion, cols: number, now: number, t: Strings = EN): number {
  const inner = cols - 4
  const line = `${t.suggests}${s.text}${validDue(s) ? ` (${dueText(s, now, t)})` : ''}`
  const lineRows = linesFor(line, inner - buttonsWidth(t.buttons.add, t.buttons.dismiss) - 1)
  return lineRows + (s.note ? linesFor(`${t.noteLabel}${s.note}`, inner) : 0)
}

export type SuggestionPlan = { mode: 'box'; shown: number; rows: number } | { mode: 'line'; rows: 1 } | { mode: 'none'; rows: 0 }

/**
 * How the band shows pending suggestions in `rows` rows (`maxRows`) of `cols` cells. A box lists as many as fit, whole
 * (the buttons only sit where the whole text is on screen), with a "N more" row when some wait; with tasks to show too
 * it takes at most half the room. When not even the first fits, one line says how many wait.
 */
export function planSuggestions(rows: number, cols: number, pending: Suggestion[], hasTasks: boolean, now: number, t: Strings = EN): SuggestionPlan {
  if (!pending.length || rows < 1) return { mode: 'none', rows: 0 }
  const room = hasTasks ? Math.floor(rows / 2) : rows
  let used = 2 // the box's border
  let shown = 0
  for (const [i, s] of pending.entries()) {
    const next = used + suggestionRows(s, cols, now, t)
    if (next + (i + 1 < pending.length ? 1 : 0) > room) break
    used = next
    shown += 1
  }
  if (shown === 0) return room >= 1 ? { mode: 'line', rows: 1 } : { mode: 'none', rows: 0 }
  return { mode: 'box', shown, rows: used + (shown < pending.length ? 1 : 0) }
}
