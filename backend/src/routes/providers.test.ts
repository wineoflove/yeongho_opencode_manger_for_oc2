import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Hono } from 'hono'
import { z } from 'zod'
import { getOpenCodeModelStatePath } from '@opencode-manager/shared/config/env'
import { JsonObjectSchema } from '@opencode-manager/shared/utils'
import type { JsonObject, JsonValue } from '@opencode-manager/shared/utils'
import { createProvidersRoutes } from './providers'
import { createStubOpenCodeClient } from '../../test/helpers/stub-opencode-client'
import { FetchOpenCodeClient } from '../services/opencode/client'
import { resolveOpenCode2Binary, startOpenCodeServe, waitForOpenCodePluginsLoaded } from '../../test/helpers/opencode-binary'
import { buildOpenCodeBasicAuth } from '@opencode-manager/shared/opencode'
import { ClientError } from '@opencode-manager/shared/opencode'
import type { IntegrationInfo } from '@opencode-manager/shared/opencode'
import type { OpenCodeClient } from '../services/opencode/client'
import { createTempWorkspace, type TempWorkspace } from '../../test/helpers/test-env'
import { readJson } from '../../test/helpers/read-json'

const LOCATION = { directory: '/tmp/repo' }

const ModelSelectionBodySchema = z.object({ providerID: z.string(), modelID: z.string() })

const ModelPreferenceResponseSchema = z.object({
  recent: z.array(ModelSelectionBodySchema),
  favorite: z.array(ModelSelectionBodySchema),
  variant: z.record(z.string(), z.string().optional()),
})

const CredentialListResponseSchema = z.object({ providers: z.array(z.string()) })
const CredentialStatusResponseSchema = z.object({ hasCredentials: z.boolean() })
const SuccessResponseSchema = z.object({ success: z.boolean() })
const ErrorResponseSchema = z.object({ error: z.string(), code: z.string().optional() })

function integrationFixture(overrides: Partial<IntegrationInfo> = {}): IntegrationInfo {
  return {
    id: 'anthropic',
    name: 'Anthropic',
    methods: [{ type: 'key' }],
    connections: [],
    ...overrides,
  }
}

function credentialConnection(id: string) {
  return {
    type: 'credential' as const,
    id,
    label: 'Anthropic',
    method: 'key' as const,
  }
}

function taggedError(tag: string, message: string): Error {
  return Object.assign(new Error(message), { _tag: tag })
}

function createTestApp(): Hono {
  const app = new Hono()
  app.route('/providers', createProvidersRoutes(createStubOpenCodeClient()))
  return app
}

function createCredentialApp(client: OpenCodeClient): Hono {
  const app = new Hono()
  app.route('/providers', createProvidersRoutes(client))
  return app
}

