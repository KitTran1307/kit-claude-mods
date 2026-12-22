import { expect, mock, test } from 'claude-code/testing'

test('/graphite doctor prints the full command for the Windows Terminal script', async ($, on) => {
  mock.store(on)
  on('session.info', () => ({ value: { platform: 'windows' } }) as never)
  on('session.version', () => ({ value: { version: '2.1.354', base: '2.1.354' } }) as never)
  on('fs.exists', () => ({ value: true }))
  const said = await $.command.run({ command: 'graphite', args: 'doctor' } as never)
  expect((said as { text: string }).text).toMatch(/run: python "[^"]+kit-graphite\\terminal\\add-to-windows-terminal\.py"/)
})
