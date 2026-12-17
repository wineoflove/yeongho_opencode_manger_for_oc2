import { useMemo, type MouseEvent } from 'react'
import { CornerUpLeft } from 'lucide-react'
import { findQuoteRange, parseQuotedMessage } from '@/lib/quotes'
import { showToast } from '@/lib/toast'
import { t } from '@/i18n/translate'

const SOURCE_HIGHLIGHT = 'quote-source'
const SOURCE_HIGHLIGHT_MS = 2500

function jumpToSource(from: HTMLElement, text: string): boolean {
  const sources = Array.from(document.querySelectorAll<HTMLElement>('[data-quote-source]'))
    .filter((source) => source.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING)
    .reverse()
  for (const source of sources) {
    const range = findQuoteRange(source, text)
    if (!range) continue
    range.startContainer.parentElement?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    if (typeof Highlight !== 'undefined' && 'highlights' in CSS) {
      CSS.highlights.set(SOURCE_HIGHLIGHT, new Highlight(range))
      setTimeout(() => CSS.highlights.delete(SOURCE_HIGHLIGHT), SOURCE_HIGHLIGHT_MS)
    }
    return true
  }
  return false
}

/** Renders a sent message, showing quoted reply text as blocks that jump back to their source. */
export function QuotedMessageText({ content }: { content: string }) {
  const segments = useMemo(() => parseQuotedMessage(content), [content])

  if (!segments.some((segment) => segment.type === 'quote')) {
    return <div className="text-sm whitespace-pre-wrap break-words">{content}</div>
  }

  const handleJump = (event: MouseEvent<HTMLButtonElement>, text: string) => {
    event.stopPropagation()
    if (!jumpToSource(event.currentTarget, text)) showToast.info(t('The quoted text is not shown in this session'))
  }

  return (
    <div className="space-y-1.5 text-sm">
      {segments.map((segment, index) =>
        segment.type === 'quote' ? (
          <blockquote key={index} className="border-l-[3px] border-warning pl-2.5 text-muted-foreground">
            <div className="whitespace-pre-wrap break-words">{segment.text}</div>
            <button
              type="button"
              onClick={(event) => handleJump(event, segment.text)}
              className="mt-0.5 flex items-center gap-1 text-[11px] text-info hover:underline"
            >
              <CornerUpLeft className="h-3 w-3" />
              {t('Jump to source')}
            </button>
          </blockquote>
        ) : (
          <div key={index} className="whitespace-pre-wrap break-words">
            {segment.text}
          </div>
        ),
      )}
    </div>
  )
}
