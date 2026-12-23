import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { Server } from 'node:http'
import { join } from 'node:path'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AssistantModeStatus } from '@opencode-manager/shared/types'
import { OPENCODE_MIN_VERSION, OPENCODE_PINNED_VERSION, type OpenCodeLifecycleState, type OpenCodeLifecycleStatus } from '@opencode-manager/shared/opencode'
import type {
  BackendApp,
  BackendAppDependencies,
  BackendOpenCodeSupervisor,
  BackendScheduleRunner,
} from '../src/backend-app'
import type { TempWorkspace } from './helpers/test-env'
import { applyTestEnv, createTempWorkspace } from './helpers/test-env'
import type { HttpServerHandle } from '../src/utils/http-server'

const serveServers: Server[] = []

const RootResponseSchema = z.object({
  name: z.string(),
  version: z.string(),
  status: z.string(),
  endpoints: z.record(z.string(), z.string()),
})

const HealthResponseSchema = z.object({
  status: z.string(),
  database: z.string(),
  opencode: z.string(),
  opencodeMinVersion: z.string(),
})

const ASSISTANT_FILE = { path: '', exists: true, created: false }

const ASSISTANT_STATUS: AssistantModeStatus = {
  repoId: 1,
  directory: 'repos/assistant',
  relativePath: 'repos/assistant',
  files: { agentsMd: ASSISTANT_FILE, opencodeJson: ASSISTANT_FILE },
}

function lifecycleStatus(state: OpenCodeLifecycleState, healthy: boolean): OpenCodeLifecycleStatus {
  return {
    state,
    healthy,
    port: 5551,
    version: OPENCODE_PINNED_VERSION,
    minVersion: OPENCODE_MIN_VERSION,
    versionSupported: true,
    lastError: null,
    activeRecoveryAction: null,
    attemptedRecoveryActions: [],
    nextRecoveryAction: null,
    failureCount: 0,
    watching: false,
    updatedAt: new Date(0).toISOString(),
  }
}

function createSupervisor(): BackendOpenCodeSupervisor {
  return {
    start: async () => lifecycleStatus('healthy', true),
    stop: async () => {},
    restart: async () => lifecycleStatus('starting', false),
    getStatus: () => lifecycleStatus('healthy', true),
    checkNow: async () => lifecycleStatus('healthy', true),
  }
}

const scheduleRunner: BackendScheduleRunner = {
  start: async () => {},
  stop: () => {},
}

const backendDependencies: BackendAppDependencies = {
  createSupervisor: () => createSupervisor(),
  createScheduleRunner: () => scheduleRunner,
  installAssistantWorkspace: async () => ASSISTANT_STATUS,
  migrateGlobalSkills: async () => {},
}

let workspace: TempWorkspace
let restoreHomeEnv: () => void
const startedApps: Array<{ backend: BackendApp }> = []

async function startBackendApp(overrides: BackendAppDependencies = {}): Promise<BackendApp> {
  vi.resetModules()
  const { createBackendApp } = await import('../src/backend-app')
  const backend = createBackendApp({ ...backendDependencies, ...overrides })
  startedApps.push({ backend })
  await backend.initialize()
  return backend
}

beforeEach(() => {
  vi.resetModules()
  serveServers.length = 0
  vi.spyOn(Server.prototype, 'listen').mockImplementation(function (this: Server) {
    serveServers.push(this)
    setImmediate(() => {
      this.emit('error', Object.assign(new Error('bind failed'), { code: 'EADDRINUSE' }))
    })
    return this
  })
  workspace = createTempWorkspace('ocm-entrypoint-')
  restoreHomeEnv = applyTestEnv({
    HOME: workspace.path,
    XDG_CONFIG_HOME: join(workspace.path, '.config'),
    XDG_STATE_HOME: join(workspace.path, '.local', 'state'),
    XDG_DATA_HOME: join(workspace.path, '.local', 'share'),
  })
})

afterEach(async () => {
  for (const entry of startedApps.splice(0)) {
    await entry.backend.shutdown()
  }
  restoreHomeEnv()
  workspace.restore()
  vi.restoreAllMocks()
})

