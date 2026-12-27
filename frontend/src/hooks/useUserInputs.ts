import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'
import { listSessionMessages } from '@/api/opencode'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { mergeUserInputs, toUserInputs, type UserInput } from '@/lib/userInputs'

const USER_INPUT_PAGE_LIMIT = 200
const USER_INPUTS_STALE_MS = 5 * 60_000

async function fetchUserInputs(sessionID: string, serverId: string): Promise<UserInput[]> {
  const pagesNewestFirst: UserInput[][] = []
  let cursor: string | undefined
  do {
    const page = await listSessionMessages(
      sessionID,
      { type: 'user', limit: USER_INPUT_PAGE_LIMIT, cursor },
      serverId,
    )
    pagesNewestFirst.push(toUserInputs(page.messages))
    cursor = page.messages.length < USER_INPUT_PAGE_LIMIT ? undefined : page.nextCursor
  } while (cursor)
  return pagesNewestFirst.reverse().flat()
}

interface UseUserInputsOptions {
  sessionID: string | undefined
  messages: readonly SessionMessageInfo[]
  hasOlder: boolean
  enabled: boolean
}

export function useUserInputs({ sessionID, messages, hasOlder, enabled }: UseUserInputsOptions): UserInput[] {
  const serverId = useOpenCodeServerId()
  const { data: all } = useQuery({
    queryKey: ['session-user-inputs', serverId, sessionID],
    queryFn: () => fetchUserInputs(sessionID ?? '', serverId),
    enabled: enabled && hasOlder && Boolean(sessionID),
    staleTime: USER_INPUTS_STALE_MS,
  })
  return useMemo(
    () => (hasOlder && all ? mergeUserInputs(all, messages) : toUserInputs(messages)),
    [all, hasOlder, messages],
  )
}
