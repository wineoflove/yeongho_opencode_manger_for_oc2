import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { MessageSquarePlus, Quote } from 'lucide-react'
import { EMPTY_QUOTES, useComposerQuoteStore } from '@/stores/composerQuoteStore'
import { findQuoteRange, quoteSourceLabel, type ComposerQuote } from '@/lib/quotes'
import { t } from '@/i18n/translate'

const QUOTE_SOURCE_SELECTOR = '[data-quote-source]'
const PENDING_HIGHLIGHT = 'composer-quote'
const TOOLBAR_HEIGHT = 36
const POPOVER_WIDTH = 320
const GAP = 8

interface QuoteSelection {
  text: string
  messageId: string
  source: string
  range: Range
}

interface Placement {
  top: number
  left: number
}

function sourceElementOf(node: Node | null): HTMLElement | null {
  const element = node instanceof HTMLElement ? node : node?.parentElement
  return element?.closest<HTMLElement>(QUOTE_SOURCE_SELECTOR) ?? null
}

function readSelection(container: HTMLElement): QuoteSelection | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const text = selection.toString().trim()
  if (!text) return null
  const source = sourceElementOf(selection.anchorNode)
  if (!source || source !== sourceElementOf(selection.focusNode) || !container.contains(source)) return null
  return {
    text,
    messageId: source.dataset.quoteSource ?? '',
    source: quoteSourceLabel(Number(source.dataset.quoteTime)),
    range: selection.getRangeAt(0).cloneRange(),
  }
}

function placeAbove(range: Range, height: number, width: number): Placement | null {
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  const below = window.matchMedia?.('(pointer: coarse)').matches || rect.top - height - GAP < GAP
  const top = below ? rect.bottom + GAP : rect.top - height - GAP
  const left = Math.min(Math.max(GAP, rect.left), window.innerWidth - width - GAP)
  return { top, left }
}

function supportsHighlights(): boolean {
  return typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && 'highlights' in CSS
}

/** Underlines the source text of every quote waiting in the composer while it is still on screen. */
function usePendingQuoteHighlights(container: HTMLElement | null, quotes: readonly ComposerQuote[]) {
  useEffect(() => {
    if (!container || !supportsHighlights()) return
    let frame = 0
    const paint = () => {
      const ranges = quotes.flatMap((quote) => {
        const source = container.querySelector(`[data-quote-source="${CSS.escape(quote.messageId)}"]`)
        const range = source ? findQuoteRange(source, quote.text) : null
        return range ? [range] : []
      })
      if (ranges.length === 0) CSS.highlights.delete(PENDING_HIGHLIGHT)
      else CSS.highlights.set(PENDING_HIGHLIGHT, new Highlight(...ranges))
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(paint)
    }
    paint()
    const observer = new MutationObserver(schedule)
    observer.observe(container, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      CSS.highlights.delete(PENDING_HIGHLIGHT)
    }
  }, [container, quotes])
}

interface QuoteSelectionToolbarProps {
  sessionID: string
  container: HTMLElement | null
}

/**
 * Offers to quote text selected in a reply into the composer, with or without a comment, as the
 * OpenCode app does. Quotes wait as chips above the prompt until the next message is sent.
 */
