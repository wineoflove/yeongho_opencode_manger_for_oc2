import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { QuoteSelectionToolbar } from './QuoteSelectionToolbar'
import { ComposerQuoteChips } from './ComposerQuoteChips'
import { QuotedMessageText } from './QuotedMessageText'
import { useComposerQuoteStore } from '@/stores/composerQuoteStore'

const SESSION = 'ses_quote'

function mountReply(): HTMLElement {
  const container = document.createElement('div')
  container.innerHTML =
    '<div data-quote-source="msg_1" data-quote-time="0"><p id="reply">The new table is created in the production DB.</p></div>'
  document.body.appendChild(container)
  return container
}

function selectReplyText(start: number, end: number) {
  const text = document.getElementById('reply')!.firstChild!
  const range = document.createRange()
  range.setStart(text, start)
  range.setEnd(text, end)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  act(() => {
    document.dispatchEvent(new Event('selectionchange'))
    vi.advanceTimersByTime(200)
  })
}

describe('quote selection', () => {
  let container: HTMLElement

  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ top: 300, bottom: 320, left: 40, right: 200, width: 160, height: 20, x: 40, y: 300 }),
    })
    useComposerQuoteStore.setState({ quotes: {}, submitRequests: {} })
    container = mountReply()
  })

  afterEach(() => {
    vi.useRealTimers()
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
    container.remove()
    window.getSelection()?.removeAllRanges()
  })

  it('quotes the selected reply text into the composer chips', () => {
    render(
      <>
        <QuoteSelectionToolbar sessionID={SESSION} container={container} />
        <ComposerQuoteChips sessionID={SESSION} />
      </>,
    )
    selectReplyText(4, 13)

    fireEvent.click(screen.getByRole('button', { name: 'Quote' }))

    const [quote] = useComposerQuoteStore.getState().quotes[SESSION]
    expect(quote).toMatchObject({ text: 'new table', comment: '', messageId: 'msg_1' })
    expect(screen.queryByRole('toolbar', { name: 'Quote selection' })).toBeNull()
    expect(screen.getByText('new table')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Remove quote' }))
    expect(useComposerQuoteStore.getState().quotes[SESSION]).toEqual([])
  })

  it('adds a comment and asks the composer to send', () => {
    render(<QuoteSelectionToolbar sessionID={SESSION} container={container} />)
    selectReplyText(4, 13)

    fireEvent.click(screen.getByRole('button', { name: 'Quote and comment' }))
    fireEvent.change(screen.getByPlaceholderText('Add an optional comment...'), { target: { value: 'what about rollback?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send quote' }))

    const state = useComposerQuoteStore.getState()
    expect(state.quotes[SESSION][0]).toMatchObject({ text: 'new table', comment: 'what about rollback?' })
    expect(state.submitRequests[SESSION]).toBe(1)
  })

  it('ignores selections outside a reply', () => {
    const outside = document.createElement('p')
    outside.textContent = 'user text'
    container.appendChild(outside)
    render(<QuoteSelectionToolbar sessionID={SESSION} container={container} />)

    const range = document.createRange()
    range.selectNodeContents(outside)
    window.getSelection()!.addRange(range)
    act(() => {
      document.dispatchEvent(new Event('selectionchange'))
      vi.advanceTimersByTime(200)
    })

    expect(screen.queryByRole('toolbar', { name: 'Quote selection' })).toBeNull()
  })
})

describe('QuotedMessageText', () => {
  it('shows quotes as blocks with a jump link and keeps plain messages unchanged', () => {
    const { rerender } = render(
      <QuotedMessageText content={'From the reply at 1:00:00 PM:\n> new table\n\nwhat about rollback?'} />,
    )
    expect(screen.getByText('new table').closest('blockquote')).toBeTruthy()
    expect(screen.getByText('what about rollback?')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Jump to source' })).toBeTruthy()

    rerender(<QuotedMessageText content="plain message" />)
    expect(screen.queryByRole('button', { name: 'Jump to source' })).toBeNull()
    expect(screen.getByText('plain message')).toBeTruthy()
  })
})
