import { useMutation, useQueryClient } from '@tanstack/react-query'
import { setSessionArchived } from '@/api/opencode'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { invalidateSessionListCaches } from '@/lib/queryInvalidation'
import { showToast } from '@/lib/toast'
import { t } from '@/i18n/translate'

interface SetArchivedInput {
  sessionIDs: readonly string[]
  archived: boolean
  serverId?: string
}

export function useSetSessionsArchived() {
  const routeServerId = useOpenCodeServerId()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ sessionIDs, archived, serverId }: SetArchivedInput) => {
      await Promise.all(
        sessionIDs.map((sessionID) => setSessionArchived(sessionID, archived, serverId ?? routeServerId)),
      )
    },
    onSuccess: (_result, { sessionIDs, archived }) => {
      showToast.success(
        archived
          ? t('Archived {count} session(s)', { count: sessionIDs.length })
          : t('Restored {count} session(s)', { count: sessionIDs.length }),
      )
    },
    onError: (_error, { archived }) => {
      showToast.error(archived ? t('Failed to archive sessions') : t('Failed to restore sessions'))
    },
    onSettled: (_result, _error, { sessionIDs }) => {
      invalidateSessionListCaches(queryClient)
      for (const sessionID of sessionIDs) {
        void queryClient.invalidateQueries({ queryKey: ['opencode', 'session', sessionID] })
      }
    },
  })
}
