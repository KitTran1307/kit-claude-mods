import type { EngineInterface, Register } from 'claude-code'

import { evaluate, loadConfig } from './guard.mjs'

let hasWarned = false

async function judge($: EngineInterface, tool: string, input: Record<string, unknown>): Promise<string> {
  const [cwd, userProfile, unixHome, configDir, configFile, checksUnlock, dataUnlock] = await Promise.all([
    $.session.cwd(),
    $.env.get('USERPROFILE'),
    $.env.get('HOME'),
    $.env.get('CLAUDE_CONFIG_DIR'),
    $.env.get('KIT_SAFETY_CONFIG'),
    $.env.get('KIT_CHECKS_UNLOCK'),
    $.env.get('KIT_DATA_UNLOCK'),
  ])
  const home = userProfile || unixHome || ''
  const env = { CLAUDE_CONFIG_DIR: configDir, KIT_SAFETY_CONFIG: configFile, KIT_CHECKS_UNLOCK: checksUnlock, KIT_DATA_UNLOCK: dataUnlock }
  const cfg = await loadConfig({
    env,
    home,
    read: async path => {
      try {
        return await $.fs.read(path)
      } catch {
        return undefined
      }
    },
  })
  if (cfg.broken.length > 0 && !hasWarned) {
    hasWarned = true
    $.ui.toast(`Safety Net cannot read ${cfg.broken.join(', ')}, so the folders listed there are not protected.`, { timeoutMs: 15_000 })
  }
  return evaluate({ tool_name: tool, tool_input: input, cwd }, cfg, env, {
    home,
    configDir,
    exists: async path => {
      try {
        return await $.fs.exists(path)
      } catch {
        return false
      }
    },
    isDir: async path => {
      try {
        return (await $.fs.stat(path)).kind === 'dir'
      } catch {
        return false
      }
    },
  })
}

export const register: Register = on => {
  // A guard that fails is skipped and the call runs: a fault here must not stop every tool.
  on('tool.call', async ($, e, next) => {
    const { tool, ...input } = e as { tool: string } & Record<string, unknown>
    const reason = await judge($, tool, input)
    return reason ? { deny: reason } : next(e)
  })
}
