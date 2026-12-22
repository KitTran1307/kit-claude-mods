// Model names: which family a model id belongs to, how much more or less a turn on it uses of the plan, a readable name.
// The ratios are rough list-price ratios, only ever shown as "about" and used to scale a measured rate between models.

import type { Tier } from '../types'

export type { Tier }

const FAMILY = /(opus|sonnet|haiku|fable|mythos)/i

export function tierOf(model: string | null | undefined): Tier {
  return (FAMILY.exec(model ?? '')?.[1]?.toLowerCase() as Tier | undefined) ?? 'other'
}

/** Major and minor version in a model id (`claude-opus-4-5`, `claude-3-opus-20240229`, `claude-sonnet-5-5[1m]`); null when there is none. */
export function versionOf(model: string): { major: number; minor: number } | null {
  const id = model.toLowerCase().replace(/\[.*?\]/g, '')
  const after = /(?:opus|sonnet|haiku|fable|mythos)-(\d{1,2})(?!\d)(?:[-.](\d{1,2})(?!\d))?/.exec(id)
  const before = /claude-(\d{1,2})(?:[-.](\d{1,2})(?!\d))?-(?:opus|sonnet|haiku|fable|mythos)/.exec(id)
  const hit = after ?? before
  if (!hit) return null
  return { major: Number(hit[1]), minor: hit[2] === undefined ? 0 : Number(hit[2]) }
}

/** Whether a model id is at least this version; an id with no version (an alias) is the newest. */
const isFrom = (model: string, major: number, minor: number): boolean => {
  const v = versionOf(model)
  return v === null || v.major > major || (v.major === major && v.minor >= minor)
}

/**
 * How much of the plan one unit of work on this model uses, by list price, the current Sonnet = 1. Every Sonnet counts
 * as 1, so the card never compares Sonnet with itself; an unknown model does too.
 */
export function tierWeight(model: string | null | undefined): number {
  const id = model ?? ''
  switch (tierOf(id)) {
    case 'fable': case 'mythos': return isFrom(id, 5, 2) ? 4 : 5
    case 'opus': return isFrom(id, 5, 5) ? 2 : isFrom(id, 4, 5) ? 2.5 : 7.5
    case 'haiku': return isFrom(id, 5, 5) ? 0.05 : 0.5
    default: return 1
  }
}

/** The price of a token read from the cache, plain input = 1. */
export function cacheReadWeight(model: string | null | undefined): number {
  const id = model ?? ''
  switch (tierOf(id)) {
    case 'fable': case 'mythos': return isFrom(id, 5, 1) ? 0.025 : 0.1
    case 'opus': case 'sonnet': return isFrom(id, 5, 5) ? 0.05 : 0.1
    default: return 0.1
  }
}

/** A model that costs clearly more than Sonnet: switching down would save. */
export const isStrong = (model: string | null | undefined): boolean => ['opus', 'fable', 'mythos'].includes(tierOf(model))

const NAMES: Record<Tier, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable', mythos: 'Mythos', other: '' }

/** `claude-opus-5-5` becomes `Opus 5.5`; an id with no family stays as it is (cut at 24 characters). */
export function prettyModel(model: string | null | undefined): string {
  const id = (model ?? '').trim()
  if (!id) return ''
  const tier = tierOf(id)
  if (tier === 'other') return id.length > 24 ? id.slice(0, 23) + '…' : id
  const v = versionOf(id)
  if (!v) return NAMES[tier]
  return `${NAMES[tier]} ${v.major}${v.minor ? `.${v.minor}` : ''}`
}

/** The family name for a report row (`Opus`, `Sonnet`); other models keep their id. */
export const tierLabel = (tier: Tier, fallback = ''): string => (tier === 'other' ? fallback || '?' : NAMES[tier])
