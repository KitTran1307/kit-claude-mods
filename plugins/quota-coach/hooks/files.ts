// Reads today's replies from the local transcripts through $.fs: <config dir>/projects/<project>/<session id>.jsonl, and
// the session's subagents under <session id>/subagents/, some of them (a workflow's) in folders of their own.
// Nothing leaves the machine; a folder or file that cannot be read is skipped, never an error.
import type { EngineInterface } from 'claude-code'

import { countOnce, transcriptParser } from './report'
import type { TranscriptUse } from './report'

const MIB = 1024 * 1024
/** One read of `$.fs.read` returns at most 4 MiB: a bigger transcript is read piece by piece. */
export const READ_CAP = 4 * MIB
/** The most of one transcript read (a longer one is read from its start to this much, then its end is left out). */
export const MAX_FILE_BYTES = 256 * MIB
/** The most transcripts looked at (the newest first), so a machine with years of history stays quick. */
export const MAX_FILES = 40
/** Subagent transcripts have limits of their own (the newest first), so they never push a session out. */
export const MAX_SUBAGENT_FILES = 300
export const MAX_SUBAGENT_BYTES = 256 * MIB
const SUBAGENT_DEPTH = 3

const joinPath = (a: string, b: string): string => (a.endsWith('/') || a.endsWith('\\') ? a + b : `${a}/${b}`)

/** The folder that holds every project's transcripts, from this session's own transcript path; '' when the path does not say. */
export const projectsDirOf = (transcriptPath: string): string => /^(.+[\\/]projects)[\\/][^\\/]+[\\/][^\\/]+$/.exec(transcriptPath)?.[1] ?? ''

/** The same folder guessed from the environment: `CLAUDE_CONFIG_DIR`, else `.claude` in the home folder; '' when neither is known. */
export function projectsDirFrom(env: string | undefined, home: string | undefined, userProfile: string | undefined): string {
  if (env?.trim()) return joinPath(env.trim(), 'projects')
  // On Windows Claude Code goes by USERPROFILE, whatever a shell sets HOME to; elsewhere it is normally unset.
  const h = userProfile?.trim() || home?.trim() || ''
  return h ? joinPath(joinPath(h, '.claude'), 'projects') : ''
}

/** Reads a transcript in pieces of at most 4 MiB, cut at line ends, and feeds each to the parser. */
async function readInPieces($: EngineInterface, path: string, size: number, feed: (text: string) => void): Promise<void> {
  let offset = 0
  let carry = ''
  const end = Math.min(size, MAX_FILE_BYTES)
  while (offset < end) {
    const length = Math.min(READ_CAP, end - offset)
    const text = size <= READ_CAP ? await $.fs.read(path) : await $.fs.read(path, { offset, length })
    if (typeof text !== 'string') return
    offset += length
    const whole = carry + text
    const cut = whole.lastIndexOf('\n')
    if (offset >= end || cut < 0) { feed(whole); carry = ''; continue }
    feed(whole.slice(0, cut))
    carry = whole.slice(cut + 1)
  }
}

type Found = { path: string; id: string; size: number; mtimeMs: number }
const newestFirst = (a: Found, b: Found): number => b.mtimeMs - a.mtimeMs

/** The subagent transcripts of one session changed since `from`. */
async function subagentFiles($: EngineInterface, dir: string, id: string, from: number, depth: number, out: Found[]): Promise<void> {
  let entries: Awaited<ReturnType<EngineInterface['fs']['list']>>
  try { entries = await $.fs.list(dir) } catch { return /* a session without subagents has no such folder */ }
  for (const e of entries) {
    const path = joinPath(dir, e.name)
    if (e.kind === 'dir' && depth > 0) await subagentFiles($, path, id, from, depth - 1, out)
    else if (e.kind === 'file' && e.name.endsWith('.jsonl') && e.mtimeMs >= from) out.push({ path, id, size: e.size, mtimeMs: e.mtimeMs })
  }
}

/** Today's replies of every session, its subagents' included, each reply counted once. `root` is the projects folder. */
export async function readTodayTranscripts(
  $: EngineInterface, root: string, from: number, to: number, log: (what: string, err: unknown) => void = () => undefined,
): Promise<TranscriptUse[]> {
  if (!root) return []
  let projects: Awaited<ReturnType<EngineInterface['fs']['list']>> = []
  try { projects = await $.fs.list(root) } catch (err) { log('transcripts folder not listed', err); return [] }
  const found: Found[] = []
  const folders = new Set<string>()
  for (const p of projects) {
    if (p.kind !== 'dir') continue
    try {
      const dir = joinPath(root, p.name)
      for (const f of await $.fs.list(dir)) {
        const path = joinPath(dir, f.name)
        if (f.kind === 'dir') folders.add(path)
        else if (f.kind === 'file' && f.name.endsWith('.jsonl') && f.mtimeMs >= from) {
          found.push({ path, id: f.name.slice(0, -'.jsonl'.length), size: f.size, mtimeMs: f.mtimeMs })
        }
      }
    } catch (err) { log('project folder skipped', err) }
  }
  const sessions = found.sort(newestFirst).slice(0, MAX_FILES)
  const agents: Found[] = []
  for (const s of sessions) {
    const folder = s.path.slice(0, -'.jsonl'.length)
    if (folders.has(folder)) await subagentFiles($, joinPath(folder, 'subagents'), s.id, from, SUBAGENT_DEPTH, agents)
  }
  let budget = MAX_SUBAGENT_BYTES
  const kept = agents.sort(newestFirst).slice(0, MAX_SUBAGENT_FILES).filter(a => (budget -= a.size) >= 0)

  // The oldest first: where no line says which session made a reply, the first file that holds it gets it.
  const reads: TranscriptUse[] = []
  for (const f of [...sessions.reverse(), ...kept.reverse()]) {
    try {
      const parser = transcriptParser(f.id, from, to)
      await readInPieces($, f.path, f.size, parser.feed)
      reads.push(parser.result())
    } catch (err) { log('transcript skipped', err) }
  }
  return countOnce(reads)
}
