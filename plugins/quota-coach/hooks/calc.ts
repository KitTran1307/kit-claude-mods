// The numbers behind the tips, the "why" card and the pre-send estimate. Every function here is pure: no engine, no clock.
import { cacheReadWeight, isStrong, tierOf, tierWeight } from './model'
import type { CacheStamp, Calibration, Tier, TurnStat } from '../types'

export type { CacheStamp, Calibration, TurnStat }

export const MINUTE_MS = 60_000
export const CACHE_TTL_5M_MS = 5 * MINUTE_MS
export const CACHE_TTL_1H_MS = 60 * MINUTE_MS

// ---------- what a turn used ----------
/** The token counts of a turn as the engine reports them (a subset of its TurnUsage). */
export type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  ephemeral_1h_input_tokens?: number
  model?: string
}

/** Relative weight of each kind of token (list-price ratios, plain input = 1); a cache read's depends on the model. */
export const TOKEN_WEIGHT = { input: 1, cacheWrite: 1.25, cacheWrite1h: 2, output: 5 } as const

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/** A turn's use in Sonnet-equivalent weighted tokens: cheap cache reads count little, writes and output count more. */
export function weighted(u: Usage): number {
  const writes = n(u.cache_creation_input_tokens)
  const hour = Math.min(writes, n(u.ephemeral_1h_input_tokens))
  const raw =
    n(u.input_tokens) * TOKEN_WEIGHT.input + n(u.cache_read_input_tokens) * cacheReadWeight(u.model) +
    (writes - hour) * TOKEN_WEIGHT.cacheWrite + hour * TOKEN_WEIGHT.cacheWrite1h + n(u.output_tokens) * TOKEN_WEIGHT.output
  return raw * tierWeight(u.model)
}

/** All tokens a turn touched, for display (input, cache and output together). */
export const totalTokens = (u: Usage): number =>
  n(u.input_tokens) + n(u.output_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens)

// ---------- the prompt cache ----------
export type CacheInfo = { state: 'warm' | 'cold' | 'unknown'; idleMs: number; leftMs: number; ttlMs: number; recache?: number }

/** The cache as the engine reports it; null when nothing is cached. */
export function engineStamp(p: { expiresAt?: number; ttl: string; recacheTokens?: number }): CacheStamp | null {
  if (typeof p.expiresAt !== 'number') return null
  const ttlMs = p.ttl === '1h' ? CACHE_TTL_1H_MS : CACHE_TTL_5M_MS
  return { at: p.expiresAt - ttlMs, ttlMs, ...(typeof p.recacheTokens === 'number' ? { recache: p.recacheTokens } : {}) }
}

/** The cache stamp of a finished reply, for a Claude Code that does not report the cache: it lives 1 hour when the reply wrote 1-hour entries, 5 minutes when it wrote 5-minute ones, and as long as before when it only read. */
export function stampOf(u: Usage | undefined, at: number, previous?: CacheStamp | null): CacheStamp | null {
  if (!u) return previous ?? null
  if (n(u.ephemeral_1h_input_tokens) > 0) return { at, ttlMs: CACHE_TTL_1H_MS }
  // A reply that wrote nothing only read the cache: it keeps the life of the entry it read.
  if (n(u.cache_creation_input_tokens) === 0 && previous) return { at, ttlMs: previous.ttlMs }
  return { at, ttlMs: CACHE_TTL_5M_MS }
}

export function cacheInfo(stamp: CacheStamp | null | undefined, now: number): CacheInfo {
  if (!stamp || !Number.isFinite(stamp.at) || now <= 0) return { state: 'unknown', idleMs: 0, leftMs: 0, ttlMs: 0 }
  const idleMs = Math.max(0, now - stamp.at)
  const leftMs = stamp.ttlMs - idleMs
  const rest = { idleMs, ttlMs: stamp.ttlMs, ...(stamp.recache === undefined ? {} : { recache: stamp.recache }) }
  return leftMs > 0 ? { state: 'warm', leftMs, ...rest } : { state: 'cold', leftMs: 0, ...rest }
}

