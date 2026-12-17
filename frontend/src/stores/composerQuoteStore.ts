import { create } from 'zustand'
import type { ComposerQuote } from '@/lib/quotes'

interface ComposerQuoteStore {
  quotes: Record<string, ComposerQuote[]>
  submitRequests: Record<string, number>
  addQuote: (sessionID: string, quote: ComposerQuote) => void
  updateComment: (sessionID: string, id: string, comment: string) => void
  removeQuotes: (sessionID: string, ids: readonly string[]) => void
  requestSubmit: (sessionID: string) => void
}

export const EMPTY_QUOTES: readonly ComposerQuote[] = []

export const useComposerQuoteStore = create<ComposerQuoteStore>((set) => ({
  quotes: {},
  submitRequests: {},
  addQuote: (sessionID, quote) =>
    set((state) => ({
      quotes: { ...state.quotes, [sessionID]: [...(state.quotes[sessionID] ?? []), quote] },
    })),
  updateComment: (sessionID, id, comment) =>
    set((state) => ({
      quotes: {
        ...state.quotes,
        [sessionID]: (state.quotes[sessionID] ?? []).map((quote) => (quote.id === id ? { ...quote, comment } : quote)),
      },
    })),
  removeQuotes: (sessionID, ids) =>
    set((state) => ({
      quotes: {
        ...state.quotes,
        [sessionID]: (state.quotes[sessionID] ?? []).filter((quote) => !ids.includes(quote.id)),
      },
    })),
  requestSubmit: (sessionID) =>
    set((state) => ({
      submitRequests: { ...state.submitRequests, [sessionID]: (state.submitRequests[sessionID] ?? 0) + 1 },
    })),
}))
