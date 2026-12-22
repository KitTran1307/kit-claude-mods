import { expect, test } from 'claude-code/testing'

import { modelLabel } from '../hooks/data'

test('every Claude model reads as a name, any other id as it is', async () => {
  for (const [id, label] of [
    ['claude-fable-5', 'Fable 5'], ['claude-fable-5-1', 'Fable 5.1'], ['claude-mythos-5[1m]', 'Mythos 5'], ['claude-opus-5-6[1m]', 'Opus 5.6'],
    ['us.anthropic.claude-sonnet-5-20270101-v1:0', 'Sonnet 5'], ['claude-3-5-haiku-20241022', 'Haiku 3.5'], ['gpt-6', 'gpt-6'],
  ] as const) expect(modelLabel(id)).toBe(label)
})