// ---------- calibration ----------

export const NO_CALIBRATION_VALUE: Calibration = { pct: 0, weighted: 0, turns: 0 }

/** Points of the 5-hour window that must have moved, and turns that must have run, before an estimate is shown. */
export const MIN_POINTS = 3
export const MIN_TURNS = 3

/** Adds a turn to the totals: the weighted tokens it spent and the points it moved. With no measured points it teaches nothing. */
export function addTurn(c: Calibration, spent: number, points: number | null): Calibration {
  if (points === null || !(spent > 0)) return c
  return { pct: c.pct + points, weighted: c.weighted + spent, turns: c.turns + 1 }
}

/** The 5-hour percentage while its window is still open; null once the window's reset time has passed (the number is old). */
export function livePct(pct: number | null, resetsAt: string | null, now: number): number | null {
  if (pct === null) return null
  const end = resetsAt ? Date.parse(resetsAt) : NaN
  return Number.isFinite(end) && end <= now ? null : pct
}

/** The parts of the 5-hour window named `resetsAt` that turns of any session were credited with: apart, in percent. */
export type Counted = { resetsAt: string; spans: Array<[from: number, to: number]> }

/** What the store holds as `Counted`; null when it is of another shape. */
export function countedFrom(raw: unknown): Counted | null {
  const c = raw as Partial<Counted> | null | undefined
  if (!c || typeof c.resetsAt !== 'string' || !Array.isArray(c.spans)) return null
  return { resetsAt: c.resetsAt, spans: c.spans.filter(s => Array.isArray(s) && Number.isFinite(s[0]) && Number.isFinite(s[1])) }
}

/**
 * The points a turn is credited with. The 5-hour percentage belongs to the account, so with two sessions open each sees
 * the other's spending move it: a turn gets the part of its rise no other turn was credited with, and only what it gets is
 * marked as counted. Without a baseline nobody can say whose the rise was: it stays open to a turn that saw it whole.
 */
export function credit(base: number | null, after: number | null, resetsAt: string | null, counted: Counted | null): { points: number; counted: Counted | null } {
  if (base === null || after === null || !(after > base)) return { points: 0, counted }
  if (resetsAt === null) return { points: after - base, counted }
  const spans = counted?.resetsAt === resetsAt ? counted.spans : []
  const taken = spans.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(to, after) - Math.max(from, base)), 0)
  const touches = ([from, to]: [number, number]): boolean => to >= base && from <= after
  const joined = spans.filter(touches)
  const span: [number, number] = [Math.min(base, ...joined.map(s => s[0])), Math.max(after, ...joined.map(s => s[1]))]
  return { points: Math.max(0, after - base - taken), counted: { resetsAt, spans: [...spans.filter(s => !touches(s)), span] } }
}

export const isCalibrated = (c: Calibration): boolean => c.turns >= MIN_TURNS && c.pct >= MIN_POINTS && c.weighted > 0

/** Percentage points of the 5-hour window per weighted token; null until calibrated. */
export const rateOf = (c: Calibration): number | null => (isCalibrated(c) ? c.pct / c.weighted : null)

// ---------- the pre-send estimate ----------

/** The most recent turns kept for averages. */
export const KEEP_TURNS = 8

const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

/** What the next turn is expected to use, in weighted tokens, from the context size, the cache and what recent turns looked like. */
export function expectedWeighted(ctxTokens: number, recent: readonly TurnStat[], cache: CacheInfo, model: string): number {
  const steps = Math.max(1, Math.round(avg(recent.slice(-5).map(t => t.steps)) || 1))
  const output = avg(recent.slice(-5).map(t => t.output))
  const read = cacheReadWeight(model)
  const write = cache.ttlMs === CACHE_TTL_1H_MS ? TOKEN_WEIGHT.cacheWrite1h : TOKEN_WEIGHT.cacheWrite
  const reads = ctxTokens * ((cache.state === 'cold' ? write : read) + read * (steps - 1))
  return (reads + output * TOKEN_WEIGHT.output) * tierWeight(model)
}

