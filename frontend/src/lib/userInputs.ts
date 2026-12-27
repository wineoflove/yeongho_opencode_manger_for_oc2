import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'
import { parseQuotedMessage } from '@/lib/quotes'

const PREVIEW_MAX_LENGTH = 200

export interface UserInput {
  id: string
  created: number
  preview: string
}

function previewOf(text: string): string {
  const segments = parseQuotedMessage(text)
  const typed = segments.filter((segment) => segment.type === 'text')
  return (typed.length > 0 ? typed : segments)
    .map((segment) => segment.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PREVIEW_MAX_LENGTH)
}

export function toUserInputs(messages: readonly SessionMessageInfo[]): UserInput[] {
  return messages.flatMap((message) =>
    message.type === 'user' && (message.text.trim() || message.files?.length)
      ? [{ id: message.id, created: message.time.created, preview: previewOf(message.text) }]
      : [],
  )
}

export function mergeUserInputs(all: readonly UserInput[], messages: readonly SessionMessageInfo[]): UserInput[] {
  const first = messages[0]
  if (!first) return []
  return [...all.filter((input) => input.created < first.time.created), ...toUserInputs(messages)]
}
