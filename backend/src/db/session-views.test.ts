import { describe, it, expect, beforeEach } from 'vitest'
import { Database } from 'bun:sqlite'
import { migrate } from './migration-runner'
import { allMigrations } from './migrations'
import { ensureSessionViewsTables, getSessionViews, markSessionViewed } from './session-views'

function createTestDb(): Database {
  const db = new Database(':memory:')
  migrate(db, allMigrations)
  return db
}

describe('session-views', () => {
  let db: Database

  beforeEach(() => {
    db = createTestDb()
  })

  it('starts with no views and a tracking start time', () => {
    const views = getSessionViews(db)
    expect(views.views).toEqual({})
    expect(views.trackingStartedAt).toBeGreaterThan(0)
  })

  it('keeps the original tracking start time when the tables are ensured again', () => {
    const before = getSessionViews(db).trackingStartedAt
    ensureSessionViewsTables(db, before + 10_000)
    expect(getSessionViews(db).trackingStartedAt).toBe(before)
  })

  it('records and returns the view time of a session', () => {
    expect(markSessionViewed(db, 'ses_1', 1_000)).toEqual({ sessionId: 'ses_1', viewedAt: 1_000 })
    expect(getSessionViews(db).views).toEqual({ ses_1: 1_000 })
  })

  it('moves a view time forward but never backwards', () => {
    markSessionViewed(db, 'ses_1', 2_000)
    expect(markSessionViewed(db, 'ses_1', 1_000).viewedAt).toBe(2_000)
    expect(markSessionViewed(db, 'ses_1', 3_000).viewedAt).toBe(3_000)
  })
})
