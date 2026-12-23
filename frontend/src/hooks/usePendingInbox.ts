import { useMutation } from '@tanstack/react-query'
import { cancelInbox, updateInboxDelivery } from '@/api/opencode'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { showToast } from '@/lib/toast'
import { t } from '@/i18n/translate'

export function usePendingInboxActions(sessionID: string) {
  const serverId = useOpenCodeServerId()

  const setDelivery = useMutation({
    mutationFn: (input: { inboxID: string; delivery: 'steer' | 'queue' }) =>
      updateInboxDelivery({ sessionID, ...input }, serverId),
    onError: () => showToast.info(t('This message was already delivered or can no longer change')),
  })

  const cancel = useMutation({
    mutationFn: (inboxID: string) => cancelInbox({ sessionID, inboxID }, serverId),
    onError: () => showToast.info(t('This message was already delivered or can no longer change')),
  })

  return {
    setDelivery: (inboxID: string, delivery: 'steer' | 'queue') => setDelivery.mutate({ inboxID, delivery }),
    cancel: (inboxID: string) => cancel.mutate(inboxID),
    isPending: setDelivery.isPending || cancel.isPending,
  }
}
