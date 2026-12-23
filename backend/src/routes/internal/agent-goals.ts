import type { Database } from 'bun:sqlite'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { GOAL_COMMAND_NAME, isGoalOpen, readSessionGoal } from '@opencode-manager/shared/opencode'
import { getScheduleRunBySessionId } from '../../db/schedules'
import { maintenanceAdmission } from '../../services/maintenance-admission'
import type { OpenCodeClient } from '../../services/opencode/client'
import { parseJsonBody } from '../../utils/route-helpers'

const sessionId = z.string().trim().min(1)
const createSchema = z.strictObject({
  sessionId,
  objective: z.string().trim().min(1).max(4000).refine(
    (text) => !/^(?:pause|resume|clear)$/i.test(text),
    'Use a goal objective, not a control command.',
  ),
})
const updateSchema = z.strictObject({ sessionId, status: z.enum(['active', 'paused', 'complete']) })
type GoalRequest = z.infer<typeof createSchema> | z.infer<typeof updateSchema> | { sessionId: string }

export function createInternalAgentGoalRoutes(db: Database, { api }: OpenCodeClient) {
  const app = new Hono()
  const writing = new Set<string>()

  async function dispatch(c: Context, request: GoalRequest) {
    const sessionID = request.sessionId
    const mutation = 'objective' in request || ('status' in request && request.status !== 'complete')
    if (mutation && writing.has(sessionID)) return c.json({ error: 'Goal command already in progress' }, 409)
    if (mutation) writing.add(sessionID)
    let sent = false
    try {
      const session = await api.session.get({ sessionID })
      const directory = session.location.directory
      if (session.id !== sessionID || !directory?.trim()) return c.json({ error: 'Unverified goal session' }, 503)
      if (mutation && session.parentID != null) return c.json({ error: 'Goals require a top-level session' }, 400)
      if (mutation && getScheduleRunBySessionId(db, sessionID)) {
        return c.json({ error: 'Scheduled runs cannot run goals' }, 409)
      }
      const scope = { sessionID, directory }
      const current = await readSessionGoal(api, scope)
      if (!current.supported) return c.json({ error: 'OpenCode Goal is unavailable' }, 503)
      const { goal } = current
      let text: string
      if ('objective' in request) {
        if (isGoalOpen(goal)) return c.json({ error: 'This session already has an open goal' }, 409)
        text = `"${request.objective}"`
      } else if ('status' in request) {
        if (!goal) return c.json({ error: 'This session has no open goal' }, 404)
        if (request.status === goal.status) return c.json({ goal })
        if (goal.status === 'complete') return c.json({ error: 'This goal is already complete' }, 409)
        if (request.status === 'complete') {
          if (goal.status === 'paused') return c.json({ error: 'The goal is paused' }, 409)
          return c.json({ goal, note: 'Only the OpenCode reviewer can confirm completion. The goal is still active.' })
        }
        text = request.status === 'paused' ? 'pause' : 'resume'
      } else {
        return c.json({ goal })
      }
      if (maintenanceAdmission.isClosed()) return c.json({ error: 'Maintenance in progress' }, 503)
      if (c.req.raw.signal.aborted) return c.json({ error: 'Goal request cancelled before dispatch' }, 408)
      sent = true
      await api.session.command({ sessionID, name: GOAL_COMMAND_NAME, text })
      const after = await readSessionGoal(api, scope)
      if (!after.supported || !after.goal || ('objective' in request
        ? after.goal.id === goal?.id || after.goal.objective !== request.objective || after.goal.status !== 'active'
        : after.goal.id !== goal?.id || after.goal.status !== request.status)) {
        return c.json({ error: 'Goal change not confirmed. Read the goal again before taking any action.' }, 502)
      }
      return c.json({ goal: after.goal }, 'objective' in request ? 201 : 200)
    } catch {
      return sent
        ? c.json({ error: 'Goal command outcome unknown. Read the goal again before taking any action.' }, 502)
        : c.json({ error: 'Could not verify the OpenCode session or its goal' }, 503)
    } finally {
      if (mutation) writing.delete(sessionID)
    }
  }

  app.get('/', (c) => {
    const id = sessionId.safeParse(c.req.query('sessionId'))
    return id.success ? dispatch(c, { sessionId: id.data }) : c.json({ error: 'Invalid request' }, 400)
  })
  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createSchema)
    return parsed.ok ? dispatch(c, parsed.data) : parsed.response
  })
  app.post('/update', async (c) => {
    const parsed = await parseJsonBody(c, updateSchema)
    return parsed.ok ? dispatch(c, parsed.data) : parsed.response
  })
  return app
}
