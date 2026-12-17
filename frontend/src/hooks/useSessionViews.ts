import { useCallback, useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSessionViews, markSessionViewed } from '@/api/sessionViews'
import { useSessionStatusForSession } from '@/stores/sessionStatusStore'
import type { Session } from '@/api/types'
import type { SessionView, SessionViews } from '@opencode-manager/shared/schemas'

export const SESSION_VIEWS_QUERY_KEY = ['session-views'] as const

const IDLE_MARK_DELAY_MS = 1500

export function useSessionViews() {
  return useQuery({
    queryKey: SESSION_VIEWS_QUERY_KEY,
    queryFn: getSessionViews,
    staleTime: 30000,
    refetchInterval: 60000,
    retry: false,
  })
}

/**
 * Whether the session's last assistant run finished after the operator last viewed it. OpenCode
 * records that finish as `time.idle`; sessions that never finished a run, or finished before view
 * tracking started, count as viewed, and an unknown view state never reports a session as unviewed.
 */
export function isSessionUnviewed(session: Session, views: SessionViews | undefined): boolean {
  const finishedAt = session.time.idle
  if (!views || finishedAt === undefined) return false
  const viewedAt = Math.max(views.views[session.id] ?? 0, views.trackingStartedAt)
  return finishedAt > viewedAt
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

/**
 * Records the open session as viewed while the page is visible: when it opens, when the page becomes
 * visible again, shortly after the session finishes a run, and when the operator leaves it.
 */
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