export function QuoteSelectionToolbar({ sessionID, container }: QuoteSelectionToolbarProps) {
  const [selection, setSelection] = useState<QuoteSelection | null>(null)
  const [toolbar, setToolbar] = useState<Placement | null>(null)
  const [commenting, setCommenting] = useState<{ selection: QuoteSelection; placement: Placement } | null>(null)
  const [comment, setComment] = useState('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const quotes = useComposerQuoteStore((state) => state.quotes[sessionID] ?? EMPTY_QUOTES)
  const addQuote = useComposerQuoteStore((state) => state.addQuote)
  const requestSubmit = useComposerQuoteStore((state) => state.requestSubmit)

  usePendingQuoteHighlights(container, quotes)

  const refresh = useCallback(() => {
    const next = container ? readSelection(container) : null
    setSelection(next)
    setToolbar(next ? placeAbove(next.range, TOOLBAR_HEIGHT, 260) : null)
  }, [container])

  useEffect(() => {
    if (!container) return
    const schedule = () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(refresh, 120)
    }
    document.addEventListener('selectionchange', schedule)
    container.addEventListener('scroll', refresh, { passive: true })
    window.addEventListener('resize', refresh)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      document.removeEventListener('selectionchange', schedule)
      container.removeEventListener('scroll', refresh)
      window.removeEventListener('resize', refresh)
    }
  }, [container, refresh])

  useEffect(() => {
    setSelection(null)
    setToolbar(null)
    setCommenting(null)
  }, [sessionID])

  const commit = (target: QuoteSelection, quoteComment: string) => {
    addQuote(sessionID, {
      id: crypto.randomUUID(),
      text: target.text,
      comment: quoteComment.trim(),
      source: target.source,
      messageId: target.messageId,
    })
    window.getSelection()?.removeAllRanges()
    setSelection(null)
    setToolbar(null)
  }

  const handleQuote = () => {
    if (selection) commit(selection, '')
  }

  const handleQuoteWithComment = () => {
    if (!selection) return
    const placement = placeAbove(selection.range, 170, POPOVER_WIDTH)
    if (!placement) return
    setComment('')
    setCommenting({ selection, placement })
    setToolbar(null)
  }

  const closeCommenting = () => setCommenting(null)

  const finishComment = (send: boolean) => {
    if (!commenting) return
    commit(commenting.selection, comment)
    setCommenting(null)
    if (send) requestSubmit(sessionID)
  }

  const handleCommentKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeCommenting()
      return
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    finishComment(event.metaKey || event.ctrlKey)
  }

  return createPortal(
    <>
      {toolbar && selection && !commenting && (
        <div
          role="toolbar"
          aria-label={t('Quote selection')}
          style={{ top: toolbar.top, left: toolbar.left }}
          className="fixed z-50 flex gap-0.5 rounded-lg border border-border bg-popover p-1 text-xs shadow-lg"
          onMouseDown={(event) => event.preventDefault()}
        >
          <button
            type="button"
            onClick={handleQuote}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-accent"
          >
            <Quote className="h-3.5 w-3.5" />
            {t('Quote')}
          </button>
          <button
            type="button"
            onClick={handleQuoteWithComment}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-accent"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            {t('Quote and comment')}
          </button>
        </div>
      )}
      {commenting && (
        <div
          role="dialog"
          aria-label={t('Quote and comment')}
          style={{ top: commenting.placement.top, left: commenting.placement.left, width: POPOVER_WIDTH }}
          className="fixed z-50 rounded-lg border border-border bg-popover p-2.5 shadow-xl"
        >
          <div className="mb-2 line-clamp-2 border-l-[3px] border-warning pl-2 text-xs text-muted-foreground">
            {commenting.selection.text}
          </div>
          <textarea
            autoFocus
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            onKeyDown={handleCommentKeyDown}
            placeholder={t('Add an optional comment...')}
            rows={2}
            className="w-full resize-none rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground placeholder-muted-foreground focus:outline-none [field-sizing:content] max-h-40"
          />
          <div className="mt-2 flex justify-end gap-1.5 text-xs">
            <button type="button" onClick={closeCommenting} className="rounded-md px-2.5 py-1 hover:bg-accent">
              {t('Cancel')}
            </button>
            <button
              type="button"
              onClick={() => finishComment(false)}
              className="rounded-md border border-border px-2.5 py-1 hover:bg-accent"
            >
              {t('Done')}
            </button>
            <button
              type="button"
              onClick={() => finishComment(true)}
              className="rounded-md bg-warning px-2.5 py-1 font-semibold text-warning-foreground hover:bg-warning/90"
            >
              {t('Send quote')}
            </button>
          </div>
        </div>
      )}
    </>,
    document.body,
  )
}
