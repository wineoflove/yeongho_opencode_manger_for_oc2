import { useState } from 'react'
import { MessageSquare, Quote, X } from 'lucide-react'
import { EMPTY_QUOTES, useComposerQuoteStore } from '@/stores/composerQuoteStore'
import { cn } from '@/lib/utils'
import { t } from '@/i18n/translate'

/** Lists the quotes waiting to be sent with the next prompt and lets the operator edit or remove them. */
export function ComposerQuoteChips({ sessionID }: { sessionID: string }) {
  const quotes = useComposerQuoteStore((state) => state.quotes[sessionID] ?? EMPTY_QUOTES)
  const updateComment = useComposerQuoteStore((state) => state.updateComment)
  const removeQuotes = useComposerQuoteStore((state) => state.removeQuotes)
  const [editingId, setEditingId] = useState<string | null>(null)
  const editing = quotes.find((quote) => quote.id === editingId)

  if (quotes.length === 0) return null

  return (
    <div className="mb-1.5 md:mb-2">
      <div className="flex flex-wrap gap-1.5">
        {quotes.map((quote) => (
          <span
            key={quote.id}
            className={cn(
              'flex max-w-full items-center rounded-md border border-warning/45 bg-warning/15 text-xs',
              editingId === quote.id && 'ring-1 ring-warning',
            )}
          >
            <button
              type="button"
              onClick={() => setEditingId((current) => (current === quote.id ? null : quote.id))}
              title={t('Edit quote comment')}
              className="flex min-w-0 items-center gap-1.5 py-1 pl-2 pr-1"
            >
              <Quote className="h-3 w-3 shrink-0 text-warning" />
              <span className="max-w-48 truncate">{quote.text}</span>
              {quote.comment && <MessageSquare className="h-3 w-3 shrink-0 text-muted-foreground" aria-label={t('Has comment')} />}
            </button>
            <button
              type="button"
              onClick={() => {
                removeQuotes(sessionID, [quote.id])
                if (editingId === quote.id) setEditingId(null)
              }}
              aria-label={t('Remove quote')}
              className="py-1 pl-0.5 pr-1.5 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      {editing && (
        <div className="mt-1.5 rounded-md border border-border bg-muted/50 p-2">
          <div className="mb-1.5 line-clamp-3 whitespace-pre-wrap border-l-[3px] border-warning pl-2 text-xs text-muted-foreground">
            {editing.text}
          </div>
          <textarea
            autoFocus
            value={editing.comment}
            onChange={(event) => updateComment(sessionID, editing.id, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing)) {
                event.preventDefault()
                setEditingId(null)
              }
            }}
            placeholder={t('Add an optional comment...')}
            rows={1}
            className="w-full resize-none rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground placeholder-muted-foreground focus:outline-none [field-sizing:content] max-h-32"
          />
        </div>
      )}
    </div>
  )
}