describe('backend app wiring', { timeout: 30000 }, () => {
  it('answers the root route with service metadata outside production', async () => {
    const backend = await startBackendApp()

    const response = await backend.app.request('http://localhost/')

    expect(response.status).toBe(200)
    const body = RootResponseSchema.parse(await response.json())
    expect(body.name).toBe('OpenCode WebUI')
    expect(body.status).toBe('running')
    expect(body.endpoints.repos).toBe('/api/repos')
  })

  it('answers unknown API routes with the not-found handler', async () => {
    const backend = await startBackendApp()

    const response = await backend.app.request('http://localhost/unknown-route')

    expect(response.status).toBe(404)
  })

  it('reports database connectivity and OpenCode availability on the health route', async () => {
    const backend = await startBackendApp()

    const response = await backend.app.request('http://localhost/api/health')

    expect(response.status).toBe(200)
    const body = HealthResponseSchema.parse(await response.json())
    expect(body.database).toBe('connected')
    expect(body.opencodeMinVersion).toBe(OPENCODE_MIN_VERSION)
  })

  it('creates the workspace directories, AGENTS.md and a seed OpenCode config on startup', async () => {
    await startBackendApp()

    const configDir = join(workspace.path, '.config', 'opencode')
    expect(await readdir(join(workspace.path, 'repos'))).toEqual([])
    expect(await readdir(configDir)).toEqual(expect.arrayContaining(['AGENTS.md', 'opencode.jsonc']))
    expect(await readFile(join(configDir, 'AGENTS.md'), 'utf-8')).toContain('AGENTS.md')
  })

  it.each(['opencode.jsonc', 'opencode.json'])('preserves an existing %s without seeding', async (name) => {
    const configDir = join(workspace.path, '.config', 'opencode')
    const rawContent = '{\n  // preserve this source\n  "model": "test/model"\n}\n'
    await mkdir(configDir, { recursive: true })
    await writeFile(join(configDir, name), rawContent)

    await startBackendApp()

    expect(await readFile(join(configDir, name), 'utf8')).toBe(rawContent)
  })

  it('promotes a legacy config.json to opencode.json on startup and archives the legacy source', async () => {
    const configDir = join(workspace.path, '.config', 'opencode')
    const rawContent = '{\n  // legacy source\n  "model": "test/model"\n}\n'
    await mkdir(configDir, { recursive: true })
    await writeFile(join(configDir, 'config.json'), rawContent)

    await startBackendApp()

    expect(await readFile(join(configDir, 'opencode.json'), 'utf8')).toBe(rawContent)
    await expect(readFile(join(configDir, 'config.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    const archived = await readdir(join(workspace.path, '.config', 'opencode-configs-archive'))
    expect(archived).toHaveLength(1)
    const archivedName = archived[0] ?? ''
    expect(await readFile(join(workspace.path, '.config', 'opencode-configs-archive', archivedName), 'utf8')).toBe(rawContent)
  })

  it('folds legacy config.json keys into an existing opencode.json on startup', async () => {
    const configDir = join(workspace.path, '.config', 'opencode')
    await mkdir(configDir, { recursive: true })
    await writeFile(join(configDir, 'opencode.json'), '{\n  // target source\n  "theme": "dark"\n}\n')
    await writeFile(join(configDir, 'config.json'), '{"model":"test/model"}')

    await startBackendApp()

    const merged = await readFile(join(configDir, 'opencode.json'), 'utf8')
    expect(merged).toContain('// target source')
    expect(merged).toContain('"theme": "dark"')
    expect(merged).toContain('"model": "test/model"')
    await expect(readFile(join(configDir, 'config.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('preview gateway startup', { timeout: 30000 }, () => {
  async function createPreviewFixture() {
    const { createPreviewAvailability } = await import('../src/routes/preview')
    const handle: HttpServerHandle = { port: 0, close: vi.fn(async () => undefined) }
    const start = vi.fn<BackendApp['start']>(async () => handle)
    const preview: BackendApp['preview'] = {
      gateway: { app: new Hono(), start },
      availability: createPreviewAvailability(false),
    }
    return { preview, start, handle }
  }

  it('marks the preview gateway available after startup and returns its async close handle', async () => {
    const { preview, start, handle } = await createPreviewFixture()
    const { startPreviewGateway } = await import('../src/backend-app')

    const server = await startPreviewGateway({ preview, port: 0, hostname: '127.0.0.1' })

    expect(server).toBe(handle)
    expect(start).toHaveBeenCalledTimes(1)
    expect(preview.availability.isEnabled()).toBe(true)
    await server?.close()
    expect(handle.close).toHaveBeenCalledTimes(1)
    expect(serveServers).toHaveLength(0)
  })

  it('marks the preview gateway unavailable and returns undefined when binding fails', async () => {
    const { preview, start } = await createPreviewFixture()
    start.mockRejectedValueOnce(Object.assign(new Error('bind failed'), { code: 'EADDRINUSE' }))
    const { startPreviewGateway } = await import('../src/backend-app')

    const server = await startPreviewGateway({ preview, port: 0, hostname: '127.0.0.1' })

    expect(server).toBeUndefined()
    expect(preview.availability.isEnabled()).toBe(false)
    expect(serveServers).toHaveLength(0)
  })

  it('disables preview without crashing on a listener error after startup', async () => {
    const { preview, start } = await createPreviewFixture()
    const { startPreviewGateway } = await import('../src/backend-app')
    const server = await startPreviewGateway({ preview, port: 0, hostname: '127.0.0.1' })

    expect(preview.availability.isEnabled()).toBe(true)
    const onError = start.mock.calls[0]?.[0].onError
    expect(onError).toBeDefined()
    expect(() => onError?.(new Error('listener failed'))).not.toThrow()
    expect(preview.availability.isEnabled()).toBe(false)
    await server?.close()
  })

  it('rejects main listener startup without enabling preview when the main bind fails', async () => {
    const { createBackendApp } = await import('../src/backend-app')
    const backend = createBackendApp(backendDependencies)
    startedApps.push({ backend })

    await expect(backend.start({ port: 0, hostname: '127.0.0.1' })).rejects.toMatchObject({
      code: 'EADDRINUSE',
    })
    expect(serveServers).toHaveLength(1)
    expect(backend.preview.availability.isEnabled()).toBe(false)
    expect((await backend.app.request('http://localhost/')).status).toBe(200)
  })
})
