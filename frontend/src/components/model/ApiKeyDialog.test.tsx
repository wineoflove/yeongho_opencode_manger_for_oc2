import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ApiKeyDialog } from './ApiKeyDialog'
import { renderWithProviders } from '@/test/render'
import type { FetchRoute } from '@/test/fetchFake'
import type { Provider } from '@/api/providers'
import type { IntegrationMethod } from '@/api/oauth'

type ProviderAuthMethods = Record<string, IntegrationMethod[]>

function providerFixture(id: string, name: string): Provider {
  return { id, name, models: [] }
}

const azureProvider = providerFixture('azure', 'Azure')
const anthropicProvider = providerFixture('anthropic', 'Anthropic')
const openAIProvider = providerFixture('openai', 'OpenAI')

const defaultAuthMethods = {
  azure: [
    {
      type: 'key',
      label: 'API key',
      form: [
        {
          key: 'resourceName',
          type: 'string',
          title: 'Enter Azure Resource Name',
          placeholder: 'e.g. my-models',
          required: true,
        },
      ],
    },
  ],
  anthropic: [{ type: 'key', label: 'API key' }],
  openai: [
    {
      id: 'fixture-chatgpt-login',
      type: 'oauth',
      label: 'ChatGPT Pro/Plus',
      form: [{ key: 'workspace', type: 'string', title: 'ChatGPT workspace', required: true }],
    },
    { type: 'key', label: 'Manually enter API Key' },
    { type: 'env', names: ['OPENAI_API_KEY'] },
  ],
} satisfies ProviderAuthMethods

interface RenderOptions {
  hasAccounts?: boolean
  authMethods?: ProviderAuthMethods
  save?: FetchRoute['respond']
}

function renderDialog(provider: Provider, options: RenderOptions = {}) {
  const onSuccess = vi.fn()
  const result = renderWithProviders(
    <ApiKeyDialog open onOpenChange={vi.fn()} provider={provider} onSuccess={onSuccess} hasAccounts={options.hasAccounts ?? false} />,
    {
      auth: false,
      theme: false,
      toaster: false,
      fetchRoutes: [
        {
          method: 'GET',
          path: '/api/oauth/auth-methods',
          respond: () => ({ json: { providers: options.authMethods ?? defaultAuthMethods } }),
        },
        {
          method: 'POST',
          path: '/api/providers/:providerId/credentials',
          respond: options.save ?? (() => ({ json: { success: true } })),
        },
      ],
    },
  )
  return { ...result, onSuccess }
}