export type Estimate = { low: number; mid: number; high: number; coldExtra: number }

/** The uncertainty: one point of rounding on the measured total, plus a fifth for how much turns differ. */
export const uncertainty = (c: Calibration): number => Math.min(0.8, 0.2 + 1 / Math.max(1, c.pct))

/** The share of the 5-hour window the next turn is expected to use; null until the rate is calibrated or without a context size. */
export function estimateTurn(
  c: Calibration, ctxTokens: number | null, recent: readonly TurnStat[], cache: CacheInfo, model: string,
): Estimate | null {
  const rate = rateOf(c)
  if (rate === null || ctxTokens === null || ctxTokens <= 0) return null
  const mid = rate * expectedWeighted(ctxTokens, recent, cache, model)
  const u = uncertainty(c)
  const warm = rate * expectedWeighted(ctxTokens, recent, { ...cache, state: 'warm' }, model)
  const cold = rate * expectedWeighted(ctxTokens, recent, { ...cache, state: 'cold' }, model)
  return { low: mid * (1 - u), mid, high: mid * (1 + u), coldExtra: Math.max(0, cold - warm) }
}

// ---------- tips ----------
export type Tip =
  | { kind: 'context'; pct: number; savePct: number }
  | { kind: 'agents'; count: number }
  | { kind: 'cache'; idleMin: number; tokens: number }
  | { kind: 'model'; tier: Tier }

export type TipFacts = {
  ctxPct: number | null
  ctxTokens: number | null
  window: number | null
  model: string
  agentsRunning: number
  cache: CacheInfo
  recent: readonly TurnStat[]
  contextThreshold: number
}

/** After a compaction the context is roughly a summary: at least 15k tokens, or 8% of the window. */
export function compactSavingPct(tokens: number, window: number): number {
  const after = Math.max(15_000, 0.08 * window)
  if (!(tokens > after * 1.5)) return 0
  return Math.min(90, Math.floor(((1 - after / tokens) * 100) / 5) * 5)
}

/** A cold cache on a context this big is worth a word: re-reading it is not discounted. */
export const BIG_CONTEXT_TOKENS = 50_000
/** Up to this size a model switch re-reads little; above it, dropping a warm cache costs more than light work saves. */
export const CHEAP_SWITCH_TOKENS = 20_000
export const MANY_AGENTS = 3
const LIGHT = { turns: 3, steps: 3, output: 1200 } as const

/** Whether the last turns were light work: few steps, short answers, no subagents. */
export function isLightWork(recent: readonly TurnStat[]): boolean {
  const last = recent.slice(-LIGHT.turns)
  return last.length >= LIGHT.turns && last.every(t => t.steps <= LIGHT.steps && t.output <= LIGHT.output && t.subagents === 0)
}

/** Whether a model switch now throws away a warm cache worth keeping (each model has its own). */
const switchDropsCache = (f: TipFacts): boolean => f.cache.state === 'warm' && (f.ctxTokens ?? 0) >= CHEAP_SWITCH_TOKENS

/** Every tip that applies now, most useful first. */
export function activeTips(f: TipFacts): Tip[] {
  const tips: Tip[] = []
  if (f.ctxPct !== null && f.ctxPct >= f.contextThreshold && f.ctxTokens !== null && f.window !== null) {
    const savePct = compactSavingPct(f.ctxTokens, f.window)
    if (savePct > 0) tips.push({ kind: 'context', pct: Math.round(f.ctxPct), savePct })
  }
  if (f.agentsRunning >= MANY_AGENTS) tips.push({ kind: 'agents', count: f.agentsRunning })
  if (f.cache.state === 'cold' && f.ctxTokens !== null && f.ctxTokens >= BIG_CONTEXT_TOKENS) {
    tips.push({ kind: 'cache', idleMin: Math.floor(f.cache.idleMs / MINUTE_MS), tokens: f.cache.recache ?? f.ctxTokens })
  }
  if (isStrong(f.model) && isLightWork(f.recent) && !switchDropsCache(f)) tips.push({ kind: 'model', tier: tierOf(f.model) })
  return tips
}

