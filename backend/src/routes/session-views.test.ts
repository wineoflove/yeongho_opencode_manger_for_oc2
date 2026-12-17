import { describe, it, expect, beforeEach, afterEach } from 'bun:test'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { migrate } from '../db/migration-runner'
import { allMigrations } from '../db/migrations'
import { createSessionViewRoutes } from './session-views'

function createTestApp(db: Database): Hono {
  const app = new Hono()
  app.route('/session-views', createSessionViewRoutes(db))
  return app
}

describe('session views routes', () => {
  let db: Database
  let app: Hono

  beforeEach(() => {
    db = new Database(':memory:')
    migrate(db, allMigrations)
    app = createTestApp(db)
  })

  afterEach(() => {
    db.close()
  })

  it('GET / returns the tracking start time and no views initially', async () => {
    const res = await app.request('/session-views')
    expect(res.status).toBe(200)
    const data = (await res.json()) as { trackingStartedAt: number; views: Record<string, number> }
    expect(data.views).toEqual({})
    expect(data.trackingStartedAt).toBeGreaterThan(0)
  })

  it('PUT /:sessionId records the view and GET / returns it', async () => {
    const before = Date.now()
    const res = await app.request('/session-views/ses_1', { method: 'PUT' })
    expect(res.status).toBe(200)
    const view = (await res.json()) as { sessionId: string; viewedAt: number }
    expect(view.sessionId).toBe('ses_1')
    expect(view.viewedAt).toBeGreaterThanOrEqual(before)

    const list = (await (await app.request('/session-views')).json()) as { views: Record<string, number> }
    expect(list.views).toEqual({ ses_1: view.viewedAt })
  })

  it('PUT rejects an overlong session id', async () => {
    const res = await app.request(`/session-views/${'s'.repeat(201)}`, { method: 'PUT' })
    expect(res.status).toBe(400)
  })
})
