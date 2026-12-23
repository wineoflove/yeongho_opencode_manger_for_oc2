import { useCallback, useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSessionViews, markSessionViewed } from '@/api/sessionViews'
import { useSessionStatusForSession } from '@/stores/sessionStatusStore'
import type { Session } from '@/api/types'
import type { SessionView, SessionViews } from '@opencode-manager/shared/schemas'
import { isSessionUnread, type SessionAttentionRecord } from '@/stores/sessionAttentionStore'

export const SESSION_VIEWS_QUERY_KEY = ['session-views'] as const

const IDLE_MARK_DELAY_MS = 1500

export function useSessionViews(enabled = true) {
  return useQuery({
    enabled,
    queryKey: SESSION_VIEWS_QUERY_KEY,
    queryFn: getSessionViews,
    staleTime: 30000,
    refetchInterval: 60000,
    retry: false,
  })
}

export function withServerView(
  record: SessionAttentionRecord | undefined,
  sessionId: string,
  views: SessionViews | undefined,
): SessionAttentionRecord | undefined {
  if (!views) return record
  const serverViewedAt = Math.max(views.views[sessionId] ?? 0, views.trackingStartedAt)
  return { ...record, lastViewedAt: Math.max(record?.lastViewedAt ?? 0, serverViewedAt) }
}

export function isSessionUnviewed(session: Session, views: SessionViews | undefined, record?: SessionAttentionRecord): boolean {
  if (record?.manualUnread) return !record.muted
  const finishedAt = session.time.idle
  if (!views || finishedAt === undefined) return false
  return isSessionUnread({ record: withServerView(record, session.id, views), activityAt: finishedAt })
}

function useMarkSessionViewed() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: markSessionViewed,
    onSuccess: ({ sessionId, viewedAt }: SessionView) => {
      queryClient.setQueryData<SessionViews>(SESSION_VIEWS_QUERY_KEY, (current) =>
        current ? { ...current, views: { ...current.views, [sessionId]: viewedAt } } : current,
      )
    },
  })
}

export function useMarkSessionViewedWhileOpen(sessionId: string | undefined): void {
  const { mutate } = useMarkSessionViewed()
  const status = useSessionStatusForSession(sessionId)
  const isIdle = status.type === 'idle'
  const previousIdle = useRef(isIdle)

  const markIfVisible = useCallback(() => {
    if (sessionId && document.visibilityState === 'visible') mutate(sessionId)
  }, [mutate, sessionId])

  useEffect(() => {
    if (!sessionId) return
    markIfVisible()
    const handleVisibility = () => markIfVisible()
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      mutate(sessionId)
    }
  }, [markIfVisible, mutate, sessionId])

  useEffect(() => {
    const becameIdle = isIdle && !previousIdle.current
    previousIdle.current = isIdle
    if (!becameIdle) return
    const timer = setTimeout(markIfVisible, IDLE_MARK_DELAY_MS)
    return () => clearTimeout(timer)
  }, [isIdle, markIfVisible])
}