/** The tip to show: the first one not dismissed. */
export const pickTip = (active: readonly Tip[], dismissed: readonly string[]): Tip | null =>
  active.find(t => !dismissed.includes(t.kind)) ?? null

/** A dismissal lasts while its tip keeps applying; once it stops applying (compacted, finished) the tip may come back. */
export const rearm = (dismissed: readonly string[], active: readonly Tip[]): string[] =>
  dismissed.filter(k => active.some(t => t.kind === k))

// ---------- the "why" card ----------
export type Why = {
  ctxTokens: number | null
  ctxPct: number | null
  window: number | null
  model: string
  /** How many times as much as Sonnet a unit of work on the model uses; 1 for Sonnet and unknown models. */
  timesSonnet: number
  agentsRunning: number
  agentsLastTurn: number
  /** Share of the 5-hour window the last turn used (measured, or estimated from the calibrated rate), or null. */
  lastTurnPct: number | null
  /** What the last turn did: model steps, tokens and the size of its answer; null before the first turn. */
  lastTurn: { steps: number; tokens: number } | null
  /** Average of the recent turns at the calibrated rate, or null. */
  avgTurnPct: number | null
  cache: CacheInfo
  savePct: number
  /** Whether a cheaper model would help: the model is a strong one. */
  canSwitch: boolean
  /** Whether switching now re-reads the conversation at full price. */
  switchDropsCache: boolean
}

/** A measured share this many times the estimate is mostly somebody else's use. */
const OUTLIER = 3

export function whyOf(f: TipFacts, c: Calibration, last: TurnStat | null): Why {
  const rate = rateOf(c)
  const estimated = last && rate !== null ? Math.min(rate * last.spent, last.rise ?? Infinity) : null
  const measured = last?.pct || null
  return {
    ctxTokens: f.ctxTokens,
    ctxPct: f.ctxPct,
    window: f.window,
    model: f.model,
    timesSonnet: tierWeight(f.model),
    agentsRunning: f.agentsRunning,
    agentsLastTurn: last?.subagents ?? 0,
    lastTurnPct: measured !== null && (estimated === null || measured <= OUTLIER * estimated) ? measured : estimated,
    lastTurn: last ? { steps: last.steps, tokens: last.tokens } : null,
    avgTurnPct: rate !== null && f.recent.length > 0 ? rate * avg(f.recent.map(t => t.spent)) : null,
    cache: f.cache,
    savePct: f.ctxTokens !== null && f.window !== null ? compactSavingPct(f.ctxTokens, f.window) : 0,
    canSwitch: isStrong(f.model),
    switchDropsCache: switchDropsCache(f),
  }
}

// ---------- formatting ----------
/** 156000 -> 156k, 1250000 -> 1.3M, 5661200000 -> 5.7B, 900 -> 900. */
export function fmtTokens(t: number): string {
  if (!Number.isFinite(t) || t < 0) return '0'
  if (t >= 999_950_000) return `${(t / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`
  if (t >= 999_500) return `${(t / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (t >= 10_000) return `${Math.round(t / 1000)}k`
  if (t >= 1000) return `${(t / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(Math.round(t))
}

/** A share of the window: under half a point is "<1", else whole points ("3"). */
export const fmtPoints = (p: number): string => (!Number.isFinite(p) || p < 0.5 ? '<1' : String(Math.round(p)))

/** The low end of a range: under half a point is "0". */
export const fmtLow = (p: number): string => (!Number.isFinite(p) || p < 0.5 ? '0' : String(Math.round(p)))

/** Minutes as "7 min" is the strings' job; this gives whole minutes, at least 0. */
export const wholeMinutes = (ms: number): number => Math.max(0, Math.floor(ms / MINUTE_MS))

/** A bar of `width` cells for value/max. */
export function bar(value: number, max: number, width: number): { on: string; off: string } {
  const cells = max > 0 && value > 0 ? Math.max(1, Math.min(width, Math.round((value / max) * width))) : 0
  return { on: '▬'.repeat(cells), off: '▭'.repeat(width - cells) }
}
