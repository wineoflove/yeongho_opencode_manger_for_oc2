import { describe, expect, it } from 'vitest'
import { act, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { IntegrationInfo, IntegrationMethod } from '@/api/oauth'
import type { ClaudeProxyAccount } from '@/api/claudeProxy'
import type { ProviderAccount } from '@opencode-manager/shared/schemas'
import { setLocale } from '@/i18n/locale'
import { renderWithProviders } from '@/test/render'
import { installPointerCapture } from '@/test/browserFakes'
import type { FetchRoute } from '@/test/fetchFake'
import { ProviderSettings } from './ProviderSettings'

const oauthMethod: IntegrationMethod = { id: 'oauth', type: 'oauth', label: 'OAuth' }
const keyMethod: IntegrationMethod = { type: 'key', label: 'API key' }
const commandMethod: IntegrationMethod = { id: 'command', type: 'command', label: 'Command', command: ['example-command'] }
const envMethod: IntegrationMethod = { type: 'env', names: ['ENV_ONLY_API_KEY'] }

interface ProviderSpec {
  id: string
  name: string
  modelCount?: number
  integrationID?: string
}

function catalogProvider(spec: ProviderSpec) {
  return { id: spec.id, name: spec.name, activation: 'enabled', integrationID: spec.integrationID }
}

function rawModel(providerID: string, index: number) {
  return {
    id: `${providerID}/model-${index}`,
    modelID: `model-${index}`,
    name: `model-${index}`,
    providerID,
    capabilities: { tools: true, input: ['text'], output: ['text'] },
    variants: [],
    enabled: true,
    status: 'active',
    limit: { context: 200000, output: 64000 },
    time: { released: 1 },
    cost: [{ input: 3, output: 15 }],
  }
}

function integration(
  id: string,
  name: string,
  methods: IntegrationMethod[],
  options: { connected?: boolean; connectionMethod?: 'key' | 'oauth'; source?: string } = {},
): IntegrationInfo {
  const fixture: IntegrationInfo = {
    id,
    name,
    methods,
    connections: options.connected
      ? [{ type: 'credential', id: `cred_${id}`, label: name, method: options.connectionMethod ?? 'key' }]
      : [],
  }
  return options.source === undefined ? fixture : { ...fixture, metadata: { source: options.source } }
}

const standardProviders: ProviderSpec[] = [
  { id: 'openai', name: 'OpenAI', modelCount: 2 },
  { id: 'google', name: 'Google', modelCount: 3 },
  { id: 'anthropic', name: 'Anthropic', modelCount: 1 },
  { id: 'together', name: 'Together AI', modelCount: 4 },
]

const standardIntegrations: IntegrationInfo[] = [
  integration('openai', 'OpenAI', [oauthMethod, keyMethod], { connected: true, connectionMethod: 'oauth' }),
  integration('google', 'Google', [oauthMethod]),
  integration('anthropic', 'Anthropic', [keyMethod], { connected: true }),
  integration('together', 'Together AI', [keyMethod]),
]

interface ProviderRenderOptions {
  providers?: ProviderSpec[]
  integrations?: IntegrationInfo[]
  integrationsStatus?: number
  proxyOwned?: boolean
  proxyAccounts?: ClaudeProxyAccount[]
  routes?: FetchRoute[]
}

function renderProviderSettings(options: ProviderRenderOptions = {}) {
  installPointerCapture()
  const providers = options.providers ?? standardProviders
  const integrations = options.integrations ?? standardIntegrations
  const fetchRoutes: FetchRoute[] = [
    ...(options.routes ?? []),
    {
      method: 'GET',
      path: '/api/providers/claude-proxy/status',
      respond: () => ({ json: { configured: options.proxyOwned ?? false, ownsInference: options.proxyOwned ?? false } }),
    },
    {
      method: 'GET',
      path: '/api/providers/claude-proxy/accounts',
      respond: () => ({
        json: { configured: true, observedAt: '2026-11-12T08:00:00Z', accounts: options.proxyAccounts ?? [] },
      }),
    },
    { method: 'GET', path: '/api/opencode/api/provider', respond: () => ({ json: { data: providers.map(catalogProvider) } }) },
    {
      method: 'GET',
      path: '/api/opencode/api/model',
      respond: () => ({
        json: { data: providers.flatMap((spec) => Array.from({ length: spec.modelCount ?? 0 }, (_, i) => rawModel(spec.id, i))) },
      }),
    },
    {
      method: 'GET',
      path: '/api/opencode/api/integration',
      respond: () => options.integrationsStatus
        ? { status: options.integrationsStatus, json: { error: 'private-integration-detail' } }
        : { json: { data: integrations } },
    },
    {
      method: 'GET',
      path: '/api/oauth/auth-methods',
      respond: () => ({ json: { providers: Object.fromEntries(integrations.map((entry) => [entry.id, entry.methods])) } }),
    },
    {
      method: 'POST',
      path: '/api/oauth/:providerId/oauth/authorize',
      respond: () => ({
        json: { attemptID: 'attempt-1', url: 'https://provider.example.com/oauth', instructions: 'Enter code: ABCD-1234', mode: 'auto' },
      }),
    },
    { method: 'GET', path: '/api/oauth/:providerId/oauth/:attemptId', respond: () => ({ json: { status: 'pending' } }) },
    { method: 'DELETE', path: '/api/oauth/:providerId/oauth/:attemptId', respond: () => ({}) },
    { method: 'DELETE', path: '/api/providers/:providerId/credentials', respond: () => ({ json: { success: true } }) },
    { method: 'POST', path: '/api/providers/:providerId/credentials', respond: () => ({ json: { success: true } }) },
    { method: 'GET', path: '/api/providers/:providerId/accounts', respond: () => ({ json: { accounts: [] } }) },
    { method: 'GET', path: '/api/providers/:providerId/pool', respond: () => ({ json: { supported: false } }) },
    { method: 'GET', path: '/api/providers/:providerId/rate-limits', respond: () => ({ json: { persistence: 'memory', observations: [] } }) },
    {
      method: 'GET',
      path: '/api/providers/claude-agent/external-login',
      respond: () => ({ json: { integrationID: 'claude-agent', status: 'unavailable' } }),
    },
  ]
  return renderWithProviders(<ProviderSettings />, { auth: false, theme: false, tts: false, fetchRoutes })
}

function rowFor(name: string): HTMLElement {
  const row = screen.getByText(name).closest('.py-3')
  if (!(row instanceof HTMLElement)) throw new Error(`No provider row for ${name}`)
  return row
}

function cardFor(name: string): HTMLElement {
  const card = screen.getByText(name).closest('.bg-card')
  if (!(card instanceof HTMLElement)) throw new Error(`No provider card for ${name}`)
  return card
}

function proxyAccount(fields: Pick<ClaudeProxyAccount, 'id' | 'provider'> & Partial<ClaudeProxyAccount>): ClaudeProxyAccount {
  return {
    label: null,
    enabled: true,
    available: true,
    needsSignIn: false,
    canRelogin: false,
    successCount: 0,
    failureCount: 0,
    lastRefreshedAt: null,
    nextRetryAt: null,
    ...fields,
  }
}

function account(id: string, label: string, active: boolean): ProviderAccount {
  return { id, integrationID: 'openai', label, active, type: 'oauth', methodID: 'oauth' }
}

async function openDirectLogin(user: ReturnType<typeof userEvent.setup>) {
  const toggle = await screen.findByRole('button', { name: 'Direct login (advanced)' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await user.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const content = document.getElementById(toggle.getAttribute('aria-controls') ?? '')
  if (!content) throw new Error('Direct login content is not controlled by its toggle')
  return content
}

describe('ProviderSettings', () => {
  it('makes CLIProxy accounts primary and does not fetch direct providers before expansion', async () => {
    const { fetchFake } = renderProviderSettings({
      proxyOwned: true,
      proxyAccounts: [
        proxyAccount({ id: 'aa47ac1b75dc0765', provider: 'claude', label: 'work@example.com' }),
        proxyAccount({ id: 'bb47ac1b75dc0765', provider: 'claude', available: false }),
        proxyAccount({ id: 'cc47ac1b75dc0765', provider: 'openai', label: 'chatgpt@example.com' }),
      ],
    })
    const claude = await screen.findByRole('region', { name: 'Claude' })
    expect(within(claude).getByText('work@example.com')).toBeInTheDocument()
    expect(within(claude).getByText('Account 2')).toBeInTheDocument()
    expect(within(claude).getByText('1/2 available')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'OpenAI' })).getByText('chatgpt@example.com')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Direct login (advanced)' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('heading', { name: 'OAuth Providers' })).not.toBeInTheDocument()
    expect(fetchFake.findRequests('GET', '/api/opencode/api/provider')).toHaveLength(0)
    expect(fetchFake.findRequests('GET', '/api/opencode/api/integration')).toHaveLength(0)
    expect(fetchFake.unmatchedRequests).toEqual([])
  })

  it.each([false, true])('hides catalog aliases and integration-only proxy providers when ownership is unknown: %s', async (unknown) => {
    const user = userEvent.setup()
    const { fetchFake } = renderProviderSettings({
      proxyOwned: true,
      providers: [{ id: 'catalog-openai', name: 'OpenAI Catalog', integrationID: 'openai', modelCount: 2 }],
      routes: unknown ? [{
        method: 'GET',
        path: '/api/providers/claude-proxy/status',
        respond: () => ({ status: 502, json: { error: 'private-ownership-detail' } }),
      }] : [],
    })
    if (unknown) {
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not confirm whether CLIProxy manages the AI accounts. Direct Claude and OpenAI sign-ins stay hidden until it is confirmed.',
      )
    }
    const direct = await openDirectLogin(user)
    expect(await within(direct).findByText('Google')).toBeInTheDocument()
    expect(within(direct).getByText('Managed in CLIProxy: OpenAI, Anthropic')).toBeInTheDocument()
    expect(within(direct).getByText(
      "Accounts signed in here do not go through CLIProxy. Manage Claude and OpenAI accounts in 'AI accounts' above.",
    )).toBeInTheDocument()
    await user.click(within(direct).getByRole('button', { name: /^Connected/ }))
    expect(within(direct).queryByText('OpenAI', { exact: true })).not.toBeInTheDocument()
    expect(within(direct).queryByText('Anthropic', { exact: true })).not.toBeInTheDocument()
    expect(within(direct).queryByText('Claude Agent')).not.toBeInTheDocument()
    expect(within(direct).getByText('Together AI')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', '/api/providers/openai/accounts')).toHaveLength(0)
    expect(fetchFake.findRequests('GET', '/api/providers/anthropic/accounts')).toHaveLength(0)
    if (unknown) expect(fetchFake.findRequests('GET', '/api/providers/claude-proxy/accounts')).toHaveLength(0)
    expect(screen.queryByText(/private-ownership-detail/)).not.toBeInTheDocument()
  })

  it('masks a CLIProxy account list failure', async () => {
    renderProviderSettings({
      proxyOwned: true,
      routes: [{
        method: 'GET',
        path: '/api/providers/claude-proxy/accounts',
        respond: () => ({ status: 502, json: { error: 'private-upstream-detail', code: 'UNAVAILABLE' } }),
      }],
    })
    expect(await screen.findByText('Could not reach CLIProxy. Try again in a moment.')).toBeInTheDocument()
    expect(screen.queryByText(/private-upstream-detail/)).not.toBeInTheDocument()
  })

  it.each(['proxy', 'unavailable'] as const)('closes native auth dialogs and fails closed when ownership changes to %s', async (next) => {
    const user = userEvent.setup()
    let changed = false
    const { queryClient } = renderProviderSettings({
      routes: [{
        method: 'GET',
        path: '/api/providers/claude-proxy/status',
        respond: () => changed && next === 'unavailable'
          ? { status: 502, json: { error: 'private-ownership-detail' } }
          : { json: { configured: changed, ownsInference: changed } },
      }],
    })
    await screen.findByText('OpenAI')
    await user.click(within(rowFor('OpenAI')).getByRole('button', { name: 'Add API key' }))
    await screen.findByRole('dialog', { name: 'Add OpenAI API key' })
    changed = true
    await act(async () => { await queryClient.refetchQueries({ queryKey: ['claude-proxy', 'ownership'] }) })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const direct = await openDirectLogin(user)
    await within(direct).findByText('Google')
    expect(within(direct).queryByText('OpenAI', { exact: true })).not.toBeInTheDocument()
    expect(within(direct).queryByText('Anthropic', { exact: true })).not.toBeInTheDocument()
  })

  it('shows the native layout and preserves its container-query columns and disclosures', async () => {
    const { fetchFake } = renderProviderSettings()
    const oauthHeading = await screen.findByRole('heading', { name: 'OAuth Providers' })
    const oauthColumn = oauthHeading.closest('div.min-w-0')
    const keyColumn = screen.getByRole('heading', { name: 'API Keys' }).closest('div.min-w-0')
    expect(oauthColumn?.parentElement).toBe(keyColumn?.parentElement)
    expect(oauthColumn?.parentElement).toHaveClass('grid', '@min-[1000px]:grid-cols-2', '@min-[1000px]:items-start')
    expect(oauthColumn?.parentElement?.parentElement).toHaveClass('@container', 'w-full', 'max-w-7xl')
    expect(screen.queryByRole('heading', { name: 'AI accounts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Direct login (advanced)' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Available Providers/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: /^Connected/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByPlaceholderText('Search providers...')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', '/api/providers/claude-proxy/accounts')).toHaveLength(0)
  })

  it('renders OAuth divider rows with credential connection status and additive account actions', async () => {
    renderProviderSettings()
    await screen.findByText('OpenAI')
    const connected = rowFor('OpenAI')
    expect(connected).toHaveClass('flex-wrap')
    expect(connected.parentElement).toHaveClass('divide-y', 'divide-border')
    expect(within(connected).getByText('2 models')).toBeInTheDocument()
    expect(within(connected).getByText('Connected')).toBeInTheDocument()
    expect(within(connected).getByRole('button', { name: 'Add account' })).toBeInTheDocument()
    expect(within(connected).getByRole('button', { name: 'Add API key' })).toBeInTheDocument()
    expect(within(connected).getByRole('button', { name: 'Remove all accounts' })).toBeInTheDocument()
    const disconnected = rowFor('Google')
    expect(within(disconnected).getByText('3 models')).toBeInTheDocument()
    expect(within(disconnected).getByText('Not Connected')).toBeInTheDocument()
    expect(within(disconnected).getByRole('button', { name: 'Connect' })).toBeInTheDocument()
    expect(within(disconnected).queryByRole('button', { name: 'Add API key' })).not.toBeInTheDocument()
    expect(within(disconnected).queryByRole('button', { name: 'Remove all accounts' })).not.toBeInTheDocument()
  })

  it('keeps connected key actions additive and the key input masked', async () => {
    const user = userEvent.setup()
    renderProviderSettings()
    await screen.findByText('OpenAI')
    expect(screen.queryByText('Anthropic')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Connected/ }))
    const card = cardFor('Anthropic')
    expect(within(card).getByRole('button', { name: 'Remove all accounts for Anthropic' })).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'Add another API key for Anthropic' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Anthropic API key' })
    expect(within(dialog).getByLabelText('API Key')).toHaveAttribute('type', 'password')
    expect(within(dialog).getByText(
      'This key is saved as a new account and becomes the selected account. Existing accounts are kept.',
    )).toBeInTheDocument()
    expect(screen.queryByText('Update Anthropic API Key')).not.toBeInTheDocument()
  })

  it('filters integration-only providers in the existing taller search list', async () => {
    const user = userEvent.setup()
    const { container } = renderProviderSettings({
      providers: [],
      integrations: [
        integration('together', 'Together AI', [keyMethod]),
        integration('mistral', 'Mistral', [keyMethod]),
      ],
    })
    await screen.findByText('Together AI')
    const list = container.querySelector('.max-h-96')
    expect(list).toBeInTheDocument()
    expect(screen.getByText('Mistral')).toBeInTheDocument()
    await user.type(screen.getByPlaceholderText('Search providers...'), 'together')
    expect(screen.getByText('Together AI')).toBeInTheDocument()
    expect(screen.queryByText('Mistral')).not.toBeInTheDocument()
  })

  it('starts first-account OAuth authorization with the integration method ID', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderProviderSettings()
    await screen.findByText('Google')
    await user.click(within(rowFor('Google')).getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('heading', { name: 'Complete Google Authentication' })).toBeInTheDocument()
    expect(fetchFake.lastRequest('POST', '/api/oauth/google/oauth/authorize')?.body).toEqual({ methodID: 'oauth' })
  })

  it('keeps saved account controls while adding OAuth and API-key accounts', async () => {
    const user = userEvent.setup()
    renderProviderSettings({
      routes: [{
        method: 'GET',
        path: '/api/providers/openai/accounts',
        respond: () => ({ json: { accounts: [account('work', 'Work ChatGPT', true), account('personal', 'Personal ChatGPT', false)] } }),
      }],
    })
    await screen.findByText('Work ChatGPT')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use account Personal ChatGPT' })).toBeEnabled())
    expect(screen.getByRole('button', { name: 'Rename account Work ChatGPT' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete account Work ChatGPT' })).toBeInTheDocument()
    await user.click(within(rowFor('OpenAI')).getByRole('button', { name: 'Add account' }))
    const oauthDialog = await screen.findByRole('dialog', { name: 'Add OpenAI account' })
    expect(within(oauthDialog).getByText(
      'Select an authentication method for the new account. Existing accounts are kept, and the new account becomes the selected account.',
    )).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.click(within(rowFor('OpenAI')).getByRole('button', { name: 'Add API key' }))
    expect(await screen.findByRole('dialog', { name: 'Add OpenAI API key' })).toBeInTheDocument()
    expect(screen.getByText('Work ChatGPT')).toBeInTheDocument()
  })

  it.each(['key', 'oauth'] as const)('uses %s credential status without replacing existing accounts', async (connectionMethod) => {
    const user = userEvent.setup()
    renderProviderSettings({
      providers: [],
      integrations: [integration('mixed', 'Mixed Provider', [oauthMethod, keyMethod], { connected: true, connectionMethod })],
    })
    await screen.findByText('Mixed Provider')
    const row = rowFor('Mixed Provider')
    const name = connectionMethod === 'key' ? 'Add another API key for Mixed Provider' : 'Add API key'
    await user.click(within(row).getByRole('button', { name }))
    expect(await screen.findByRole('dialog', { name: 'Add Mixed Provider API key' })).toBeInTheDocument()
  })

  it('lists an unconfigured integration-only provider and saves its first key using the integration ID', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderProviderSettings({
      providers: [],
      integrations: [integration('openrouter', 'OpenRouter', [keyMethod])],
    })
    await screen.findByText('OpenRouter')
    expect(screen.getByRole('button', { name: /Available Providers/ })).toHaveTextContent('1')
    await user.click(screen.getByRole('button', { name: 'Add Key' }))
    const dialog = await screen.findByRole('dialog', { name: 'Connect OpenRouter' })
    await user.type(within(dialog).getByLabelText('API Key'), 'fixture-not-a-real-key')
    await user.click(within(dialog).getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/providers/openrouter/credentials')?.body).toEqual({
      apiKey: 'fixture-not-a-real-key',
    }))
    expect(fetchFake.unmatchedRequests).toEqual([])
  })

  it('groups shared integrations and preserves model provider IDs for quota and pool requests', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderProviderSettings({
      providers: [
        { id: 'catalog-one', name: 'Catalog One', modelCount: 2, integrationID: 'shared-integration' },
        { id: 'catalog-two', name: 'Catalog Two', modelCount: 3, integrationID: 'shared-integration' },
      ],
      integrations: [integration('shared-integration', 'Shared Integration', [oauthMethod], { connected: true })],
    })
    await screen.findByText('Shared Integration')
    expect(screen.getAllByText('Shared Integration')).toHaveLength(1)
    expect(screen.getByText('5 models')).toBeInTheDocument()
    await waitFor(() => expect(fetchFake.findRequests('GET', '/api/providers/shared-integration/accounts')).toHaveLength(1))
    expect(fetchFake.findRequests('GET', '/api/providers/catalog-one/pool')).toHaveLength(1)
    expect(fetchFake.findRequests('GET', '/api/providers/shared-integration/pool')).toHaveLength(0)
    for (const summary of screen.getAllByText('API limit observations')) await user.click(summary)
    await waitFor(() => expect(fetchFake.findRequests('GET', '/api/providers/catalog-two/rate-limits')).toHaveLength(1))
    expect(fetchFake.findRequests('GET', '/api/providers/catalog-one/rate-limits')).toHaveLength(1)
    expect(fetchFake.findRequests('GET', '/api/providers/shared-integration/rate-limits')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Add account' }))
    const oauthDialog = await screen.findByRole('dialog', { name: 'Add Shared Integration account' })
    await user.click(within(oauthDialog).getByRole('button', { name: 'OAuth' }))
    await screen.findByRole('heading', { name: 'Complete Shared Integration Authentication' })
    expect(fetchFake.lastRequest('POST', '/api/oauth/shared-integration/oauth/authorize')?.body).toEqual({ methodID: 'oauth' })
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Remove all accounts' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove all accounts for Shared Integration' })
    await user.click(within(dialog).getByRole('button', { name: 'Remove all accounts' }))
    await waitFor(() => expect(fetchFake.findRequests('DELETE', '/api/providers/shared-integration/credentials')).toHaveLength(1))
    expect(fetchFake.unmatchedRequests).toEqual([])
  })

  it('refreshes integration credential status after adding a key to a catalog alias', async () => {
    const user = userEvent.setup()
    let connected = false
    const { fetchFake } = renderProviderSettings({
      providers: [{ id: 'model-provider', name: 'Catalog Provider', integrationID: 'auth-provider', modelCount: 1 }],
      integrations: [integration('auth-provider', 'Auth Provider', [keyMethod])],
      routes: [
        {
          method: 'GET',
          path: '/api/opencode/api/integration',
          respond: () => ({ json: { data: [integration('auth-provider', 'Auth Provider', [keyMethod], { connected })] } }),
        },
        {
          method: 'POST',
          path: '/api/providers/auth-provider/credentials',
          respond: () => {
            connected = true
            return { json: { success: true } }
          },
        },
      ],
    })
    await screen.findByText('Auth Provider')
    expect(screen.queryByText('Catalog Provider')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add Key' }))
    const dialog = await screen.findByRole('dialog', { name: 'Connect Auth Provider' })
    await user.type(within(dialog).getByLabelText('API Key'), 'fixture-not-a-real-key')
    await user.click(within(dialog).getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: /^Connected/ })).toHaveTextContent('1'))
    await user.click(screen.getByRole('button', { name: /^Connected/ }))
    expect(screen.getByRole('button', { name: 'Add another API key for Auth Provider' })).toBeInTheDocument()
    await user.click(screen.getByText('API limit observations'))
    await waitFor(() => expect(fetchFake.findRequests('GET', '/api/providers/model-provider/rate-limits')).toHaveLength(1))
    expect(fetchFake.findRequests('GET', '/api/providers/auth-provider/rate-limits')).toHaveLength(0)
    expect(fetchFake.findRequests('GET', '/api/providers/credentials')).toHaveLength(0)
    expect(fetchFake.findRequests('POST', '/api/providers/model-provider/credentials')).toHaveLength(0)
  })

  it.each([
    ['POOL_ACCOUNT_IN_USE', 'Remove the referenced accounts from the pool configuration first. No accounts were deleted.'],
    ['POOL_CONFIG_UNAVAILABLE', 'The pool configuration could not be checked. No accounts were deleted.'],
  ])('masks remove-all rejection details: %s', async (code, message) => {
    const user = userEvent.setup()
    renderProviderSettings({
      routes: [{
        method: 'DELETE',
        path: '/api/providers/openai/credentials',
        respond: () => ({ status: 409, json: { error: 'private-fixture', code } }),
      }],
    })
    await screen.findByText('OpenAI')
    await user.click(screen.getByRole('button', { name: 'Remove all accounts' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove all accounts for OpenAI' })
    await user.click(within(dialog).getByRole('button', { name: 'Remove all accounts' }))
    expect(await within(dialog).findByText(message)).toHaveAttribute('role', 'alert')
    expect(screen.queryByText('private-fixture')).not.toBeInTheDocument()
  })

  it('removes all accounts only after an explicit confirmation and closes on success', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderProviderSettings()
    await screen.findByText('OpenAI')
    await user.click(screen.getByRole('button', { name: 'Remove all accounts' }))
    let dialog = await screen.findByRole('dialog', { name: 'Remove all accounts for OpenAI' })
    expect(within(dialog).getByText(
      'This removes every saved account for OpenAI, including the selected account. To remove only one account, use Delete next to that account.',
    )).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(fetchFake.findRequests('DELETE', '/api/providers/openai/credentials')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Remove all accounts' }))
    dialog = await screen.findByRole('dialog', { name: 'Remove all accounts for OpenAI' })
    await user.click(within(dialog).getByRole('button', { name: 'Remove all accounts' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(fetchFake.findRequests('DELETE', '/api/providers/openai/credentials')).toHaveLength(1)
  })

  it('keeps failed remove-all confirmation open and refreshes remaining accounts without exposing errors', async () => {
    const user = userEvent.setup()
    let accounts = [account('work', 'Work ChatGPT', true), account('personal', 'Personal ChatGPT', false)]
    renderProviderSettings({
      routes: [
        { method: 'GET', path: '/api/providers/openai/accounts', respond: () => ({ json: { accounts } }) },
        {
          method: 'DELETE',
          path: '/api/providers/openai/credentials',
          respond: () => {
            accounts = accounts.filter((entry) => entry.id !== 'work')
            return { status: 500, json: { error: 'secret-upstream-detail' } }
          },
        },
      ],
    })
    await screen.findByText('Work ChatGPT')
    await user.click(screen.getByRole('button', { name: 'Remove all accounts' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove all accounts for OpenAI' })
    await user.click(within(dialog).getByRole('button', { name: 'Remove all accounts' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not confirm that every account was removed.')
    expect(screen.getByRole('dialog', { name: 'Remove all accounts for OpenAI' })).toBe(dialog)
    expect(screen.queryByText(/secret-upstream-detail/)).not.toBeInTheDocument()
    expect(screen.queryByText('Work ChatGPT')).not.toBeInTheDocument()
    expect(screen.getByText('Personal ChatGPT')).toBeInTheDocument()
  })

  it('keeps the Claude Agent panel when the catalog is empty', async () => {
    renderProviderSettings({ providers: [], integrations: [] })
    expect(await screen.findByRole('region', { name: 'Claude Agent' })).toBeInTheDocument()
    expect(screen.getByText('No OAuth-capable providers available.')).toBeInTheDocument()
  })

  it.each([false, true])('keeps Claude Agent out of normal provider lists when connected: %s', async (connected) => {
    const user = userEvent.setup()
    renderProviderSettings({
      providers: [{ id: 'claude-agent-models', name: 'Agent Catalog', modelCount: 2, integrationID: 'claude-agent' }],
      integrations: [
        integration('claude-agent', 'Agent Integration', [{ id: 'claude-login', type: 'external', label: 'Claude Code' }], { connected }),
        integration('together', 'Together AI', [keyMethod]),
      ],
    })
    await screen.findByText('Together AI')
    await user.click(screen.getByRole('button', { name: /^Connected/ }))
    expect(screen.queryByText('Agent Catalog')).not.toBeInTheDocument()
    expect(screen.queryByText('Agent Integration')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Claude Agent' })).toBeInTheDocument()
  })

  it('lists OAuth integrations that are absent from the active catalog without fabricated quota IDs', async () => {
    renderProviderSettings({ providers: [], integrations: [integration('github-copilot', 'GitHub Copilot', [oauthMethod])] })
    expect(await screen.findByText('GitHub Copilot')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument()
    expect(screen.queryByText('API limit observations')).not.toBeInTheDocument()
  })

  it.each([false, true])('excludes disconnected command/env-only entries and keeps connected non-key accounts, catalog: %s', async (withCatalog) => {
    const user = userEvent.setup()
    renderProviderSettings({
      providers: withCatalog ? [
        { id: 'command-only', name: 'Command Only', modelCount: 1 },
        { id: 'connected-command', name: 'Connected Command', modelCount: 1 },
        { id: 'env-only', name: 'Environment Only', modelCount: 1 },
        { id: 'empty-methods', name: 'No Auth Methods', modelCount: 1 },
      ] : [],
      integrations: [
        integration('command-only', 'Command Only', [commandMethod]),
        integration('connected-command', 'Connected Command', [commandMethod], { connected: true }),
        integration('env-only', 'Environment Only', [envMethod]),
        integration('empty-methods', 'No Auth Methods', []),
      ],
    })
    expect(await screen.findByRole('button', { name: /Available Providers/ })).toHaveTextContent('0')
    expect(screen.queryByText('Command Only')).not.toBeInTheDocument()
    expect(screen.queryByText('Environment Only')).not.toBeInTheDocument()
    expect(screen.queryByText('No Auth Methods')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Connected/ }))
    const card = cardFor('Connected Command')
    expect(within(card).getByRole('button', { name: 'Remove all accounts for Connected Command' })).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /API key/ })).not.toBeInTheDocument()
  })

  it('does not treat environment connections as saved credentials', async () => {
    renderProviderSettings({
      providers: [],
      integrations: [{
        ...integration('env-key', 'Environment Key', [keyMethod]),
        connections: [{ type: 'env', name: 'ENV_ONLY_API_KEY' }],
      }],
    })
    await screen.findByText('Environment Key')
    expect(screen.getByRole('button', { name: /^Connected/ })).toHaveTextContent('0')
    expect(screen.getByRole('button', { name: 'Add Key' })).toBeInTheDocument()
  })

  it('excludes MCP integrations even with credentials or a catalog entry', async () => {
    renderProviderSettings({
      providers: [{ id: 'mcp-models', name: 'MCP Catalog', integrationID: 'mcp-connected', modelCount: 1 }],
      integrations: [
        integration('github-copilot', 'GitHub Copilot', [oauthMethod]),
        integration('mcp_figma', 'figma', [oauthMethod], { source: 'mcp' }),
        integration('mcp-connected', 'Connected MCP', [keyMethod], { source: 'mcp', connected: true }),
      ],
    })
    await screen.findByText('GitHub Copilot')
    expect(screen.queryByText('figma')).not.toBeInTheDocument()
    expect(screen.queryByText('MCP Catalog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Connected/ })).toHaveTextContent('0')
  })

  it('shows a masked integration error instead of guessing credential status', async () => {
    renderProviderSettings({ integrationsStatus: 500 })
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load provider integrations.')
    expect(screen.queryByText('OpenAI')).not.toBeInTheDocument()
    expect(screen.queryByText('No OAuth-capable providers available.')).not.toBeInTheDocument()
    expect(screen.queryByText('private-integration-detail')).not.toBeInTheDocument()
  })

  it('keeps loaded providers on an integration refetch failure', async () => {
    let failed = false
    const { queryClient } = renderProviderSettings({
      routes: [{
        method: 'GET',
        path: '/api/opencode/api/integration',
        respond: () => failed
          ? { status: 500, json: { error: 'private-refetch-detail' } }
          : { json: { data: standardIntegrations } },
      }],
    })
    await screen.findByText('OpenAI')
    failed = true
    await act(async () => { await queryClient.refetchQueries({ queryKey: ['provider-integrations'] }) })
    expect(screen.queryByText('Unable to load provider integrations.')).not.toBeInTheDocument()
    expect(screen.getByText('OpenAI')).toBeInTheDocument()
  })

  it('keeps Korean direct-provider labels and integration errors localized', async () => {
    setLocale('ko')
    const { unmount } = renderProviderSettings()
    expect(await screen.findByRole('heading', { name: 'OAuth 제공자' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '계정 추가' })).toBeInTheDocument()
    unmount()
    renderProviderSettings({ integrationsStatus: 500 })
    expect(await screen.findByRole('alert')).toHaveTextContent('제공자 연동 정보를 불러오지 못했습니다.')
  })
})
