import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenCodeApi } from '@opencode-manager/shared/opencode'
import { migrate } from '../../src/db/migration-runner'
import { allMigrations } from '../../src/db/migrations'
import { createInternalAgentGoalRoutes } from '../../src/routes/internal/agent-goals'
import { maintenanceAdmission } from '../../src/services/maintenance-admission'
import { getOrCreateInternalToken } from '../../src/services/internal-token'
import { createInternalTestApp } from '../helpers/internal-test-app'
import { createStubOpenCodeClient, sessionInfo } from '../helpers/stub-opencode-client'

const sessionId = 'ses_goal'
const directory = '/repos/app'
const session = sessionInfo({ id: sessionId, location: { directory } })
const goal = { id: 'g1', objective: 'Ship it', status: 'active', rounds: 0, maxRounds: 50, boot: 'server', updatedAt: 1 }
const paused = { ...goal, status: 'paused' }
const complete = { ...goal, status: 'complete' }

describe('agent tools for the built-in OpenCode goal', () => {
  const get = vi.fn<OpenCodeApi['session']['get']>()
  const command = vi.fn<OpenCodeApi['session']['command']>()
  const rpc = vi.fn<OpenCodeApi['rpc']['call']>()
  const client = createStubOpenCodeClient({ api: { session: { get, command } } })
  let db: Database
  let app: ReturnType<typeof createInternalAgentGoalRoutes>
  const post = (path: string, body: Record<string, string>) => app.request(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, ...body }),
  })
  const create = (objective = goal.objective) => post('/', { objective })

  beforeEach(() => {
    db = new Database(':memory:')
    migrate(db, allMigrations)
    get.mockReset().mockResolvedValue(session)
    rpc.mockReset().mockResolvedValue({})
    command.mockReset().mockResolvedValue(undefined)
    vi.spyOn(client.api.rpc, 'call').mockImplementation(rpc)
    app = createInternalAgentGoalRoutes(db, client)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    db.close()
  })

  it('requires the internal token, retires the old endpoint and ignores a paused legacy record', async () => {
    db.prepare(`INSERT INTO session_goals(session_id, directory, objective, status, max_continuations, created_at, updated_at)
      VALUES (?, ?, 'Legacy only', 'paused', 5, 1, 1)`).run(sessionId, directory)
    const internal = createInternalTestApp(db, { openCodeClient: client })
    const headers = { authorization: `Bearer ${getOrCreateInternalToken(db)}` }
    expect((await internal.request('/agent-goals?sessionId=ses_goal')).status).toBe(401)
    expect((await internal.request('/session-goals?sessionId=ses_goal', { headers })).status).toBe(404)
    expect(await (await internal.request('/agent-goals?sessionId=ses_goal', { headers })).json()).toEqual({ goal: null })
    expect(rpc.mock.calls[0]?.[0]).toEqual({ rpcID: 'opencode.goal', method: 'get', input: { sessionID: sessionId }, location: { directory } })
    expect((await app.request('/')).status).toBe(400)
    expect(command).not.toHaveBeenCalled()
  })

  it('starts by command, confirms the exact objective by RPC and never writes Manager goals', async () => {
    const objective = 'Check "A"\nthen B'
    const result = { ...goal, id: 'g2', objective }
    rpc.mockResolvedValueOnce({ output: complete }).mockResolvedValueOnce({ output: result })
    const res = await create(objective)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ goal: result })
    expect(get).toHaveBeenCalledWith({ sessionID: sessionId })
    expect(command).toHaveBeenCalledWith({ sessionID: sessionId, name: 'goal', text: `"${objective}"` })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(db.query('SELECT * FROM session_goals').all()).toEqual([])
  })

  it.each([goal, paused])('refuses to replace a $status goal', async (existing) => {
    rpc.mockResolvedValue({ output: existing })
    expect((await create()).status).toBe(409)
    expect(command).not.toHaveBeenCalled()
  })

  it('rejects simultaneous tool writes and releases the guard after a failure', async () => {
    rpc.mockRejectedValueOnce(new Error('offline'))
    const first = create()
    const second = create()
    const responses = await Promise.all([first, second])
    expect(responses.map((res) => res.status).sort()).toEqual([409, 503])
    expect(command).not.toHaveBeenCalled()
    rpc.mockResolvedValueOnce({}).mockResolvedValueOnce({ output: goal })
    expect((await create()).status).toBe(201)
    expect(command).toHaveBeenCalledTimes(1)
  })

  it('rejects control words, invalid objectives and context overrides before any reads', async () => {
    for (const objective of [' ', ' PaUse ', 'resume', 'clear', 'x'.repeat(4001)]) {
      expect((await create(objective)).status).toBe(400)
    }
    expect((await post('/', { objective: 'do it', directory: '/elsewhere' })).status).toBe(400)
    expect((await post('/update', { objective: 'new', status: 'active' })).status).toBe(400)
    expect((await post('/update', { status: 'clear' })).status).toBe(400)
    expect(get).not.toHaveBeenCalled()
  })

  it('rejects children, scheduled runs and unverified sessions', async () => {
    get.mockResolvedValueOnce({ ...session, parentID: 'ses_parent' })
      .mockResolvedValueOnce({ ...session, id: 'ses_other' })
      .mockRejectedValueOnce(new Error('unknown'))
    expect((await create()).status).toBe(400)
    expect((await create()).status).toBe(503)
    expect((await create()).status).toBe(503)
    db.prepare(`INSERT INTO schedule_runs(job_id, repo_id, session_id, trigger_source, status, started_at, created_at)
      VALUES (1, NULL, ?, 'manual', 'running', 1, 1)`).run(sessionId)
    expect((await create()).status).toBe(409)
    expect((await post('/update', { status: 'active' })).status).toBe(409)
    expect(command).not.toHaveBeenCalled()
  })

  it('fails closed on an unavailable or malformed RPC, and while draining', async () => {
    rpc.mockRejectedValueOnce({ _tag: 'RpcError', type: 'rpc.unavailable', message: 'not ready' })
      .mockResolvedValueOnce({ output: { id: 'broken' } })
    expect((await app.request('/?sessionId=ses_goal')).status).toBe(503)
    expect((await create()).status).toBe(503)
    vi.spyOn(maintenanceAdmission, 'isClosed').mockReturnValue(true)
    expect((await create()).status).toBe(503)
    expect(command).not.toHaveBeenCalled()
  })

  it('does not retry a command or claim success after a lost reply or stale read-back', async () => {
    command.mockRejectedValueOnce(new Error('post failed'))
    expect((await create()).status).toBe(502)
    rpc.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('read failed'))
    expect((await create()).status).toBe(502)
    rpc.mockResolvedValueOnce({}).mockResolvedValueOnce({ output: { ...goal, objective: 'different' } })
    expect((await create()).status).toBe(502)
    rpc.mockResolvedValueOnce({}).mockResolvedValueOnce({ output: paused })
    expect((await create()).status).toBe(502)
    rpc.mockResolvedValueOnce({ output: goal }).mockResolvedValueOnce({ output: { ...paused, id: 'replaced' } })
    expect((await post('/update', { status: 'paused' })).status).toBe(502)
    expect(command).toHaveBeenCalledTimes(5)
  })

  it('does not run a command after the caller cancels during the initial lookup', async () => {
    const controller = new AbortController()
    rpc.mockImplementationOnce(async () => {
      controller.abort()
      return { output: null }
    })
    const response = await app.request('/', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, objective: 'Ship it' }), signal: controller.signal,
    })
    expect(response.status).toBe(408)
    expect(command).not.toHaveBeenCalled()
  })

  it('maps pause/resume to native controls and does not replay a matching status', async () => {
    rpc.mockResolvedValueOnce({ output: goal }).mockResolvedValueOnce({ output: paused })
      .mockResolvedValueOnce({ output: paused }).mockResolvedValueOnce({ output: goal })
      .mockResolvedValueOnce({ output: goal })
    for (const state of [paused, goal, goal]) {
      expect(await (await post('/update', { status: state.status })).json()).toEqual({ goal: state })
    }
    expect(command.mock.calls).toEqual(['pause', 'resume'].map((text) => [{ sessionID: sessionId, name: 'goal', text }]))
  })

  it('only the native reviewer can complete a goal', async () => {
    rpc.mockResolvedValueOnce({ output: goal }).mockResolvedValueOnce({ output: paused })
      .mockResolvedValueOnce({ output: complete }).mockResolvedValueOnce({ output: complete })
    const read = () => post('/update', { status: 'complete' })
    expect(await (await read()).json()).toEqual({ goal, note: expect.stringContaining('OpenCode reviewer') })
    expect((await read()).status).toBe(409)
    expect(await (await read()).json()).toEqual({ goal: complete })
    expect((await post('/update', { status: 'active' })).status).toBe(409)
    expect((await read()).status).toBe(404)
    expect(command).not.toHaveBeenCalled()
  })
})
