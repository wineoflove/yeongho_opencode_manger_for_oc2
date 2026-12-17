import { Hono } from 'hono'
import type { Database } from 'bun:sqlite'
import { z } from 'zod'
import { SessionViewParamsSchema } from '@opencode-manager/shared/schemas'
import { getSessionViews, markSessionViewed } from '../db/session-views'
import { getErrorMessage } from '../utils/error-utils'
import { logger } from '../utils/logger'

/** Routes that read and record when the operator last viewed each session. */
export function createSessionViewRoutes(database: Database) {
  const app = new Hono()

  app.get('/', (c) => {
    try {
      return c.json(getSessionViews(database))
    } catch (error) {
      logger.error('Failed to list session views', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.put('/:sessionId', (c) => {
    try {
      const { sessionId } = SessionViewParamsSchema.parse({ sessionId: c.req.param('sessionId') })
      return c.json(markSessionViewed(database, sessionId))
    } catch (error) {
      if (error instanceof z.ZodError) {
        return c.json({ error: 'Invalid request' }, 400)
      }
      logger.error('Failed to record session view', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  return app
}
