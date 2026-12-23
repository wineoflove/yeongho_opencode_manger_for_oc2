import { describe, expect, it } from 'vitest'
import { isSessionUnread } from '@/stores/sessionAttentionStore'
import { withServerView } from '@/hooks/useSessionViews'

const views = { trackingStartedAt: 100, views: { viewed: 500 } }

describe('withServerView', () => {
  it('keeps the device record when the server views are unknown', () => {
    const record = { lastViewedAt: 10 }

    expect(withServerView(record, 'viewed', undefined)).toBe(record)
  })

  it('treats a session viewed on another device as read', () => {
    const record = withServerView(undefined, 'viewed', views)

    expect(isSessionUnread({ record, baseline: 1000, activityAt: 400 })).toBe(false)
    expect(isSessionUnread({ record, baseline: 1000, activityAt: 600 })).toBe(true)
  })

  it('reports a session finished after tracking began and never viewed as unread on a fresh device', () => {
    const record = withServerView(undefined, 'never-viewed', views)

    expect(isSessionUnread({ record, baseline: 1000, activityAt: 200 })).toBe(true)
    expect(isSessionUnread({ record, baseline: 1000, activityAt: 50 })).toBe(false)
  })

  it('keeps the later of the device and server view times', () => {
    const record = withServerView({ lastViewedAt: 700 }, 'viewed', views)

    expect(record?.lastViewedAt).toBe(700)
    expect(isSessionUnread({ record, activityAt: 600 })).toBe(false)
  })

  it('keeps muted and manual unread flags from the device', () => {
    expect(isSessionUnread({ record: withServerView({ muted: true }, 'never-viewed', views), activityAt: 900 })).toBe(false)
    expect(
      isSessionUnread({ record: withServerView({ manualUnread: true }, 'viewed', views), activityAt: 200 }),
    ).toBe(true)
  })
})
