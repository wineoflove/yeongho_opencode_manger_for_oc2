import { Database } from 'bun:sqlite'
import type { SessionView, SessionViews } from '@opencode-manager/shared/schemas'

/**
 * Creates the per-session last-viewed table and the singleton row that records when view tracking
 * started, so sessions last updated before tracking began are not reported as unviewed.
 */
export function ensureSessionViewsTables(db: Database, now: number = Date.now()): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS session_views (
      session_id TEXT PRIMARY KEY,
      viewed_at INTEGER NOT NULL
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS session_view_tracking (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      started_at INTEGER NOT NULL
    )
  `)
  db.prepare('INSERT OR IGNORE INTO session_view_tracking(id, started_at) VALUES(1, ?)').run(now)
}

/** Returns the tracking start time and the last time each session was viewed. */
export function getSessionViews(db: Database): SessionViews {
  const tracking = db.prepare('SELECT started_at FROM session_view_tracking WHERE id = 1').get() as
    | { started_at: number }
    | null
  const rows = db.prepare('SELECT session_id, viewed_at FROM session_views').all() as {
    session_id: string
    viewed_at: number
  }[]
  return {
    trackingStartedAt: tracking?.started_at ?? 0,
    views: Object.fromEntries(rows.map((row) => [row.session_id, row.viewed_at])),
  }
}

/** Records that a session was viewed at `viewedAt`, never moving an existing record backwards. */
export function markSessionViewed(db: Database, sessionId: string, viewedAt: number = Date.now()): SessionView {
  db.prepare(`
    INSERT INTO session_views(session_id, viewed_at)
    VALUES(?, ?)
    ON CONFLICT(session_id) DO UPDATE SET viewed_at = MAX(viewed_at, excluded.viewed_at)
  `).run(sessionId, viewedAt)
  const row = db.prepare('SELECT viewed_at FROM session_views WHERE session_id = ?').get(sessionId) as {
    viewed_at: number
  }
  return { sessionId, viewedAt: row.viewed_at }
}
