import { useState, useMemo, useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { FetchError } from '@opencode-manager/shared'
import type { ProviderExternalLoginResponse } from '@opencode-manager/shared/schemas'
import { providerCredentialsApi } from '@/api/providers'
import type { Provider } from '@/api/providers'
import type { IntegrationInfo, IntegrationMethod } from '@/api/oauth'
import { ApiKeyDialog } from '@/components/model/ApiKeyDialog'
import { DeleteDialog } from '@/components/ui/delete-dialog'
import { useProviders } from '@/hooks/useProviders'
import { useProviderIntegrations } from '@/hooks/useProviderIntegrations'
import { t } from '@/i18n/translate'
import { invalidateProviderCaches } from '@/lib/queryInvalidation'
import { DirectApiKeyProviders } from './DirectApiKeyProviders'
import { DirectOAuthProviders } from './DirectOAuthProviders'

const CLAUDE_AGENT_INTEGRATION_ID: ProviderExternalLoginResponse['integrationID'] = 'claude-agent'
const PROXY_MANAGED_INTEGRATIONS: ReadonlySet<string> = new Set(['anthropic', 'openai'])

interface DirectProviderEntry extends Provider {
  providerIds: string[]
  methods: IntegrationMethod[]
  connected: boolean
  keyConnected: boolean
}

function buildProviderEntries(
  providers: Provider[] | undefined,
  integrations: IntegrationInfo[] | undefined,
): DirectProviderEntry[] {
  const integrationsById = new Map((integrations ?? []).map((integration) => [integration.id, integration]))
  const entriesById = new Map<string, DirectProviderEntry>()
  const entries: DirectProviderEntry[] = []

  for (const provider of providers ?? []) {
    const integrationID = provider.integrationID ?? provider.id
    const integration = integrationsById.get(integrationID)
    if (integration?.metadata?.source === 'mcp' || integrationID === CLAUDE_AGENT_INTEGRATION_ID) continue
    const existing = entriesById.get(integrationID)
    if (existing) {
      existing.models.push(...provider.models)
      existing.providerIds.push(provider.id)
      continue
    }

    const entry: DirectProviderEntry = {
      ...provider,
      id: integrationID,
      integrationID,
      name: integration?.name || provider.name || provider.id,
      models: [...provider.models],
      providerIds: [provider.id],
      methods: integration?.methods ?? [],
      connected: integration?.connections.some((connection) => connection.type === 'credential') ?? false,
      keyConnected: integration?.connections.some(
        (connection) => connection.type === 'credential' && connection.method === 'key',
      ) ?? false,
    }
    entriesById.set(integrationID, entry)
    entries.push(entry)
  }

  const integrationOnly: DirectProviderEntry[] = []
  for (const integration of integrations ?? []) {
    if (
      entriesById.has(integration.id) ||
      integration.metadata?.source === 'mcp' ||
      integration.id === CLAUDE_AGENT_INTEGRATION_ID
    ) continue
    const connected = integration.connections.some((connection) => connection.type === 'credential')
    if (!connected && !integration.methods.some((method) => method.type === 'oauth' || method.type === 'key')) continue
    integrationOnly.push({
      id: integration.id,
      integrationID: integration.id,
      name: integration.name || integration.id,
      models: [],
      providerIds: [],
      methods: integration.methods,
      connected,
      keyConnected: integration.connections.some(
        (connection) => connection.type === 'credential' && connection.method === 'key',
      ),
    })
  }
  integrationOnly.sort((a, b) => a.name.localeCompare(b.name))
  return [...entries, ...integrationOnly]
}

export interface DirectProviderCatalog {
  readonly authenticationId: (providerId: string) => string
  readonly hasCredentials: (providerId: string) => boolean
  readonly hasKeyCredentials: (providerId: string) => boolean
  readonly supportsMethod: (providerId: string, type: IntegrationMethod['type']) => boolean
  readonly methods: (providerId: string) => IntegrationMethod[]
  readonly quotaProviderIds: (providerId: string) => readonly string[]
}

export function DirectProviderSettings({ proxyManaged }: { readonly proxyManaged: boolean }) {
  const [apiKeyDialogOpen, setApiKeyDialogOpen] = useState(false)
  const [apiKeyProvider, setApiKeyProvider] = useState<Provider | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Provider | null>(null)
  const queryClient = useQueryClient()

  const { data: providersData, isLoading: providersLoading } = useProviders()

  const {
    data: integrations,
    isLoading: integrationsLoading,
    isError: integrationsError,
  } = useProviderIntegrations()
  const providers = useMemo(
    () => buildProviderEntries(providersData?.providers, integrations),
    [providersData?.providers, integrations],
  )
  const entriesById = useMemo(() => new Map(providers.map((provider) => [provider.id, provider])), [providers])
  const authenticationId = useCallback(
    (providerId: string) => entriesById.get(providerId)?.integrationID ?? providerId,
    [entriesById],
  )

  const deleteCredentialMutation = useMutation({
    mutationFn: (providerId: string) => providerCredentialsApi.delete(providerId),
    onSettled: () => invalidateProviderCaches(queryClient),
  })

  const handleDeleteCredential = (provider: Provider) => {
    deleteCredentialMutation.reset()
    setDeleteTarget(provider)
  }

  const handleDeleteConfirm = () => {
    if (deleteTarget) {
      deleteCredentialMutation.mutate(authenticationId(deleteTarget.id), {
        onSuccess: () => setDeleteTarget(null),
      })
    }
  }

  const handleDeleteCancel = () => {
    if (!deleteCredentialMutation.isPending) setDeleteTarget(null)
  }

  const directAllowed = useCallback(
    (providerId: string) => !proxyManaged || (
      !PROXY_MANAGED_INTEGRATIONS.has(providerId) &&
      !PROXY_MANAGED_INTEGRATIONS.has(authenticationId(providerId)) &&
      !entriesById.get(providerId)?.providerIds.some((id) => PROXY_MANAGED_INTEGRATIONS.has(id))
    ),
    [proxyManaged, authenticationId, entriesById],
  )

  const methods = useCallback(
    (providerId: string) => entriesById.get(providerId)?.methods ?? [],
    [entriesById],
  )

  const supportsMethod = useCallback(
    (providerId: string, type: IntegrationMethod['type']) => methods(providerId).some((method) => method.type === type),
    [methods],
  )

  const hasCredentials = useCallback(
    (providerId: string) => entriesById.get(providerId)?.connected ?? false,
    [entriesById],
  )

  const hasKeyCredentials = useCallback(
    (providerId: string) => entriesById.get(providerId)?.keyConnected ?? false,
    [entriesById],
  )

  const quotaProviderIds = useCallback(
    (providerId: string) => entriesById.get(providerId)?.providerIds ?? [],
    [entriesById],
  )

  const catalog = useMemo<DirectProviderCatalog>(
    () => ({ authenticationId, hasCredentials, hasKeyCredentials, supportsMethod, methods, quotaProviderIds }),
    [authenticationId, hasCredentials, hasKeyCredentials, supportsMethod, methods, quotaProviderIds],
  )

  const oauthProviders = useMemo(() => {
    const oauth = providers.filter((provider) => supportsMethod(provider.id, 'oauth') && directAllowed(provider.id))
    return oauth.slice().sort((a, b) => {
      const aConnected = hasCredentials(a.id) ? 1 : 0
      const bConnected = hasCredentials(b.id) ? 1 : 0
      return bConnected - aConnected
    })
  }, [providers, supportsMethod, hasCredentials, directAllowed])

  const apiKeyProviders = useMemo(() => {
    const keyProviders = providers.filter(
      (provider) =>
        !supportsMethod(provider.id, 'oauth') &&
        authenticationId(provider.id) !== CLAUDE_AGENT_INTEGRATION_ID &&
        (hasCredentials(provider.id) || supportsMethod(provider.id, 'key')) &&
        directAllowed(provider.id),
    )
    const connected = keyProviders.filter((provider) => hasCredentials(provider.id))
    const available = keyProviders.filter((provider) => !hasCredentials(provider.id))
    return { connected, available }
  }, [providers, supportsMethod, authenticationId, hasCredentials, directAllowed])

  const proxyManagedNames = useMemo(() => {
    const hidden = providers.filter((provider) => !directAllowed(provider.id))
    return [...new Set(hidden.map((provider) => provider.name || provider.id))]
  }, [providers, directAllowed])

  const handleAddApiKey = useCallback((provider: Provider) => {
    setApiKeyProvider(provider)
    setApiKeyDialogOpen(true)
  }, [])

  const handleApiKeySuccess = useCallback(() => {
    setApiKeyDialogOpen(false)
    setApiKeyProvider(null)
    invalidateProviderCaches(queryClient)
  }, [queryClient])

  const handleApiKeyDialogClose = useCallback((open: boolean) => {
    setApiKeyDialogOpen(open)
    if (!open) {
      setApiKeyProvider(null)
    }
  }, [])

  if (integrationsError && !integrations) {
    return (
      <div role="alert" className="rounded-md border border-destructive/50 bg-card p-4">
        <p className="text-sm font-medium text-foreground">
          {t('Unable to load provider integrations.')}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('Provider connection status and available authentication methods could not be verified. Reload the settings page to try again.')}
        </p>
      </div>
    )
  }

  if (providersLoading || integrationsLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const deleteTargetName = deleteTarget ? deleteTarget.name || deleteTarget.id : t('this provider')

  return (
    <>
      {proxyManagedNames.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {t('Managed in CLIProxy: {providers}', {
            providers: proxyManagedNames.join(', '),
          })}
        </p>
      )}
      <div className="grid gap-8 @min-[1000px]:grid-cols-2 @min-[1000px]:items-start">
        <DirectOAuthProviders
          providers={oauthProviders}
          catalog={catalog}
          removing={deleteCredentialMutation.isPending}
          onAddApiKey={handleAddApiKey}
          onRemoveAll={handleDeleteCredential}
          showClaudeAgentConnection={!proxyManaged}
        />
        <DirectApiKeyProviders
          connected={apiKeyProviders.connected}
          available={apiKeyProviders.available}
          catalog={catalog}
          removing={deleteCredentialMutation.isPending}
          onAddApiKey={handleAddApiKey}
          onRemoveAll={handleDeleteCredential}
        />
      </div>

      {apiKeyProvider && (
        <ApiKeyDialog
          open={apiKeyDialogOpen && directAllowed(apiKeyProvider.id)}
          onOpenChange={handleApiKeyDialogClose}
          provider={apiKeyProvider}
          onSuccess={handleApiKeySuccess}
          hasAccounts={hasCredentials(apiKeyProvider.id)}
        />
      )}

      <DeleteDialog
        open={deleteTarget !== null && directAllowed(deleteTarget.id)}
        onOpenChange={(open) => !open && handleDeleteCancel()}
        onConfirm={handleDeleteConfirm}
        onCancel={handleDeleteCancel}
        title={t('Remove all accounts for {provider}', {
          provider: deleteTargetName,
        })}
        description={t(
          'This removes every saved account for {provider}, including the selected account. To remove only one account, use Delete next to that account.',
          { provider: deleteTargetName },
        )}
        confirmLabel={t('Remove all accounts')}
        isDeleting={deleteCredentialMutation.isPending}
      >
        {deleteCredentialMutation.isError && (
          <p role="alert" className="text-sm text-destructive">
            {deleteCredentialMutation.error instanceof FetchError &&
            deleteCredentialMutation.error.code === 'POOL_ACCOUNT_IN_USE'
              ? t('Remove the referenced accounts from the pool configuration first. No accounts were deleted.')
              : deleteCredentialMutation.error instanceof FetchError &&
                  deleteCredentialMutation.error.code === 'POOL_CONFIG_UNAVAILABLE'
                ? t('The pool configuration could not be checked. No accounts were deleted.')
                : t(
                    'Could not confirm that every account was removed. Some accounts may remain. Review the account list before trying again.',
                  )}
          </p>
        )}
      </DeleteDialog>
    </>
  )
}
