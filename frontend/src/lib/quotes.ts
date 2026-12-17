export interface ComposerQuote {
  id: string
  text: string
  comment: string
  source: string
  messageId: string
}

export type QuotedMessageSegment =
  | { type: 'quote'; source: string; text: string }
  | { type: 'text'; text: string }

const QUOTE_HEADER = /^From (.+):$/

/** Names the reply a quote came from, in the form the model and the sent message show. */
export function quoteSourceLabel(timestamp: number): string {
  return `the reply at ${new Date(timestamp).toLocaleTimeString('en-US')}`
}

/** Formats one quote as the OpenCode app does: a `From` line, `>` lines, then the optional comment. */
export function formatQuote(quote: Pick<ComposerQuote, 'text' | 'comment' | 'source'>): string {
  const comment = quote.comment.trim()
  return [
    `From ${quote.source}:`,
    ...quote.text.split('\n').map((line) => (line ? `> ${line}` : '>')),
    ...(comment ? ['', comment] : []),
  ].join('\n')
}

/** Prepends the quotes to the prompt text, separated by blank lines. */
export function formatQuotedPrompt(quotes: readonly ComposerQuote[], text: string): string {
  return [...quotes.map(formatQuote), text.trim()].filter(Boolean).join('\n\n')
}

/** Splits a sent message into quote blocks and the text between them. */
export function parseQuotedMessage(content: string): QuotedMessageSegment[] {
  const lines = content.split('\n')
  const segments: QuotedMessageSegment[] = []
  let text: string[] = []

  const flushText = () => {
    const value = text.join('\n').trim()
    if (value) segments.push({ type: 'text', text: value })
    text = []
  }

  for (let index = 0; index < lines.length; index++) {
    const header = QUOTE_HEADER.exec(lines[index])
    if (!header || !lines[index + 1]?.startsWith('>')) {
      text.push(lines[index])
      continue
    }
    const quoted: string[] = []
    while (lines[index + 1]?.startsWith('>')) {
      index++
      quoted.push(lines[index].replace(/^> ?/, ''))
    }
    flushText()
    segments.push({ type: 'quote', source: header[1], text: quoted.join('\n') })
  }
  flushText()
  return segments
}

/**
 * Finds the DOM range inside `root` whose text matches `text`, ignoring whitespace differences
 * because a selection's text inserts line breaks between blocks that the DOM text nodes lack.
 */
export function findQuoteRange(root: Node, text: string): Range | null {
  const target = text.replace(/\s+/g, '')
  if (!target) return null

  const positions: Array<{ node: Text; offset: number }> = []
  let compact = ''
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const data = node.data
    for (let offset = 0; offset < data.length; offset++) {
      if (/\s/.test(data[offset])) continue
      compact += data[offset]
      positions.push({ node, offset })
    }
  }

  const start = compact.indexOf(target)
  if (start < 0) return null
  const first = positions[start]
  const last = positions[start + target.length - 1]
  const range = document.createRange()
  range.setStart(first.node, first.offset)
  range.setEnd(last.node, last.offset + 1)
  return range
}
