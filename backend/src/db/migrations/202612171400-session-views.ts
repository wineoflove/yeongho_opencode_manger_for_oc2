import type { Migration } from '../migration-runner'
import { ensureSessionViewsTables } from '../session-views'

export const sessionViewsMigration: Migration = {
  id: '202612171400-session-views',
  up(db) {
    ensureSessionViewsTables(db)
  },
  down(db) {
    db.run('DROP TABLE IF EXISTS session_views')
    db.run('DROP TABLE IF EXISTS session_view_tracking')
  },
}