describe('provider account summaries', () => {
  it.each(['removed', 'unchanged', 'sibling-lost'] as const)(
    'confirms only the selected account deletion: %s',
    async (result) => {
      const client = createStubOpenCodeClient()
      const selected = {
        id: 'selected',
        integrationID: 'anthropic',
        label: 'Selected',
        active: false,
        value: { type: 'key' as const, key: 'private-key' },
      }
      const sibling = { ...selected, id: 'sibling', active: true }
      vi.mocked(client.api.credential.list)
        .mockResolvedValueOnce([selected, sibling])
        .mockResolvedValueOnce(result === 'removed' ? [sibling] : result === 'unchanged' ? [selected, sibling] : [])
      const response = await createCredentialApp(client).request('/providers/anthropic/accounts/selected', {
        method: 'DELETE',
      })
      expect(client.api.credential.remove).toHaveBeenCalledExactlyOnceWith({
        credentialID: 'selected',
      })
      expect(client.api.credential.activate).not.toHaveBeenCalled()
      expect(response.status).toBe(result === 'removed' ? 200 : 409)
      expect(await response.json()).toEqual(
        result === 'removed'
          ? { success: true, deletedAccountId: 'selected' }
          : {
              error: 'Account deletion could not be confirmed',
              code: 'ACCOUNT_DELETION_UNCONFIRMED',
            },
      )
    },
  )

  it('does not delete an account belonging to another integration', async () => {
    const client = createStubOpenCodeClient()
    vi.mocked(client.api.credential.list).mockResolvedValue([
      {
        id: 'selected',
        integrationID: 'openai',
        label: 'Other',
        active: true,
        value: { type: 'key', key: 'private-key' },
      },
    ])
    const response = await createCredentialApp(client).request('/providers/anthropic/accounts/selected', {
      method: 'DELETE',
    })
    expect(response.status).toBe(404)
    expect(client.api.credential.remove).not.toHaveBeenCalled()
  })

  it('does not rename an account belonging to another integration', async () => {
    const client = createStubOpenCodeClient()
    vi.mocked(client.api.credential.list).mockResolvedValue([
      {
        id: 'selected',
        integrationID: 'openai',
        label: 'Other',
        active: true,
        value: { type: 'key', key: 'private-key' },
      },
    ])
    const response = await createCredentialApp(client).request('/providers/anthropic/accounts/selected', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'New' }),
    })
    expect(response.status).toBe(404)
    expect(client.api.credential.update).not.toHaveBeenCalled()
  })

  it.each([{ label: ' ' }, { label: 'New', active: true }, { label: 'New', value: { key: 'secret' } }])(
    'rejects invalid or overbroad account rename input: %j',
    async (body) => {
      const client = createStubOpenCodeClient()
      const response = await createCredentialApp(client).request('/providers/anthropic/accounts/selected', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      expect(response.status).toBe(400)
      expect(client.api.credential.update).not.toHaveBeenCalled()
      expect(client.api.credential.activate).not.toHaveBeenCalled()
    },
  )

  it.each([true, false])('confirms an account rename by observing its label: %s', async (updated) => {
    const client = createStubOpenCodeClient()
    const entry = {
      id: 'selected',
      integrationID: 'anthropic',
      label: 'Old',
      active: true,
      value: { type: 'key' as const, key: 'private-key' },
    }
    vi.mocked(client.api.credential.list)
      .mockResolvedValueOnce([entry])
      .mockResolvedValueOnce([{ ...entry, label: updated ? 'New' : 'Old' }])
    const response = await createCredentialApp(client).request('/providers/anthropic/accounts/selected', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: ' New ' }),
    })
    expect(client.api.credential.update).toHaveBeenCalledExactlyOnceWith({
      credentialID: 'selected',
      label: 'New',
    })
    expect(client.api.credential.activate).not.toHaveBeenCalled()
    expect(response.status).toBe(updated ? 200 : 409)
    expect(await response.json()).toEqual(
      updated
        ? { success: true, accountId: 'selected', label: 'New' }
        : {
            error: 'Account rename could not be confirmed',
            code: 'ACCOUNT_RENAME_UNCONFIRMED',
          },
    )
  })

  it.each(['sibling-active', 'other-integration-changed'] as const)(
    'does not report successful activation when %s',
    async (failure) => {
      const client = createStubOpenCodeClient()
      const selected = {
        id: 'selected',
        integrationID: 'anthropic',
        label: 'Selected',
        active: false,
        value: { type: 'key' as const, key: 'private-key' },
      }
      const other = {
        ...selected,
        id: 'other',
        integrationID: 'openai',
        active: true,
      }
      vi.mocked(client.api.credential.list)
        .mockResolvedValueOnce([selected, other])
        .mockResolvedValueOnce([
          { ...selected, active: true },
          { ...other, active: failure !== 'other-integration-changed' },
          ...(failure === 'sibling-active' ? [{ ...selected, id: 'sibling', active: true }] : []),
        ])
      const response = await createCredentialApp(client).request('/providers/anthropic/accounts/selected/activate', {
        method: 'POST',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({
        error: 'Account activation could not be confirmed',
        code: 'ACCOUNT_ACTIVATION_UNCONFIRMED',
      })
      expect(client.api.credential.remove).not.toHaveBeenCalled()
    },
  )

  it.each(['missing', 'other-integration'] as const)('refuses activation of an account that is %s', async (kind) => {
    const client = createStubOpenCodeClient()
    vi.mocked(client.api.credential.list).mockResolvedValue(
      kind === 'missing'
        ? []
        : [
            {
              id: 'selected',
              integrationID: 'openai',
              label: 'Other',
              active: false,
              value: { type: 'key', key: 'private-key' },
            },
          ],
    )
    const response = await createCredentialApp(client).request('/providers/anthropic/accounts/selected/activate', {
      method: 'POST',
    })
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      error: 'Account not found',
      code: 'ACCOUNT_NOT_FOUND',
    })
    expect(client.api.credential.activate).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'requires observed activation rather than trusting the mutation response: %s',
    async (activated) => {
      const client = createStubOpenCodeClient()
      const selected = {
        id: 'selected',
        integrationID: 'anthropic',
        label: 'Backup',
        active: false,
        value: { type: 'key' as const, key: 'private-key' },
      }
      vi.mocked(client.api.credential.list)
        .mockResolvedValueOnce([selected])
        .mockResolvedValueOnce([{ ...selected, active: activated }])
      const response = await createCredentialApp(client).request('/providers/anthropic/accounts/selected/activate', {
        method: 'POST',
      })
      expect(client.api.credential.activate).toHaveBeenCalledExactlyOnceWith({
        credentialID: 'selected',
      })
      expect(client.api.credential.list).toHaveBeenCalledTimes(2)
      expect(response.status).toBe(activated ? 200 : 409)
      expect(await response.json()).toEqual(
        activated
          ? { success: true, activeAccountId: 'selected' }
          : {
              error: 'Account activation could not be confirmed',
              code: 'ACCOUNT_ACTIVATION_UNCONFIRMED',
            },
      )
    },
  )

  it('returns only public fields for the requested integration and never credential values', async () => {
    const client = createStubOpenCodeClient()
    vi.mocked(client.api.credential.list).mockResolvedValue([
      {
        id: 'cred-oauth',
        integrationID: 'anthropic',
        label: 'Primary',
        active: true,
        value: {
          type: 'oauth',
          methodID: 'oauth',
          refresh: 'secret-refresh',
          access: 'secret-access',
          expires: 123,
          metadata: { private: 'secret-metadata' },
        },
      },
      {
        id: 'cred-key',
        integrationID: 'anthropic',
        label: 'Backup',
        active: false,
        value: { type: 'key', key: 'secret-key' },
      },
      {
        id: 'cred-other',
        integrationID: 'openai',
        label: 'Other',
        active: true,
        value: { type: 'key', key: 'other-secret' },
      },
    ])
    const response = await createCredentialApp(client).request('/providers/anthropic/accounts')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      accounts: [
        {
          id: 'cred-oauth',
          integrationID: 'anthropic',
          label: 'Primary',
          active: true,
          type: 'oauth',
          methodID: 'oauth',
        },
        {
          id: 'cred-key',
          integrationID: 'anthropic',
          label: 'Backup',
          active: false,
          type: 'key',
          methodID: null,
        },
      ],
    })
    expect(client.api.credential.remove).not.toHaveBeenCalled()
  })

  it('does not expose upstream credential failure details', async () => {
    const client = createStubOpenCodeClient()
    vi.mocked(client.api.credential.list).mockRejectedValue(new Error('access=private-token'))
    const response = await createCredentialApp(client).request('/providers/anthropic/accounts')
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({
      error: 'Could not load provider accounts',
      code: 'ACCOUNTS_UNAVAILABLE',
    })
  })
})
async function postModelState(app: Hono, body: JsonValue): Promise<Response> {
  return app.request('/providers/model-state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('providers routes', () => {
  let app: Hono
  let workspace: TempWorkspace
  let modelStatePath: string

  beforeEach(() => {
    workspace = createTempWorkspace('providers-model-state-')
    modelStatePath = getOpenCodeModelStatePath()
    app = createTestApp()
  })

  afterEach(() => {
    workspace.restore()
  })

  describe('GET /model-state', () => {
    it('returns the empty state when no file has been written', async () => {
      const res = await app.request('/providers/model-state')

      expect(res.status).toBe(200)
      expect(await readJson(res, ModelPreferenceResponseSchema)).toEqual({
        recent: [],
        favorite: [],
        variant: {},
      })
    })
  })

  describe('POST /model-state', () => {
    it('with recent returns 200 with recent[0] set', async () => {
      const res = await postModelState(app, { recent: { providerID: 'anthropic', modelID: 'claude' } })

      expect(res.status).toBe(200)
      const data = await readJson(res, ModelPreferenceResponseSchema)
      expect(data.recent).toHaveLength(1)
      expect(data.recent[0]).toEqual({
        providerID: 'anthropic',
        modelID: 'claude',
      })
    })

    it('with removeRecent removes the model', async () => {
      await postModelState(app, { recent: { providerID: 'openai', modelID: 'gpt-4' } })

      const res = await postModelState(app, { removeRecent: { providerID: 'openai', modelID: 'gpt-4' } })

      expect(res.status).toBe(200)
      expect((await readJson(res, ModelPreferenceResponseSchema)).recent).toHaveLength(0)
    })

    it('with favorite toggles favorite (add then remove)', async () => {
      const body = { favorite: { providerID: 'openai', modelID: 'gpt-4' } }

      const res1 = await postModelState(app, body)
      expect(res1.status).toBe(200)
      expect((await readJson(res1, ModelPreferenceResponseSchema)).favorite).toHaveLength(1)

      const res2 = await postModelState(app, body)
      expect(res2.status).toBe(200)
      expect((await readJson(res2, ModelPreferenceResponseSchema)).favorite).toHaveLength(0)
    })

    it('with variant persists the named variant', async () => {
      const res = await postModelState(app, {
        variant: { model: { providerID: 'anthropic', modelID: 'claude' }, value: 'high' },
      })

      expect(res.status).toBe(200)
      expect((await readJson(res, ModelPreferenceResponseSchema)).variant).toEqual({ 'anthropic/claude': 'high' })
    })

    const variantCases: Array<{ label: string; variant: JsonObject }> = [
      { label: 'omitted', variant: { model: { providerID: 'anthropic', modelID: 'claude' } } },
      { label: 'explicitly null', variant: { model: { providerID: 'anthropic', modelID: 'claude' }, value: null } },
    ]

    it.each(variantCases)('with variant value $label persists default', async ({ variant }) => {
      const res = await postModelState(app, { variant })

      expect(res.status).toBe(200)
      expect((await readJson(res, ModelPreferenceResponseSchema)).variant).toEqual({
        'anthropic/claude': 'default',
      })
    })

    it('with invalid body returns 400 and leaves the state untouched', async () => {
      const res = await postModelState(app, { invalid: 'data' })

      expect(res.status).toBe(400)
      expect((await readJson(res, ErrorResponseSchema)).error).toBe('Invalid request data')
      const state = await app.request('/providers/model-state')
      expect(await readJson(state, ModelPreferenceResponseSchema)).toEqual({
        recent: [],
        favorite: [],
        variant: {},
      })
    })

    it('returns 500 when the state file cannot be written', async () => {
      await mkdir(modelStatePath, { recursive: true })

      const res = await postModelState(app, { recent: { providerID: 'test', modelID: 'test' } })

      expect(res.status).toBe(500)
      expect((await readJson(res, ErrorResponseSchema)).error).toBe('Failed to update OpenCode model state')
    })
  })

  describe('model-state response contract', () => {
    beforeEach(async () => {
      await mkdir(path.dirname(modelStatePath), { recursive: true })
      await writeFile(modelStatePath, JSON.stringify({ recent: [], favorite: [], variant: {}, extra: 1 }), 'utf8')
    })

    it('GET omits unknown root keys', async () => {
      const res = await app.request('/providers/model-state')

      expect(res.status).toBe(200)
      const data = await readJson(res, ModelPreferenceResponseSchema)
      expect(data).toEqual({ recent: [], favorite: [], variant: {} })
      expect(data).not.toHaveProperty('extra')
    })

    it('POST omits unknown root keys from the response but preserves them in the file', async () => {
      const res = await postModelState(app, { recent: { providerID: 'anthropic', modelID: 'claude' } })

      expect(res.status).toBe(200)
      const data = await readJson(res, ModelPreferenceResponseSchema)
      expect(data).toEqual({
        recent: [{ providerID: 'anthropic', modelID: 'claude' }],
        favorite: [],
        variant: {},
      })
      expect(data).not.toHaveProperty('extra')

      const file = JsonObjectSchema.parse(JSON.parse(await readFile(modelStatePath, 'utf8')))
      expect(file.extra).toBe(1)
    })
  })

  describe('GET /credentials', () => {
    it('lists only integrations that hold a credential connection', async () => {
      const client = createStubOpenCodeClient()
      vi.mocked(client.api.integration.list).mockResolvedValueOnce({
        location: LOCATION,
        data: [
          integrationFixture({
            id: 'anthropic',
            connections: [credentialConnection('cred_1')],
          }),
          integrationFixture({
            id: 'openai',
            connections: [{ type: 'env', name: 'OPENAI_API_KEY' }],
          }),
        ],
      })

      const res = await createCredentialApp(client).request('/providers/credentials')

      expect(res.status).toBe(200)
      expect(await readJson(res, CredentialListResponseSchema)).toEqual({ providers: ['anthropic'] })
    })

    it('maps a declared upstream error to 502 with the upstream message', async () => {
      const client = createStubOpenCodeClient()
      vi.mocked(client.api.integration.list).mockRejectedValueOnce(taggedError('UnknownError', 'upstream exploded'))

      const res = await createCredentialApp(client).request('/providers/credentials')

      expect(res.status).toBe(502)
      expect(await readJson(res, ErrorResponseSchema)).toEqual({ error: 'upstream exploded' })
    })

    it('maps an unreachable upstream to 502', async () => {
      const client = createStubOpenCodeClient()
      vi.mocked(client.api.integration.list).mockRejectedValueOnce(new ClientError('UnexpectedStatus'))

      const res = await createCredentialApp(client).request('/providers/credentials')

      expect(res.status).toBe(502)
      expect(await readJson(res, ErrorResponseSchema)).toEqual({
        error: 'Failed to list provider credentials',
        code: 'ClientError',
      })
    })
  })

  describe('GET /:id/credentials/status', () => {
    it('reports true when the integration holds a credential connection', async () => {
      const client = createStubOpenCodeClient()
      vi.mocked(client.api.integration.get).mockResolvedValueOnce({
        location: LOCATION,
        data: integrationFixture({
          connections: [credentialConnection('cred_1')],
        }),
      })

      const res = await createCredentialApp(client).request('/providers/anthropic/credentials/status')

      expect(res.status).toBe(200)
      expect(await readJson(res, CredentialStatusResponseSchema)).toEqual({ hasCredentials: true })
    })

    it('reports false when the integration only has env connections', async () => {
      const client = createStubOpenCodeClient()
      vi.mocked(client.api.integration.get).mockResolvedValueOnce({
        location: LOCATION,
        data: integrationFixture({
          connections: [{ type: 'env', name: 'ANTHROPIC_API_KEY' }],
        }),
      })

      const res = await createCredentialApp(client).request('/providers/anthropic/credentials/status')

      expect(res.status).toBe(200)
      expect(await readJson(res, CredentialStatusResponseSchema)).toEqual({ hasCredentials: false })
    })

    it('retries once after a loading integration becomes available', async () => {
      const client = createStubOpenCodeClient()
      const get = vi.mocked(client.api.integration.get)
      get.mockRejectedValueOnce(taggedError('IntegrationNotFoundError', 'Integration not found: anthropic'))
      get.mockResolvedValue({
        location: LOCATION,
        data: integrationFixture({
          connections: [credentialConnection('cred_1')],
        }),
      })

      const res = await createCredentialApp(client).request('/providers/anthropic/credentials/status')

      expect(res.status).toBe(200)
      expect(await readJson(res, CredentialStatusResponseSchema)).toEqual({ hasCredentials: true })
      expect(get).toHaveBeenCalledTimes(3)
    })

    it('returns 404 for a missing integration', async () => {
      vi.useFakeTimers()
      try {
        const client = createStubOpenCodeClient()
        vi.mocked(client.api.integration.get).mockRejectedValue(
          taggedError('IntegrationNotFoundError', 'Integration not found: nope'),
        )

        const pending = createCredentialApp(client).request('/providers/nope/credentials/status')
        await vi.runAllTimersAsync()
        const res = await pending

        expect(res.status).toBe(404)
        expect(await readJson(res, ErrorResponseSchema)).toEqual({
          error: 'Integration not found: nope',
          code: 'IntegrationNotFoundError',
        })
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('POST /:id/credentials', () => {
    function connectRequest(app: Hono, providerId: string = 'anthropic', body: JsonValue = { apiKey: 'sk-test' }) {
      return app.request(`/providers/${providerId}/credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    }

    it('connects the key through V2 integrations', async () => {
      const client = createStubOpenCodeClient()
      const connectKey = vi.mocked(client.api.integration.connect.key)

      const res = await connectRequest(createCredentialApp(client))

      expect(res.status).toBe(200)
      expect(await readJson(res, SuccessResponseSchema)).toEqual({ success: true })
      expect(connectKey).toHaveBeenCalledWith({ integrationID: 'anthropic', key: 'sk-test' })
    })

    it('forwards the form answer for key methods that declare required fields', async () => {
      const client = createStubOpenCodeClient()
      const connectKey = vi.mocked(client.api.integration.connect.key)

      const res = await connectRequest(createCredentialApp(client), 'azure', {
        apiKey: 'az-test',
        answer: { resourceName: 'my-models' },
      })

      expect(res.status).toBe(200)
      expect(await readJson(res, SuccessResponseSchema)).toEqual({ success: true })
      expect(connectKey).toHaveBeenCalledWith({
        integrationID: 'azure',
        key: 'az-test',
        answer: { resourceName: 'my-models' },
      })
    })

    it('returns 400 on an invalid body', async () => {
      const client = createStubOpenCodeClient()

      const res = await connectRequest(createCredentialApp(client), 'anthropic', {})

      expect(res.status).toBe(400)
      expect(vi.mocked(client.api.integration.connect.key)).not.toHaveBeenCalled()
    })

    it('retries once after a loading integration becomes available', async () => {
      const client = createStubOpenCodeClient()
      const connectKey = vi.mocked(client.api.integration.connect.key)
      connectKey.mockRejectedValueOnce(taggedError('IntegrationNotFoundError', 'Integration not found: anthropic'))

      const res = await connectRequest(createCredentialApp(client))

      expect(res.status).toBe(200)
      expect(await readJson(res, SuccessResponseSchema)).toEqual({ success: true })
      expect(connectKey).toHaveBeenCalledTimes(2)
      expect(vi.mocked(client.api.integration.get)).toHaveBeenCalledWith({
        integrationID: 'anthropic',
      })
    })

    it('returns 404 for a missing integration', async () => {
      vi.useFakeTimers()
      try {
        const client = createStubOpenCodeClient()
        const notFound = taggedError('IntegrationNotFoundError', 'Integration not found: nope')
        vi.mocked(client.api.integration.connect.key).mockRejectedValue(notFound)
        vi.mocked(client.api.integration.get).mockRejectedValue(notFound)

        const pending = connectRequest(createCredentialApp(client), 'nope')
        await vi.runAllTimersAsync()
        const res = await pending

        expect(res.status).toBe(404)
        expect(await readJson(res, ErrorResponseSchema)).toEqual({
          error: 'Integration not found: nope',
          code: 'IntegrationNotFoundError',
        })
        expect(vi.mocked(client.api.integration.connect.key)).toHaveBeenCalledTimes(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('returns 502 when the key is rejected', async () => {
      const client = createStubOpenCodeClient()
      vi.mocked(client.api.integration.connect.key).mockRejectedValueOnce(
        taggedError('InvalidRequestError', 'Missing required form field: account'),
      )

      const res = await connectRequest(createCredentialApp(client))

      expect(res.status).toBe(502)
      expect(await readJson(res, ErrorResponseSchema)).toEqual({
        error: 'Missing required form field: account',
        code: 'InvalidRequestError',
      })
    })
  })

  describe('DELETE /:id/credentials', () => {
    it('removes every credential connection of the integration', async () => {
      const client = createStubOpenCodeClient()
      vi.mocked(client.api.integration.get).mockResolvedValueOnce({
        location: LOCATION,
        data: integrationFixture({
          connections: [credentialConnection('cred_1'), credentialConnection('cred_2')],
        }),
      })
      const remove = vi.mocked(client.api.credential.remove)

      const res = await createCredentialApp(client).request('/providers/anthropic/credentials', { method: 'DELETE' })

      expect(res.status).toBe(200)
      expect(await readJson(res, SuccessResponseSchema)).toEqual({ success: true })
      expect(remove).toHaveBeenCalledTimes(2)
      expect(remove).toHaveBeenCalledWith({ credentialID: 'cred_1' })
      expect(remove).toHaveBeenCalledWith({ credentialID: 'cred_2' })
    })

    it('removes nothing when the integration has no credential connection', async () => {
      const client = createStubOpenCodeClient()
      vi.mocked(client.api.integration.get).mockResolvedValueOnce({
        location: LOCATION,
        data: integrationFixture({
          connections: [{ type: 'env', name: 'ANTHROPIC_API_KEY' }],
        }),
      })

      const res = await createCredentialApp(client).request('/providers/anthropic/credentials', { method: 'DELETE' })

      expect(res.status).toBe(200)
      expect(vi.mocked(client.api.credential.remove)).not.toHaveBeenCalled()
    })

    it('retries once after a loading integration becomes available', async () => {
      const client = createStubOpenCodeClient()
      const get = vi.mocked(client.api.integration.get)
      get.mockRejectedValueOnce(taggedError('IntegrationNotFoundError', 'Integration not found: anthropic'))
      get.mockResolvedValue({
        location: LOCATION,
        data: integrationFixture({
          connections: [credentialConnection('cred_1')],
        }),
      })

      const res = await createCredentialApp(client).request('/providers/anthropic/credentials', { method: 'DELETE' })

      expect(res.status).toBe(200)
      expect(await readJson(res, SuccessResponseSchema)).toEqual({ success: true })
      expect(vi.mocked(client.api.credential.remove)).toHaveBeenCalledWith({ credentialID: 'cred_1' })
      expect(get).toHaveBeenCalledTimes(3)
    })

    it('returns 404 for a missing integration', async () => {
      vi.useFakeTimers()
      try {
        const client = createStubOpenCodeClient()
        vi.mocked(client.api.integration.get).mockRejectedValue(
          taggedError('IntegrationNotFoundError', 'Integration not found: nope'),
        )

        const pending = createCredentialApp(client).request('/providers/nope/credentials', { method: 'DELETE' })
        await vi.runAllTimersAsync()
        const res = await pending

        expect(res.status).toBe(404)
        expect(await readJson(res, ErrorResponseSchema)).toEqual({
          error: 'Integration not found: nope',
          code: 'IntegrationNotFoundError',
        })
      } finally {
        vi.useRealTimers()
      }
    })
  })
})

const openCodeBinary = resolveOpenCode2Binary()

describe.skipIf(!openCodeBinary)('providers routes against a real OpenCode 2 server', () => {
  it.each([false, true])(
    'manages isolated native accounts without exposing values, deleteActive=%s',
    async (deleteActive) => {
      const serve = await startOpenCodeServe({
        env: { OPENCODE_DISABLE_CLAUDE_CODE: '1' },
      })
      try {
        const client = new FetchOpenCodeClient({
          baseUrl: serve.baseUrl,
          basicAuth: buildOpenCodeBasicAuth(serve.password),
          defaultDirectory: false,
        })
        const app = createCredentialApp(client)
        const first = await client.api.credential.create({
          integrationID: 'anthropic',
          label: 'First',
          value: { type: 'key', key: 'fixture-key-first' },
          activate: true,
        })
        const second = await client.api.credential.create({
          integrationID: 'anthropic',
          label: 'Second',
          value: { type: 'key', key: 'fixture-key-second' },
          activate: false,
        })
        const other = await client.api.credential.create({
          integrationID: 'openai',
          label: 'Other',
          value: { type: 'key', key: 'fixture-key-other' },
          activate: true,
        })
        const summary = await app.request('/providers/anthropic/accounts')
        expect(summary.status).toBe(200)
        const body = await summary.text()
        expect(body).not.toContain('fixture-key-')
        expect(JSON.parse(body)).toEqual({
          accounts: expect.arrayContaining([
            {
              id: first.id,
              integrationID: 'anthropic',
              label: 'First',
              active: true,
              type: 'key',
              methodID: null,
            },
            {
              id: second.id,
              integrationID: 'anthropic',
              label: 'Second',
              active: false,
              type: 'key',
              methodID: null,
            },
          ]),
        })
        const activated = await app.request(`/providers/anthropic/accounts/${second.id}/activate`, { method: 'POST' })
        expect(activated.status).toBe(200)
        const renamed = await app.request(`/providers/anthropic/accounts/${second.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ label: 'Renamed' }),
        })
        expect(renamed.status).toBe(200)
        const deletedId = deleteActive ? second.id : first.id
        const remainingId = deleteActive ? first.id : second.id
        const deleted = await app.request(`/providers/anthropic/accounts/${deletedId}`, { method: 'DELETE' })
        expect(deleted.status).toBe(200)
        const remaining = await client.api.credential.list()
        expect(remaining.map((entry) => entry.id).sort()).toEqual([remainingId, other.id].sort())
        expect(remaining.find((entry) => entry.id === remainingId)).toMatchObject({
          label: deleteActive ? 'First' : 'Renamed',
          active: true,
        })
        expect(remaining.find((entry) => entry.id === other.id)).toMatchObject({
          label: 'Other',
          active: true,
        })
      } finally {
        await serve.stop()
      }
    },
    120000,
  )

  it('connects an anthropic key and reports the credential', async () => {
    const serve = await startOpenCodeServe()
    try {
      const client = new FetchOpenCodeClient({
        baseUrl: serve.baseUrl,
        basicAuth: buildOpenCodeBasicAuth(serve.password),
      })
      const app = new Hono()
      app.route('/providers', createProvidersRoutes(client))

      await waitForOpenCodePluginsLoaded(client)

      const connectResponse = await app.request('/providers/anthropic/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'sk-ant-binary-test' }),
      })
      expect(connectResponse.status).toBe(200)

      const statusResponse = await app.request('/providers/anthropic/credentials/status')
      expect(statusResponse.status).toBe(200)
      expect(await readJson(statusResponse, CredentialStatusResponseSchema)).toEqual({ hasCredentials: true })

      const listResponse = await app.request('/providers/credentials')
      expect(listResponse.status).toBe(200)
      const { providers } = await readJson(listResponse, CredentialListResponseSchema)
      expect(providers).toContain('anthropic')
    } finally {
      await serve.stop()
    }
  }, 120000)

  it('connects an azure key together with its required resourceName form field', async () => {
    const serve = await startOpenCodeServe()
    try {
      const client = new FetchOpenCodeClient({
        baseUrl: serve.baseUrl,
        basicAuth: buildOpenCodeBasicAuth(serve.password),
      })
      const app = new Hono()
      app.route('/providers', createProvidersRoutes(client))

      await waitForOpenCodePluginsLoaded(client)

      const rejected = await app.request('/providers/azure/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'az-binary-test' }),
      })
      expect(rejected.status).toBe(502)
      expect(await readJson(rejected, ErrorResponseSchema)).toEqual({
        error: 'Missing required form field: resourceName',
        code: 'InvalidRequestError',
      })

      const connectResponse = await app.request('/providers/azure/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: 'az-binary-test',
          answer: { resourceName: 'my-models' },
        }),
      })
      expect(connectResponse.status).toBe(200)

      const statusResponse = await app.request('/providers/azure/credentials/status')
      expect(statusResponse.status).toBe(200)
      expect(await readJson(statusResponse, CredentialStatusResponseSchema)).toEqual({ hasCredentials: true })
    } finally {
      await serve.stop()
    }
  }, 120000)
})
