import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// The computer beneath the plugin: its files by path, and every tool answering "ran".
// Windows hands over D:\\home\\u for /home/u.
const plain = (path: string) => path.replace(/^[A-Za-z]:/, '').replace(/\\/g, '/')
function rig(on: On, opts: { files?: Record<string, string>; env?: Record<string, string> } = {}) {
  const seen = { ran: 0, toasts: [] as string[] }
  const files = opts.files ?? {}
  mock.env(on, { HOME: '/home/u', ...opts.env })
  on('session.cwd', () => ({ value: '/home/u/app' }))
  on('fs.read', (_, e) => {
    const text = files[plain(e.path)]
    if (text === undefined) throw new Error(`read ${e.path} failed: ENOENT`)
    return { value: text }
  })
  on('fs.exists', (_, e) => ({ value: files[plain(e.path)] !== undefined }))
  on('ui.toast', (_, e) => {
    seen.toasts.push(String(e.text))
    return { value: undefined }
  })
  on('tool.call', () => {
    seen.ran++
    return { result: 'ran' } as never
  })
  return seen
}
const CONFIG = '/home/u/.claude/kit-safety.json'

for (const tool of ['Bash', 'PowerShell', 'Monitor']) {
  test(`${tool}: a command that loses work is denied and does not run`, async ($, on) => {
    const seen = rig(on)
    const denied = await $.tool.call({ tool, command: 'git stash' } as never)
    expect(JSON.stringify(denied)).toMatch(/git stash is not allowed/)
    expect(seen.ran).toBe(0)
    await $.tool.call({ tool, command: 'git status' } as never)
    expect(seen.ran).toBe(1)
  })
}

test('kit-safety.json protects a folder, read anew at each call', async ($, on) => {
  const files: Record<string, string> = {}
  const seen = rig(on, { files })
  await $.tool.call({ tool: 'Read', file_path: '/home/u/clients/a/x.txt' } as never)
  expect(seen.ran).toBe(1)
  files[CONFIG] = '{"protectedPaths": ["~/clients/a"]}'
  const denied = await $.tool.call({ tool: 'Read', file_path: '/home/u/clients/a/x.txt' } as never)
  expect(JSON.stringify(denied)).toMatch(/protected path/)
  expect(seen.ran).toBe(1)
})

test('protectedDirs keeps existing files, and the unlock lets them change', async ($, on) => {
  const files = { [CONFIG]: '{"protectedDirs": ["checks"]}', '/home/u/app/checks/a.py': 'x' }
  const seen = rig(on, { files })
  await $.tool.call({ tool: 'Bash', command: 'rm checks/a.py' } as never)
  expect(seen.ran).toBe(0)
  await $.tool.call({ tool: 'Bash', command: 'rm src/a.py' } as never)
  expect(seen.ran).toBe(1)
})

test('KIT_CHECKS_UNLOCK=1 opens protectedDirs', async ($, on) => {
  const files = { [CONFIG]: '{"protectedDirs": ["checks"]}', '/home/u/app/checks/a.py': 'x' }
  const seen = rig(on, { files, env: { KIT_CHECKS_UNLOCK: '1' } })
  await $.tool.call({ tool: 'Bash', command: 'rm checks/a.py' } as never)
  expect(seen.ran).toBe(1)
})

test('an unreadable kit-safety.json is named once, and the other rules still hold', async ($, on) => {
  const seen = rig(on, { files: { [CONFIG]: '{"protectedPaths": [' } })
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  await $.tool.call({ tool: 'Bash', command: 'git reset --hard' } as never)
  expect(seen.ran).toBe(1)
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toMatch(/kit-safety\.json/)
})
