import { describe, it, expect, afterEach } from 'vitest'
import { Database } from 'bun:sqlite'
import { z } from 'zod'
import { migrate } from '../../src/db/migration-runner'
import { allMigrations } from '../../src/db/migrations'
import { selectRow, selectRows } from '../../src/db/rows'

const TableNameRowSchema = z.object({ name: z.string() })
const IndexNameRowSchema = z.object({ name: z.string() })
const RowCountSchema = z.object({ count: z.number() })

function migrateUntil(db: Database, predicate: (id: string) => boolean): void {
  const upToInclusiveIndex = allMigrations.findIndex((entry) => predicate(entry.id))
  if (upToInclusiveIndex < 0) {
    throw new Error('Migration not found')
  }
  migrate(db, allMigrations.slice(0, upToInclusiveIndex + 1))
}

function tableExists(db: Database, name: string): boolean {
  return selectRow(db, TableNameRowSchema, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", name) !== null
}

function indexNames(db: Database): string[] {
  return selectRows(
    db,
    IndexNameRowSchema,
    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'session_goals'",
  ).map((row) => row.name)
}

function insertOpenGoalRow(db: Database, sessionId: string): void {
  const now = Date.now()
  db.prepare(`
    INSERT INTO session_goals(session_id, directory, objective, status, turn_state, max_continuations, created_at, updated_at)
    VALUES(?,?,?,?,?,?,?,?)
  `).run(sessionId, '/repo', 'Ship it', 'active', 'waiting', 1, now, now)
}

describe('fork session goals during upstream migration', () => {
  let db: Database

  afterEach(() => {
    db.close()
  })

  it('preserves existing goal rows and indexes across upgrade and repeat migration', () => {
    db = new Database(':memory:')
    migrateUntil(db, (id) => id === '202610181300-session-server-scope')
    insertOpenGoalRow(db, 'ses_existing')

    expect(selectRow(db, RowCountSchema, 'SELECT COUNT(*) AS count FROM session_goals')).toEqual({ count: 1 })
    expect(tableExists(db, 'session_goals')).toBe(true)

    const before = db.query('SELECT * FROM session_goals').all()
    migrate(db, allMigrations)
    expect(db.query('SELECT * FROM session_goals').all()).toEqual(before)
    migrate(db, allMigrations)
    expect(db.query('SELECT * FROM session_goals').all()).toEqual(before)

    expect(indexNames(db)).toEqual(expect.arrayContaining(['idx_session_goals_open', 'idx_session_goals_session']))
  })

  it('keeps goal storage and uniqueness on a fresh database', () => {
    db = new Database(':memory:')
    migrate(db, allMigrations)

    expect(tableExists(db, 'session_goals')).toBe(true)
    expect(indexNames(db)).toEqual(expect.arrayContaining(['idx_session_goals_open', 'idx_session_goals_session']))
    insertOpenGoalRow(db, 'ses_shared')

    expect(() => insertOpenGoalRow(db, 'ses_shared')).toThrow(/UNIQUE constraint failed/i)
  })
})
