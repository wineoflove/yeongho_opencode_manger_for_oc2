import { fetchWrapper } from './fetchWrapper'
import { API_BASE_URL } from '@/config'
import type { SessionView, SessionViews } from '@opencode-manager/shared/schemas'

export async function getSessionViews(): Promise<SessionViews> {
  return fetchWrapper<SessionViews>(`${API_BASE_URL}/api/session-views`)
}

export async function markSessionViewed(sessionId: string): Promise<SessionView> {
  return fetchWrapper<SessionView>(`${API_BASE_URL}/api/session-views/${encodeURIComponent(sessionId)}`, {
    method: 'PUT',
  })
}
