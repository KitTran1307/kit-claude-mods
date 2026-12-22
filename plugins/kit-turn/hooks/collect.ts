// What the plugin reads from the engine and from read-only git. Every call is wrapped: a missing capability (no git, no
// repository, an old Claude Code) gives null or an empty answer, never an error.

import type { EngineInterface } from 'claude-code'

import type { FileChange, SessionChanges, Snapshot, Unpushed } from '../types'
import { EMPTY_TREE, HISTORY_FORMAT, REFLOG_FORMAT, areAllInHead, deltaFiles, firstOfEach, joinFiles, linesOf, ownCommits, parseCommits, parseCount, parseNumstat, unpushedOf, untrackedFiles } from './data'
import type { Made, Message } from './data'

const GIT_TIMEOUT = 5_000

/** Reflog entries read: more moves of HEAD than any turn or ordinary session makes. */
const REFLOG_MAX = 500
/** The most conversation rows the engine gives in one read. */
const ROWS_MAX = 4_096

/** Runs read-only git (no shell; the engine runs it with repo hooks off). Never throws. */
export async function git($: EngineInterface, args: string[], cwd?: string): Promise<{ ok: boolean; out: string }> {
  try {
    const r = await $.process.run(['git', '-c', 'core.quotepath=false', ...args], { ...(cwd ? { cwd } : {}), timeoutMs: GIT_TIMEOUT })
    return { ok: r.exitCode === 0, out: r.stdout }
  } catch {
    return { ok: false, out: '' }
  }
}

/**
 * Id of the newest conversation row, so the rows after it (a turn's own) can be read later. Independent of version control: it
 * works outside a repository too. undefined: the conversation had no rows yet (every later row is the turn's); null: it could not
 * be read (the turn's rows are then not guessed at).
 */
export async function newestRow($: EngineInterface): Promise<string | null | undefined> {
  try {
    const rows = await $.session.messages({ last: 1 })
    if (!Array.isArray(rows)) return null
    const row = rows[rows.length - 1]
    if (!row) return undefined
    return typeof row.uuid === 'string' && row.uuid ? row.uuid : null
  } catch {
    return null
  }
}

type Copy = { vcs: string; root: string; revision: string | null }

/** The uncommitted changes of a working copy; null when they cannot be listed. */
async function uncommitted($: EngineInterface, cwd: string, copy: Copy): Promise<FileChange[] | null> {
  try {
    const d = await $.vcs.diff({ path: cwd, vcs: copy.vcs, base: 'head', isStatOnly: true })
    if (d.files) return d.files.map(f => ({ path: f.path, added: f.added, removed: f.removed, ...(f.isBinary ? { isBinary: true } : {}), ...(f.isUntracked ? { isNew: true } : {}) }))
  } catch { /* git is asked instead */ }
  // Older versions of Claude Code (2.1.330 for one) find a git repository but do not list its changes.
  if (copy.vcs !== 'git') return null
  const [diff, others] = await Promise.all([
    git($, ['diff', '--numstat', copy.revision ?? EMPTY_TREE, '--'], copy.root),
    git($, ['ls-files', '--others', '--exclude-standard'], copy.root),
  ])
  return diff.ok && others.ok ? [...parseNumstat(diff.out), ...untrackedFiles(others.out)] : null
}

/** Where a working copy stands now: its system, root, revision and the uncommitted changes. */
export async function snapshotOf($: EngineInterface, cwd: string): Promise<Snapshot> {
  const at = await $.clock.now()
  try {
    const copy = await $.vcs.detect({ path: cwd })
    if (copy) {
      const files = await uncommitted($, cwd, copy)
      return {
        at, vcs: copy.vcs, root: copy.root, rev: copy.revision, branch: copy.branch,
        files: Object.fromEntries((files ?? []).map(f => [f.path, { a: f.added, r: f.removed }])), filesKnown: files !== null,
      }
    }
  } catch { /* no version control to ask */ }
  return { at, vcs: null, root: null, rev: null, branch: null, files: {}, filesKnown: false }
}

export type Changed = {
  files: FileChange[] | null
  /** The same list before the files that were already changed at the snapshot are left out. */
  all: FileChange[]
  commitsMade: number
  vcs: string | null
  root: string | null
  branch: string | null
}

export const NOTHING_KNOWN: Changed = { files: null, all: [], commitsMade: 0, vcs: null, root: null, branch: null }

/** The commits that none of the refs reach; null when git cannot say. */
async function outside($: EngineInterface, commits: Made[], refs: string[], root: string): Promise<Set<string> | null> {
  if (!commits.length) return new Set()
  const r = await git($, ['rev-list', ...commits.map(c => c.hash), '--not', ...refs, '--'], root)
  return r.ok ? new Set(r.out.split(/\s+/)) : null
}

/**
 * What changed in the working copy since a snapshot: its uncommitted files and what the commits made since then hold. Commits that
 * came with a pull, a branch switch or another worktree are not counted (see ownCommits), nor are commits taken back. Files already
 * changed at the snapshot are left out unless their numbers moved.
 */
