// The plain parts of what Quota Coach draws: colours, the tip's sentence, the card's rows, the card and report as plain text.
// (The trees themselves are drawn in register.tsx: JSX is only available in the hooks module.)
import { fmtPoints, fmtTokens, wholeMinutes } from './calc'
import type { Estimate, Tip, Why } from './calc'
import type { Strings } from './i18n'
import { lineText } from './report'
import type { Line } from './report'
import { prettyModel, tierLabel, tierOf } from './model'


// Tokyo Night, as the other bands of this marketplace.
export const C = {
  dark: '#16161e', hl: '#292e42', hl2: '#3b4261', comment: '#8a93bd', fg: '#c0caf5',
  blue: '#7aa2f7', cyan: '#a6e3ff', magenta: '#d4bcff', orange: '#ff9e64',
  yellow: '#e0af68', green: '#9ece6a', teal: '#73daca', red: '#ffa3b5',
} as const

/** The tip's sentence. */
export function tipText(t: Strings, tip: Tip, model: string): string {
  switch (tip.kind) {
    case 'context': return t.tipContext(tip.pct, tip.savePct)
    case 'agents': return t.tipAgents(tip.count)
    case 'cache': return t.tipCache(tip.idleMin, fmtTokens(tip.tokens))
    case 'model': return t.tipModel(prettyModel(model) || tierLabel(tip.tier))
  }
}


export type TipHandlers = { onAction: (() => void) | null; actionLabel: string; onWhy: () => void; onDismiss: () => void }
export type WhyHandlers = { onCompact: () => void; onSonnet: () => void; onClose: () => void }
export type EstimateView = { est: Estimate; fivePct: number; model: string; ctxTokens: number; cold: boolean }

export type WhyRow = { name: string; value: string; note: string; hot: boolean }

/** The card's cost of the last turn, next to its title. */
export const whyCostText = (t: Strings, w: Why): string =>
  t.whyCost(w.lastTurnPct === null ? null : fmtPoints(w.lastTurnPct), w.avgTurnPct === null ? null : fmtPoints(w.avgTurnPct))

function modelNote(t: Strings, w: Why): string {
  if (tierOf(w.model) === 'other') return ''
  if (!w.canSwitch) return t.modelNoteCheap
  const note = t.modelNote(Math.round(w.timesSonnet * 10) / 10)
  return w.switchDropsCache ? `${note} ${t.modelNoteSwitch}` : note
}

/** The card's rows: one per cause, with a short reason. */
export function whyRows(t: Strings, w: Why): WhyRow[] {
  return [
    {
      name: t.rowContext,
      value: w.ctxTokens !== null && w.window !== null ? t.contextValue(fmtTokens(w.ctxTokens), fmtTokens(w.window), String(Math.round(w.ctxPct ?? 0))) : t.contextUnknown,
      note: w.ctxTokens !== null ? t.contextNote(fmtTokens(w.ctxTokens)) : '',
      hot: (w.ctxPct ?? 0) >= 70,
    },
    { name: t.rowModel, value: prettyModel(w.model) || '?', note: modelNote(t, w), hot: w.canSwitch },
    { name: t.rowAgents, value: t.agentsValue(w.agentsRunning, w.agentsLastTurn), note: w.agentsRunning + w.agentsLastTurn > 0 ? t.agentsNote : '', hot: w.agentsRunning >= 3 },
    {
      name: t.rowCache,
      value: w.cache.state === 'warm' ? t.cacheWarm(Math.max(1, wholeMinutes(w.cache.leftMs))) : w.cache.state === 'cold' ? t.cacheCold(wholeMinutes(w.cache.idleMs)) : t.cacheUnknown,
      note: w.cache.state === 'warm' ? t.cacheNoteWarm : w.cache.state === 'cold' ? t.cacheNoteCold : '',
      hot: w.cache.state === 'cold',
    },
    ...(w.lastTurn ? [{ name: t.rowTurn, value: t.turnValue(w.lastTurn.steps, fmtTokens(w.lastTurn.tokens)), note: '', hot: false }] : []),
  ]
}

/** The card as the command prints it where nothing draws. */
export const whyPlain = (t: Strings, w: Why, noWindow: boolean): string => [
  `${t.whyTitle}  ${whyCostText(t, w)}`,
  ...(noWindow ? [t.whyUnknown] : []),
  ...whyRows(t, w).flatMap(r => [`${r.name.padEnd(10)} ${r.value}`, ...(r.note ? [`  ${r.note}`] : [])]),
].join('\n')

export const reportPlain = (lines: readonly Line[]): string => lines.map(lineText).join('\n')
