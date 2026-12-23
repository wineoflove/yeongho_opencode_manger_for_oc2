import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { allMigrations } from '../../src/db/migrations'
import { getOrCreateInternalToken } from '../../src/services/internal-token'
import { migrate } from '../../src/db/migration-runner'
import { createInternalTestApp } from '../helpers/internal-test-app'

describe('retired internal-session-goals routes', () => {
  let db: Database
  let app: Hono
  let token: string

  beforeEach(() => {
    db = new Database(':memory:')
    migrate(db, allMigrations)
    app = new Hono()
    app.route('/api/internal', createInternalTestApp(db))
    token = getOrCreateInternalToken(db)
  })

  afterEach(() => {
    db.close()
  })

  it('retains authentication for the retired namespace', async () => {
    const response = await app.request('/api/internal/session-goals?sessionId=ses_1')
    expect(response.status).toBe(401)
  })

  it.each([
    ['GET', '?sessionId=ses_1'],
    ['POST', ''],
    ['POST', '/7/pause'],
    ['POST', '/7/resume'],
    ['POST', '/7/cancel'],
  ])('does not expose the legacy %s /session-goals%s endpoint', async (method, suffix) => {
    const response = await app.request(`/api/internal/session-goals${suffix}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
    })
    expect(response.status).toBe(404)
  })
})