export async function changesSince($: EngineInterface, cwd: string, base: Snapshot | null): Promise<Changed> {
  try {
    const copy = await $.vcs.detect({ path: cwd })
    if (!copy) return NOTHING_KNOWN
    const now = await uncommitted($, cwd, copy)
    let tracked = (now ?? []).filter(f => !f.isNew)
    const committed: FileChange[][] = []
    const elsewhere: FileChange[][] = []
    let commitsMade = 0
    // Another root is another working copy: the snapshot's revision and files say nothing about it.
    const here = base?.root === copy.root ? base : null
    // Read even when HEAD is back where it was: the commits can be on another branch.
    if (base && copy.vcs === 'git' && copy.revision) {
      const log = await git($, ['log', '-g', '-n', String(REFLOG_MAX), '--date=unix', `--format=${REFLOG_FORMAT}`, 'HEAD', '--'], copy.root)
      // No reflog (turned off, or expired): the commits since then as the history dates them.
      const history = log.out.trim() ? log
        : await git($, ['log', '-n', String(REFLOG_MAX), '--no-merges', `--format=${HISTORY_FORMAT}`, 'HEAD', ...(here?.rev ? [`^${here.rev}`] : []), '--'], copy.root)
      const own = ownCommits(history.ok ? history.out : '', base.at, here?.rev ?? null)
      const gone = await outside($, own.made.filter(c => c.isDoubtful), ['HEAD', '--branches'], copy.root)
      const made = own.made.filter(c => !c.isDoubtful || (gone !== null && !gone.has(c.hash)))
      commitsMade = made.length
      const away = areAllInHead(made, own) ? null : await outside($, made, ['HEAD'], copy.root)
      for (const [i, spans] of linesOf(made, away ?? new Set(), own.parents).entries()) {
        const line: FileChange[][] = []
        for (const span of spans) {
          // What ends at HEAD is compared with the working tree, so the uncommitted changes of known files are in it already.
          const isCurrent = span.to === own.head
          const diff = await git($, ['diff', '--numstat', span.from, ...(isCurrent ? [] : [span.to]), '--'], copy.root)
          if (!diff.ok) continue
          line.push(parseNumstat(diff.out))
          if (isCurrent) tracked = []
        }
        if (i === 0) committed.push(...line)
        else if (line.length) elsewhere.push(joinFiles(...line))
      }
    }
    const inPlace = joinFiles(...committed, tracked, (now ?? []).filter(f => f.isNew))
    const before = here?.filesKnown ? here.files : {}
    const all = firstOfEach(inPlace, ...elsewhere)
    const files = now || committed.length || elsewhere.length ? firstOfEach(...[inPlace, ...elsewhere].map(l => deltaFiles(l, before))) : null
    return { files, all, commitsMade, vcs: copy.vcs, root: copy.root, branch: copy.branch }
  } catch {
    return NOTHING_KNOWN
  }
}

/** Commits no remote holds yet: against the upstream branch, else against every remote. Null when it cannot be told (not git, no remote). */
export async function readUnpushed($: EngineInterface, root: string | null): Promise<Unpushed | null> {
  if (!root) return null
  try {
    const up = await git($, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], root)
    const upstream = up.ok ? up.out.trim() || null : null
    let range: string[]
    if (upstream) {
      range = ['@{u}..HEAD']
    } else {
      const remotes = await git($, ['remote'], root)
      if (!remotes.ok || remotes.out.trim() === '') return null
      range = ['HEAD', '--not', '--remotes']
    }
    const count = await git($, ['rev-list', '--count', ...range], root)
    const n = count.ok ? parseCount(count.out) : null
    if (n === null) return null
    if (n === 0) return unpushedOf(0, upstream, [])
    const log = await git($, ['log', '--format=%h%x09%s', '-n', '30', ...range], root)
    return unpushedOf(n, upstream, log.ok ? parseCommits(log.out) : [])
  } catch {
    return null
  }
}

/**
 * The conversation rows after a row id (all rows when there was none). Empty when the mark is unknown (null) or the engine cannot say.
 * A row the engine cannot read on from was cut by a compaction: every row that is left is then newer than it.
 */
export async function rowsAfter($: EngineInterface, uuid: string | null | undefined): Promise<Message[]> {
  if (uuid === null) return []
  try {
    let rows = uuid ? await $.session.messages({ after: uuid }) : await $.session.messages()
    if (!Array.isArray(rows)) {
      rows = await $.session.messages({ last: ROWS_MAX })
      if (!Array.isArray(rows)) return []
      rows = rows.slice(rows.findIndex(r => r.uuid === uuid) + 1)
    }
    return rows.map(r => ({ role: r.role, text: r.text, toolUses: (r.toolUses ?? []) as Message['toolUses'] }))
  } catch {
    return []
  }
}

/** What the session changed since it started. */
export async function sessionChanges($: EngineInterface, cwd: string, base: Snapshot | null, now: number): Promise<SessionChanges> {
  const changed = await changesSince($, cwd, base)
  return { at: now, files: changed.files, ...(changed.vcs && !changed.files ? { isUnread: true as const } : {}), commitsMade: changed.commitsMade, unpushed: await readUnpushed($, changed.vcs === 'git' ? changed.root : null) }
}
