import { describe, expect, it } from 'vitest'
import { findQuoteRange, formatQuote, formatQuotedPrompt, parseQuotedMessage, type ComposerQuote } from './quotes'

const quote = (text: string, comment = ''): ComposerQuote => ({
  id: text,
  text,
  comment,
  source: 'the reply at 12:57:03 PM',
  messageId: 'msg_1',
})

describe('formatQuote', () => {
  it('writes a From line, quoted lines and the comment', () => {
    expect(formatQuote(quote('first\n\nsecond', ' why? '))).toBe(
      'From the reply at 12:57:03 PM:\n> first\n>\n> second\n\nwhy?',
    )
  })

  it('omits an empty comment', () => {
    expect(formatQuote(quote('only'))).toBe('From the reply at 12:57:03 PM:\n> only')
  })
})

describe('formatQuotedPrompt', () => {
  it('puts quotes before the prompt text and skips empty text', () => {
    expect(formatQuotedPrompt([quote('a'), quote('b', 'note')], '  more  ')).toBe(
      'From the reply at 12:57:03 PM:\n> a\n\nFrom the reply at 12:57:03 PM:\n> b\n\nnote\n\nmore',
    )
    expect(formatQuotedPrompt([quote('a')], '')).toBe('From the reply at 12:57:03 PM:\n> a')
  })
})

describe('parseQuotedMessage', () => {
  it('round-trips quotes, comments and trailing text', () => {
    const content = formatQuotedPrompt([quote('line 1\nline 2', 'note')], 'tail')
    expect(parseQuotedMessage(content)).toEqual([
      { type: 'quote', source: 'the reply at 12:57:03 PM', text: 'line 1\nline 2' },
      { type: 'text', text: 'note\n\ntail' },
    ])
  })

  it('keeps plain text and a From line without quoted lines as text', () => {
    expect(parseQuotedMessage('From me:\nhello')).toEqual([{ type: 'text', text: 'From me:\nhello' }])
  })
})

describe('findQuoteRange', () => {
  it('matches text across elements regardless of whitespace', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>Alpha <b>beta</b></p><p>gamma delta</p>'
    const range = findQuoteRange(root, 'beta\ngamma')
    expect(range?.toString()).toBe('betagamma')
    expect(findQuoteRange(root, 'missing')).toBeNull()
  })
})
