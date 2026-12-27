import { describe, expect, it } from 'vitest'
import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'
import { mergeUserInputs, toUserInputs } from './userInputs'

function user(id: string, created: number, text: string): SessionMessageInfo {
  return { id, type: 'user', text, time: { created } }
}

function notice(id: string, created: number): SessionMessageInfo {
  return { id, type: 'synthetic', text: 'notice', time: { created } }
}

describe('user inputs', () => {
  it('previews typed text on one line and leaves quoted replies out', () => {
    const inputs = toUserInputs([
      user('m1', 1, 'From the reply at 1:00:00 PM:\n> quoted text\n\nfix\n  this'),
      notice('m2', 2),
      { ...user('m3', 3, ''), files: [{ data: '', mime: 'image/png', source: { type: 'inline' } }] },
      user('m4', 4, '  '),
      user('m5', 5, 'From the reply at 1:00:00 PM:\n> only a quote'),
    ])
    expect(inputs).toEqual([
      { id: 'm1', created: 1, preview: 'fix this' },
      { id: 'm3', created: 3, preview: '' },
      { id: 'm5', created: 5, preview: 'only a quote' },
    ])
  })

  it('adds only inputs sent before the loaded transcript, even when it holds no input', () => {
    const all = toUserInputs([user('m1', 1, 'one'), user('m3', 3, 'reverted')])
    expect(mergeUserInputs(all, [notice('a2', 2)]).map((input) => input.id)).toEqual(['m1'])
    expect(
      mergeUserInputs(all, [notice('a2', 2), user('m4', 4, 'new')]).map((input) => input.id),
    ).toEqual(['m1', 'm4'])
  })
})