describe('ApiKeyDialog', () => {
  it('submits the api key alone for key methods without form fields', async () => {
    const user = userEvent.setup()
    const { onSuccess, fetchFake } = renderDialog(anthropicProvider)

    await user.type(await screen.findByLabelText('API Key'), 'sk-ant-test')
    await user.click(screen.getByRole('button', { name: 'Connect' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', '/api/providers/anthropic/credentials')?.body).toEqual({
        apiKey: 'sk-ant-test',
      })
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it('adds another Anthropic key as the selected account while keeping existing accounts', async () => {
    const user = userEvent.setup()
    const { onSuccess, fetchFake } = renderDialog(anthropicProvider, { hasAccounts: true })

    const dialog = await screen.findByRole('dialog', { name: 'Add Anthropic API key' })
    expect(
      within(dialog).getByText(
        'This key is saved as a new account and becomes the selected account. Existing accounts are kept.',
      ),
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText('API Key'), 'sk-ant-second')
    await user.click(screen.getByRole('button', { name: 'Add Key' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', '/api/providers/anthropic/credentials')?.body).toEqual({
        apiKey: 'sk-ant-second',
      })
    })
    expect(onSuccess).toHaveBeenCalledOnce()
  })

  it('stores a key through the key method of a mixed OpenAI integration without its OAuth fields', async () => {
    const user = userEvent.setup()
    const { onSuccess, fetchFake } = renderDialog(openAIProvider, { hasAccounts: true })

    expect(await screen.findByText('OPENAI_API_KEY')).toBeInTheDocument()
    expect(screen.queryByLabelText('ChatGPT workspace')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('API Key'), 'sk-openai-second')
    await user.click(screen.getByRole('button', { name: 'Add Key' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', '/api/providers/openai/credentials')?.body).toEqual({
        apiKey: 'sk-openai-second',
      })
    })
    expect(onSuccess).toHaveBeenCalledOnce()
  })

  it('renders required key method fields and submits their answers with the api key', async () => {
    const user = userEvent.setup()
    const { onSuccess, fetchFake } = renderDialog(azureProvider)

    await user.type(await screen.findByLabelText('API Key'), 'az-test')
    await user.type(screen.getByLabelText('Enter Azure Resource Name'), 'my-models')
    await user.click(screen.getByRole('button', { name: 'Connect' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', '/api/providers/azure/credentials')?.body).toEqual({
        apiKey: 'az-test',
        answer: { resourceName: 'my-models' },
      })
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it('loads form fields and stores a key using the distinct integration ID', async () => {
    const user = userEvent.setup()
    const { onSuccess, fetchFake } = renderDialog({
      ...providerFixture('deployment-models', 'Deployment models'),
      integrationID: 'azure',
    })
    await user.type(await screen.findByLabelText('API Key'), 'fixture-key')
    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled()
    await user.type(screen.getByLabelText('Enter Azure Resource Name'), 'fixture-resource')
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/providers/azure/credentials')?.body).toEqual({
        apiKey: 'fixture-key',
        answer: { resourceName: 'fixture-resource' },
      }),
    )
    expect(onSuccess).toHaveBeenCalledOnce()
  })

  it('shows only server-declared environment names for the authentication integration', async () => {
    const { fetchFake } = renderDialog({
      ...providerFixture('model-provider', 'Models'),
      integrationID: 'auth-provider',
    }, {
      authMethods: {
        'auth-provider': [{ type: 'key' }, { type: 'env', names: ['DECLARED_TOKEN'] }],
      },
    })
    expect(await screen.findByText('DECLARED_TOKEN')).toBeInTheDocument()
    expect(screen.queryByText('MODEL-PROVIDER_API_KEY')).not.toBeInTheDocument()
    expect(fetchFake.requests.filter((request) => request.method === 'POST')).toEqual([])
  })

  it('keeps Connect disabled until the required key method field is filled', async () => {
    const user = userEvent.setup()
    renderDialog(azureProvider)

    await user.type(await screen.findByLabelText('API Key'), 'az-test')

    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled()

    await user.type(screen.getByLabelText('Enter Azure Resource Name'), 'my-models')

    expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled()
  })

  it('shows the upstream validation failure without reporting success', async () => {
    const user = userEvent.setup()
    const { onSuccess } = renderDialog(azureProvider, {
      save: () => ({
        status: 502,
        json: { error: 'Missing required form field: resourceName', code: 'InvalidRequestError' },
      }),
    })

    await user.type(await screen.findByLabelText('API Key'), 'az-test')
    await user.type(screen.getByLabelText('Enter Azure Resource Name'), 'my-models')
    await user.click(screen.getByRole('button', { name: 'Connect' }))

    expect(
      await screen.findByText('The provider rejected the authentication details. Please check them and try again.'),
    ).toBeInTheDocument()
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('keeps Connect enabled while a conditional required field is hidden and renders external fields', async () => {
    const user = userEvent.setup()
    renderDialog(azureProvider, {
      authMethods: {
        azure: [
          {
            type: 'key',
            label: 'API key',
            form: [
              {
                key: 'deploymentType',
                type: 'string',
                title: 'Deployment',
                required: true,
                default: 'github.com',
                options: [
                  { value: 'github.com', label: 'GitHub.com' },
                  { value: 'enterprise', label: 'GitHub Enterprise' },
                ],
              },
              {
                key: 'enterpriseUrl',
                type: 'string',
                title: 'Enterprise URL',
                required: true,
                when: [{ key: 'deploymentType', op: 'eq', value: 'enterprise' }],
              },
              {
                key: 'docs',
                type: 'external',
                url: 'https://example.com/docs',
                title: 'Read the docs',
              },
            ],
          },
        ],
      },
    })

    await user.type(await screen.findByLabelText('API Key'), 'az-test')

    expect(screen.queryByLabelText('Enterprise URL')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled()

    const link = screen.getByRole('link', { name: /Read the docs/ })
    expect(link).toHaveAttribute('href', 'https://example.com/docs')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })
})
