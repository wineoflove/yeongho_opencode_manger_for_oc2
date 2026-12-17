import { describe, expect, it } from 'vitest'
import type { Session } from '@/api/types'
import { isSessionUnviewed } from './useSessionViews'

function sessionUpdatedAt(id: string, updated: number): Session {
  return { id, time: { created: 0, updated } } as Session
}

describe('isSessionUnviewed', () => {
  const views = { trackingStartedAt: 1_000, views: { ses_seen: 5_000 } }

  it('is false while the view state is unknown', () => {
    expect(isSessionUnviewed(sessionUpdatedAt('ses_new', 9_000), undefined)).toBe(false)
  })

  it('treats sessions updated before tracking started as viewed', () => {
    expect(isSessionUnviewed(sessionUpdatedAt('ses_old', 900), views)).toBe(false)
  })

  it('reports a never-viewed session updated after tracking started', () => {
    expect(isSessionUnviewed(sessionUpdatedAt('ses_new', 2_000), views)).toBe(true)
  })

  it('compares an updated session with its last view time', () => {
    expect(isSessionUnviewed(sessionUpdatedAt('ses_seen', 4_000), views)).toBe(false)
    expect(isSessionUnviewed(sessionUpdatedAt('ses_seen', 6_000), views)).toBe(true)
  })
})
