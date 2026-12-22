export type CloudState = 'working' | 'pr' | 'question' | 'silent' | 'done' | 'closed' | 'ended' | 'untracked'

export type CloudRow = {
  /** The hub's track id (for /cloud untrack). */
  id: string
  account: string
  repo: string
  title: string
  /** The session's https link, else its PR's; '' when there is none. */
  url: string
  sessionId: string
  startedEpoch: number
  state: CloudState
  /** Detail shown after the state, e.g. "pushed 3 min ago", "PR #88 · CI running". */
  detail: string
  /** The repo as owner/name, its local clone and the PR number (0 when none): what a deploy check is asked about. */
  slug?: string
  repoRoot?: string
  pr?: number
  /** An open PR: a draft (cloud still at work), or ready = told to the local session as ready to merge (cloud-pilot 1.12+). */
  draft?: boolean
  ready?: boolean
  /** Not ready and untouched for a while: the band no longer says the cloud is at work. */
  quiet?: boolean
  /** Next sessions it suggested that nobody started or dismissed yet. */
  followUps?: number
  /**
   * A merged session's deploy, from the `deployCheck` command: not deployed yet, deployed, or nothing to deploy.
   * Absent when no check is set or it could not tell.
   */
  deploy?: DeployState
}

/** 'unknown': merged, and the deploy check has not answered yet or could not tell: never shown as finished. */
export type DeployState = 'pending' | 'deployed' | 'none' | 'unknown'

declare module 'claude-code' {
  interface PluginState {
    'kit-cloud': { rows: Shaped<CloudRow[]>; expanded: boolean; updatedAt: number; error: string; stale: string; noWaiter: string; ghProblem: string }
  }
}
