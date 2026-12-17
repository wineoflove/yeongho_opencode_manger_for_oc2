import { describe, expect, it } from 'vitest'
import type { Session } from '@/api/types'
import { isSessionUnviewed } from './useSessionViews'

function session(id: string, time: { updated: number; idle?: number }): Session {
  return { id, time: { created: 0, ...time } } as Session
}

describe('isSessionUnviewed', () => {
  const views = { trackingStartedAt: 1_000, views: { ses_seen: 5_000 } }

  it('is false while the view state is unknown', () => {
    expect(isSessionUnviewed(session('ses_new', { updated: 9_000, idle: 9_000 }), undefined)).toBe(false)
  })

  it('is false for a session that never finished an assistant run', () => {
    expect(isSessionUnviewed(session('ses_new', { updated: 9_000 }), views)).toBe(false)
  })

  it('treats runs finished before tracking started as viewed', () => {
    expect(isSessionUnviewed(session('ses_old', { updated: 9_000, idle: 900 }), views)).toBe(false)
  })

  it('reports a never-viewed session whose run finished after tracking started', () => {
    expect(isSessionUnviewed(session('ses_new', { updated: 2_000, idle: 2_000 }), views)).toBe(true)
  })

  it('compares the run finish time, not the update time, with the last view', () => {
    expect(isSessionUnviewed(session('ses_seen', { updated: 9_000, idle: 4_000 }), views)).toBe(false)
    expect(isSessionUnviewed(session('ses_seen', { updated: 6_000, idle: 6_000 }), views)).toBe(true)
  })
})
